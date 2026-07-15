package builderapp

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"

	"yk-web-generator/backend/internal/builder"
)

type commandFingerprintInput struct {
	DocumentID       string            `json:"documentId"`
	BaseRevision     uint64            `json:"baseRevision"`
	PageID           string            `json:"pageId,omitempty"`
	BasePageRevision *uint64           `json:"basePageRevision,omitempty"`
	ClientSessionID  string            `json:"clientSessionId,omitempty"`
	Commands         []builder.Command `json:"commands"`
}

type commandSuccessEnvelope struct {
	Document      builder.Document  `json:"document"`
	Revision      uint64            `json:"revision"`
	PageRevisions map[string]uint64 `json:"pageRevisions"`
}

type commandErrorEnvelope struct {
	Error commandErrorBody `json:"error"`
}

type commandErrorBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

var replayableCommandErrors = []error{
	ErrValidation, ErrDocumentConflict, ErrPageConflict, ErrCommandScope,
	ErrRevisionOutOfRange, ErrLimitExceeded, ErrTemplatePackageUnsupported,
}

func commandBatchFingerprint(batch CommandBatch) (json.RawMessage, string, error) {
	canonical, err := json.Marshal(commandFingerprintInput{
		DocumentID:       batch.DocumentID,
		BaseRevision:     batch.BaseRevision,
		PageID:           batch.PageID,
		BasePageRevision: cloneUint64Pointer(batch.BasePageRevision),
		ClientSessionID:  batch.ClientSessionID,
		Commands:         batch.Commands,
	})
	if err != nil {
		return nil, "", fmt.Errorf("marshal canonical builder command request: %w: %v", ErrValidation, err)
	}
	digest := sha256.Sum256(canonical)
	return append(json.RawMessage(nil), canonical...), hex.EncodeToString(digest[:]), nil
}

func validateIdempotencyKey(key string) error {
	if len(key) < 1 || len(key) > 190 || !lowerASCIIAlphaNumeric(key[0]) {
		return fmt.Errorf("builder idempotency key is invalid: %w", ErrInvalidArgument)
	}
	for index := 1; index < len(key); index++ {
		character := key[index]
		if !lowerASCIIAlphaNumeric(character) && character != '.' && character != '_' && character != ':' && character != '-' {
			return fmt.Errorf("builder idempotency key is invalid: %w", ErrInvalidArgument)
		}
	}
	return nil
}

func lowerASCIIAlphaNumeric(character byte) bool {
	return character >= 'a' && character <= 'z' || character >= '0' && character <= '9'
}

func (service *Service) newReceiptReservation(batch CommandBatch, canonical json.RawMessage, fingerprint string) (ReceiptReservation, error) {
	receiptID, err := service.newID(receiptIDPrefix)
	if err != nil {
		return ReceiptReservation{}, err
	}
	tokenSeed, err := service.newID(receiptIDPrefix)
	if err != nil {
		return ReceiptReservation{}, err
	}
	now := service.clock.Now().UTC()
	tokenDigest := sha256.Sum256([]byte(tokenSeed))
	return ReceiptReservation{
		ID:                  receiptID,
		DocumentID:          batch.DocumentID,
		IdempotencyKey:      batch.IdempotencyKey,
		RequestFingerprint:  fingerprint,
		BaseRevision:        batch.BaseRevision,
		PageID:              batch.PageID,
		BasePageRevision:    cloneUint64Pointer(batch.BasePageRevision),
		ClientSessionID:     batch.ClientSessionID,
		ProcessingToken:     hex.EncodeToString(tokenDigest[:]),
		ProcessingExpiresAt: now.Add(service.limits.ProcessingLease),
		RequestJSON:         append(json.RawMessage(nil), canonical...),
		ExpiresAt:           now.Add(service.limits.ReceiptRetention),
		CreatedAt:           now,
	}, nil
}

func responseFromReceipt(receipt CommandReceipt) ResponseRecord {
	return ResponseRecord{
		Outcome:   receipt.ResponseOutcome,
		ErrorCode: receipt.ResponseErrorCode,
		ETag:      receipt.ResponseETag,
		JSON:      append(json.RawMessage(nil), receipt.ResponseJSON...),
	}
}

func replayCommandReceipt(receipt CommandReceipt) (CommandBatchResult, error) {
	if receipt.Status == ReceiptFailed {
		return CommandBatchResult{Replay: true, Response: responseFromReceipt(receipt)}, receiptError(receipt.ResponseErrorCode)
	}
	var envelope commandSuccessEnvelope
	decoder := json.NewDecoder(bytes.NewReader(receipt.ResponseJSON))
	decoder.DisallowUnknownFields()
	decoder.UseNumber()
	if err := decoder.Decode(&envelope); err != nil {
		return CommandBatchResult{}, corruptCommandReplay("decode completed response", err)
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return CommandBatchResult{}, corruptCommandReplay("completed response contains trailing JSON", err)
	}
	if err := validateCompletedCommandReplay(receipt, envelope); err != nil {
		return CommandBatchResult{}, err
	}
	result := CommandBatchResult{Document: envelope.Document, Revision: envelope.Revision, PageRevisions: envelope.PageRevisions, Replay: true, Response: responseFromReceipt(receipt)}
	return result.Clone()
}

func validateCompletedCommandReplay(receipt CommandReceipt, envelope commandSuccessEnvelope) error {
	if receipt.Status != ReceiptCompleted || receipt.ResponseOutcome != ResponseSucceeded || receipt.ResponseErrorCode != "" || receipt.ResultRevision == nil || envelope.Document.ID != receipt.DocumentID || envelope.Revision != *receipt.ResultRevision {
		return corruptCommandReplay("completed response identity or revision mismatch", nil)
	}
	builderRevision, err := BuilderRevision(envelope.Revision)
	if err != nil || envelope.Document.Revision != builderRevision || receipt.ResponseETag != fmt.Sprintf("builder-%s-r%d", receipt.DocumentID, envelope.Revision) {
		return corruptCommandReplay("completed response document revision or etag mismatch", err)
	}
	pageIDs := make(map[string]struct{}, len(envelope.Document.Pages))
	for _, page := range envelope.Document.Pages {
		if _, duplicate := pageIDs[page.ID]; duplicate {
			return corruptCommandReplay("completed response contains duplicate page identity", nil)
		}
		pageIDs[page.ID] = struct{}{}
		if _, ok := envelope.PageRevisions[page.ID]; !ok {
			return corruptCommandReplay("completed response page revision is missing", nil)
		}
		if envelope.PageRevisions[page.ID] > MaxJavaScriptSafeInteger {
			return corruptCommandReplay("completed response page revision exceeds public range", nil)
		}
	}
	if len(pageIDs) != len(envelope.PageRevisions) {
		return corruptCommandReplay("completed response page revision set mismatch", nil)
	}
	if (receipt.PageID != "") != (receipt.ResultPageRevision != nil) {
		return corruptCommandReplay("completed receipt page scope mismatch", nil)
	}
	if receipt.PageID != "" {
		pageRevision, ok := envelope.PageRevisions[receipt.PageID]
		if !ok || pageRevision != *receipt.ResultPageRevision {
			return corruptCommandReplay("completed response affected page revision mismatch", nil)
		}
	}
	return nil
}

func validateCommandResponseLimit(maxBytes int) error {
	minimum, _ := maxReplayableCommandFailureBytes()
	if maxBytes < minimum {
		return fmt.Errorf("builder snapshot response limit cannot persist terminal failures: %w", ErrInvalidArgument)
	}
	return nil
}

func maxReplayableCommandFailureBytes() (int, error) {
	maximum := 0
	var longest error
	for _, candidate := range replayableCommandErrors {
		response, err := commandFailureResponse(candidate)
		if err != nil {
			continue
		}
		if len(response.JSON) > maximum {
			maximum, longest = len(response.JSON), candidate
		}
	}
	return maximum, longest
}

func corruptCommandReplay(message string, cause error) error {
	if cause == nil {
		return fmt.Errorf("%s: %w", message, ErrPersistenceUnavailable)
	}
	return fmt.Errorf("%s: %w: %v", message, ErrPersistenceUnavailable, cause)
}

func receiptError(code string) error {
	candidates := append([]error{ErrInvalidArgument, ErrNotFound}, replayableCommandErrors...)
	for _, candidate := range candidates {
		if Code(candidate) == code {
			return candidate
		}
	}
	return ErrValidation
}

func replayableCommandError(err error) bool {
	for _, candidate := range replayableCommandErrors {
		if errors.Is(err, candidate) {
			return true
		}
	}
	return false
}

func commandSuccessResponse(result CommandBatchResult, maxBytes int) (ResponseRecord, error) {
	body, err := json.Marshal(commandSuccessEnvelope{Document: result.Document, Revision: result.Revision, PageRevisions: result.PageRevisions})
	if err != nil {
		return ResponseRecord{}, fmt.Errorf("marshal builder command response: %w: %v", ErrValidation, err)
	}
	if len(body) > maxBytes {
		return ResponseRecord{}, fmt.Errorf("builder command response exceeds %d bytes: %w", maxBytes, ErrLimitExceeded)
	}
	return ResponseRecord{Outcome: ResponseSucceeded, ETag: fmt.Sprintf("builder-%s-r%d", result.Document.ID, result.Revision), JSON: body}, nil
}

func commandFailureResponse(err error) (ResponseRecord, error) {
	code := Code(err)
	if code == "internal_error" || code == "" {
		return ResponseRecord{}, fmt.Errorf("builder command failure is not replayable: %w", err)
	}
	body, marshalErr := json.Marshal(commandErrorEnvelope{Error: commandErrorBody{Code: code, Message: receiptError(code).Error()}})
	if marshalErr != nil {
		return ResponseRecord{}, fmt.Errorf("marshal builder command error response: %w", marshalErr)
	}
	return ResponseRecord{Outcome: ResponseRejected, ErrorCode: code, JSON: body}, nil
}
