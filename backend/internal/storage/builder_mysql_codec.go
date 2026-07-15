package storage

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sort"
	"strings"
	"time"

	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapp"
)

type builderDocumentRow struct {
	id                    string
	projectID             string
	templatePackageID     string
	sourceTemplateID      string
	sourceTemplateVersion *uint64
	schemaVersion         int
	revision              uint64
	status                builderapp.DocumentStatus
	defaultThemeID        string
	globalSettingsJSON    []byte
	dataSourcesJSON       []byte
	assetIDsJSON          []byte
	createdBy             string
	updatedBy             string
	createdAt             time.Time
	updatedAt             time.Time
}

type builderPageRow struct {
	id           string
	documentID   string
	pageKey      string
	routePath    string
	title        string
	sortOrder    int
	pageRevision uint64
	pageJSON     []byte
	createdAt    time.Time
	updatedAt    time.Time
}

type encodedStoredDocument struct {
	document builderDocumentRow
	pages    []builderPageRow
}

func encodeStoredDocument(stored builderapp.StoredDocument, limits builderapp.Limits, provider builderapp.RegistryProvider) (encodedStoredDocument, error) {
	if !stored.Status.Valid() || strings.TrimSpace(stored.Document.ID) == "" || strings.TrimSpace(stored.Document.ProjectID) == "" || strings.TrimSpace(stored.Document.TemplatePackageID) == "" {
		return encodedStoredDocument{}, validationError("document metadata is invalid", nil)
	}
	revision, err := builderapp.StorageRevision(stored.Document.Revision)
	if err != nil {
		return encodedStoredDocument{}, err
	}
	if revision != stored.Revision {
		return encodedStoredDocument{}, validationError("document revision differs from stored revision", nil)
	}
	if (stored.SourceTemplateID == "") != (stored.SourceTemplateVersionNumber == nil) {
		return encodedStoredDocument{}, validationError("source template id and version must be present together", nil)
	}
	if limits.MaxPages <= 0 || len(stored.Document.Pages) > limits.MaxPages {
		return encodedStoredDocument{}, fmt.Errorf("builder pages exceed limit: %w", builderapp.ErrLimitExceeded)
	}
	if len(stored.PageRevisions) != len(stored.Document.Pages) {
		return encodedStoredDocument{}, validationError("page revision set does not match pages", nil)
	}
	registry, err := registryFor(provider, stored.Document.TemplatePackageID)
	if err != nil {
		return encodedStoredDocument{}, err
	}
	normalized, err := builder.MigrateDocument(stored.Document, registry)
	if err != nil {
		return encodedStoredDocument{}, validationError("migrate document", err)
	}
	if problems := builder.ValidateDocument(normalized, registry); len(problems) != 0 {
		return encodedStoredDocument{}, validationError("validate document", fmt.Errorf("%s at %s", problems[0].Code, problems[0].Path))
	}
	owned, err := stored.Clone()
	if err != nil {
		return encodedStoredDocument{}, validationError("clone document", err)
	}
	owned.Document = normalized
	globalJSON, err := json.Marshal(owned.Document.GlobalSettings)
	if err != nil {
		return encodedStoredDocument{}, validationError("marshal global settings", err)
	}
	dataJSON, err := json.Marshal(owned.Document.DataSources)
	if err != nil {
		return encodedStoredDocument{}, validationError("marshal data sources", err)
	}
	dataJSON, err = encodeLosslessJSON(dataJSON)
	if err != nil {
		return encodedStoredDocument{}, validationError("encode lossless data sources", err)
	}
	assetJSON, err := json.Marshal(owned.Document.AssetIDs)
	if err != nil {
		return encodedStoredDocument{}, validationError("marshal asset ids", err)
	}
	result := encodedStoredDocument{document: builderDocumentRow{
		id: owned.Document.ID, projectID: owned.Document.ProjectID, templatePackageID: owned.Document.TemplatePackageID,
		sourceTemplateID: owned.SourceTemplateID, sourceTemplateVersion: cloneUint64(owned.SourceTemplateVersionNumber),
		schemaVersion: owned.Document.SchemaVersion, revision: owned.Revision, status: owned.Status,
		defaultThemeID: owned.Document.GlobalSettings.DefaultThemeID, globalSettingsJSON: globalJSON,
		dataSourcesJSON: dataJSON, assetIDsJSON: assetJSON, createdBy: owned.CreatedBy, updatedBy: owned.UpdatedBy,
		createdAt: owned.CreatedAt.UTC(), updatedAt: owned.UpdatedAt.UTC(),
	}}
	seen := make(map[string]struct{}, len(owned.Document.Pages))
	for _, page := range owned.Document.Pages {
		pageRevision, ok := owned.PageRevisions[page.ID]
		if !ok || pageRevision > builderapp.MaxJavaScriptSafeInteger {
			return encodedStoredDocument{}, validationError("page revision is missing or unsafe", nil)
		}
		if _, duplicate := seen[page.ID]; duplicate {
			return encodedStoredDocument{}, validationError("duplicate page revision", nil)
		}
		seen[page.ID] = struct{}{}
		payload, err := json.Marshal(page)
		if err != nil {
			return encodedStoredDocument{}, validationError("marshal page", err)
		}
		if limits.MaxPageJSONBytes <= 0 || len(payload) > limits.MaxPageJSONBytes {
			return encodedStoredDocument{}, fmt.Errorf("builder page JSON exceeds limit: %w", builderapp.ErrLimitExceeded)
		}
		payload, err = encodeLosslessJSON(payload)
		if err != nil {
			return encodedStoredDocument{}, validationError("encode lossless page", err)
		}
		result.pages = append(result.pages, builderPageRow{
			id: page.ID, documentID: owned.Document.ID, pageKey: page.Key, routePath: page.RoutePath,
			title: page.Title, sortOrder: page.SortOrder, pageRevision: pageRevision, pageJSON: payload,
			createdAt: owned.CreatedAt.UTC(), updatedAt: owned.UpdatedAt.UTC(),
		})
	}
	return result, nil
}

func assembleStoredDocument(row builderDocumentRow, pageRows []builderPageRow, provider builderapp.RegistryProvider) (builderapp.StoredDocument, error) {
	revision, err := builderapp.BuilderRevision(row.revision)
	if err != nil {
		return builderapp.StoredDocument{}, err
	}
	var global builder.GlobalSettings
	if err := decodeSingleJSON(row.globalSettingsJSON, &global); err != nil {
		return builderapp.StoredDocument{}, validationError("decode global settings", err)
	}
	if global.DefaultThemeID != row.defaultThemeID || !row.status.Valid() {
		return builderapp.StoredDocument{}, validationError("document indexed columns differ from global JSON or status is invalid", nil)
	}
	var dataSources map[string]any
	if err := decodeSingleJSON(row.dataSourcesJSON, &dataSources); err != nil {
		return builderapp.StoredDocument{}, validationError("decode data sources", err)
	}
	var assetIDs []string
	if err := decodeSingleJSON(row.assetIDsJSON, &assetIDs); err != nil {
		return builderapp.StoredDocument{}, validationError("decode asset ids", err)
	}
	if dataSources == nil || assetIDs == nil {
		return builderapp.StoredDocument{}, validationError("data sources and asset ids must use object and array JSON values", nil)
	}
	sort.Slice(pageRows, func(i, j int) bool {
		if pageRows[i].sortOrder == pageRows[j].sortOrder {
			return pageRows[i].id < pageRows[j].id
		}
		return pageRows[i].sortOrder < pageRows[j].sortOrder
	})
	document := builder.Document{ID: row.id, ProjectID: row.projectID, TemplatePackageID: row.templatePackageID, SchemaVersion: row.schemaVersion, Revision: revision, GlobalSettings: global, DataSources: dataSources, AssetIDs: assetIDs, Pages: make([]builder.Page, 0, len(pageRows))}
	pageRevisions := make(map[string]uint64, len(pageRows))
	for _, pageRow := range pageRows {
		if pageRow.documentID != row.id {
			return builderapp.StoredDocument{}, validationError("page belongs to another document", nil)
		}
		var page builder.Page
		if err := decodeSingleJSON(pageRow.pageJSON, &page); err != nil {
			return builderapp.StoredDocument{}, validationError("decode page", err)
		}
		if page.ID != pageRow.id || page.Key != pageRow.pageKey || page.RoutePath != pageRow.routePath || page.Title != pageRow.title || page.SortOrder != pageRow.sortOrder {
			return builderapp.StoredDocument{}, validationError("page JSON differs from indexed columns", nil)
		}
		if pageRow.pageRevision > builderapp.MaxJavaScriptSafeInteger {
			return builderapp.StoredDocument{}, fmt.Errorf("page revision out of range: %w", builderapp.ErrRevisionOutOfRange)
		}
		if _, exists := pageRevisions[page.ID]; exists {
			return builderapp.StoredDocument{}, validationError("duplicate page row", nil)
		}
		pageRevisions[page.ID] = pageRow.pageRevision
		document.Pages = append(document.Pages, page)
	}
	registry, err := registryFor(provider, document.TemplatePackageID)
	if err != nil {
		return builderapp.StoredDocument{}, err
	}
	document, err = builder.MigrateDocument(document, registry)
	if err != nil {
		return builderapp.StoredDocument{}, validationError("migrate persisted document", err)
	}
	if problems := builder.ValidateDocument(document, registry); len(problems) != 0 {
		return builderapp.StoredDocument{}, validationError("validate persisted document", fmt.Errorf("%s at %s", problems[0].Code, problems[0].Path))
	}
	result := builderapp.StoredDocument{Document: document, Revision: row.revision, Status: row.status, SourceTemplateID: row.sourceTemplateID, SourceTemplateVersionNumber: cloneUint64(row.sourceTemplateVersion), PageRevisions: pageRevisions, CreatedBy: row.createdBy, UpdatedBy: row.updatedBy, CreatedAt: row.createdAt.UTC(), UpdatedAt: row.updatedAt.UTC()}
	owned, err := result.Clone()
	if err != nil {
		return builderapp.StoredDocument{}, validationError("clone assembled document", err)
	}
	return owned, nil
}

func registryFor(provider builderapp.RegistryProvider, packageID string) (*builder.Registry, error) {
	if provider == nil {
		return nil, validationError("registry provider is required", nil)
	}
	registry, err := provider.RegistryFor(packageID)
	if err != nil {
		if errors.Is(err, builderapp.ErrTemplatePackageUnsupported) {
			return nil, err
		}
		return nil, validationError("load template package registry", err)
	}
	if registry == nil {
		return nil, validationError("template package registry is nil", nil)
	}
	return registry, nil
}

func decodeSingleJSON(data []byte, target any) error {
	data, err := decodeLosslessJSON(data)
	if err != nil {
		return err
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		return err
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		if err == nil {
			return fmt.Errorf("JSON contains a trailing value")
		}
		return err
	}
	return nil
}

// MySQL normalizes numbers stored as JSON scalars (notably high-precision
// decimals) before returning them. Storing canonical JSON inside a JSON string
// preserves every numeric token while keeping the existing JSON columns and
// allowing historical unwrapped rows to remain readable.
func encodeLosslessJSON(data []byte) ([]byte, error) {
	if !json.Valid(data) {
		return nil, fmt.Errorf("lossless JSON payload is invalid")
	}
	return json.Marshal(string(data))
}

func decodeLosslessJSON(data []byte) ([]byte, error) {
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) == 0 || trimmed[0] != '"' {
		return data, nil
	}
	var payload string
	if err := json.Unmarshal(trimmed, &payload); err != nil {
		return nil, fmt.Errorf("decode lossless JSON envelope: %w", err)
	}
	decoded := []byte(payload)
	if !json.Valid(decoded) {
		return nil, fmt.Errorf("lossless JSON envelope contains invalid JSON")
	}
	return decoded, nil
}

func validationError(operation string, cause error) error {
	if cause == nil {
		return fmt.Errorf("%s: %w", operation, builderapp.ErrValidation)
	}
	return fmt.Errorf("%s: %w", operation, errors.Join(builderapp.ErrValidation, cause))
}

func cloneUint64(value *uint64) *uint64 {
	if value == nil {
		return nil
	}
	copy := *value
	return &copy
}
