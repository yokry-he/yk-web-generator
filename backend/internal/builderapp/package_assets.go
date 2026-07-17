package builderapp

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"reflect"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"yk-web-generator/backend/internal/personalsite"
)

const (
	PackageAssetOwner           = "system_personal_site"
	packageAssetStorageProvider = "public_package"
	packageAssetStatus          = "ready"
)

var packageAssetSHA256 = regexp.MustCompile(`^[a-f0-9]{64}$`)

type packageAssetMetadata struct {
	Alt             string `json:"alt"`
	License         string `json:"license"`
	LicenseSource   string `json:"licenseSource"`
	Path            string `json:"path"`
	PerformanceTier int    `json:"performanceTier"`
}

func PackageAssetID(catalogID string) string { return "personal-site-" + catalogID }

func packageAssetRecord(asset personalsite.PackageAsset, now time.Time) (PackageAssetRecord, error) {
	metadata, err := json.Marshal(packageAssetMetadata{asset.Alt, asset.License, asset.LicenseSource, asset.Path, asset.PerformanceTier})
	if err != nil {
		return PackageAssetRecord{}, fmt.Errorf("encode package asset metadata: %w", err)
	}
	width, height := uint32(asset.Width), uint32(asset.Height)
	return PackageAssetRecord{
		ID: PackageAssetID(asset.ID), OwnerID: PackageAssetOwner, Kind: "image",
		MIMEType: asset.MIMEType, ByteSize: int64(asset.ByteSize), StorageProvider: packageAssetStorageProvider,
		ObjectKey: asset.StorageKey, SHA256: asset.SHA256, Width: &width, Height: &height,
		MetadataJSON: metadata, Status: packageAssetStatus, CreatedAt: now, UpdatedAt: now,
	}, nil
}

// ValidatePackageAssetRecord enforces the complete immutable package-owned
// media contract at both application and persistence boundaries.
func ValidatePackageAssetRecord(record PackageAssetRecord) error {
	validTime := func(value time.Time) bool {
		return !value.IsZero() && value.Location() == time.UTC && value.Nanosecond()%1000 == 0
	}
	if !ValidRepositoryID(record.ID) || record.OwnerID != PackageAssetOwner || record.Kind != "image" ||
		!utf8.ValidString(record.MIMEType) || strings.TrimSpace(record.MIMEType) == "" || record.ByteSize < 0 ||
		record.StorageProvider != packageAssetStorageProvider || strings.TrimSpace(record.ObjectKey) == "" || len(record.ObjectKey) > 512 ||
		!packageAssetSHA256.MatchString(record.SHA256) || record.Width == nil || record.Height == nil || *record.Width == 0 || *record.Height == 0 ||
		record.Status != packageAssetStatus || !json.Valid(record.MetadataJSON) || !validTime(record.CreatedAt) || !validTime(record.UpdatedAt) || record.UpdatedAt.Before(record.CreatedAt) {
		return ErrValidation
	}
	var metadata packageAssetMetadata
	decoder := json.NewDecoder(bytes.NewReader(record.MetadataJSON))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&metadata) != nil || decoder.Decode(&struct{}{}) == nil || strings.TrimSpace(metadata.Alt) == "" || strings.TrimSpace(metadata.License) == "" || strings.TrimSpace(metadata.LicenseSource) == "" || strings.TrimSpace(metadata.Path) == "" || metadata.PerformanceTier < 1 || metadata.PerformanceTier > 3 {
		return ErrValidation
	}
	return nil
}

func packageAssetImmutableEqual(existing, expected PackageAssetRecord) bool {
	return existing.ID == expected.ID && existing.OwnerID == expected.OwnerID && existing.Kind == expected.Kind &&
		existing.MIMEType == expected.MIMEType && existing.ByteSize == expected.ByteSize &&
		existing.StorageProvider == expected.StorageProvider && existing.ObjectKey == expected.ObjectKey &&
		existing.SHA256 == expected.SHA256 && reflect.DeepEqual(existing.Width, expected.Width) && reflect.DeepEqual(existing.Height, expected.Height) &&
		packageAssetMetadataEqual(existing.MetadataJSON, expected.MetadataJSON) && existing.Status == expected.Status
}

func packageAssetMetadataEqual(left, right json.RawMessage) bool {
	var a, b packageAssetMetadata
	return decodePackageAssetMetadata(left, &a) == nil && decodePackageAssetMetadata(right, &b) == nil && reflect.DeepEqual(a, b)
}

func decodePackageAssetMetadata(raw json.RawMessage, target *packageAssetMetadata) error {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		return err
	}
	if err := decoder.Decode(&struct{}{}); err == nil {
		return ErrValidation
	}
	return nil
}

func validPackageAssetBytes(record PackageAssetRecord, asset personalsite.PackageAsset) bool {
	digest := sha256.Sum256(asset.CanonicalBytes)
	return int64(len(asset.CanonicalBytes)) == record.ByteSize && hex.EncodeToString(digest[:]) == record.SHA256
}
