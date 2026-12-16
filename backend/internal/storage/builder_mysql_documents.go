package storage

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/go-sql-driver/mysql"
	"yk-web-generator/backend/internal/builderapp"
	"yk-web-generator/backend/internal/personalsite"
)

func (s *mySQLBuilderStore) CreateDocument(ctx context.Context, stored builderapp.StoredDocument) error {
	if err := s.requireTransaction(); err != nil {
		return err
	}
	encoded, err := encodeStoredDocument(stored, s.limits, s.registry)
	if err != nil {
		return err
	}
	row := encoded.document
	_, err = s.exec.ExecContext(ctx, `INSERT INTO yk_builder_documents (id,project_id,template_package_id,template_package_version,source_template_id,source_template_version_number,schema_version,revision,status,default_theme_id,global_settings_json,data_sources_json,asset_ids_json,created_by,updated_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, row.id, row.projectID, row.templatePackageID, row.templatePackageVersion, nullableString(row.sourceTemplateID), nullableUint64(row.sourceTemplateVersion), row.schemaVersion, row.revision, row.status, nullableString(row.defaultThemeID), row.globalSettingsJSON, row.dataSourcesJSON, row.assetIDsJSON, nullableString(row.createdBy), nullableString(row.updatedBy), row.createdAt, row.updatedAt)
	if err := mapCreateDocumentWriteError(err); err != nil {
		return err
	}
	for _, page := range encoded.pages {
		if err := s.insertPage(ctx, page); err != nil {
			return err
		}
	}
	references, err := derivedAssetReferences(stored)
	if err != nil {
		return err
	}
	return s.replaceAssetReferences(ctx, stored.Document.ID, references, stored.UpdatedAt)
}

func mapCreateDocumentWriteError(err error) error {
	if err == nil {
		return nil
	}
	var mysqlError *mysql.MySQLError
	if errors.As(err, &mysqlError) && mysqlError.Number == 1062 && duplicateKeyName(mysqlError.Message) == "uq_builder_documents_project" {
		return fmt.Errorf("create builder document: %w", errors.Join(builderapp.ErrProjectBuilderExists, err))
	}
	return mapWriteError("create builder document", err, builderapp.ErrRepositoryConflict)
}

func duplicateKeyName(message string) string {
	const marker = " for key "
	index := strings.LastIndex(message, marker)
	if index < 0 {
		return ""
	}
	key := strings.Trim(strings.TrimSpace(message[index+len(marker):]), "'`")
	if separator := strings.LastIndexByte(key, '.'); separator >= 0 {
		key = key[separator+1:]
	}
	return key
}

func (s *mySQLBuilderStore) SaveDocument(ctx context.Context, stored builderapp.StoredDocument, save builderapp.SaveSet) error {
	if err := s.requireTransaction(); err != nil {
		return err
	}
	if !save.Pages.Valid() || stored.Revision == 0 || stored.Revision > builderapp.MaxJavaScriptSafeInteger {
		return fmt.Errorf("builder save revision or page mode is invalid: %w", builderapp.ErrValidation)
	}
	encoded, err := encodeStoredDocument(stored, s.limits, s.registry)
	if err != nil {
		return err
	}
	pagesByID := make(map[string]builderPageRow, len(encoded.pages))
	for _, page := range encoded.pages {
		pagesByID[page.id] = page
	}
	if save.Pages == builderapp.PageWriteChanged {
		ids := deduplicateSorted(save.ChangedPageIDs)
		if len(ids) == 0 {
			return fmt.Errorf("changed page set is empty: %w", builderapp.ErrValidation)
		}
		for _, id := range ids {
			_, ok := pagesByID[id]
			if id == "" || !ok {
				return fmt.Errorf("changed page %q is missing: %w", id, builderapp.ErrValidation)
			}
		}
	} else if len(save.ChangedPageIDs) != 0 {
		return fmt.Errorf("page mode cannot name changed pages: %w", builderapp.ErrValidation)
	}
	oldRevision := stored.Revision - 1
	row := encoded.document
	var resultRows uint64
	if save.Global {
		result, err := s.exec.ExecContext(ctx, `UPDATE yk_builder_documents SET template_package_version=?,schema_version=?,revision=?,status=?,default_theme_id=?,global_settings_json=?,data_sources_json=?,asset_ids_json=?,source_template_id=?,source_template_version_number=?,updated_by=?,updated_at=? WHERE id=? AND revision=?`, row.templatePackageVersion, row.schemaVersion, row.revision, row.status, nullableString(row.defaultThemeID), row.globalSettingsJSON, row.dataSourcesJSON, row.assetIDsJSON, nullableString(row.sourceTemplateID), nullableUint64(row.sourceTemplateVersion), nullableString(row.updatedBy), row.updatedAt, row.id, oldRevision)
		if err != nil {
			return mapWriteError("save builder document globals", err, builderapp.ErrValidation)
		}
		resultRows, err = affected(result)
		if err != nil {
			return persistenceError("read builder document update count", err)
		}
	} else {
		result, err := s.exec.ExecContext(ctx, `UPDATE yk_builder_documents SET revision=?,updated_by=?,updated_at=? WHERE id=? AND revision=?`, row.revision, nullableString(row.updatedBy), row.updatedAt, row.id, oldRevision)
		if err != nil {
			return mapWriteError("advance builder document revision", err, builderapp.ErrValidation)
		}
		resultRows, err = affected(result)
		if err != nil {
			return persistenceError("read builder document update count", err)
		}
	}
	if resultRows != 1 {
		return fmt.Errorf("builder document revision predicate matched %d rows: %w", resultRows, builderapp.ErrDocumentConflict)
	}

	switch save.Pages {
	case builderapp.PageWriteChanged:
		ids := deduplicateSorted(save.ChangedPageIDs)
		for _, id := range ids {
			page := pagesByID[id]
			// A zero page revision identifies a page created by this document
			// revision. Existing pages retain optimistic concurrency through the
			// revision predicate below.
			if page.pageRevision == 0 {
				if err := s.insertPage(ctx, page); err != nil {
					return err
				}
				continue
			}
			result, err := s.exec.ExecContext(ctx, `UPDATE yk_builder_pages SET page_key=?,route_path=?,title=?,sort_order=?,page_revision=?,page_json=?,updated_at=? WHERE document_id=? AND id=? AND page_revision=?`, page.pageKey, page.routePath, page.title, page.sortOrder, page.pageRevision, page.pageJSON, page.updatedAt, row.id, page.id, page.pageRevision-1)
			if err != nil {
				return mapWriteError("save changed builder page", err, builderapp.ErrValidation)
			}
			count, err := affected(result)
			if err != nil {
				return persistenceError("read builder page update count", err)
			}
			if count != 1 {
				return fmt.Errorf("builder page revision predicate matched %d rows: %w", count, builderapp.ErrPageConflict)
			}
		}
	case builderapp.PageWriteReplaceAll:
		if _, err := s.exec.ExecContext(ctx, `DELETE FROM yk_builder_pages WHERE document_id=?`, row.id); err != nil {
			return persistenceError("delete replaced builder pages", err)
		}
		pages := append([]builderPageRow(nil), encoded.pages...)
		sort.Slice(pages, func(i, j int) bool { return pages[i].id < pages[j].id })
		for _, page := range pages {
			if err := s.insertPage(ctx, page); err != nil {
				return err
			}
		}
	case builderapp.PageWriteNone:
	}

	references := save.AssetReferences
	if references == nil {
		references, err = derivedAssetReferences(stored)
		if err != nil {
			return err
		}
	}
	return s.replaceAssetReferences(ctx, stored.Document.ID, references, stored.UpdatedAt)
}

func (s *mySQLBuilderStore) insertPage(ctx context.Context, page builderPageRow) error {
	_, err := s.exec.ExecContext(ctx, `INSERT INTO yk_builder_pages (id,document_id,page_key,route_path,title,sort_order,page_revision,page_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`, page.id, page.documentID, page.pageKey, page.routePath, page.title, page.sortOrder, page.pageRevision, page.pageJSON, page.createdAt, page.updatedAt)
	return mapWriteError("insert builder page", err, builderapp.ErrValidation)
}

func (s *mySQLBuilderStore) replaceAssetReferences(ctx context.Context, documentID string, references []builderapp.AssetReference, fallbackCreatedAt time.Time) error {
	if _, err := s.exec.ExecContext(ctx, `DELETE FROM yk_builder_asset_references WHERE document_id=?`, documentID); err != nil {
		return persistenceError("delete builder asset references", err)
	}
	for _, reference := range references {
		if reference.DocumentID == "" {
			reference.DocumentID = documentID
		}
		if reference.DocumentID != documentID || strings.TrimSpace(reference.AssetID) == "" || (reference.PageID == "" && (reference.NodeID != "" || reference.PropertyPath != "")) {
			return fmt.Errorf("builder asset reference scope is invalid: %w", builderapp.ErrValidation)
		}
		if reference.ID == "" {
			reference.ID = stableReferenceID(reference)
		}
		if reference.CreatedAt.IsZero() {
			reference.CreatedAt = fallbackCreatedAt
		}
		_, err := s.exec.ExecContext(ctx, `INSERT INTO yk_builder_asset_references (id,document_id,asset_id,page_id,node_id,property_path,created_at) VALUES (?,?,?,?,?,?,?)`, reference.ID, reference.DocumentID, reference.AssetID, nullableString(reference.PageID), nullableString(reference.NodeID), nullableString(reference.PropertyPath), utcTime(reference.CreatedAt))
		if err := mapWriteError("insert builder asset reference", err, builderapp.ErrValidation); err != nil {
			return err
		}
	}
	return nil
}

// Documents retain the package-local IDs used by the editor. Foreign keys use
// the media IDs assigned during synchronization of the same package version.
type packageMediaIndex struct {
	version string
	ids     map[string]string
}

var personalSiteMediaIndex = sync.OnceValues(func() (packageMediaIndex, error) {
	catalog, err := personalsite.LoadCatalog()
	if err != nil {
		return packageMediaIndex{}, fmt.Errorf("load package media index: %w", err)
	}
	index := packageMediaIndex{version: catalog.PackageVersion, ids: make(map[string]string, len(catalog.Assets))}
	for _, asset := range catalog.Assets {
		index.ids[asset.ID] = builderapp.PackageAssetID(asset.ID)
	}
	return index, nil
})

func derivedAssetReferences(stored builderapp.StoredDocument) ([]builderapp.AssetReference, error) {
	assets := append([]string(nil), stored.Document.AssetIDs...)
	if stored.Document.TemplatePackageID == "personal-site" && len(assets) > 0 {
		index, err := personalSiteMediaIndex()
		if err != nil {
			return nil, err
		}
		if stored.Document.TemplatePackageVersion == index.version {
			for i, id := range assets {
				if mediaID, ok := index.ids[id]; ok {
					assets[i] = mediaID
				}
			}
		}
	}
	assets = deduplicateSorted(assets)
	references := make([]builderapp.AssetReference, 0, len(assets))
	for _, assetID := range assets {
		references = append(references, builderapp.AssetReference{DocumentID: stored.Document.ID, AssetID: assetID, CreatedAt: stored.UpdatedAt})
	}
	return references, nil
}

func stableReferenceID(reference builderapp.AssetReference) string {
	payload := strings.Join([]string{reference.DocumentID, reference.PageID, reference.NodeID, reference.PropertyPath, reference.AssetID}, "\x00")
	sum := sha256.Sum256([]byte(payload))
	return "baref_" + hex.EncodeToString(sum[:])[:58]
}

func deduplicateSorted(values []string) []string {
	seen := make(map[string]struct{}, len(values))
	result := make([]string, 0, len(values))
	for _, value := range values {
		if _, ok := seen[value]; ok {
			continue
		}
		seen[value] = struct{}{}
		result = append(result, value)
	}
	sort.Strings(result)
	return result
}

func affected(result sql.Result) (uint64, error) {
	count, err := result.RowsAffected()
	if err != nil {
		return 0, err
	}
	if count < 0 {
		return 0, fmt.Errorf("negative affected row count")
	}
	return uint64(count), nil
}
