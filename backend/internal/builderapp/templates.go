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
	"regexp"
	"strings"
	"unicode/utf8"

	"yk-web-generator/backend/internal/builder"
)

var personalTemplateSlugPattern = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)

type SavePersonalTemplateRequest struct {
	DocumentID   string
	TemplateID   string
	BaseRevision uint64
	Name         string
	Slug         string
	Description  string
	ReleaseNotes string
}

type CloneTemplateRequest struct {
	TemplateID         string
	TemplateVersion    *uint64
	PresetID           string
	ThemeID            string
	ProjectName        string
	ProjectDescription string
	StackJSON          json.RawMessage
	FeaturesJSON       json.RawMessage
	VariablesJSON      json.RawMessage
	ProjectStatus      string
	IdempotencyKey     string
	RequestFingerprint string
	RequestID          string
}

type CloneTemplateResult struct {
	Project  StoredProject
	Document DocumentResult
	Replay   bool
	Response ResponseRecord
}

type TemplatePage struct {
	Templates  []TemplateSummary
	NextCursor string
}

func (service *Service) ListTemplates(ctx context.Context, actor Actor, filter TemplateFilter) (TemplatePage, error) {
	if service == nil || strings.TrimSpace(actor.ID) == "" {
		return TemplatePage{}, ErrInvalidArgument
	}
	if filter.Page.Limit == 0 {
		filter.Page.Limit = service.limits.DefaultPageSize
	}
	if filter.Page.Limit <= 0 || filter.Page.Limit > service.limits.MaxPageSize || filter.Page.Limit > 100 {
		return TemplatePage{}, ErrInvalidArgument
	}
	filter.VisibilityOwnerID = actor.ID
	filter.PublishedOfficialOrOwner = !actor.HasPermission(adminPermission)
	filter.VisibilityAll = actor.HasPermission(adminPermission)
	templates, err := service.read.ListTemplates(ctx, filter)
	if err != nil {
		return TemplatePage{}, err
	}
	for _, template := range templates {
		if err := validateTemplateSummary(template); err != nil || !templateSummaryVisible(template, actor) {
			return TemplatePage{}, ErrValidation
		}
	}
	result := TemplatePage{Templates: append([]TemplateSummary(nil), templates...)}
	if len(result.Templates) == filter.Page.Limit {
		last := result.Templates[len(result.Templates)-1]
		result.NextCursor = base64.RawURLEncoding.EncodeToString([]byte(fmt.Sprintf("%d:%s", last.UpdatedAt.UnixMicro(), last.ID)))
	}
	return result, nil
}

func (service *Service) GetTemplateVersion(ctx context.Context, actor Actor, templateID string, number *uint64) (StoredTemplateVersion, error) {
	if service == nil || strings.TrimSpace(actor.ID) == "" || !ValidRepositoryID(templateID) || number != nil && (*number == 0 || *number > MaxJavaScriptSafeInteger) {
		return StoredTemplateVersion{}, ErrInvalidArgument
	}
	version, err := service.read.GetTemplateVersion(ctx, templateID, number)
	if err != nil {
		if hideTemplateReadError(err) {
			return StoredTemplateVersion{}, ErrNotFound
		}
		return StoredTemplateVersion{}, err
	}
	if !templateVisible(version, actor) {
		return StoredTemplateVersion{}, ErrNotFound
	}
	return version.Clone(), nil
}

func (service *Service) SavePersonalTemplate(ctx context.Context, actor Actor, request SavePersonalTemplateRequest) (StoredTemplateVersion, error) {
	if service == nil || strings.TrimSpace(actor.ID) == "" || !ValidRepositoryID(request.DocumentID) || request.BaseRevision > MaxJavaScriptSafeInteger || !validPersonalTemplateText(request) {
		return StoredTemplateVersion{}, ErrInvalidArgument
	}
	projection, err := service.read.GetDocumentProject(ctx, request.DocumentID)
	if err != nil || projection.DocumentID != request.DocumentID || !ValidRepositoryID(projection.ProjectID) || projection.ProjectCreatedBy != actor.ID {
		if err != nil && !errors.Is(err, ErrNotFound) {
			return StoredTemplateVersion{}, err
		}
		return StoredTemplateVersion{}, ErrNotFound
	}
	var result StoredTemplateVersion
	created := false
	err = service.transactions.WithinTransaction(ctx, func(store Store) error {
		project, err := store.GetProject(ctx, projection.ProjectID, LockUpdate)
		if err != nil || project.CreatedBy != actor.ID {
			return ErrNotFound
		}
		current, err := store.GetDocument(ctx, request.DocumentID, LockUpdate)
		if err != nil || current.Document.ProjectID != project.ID || current.CreatedBy != actor.ID {
			return ErrNotFound
		}
		if current.Status != DocumentDraft {
			return fmt.Errorf("archived builder document cannot become a personal template: %w", ErrValidation)
		}
		if current.Revision != request.BaseRevision {
			return ErrDocumentConflict
		}
		payload, checksum, err := service.canonicalCurrentVersionSnapshot(current)
		if err != nil {
			return err
		}
		now := service.clock.Now().UTC()
		var template TemplateSummary
		var latest uint64
		if request.TemplateID == "" {
			id, err := service.newID(templateIDPrefix)
			if err != nil {
				return err
			}
			template = TemplateSummary{ID: id, TemplatePackageID: current.Document.TemplatePackageID, TemplatePackageVersion: current.Document.TemplatePackageVersion, OwnerID: actor.ID, Kind: TemplatePersonal, Name: request.Name, Slug: request.Slug, Description: request.Description, Status: TemplateDraft, CreatedAt: now, UpdatedAt: now}
		} else {
			if !ValidRepositoryID(request.TemplateID) {
				return ErrInvalidArgument
			}
			locked, err := store.GetTemplateVersionForUpdate(ctx, request.TemplateID, nil)
			if err != nil {
				if hideTemplateReadError(err) {
					return ErrNotFound
				}
				return err
			}
			if locked.Template.Kind == TemplateOfficial {
				return ErrTemplateImmutable
			}
			if locked.Template.Kind == TemplatePersonal && locked.Template.OwnerID == actor.ID && locked.Template.ID == request.TemplateID && (locked.Template.TemplatePackageID != current.Document.TemplatePackageID || locked.Template.TemplatePackageVersion != current.Document.TemplatePackageVersion || locked.Template.Slug != request.Slug) {
				return ErrTemplateImmutable
			}
			if locked.Template.Kind != TemplatePersonal || locked.Template.OwnerID != actor.ID || locked.Template.ID != request.TemplateID || locked.Template.Status == TemplateArchived || locked.Template.CurrentVersionNumber == nil || *locked.Template.CurrentVersionNumber != locked.VersionNumber {
				return ErrNotFound
			}
			template, latest = locked.Template, locked.VersionNumber
			duplicate, err := store.GetTemplateVersionByChecksum(ctx, template.ID, checksum)
			if err == nil {
				if err := validateStoredTemplateVersion(duplicate, template.ID); err != nil || duplicate.ContentSHA256 != checksum {
					return fmt.Errorf("personal template checksum lookup is inconsistent: %w", ErrValidation)
				}
				result = duplicate.Clone()
				return nil
			}
			if !errors.Is(err, ErrNotFound) {
				return err
			}
			template.Name, template.Description, template.UpdatedAt = request.Name, request.Description, now
		}
		if latest >= MaxJavaScriptSafeInteger {
			return ErrRevisionOutOfRange
		}
		versionID, err := service.newID(templateVersionIDPrefix)
		if err != nil {
			return err
		}
		number := latest + 1
		template.CurrentVersionNumber = &number
		result = StoredTemplateVersion{Template: template, ID: versionID, TemplateID: template.ID, TemplatePackageVersion: current.Document.TemplatePackageVersion, VersionNumber: number, SchemaVersion: current.Document.SchemaVersion, DocumentJSON: payload, ContentSHA256: checksum, ReleaseNotes: request.ReleaseNotes, CreatedBy: actor.ID, CreatedAt: now}
		if err := store.CreateTemplateVersion(ctx, StoredTemplate{TemplateSummary: template}, result); err != nil {
			return err
		}
		created = true
		return nil
	})
	if err != nil {
		return StoredTemplateVersion{}, service.withConflictAudit(ctx, actor, request.DocumentID, err)
	}
	if created {
		service.recordBestEffortAudit(ctx, actor, auditTemplateSaved, result.TemplateID, AuditOutcomeSuccess, map[string]string{"documentId": request.DocumentID, "versionNumber": auditRevision(result.VersionNumber)})
	}
	return result.Clone(), nil
}

func (service *Service) CloneTemplate(ctx context.Context, actor Actor, request CloneTemplateRequest) (result CloneTemplateResult, returnErr error) {
	if service == nil || strings.TrimSpace(actor.ID) == "" || !ValidRepositoryID(request.TemplateID) || request.TemplateVersion == nil || *request.TemplateVersion == 0 || *request.TemplateVersion > MaxJavaScriptSafeInteger || request.PresetID != "" && !ValidRepositoryID(request.PresetID) || request.ThemeID != "" && !ValidRepositoryID(request.ThemeID) || strings.TrimSpace(request.ProjectName) == "" || !validProjectCloneJSON(request) || validateIdempotencyKey(request.IdempotencyKey) != nil || request.RequestID != "" && !ValidCloneRequestID(request.RequestID) {
		return CloneTemplateResult{}, ErrInvalidArgument
	}
	wantFingerprint, err := cloneTemplateFingerprint(request)
	if err != nil || request.RequestFingerprint != wantFingerprint {
		return CloneTemplateResult{}, ErrInvalidArgument
	}
	creationReceipt, replay, err := service.reserveTemplateClone(ctx, actor, request)
	if replay != nil {
		return *replay, err
	}
	if err != nil {
		return CloneTemplateResult{}, err
	}
	defer func() {
		if returnErr == nil || !stableTemplateCloneFailure(returnErr) {
			return
		}
		requestID := request.RequestID
		if requestID == "" {
			requestID = "request-id-unavailable"
		}
		response, responseErr := canonicalCloneFailureResponse(returnErr, requestID, service.limits.MaxCreationResponseJSONBytes)
		if responseErr != nil {
			result, returnErr = CloneTemplateResult{}, responseErr
			return
		}
		if completionErr := service.completeFailedTemplateClone(ctx, actor, request, creationReceipt, response); completionErr != nil {
			result, returnErr = CloneTemplateResult{}, completionErr
			return
		}
		result = CloneTemplateResult{Response: response}
	}()
	preflight, err := service.read.GetTemplateVersion(ctx, request.TemplateID, request.TemplateVersion)
	if err != nil {
		if hideTemplateReadError(err) {
			return CloneTemplateResult{}, ErrNotFound
		}
		return CloneTemplateResult{}, err
	}
	if !templateCloneVisible(preflight, actor) {
		return CloneTemplateResult{}, ErrNotFound
	}
	document, err := service.migrateTemplateRaw(preflight)
	if err != nil {
		return CloneTemplateResult{}, service.withConflictAudit(ctx, actor, request.TemplateID, err)
	}
	document, err = customizeClonedPersonalSite(document, preflight, request.PresetID, request.ThemeID)
	if err != nil {
		return CloneTemplateResult{}, err
	}
	if err := validateCreateDocumentPageCount(document, service.limits); err != nil {
		return CloneTemplateResult{}, err
	}

	projectID, err := service.newID(projectIDPrefix)
	if err != nil {
		return CloneTemplateResult{}, err
	}
	documentID, err := service.newID(documentIDPrefix)
	if err != nil {
		return CloneTemplateResult{}, err
	}
	used := map[string]bool{projectID: true, documentID: true}
	document, _, err = builder.RemapDocumentStructuralIdentities(document, documentID, projectID, func(kind builder.StructuralIdentityKind, _ string) (string, error) {
		prefix := nodeIDPrefix
		if kind == builder.StructuralPageIdentity {
			prefix = pageIDPrefix
		}
		id, err := service.newID(prefix)
		if err != nil {
			return "", err
		}
		if used[id] {
			return "", fmt.Errorf("generated clone identity collides: %w", ErrValidation)
		}
		used[id] = true
		return id, nil
	})
	if err != nil {
		return CloneTemplateResult{}, service.withConflictAudit(ctx, actor, request.TemplateID, err)
	}
	document.Revision = 0
	registry, err := service.registry.RegistryFor(document.TemplatePackageID, document.TemplatePackageVersion)
	if err != nil {
		return CloneTemplateResult{}, err
	}
	if problems := builder.ValidateDocument(document, registry); len(problems) != 0 {
		return CloneTemplateResult{}, fmt.Errorf("validate cloned template %s at %s: %w", problems[0].Code, problems[0].Path, ErrValidation)
	}
	if err := validatePersistentDocumentPages(document); err != nil {
		return CloneTemplateResult{}, err
	}
	if err := validateCanonicalPageSizes(document, service.limits); err != nil {
		return CloneTemplateResult{}, err
	}
	now := utcMicrosecond(service.clock.Now())
	project := StoredProject{ID: projectID, Name: request.ProjectName, Description: request.ProjectDescription, StackJSON: append(json.RawMessage(nil), request.StackJSON...), FeaturesJSON: append(json.RawMessage(nil), request.FeaturesJSON...), VariablesJSON: append(json.RawMessage(nil), request.VariablesJSON...), Status: request.ProjectStatus, CreatedBy: actor.ID, CreatedAt: now, UpdatedAt: now}
	pageRevisions := make(map[string]uint64, len(document.Pages))
	for _, page := range document.Pages {
		pageRevisions[page.ID] = 0
	}
	stored := StoredDocument{Document: document, Revision: 0, Status: DocumentDraft, SourceTemplateID: preflight.TemplateID, SourceTemplateVersionNumber: cloneUint64Pointer(&preflight.VersionNumber), PageRevisions: pageRevisions, CreatedBy: actor.ID, UpdatedBy: actor.ID, CreatedAt: now, UpdatedAt: now}
	documentResult, err := documentResult(stored)
	if err != nil {
		return CloneTemplateResult{}, err
	}
	response, err := canonicalCloneResponse(project, documentResult, service.limits.MaxCreationResponseJSONBytes)
	if err != nil {
		return CloneTemplateResult{}, err
	}
	err = service.transactions.WithinTransaction(ctx, func(store Store) error {
		lockedReceipt, err := store.LockCreationReceipt(ctx, actor.ID, templateCloneOperationScope, request.IdempotencyKey)
		if err != nil {
			return err
		}
		if lockedReceipt.Status != ReceiptProcessing || lockedReceipt.RequestFingerprint != request.RequestFingerprint || lockedReceipt.ProcessingToken != creationReceipt.ProcessingToken {
			return ErrProcessingTokenLost
		}
		locked, err := store.GetTemplateVersionForUpdate(ctx, request.TemplateID, request.TemplateVersion)
		if err != nil || !templateCloneVisible(locked, actor) || !sameTemplateVersionIdentity(preflight, locked) {
			return ErrNotFound
		}
		if err := store.CreateProject(ctx, project); err != nil {
			return err
		}
		if err := store.CreateDocument(ctx, stored); err != nil {
			return err
		}
		completedAt := utcMicrosecond(service.clock.Now())
		lockedReceipt.Status, lockedReceipt.ProjectID, lockedReceipt.DocumentID = ReceiptCompleted, project.ID, stored.Document.ID
		lockedReceipt.ResponseJSON, lockedReceipt.ErrorCode, lockedReceipt.CompletedAt = cloneBytes(response.JSON), "", &completedAt
		lockedReceipt.Retention = service.limits.ReceiptRetention
		lockedReceipt.ExpiresAt = completedAt.Add(service.limits.ReceiptRetention)
		return store.CompleteCreationReceipt(ctx, lockedReceipt)
	})
	if err != nil {
		return CloneTemplateResult{}, service.withConflictAudit(ctx, actor, request.TemplateID, err)
	}
	service.recordBestEffortAudit(ctx, actor, auditTemplateCloned, documentResult.Document.ID, AuditOutcomeSuccess, map[string]string{"templateId": request.TemplateID, "templateVersion": auditRevision(*request.TemplateVersion), "projectId": project.ID})
	return CloneTemplateResult{Project: project.Clone(), Document: documentResult, Response: response}, nil
}

type personalSitePresetProfile struct {
	Role     string
	Headline string
	Summary  string
}

var personalSitePresetProfiles = map[string]personalSitePresetProfile{
	"technical-leader": {Role: "技术负责人", Headline: "把复杂系统变成可持续的产品能力", Summary: "专注系统架构、工程效能、团队领导与技术写作。"},
	"indie-maker":      {Role: "独立开发者", Headline: "从真实问题出发，持续交付有价值的产品", Summary: "展示产品作品、增长证据、构建日志与客户价值。"},
	"design-engineer":  {Role: "设计工程师", Headline: "在设计精度与工程质量之间建立同一种语言", Summary: "聚焦设计系统、交互原型、视觉工艺与创作过程。"},
}

var personalSiteThemeIDs = map[string]bool{
	"editorial-minimal": true, "digital-studio": true, "creative-gallery": true, "dark-terminal": true,
	"mist-blue-porcelain": true, "citrus-grid": true, "botanical-calm": true, "lavender-glass": true,
}

// customizeClonedPersonalSite applies only catalog-governed preset fields and
// theme IDs. Arbitrary JSON merge input is intentionally unsupported so clone
// customization cannot mutate structural identities or bypass validation.
func customizeClonedPersonalSite(document builder.Document, version StoredTemplateVersion, presetID, themeID string) (builder.Document, error) {
	if presetID == "" && themeID == "" {
		return document, nil
	}
	if version.Template.Kind != TemplateOfficial || document.TemplatePackageID != "personal-site" || document.TemplatePackageVersion != "1.0.0" {
		return builder.Document{}, ErrInvalidArgument
	}
	if themeID != "" {
		if !personalSiteThemeIDs[themeID] {
			return builder.Document{}, ErrInvalidArgument
		}
		document.GlobalSettings.DefaultThemeID = themeID
	}
	if presetID == "" {
		return document, nil
	}
	profile, ok := personalSitePresetProfiles[presetID]
	if !ok {
		return builder.Document{}, ErrInvalidArgument
	}
	identity, _ := document.DataSources["identity"].(map[string]any)
	if identity == nil {
		identity = map[string]any{}
		document.DataSources["identity"] = identity
	}
	identity["role"], identity["headline"], identity["summary"] = profile.Role, profile.Headline, profile.Summary
	for _, page := range document.Pages {
		applyPersonalSiteProfile(page.Root, profile)
	}
	return document, nil
}

func applyPersonalSiteProfile(node *builder.Node, profile personalSitePresetProfile) {
	if node == nil {
		return
	}
	for key, value := range map[string]string{"role": profile.Role, "headline": profile.Headline, "summary": profile.Summary} {
		if _, exists := node.Props[key]; exists {
			node.Props[key] = value
		}
	}
	for _, children := range node.Children {
		for _, child := range children {
			applyPersonalSiteProfile(child, profile)
		}
	}
}

func (service *Service) migrateTemplateRaw(version StoredTemplateVersion) (builder.Document, error) {
	if err := validateStoredTemplateVersion(version, version.TemplateID); err != nil {
		return builder.Document{}, err
	}
	metadata, _, err := builder.InspectRawDocumentJSON(version.DocumentJSON)
	if err != nil {
		return builder.Document{}, fmt.Errorf("inspect raw template version: %w: %v", ErrValidation, err)
	}
	registry, err := service.registry.RegistryFor(metadata.TemplatePackageID, metadata.TemplatePackageVersion)
	if err != nil {
		return builder.Document{}, err
	}
	var migrations *builder.MigrationRegistry
	if metadata.SchemaVersion < builder.CurrentSchemaVersion {
		provider, ok := service.registry.(MigrationRegistryProvider)
		if !ok {
			return builder.Document{}, ErrTemplatePackageUnsupported
		}
		migrations, err = provider.MigrationRegistryFor(metadata.TemplatePackageID)
		if err != nil {
			return builder.Document{}, err
		}
	}
	document, err := builder.MigrateRawDocumentJSON(version.DocumentJSON, migrations, registry)
	if err != nil {
		return builder.Document{}, fmt.Errorf("migrate raw template version: %w: %v", ErrValidation, err)
	}
	if document.SchemaVersion != builder.CurrentSchemaVersion || document.TemplatePackageID != version.Template.TemplatePackageID || document.TemplatePackageVersion != version.TemplatePackageVersion || document.TemplatePackageVersion != version.Template.TemplatePackageVersion {
		return builder.Document{}, ErrValidation
	}
	return document, nil
}

func validateStoredTemplateVersion(version StoredTemplateVersion, templateID string) error {
	if !ValidRepositoryID(version.ID) || version.TemplateID != templateID || !ValidRepositoryID(version.TemplateID) || strings.TrimSpace(version.TemplatePackageVersion) == "" || version.VersionNumber == 0 || version.VersionNumber > MaxJavaScriptSafeInteger || version.SchemaVersion <= 0 || !validVersionChecksum(version.ContentSHA256) || !validVersionTimestamp(version.CreatedAt) || len(version.DocumentJSON) == 0 {
		return ErrValidation
	}
	digest := sha256.Sum256(version.DocumentJSON)
	if version.ContentSHA256 != hex.EncodeToString(digest[:]) {
		return ErrValidation
	}
	metadata, canonical, err := builder.InspectRawDocumentJSON(version.DocumentJSON)
	if err != nil || !bytes.Equal(canonical, version.DocumentJSON) || metadata.SchemaVersion != version.SchemaVersion || metadata.TemplatePackageID != version.Template.TemplatePackageID || metadata.TemplatePackageVersion != version.TemplatePackageVersion || version.TemplatePackageVersion != version.Template.TemplatePackageVersion {
		return ErrValidation
	}
	return nil
}

func templateVisible(version StoredTemplateVersion, actor Actor) bool {
	if validateStoredTemplateVersion(version, version.TemplateID) != nil || validateTemplateSummary(version.Template) != nil || version.Template.ID != version.TemplateID {
		return false
	}
	if actor.HasPermission(adminPermission) {
		return true
	}
	if version.Template.Kind == TemplateOfficial {
		return version.Template.OwnerID == "" && version.Template.Status == TemplatePublished
	}
	return version.Template.OwnerID == actor.ID
}

func templateCloneVisible(version StoredTemplateVersion, actor Actor) bool {
	if !templateVisible(version, actor) {
		return false
	}
	return actor.HasPermission(adminPermission) || version.Template.Status != TemplateArchived
}

func validPersonalTemplateText(request SavePersonalTemplateRequest) bool {
	return strings.TrimSpace(request.Name) != "" && utf8.ValidString(request.Name) && utf8.RuneCountInString(request.Name) <= 190 && personalTemplateSlugPattern.MatchString(request.Slug) && len(request.Slug) <= 80 && utf8.ValidString(request.Description) && len(request.Description) <= 65535 && utf8.ValidString(request.ReleaseNotes) && len(request.ReleaseNotes) <= 65535
}

func validateTemplateSummary(template TemplateSummary) error {
	ownerValid := template.Kind == TemplateOfficial && template.OwnerID == "" || template.Kind == TemplatePersonal && ValidRepositoryID(template.OwnerID)
	currentValid := template.CurrentVersionNumber == nil || *template.CurrentVersionNumber > 0 && *template.CurrentVersionNumber <= MaxJavaScriptSafeInteger
	if !ValidRepositoryID(template.ID) || strings.TrimSpace(template.TemplatePackageID) == "" || strings.TrimSpace(template.TemplatePackageVersion) == "" || !template.Kind.Valid() || !template.Status.Valid() || !ownerValid || strings.TrimSpace(template.Name) == "" || !utf8.ValidString(template.Name) || utf8.RuneCountInString(template.Name) > 190 || !personalTemplateSlugPattern.MatchString(template.Slug) || len(template.Slug) > 190 || !utf8.ValidString(template.Description) || len(template.Description) > 65535 || !currentValid || !validVersionTimestamp(template.CreatedAt) || !validVersionTimestamp(template.UpdatedAt) || template.UpdatedAt.Before(template.CreatedAt) {
		return ErrValidation
	}
	return nil
}

func templateSummaryVisible(template TemplateSummary, actor Actor) bool {
	if actor.HasPermission(adminPermission) {
		return true
	}
	if template.Kind == TemplateOfficial {
		return template.Status == TemplatePublished
	}
	return template.OwnerID == actor.ID
}

func validProjectCloneJSON(request CloneTemplateRequest) bool {
	if request.ProjectStatus == "" || !utf8.ValidString(request.ProjectName) || !utf8.ValidString(request.ProjectDescription) {
		return false
	}
	for _, raw := range []json.RawMessage{request.StackJSON, request.FeaturesJSON, request.VariablesJSON} {
		var value map[string]any
		if len(raw) == 0 || json.Unmarshal(raw, &value) != nil || value == nil {
			return false
		}
	}
	return true
}
