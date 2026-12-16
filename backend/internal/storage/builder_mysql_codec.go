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
	id                     string
	projectID              string
	templatePackageID      string
	templatePackageVersion string
	sourceTemplateID       string
	sourceTemplateVersion  *uint64
	schemaVersion          int
	revision               uint64
	status                 builderapp.DocumentStatus
	defaultThemeID         string
	globalSettingsJSON     []byte
	dataSourcesJSON        []byte
	assetIDsJSON           []byte
	createdBy              string
	updatedBy              string
	createdAt              time.Time
	updatedAt              time.Time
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

type persistedRawDocument struct {
	ID                     string            `json:"id"`
	ProjectID              string            `json:"projectId"`
	TemplatePackageID      string            `json:"templatePackageId"`
	TemplatePackageVersion *string           `json:"templatePackageVersion,omitempty"`
	SchemaVersion          int               `json:"schemaVersion"`
	Revision               int               `json:"revision"`
	GlobalSettings         json.RawMessage   `json:"globalSettings"`
	DataSources            json.RawMessage   `json:"dataSources"`
	AssetIDs               json.RawMessage   `json:"assetIds"`
	ProjectComponents      json.RawMessage   `json:"projectComponents,omitempty"`
	Pages                  []json.RawMessage `json:"pages"`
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
	registry, err := registryFor(provider, stored.Document.TemplatePackageID, stored.Document.TemplatePackageVersion)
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
	// 旧草稿的 global_settings_json 直接保存设置。有项目组件时，以无损 JSON
	// 信封存放设置及定义，避免 MySQL 改写定义中响应式数值的精度。
	if len(owned.Document.ProjectComponents) > 0 {
		globalJSON, err = json.Marshal(struct {
			Settings    json.RawMessage           `json:"globalSettings"`
			Definitions builder.ProjectComponents `json:"projectComponents"`
		}{globalJSON, owned.Document.ProjectComponents})
		if err != nil {
			return encodedStoredDocument{}, validationError("marshal project component globals", err)
		}
		globalJSON, err = encodeLosslessJSONWithinLimit(globalJSON, limits.MaxSnapshotJSONBytes)
		if err != nil {
			return encodedStoredDocument{}, validationError("encode project component globals", err)
		}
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
		id: owned.Document.ID, projectID: owned.Document.ProjectID, templatePackageID: owned.Document.TemplatePackageID, templatePackageVersion: owned.Document.TemplatePackageVersion,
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
		payload, err = encodeLosslessJSONWithinLimit(payload, limits.MaxPageJSONBytes)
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

func assembleStoredDocument(row builderDocumentRow, pageRows []builderPageRow, provider builderapp.RegistryProvider, limits builderapp.Limits) (builderapp.StoredDocument, error) {
	revision, err := builderapp.BuilderRevision(row.revision)
	if err != nil {
		return builderapp.StoredDocument{}, err
	}
	if !row.status.Valid() {
		return builderapp.StoredDocument{}, validationError("document status is invalid", nil)
	}
	globalJSON, err := decodeLosslessJSON(row.globalSettingsJSON)
	if err != nil {
		return builderapp.StoredDocument{}, validationError("decode global settings", err)
	}
	var globals map[string]json.RawMessage
	if err := json.Unmarshal(globalJSON, &globals); err != nil {
		return builderapp.StoredDocument{}, validationError("decode document globals", err)
	}
	var definitions json.RawMessage
	if settings, wrapped := globals["globalSettings"]; wrapped {
		definitions = globals["projectComponents"]
		if len(globals) != 2 || len(definitions) == 0 || len(globalJSON) > limits.MaxSnapshotJSONBytes {
			return builderapp.StoredDocument{}, validationError("invalid project component globals", nil)
		}
		globalJSON = settings
	}
	dataSourcesJSON, err := decodeLosslessJSON(row.dataSourcesJSON)
	if err != nil {
		return builderapp.StoredDocument{}, validationError("decode data sources", err)
	}
	assetIDsJSON, err := decodeLosslessJSON(row.assetIDsJSON)
	if err != nil {
		return builderapp.StoredDocument{}, validationError("decode asset ids", err)
	}
	sort.Slice(pageRows, func(i, j int) bool {
		if pageRows[i].sortOrder == pageRows[j].sortOrder {
			return pageRows[i].id < pageRows[j].id
		}
		return pageRows[i].sortOrder < pageRows[j].sortOrder
	})
	raw := persistedRawDocument{
		ID: row.id, ProjectID: row.projectID, TemplatePackageID: row.templatePackageID,
		SchemaVersion: row.schemaVersion, Revision: revision,
		GlobalSettings: globalJSON, ProjectComponents: definitions, DataSources: dataSourcesJSON, AssetIDs: assetIDsJSON,
		Pages: make([]json.RawMessage, 0, len(pageRows)),
	}
	if row.schemaVersion >= 2 {
		packageVersion := row.templatePackageVersion
		raw.TemplatePackageVersion = &packageVersion
	}
	pageRevisions := make(map[string]uint64, len(pageRows))
	for _, pageRow := range pageRows {
		if pageRow.documentID != row.id {
			return builderapp.StoredDocument{}, validationError("page belongs to another document", nil)
		}
		pageJSON, err := decodeLosslessJSONWithinLimit(pageRow.pageJSON, limits.MaxPageJSONBytes)
		if err != nil {
			return builderapp.StoredDocument{}, fmt.Errorf("decode builder page storage envelope: %w", err)
		}
		if pageRow.pageRevision > builderapp.MaxJavaScriptSafeInteger {
			return builderapp.StoredDocument{}, fmt.Errorf("page revision out of range: %w", builderapp.ErrRevisionOutOfRange)
		}
		if _, exists := pageRevisions[pageRow.id]; exists {
			return builderapp.StoredDocument{}, validationError("duplicate page row", nil)
		}
		pageRevisions[pageRow.id] = pageRow.pageRevision
		raw.Pages = append(raw.Pages, pageJSON)
	}
	registry, err := registryFor(provider, row.templatePackageID, row.templatePackageVersion)
	if err != nil {
		return builderapp.StoredDocument{}, err
	}
	var migrations *builder.MigrationRegistry
	if row.schemaVersion < builder.CurrentSchemaVersion {
		migrationProvider, ok := provider.(builderapp.MigrationRegistryProvider)
		if !ok {
			return builderapp.StoredDocument{}, validationError("template package has no persisted document migration registry", builderapp.ErrTemplatePackageUnsupported)
		}
		migrations, err = migrationProvider.MigrationRegistryFor(row.templatePackageID)
		if err != nil {
			return builderapp.StoredDocument{}, err
		}
	}
	rawJSON, err := json.Marshal(raw)
	if err != nil {
		return builderapp.StoredDocument{}, validationError("assemble raw persisted document", err)
	}
	document, err := builder.MigrateRawDocumentJSON(rawJSON, migrations, registry)
	if err != nil {
		return builderapp.StoredDocument{}, validationError("migrate persisted document", err)
	}
	if document.ID != row.id || document.ProjectID != row.projectID || document.TemplatePackageID != row.templatePackageID || document.TemplatePackageVersion != row.templatePackageVersion || document.SchemaVersion != builder.CurrentSchemaVersion || document.Revision != revision || document.GlobalSettings.DefaultThemeID != row.defaultThemeID || document.DataSources == nil || document.AssetIDs == nil || len(document.Pages) != len(pageRows) {
		return builderapp.StoredDocument{}, validationError("document indexed columns differ from migrated JSON", nil)
	}
	for index, page := range document.Pages {
		pageRow := pageRows[index]
		if page.ID != pageRow.id || page.Key != pageRow.pageKey || page.RoutePath != pageRow.routePath || page.Title != pageRow.title || page.SortOrder != pageRow.sortOrder {
			return builderapp.StoredDocument{}, validationError("page JSON differs from indexed columns", nil)
		}
	}
	result := builderapp.StoredDocument{Document: document, Revision: row.revision, Status: row.status, SourceTemplateID: row.sourceTemplateID, SourceTemplateVersionNumber: cloneUint64(row.sourceTemplateVersion), PageRevisions: pageRevisions, CreatedBy: row.createdBy, UpdatedBy: row.updatedBy, CreatedAt: row.createdAt.UTC(), UpdatedAt: row.updatedAt.UTC()}
	owned, err := result.Clone()
	if err != nil {
		return builderapp.StoredDocument{}, validationError("clone assembled document", err)
	}
	return owned, nil
}

func registryFor(provider builderapp.RegistryProvider, packageID, packageVersion string) (*builder.Registry, error) {
	if provider == nil {
		return nil, validationError("registry provider is required", nil)
	}
	registry, err := provider.RegistryFor(packageID, packageVersion)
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

// A JSON string can encode one logical byte as a six-byte \u00XX escape. The
// two surrounding quotes are the only fixed overhead, so this derived bound is
// safe for arbitrary valid canonical JSON and independent of its escape mix.
const maximumLosslessJSONExpansion = 6

func losslessJSONOuterByteLimit(logicalLimit int) (int, error) {
	maxInt := int(^uint(0) >> 1)
	if logicalLimit <= 0 || logicalLimit > (maxInt-2)/maximumLosslessJSONExpansion {
		return 0, fmt.Errorf("logical JSON byte limit is invalid: %w", builderapp.ErrLimitExceeded)
	}
	return logicalLimit*maximumLosslessJSONExpansion + 2, nil
}

func encodeLosslessJSONWithinLimit(data []byte, logicalLimit int) ([]byte, error) {
	outerLimit, err := losslessJSONOuterByteLimit(logicalLimit)
	if err != nil {
		return nil, err
	}
	if len(data) > logicalLimit {
		return nil, fmt.Errorf("logical JSON payload exceeds %d bytes: %w", logicalLimit, builderapp.ErrLimitExceeded)
	}
	encoded, err := encodeLosslessJSON(data)
	if err != nil {
		return nil, err
	}
	if len(encoded) > outerLimit {
		return nil, fmt.Errorf("lossless JSON envelope exceeds %d bytes: %w", outerLimit, builderapp.ErrLimitExceeded)
	}
	return encoded, nil
}

func decodeLosslessJSONWithinLimit(data []byte, logicalLimit int) ([]byte, error) {
	outerLimit, err := losslessJSONOuterByteLimit(logicalLimit)
	if err != nil {
		return nil, err
	}
	if len(data) > outerLimit {
		return nil, fmt.Errorf("lossless JSON envelope exceeds %d bytes: %w", outerLimit, builderapp.ErrLimitExceeded)
	}
	decoded, err := decodeLosslessJSON(data)
	if err != nil {
		return nil, err
	}
	if len(decoded) > logicalLimit {
		return nil, fmt.Errorf("logical JSON payload exceeds %d bytes: %w", logicalLimit, builderapp.ErrLimitExceeded)
	}
	return decoded, nil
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
