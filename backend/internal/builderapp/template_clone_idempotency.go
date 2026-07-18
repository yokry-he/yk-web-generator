package builderapp

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	"yk-web-generator/backend/internal/builder"
)

const templateCloneOperationScope = "template_clone"

// MaxCloneRequestIDBytes is shared with the HTTP request-ID validator so the
// failure-response budget is derived from the longest transport-safe ID.
const MaxCloneRequestIDBytes = 128

type cloneTemplateFingerprintInput struct {
	TemplateID         string          `json:"templateId"`
	TemplateVersion    *uint64         `json:"versionNumber"`
	PresetID           string          `json:"presetId,omitempty"`
	ThemeID            string          `json:"themeId,omitempty"`
	ProjectName        string          `json:"projectName"`
	ProjectDescription string          `json:"projectDescription,omitempty"`
	StackJSON          json.RawMessage `json:"stack"`
	FeaturesJSON       json.RawMessage `json:"features"`
	VariablesJSON      json.RawMessage `json:"variables"`
	ProjectStatus      string          `json:"projectStatus"`
}

func cloneTemplateFingerprint(request CloneTemplateRequest) (string, error) {
	canonical, err := json.Marshal(cloneTemplateFingerprintInput{request.TemplateID, request.TemplateVersion, request.PresetID, request.ThemeID, request.ProjectName, request.ProjectDescription, request.StackJSON, request.FeaturesJSON, request.VariablesJSON, request.ProjectStatus})
	if err != nil {
		return "", fmt.Errorf("marshal canonical template clone request: %w: %v", ErrInvalidArgument, err)
	}
	digest := sha256.Sum256(canonical)
	return hex.EncodeToString(digest[:]), nil
}

// CloneTemplateRequestFingerprint computes the single canonical fingerprint used by
// the HTTP boundary and service validation. IdempotencyKey is intentionally excluded.
func CloneTemplateRequestFingerprint(request CloneTemplateRequest) (string, error) {
	return cloneTemplateFingerprint(request)
}

type cloneProjectEnvelope struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Description string    `json:"description,omitempty"`
	Status      string    `json:"status"`
	CreatedBy   string    `json:"createdBy"`
	CreatedAt   time.Time `json:"createdAt"`
	UpdatedAt   time.Time `json:"updatedAt"`
}
type cloneDocumentEnvelope struct {
	Document      builder.Document  `json:"document"`
	Revision      uint64            `json:"revision"`
	PageRevisions map[string]uint64 `json:"pageRevisions"`
}
type cloneTemplateEnvelope struct {
	Project  cloneProjectEnvelope  `json:"project"`
	Document cloneDocumentEnvelope `json:"document"`
}

type cloneFailureEnvelope struct {
	Error cloneFailureBody `json:"error"`
}

type cloneFailureBody struct {
	Code      string `json:"code"`
	Message   string `json:"message"`
	RequestID string `json:"requestId"`
}

func validateCreationResponseLimit(maxBytes int) error {
	minimum, err := MinimumCreationResponseJSONBytes()
	if err != nil {
		return fmt.Errorf("derive minimum creation response JSON limit: %w", err)
	}
	if maxBytes < minimum {
		return fmt.Errorf("creation response JSON limit must be at least %d bytes: %w", minimum, ErrInvalidArgument)
	}
	return nil
}

func canonicalCloneResponse(project StoredProject, document DocumentResult, maxBytes int) (ResponseRecord, error) {
	if err := validateCreationResponseLimit(maxBytes); err != nil {
		return ResponseRecord{}, err
	}
	body, err := json.Marshal(cloneTemplateEnvelope{Project: cloneProjectEnvelope{project.ID, project.Name, project.Description, project.Status, project.CreatedBy, project.CreatedAt, project.UpdatedAt}, Document: cloneDocumentEnvelope{document.Document, document.Revision, document.PageRevisions}})
	if err != nil {
		return ResponseRecord{}, fmt.Errorf("marshal template clone response: %w", err)
	}
	if len(body) > maxBytes {
		return ResponseRecord{}, fmt.Errorf("template clone response exceeds %d bytes: %w", maxBytes, ErrLimitExceeded)
	}
	return ResponseRecord{Outcome: ResponseSucceeded, ETag: document.ETag, JSON: body}, nil
}

func replayCreationReceipt(receipt CreationReceipt, maxBytes int) (CloneTemplateResult, error) {
	if validateCreationResponseLimit(maxBytes) != nil || len(receipt.ResponseJSON) == 0 || len(receipt.ResponseJSON) > maxBytes {
		return CloneTemplateResult{}, corruptCommandReplay("creation replay response exceeds its configured boundary", nil)
	}
	if receipt.Status == ReceiptFailed {
		stableErr := receiptError(receipt.ErrorCode)
		if receipt.ProjectID != "" || receipt.DocumentID != "" || !stableTemplateCloneFailure(stableErr) {
			return CloneTemplateResult{}, corruptCommandReplay("creation failure receipt is invalid", nil)
		}
		var envelope cloneFailureEnvelope
		decoder := json.NewDecoder(bytes.NewReader(receipt.ResponseJSON))
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&envelope); err != nil {
			return CloneTemplateResult{}, corruptCommandReplay("decode creation failure replay", err)
		}
		if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) || envelope.Error.Code != receipt.ErrorCode || envelope.Error.Message != stableErr.Error() || !ValidCloneRequestID(envelope.Error.RequestID) {
			return CloneTemplateResult{}, corruptCommandReplay("creation failure replay is inconsistent", err)
		}
		canonical, err := json.Marshal(envelope)
		if err != nil {
			return CloneTemplateResult{}, corruptCommandReplay("canonicalize creation failure replay", err)
		}
		if len(canonical) > maxBytes {
			return CloneTemplateResult{}, corruptCommandReplay("canonical creation failure replay exceeds its configured boundary", nil)
		}
		return CloneTemplateResult{Replay: true, Response: ResponseRecord{Outcome: ResponseRejected, ErrorCode: receipt.ErrorCode, JSON: canonical}}, stableErr
	}
	if receipt.Status != ReceiptCompleted || receipt.ProjectID == "" || receipt.DocumentID == "" {
		return CloneTemplateResult{}, corruptCommandReplay("creation receipt terminal state is invalid", nil)
	}
	var envelope cloneTemplateEnvelope
	decoder := json.NewDecoder(bytes.NewReader(receipt.ResponseJSON))
	decoder.DisallowUnknownFields()
	decoder.UseNumber()
	if err := decoder.Decode(&envelope); err != nil {
		return CloneTemplateResult{}, corruptCommandReplay("decode creation replay", err)
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return CloneTemplateResult{}, corruptCommandReplay("creation replay contains trailing JSON", err)
	}
	if envelope.Project.ID != receipt.ProjectID || envelope.Document.Document.ID != receipt.DocumentID || envelope.Document.Document.ProjectID != receipt.ProjectID || envelope.Document.Revision != 0 {
		return CloneTemplateResult{}, corruptCommandReplay("creation replay identity mismatch", nil)
	}
	document := DocumentResult{Document: envelope.Document.Document, Revision: envelope.Document.Revision, PageRevisions: envelope.Document.PageRevisions, ETag: fmt.Sprintf("builder-%s-r%d", receipt.DocumentID, envelope.Document.Revision)}
	canonicalResponse, err := json.Marshal(envelope)
	if err != nil {
		return CloneTemplateResult{}, corruptCommandReplay("canonicalize creation replay", err)
	}
	if len(canonicalResponse) > maxBytes {
		return CloneTemplateResult{}, corruptCommandReplay("canonical creation replay exceeds its configured boundary", nil)
	}
	project := StoredProject{ID: envelope.Project.ID, Name: envelope.Project.Name, Description: envelope.Project.Description, StackJSON: json.RawMessage(`{}`), FeaturesJSON: json.RawMessage(`{}`), VariablesJSON: json.RawMessage(`{}`), Status: envelope.Project.Status, CreatedBy: envelope.Project.CreatedBy, CreatedAt: envelope.Project.CreatedAt, UpdatedAt: envelope.Project.UpdatedAt}
	return CloneTemplateResult{Project: project, Document: document, Replay: true, Response: ResponseRecord{Outcome: ResponseSucceeded, ETag: document.ETag, JSON: canonicalResponse}}, nil
}

func stableTemplateCloneFailure(err error) bool {
	for _, candidate := range stableTemplateCloneErrors() {
		if errors.Is(err, candidate) {
			return true
		}
	}
	return false
}

func stableTemplateCloneErrors() []error {
	return []error{ErrNotFound, ErrValidation, ErrLimitExceeded, ErrTemplatePackageUnsupported, ErrRevisionOutOfRange}
}

func maxCloneRequestIDForBudget() string {
	return strings.Repeat("r", MaxCloneRequestIDBytes)
}

// ValidCloneRequestID applies the same byte and character grammar at the
// application and HTTP boundaries.
func ValidCloneRequestID(value string) bool {
	if len(value) == 0 || len(value) > MaxCloneRequestIDBytes {
		return false
	}
	for _, character := range []byte(value) {
		if !(character >= 'a' && character <= 'z') && !(character >= 'A' && character <= 'Z') && !(character >= '0' && character <= '9') && character != '.' && character != '_' && character != ':' && character != '-' {
			return false
		}
	}
	return true
}

func marshalCanonicalCloneFailure(err error, requestID string) (ResponseRecord, error) {
	if !stableTemplateCloneFailure(err) || !ValidCloneRequestID(requestID) {
		return ResponseRecord{}, fmt.Errorf("template clone failure is not replayable: %w", err)
	}
	code := Code(err)
	body, marshalErr := json.Marshal(cloneFailureEnvelope{Error: cloneFailureBody{Code: code, Message: receiptError(code).Error(), RequestID: requestID}})
	if marshalErr != nil {
		return ResponseRecord{}, fmt.Errorf("marshal template clone failure: %w", marshalErr)
	}
	return ResponseRecord{Outcome: ResponseRejected, ErrorCode: code, JSON: body}, nil
}

// MinimumCreationResponseJSONBytes derives the smallest safe configured limit
// from every replayable failure and the longest valid request ID.
func MinimumCreationResponseJSONBytes() (int, error) {
	minimum := 0
	requestID := maxCloneRequestIDForBudget()
	for _, candidate := range stableTemplateCloneErrors() {
		response, err := marshalCanonicalCloneFailure(candidate, requestID)
		if err != nil {
			return 0, err
		}
		if len(response.JSON) > minimum {
			minimum = len(response.JSON)
		}
	}
	if minimum == 0 {
		return 0, fmt.Errorf("stable template clone failure set is empty: %w", ErrInvalidArgument)
	}
	return minimum, nil
}

func canonicalCloneFailureResponse(err error, requestID string, maxBytes int) (ResponseRecord, error) {
	response, marshalErr := marshalCanonicalCloneFailure(err, requestID)
	if marshalErr != nil {
		return ResponseRecord{}, marshalErr
	}
	if maxBytes <= 0 || len(response.JSON) > maxBytes {
		return ResponseRecord{}, fmt.Errorf("template clone failure response exceeds %d bytes: %w", maxBytes, ErrLimitExceeded)
	}
	return response, nil
}

func (service *Service) completeFailedTemplateClone(ctx context.Context, actor Actor, request CloneTemplateRequest, reserved CreationReceipt, response ResponseRecord) error {
	return service.transactions.WithinTransaction(ctx, func(store Store) error {
		locked, err := store.LockCreationReceipt(ctx, actor.ID, templateCloneOperationScope, request.IdempotencyKey)
		if err != nil {
			return err
		}
		if locked.ID != reserved.ID || locked.ActorID != actor.ID || locked.OperationScope != templateCloneOperationScope || locked.IdempotencyKey != request.IdempotencyKey || locked.RequestFingerprint != request.RequestFingerprint || locked.Status != ReceiptProcessing || locked.ProcessingToken != reserved.ProcessingToken {
			return ErrProcessingTokenLost
		}
		completedAt := utcMicrosecond(service.clock.Now())
		locked.Status, locked.ProjectID, locked.DocumentID = ReceiptFailed, "", ""
		locked.ResponseJSON, locked.ErrorCode, locked.CompletedAt = cloneBytes(response.JSON), response.ErrorCode, &completedAt
		locked.Retention = service.limits.ReceiptRetention
		locked.ExpiresAt = completedAt.Add(service.limits.ReceiptRetention)
		return store.CompleteCreationReceipt(ctx, locked)
	})
}

func (service *Service) reserveTemplateClone(ctx context.Context, actor Actor, request CloneTemplateRequest) (CreationReceipt, *CloneTemplateResult, error) {
	receiptID, err := service.newID(creationReceiptIDPrefix)
	if err != nil {
		return CreationReceipt{}, nil, err
	}
	tokenSeed, err := service.newID(creationReceiptIDPrefix)
	if err != nil {
		return CreationReceipt{}, nil, err
	}
	digest := sha256.Sum256([]byte(tokenSeed))
	now := utcMicrosecond(service.clock.Now())
	reservation := CreationReceiptReservation{ID: receiptID, ActorID: actor.ID, OperationScope: templateCloneOperationScope, IdempotencyKey: request.IdempotencyKey, RequestFingerprint: request.RequestFingerprint, ProcessingToken: hex.EncodeToString(digest[:]), ProcessingLease: service.limits.ProcessingLease, Retention: service.limits.ReceiptRetention, ProcessingExpiresAt: now.Add(service.limits.ProcessingLease), ExpiresAt: now.Add(service.limits.ReceiptRetention)}
	var reserved CreationReceiptReservationResult
	err = service.transactions.WithinTransaction(ctx, func(store Store) error {
		var reserveErr error
		reserved, reserveErr = store.ReserveCreationReceipt(ctx, reservation)
		return reserveErr
	})
	if err != nil {
		return CreationReceipt{}, nil, err
	}
	switch reserved.Disposition {
	case ReceiptReserved:
		return reserved.Receipt, nil, nil
	case ReceiptBusy:
		return CreationReceipt{}, nil, ErrRequestInProgress
	case ReceiptReplay:
		replay, replayErr := replayCreationReceipt(reserved.Receipt, service.limits.MaxCreationResponseJSONBytes)
		return CreationReceipt{}, &replay, replayErr
	default:
		return CreationReceipt{}, nil, ErrPersistenceUnavailable
	}
}
