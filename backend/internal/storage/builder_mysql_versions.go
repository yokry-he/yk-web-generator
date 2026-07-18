package storage

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-sql-driver/mysql"
	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapp"
)

const (
	maxCursorEncodedBytes      = 512
	maxCursorDecodedBytes      = 256
	maxCreationReceiptDuration = 365 * 24 * time.Hour
)

func creationReceiptDurationMicros(duration time.Duration) (int64, error) {
	if duration <= 0 || duration > maxCreationReceiptDuration || duration%time.Microsecond != 0 {
		return 0, fmt.Errorf("creation receipt duration must be a positive whole-microsecond value no greater than 365 days: %w", builderapp.ErrInvalidArgument)
	}
	return duration.Microseconds(), nil
}

func creationResponseReadLimit(logicalLimit int) (int, error) {
	const formattingAllowance = 1024
	maxInt := int(^uint(0) >> 1)
	if logicalLimit <= 0 || logicalLimit > (maxInt-formattingAllowance)/2 {
		return 0, fmt.Errorf("creation response JSON read limit is invalid: %w", builderapp.ErrInvalidArgument)
	}
	// MySQL JSON text adds structural spaces when materialized. Bound that wire
	// representation separately, then compact it and enforce the logical bytes.
	return logicalLimit*2 + formattingAllowance, nil
}

func (s *mySQLBuilderStore) CreateVersion(ctx context.Context, version builderapp.StoredVersion) error {
	if err := s.requireTransaction(); err != nil {
		return err
	}
	if err := validatePersistentVersionIdentity(version.DocumentID, version.ID, version.VersionNumber); err != nil {
		return err
	}
	if err := validatePersistentVersionText(version.Label, version.Description); err != nil {
		return err
	}
	if _, err := s.validateVersionSnapshot(version); err != nil {
		return err
	}
	storedJSON, err := encodeLosslessJSONWithinLimit(version.DocumentJSON, s.limits.MaxSnapshotJSONBytes)
	if err != nil {
		return validationError("encode lossless builder version snapshot", err)
	}
	_, err = s.exec.ExecContext(ctx, `INSERT INTO yk_builder_versions (id,document_id,version_number,source_revision,schema_version,label,description,document_json,content_sha256,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`, version.ID, version.DocumentID, version.VersionNumber, version.SourceRevision, version.SchemaVersion, nullableString(version.Label), nullableString(version.Description), storedJSON, version.ContentSHA256, nullableString(version.CreatedBy), utcTime(version.CreatedAt))
	return mapWriteError("create builder version", err, builderapp.ErrValidation)
}

// Version cursor is opaque base64url("version_number:id") and denotes the
// exclusive last row of the previous descending page.
func (s *mySQLBuilderStore) ListVersions(ctx context.Context, documentID string, page builderapp.PageRequest) ([]builderapp.VersionSummary, error) {
	if !builderapp.ValidRepositoryID(documentID) {
		return nil, fmt.Errorf("builder document identity is invalid: %w", builderapp.ErrInvalidArgument)
	}
	if err := s.validatePageRequest(page); err != nil {
		return nil, err
	}
	query := `SELECT id,document_id,version_number,source_revision,schema_version,COALESCE(label,''),COALESCE(description,''),content_sha256,COALESCE(created_by,''),created_at FROM yk_builder_versions WHERE document_id=?`
	args := []any{documentID}
	if page.Cursor != "" {
		number, id, err := decodeVersionCursor(page.Cursor)
		if err != nil {
			return nil, err
		}
		query += ` AND (version_number<? OR (version_number=? AND id<?))`
		args = append(args, number, number, id)
	}
	query += ` ORDER BY version_number DESC,id DESC LIMIT ?`
	args = append(args, page.Limit)
	rows, err := s.exec.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, persistenceError("list builder versions", err)
	}
	defer rows.Close()
	result := []builderapp.VersionSummary{}
	for rows.Next() {
		var version builderapp.VersionSummary
		if err := rows.Scan(&version.ID, &version.DocumentID, &version.VersionNumber, &version.SourceRevision, &version.SchemaVersion, &version.Label, &version.Description, &version.ContentSHA256, &version.CreatedBy, &version.CreatedAt); err != nil {
			return nil, persistenceError("scan builder version", err)
		}
		version.CreatedAt = version.CreatedAt.UTC()
		if err := validatePersistentVersionSummary(version, documentID); err != nil {
			return nil, err
		}
		result = append(result, version)
	}
	if err := rows.Err(); err != nil {
		return nil, persistenceError("iterate builder versions", err)
	}
	return result, nil
}

func (s *mySQLBuilderStore) GetVersion(ctx context.Context, documentID, id string) (builderapp.StoredVersion, error) {
	if !builderapp.ValidRepositoryID(documentID) || !builderapp.ValidRepositoryID(id) {
		return builderapp.StoredVersion{}, fmt.Errorf("builder version identity is invalid: %w", builderapp.ErrInvalidArgument)
	}
	version, err := s.scanRawVersion(s.exec.QueryRowContext(ctx, `SELECT id,document_id,version_number,source_revision,schema_version,COALESCE(label,''),COALESCE(description,''),content_sha256,COALESCE(created_by,''),created_at,document_json FROM yk_builder_versions WHERE document_id=? AND id=?`, documentID, id), documentID)
	if err != nil {
		return builderapp.StoredVersion{}, mapVersionReadError("get builder version", err)
	}
	return version.Clone(), nil
}

func (s *mySQLBuilderStore) GetLatestVersionSummary(ctx context.Context, documentID string) (builderapp.VersionSummary, error) {
	if err := s.requireTransaction(); err != nil {
		return builderapp.VersionSummary{}, err
	}
	if !builderapp.ValidRepositoryID(documentID) {
		return builderapp.VersionSummary{}, fmt.Errorf("builder document identity is invalid: %w", builderapp.ErrInvalidArgument)
	}
	var version builderapp.VersionSummary
	err := s.exec.QueryRowContext(ctx, `SELECT id,document_id,version_number,source_revision,schema_version,COALESCE(label,''),COALESCE(description,''),content_sha256,COALESCE(created_by,''),created_at FROM yk_builder_versions WHERE document_id=? ORDER BY version_number DESC,id DESC LIMIT 1`, documentID).Scan(&version.ID, &version.DocumentID, &version.VersionNumber, &version.SourceRevision, &version.SchemaVersion, &version.Label, &version.Description, &version.ContentSHA256, &version.CreatedBy, &version.CreatedAt)
	if err != nil {
		return builderapp.VersionSummary{}, mapQueryError("get latest builder version", err)
	}
	version.CreatedAt = version.CreatedAt.UTC()
	if err := validatePersistentVersionSummary(version, documentID); err != nil {
		return builderapp.VersionSummary{}, err
	}
	return version, nil
}

func (s *mySQLBuilderStore) GetVersionByChecksum(ctx context.Context, documentID, checksum string) (builderapp.StoredVersion, error) {
	if err := s.requireTransaction(); err != nil {
		return builderapp.StoredVersion{}, err
	}
	if !builderapp.ValidRepositoryID(documentID) || !validSnapshotChecksum(checksum) {
		return builderapp.StoredVersion{}, fmt.Errorf("builder version checksum lookup is invalid: %w", builderapp.ErrInvalidArgument)
	}
	version, err := s.scanRawVersion(s.exec.QueryRowContext(ctx, `SELECT id,document_id,version_number,source_revision,schema_version,COALESCE(label,''),COALESCE(description,''),content_sha256,COALESCE(created_by,''),created_at,document_json FROM yk_builder_versions WHERE document_id=? AND content_sha256=?`, documentID, checksum), documentID)
	if err != nil {
		return builderapp.StoredVersion{}, mapVersionReadError("get builder version by checksum", err)
	}
	if version.DocumentID != documentID || version.ContentSHA256 != checksum {
		return builderapp.StoredVersion{}, validationError("builder checksum lookup returned inconsistent version", nil)
	}
	return version.Clone(), nil
}

func (s *mySQLBuilderStore) scanRawVersion(scanner rowScanner, documentID string) (builderapp.StoredVersion, error) {
	var version builderapp.StoredVersion
	if err := scanner.Scan(&version.ID, &version.DocumentID, &version.VersionNumber, &version.SourceRevision, &version.SchemaVersion, &version.Label, &version.Description, &version.ContentSHA256, &version.CreatedBy, &version.CreatedAt, &version.DocumentJSON); err != nil {
		return builderapp.StoredVersion{}, err
	}
	logical, metadata, err := s.decodeRawSnapshot(version.DocumentJSON)
	if err != nil {
		return builderapp.StoredVersion{}, err
	}
	version.DocumentJSON = logical
	version.CreatedAt = version.CreatedAt.UTC()
	if err := validatePersistentVersionSummary(version.VersionSummary, documentID); err != nil {
		return builderapp.StoredVersion{}, err
	}
	revision, err := builderapp.StorageRevision(metadata.Revision)
	if err != nil || metadata.ID != version.DocumentID || metadata.SchemaVersion != version.SchemaVersion || revision != version.SourceRevision || !validSnapshotDigest(version.ContentSHA256, logical) {
		return builderapp.StoredVersion{}, validationError("builder version snapshot mirrors are inconsistent", nil)
	}
	return version, nil
}

func (s *mySQLBuilderStore) CreateTemplateVersion(ctx context.Context, template builderapp.StoredTemplate, version builderapp.StoredTemplateVersion) error {
	if err := s.requireTransaction(); err != nil {
		return err
	}
	t := template.TemplateSummary
	if err := validatePersistentVersionIdentity(t.ID, version.ID, version.VersionNumber); err != nil {
		return err
	}
	if t.TemplatePackageID == "" || t.TemplatePackageVersion == "" || t.Name == "" || t.Slug == "" || !t.Kind.Valid() || !t.Status.Valid() || (t.Kind == builderapp.TemplateOfficial && t.OwnerID != "") || (t.Kind == builderapp.TemplatePersonal && t.OwnerID == "") || version.TemplateID != t.ID || version.TemplatePackageVersion != t.TemplatePackageVersion || !reflect.DeepEqual(version.Template, t) || t.CurrentVersionNumber == nil || *t.CurrentVersionNumber != version.VersionNumber || *t.CurrentVersionNumber == 0 || *t.CurrentVersionNumber > builderapp.MaxJavaScriptSafeInteger {
		return fmt.Errorf("builder template version metadata is inconsistent: %w", builderapp.ErrValidation)
	}
	storedJSON, err := encodeLosslessJSONWithinLimit(version.DocumentJSON, s.limits.MaxSnapshotJSONBytes)
	if err != nil {
		return validationError("encode lossless builder template snapshot", err)
	}
	existing, err := scanTemplateSummary(s.exec.QueryRowContext(ctx, `SELECT id,template_package_id,template_package_version,owner_id,kind,name,slug,COALESCE(description,''),status,current_version_number,created_at,updated_at FROM yk_builder_templates WHERE id=? FOR UPDATE`, t.ID))
	if errors.Is(err, sql.ErrNoRows) {
		if _, err := s.validateTemplateVersionSnapshot(t, version); err != nil {
			return err
		}
		_, err = s.exec.ExecContext(ctx, `INSERT INTO yk_builder_templates (id,template_package_id,template_package_version,owner_id,kind,name,slug,description,status,current_version_number,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, t.ID, t.TemplatePackageID, t.TemplatePackageVersion, nullableString(t.OwnerID), t.Kind, t.Name, t.Slug, nullableString(t.Description), t.Status, nullableUint64(t.CurrentVersionNumber), utcTime(t.CreatedAt), utcTime(t.UpdatedAt))
		if err := mapWriteError("create builder template", err, builderapp.ErrValidation); err != nil {
			return err
		}
	} else if err != nil {
		return mapTemplateLockError(err)
	} else {
		if err := validateTemplateImmutableIdentity(existing, t); err != nil {
			return err
		}
		if _, err := s.validateTemplateVersionSnapshot(t, version); err != nil {
			return err
		}
		if existing.CurrentVersionNumber != nil && version.VersionNumber <= *existing.CurrentVersionNumber {
			return fmt.Errorf("template version number does not advance: %w", builderapp.ErrRepositoryConflict)
		}
		_, err = s.exec.ExecContext(ctx, `UPDATE yk_builder_templates SET name=?,description=?,status=?,current_version_number=?,updated_at=? WHERE id=?`, t.Name, nullableString(t.Description), t.Status, nullableUint64(t.CurrentVersionNumber), utcTime(t.UpdatedAt), t.ID)
		if err := mapWriteError("update builder template", err, builderapp.ErrValidation); err != nil {
			return err
		}
	}
	_, err = s.exec.ExecContext(ctx, `INSERT INTO yk_builder_template_versions (id,template_id,template_package_version,version_number,schema_version,document_json,content_sha256,release_notes,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`, version.ID, version.TemplateID, version.TemplatePackageVersion, version.VersionNumber, version.SchemaVersion, storedJSON, version.ContentSHA256, nullableString(version.ReleaseNotes), nullableString(version.CreatedBy), utcTime(version.CreatedAt))
	return mapWriteError("create builder template version", err, builderapp.ErrValidation)
}

func mapTemplateLockError(err error) error {
	return mapQueryError("lock builder template", err)
}

func (s *mySQLBuilderStore) ReserveCreationReceipt(ctx context.Context, request builderapp.CreationReceiptReservation) (builderapp.CreationReceiptReservationResult, error) {
	if err := s.requireTransaction(); err != nil {
		return builderapp.CreationReceiptReservationResult{}, err
	}
	leaseMicros, leaseErr := creationReceiptDurationMicros(request.ProcessingLease)
	retentionMicros, retentionErr := creationReceiptDurationMicros(request.Retention)
	if !builderapp.ValidRepositoryID(request.ID) || !builderapp.ValidRepositoryID(request.ActorID) || request.OperationScope != "template_clone" || request.IdempotencyKey == "" || len(request.RequestFingerprint) != 64 || len(request.ProcessingToken) != 64 || leaseErr != nil || retentionErr != nil {
		return builderapp.CreationReceiptReservationResult{}, fmt.Errorf("creation receipt reservation is invalid: %w", builderapp.ErrValidation)
	}
	_, err := s.exec.ExecContext(ctx, `INSERT INTO yk_builder_creation_receipts (id,actor_id,operation_scope,idempotency_key,request_fingerprint,status,project_id,document_id,processing_token,processing_expires_at,response_json,error_code,expires_at,created_at,completed_at) VALUES (?,?,?,?,?,'processing',NULL,NULL,?,TIMESTAMPADD(MICROSECOND,?,UTC_TIMESTAMP(6)),NULL,NULL,TIMESTAMPADD(MICROSECOND,?,UTC_TIMESTAMP(6)),UTC_TIMESTAMP(6),NULL)`, request.ID, request.ActorID, request.OperationScope, request.IdempotencyKey, request.RequestFingerprint, request.ProcessingToken, leaseMicros, retentionMicros)
	if err == nil {
		receipt, readErr := s.LockCreationReceipt(ctx, request.ActorID, request.OperationScope, request.IdempotencyKey)
		if readErr != nil {
			return builderapp.CreationReceiptReservationResult{}, readErr
		}
		receipt.ProcessingLease, receipt.Retention = request.ProcessingLease, request.Retention
		return builderapp.CreationReceiptReservationResult{Disposition: builderapp.ReceiptReserved, Receipt: receipt}, nil
	}
	if !isCreationReceiptBusinessKeyDuplicate(err) {
		return builderapp.CreationReceiptReservationResult{}, mapWriteError("reserve builder creation receipt", err, builderapp.ErrValidation)
	}
	existing, lockErr := s.LockCreationReceipt(ctx, request.ActorID, request.OperationScope, request.IdempotencyKey)
	if lockErr != nil {
		return builderapp.CreationReceiptReservationResult{}, lockErr
	}
	if existing.RequestFingerprint != request.RequestFingerprint {
		return builderapp.CreationReceiptReservationResult{}, builderapp.ErrIdempotencyKeyReused
	}
	if existing.Status != builderapp.ReceiptProcessing {
		return builderapp.CreationReceiptReservationResult{Disposition: builderapp.ReceiptReplay, Receipt: existing.Clone()}, nil
	}
	var leaseActive bool
	if err := s.exec.QueryRowContext(ctx, `SELECT processing_expires_at > UTC_TIMESTAMP(6) FROM yk_builder_creation_receipts WHERE id=?`, existing.ID).Scan(&leaseActive); err != nil {
		return builderapp.CreationReceiptReservationResult{}, persistenceError("read builder creation receipt lease", err)
	}
	if leaseActive {
		return builderapp.CreationReceiptReservationResult{Disposition: builderapp.ReceiptBusy, Receipt: existing.Clone()}, nil
	}
	result, updateErr := s.exec.ExecContext(ctx, `UPDATE yk_builder_creation_receipts SET processing_token=?,processing_expires_at=TIMESTAMPADD(MICROSECOND,?,UTC_TIMESTAMP(6)),expires_at=TIMESTAMPADD(MICROSECOND,?,UTC_TIMESTAMP(6)) WHERE id=? AND status='processing' AND request_fingerprint=? AND processing_expires_at<=UTC_TIMESTAMP(6)`, request.ProcessingToken, leaseMicros, retentionMicros, existing.ID, request.RequestFingerprint)
	if updateErr != nil {
		return builderapp.CreationReceiptReservationResult{}, mapWriteError("take over builder creation receipt", updateErr, builderapp.ErrValidation)
	}
	count, countErr := affected(result)
	if countErr != nil || count != 1 {
		return builderapp.CreationReceiptReservationResult{}, builderapp.ErrRequestInProgress
	}
	existing, lockErr = s.LockCreationReceipt(ctx, request.ActorID, request.OperationScope, request.IdempotencyKey)
	if lockErr != nil {
		return builderapp.CreationReceiptReservationResult{}, lockErr
	}
	existing.ProcessingLease, existing.Retention = request.ProcessingLease, request.Retention
	return builderapp.CreationReceiptReservationResult{Disposition: builderapp.ReceiptReserved, Receipt: existing.Clone()}, nil
}

func isCreationReceiptBusinessKeyDuplicate(err error) bool {
	var mysqlErr *mysql.MySQLError
	return errors.As(err, &mysqlErr) && mysqlErr.Number == 1062 && duplicateKeyName(mysqlErr.Message) == "uq_builder_creation_receipts_actor_scope_key"
}

func (s *mySQLBuilderStore) LockCreationReceipt(ctx context.Context, actorID, scope, key string) (builderapp.CreationReceipt, error) {
	if err := s.requireTransaction(); err != nil {
		return builderapp.CreationReceipt{}, err
	}
	readLimit, limitErr := creationResponseReadLimit(s.limits.MaxCreationResponseJSONBytes)
	if limitErr != nil {
		return builderapp.CreationReceipt{}, limitErr
	}
	var receipt builderapp.CreationReceipt
	var projectID, documentID, token, responseJSON, errorCode sql.NullString
	var responseJSONBytes sql.NullInt64
	var processingExpiresAt, completedAt sql.NullTime
	err := s.exec.QueryRowContext(ctx, `SELECT id,actor_id,operation_scope,idempotency_key,request_fingerprint,status,project_id,document_id,processing_token,processing_expires_at,CASE WHEN response_json IS NULL OR OCTET_LENGTH(CAST(response_json AS CHAR CHARACTER SET utf8mb4))<=? THEN response_json ELSE NULL END,OCTET_LENGTH(CAST(response_json AS CHAR CHARACTER SET utf8mb4)),error_code,expires_at,completed_at FROM yk_builder_creation_receipts WHERE actor_id=? AND operation_scope=? AND idempotency_key=? FOR UPDATE`, readLimit, actorID, scope, key).Scan(&receipt.ID, &receipt.ActorID, &receipt.OperationScope, &receipt.IdempotencyKey, &receipt.RequestFingerprint, &receipt.Status, &projectID, &documentID, &token, &processingExpiresAt, &responseJSON, &responseJSONBytes, &errorCode, &receipt.ExpiresAt, &completedAt)
	if err != nil {
		return builderapp.CreationReceipt{}, mapQueryError("lock builder creation receipt", err)
	}
	receipt.ProjectID, receipt.DocumentID, receipt.ProcessingToken, receipt.ErrorCode = projectID.String, documentID.String, token.String, errorCode.String
	if responseJSONBytes.Valid && responseJSONBytes.Int64 > int64(readLimit) {
		return builderapp.CreationReceipt{}, fmt.Errorf("builder creation receipt response exceeds configured boundary: %w", builderapp.ErrPersistenceUnavailable)
	}
	if processingExpiresAt.Valid {
		receipt.ProcessingExpiresAt = processingExpiresAt.Time.UTC()
	}
	if responseJSON.Valid {
		var compact bytes.Buffer
		if err := json.Compact(&compact, []byte(responseJSON.String)); err != nil || compact.Len() > s.limits.MaxCreationResponseJSONBytes {
			return builderapp.CreationReceipt{}, fmt.Errorf("builder creation receipt response exceeds logical boundary: %w", builderapp.ErrPersistenceUnavailable)
		}
		receipt.ResponseJSON = append(json.RawMessage(nil), compact.Bytes()...)
	}
	if completedAt.Valid {
		value := completedAt.Time.UTC()
		receipt.CompletedAt = &value
	}
	receipt.ExpiresAt = receipt.ExpiresAt.UTC()
	return receipt.Clone(), nil
}

func (s *mySQLBuilderStore) CompleteCreationReceipt(ctx context.Context, receipt builderapp.CreationReceipt) error {
	if err := s.requireTransaction(); err != nil {
		return err
	}
	completed := receipt.Status == builderapp.ReceiptCompleted && receipt.ProjectID != "" && receipt.DocumentID != "" && receipt.ErrorCode == ""
	failed := receipt.Status == builderapp.ReceiptFailed && receipt.ProjectID == "" && receipt.DocumentID == "" && receipt.ErrorCode != ""
	retentionMicros, retentionErr := creationReceiptDurationMicros(receipt.Retention)
	if (!completed && !failed) || !json.Valid(receipt.ResponseJSON) || receipt.CompletedAt == nil || receipt.ProcessingToken == "" || retentionErr != nil {
		return fmt.Errorf("creation receipt completion is invalid: %w", builderapp.ErrValidation)
	}
	if s.limits.MaxCreationResponseJSONBytes <= 0 || len(receipt.ResponseJSON) > s.limits.MaxCreationResponseJSONBytes {
		return fmt.Errorf("creation receipt response exceeds %d bytes: %w", s.limits.MaxCreationResponseJSONBytes, builderapp.ErrLimitExceeded)
	}
	result, err := s.exec.ExecContext(ctx, `UPDATE yk_builder_creation_receipts SET status=?,project_id=?,document_id=?,processing_token=NULL,processing_expires_at=NULL,response_json=?,error_code=?,expires_at=TIMESTAMPADD(MICROSECOND,?,UTC_TIMESTAMP(6)),completed_at=UTC_TIMESTAMP(6) WHERE id=? AND actor_id=? AND operation_scope=? AND idempotency_key=? AND request_fingerprint=? AND processing_token=? AND status='processing'`, receipt.Status, nullableString(receipt.ProjectID), nullableString(receipt.DocumentID), receipt.ResponseJSON, nullableString(receipt.ErrorCode), retentionMicros, receipt.ID, receipt.ActorID, receipt.OperationScope, receipt.IdempotencyKey, receipt.RequestFingerprint, receipt.ProcessingToken)
	if err != nil {
		return mapWriteError("complete builder creation receipt", err, builderapp.ErrValidation)
	}
	count, err := affected(result)
	if err != nil {
		return persistenceError("read creation receipt completion count", err)
	}
	if count != 1 {
		return builderapp.ErrProcessingTokenLost
	}
	return nil
}

const templateListSelectSQL = `SELECT id,template_package_id,template_package_version,owner_id,kind,name,slug,COALESCE(description,''),status,current_version_number,created_at,updated_at FROM yk_builder_templates WHERE template_package_version IS NOT NULL AND TRIM(template_package_version)<>''`

// Template cursor is opaque base64url("updated_at_unix_micro:id") and denotes
// the exclusive last row of the previous descending page.
func (s *mySQLBuilderStore) ListTemplates(ctx context.Context, filter builderapp.TemplateFilter) ([]builderapp.TemplateSummary, error) {
	if err := s.validatePageRequest(filter.Page); err != nil {
		return nil, err
	}
	if filter.Kind != "" && !filter.Kind.Valid() || filter.Status != "" && !filter.Status.Valid() {
		return nil, fmt.Errorf("template filter enum is invalid: %w", builderapp.ErrInvalidArgument)
	}
	// Migration 004 deliberately leaves unknown legacy packages unpinned. They
	// are not loadable under the exact-version contract and must not make an
	// otherwise valid template page fail while scanning one legacy row.
	query := templateListSelectSQL
	args := []any{}
	if filter.PublishedOfficialOrOwner {
		if !builderapp.ValidRepositoryID(filter.VisibilityOwnerID) {
			return nil, fmt.Errorf("template visibility owner is invalid: %w", builderapp.ErrInvalidArgument)
		}
		query += ` AND ((kind='official' AND status='published' AND owner_id IS NULL) OR (kind='personal' AND owner_id=?))`
		args = append(args, filter.VisibilityOwnerID)
	} else if !filter.VisibilityAll && filter.VisibilityOwnerID != "" {
		return nil, fmt.Errorf("template visibility filter is invalid: %w", builderapp.ErrInvalidArgument)
	}
	if filter.OwnerID != "" {
		query += ` AND owner_id=?`
		args = append(args, filter.OwnerID)
	}
	if filter.Kind != "" {
		query += ` AND kind=?`
		args = append(args, filter.Kind)
	}
	if filter.Status != "" {
		query += ` AND status=?`
		args = append(args, filter.Status)
	}
	if filter.TemplatePackageID != "" {
		query += ` AND template_package_id=?`
		args = append(args, filter.TemplatePackageID)
	}
	if filter.Page.Cursor != "" {
		updatedAt, id, err := decodeTemplateCursor(filter.Page.Cursor)
		if err != nil {
			return nil, err
		}
		query += ` AND (updated_at<? OR (updated_at=? AND id<?))`
		args = append(args, updatedAt, updatedAt, id)
	}
	query += ` ORDER BY updated_at DESC,id DESC LIMIT ?`
	args = append(args, filter.Page.Limit)
	rows, err := s.exec.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, persistenceError("list builder templates", err)
	}
	defer rows.Close()
	result := []builderapp.TemplateSummary{}
	for rows.Next() {
		template, err := scanTemplateSummary(rows)
		if err != nil {
			return nil, persistenceError("scan builder template", err)
		}
		result = append(result, template)
	}
	if err := rows.Err(); err != nil {
		return nil, persistenceError("iterate builder templates", err)
	}
	return result, nil
}

func (s *mySQLBuilderStore) GetTemplateVersion(ctx context.Context, templateID string, number *uint64) (builderapp.StoredTemplateVersion, error) {
	return s.getTemplateVersion(ctx, templateID, number, false)
}

func (s *mySQLBuilderStore) GetTemplateVersionForUpdate(ctx context.Context, templateID string, number *uint64) (builderapp.StoredTemplateVersion, error) {
	if err := s.requireTransaction(); err != nil {
		return builderapp.StoredTemplateVersion{}, err
	}
	return s.getTemplateVersion(ctx, templateID, number, true)
}

func (s *mySQLBuilderStore) getTemplateVersion(ctx context.Context, templateID string, number *uint64, forUpdate bool) (builderapp.StoredTemplateVersion, error) {
	if !builderapp.ValidRepositoryID(templateID) || number != nil && (*number == 0 || *number > builderapp.MaxJavaScriptSafeInteger) {
		return builderapp.StoredTemplateVersion{}, fmt.Errorf("template version number is invalid: %w", builderapp.ErrInvalidArgument)
	}
	query := `SELECT t.id,t.template_package_id,t.template_package_version,t.owner_id,t.kind,t.name,t.slug,COALESCE(t.description,''),t.status,t.current_version_number,t.created_at,t.updated_at,v.id,v.template_id,v.template_package_version,v.version_number,v.schema_version,v.document_json,v.content_sha256,COALESCE(v.release_notes,''),COALESCE(v.created_by,''),v.created_at FROM yk_builder_templates t JOIN yk_builder_template_versions v ON v.template_id=t.id WHERE t.id=?`
	args := []any{templateID}
	if number == nil {
		query += ` AND v.version_number=t.current_version_number`
	} else {
		query += ` AND v.version_number=?`
		args = append(args, *number)
	}
	if forUpdate {
		// The joined locking read protects both the mutable template authorization
		// row and the selected immutable version until document creation commits.
		query += ` FOR UPDATE`
	}
	version, err := s.scanRawTemplateVersion(s.exec.QueryRowContext(ctx, query, args...))
	if err != nil {
		return builderapp.StoredTemplateVersion{}, mapVersionReadError("get builder template version", err)
	}
	return version.Clone(), nil
}

func (s *mySQLBuilderStore) GetTemplateVersionByChecksum(ctx context.Context, templateID, checksum string) (builderapp.StoredTemplateVersion, error) {
	if err := s.requireTransaction(); err != nil {
		return builderapp.StoredTemplateVersion{}, err
	}
	if !builderapp.ValidRepositoryID(templateID) || !validSnapshotChecksum(checksum) {
		return builderapp.StoredTemplateVersion{}, fmt.Errorf("template checksum lookup is invalid: %w", builderapp.ErrInvalidArgument)
	}
	query := `SELECT t.id,t.template_package_id,t.template_package_version,t.owner_id,t.kind,t.name,t.slug,COALESCE(t.description,''),t.status,t.current_version_number,t.created_at,t.updated_at,v.id,v.template_id,v.template_package_version,v.version_number,v.schema_version,v.document_json,v.content_sha256,COALESCE(v.release_notes,''),COALESCE(v.created_by,''),v.created_at FROM yk_builder_templates t JOIN yk_builder_template_versions v ON v.template_id=t.id WHERE t.id=? AND v.content_sha256=?`
	version, err := s.scanRawTemplateVersion(s.exec.QueryRowContext(ctx, query, templateID, checksum))
	if err != nil {
		return builderapp.StoredTemplateVersion{}, mapVersionReadError("get builder template version by checksum", err)
	}
	if version.TemplateID != templateID || version.ContentSHA256 != checksum {
		return builderapp.StoredTemplateVersion{}, validationError("template checksum lookup returned inconsistent version", nil)
	}
	return version.Clone(), nil
}

func (s *mySQLBuilderStore) scanRawTemplateVersion(scanner rowScanner) (builderapp.StoredTemplateVersion, error) {
	var version builderapp.StoredTemplateVersion
	var templatePackageVersion, versionPackageVersion, ownerID sql.NullString
	var current sql.NullInt64
	if err := scanner.Scan(&version.Template.ID, &version.Template.TemplatePackageID, &templatePackageVersion, &ownerID, &version.Template.Kind, &version.Template.Name, &version.Template.Slug, &version.Template.Description, &version.Template.Status, &current, &version.Template.CreatedAt, &version.Template.UpdatedAt, &version.ID, &version.TemplateID, &versionPackageVersion, &version.VersionNumber, &version.SchemaVersion, &version.DocumentJSON, &version.ContentSHA256, &version.ReleaseNotes, &version.CreatedBy, &version.CreatedAt); err != nil {
		return builderapp.StoredTemplateVersion{}, err
	}
	if !templatePackageVersion.Valid || strings.TrimSpace(templatePackageVersion.String) == "" || !versionPackageVersion.Valid || strings.TrimSpace(versionPackageVersion.String) == "" {
		return builderapp.StoredTemplateVersion{}, validationError("persistent builder template package version is missing", nil)
	}
	version.Template.TemplatePackageVersion = templatePackageVersion.String
	version.TemplatePackageVersion = versionPackageVersion.String
	version.Template.OwnerID = ownerID.String
	version.Template.CurrentVersionNumber = nullUint64(current)
	version.Template.CreatedAt, version.Template.UpdatedAt, version.CreatedAt = version.Template.CreatedAt.UTC(), version.Template.UpdatedAt.UTC(), version.CreatedAt.UTC()
	if err := validatePersistentTemplateSummary(version.Template); err != nil {
		return builderapp.StoredTemplateVersion{}, err
	}
	logical, metadata, err := s.decodeRawSnapshot(version.DocumentJSON)
	if err != nil {
		return builderapp.StoredTemplateVersion{}, err
	}
	version.DocumentJSON = logical
	if err := validateRawTemplateVersionSnapshot(version.Template, version, metadata); err != nil {
		return builderapp.StoredTemplateVersion{}, err
	}
	return version, nil
}

// decodeRawSnapshot verifies the immutable logical bytes without applying any
// schema migration. Historical rows must remain byte-for-byte addressable; the
// application layer migrates an independently decoded document only when it is
// restored into the mutable draft.
func (s *mySQLBuilderStore) decodeRawSnapshot(snapshot []byte) (json.RawMessage, builder.RawDocumentMetadata, error) {
	logical, err := decodeLosslessJSONWithinLimit(snapshot, s.limits.MaxSnapshotJSONBytes)
	if err != nil {
		return nil, builder.RawDocumentMetadata{}, fmt.Errorf("decode builder snapshot storage envelope: %w", err)
	}
	metadata, canonical, err := builder.InspectRawDocumentJSON(logical)
	if err != nil {
		return nil, builder.RawDocumentMetadata{}, validationError("decode raw builder snapshot", err)
	}
	if !bytes.Equal(logical, canonical) {
		return nil, builder.RawDocumentMetadata{}, validationError("builder snapshot logical bytes are not canonical", nil)
	}
	return append(json.RawMessage(nil), logical...), metadata, nil
}

func mapVersionReadError(operation string, err error) error {
	if errors.Is(err, builderapp.ErrValidation) || errors.Is(err, builderapp.ErrInvalidArgument) || errors.Is(err, builderapp.ErrLimitExceeded) {
		return err
	}
	return mapQueryError(operation, err)
}

func (s *mySQLBuilderStore) validateSnapshot(snapshot []byte) (builder.Document, error) {
	snapshot, err := decodeLosslessJSONWithinLimit(snapshot, s.limits.MaxSnapshotJSONBytes)
	if err != nil {
		return builder.Document{}, fmt.Errorf("decode builder snapshot storage envelope: %w", err)
	}
	var document builder.Document
	if err := decodeSingleJSON(snapshot, &document); err != nil {
		return builder.Document{}, validationError("decode builder snapshot", err)
	}
	registry, err := registryFor(s.registry, document.TemplatePackageID, document.TemplatePackageVersion)
	if err != nil {
		return builder.Document{}, err
	}
	document, err = builder.MigrateDocument(document, registry)
	if err != nil {
		return builder.Document{}, validationError("migrate builder snapshot", err)
	}
	if problems := builder.ValidateDocument(document, registry); len(problems) != 0 {
		return builder.Document{}, validationError("validate builder snapshot", fmt.Errorf("%s at %s", problems[0].Code, problems[0].Path))
	}
	return document, nil
}

func (s *mySQLBuilderStore) validateVersionSnapshot(version builderapp.StoredVersion) (builder.Document, error) {
	if err := validatePersistentVersionIdentity(version.DocumentID, version.ID, version.VersionNumber); err != nil {
		return builder.Document{}, err
	}
	document, err := s.validateSnapshot(version.DocumentJSON)
	if err != nil {
		return builder.Document{}, err
	}
	revision, err := builderapp.StorageRevision(document.Revision)
	if err != nil {
		return builder.Document{}, err
	}
	canonical, err := json.Marshal(document)
	if err != nil {
		return builder.Document{}, validationError("canonicalize builder version snapshot", err)
	}
	if !bytes.Equal(version.DocumentJSON, canonical) || version.DocumentID != document.ID || version.SchemaVersion != document.SchemaVersion || version.SourceRevision != revision || !validSnapshotDigest(version.ContentSHA256, canonical) {
		return builder.Document{}, validationError("builder version snapshot mirrors are inconsistent", nil)
	}
	return document, nil
}

func (s *mySQLBuilderStore) validateTemplateVersionSnapshot(template builderapp.TemplateSummary, version builderapp.StoredTemplateVersion) (builder.Document, error) {
	if err := validatePersistentVersionIdentity(template.ID, version.ID, version.VersionNumber); err != nil {
		return builder.Document{}, err
	}
	if template.CurrentVersionNumber == nil || *template.CurrentVersionNumber == 0 || *template.CurrentVersionNumber > builderapp.MaxJavaScriptSafeInteger {
		return builder.Document{}, validationError("builder template current version is invalid", nil)
	}
	document, err := s.validateSnapshot(version.DocumentJSON)
	if err != nil {
		return builder.Document{}, err
	}
	canonical, err := json.Marshal(document)
	if err != nil {
		return builder.Document{}, validationError("canonicalize builder template snapshot", err)
	}
	if !bytes.Equal(version.DocumentJSON, canonical) || version.TemplateID != template.ID || version.TemplatePackageVersion != template.TemplatePackageVersion || !reflect.DeepEqual(version.Template, template) || version.SchemaVersion != document.SchemaVersion || document.TemplatePackageID != template.TemplatePackageID || document.TemplatePackageVersion != template.TemplatePackageVersion || !validSnapshotDigest(version.ContentSHA256, canonical) {
		return builder.Document{}, validationError("builder template version snapshot mirrors are inconsistent", nil)
	}
	return document, nil
}

func validSnapshotDigest(digest string, payload []byte) bool {
	if !validSnapshotChecksum(digest) {
		return false
	}
	decoded, err := hex.DecodeString(digest)
	if err != nil || len(decoded) != sha256.Size {
		return false
	}
	sum := sha256.Sum256(payload)
	return subtle.ConstantTimeCompare(decoded, sum[:]) == 1
}

func validSnapshotChecksum(digest string) bool {
	if len(digest) != sha256.Size*2 || strings.ToLower(digest) != digest {
		return false
	}
	decoded, err := hex.DecodeString(digest)
	return err == nil && len(decoded) == sha256.Size
}

func validatePersistentVersionSummary(version builderapp.VersionSummary, documentID string) error {
	if err := validatePersistentVersionIdentity(version.DocumentID, version.ID, version.VersionNumber); err != nil {
		return err
	}
	if version.DocumentID != documentID || version.SourceRevision > builderapp.MaxJavaScriptSafeInteger || version.SchemaVersion <= 0 || !validSnapshotChecksum(version.ContentSHA256) || version.CreatedAt.IsZero() || version.CreatedAt.Location() != time.UTC || version.CreatedAt.Year() < 1000 || version.CreatedAt.Year() > 9999 || version.CreatedAt.Nanosecond()%1000 != 0 {
		return validationError("persistent builder version summary is invalid", nil)
	}
	return validatePersistentVersionText(version.Label, version.Description)
}

func validateRawTemplateVersionSnapshot(template builderapp.TemplateSummary, version builderapp.StoredTemplateVersion, metadata builder.RawDocumentMetadata) error {
	if err := validatePersistentVersionIdentity(template.ID, version.ID, version.VersionNumber); err != nil {
		return err
	}
	rawPackageVersionMatches := metadata.TemplatePackageVersion == template.TemplatePackageVersion
	if metadata.SchemaVersion < builder.CurrentSchemaVersion {
		rawPackageVersionMatches = metadata.TemplatePackageVersion == ""
	}
	if template.CurrentVersionNumber == nil || *template.CurrentVersionNumber == 0 || *template.CurrentVersionNumber > builderapp.MaxJavaScriptSafeInteger || version.TemplateID != template.ID || version.TemplatePackageVersion != template.TemplatePackageVersion || !reflect.DeepEqual(version.Template, template) || version.SchemaVersion <= 0 || version.SchemaVersion != metadata.SchemaVersion || metadata.TemplatePackageID != template.TemplatePackageID || !rawPackageVersionMatches || !validSnapshotDigest(version.ContentSHA256, version.DocumentJSON) {
		return validationError("builder template version snapshot mirrors are inconsistent", nil)
	}
	return nil
}

func validateTemplateImmutableIdentity(existing, requested builderapp.TemplateSummary) error {
	createdEqual := existing.CreatedAt.UTC().Truncate(time.Microsecond).Equal(requested.CreatedAt.UTC().Truncate(time.Microsecond))
	if existing.ID != requested.ID || existing.TemplatePackageID != requested.TemplatePackageID || existing.TemplatePackageVersion != requested.TemplatePackageVersion || existing.OwnerID != requested.OwnerID || existing.Kind != requested.Kind || existing.Slug != requested.Slug || !createdEqual {
		return fmt.Errorf("builder template immutable identity changed: %w", builderapp.ErrTemplateImmutable)
	}
	return nil
}

func validatePersistentVersionIdentity(masterID, versionID string, versionNumber uint64) error {
	if !builderapp.ValidRepositoryID(masterID) || !builderapp.ValidRepositoryID(versionID) || versionNumber == 0 || versionNumber > builderapp.MaxJavaScriptSafeInteger {
		return validationError("persistent builder record identity or version is invalid", nil)
	}
	return nil
}

func validatePersistentVersionText(label, description string) error {
	if !utf8.ValidString(label) || !utf8.ValidString(description) || utf8.RuneCountInString(label) > 190 || len(description) > 65535 {
		return validationError("builder version label or description is invalid", nil)
	}
	return nil
}

func (s *mySQLBuilderStore) validatePageRequest(page builderapp.PageRequest) error {
	if page.Limit <= 0 || page.Limit > s.limits.MaxPageSize {
		return fmt.Errorf("builder page size is invalid: %w", builderapp.ErrInvalidArgument)
	}
	return nil
}

func scanTemplateSummary(scanner rowScanner) (builderapp.TemplateSummary, error) {
	var template builderapp.TemplateSummary
	var templatePackageVersion, ownerID sql.NullString
	var current sql.NullInt64
	if err := scanner.Scan(&template.ID, &template.TemplatePackageID, &templatePackageVersion, &ownerID, &template.Kind, &template.Name, &template.Slug, &template.Description, &template.Status, &current, &template.CreatedAt, &template.UpdatedAt); err != nil {
		return builderapp.TemplateSummary{}, err
	}
	if !templatePackageVersion.Valid || strings.TrimSpace(templatePackageVersion.String) == "" {
		return builderapp.TemplateSummary{}, validationError("persistent builder template package version is missing", nil)
	}
	template.TemplatePackageVersion = templatePackageVersion.String
	template.OwnerID = ownerID.String
	template.CurrentVersionNumber = nullUint64(current)
	template.CreatedAt, template.UpdatedAt = template.CreatedAt.UTC(), template.UpdatedAt.UTC()
	if err := validatePersistentTemplateSummary(template); err != nil {
		return builderapp.TemplateSummary{}, err
	}
	return template, nil
}

func validatePersistentTemplateSummary(template builderapp.TemplateSummary) error {
	ownerValid := template.Kind == builderapp.TemplateOfficial && template.OwnerID == "" || template.Kind == builderapp.TemplatePersonal && builderapp.ValidRepositoryID(template.OwnerID)
	currentValid := template.CurrentVersionNumber == nil || *template.CurrentVersionNumber > 0 && *template.CurrentVersionNumber <= builderapp.MaxJavaScriptSafeInteger
	if !builderapp.ValidRepositoryID(template.ID) || strings.TrimSpace(template.TemplatePackageID) == "" || strings.TrimSpace(template.TemplatePackageVersion) == "" || !template.Kind.Valid() || !template.Status.Valid() || !ownerValid || strings.TrimSpace(template.Name) == "" || !utf8.ValidString(template.Name) || utf8.RuneCountInString(template.Name) > 190 || !validPersistentTemplateSlug(template.Slug) || !utf8.ValidString(template.Description) || len(template.Description) > 65535 || !currentValid || template.CreatedAt.IsZero() || template.UpdatedAt.IsZero() || template.CreatedAt.Location() != time.UTC || template.UpdatedAt.Location() != time.UTC || template.CreatedAt.Year() < 1000 || template.UpdatedAt.Year() > 9999 || template.CreatedAt.Nanosecond()%1000 != 0 || template.UpdatedAt.Nanosecond()%1000 != 0 || template.UpdatedAt.Before(template.CreatedAt) {
		return validationError("persistent builder template summary is invalid", nil)
	}
	return nil
}

func validPersistentTemplateSlug(slug string) bool {
	if len(slug) == 0 || len(slug) > 190 {
		return false
	}
	previousHyphen := false
	for index, char := range []byte(slug) {
		if char == '-' {
			if index == 0 || index == len(slug)-1 || previousHyphen {
				return false
			}
			previousHyphen = true
			continue
		}
		previousHyphen = false
		if char < 'a' || char > 'z' {
			if char < '0' || char > '9' {
				return false
			}
		}
	}
	return true
}

func decodeVersionCursor(cursor string) (uint64, string, error) {
	if len(cursor) == 0 || len(cursor) > maxCursorEncodedBytes {
		return 0, "", fmt.Errorf("version cursor is invalid: %w", builderapp.ErrInvalidArgument)
	}
	decoded, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil || len(decoded) == 0 || len(decoded) > maxCursorDecodedBytes {
		return 0, "", fmt.Errorf("version cursor is invalid: %w", builderapp.ErrInvalidArgument)
	}
	parts := strings.Split(string(decoded), ":")
	if len(parts) != 2 || !builderapp.ValidRepositoryID(parts[1]) {
		return 0, "", fmt.Errorf("version cursor is invalid: %w", builderapp.ErrInvalidArgument)
	}
	number, err := strconv.ParseUint(parts[0], 10, 64)
	if err != nil || number == 0 || number > builderapp.MaxJavaScriptSafeInteger {
		return 0, "", fmt.Errorf("version cursor is invalid: %w", builderapp.ErrInvalidArgument)
	}
	return number, parts[1], nil
}

func decodeTemplateCursor(cursor string) (time.Time, string, error) {
	if len(cursor) == 0 || len(cursor) > maxCursorEncodedBytes {
		return time.Time{}, "", fmt.Errorf("template cursor is invalid: %w", builderapp.ErrInvalidArgument)
	}
	decoded, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil || len(decoded) == 0 || len(decoded) > maxCursorDecodedBytes {
		return time.Time{}, "", fmt.Errorf("template cursor is invalid: %w", builderapp.ErrInvalidArgument)
	}
	parts := strings.Split(string(decoded), ":")
	if len(parts) != 2 || !builderapp.ValidRepositoryID(parts[1]) {
		return time.Time{}, "", fmt.Errorf("template cursor is invalid: %w", builderapp.ErrInvalidArgument)
	}
	micros, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil {
		return time.Time{}, "", fmt.Errorf("template cursor is invalid: %w", builderapp.ErrInvalidArgument)
	}
	value := time.UnixMicro(micros).UTC()
	if value.Year() < 1000 || value.Year() > 9999 || value.Nanosecond()%1000 != 0 {
		return time.Time{}, "", fmt.Errorf("template cursor is invalid: %w", builderapp.ErrInvalidArgument)
	}
	return value, parts[1], nil
}
