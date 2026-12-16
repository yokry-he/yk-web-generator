package builderapp

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"yk-web-generator/backend/internal/builder"
)

const (
	maxVersionLabelRunes       = 190
	maxVersionDescriptionBytes = 65535
)

type CreateVersionRequest struct {
	Label        string
	Description  string
	BaseRevision uint64
}

type RestoreVersionRequest struct {
	BaseRevision uint64
}

type VersionPage struct {
	Versions   []VersionSummary
	NextCursor string
}

func (service *Service) CreateVersion(ctx context.Context, actor Actor, documentID string, request CreateVersionRequest) (StoredVersion, error) {
	projection, err := service.authorizeVersionDocument(ctx, actor, documentID)
	if err != nil {
		return StoredVersion{}, err
	}
	if request.BaseRevision > MaxJavaScriptSafeInteger || !validVersionText(request.Label, request.Description) {
		return StoredVersion{}, ErrInvalidArgument
	}
	var result StoredVersion
	created := false
	err = service.transactions.WithinTransaction(ctx, func(store Store) error {
		current, err := service.lockVersionDocument(ctx, store, actor, projection)
		if err != nil {
			return err
		}
		if current.Status != DocumentDraft {
			return fmt.Errorf("archived builder document cannot be versioned: %w", ErrValidation)
		}
		if current.Revision != request.BaseRevision {
			return ErrDocumentConflict
		}
		snapshot, checksum, err := service.canonicalCurrentVersionSnapshot(current)
		if err != nil {
			return err
		}
		latest, duplicate, err := findVersionState(ctx, store, documentID, checksum)
		if err != nil {
			return err
		}
		if duplicate != nil {
			result = duplicate.Clone()
			return nil
		}
		if latest >= MaxJavaScriptSafeInteger {
			return ErrRevisionOutOfRange
		}
		id, err := service.newID(versionIDPrefix)
		if err != nil {
			return err
		}
		result = StoredVersion{VersionSummary: VersionSummary{ID: id, DocumentID: documentID, VersionNumber: latest + 1, SourceRevision: current.Revision, SchemaVersion: current.Document.SchemaVersion, Label: request.Label, Description: request.Description, ContentSHA256: checksum, CreatedBy: actor.ID, CreatedAt: service.clock.Now().UTC()}, DocumentJSON: snapshot}
		if err := store.CreateVersion(ctx, result); err != nil {
			return err
		}
		created = true
		return nil
	})
	if err != nil {
		return StoredVersion{}, service.withConflictAudit(ctx, actor, documentID, err)
	}
	if created {
		service.recordBestEffortAudit(ctx, actor, auditVersionCreated, result.ID, AuditOutcomeSuccess, map[string]string{"documentId": documentID, "sourceRevision": auditRevision(result.SourceRevision), "versionNumber": auditRevision(result.VersionNumber)})
	}
	return result.Clone(), nil
}

func (service *Service) ListVersions(ctx context.Context, actor Actor, documentID string, page PageRequest) (VersionPage, error) {
	if _, err := service.authorizeVersionDocument(ctx, actor, documentID); err != nil {
		return VersionPage{}, err
	}
	normalized, err := service.normalizeVersionPage(page)
	if err != nil {
		return VersionPage{}, err
	}
	versions, err := service.read.ListVersions(ctx, documentID, normalized)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return VersionPage{}, ErrNotFound
		}
		return VersionPage{}, err
	}
	for _, version := range versions {
		if err := validateVersionSummary(version, documentID); err != nil {
			return VersionPage{}, err
		}
	}
	result := VersionPage{Versions: append([]VersionSummary(nil), versions...)}
	if len(result.Versions) == normalized.Limit {
		last := result.Versions[len(result.Versions)-1]
		result.NextCursor = encodeVersionCursor(last.VersionNumber, last.ID)
	}
	return result, nil
}

func (service *Service) GetVersion(ctx context.Context, actor Actor, documentID, versionID string) (StoredVersion, error) {
	if _, err := service.authorizeVersionDocument(ctx, actor, documentID); err != nil {
		return StoredVersion{}, err
	}
	if !ValidRepositoryID(versionID) {
		return StoredVersion{}, ErrInvalidArgument
	}
	version, err := service.read.GetVersion(ctx, documentID, versionID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return StoredVersion{}, ErrNotFound
		}
		return StoredVersion{}, err
	}
	if _, err := decodeAndVerifyStoredVersion(version, documentID); err != nil {
		return StoredVersion{}, err
	}
	return version.Clone(), nil
}

func (service *Service) RestoreVersion(ctx context.Context, actor Actor, documentID, versionID string, request RestoreVersionRequest) (DocumentResult, error) {
	projection, err := service.authorizeVersionDocument(ctx, actor, documentID)
	if err != nil {
		return DocumentResult{}, err
	}
	if !ValidRepositoryID(versionID) || request.BaseRevision > MaxJavaScriptSafeInteger {
		return DocumentResult{}, ErrInvalidArgument
	}
	var restored StoredDocument
	err = service.transactions.WithinTransaction(ctx, func(store Store) error {
		current, err := service.lockVersionDocument(ctx, store, actor, projection)
		if err != nil {
			return err
		}
		if current.Status != DocumentDraft {
			return fmt.Errorf("archived builder document cannot be restored: %w", ErrValidation)
		}
		if current.Revision != request.BaseRevision {
			return ErrDocumentConflict
		}
		if current.Revision >= MaxJavaScriptSafeInteger {
			return ErrRevisionOutOfRange
		}
		target, err := store.GetVersion(ctx, documentID, versionID)
		if err != nil {
			if errors.Is(err, ErrNotFound) {
				return ErrNotFound
			}
			return err
		}
		targetMetadata, err := decodeAndVerifyStoredVersion(target, documentID)
		if err != nil {
			return err
		}
		if targetMetadata.TemplatePackageID != current.Document.TemplatePackageID || targetMetadata.TemplatePackageVersion != "" && targetMetadata.TemplatePackageVersion != current.Document.TemplatePackageVersion {
			return fmt.Errorf("builder version ownership differs from current document: %w", ErrValidation)
		}
		registry, err := service.registry.RegistryFor(current.Document.TemplatePackageID, current.Document.TemplatePackageVersion)
		if err != nil {
			return err
		}
		var migrations *builder.MigrationRegistry
		if targetMetadata.SchemaVersion < builder.CurrentSchemaVersion {
			provider, ok := service.registry.(MigrationRegistryProvider)
			if !ok {
				return fmt.Errorf("builder template package has no migration registry: %w", ErrTemplatePackageUnsupported)
			}
			migrations, err = provider.MigrationRegistryFor(targetMetadata.TemplatePackageID)
			if err != nil {
				return err
			}
		}
		targetDocument, err := builder.MigrateRawDocumentJSON(target.DocumentJSON, migrations, registry)
		if err != nil {
			return fmt.Errorf("migrate builder version from raw JSON: %w: %v", ErrValidation, err)
		}
		targetRevision, revisionErr := StorageRevision(targetDocument.Revision)
		if revisionErr != nil || targetDocument.ID != documentID || targetDocument.SchemaVersion != builder.CurrentSchemaVersion || targetRevision != target.SourceRevision || targetDocument.ProjectID != current.Document.ProjectID || targetDocument.TemplatePackageID != current.Document.TemplatePackageID || targetDocument.TemplatePackageVersion != current.Document.TemplatePackageVersion {
			return fmt.Errorf("migrated builder version mirrors or ownership differ from current document: %w", ErrValidation)
		}
		if _, _, err := service.ensureProtectionVersion(ctx, store, actor, current); err != nil {
			return err
		}
		targetDocument.ID = current.Document.ID
		targetDocument.ProjectID = current.Document.ProjectID
		targetDocument.TemplatePackageID = current.Document.TemplatePackageID
		targetDocument.Revision = int(current.Revision + 1)
		if problems := builder.ValidateDocument(targetDocument, registry); len(problems) != 0 {
			return fmt.Errorf("validate restored builder version %s at %s: %w", problems[0].Code, problems[0].Path, ErrValidation)
		}
		if err := validateCreateDocumentPageCount(targetDocument, service.limits); err != nil {
			return err
		}
		if err := validatePersistentDocumentPages(targetDocument); err != nil {
			return err
		}
		if err := validateCanonicalPageSizes(targetDocument, service.limits); err != nil {
			return err
		}
		pageRevisions := make(map[string]uint64, len(targetDocument.Pages))
		for _, page := range targetDocument.Pages {
			if prior, ok := current.PageRevisions[page.ID]; ok {
				if prior >= MaxJavaScriptSafeInteger {
					return ErrRevisionOutOfRange
				}
				pageRevisions[page.ID] = prior + 1
			} else {
				pageRevisions[page.ID] = 0
			}
		}
		restored = current
		restored.Document, restored.Revision, restored.PageRevisions = targetDocument, current.Revision+1, pageRevisions
		restored.UpdatedBy, restored.UpdatedAt = actor.ID, service.clock.Now().UTC()
		return store.SaveDocument(ctx, restored, SaveSet{Global: true, Pages: PageWriteReplaceAll})
	})
	if err != nil {
		return DocumentResult{}, service.withConflictAudit(ctx, actor, documentID, err)
	}
	result, err := documentResult(restored)
	if err != nil {
		return DocumentResult{}, err
	}
	service.recordBestEffortAudit(ctx, actor, auditVersionRestored, documentID, AuditOutcomeSuccess, map[string]string{"versionId": versionID, "revision": auditRevision(restored.Revision)})
	return result, nil
}

func (service *Service) authorizeVersionDocument(ctx context.Context, actor Actor, documentID string) (DocumentProjectAccess, error) {
	if service == nil || strings.TrimSpace(actor.ID) == "" || !ValidRepositoryID(documentID) {
		return DocumentProjectAccess{}, ErrInvalidArgument
	}
	projection, err := service.read.GetDocumentProject(ctx, documentID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return DocumentProjectAccess{}, ErrNotFound
		}
		return DocumentProjectAccess{}, err
	}
	if projection.DocumentID != documentID || !ValidRepositoryID(projection.ProjectID) || projection.ProjectCreatedBy != actor.ID && !actor.HasPermission(adminPermission) {
		return DocumentProjectAccess{}, ErrNotFound
	}
	return projection, nil
}

func (service *Service) lockVersionDocument(ctx context.Context, store Store, actor Actor, projection DocumentProjectAccess) (StoredDocument, error) {
	project, err := store.GetProject(ctx, projection.ProjectID, LockUpdate)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return StoredDocument{}, ErrNotFound
		}
		return StoredDocument{}, err
	}
	if project.ID != projection.ProjectID || !service.actorCanAccessProject(actor, project) {
		return StoredDocument{}, ErrNotFound
	}
	current, err := store.GetDocument(ctx, projection.DocumentID, LockUpdate)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return StoredDocument{}, ErrNotFound
		}
		return StoredDocument{}, err
	}
	if current.Document.ID != projection.DocumentID || current.Document.ProjectID != projection.ProjectID {
		return StoredDocument{}, ErrNotFound
	}
	return current, nil
}

func (service *Service) canonicalCurrentVersionSnapshot(current StoredDocument) (json.RawMessage, string, error) {
	if current.Revision > MaxJavaScriptSafeInteger {
		return nil, "", ErrRevisionOutOfRange
	}
	registry, err := service.registry.RegistryFor(current.Document.TemplatePackageID, current.Document.TemplatePackageVersion)
	if err != nil {
		return nil, "", err
	}
	document, err := builder.MigrateDocument(current.Document, registry)
	if err != nil {
		return nil, "", fmt.Errorf("normalize builder version snapshot: %w: %v", ErrValidation, err)
	}
	revision, err := BuilderRevision(current.Revision)
	if err != nil {
		return nil, "", err
	}
	document.Revision = revision
	if problems := builder.ValidateDocument(document, registry); len(problems) != 0 {
		return nil, "", fmt.Errorf("validate builder version snapshot %s at %s: %w", problems[0].Code, problems[0].Path, ErrValidation)
	}
	payload, err := json.Marshal(document)
	if err != nil {
		return nil, "", fmt.Errorf("marshal builder version snapshot: %w: %v", ErrValidation, err)
	}
	if service.limits.MaxSnapshotJSONBytes <= 0 || len(payload) > service.limits.MaxSnapshotJSONBytes {
		return nil, "", ErrLimitExceeded
	}
	digest := sha256.Sum256(payload)
	return payload, hex.EncodeToString(digest[:]), nil
}

func (service *Service) ensureProtectionVersion(ctx context.Context, store Store, actor Actor, current StoredDocument) (StoredVersion, bool, error) {
	payload, checksum, err := service.canonicalCurrentVersionSnapshot(current)
	if err != nil {
		return StoredVersion{}, false, err
	}
	latest, duplicate, err := findVersionState(ctx, store, current.Document.ID, checksum)
	if err != nil {
		return StoredVersion{}, false, err
	}
	if duplicate != nil {
		return duplicate.Clone(), false, nil
	}
	if latest >= MaxJavaScriptSafeInteger {
		return StoredVersion{}, false, ErrRevisionOutOfRange
	}
	id, err := service.newID(versionIDPrefix)
	if err != nil {
		return StoredVersion{}, false, err
	}
	version := StoredVersion{VersionSummary: VersionSummary{ID: id, DocumentID: current.Document.ID, VersionNumber: latest + 1, SourceRevision: current.Revision, SchemaVersion: current.Document.SchemaVersion, Label: "Before restore", Description: "Automatic protection snapshot", ContentSHA256: checksum, CreatedBy: actor.ID, CreatedAt: service.clock.Now().UTC()}, DocumentJSON: payload}
	if err := store.CreateVersion(ctx, version); err != nil {
		return StoredVersion{}, false, err
	}
	return version.Clone(), true, nil
}

func findVersionState(ctx context.Context, store Store, documentID, checksum string) (uint64, *StoredVersion, error) {
	var latest uint64
	summary, err := store.GetLatestVersionSummary(ctx, documentID)
	if err == nil {
		if err := validateVersionSummary(summary, documentID); err != nil {
			return 0, nil, err
		}
		latest = summary.VersionNumber
	} else if !errors.Is(err, ErrNotFound) {
		return 0, nil, err
	}
	version, err := store.GetVersionByChecksum(ctx, documentID, checksum)
	if errors.Is(err, ErrNotFound) {
		return latest, nil, nil
	}
	if err != nil {
		return 0, nil, err
	}
	if _, err := decodeAndVerifyStoredVersion(version, documentID); err != nil {
		return 0, nil, err
	}
	if version.ContentSHA256 != checksum {
		return 0, nil, fmt.Errorf("builder duplicate version checksum changed: %w", ErrValidation)
	}
	owned := version.Clone()
	return latest, &owned, nil
}

func validateVersionSummary(summary VersionSummary, documentID string) error {
	if !ValidRepositoryID(summary.ID) || summary.DocumentID != documentID || !ValidRepositoryID(summary.DocumentID) || summary.VersionNumber == 0 || summary.VersionNumber > MaxJavaScriptSafeInteger || summary.SourceRevision > MaxJavaScriptSafeInteger || summary.SchemaVersion <= 0 || !validVersionChecksum(summary.ContentSHA256) || !validVersionText(summary.Label, summary.Description) || !validVersionTimestamp(summary.CreatedAt) {
		return fmt.Errorf("builder version summary is invalid: %w", ErrValidation)
	}
	return nil
}

func validVersionTimestamp(value time.Time) bool {
	return !value.IsZero() && value.Location() == time.UTC && value.Year() >= 1000 && value.Year() <= 9999 && value.Nanosecond()%1000 == 0
}

func validVersionChecksum(checksum string) bool {
	if len(checksum) != sha256.Size*2 || strings.ToLower(checksum) != checksum {
		return false
	}
	decoded, err := hex.DecodeString(checksum)
	return err == nil && len(decoded) == sha256.Size
}

func verifyStoredVersionIntegrity(version StoredVersion, documentID string) error {
	if err := validateVersionSummary(version.VersionSummary, documentID); err != nil || len(version.DocumentJSON) == 0 {
		return fmt.Errorf("builder version metadata is invalid: %w", ErrValidation)
	}
	digest := sha256.Sum256(version.DocumentJSON)
	if version.ContentSHA256 != hex.EncodeToString(digest[:]) {
		return fmt.Errorf("builder version checksum mismatch: %w", ErrValidation)
	}
	return nil
}

func decodeAndVerifyStoredVersion(version StoredVersion, documentID string) (builder.RawDocumentMetadata, error) {
	if err := verifyStoredVersionIntegrity(version, documentID); err != nil {
		return builder.RawDocumentMetadata{}, err
	}
	metadata, canonical, err := builder.InspectRawDocumentJSON(version.DocumentJSON)
	if err != nil {
		return builder.RawDocumentMetadata{}, fmt.Errorf("decode raw builder version: %w: %v", ErrValidation, err)
	}
	if !bytes.Equal(version.DocumentJSON, canonical) {
		return builder.RawDocumentMetadata{}, fmt.Errorf("builder version JSON is not canonical: %w", ErrValidation)
	}
	revision, err := StorageRevision(metadata.Revision)
	if err != nil || metadata.ID != documentID || metadata.SchemaVersion != version.SchemaVersion || revision != version.SourceRevision {
		return builder.RawDocumentMetadata{}, fmt.Errorf("builder version identity mirrors mismatch: %w", ErrValidation)
	}
	return metadata, nil
}

func (service *Service) normalizeVersionPage(page PageRequest) (PageRequest, error) {
	if page.Limit == 0 {
		page.Limit = service.limits.DefaultPageSize
	}
	if page.Limit <= 0 || page.Limit > service.limits.MaxPageSize || page.Limit > 100 {
		return PageRequest{}, ErrInvalidArgument
	}
	if page.Cursor != "" {
		if _, _, err := decodeVersionCursor(page.Cursor); err != nil {
			return PageRequest{}, err
		}
	}
	return page, nil
}

func validVersionText(label, description string) bool {
	return utf8.ValidString(label) && utf8.ValidString(description) && utf8.RuneCountInString(label) <= maxVersionLabelRunes && len(description) <= maxVersionDescriptionBytes
}

func encodeVersionCursor(number uint64, id string) string {
	return base64.RawURLEncoding.EncodeToString([]byte(fmt.Sprintf("%d:%s", number, id)))
}

func decodeVersionCursor(cursor string) (uint64, string, error) {
	if len(cursor) == 0 || len(cursor) > 512 {
		return 0, "", ErrInvalidArgument
	}
	decoded, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil || len(decoded) == 0 || len(decoded) > 256 {
		return 0, "", ErrInvalidArgument
	}
	parts := strings.Split(string(decoded), ":")
	if len(parts) != 2 || !ValidRepositoryID(parts[1]) {
		return 0, "", ErrInvalidArgument
	}
	number, err := strconv.ParseUint(parts[0], 10, 64)
	if err != nil || number == 0 || number > MaxJavaScriptSafeInteger {
		return 0, "", ErrInvalidArgument
	}
	return number, parts[1], nil
}
