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
	"time"

	"yk-web-generator/backend/internal/builder"
)

const templateCloneOperationScope = "template_clone"

type cloneTemplateFingerprintInput struct {
	TemplateID         string          `json:"templateId"`
	TemplateVersion    *uint64         `json:"versionNumber"`
	ProjectName        string          `json:"projectName"`
	ProjectDescription string          `json:"projectDescription,omitempty"`
	StackJSON          json.RawMessage `json:"stack"`
	FeaturesJSON       json.RawMessage `json:"features"`
	VariablesJSON      json.RawMessage `json:"variables"`
	ProjectStatus      string          `json:"projectStatus"`
}

func cloneTemplateFingerprint(request CloneTemplateRequest) (string, error) {
	canonical, err := json.Marshal(cloneTemplateFingerprintInput{request.TemplateID, request.TemplateVersion, request.ProjectName, request.ProjectDescription, request.StackJSON, request.FeaturesJSON, request.VariablesJSON, request.ProjectStatus})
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

func canonicalCloneResponse(project StoredProject, document DocumentResult) (ResponseRecord, error) {
	body, err := json.Marshal(cloneTemplateEnvelope{Project: cloneProjectEnvelope{project.ID, project.Name, project.Description, project.Status, project.CreatedBy, project.CreatedAt, project.UpdatedAt}, Document: cloneDocumentEnvelope{document.Document, document.Revision, document.PageRevisions}})
	if err != nil {
		return ResponseRecord{}, fmt.Errorf("marshal template clone response: %w", err)
	}
	return ResponseRecord{Outcome: ResponseSucceeded, ETag: document.ETag, JSON: body}, nil
}

func replayCreationReceipt(receipt CreationReceipt) (CloneTemplateResult, error) {
	if receipt.Status == ReceiptFailed {
		return CloneTemplateResult{Replay: true}, receiptError(receipt.ErrorCode)
	}
	if receipt.Status != ReceiptCompleted || receipt.ProjectID == "" || receipt.DocumentID == "" || len(receipt.ResponseJSON) == 0 {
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
	project := StoredProject{ID: envelope.Project.ID, Name: envelope.Project.Name, Description: envelope.Project.Description, StackJSON: json.RawMessage(`{}`), FeaturesJSON: json.RawMessage(`{}`), VariablesJSON: json.RawMessage(`{}`), Status: envelope.Project.Status, CreatedBy: envelope.Project.CreatedBy, CreatedAt: envelope.Project.CreatedAt, UpdatedAt: envelope.Project.UpdatedAt}
	return CloneTemplateResult{Project: project, Document: document, Replay: true, Response: ResponseRecord{Outcome: ResponseSucceeded, ETag: document.ETag, JSON: canonicalResponse}}, nil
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
	reservation := CreationReceiptReservation{ID: receiptID, ActorID: actor.ID, OperationScope: templateCloneOperationScope, IdempotencyKey: request.IdempotencyKey, RequestFingerprint: request.RequestFingerprint, ProcessingToken: hex.EncodeToString(digest[:]), ProcessingExpiresAt: now.Add(service.limits.ProcessingLease), ExpiresAt: now.Add(service.limits.ReceiptRetention)}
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
		replay, replayErr := replayCreationReceipt(reserved.Receipt)
		return CreationReceipt{}, &replay, replayErr
	default:
		return CreationReceipt{}, nil, ErrPersistenceUnavailable
	}
}
