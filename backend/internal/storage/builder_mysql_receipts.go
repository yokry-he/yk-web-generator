package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"
	"yk-web-generator/backend/internal/builderapp"
)

const creationReceiptCleanupSQL = `DELETE FROM yk_builder_creation_receipts
WHERE (status IN ('completed','failed') AND expires_at<=UTC_TIMESTAMP(6))
   OR (status='processing' AND processing_expires_at<=UTC_TIMESTAMP(6) AND expires_at<=UTC_TIMESTAMP(6))
ORDER BY expires_at,id LIMIT ?`

const commandReceiptCleanupSQL = `DELETE FROM yk_builder_command_receipts
WHERE (status IN ('completed','failed') AND expires_at<=UTC_TIMESTAMP(6))
   OR (status='processing' AND processing_expires_at<=UTC_TIMESTAMP(6) AND expires_at<=UTC_TIMESTAMP(6))
ORDER BY expires_at,id LIMIT ?`

type receiptResponseEnvelope struct {
	Outcome   builderapp.ResponseOutcome `json:"outcome"`
	ErrorCode string                     `json:"errorCode"`
	ETag      string                     `json:"etag"`
	Body      []byte                     `json:"bodyBase64"`
}

var stableReceiptErrorCode = regexp.MustCompile(`^[a-z][a-z0-9_]{0,63}$`)

// The persisted envelope base64-encodes the logical response body. Keep a
// fixed allowance for the small outcome/error/ETag fields while independently
// enforcing the logical JSON limit on Body.
const receiptResponseEnvelopeOverhead = 4096

func marshalReceiptResponseEnvelope(receipt builderapp.CommandReceipt, logicalLimit int) ([]byte, error) {
	outerLimit, err := receiptResponseEnvelopeLimit(logicalLimit)
	if err != nil {
		return nil, err
	}
	if logicalLimit <= 0 || len(receipt.ResponseJSON) > logicalLimit {
		return nil, fmt.Errorf("receipt logical response exceeds %d bytes: %w", logicalLimit, builderapp.ErrLimitExceeded)
	}
	envelope, err := json.Marshal(receiptResponseEnvelope{Outcome: receipt.ResponseOutcome, ErrorCode: receipt.ResponseErrorCode, ETag: receipt.ResponseETag, Body: append([]byte(nil), receipt.ResponseJSON...)})
	if err != nil {
		return nil, fmt.Errorf("marshal receipt response envelope: %w", err)
	}
	if len(envelope) > outerLimit {
		return nil, fmt.Errorf("receipt response envelope exceeds %d bytes: %w", outerLimit, builderapp.ErrLimitExceeded)
	}
	return envelope, nil
}

func receiptResponseEnvelopeLimit(logicalLimit int) (int, error) {
	if logicalLimit <= 0 {
		return 0, fmt.Errorf("receipt logical response limit is invalid: %w", builderapp.ErrLimitExceeded)
	}
	maxInt := int(^uint(0) >> 1)
	groups := logicalLimit / 3
	if logicalLimit%3 != 0 {
		groups++
	}
	if groups > (maxInt-receiptResponseEnvelopeOverhead)/4 {
		return 0, fmt.Errorf("receipt response envelope limit overflows int: %w", builderapp.ErrLimitExceeded)
	}
	return groups*4 + receiptResponseEnvelopeOverhead, nil
}

// Transaction A only validates diagnostic ownership before inserting a new
// receipt. It must not take a page write lock: transaction B locks the receipt,
// project, document, and then pages, and repeats the ownership check against
// that locked aggregate before mutation.
const receiptPageOwnershipQuery = `SELECT id FROM yk_builder_pages WHERE document_id=? AND id=?`

func (s *mySQLBuilderStore) ReserveReceipt(ctx context.Context, request builderapp.ReceiptReservation) (builderapp.ReceiptReservationResult, error) {
	if err := s.requireTransaction(); err != nil {
		return builderapp.ReceiptReservationResult{}, err
	}
	if strings.TrimSpace(request.ID) == "" || strings.TrimSpace(request.DocumentID) == "" || strings.TrimSpace(request.IdempotencyKey) == "" || len(request.RequestFingerprint) != 64 || len(request.ProcessingToken) != 64 || !jsonValid(request.RequestJSON) || request.CreatedAt.IsZero() || !request.ProcessingExpiresAt.After(request.CreatedAt) || request.ExpiresAt.Before(request.ProcessingExpiresAt) {
		return builderapp.ReceiptReservationResult{}, fmt.Errorf("receipt reservation is invalid: %w", builderapp.ErrValidation)
	}
	// 先做非锁定点查。对不存在的唯一键执行 SELECT FOR UPDATE 会持有 gap
	// lock；两个首次请求随后同时升级到 INSERT 时可能死锁。唯一约束负责原子
	// 仲裁首次写入，只有确认已有行或命中精确 business-key duplicate 后才锁行。
	exists, err := s.receiptBusinessKeyExists(ctx, request.DocumentID, request.IdempotencyKey)
	if err != nil {
		return builderapp.ReceiptReservationResult{}, err
	}
	if exists {
		existing, err := s.LockReceipt(ctx, request.DocumentID, request.IdempotencyKey)
		if err == nil {
			return s.resolveExistingReceipt(ctx, request, existing)
		}
		if !errors.Is(err, builderapp.ErrNotFound) {
			return builderapp.ReceiptReservationResult{}, err
		}
	}
	if err := s.validateReceiptPage(ctx, request.DocumentID, request.PageID); err != nil {
		return builderapp.ReceiptReservationResult{}, err
	}
	_, err = s.exec.ExecContext(ctx, `INSERT INTO yk_builder_command_receipts (id,document_id,idempotency_key,request_fingerprint,status,base_revision,result_revision,page_id,base_page_revision,result_page_revision,client_session_id,processing_token,processing_expires_at,request_json,response_json,expires_at,created_at,completed_at) VALUES (?,?,?,?, 'processing',?,NULL,?,?,NULL,?,?,?, ?,NULL,?,?,NULL)`, request.ID, request.DocumentID, request.IdempotencyKey, request.RequestFingerprint, request.BaseRevision, nullableString(request.PageID), nullableUint64(request.BasePageRevision), nullableString(request.ClientSessionID), request.ProcessingToken, utcTime(request.ProcessingExpiresAt), request.RequestJSON, utcTime(request.ExpiresAt), utcTime(request.CreatedAt))
	if err == nil {
		result := builderapp.ReceiptReservationResult{Disposition: builderapp.ReceiptReserved, Receipt: receiptFromReservation(request)}
		return result.Clone(), nil
	}
	if !isReceiptBusinessKeyDuplicate(err) {
		return builderapp.ReceiptReservationResult{}, mapWriteError("reserve builder receipt", err, builderapp.ErrValidation)
	}

	duplicateErr := mapWriteError("reserve builder receipt", err, builderapp.ErrRepositoryConflict)
	existing, err := s.LockReceipt(ctx, request.DocumentID, request.IdempotencyKey)
	if err != nil {
		if errors.Is(err, builderapp.ErrNotFound) {
			return builderapp.ReceiptReservationResult{}, duplicateErr
		}
		return builderapp.ReceiptReservationResult{}, err
	}
	return s.resolveExistingReceipt(ctx, request, existing)
}

func (s *mySQLBuilderStore) receiptBusinessKeyExists(ctx context.Context, documentID, key string) (bool, error) {
	var id string
	err := s.exec.QueryRowContext(ctx, `SELECT id FROM yk_builder_command_receipts WHERE document_id=? AND idempotency_key=?`, documentID, key).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, persistenceError("find builder receipt business key", err)
	}
	return true, nil
}

func (s *mySQLBuilderStore) resolveExistingReceipt(ctx context.Context, request builderapp.ReceiptReservation, existing builderapp.CommandReceipt) (builderapp.ReceiptReservationResult, error) {
	if existing.RequestFingerprint != request.RequestFingerprint {
		return builderapp.ReceiptReservationResult{}, fmt.Errorf("receipt fingerprint differs: %w", builderapp.ErrIdempotencyReuse)
	}
	if existing.Status == builderapp.ReceiptCompleted || existing.Status == builderapp.ReceiptFailed {
		result := builderapp.ReceiptReservationResult{Disposition: builderapp.ReceiptReplay, Receipt: existing}
		return result.Clone(), nil
	}
	if existing.ProcessingExpiresAt != nil && existing.ProcessingExpiresAt.After(request.CreatedAt.UTC()) {
		result := builderapp.ReceiptReservationResult{Disposition: builderapp.ReceiptBusy, Receipt: existing}
		return result.Clone(), nil
	}
	result, err := s.exec.ExecContext(ctx, `UPDATE yk_builder_command_receipts SET processing_token=?,processing_expires_at=?,expires_at=? WHERE id=? AND status='processing' AND request_fingerprint=? AND (processing_expires_at IS NULL OR processing_expires_at<=?)`, request.ProcessingToken, utcTime(request.ProcessingExpiresAt), utcTime(request.ExpiresAt), existing.ID, request.RequestFingerprint, utcTime(request.CreatedAt))
	if err != nil {
		return builderapp.ReceiptReservationResult{}, mapWriteError("take over builder receipt", err, builderapp.ErrValidation)
	}
	count, err := affected(result)
	if err != nil {
		return builderapp.ReceiptReservationResult{}, persistenceError("read receipt takeover count", err)
	}
	if count != 1 {
		return builderapp.ReceiptReservationResult{}, fmt.Errorf("receipt lease changed concurrently: %w", builderapp.ErrRequestInProgress)
	}
	existing.ProcessingToken = request.ProcessingToken
	existing.ProcessingExpiresAt = cloneTime(&request.ProcessingExpiresAt)
	existing.ExpiresAt = request.ExpiresAt.UTC()
	return builderapp.ReceiptReservationResult{Disposition: builderapp.ReceiptReserved, Receipt: existing.Clone()}, nil
}

func (s *mySQLBuilderStore) LockReceipt(ctx context.Context, documentID, key string) (builderapp.CommandReceipt, error) {
	if err := s.requireTransaction(); err != nil {
		return builderapp.CommandReceipt{}, err
	}
	receipt, err := scanReceipt(s.exec.QueryRowContext(ctx, `SELECT id,document_id,idempotency_key,request_fingerprint,status,base_revision,result_revision,page_id,base_page_revision,result_page_revision,client_session_id,processing_token,processing_expires_at,request_json,response_json,expires_at,created_at,completed_at FROM yk_builder_command_receipts WHERE document_id=? AND idempotency_key=? FOR UPDATE`, documentID, key), s.limits.MaxSnapshotJSONBytes)
	if err != nil {
		return builderapp.CommandReceipt{}, mapQueryError("lock builder receipt", err)
	}
	return receipt.Clone(), nil
}

func (s *mySQLBuilderStore) CompleteReceipt(ctx context.Context, receipt builderapp.CommandReceipt) error {
	if err := s.requireTransaction(); err != nil {
		return err
	}
	if err := validateReceiptCompletionInput(receipt); err != nil {
		return err
	}
	envelope, err := marshalReceiptResponseEnvelope(receipt, s.limits.MaxSnapshotJSONBytes)
	if err != nil {
		return err
	}
	result, err := s.exec.ExecContext(ctx, `UPDATE yk_builder_command_receipts SET status=?,result_revision=?,result_page_revision=?,processing_token=NULL,processing_expires_at=NULL,response_json=?,expires_at=?,completed_at=? WHERE id=? AND processing_token=? AND status='processing'`, receipt.Status, nullableUint64(receipt.ResultRevision), nullableUint64(receipt.ResultPageRevision), envelope, utcTime(receipt.ExpiresAt), utcTime(*receipt.CompletedAt), receipt.ID, receipt.ProcessingToken)
	if err != nil {
		return mapWriteError("complete builder receipt", err, builderapp.ErrValidation)
	}
	count, err := affected(result)
	if err != nil {
		return persistenceError("read receipt completion count", err)
	}
	if count != 1 {
		return fmt.Errorf("receipt processing token no longer owns row: %w", builderapp.ErrProcessingTokenLost)
	}
	return nil
}

func (s *mySQLBuilderStore) DeleteExpiredReceipts(ctx context.Context, limit int) (int, error) {
	if err := s.requireTransaction(); err != nil {
		return 0, err
	}
	if limit <= 0 || limit > s.limits.MaxPageSize {
		return 0, fmt.Errorf("receipt delete limit is invalid: %w", builderapp.ErrInvalidArgument)
	}
	result, err := s.exec.ExecContext(ctx, creationReceiptCleanupSQL, limit)
	if err != nil {
		return 0, persistenceError("delete expired builder creation receipts", err)
	}
	count, err := affected(result)
	if err != nil {
		return 0, persistenceError("read deleted builder creation receipt count", err)
	}
	remaining := limit - int(count)
	if remaining == 0 {
		return int(count), nil
	}
	result, err = s.exec.ExecContext(ctx, commandReceiptCleanupSQL, remaining)
	if err != nil {
		return 0, persistenceError("delete expired builder command receipts", err)
	}
	commandCount, err := affected(result)
	if err != nil {
		return 0, persistenceError("read deleted builder command receipt count", err)
	}
	return int(count + commandCount), nil
}

func (s *mySQLBuilderStore) validateReceiptPage(ctx context.Context, documentID, pageID string) error {
	if pageID == "" {
		return nil
	}
	var found string
	err := s.exec.QueryRowContext(ctx, receiptPageOwnershipQuery, documentID, pageID).Scan(&found)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("receipt page does not belong to document: %w", builderapp.ErrValidation)
	}
	if err != nil {
		return persistenceError("validate receipt page ownership", err)
	}
	return nil
}

func receiptFromReservation(request builderapp.ReceiptReservation) builderapp.CommandReceipt {
	expires := request.ProcessingExpiresAt.UTC()
	return builderapp.CommandReceipt{ID: request.ID, DocumentID: request.DocumentID, IdempotencyKey: request.IdempotencyKey, RequestFingerprint: request.RequestFingerprint, Status: builderapp.ReceiptProcessing, BaseRevision: request.BaseRevision, PageID: request.PageID, BasePageRevision: cloneUint64(request.BasePageRevision), ClientSessionID: request.ClientSessionID, ProcessingToken: request.ProcessingToken, ProcessingExpiresAt: &expires, RequestJSON: append(json.RawMessage(nil), request.RequestJSON...), ExpiresAt: request.ExpiresAt.UTC(), CreatedAt: request.CreatedAt.UTC()}
}

func scanReceipt(scanner rowScanner, logicalLimit int) (builderapp.CommandReceipt, error) {
	var receipt builderapp.CommandReceipt
	var resultRevision, basePageRevision, resultPageRevision sql.NullInt64
	var pageID, sessionID, processingToken sql.NullString
	var processingExpiresAt, completedAt sql.NullTime
	var responseJSON []byte
	if err := scanner.Scan(&receipt.ID, &receipt.DocumentID, &receipt.IdempotencyKey, &receipt.RequestFingerprint, &receipt.Status, &receipt.BaseRevision, &resultRevision, &pageID, &basePageRevision, &resultPageRevision, &sessionID, &processingToken, &processingExpiresAt, &receipt.RequestJSON, &responseJSON, &receipt.ExpiresAt, &receipt.CreatedAt, &completedAt); err != nil {
		return builderapp.CommandReceipt{}, err
	}
	receipt.ResultRevision = nullUint64(resultRevision)
	receipt.BasePageRevision = nullUint64(basePageRevision)
	receipt.ResultPageRevision = nullUint64(resultPageRevision)
	receipt.PageID, receipt.ClientSessionID, receipt.ProcessingToken = pageID.String, sessionID.String, processingToken.String
	if processingExpiresAt.Valid {
		receipt.ProcessingExpiresAt = cloneTime(&processingExpiresAt.Time)
	}
	if completedAt.Valid {
		receipt.CompletedAt = cloneTime(&completedAt.Time)
	}
	receipt.ExpiresAt, receipt.CreatedAt = receipt.ExpiresAt.UTC(), receipt.CreatedAt.UTC()
	if len(responseJSON) != 0 {
		outerLimit, err := receiptResponseEnvelopeLimit(logicalLimit)
		if err != nil {
			return builderapp.CommandReceipt{}, validationError("persisted receipt response limit is invalid", err)
		}
		if len(responseJSON) > outerLimit {
			return builderapp.CommandReceipt{}, validationError("persisted receipt response envelope exceeds safe bound", builderapp.ErrLimitExceeded)
		}
		var envelope receiptResponseEnvelope
		if err := decodeSingleJSON(responseJSON, &envelope); err != nil || !envelope.Outcome.Valid() || !jsonValid(envelope.Body) {
			return builderapp.CommandReceipt{}, validationError("decode receipt response envelope", err)
		}
		if len(envelope.Body) > logicalLimit {
			return builderapp.CommandReceipt{}, validationError("persisted receipt logical response exceeds limit", builderapp.ErrLimitExceeded)
		}
		receipt.ResponseOutcome, receipt.ResponseErrorCode, receipt.ResponseETag = envelope.Outcome, envelope.ErrorCode, envelope.ETag
		receipt.ResponseJSON = append(json.RawMessage(nil), envelope.Body...)
	}
	if err := validateReceiptState(receipt); err != nil {
		return builderapp.CommandReceipt{}, err
	}
	return receipt, nil
}

func validateReceiptCompletionInput(receipt builderapp.CommandReceipt) error {
	if receipt.Status != builderapp.ReceiptCompleted && receipt.Status != builderapp.ReceiptFailed || len(receipt.ProcessingToken) != 64 || receipt.CompletedAt == nil || !jsonValid(receipt.ResponseJSON) {
		return validationError("completed receipt input is invalid", nil)
	}
	if receipt.Status == builderapp.ReceiptCompleted && (receipt.ResponseOutcome != builderapp.ResponseSucceeded || receipt.ResponseErrorCode != "" || receipt.ResultRevision == nil || (receipt.PageID != "") != (receipt.BasePageRevision != nil) || (receipt.PageID != "") != (receipt.ResultPageRevision != nil)) {
		return validationError("completed receipt requires succeeded outcome and result revision", nil)
	}
	if receipt.Status == builderapp.ReceiptFailed && ((receipt.ResponseOutcome != builderapp.ResponseRejected && receipt.ResponseOutcome != builderapp.ResponseFailed) || !stableReceiptErrorCode.MatchString(receipt.ResponseErrorCode) || receipt.ResultRevision != nil || receipt.ResultPageRevision != nil || receipt.ResponseETag != "") {
		return validationError("failed receipt requires rejected or failed outcome", nil)
	}
	return nil
}

func validateReceiptState(receipt builderapp.CommandReceipt) error {
	if !receipt.Status.Valid() || !jsonValid(receipt.RequestJSON) {
		return validationError("persisted receipt base state is invalid", nil)
	}
	switch receipt.Status {
	case builderapp.ReceiptProcessing:
		if len(receipt.ProcessingToken) != 64 || receipt.ProcessingExpiresAt == nil || receipt.CompletedAt != nil || receipt.ResultRevision != nil || receipt.ResultPageRevision != nil || receipt.ResponseJSON != nil || receipt.ResponseOutcome != "" || receipt.ResponseErrorCode != "" || receipt.ResponseETag != "" {
			return validationError("persisted processing receipt state is invalid", nil)
		}
	case builderapp.ReceiptCompleted:
		if receipt.ProcessingToken != "" || receipt.ProcessingExpiresAt != nil || receipt.CompletedAt == nil || receipt.ResultRevision == nil || (receipt.PageID != "") != (receipt.BasePageRevision != nil) || (receipt.PageID != "") != (receipt.ResultPageRevision != nil) || receipt.ResponseOutcome != builderapp.ResponseSucceeded || receipt.ResponseErrorCode != "" || !jsonValid(receipt.ResponseJSON) {
			return validationError("persisted completed receipt state is invalid", nil)
		}
	case builderapp.ReceiptFailed:
		if receipt.ProcessingToken != "" || receipt.ProcessingExpiresAt != nil || receipt.CompletedAt == nil || receipt.ResultRevision != nil || receipt.ResultPageRevision != nil || receipt.ResponseETag != "" || (receipt.ResponseOutcome != builderapp.ResponseRejected && receipt.ResponseOutcome != builderapp.ResponseFailed) || !stableReceiptErrorCode.MatchString(receipt.ResponseErrorCode) || !jsonValid(receipt.ResponseJSON) {
			return validationError("persisted failed receipt state is invalid", nil)
		}
	}
	return nil
}

func isReceiptBusinessKeyDuplicate(err error) bool {
	var mysqlError *mysql.MySQLError
	return errors.As(err, &mysqlError) && mysqlError.Number == 1062 && strings.Contains(mysqlError.Message, "uq_builder_receipts_document_key")
}

func nullUint64(value sql.NullInt64) *uint64 {
	if !value.Valid {
		return nil
	}
	converted := uint64(value.Int64)
	return &converted
}

func cloneTime(value *time.Time) *time.Time {
	if value == nil {
		return nil
	}
	copy := value.UTC()
	return &copy
}
