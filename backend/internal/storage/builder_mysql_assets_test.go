package storage

import (
	"encoding/json"
	"errors"
	"testing"
	"time"

	"yk-web-generator/backend/internal/builderapp"
)

func packageAssetRecordFixture() builderapp.PackageAssetRecord {
	width, height := uint32(1200), uint32(900)
	now := time.Date(2026, 7, 18, 1, 2, 3, 456789000, time.UTC)
	return builderapp.PackageAssetRecord{
		ID: "personal-site-gallery-map", OwnerID: builderapp.PackageAssetOwner, Kind: "image", MIMEType: "image/svg+xml", ByteSize: 1176,
		StorageProvider: "public_package", ObjectKey: "personal-site/v1/assets/gallery-map.svg", SHA256: "a99fa85e70826285f27f6f1faee0f519a7d0f9604924ca6648b128368f5e1d99",
		Width: &width, Height: &height, MetadataJSON: json.RawMessage(`{"alt":"Map","license":"Original","licenseSource":"Project","path":"/personal-site/v1/assets/gallery-map.svg","performanceTier":1}`),
		Status: "ready", CreatedAt: now, UpdatedAt: now,
	}
}

func TestPackageAssetPersistenceValidationRejectsMutableIdentityStorageAndHash(t *testing.T) {
	valid := packageAssetRecordFixture()
	if err := validatePersistentPackageAsset(valid); err != nil {
		t.Fatalf("valid record: %v", err)
	}
	cases := map[string]func(*builderapp.PackageAssetRecord){
		"owner":      func(r *builderapp.PackageAssetRecord) { r.OwnerID = "user" },
		"provider":   func(r *builderapp.PackageAssetRecord) { r.StorageProvider = "external" },
		"object key": func(r *builderapp.PackageAssetRecord) { r.ObjectKey = "" },
		"hash":       func(r *builderapp.PackageAssetRecord) { r.SHA256 = "A" + r.SHA256[1:] },
		"metadata budget": func(r *builderapp.PackageAssetRecord) {
			r.MetadataJSON = make(json.RawMessage, maxPackageAssetMetadataBytes+1)
		},
		"metadata shape":  func(r *builderapp.PackageAssetRecord) { r.MetadataJSON = json.RawMessage(`{"unknown":true}`) },
		"sub-microsecond": func(r *builderapp.PackageAssetRecord) { r.CreatedAt = r.CreatedAt.Add(time.Nanosecond) },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			record := valid.Clone()
			mutate(&record)
			if err := validatePersistentPackageAsset(record); !errors.Is(err, builderapp.ErrValidation) {
				t.Fatalf("err=%v", err)
			}
		})
	}
}
