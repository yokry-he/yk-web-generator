package storage

import (
	"encoding/json"
	"errors"
	"slices"
	"sort"
	"testing"
	"time"

	"yk-web-generator/backend/internal/builderapp"
	"yk-web-generator/backend/internal/personalsite"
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

func TestDerivedAssetReferencesUseSynchronizedPersonalSiteMedia(t *testing.T) {
	catalog, err := personalsite.LoadCatalog()
	if err != nil {
		t.Fatal(err)
	}
	for _, template := range catalog.Templates {
		t.Run(template.Slug, func(t *testing.T) {
			doc := template.Document
			original := append([]string(nil), doc.AssetIDs...)
			refs, err := derivedAssetReferences(builderapp.StoredDocument{Document: doc})
			if err != nil {
				t.Fatal(err)
			}
			want := make([]string, 0, len(original))
			for _, id := range original {
				want = append(want, builderapp.PackageAssetID(id))
			}
			sort.Strings(want)
			got := make([]string, 0, len(refs))
			for _, ref := range refs {
				got = append(got, ref.AssetID)
			}
			if !slices.Equal(got, want) || !slices.Equal(doc.AssetIDs, original) {
				t.Fatalf("references = %v, want %v; document = %v", got, want, doc.AssetIDs)
			}
		})
	}
	doc := catalog.Templates[0].Document
	local := doc.AssetIDs[0]
	mediaID := builderapp.PackageAssetID(local)
	doc.AssetIDs = []string{local, mediaID, "uploaded-image"}
	refs, err := derivedAssetReferences(builderapp.StoredDocument{Document: doc})
	if err != nil || len(refs) != 2 || refs[0].AssetID != mediaID || refs[1].AssetID != "uploaded-image" {
		t.Fatalf("mixed references = %v, err = %v", refs, err)
	}
	doc.TemplatePackageID = "another-package"
	refs, err = derivedAssetReferences(builderapp.StoredDocument{Document: doc})
	if err != nil || len(refs) != 3 {
		t.Fatalf("other package references = %v, err = %v", refs, err)
	}
}
