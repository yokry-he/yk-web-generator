package storage

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"unicode/utf8"

	"yk-web-generator/backend/internal/builderapp"
)

const maxPackageAssetMetadataBytes = 64 * 1024

// GetPackageAsset locks one immutable package asset record in the caller's
// transaction. Synchronization uses this lock to serialize verify-or-create;
// records are never updated or deleted by the Builder package boundary.
func (s *mySQLBuilderStore) GetPackageAsset(ctx context.Context, id string) (builderapp.PackageAssetRecord, error) {
	if err := s.requireTransaction(); err != nil {
		return builderapp.PackageAssetRecord{}, err
	}
	if !builderapp.ValidRepositoryID(id) {
		return builderapp.PackageAssetRecord{}, builderapp.ErrInvalidArgument
	}
	var record builderapp.PackageAssetRecord
	var width, height sql.NullInt64
	var metadata json.RawMessage
	err := s.exec.QueryRowContext(ctx, `SELECT id,owner_id,kind,mime_type,byte_size,storage_provider,object_key,sha256,width,height,metadata_json,status,created_at,updated_at FROM yk_media_assets WHERE id=? FOR UPDATE`, id).Scan(
		&record.ID, &record.OwnerID, &record.Kind, &record.MIMEType, &record.ByteSize, &record.StorageProvider, &record.ObjectKey, &record.SHA256,
		&width, &height, &metadata, &record.Status, &record.CreatedAt, &record.UpdatedAt,
	)
	if err != nil {
		return builderapp.PackageAssetRecord{}, mapQueryError("get builder package asset", err)
	}
	if width.Valid {
		if width.Int64 <= 0 || width.Int64 > math.MaxUint32 {
			return builderapp.PackageAssetRecord{}, validationError("package asset width is invalid", nil)
		}
		value := uint32(width.Int64)
		record.Width = &value
	}
	if height.Valid {
		if height.Int64 <= 0 || height.Int64 > math.MaxUint32 {
			return builderapp.PackageAssetRecord{}, validationError("package asset height is invalid", nil)
		}
		value := uint32(height.Int64)
		record.Height = &value
	}
	if len(metadata) == 0 || len(metadata) > maxPackageAssetMetadataBytes || !json.Valid(metadata) {
		return builderapp.PackageAssetRecord{}, validationError("package asset metadata is invalid", nil)
	}
	record.MetadataJSON = append(json.RawMessage(nil), metadata...)
	record.CreatedAt, record.UpdatedAt = record.CreatedAt.UTC(), record.UpdatedAt.UTC()
	if err := validatePersistentPackageAsset(record); err != nil {
		return builderapp.PackageAssetRecord{}, err
	}
	return record.Clone(), nil
}

// CreatePackageAsset inserts a new immutable registration. Duplicate identity,
// owner/hash, or storage/object constraints are reported as repository
// conflicts; the application re-reads before deciding whether it is identical.
func (s *mySQLBuilderStore) CreatePackageAsset(ctx context.Context, record builderapp.PackageAssetRecord) error {
	if err := s.requireTransaction(); err != nil {
		return err
	}
	if err := validatePersistentPackageAsset(record); err != nil {
		return err
	}
	if len(record.MetadataJSON) > maxPackageAssetMetadataBytes {
		return validationError("package asset metadata exceeds byte budget", nil)
	}
	var metadata bytes.Buffer
	if err := json.Compact(&metadata, record.MetadataJSON); err != nil {
		return validationError("compact package asset metadata", err)
	}
	_, err := s.exec.ExecContext(ctx, `INSERT INTO yk_media_assets (id,owner_id,kind,mime_type,byte_size,storage_provider,object_key,sha256,width,height,metadata_json,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		record.ID, record.OwnerID, record.Kind, record.MIMEType, record.ByteSize, record.StorageProvider, record.ObjectKey, record.SHA256,
		nullableUint32(record.Width), nullableUint32(record.Height), metadata.Bytes(), record.Status, utcTime(record.CreatedAt), utcTime(record.UpdatedAt),
	)
	return mapWriteError("create builder package asset", err, builderapp.ErrValidation)
}

func validatePersistentPackageAsset(record builderapp.PackageAssetRecord) error {
	if err := builderapp.ValidatePackageAssetRecord(record); err != nil {
		return err
	}
	if !builderapp.ValidRepositoryID(record.ID) || record.OwnerID != builderapp.PackageAssetOwner || record.Kind != "image" ||
		!utf8.ValidString(record.MIMEType) || strings.TrimSpace(record.MIMEType) == "" || len(record.MIMEType) > 190 || record.ByteSize < 0 ||
		record.StorageProvider != "public_package" || strings.TrimSpace(record.ObjectKey) == "" || len(record.ObjectKey) > 512 ||
		len(record.SHA256) != 64 || record.Width == nil || record.Height == nil || *record.Width == 0 || *record.Height == 0 ||
		len(record.MetadataJSON) == 0 || len(record.MetadataJSON) > maxPackageAssetMetadataBytes || !json.Valid(record.MetadataJSON) || record.Status != "ready" ||
		record.CreatedAt.IsZero() || record.UpdatedAt.IsZero() || record.CreatedAt.Location() != record.UpdatedAt.Location() || record.CreatedAt.Location().String() != "UTC" ||
		record.CreatedAt.Nanosecond()%1000 != 0 || record.UpdatedAt.Nanosecond()%1000 != 0 || record.UpdatedAt.Before(record.CreatedAt) {
		return fmt.Errorf("package asset record is invalid: %w", builderapp.ErrValidation)
	}
	for _, char := range record.SHA256 {
		if !(char >= '0' && char <= '9' || char >= 'a' && char <= 'f') {
			return fmt.Errorf("package asset checksum is invalid: %w", builderapp.ErrValidation)
		}
	}
	return nil
}

func nullableUint32(value *uint32) any {
	if value == nil {
		return nil
	}
	return *value
}
