package builderapp

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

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
	if key == "" || key != strings.TrimSpace(key) || len(key) > 190 || !utf8.ValidString(key) {
		return fmt.Errorf("builder idempotency key is invalid: %w", ErrInvalidArgument)
	}
	return nil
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
	result := CommandBatchResult{Replay: true, Response: responseFromReceipt(receipt)}
	if receipt.ResultRevision != nil {
		result.Revision = *receipt.ResultRevision
	}
	if receipt.PageID != "" && receipt.ResultPageRevision != nil {
		result.PageRevisions = map[string]uint64{receipt.PageID: *receipt.ResultPageRevision}
	}
	if receipt.Status == ReceiptFailed {
		return result, receiptError(receipt.ResponseErrorCode)
	}
	return result, nil
}

func receiptError(code string) error {
	for _, candidate := range []error{
		ErrInvalidArgument, ErrNotFound, ErrValidation, ErrDocumentConflict, ErrPageConflict,
		ErrCommandScope, ErrRevisionOutOfRange, ErrLimitExceeded, ErrTemplatePackageUnsupported,
	} {
		if Code(candidate) == code {
			return candidate
		}
	}
	return ErrValidation
}

func replayableCommandError(err error) bool {
	for _, candidate := range []error{
		ErrValidation, ErrDocumentConflict, ErrPageConflict, ErrCommandScope,
		ErrRevisionOutOfRange, ErrLimitExceeded, ErrTemplatePackageUnsupported,
	} {
		if errors.Is(err, candidate) {
			return true
		}
	}
	return false
}

func commandSuccessResponse(result CommandBatchResult) (ResponseRecord, error) {
	body, err := json.Marshal(commandSuccessEnvelope{Document: result.Document, Revision: result.Revision, PageRevisions: result.PageRevisions})
	if err != nil {
		return ResponseRecord{}, fmt.Errorf("marshal builder command response: %w: %v", ErrValidation, err)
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
