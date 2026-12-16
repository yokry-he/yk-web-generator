package builderapp

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"time"
	"unicode/utf8"

	"yk-web-generator/backend/internal/builder"
)

const (
	documentIDPrefix        = "bdoc_"
	versionIDPrefix         = "bver_"
	templateIDPrefix        = "btpl_"
	templateVersionIDPrefix = "btplv_"
	projectIDPrefix         = "project_"
	pageIDPrefix            = "bpage_"
	nodeIDPrefix            = "bnode_"
	receiptIDPrefix         = "brec_"
	creationReceiptIDPrefix = "bcrec_"

	adminPermission          = "settings.manage"
	templatesWritePermission = "templates.write"
)

// CreateDocumentRequest contains exactly one document source: an owned initial
// document or an immutable template version reference.
type CreateDocumentRequest struct {
	ProjectID              string
	TemplatePackageID      string
	TemplatePackageVersion string
	TemplateID             string
	TemplateVersion        *uint64
	InitialDocument        *builder.Document
}

// DocumentResult is the API-neutral current aggregate. ETag is the unquoted
// validator input; the HTTP layer is responsible for applying header syntax.
type DocumentResult struct {
	ProjectName   string
	Document      builder.Document
	Revision      uint64
	PageRevisions map[string]uint64
	ETag          string
}

func (result DocumentResult) Clone() (DocumentResult, error) {
	document, err := cloneBuilderDocument(result.Document)
	if err != nil {
		return DocumentResult{}, err
	}
	result.Document = document
	result.PageRevisions = cloneRevisionMap(result.PageRevisions)
	return result, nil
}

// Service coordinates Builder use cases without exposing repository locks or
// transport concerns. Future Task 7+ methods reuse the same validated ports.
type Service struct {
	checkAction   func(context.Context, string, string) error
	publicColumns func(context.Context, string, string) ([]string, error)
	transactions  Transactions
	read          ReadStore
	clock         Clock
	ids           IDGenerator
	registry      RegistryProvider
	audit         AuditSink
	limits        Limits
}

// utcMicrosecond is the shared application/persistence time boundary. MySQL
// DATETIME(6) discards sub-microsecond precision, so terminal responses must be
// built from the same precision that can be read back for an exact replay.
func utcMicrosecond(value time.Time) time.Time {
	return value.UTC().Truncate(time.Microsecond)
}

func NewService(transactions Transactions, clock Clock, ids IDGenerator, registry RegistryProvider, audit AuditSink, limits Limits) (*Service, error) {
	if dependencyIsNil(transactions) || dependencyIsNil(clock) || dependencyIsNil(ids) || dependencyIsNil(registry) || dependencyIsNil(audit) {
		return nil, fmt.Errorf("builder service dependency is nil: %w", ErrInvalidArgument)
	}
	read := transactions.ReadStore()
	if dependencyIsNil(read) {
		return nil, fmt.Errorf("builder service read store is nil: %w", ErrInvalidArgument)
	}
	if limits == (Limits{}) {
		limits = DefaultLimits()
	}
	if err := validateCommandResponseLimit(limits.MaxSnapshotJSONBytes); err != nil {
		return nil, err
	}
	if err := validateCreationResponseLimit(limits.MaxCreationResponseJSONBytes); err != nil {
		return nil, err
	}
	if err := validateCreationReceiptDuration(limits.ProcessingLease); err != nil {
		return nil, err
	}
	if err := validateCreationReceiptDuration(limits.ReceiptRetention); err != nil {
		return nil, err
	}
	return &Service{transactions: transactions, read: read, clock: clock, ids: ids, registry: registry, audit: audit, limits: limits}, nil
}

func dependencyIsNil(value any) bool {
	if value == nil {
		return true
	}
	reflected := reflect.ValueOf(value)
	switch reflected.Kind() {
	case reflect.Chan, reflect.Func, reflect.Interface, reflect.Map, reflect.Pointer, reflect.Slice:
		return reflected.IsNil()
	default:
		return false
	}
}

func (service *Service) CreateDocument(ctx context.Context, actor Actor, request CreateDocumentRequest) (DocumentResult, error) {
	if service == nil || strings.TrimSpace(actor.ID) == "" || strings.TrimSpace(request.ProjectID) == "" || strings.TrimSpace(request.TemplatePackageID) == "" || strings.TrimSpace(request.TemplatePackageVersion) == "" {
		return DocumentResult{}, fmt.Errorf("create builder document arguments: %w", ErrInvalidArgument)
	}
	hasInitial := request.InitialDocument != nil
	hasTemplatePart := strings.TrimSpace(request.TemplateID) != "" || request.TemplateVersion != nil
	if hasInitial == hasTemplatePart || hasTemplatePart && (strings.TrimSpace(request.TemplateID) == "" || request.TemplateVersion == nil || *request.TemplateVersion == 0) {
		return DocumentResult{}, fmt.Errorf("create builder document requires exactly one complete source: %w", ErrInvalidArgument)
	}
	if request.InitialDocument != nil {
		if err := validatePageUTF8(*request.InitialDocument); err != nil {
			return DocumentResult{}, err
		}
	}

	document, sourceTemplate, err := service.loadDocumentSource(ctx, actor, request)
	if err != nil {
		return DocumentResult{}, err
	}
	if err := validateCreateDocumentPageCount(document, service.limits); err != nil {
		return DocumentResult{}, err
	}
	registry, err := service.registry.RegistryFor(request.TemplatePackageID, request.TemplatePackageVersion)
	if err != nil {
		return DocumentResult{}, err
	}
	if registry == nil {
		return DocumentResult{}, fmt.Errorf("template package registry is nil: %w", ErrValidation)
	}

	documentID, err := service.newID(documentIDPrefix)
	if err != nil {
		return DocumentResult{}, err
	}
	document.ID = documentID
	document.ProjectID = request.ProjectID
	if document.TemplatePackageID != request.TemplatePackageID || document.TemplatePackageVersion != request.TemplatePackageVersion {
		return DocumentResult{}, fmt.Errorf("document package pin does not match request: %w", ErrValidation)
	}
	document.TemplatePackageID = request.TemplatePackageID
	document.TemplatePackageVersion = request.TemplatePackageVersion
	document.Revision = 0
	if sourceTemplate != nil {
		if err := remapTemplatePageIDs(&document, documentID); err != nil {
			return DocumentResult{}, err
		}
	}
	if err := validatePersistentDocumentPages(document); err != nil {
		return DocumentResult{}, err
	}
	document, err = builder.MigrateDocument(document, registry)
	if err != nil {
		return DocumentResult{}, fmt.Errorf("normalize builder document: %w: %v", ErrValidation, err)
	}
	if problems := builder.ValidateDocument(document, registry); len(problems) != 0 {
		return DocumentResult{}, fmt.Errorf("validate builder document %s at %s: %w", problems[0].Code, problems[0].Path, ErrValidation)
	}
	if err := validateCanonicalPageSizes(document, service.limits); err != nil {
		return DocumentResult{}, err
	}

	now := service.clock.Now().UTC()
	pageRevisions := make(map[string]uint64, len(document.Pages))
	for _, page := range document.Pages {
		pageRevisions[page.ID] = 0
	}
	stored := StoredDocument{Document: document, Revision: 0, Status: DocumentDraft, PageRevisions: pageRevisions, CreatedBy: actor.ID, UpdatedBy: actor.ID, CreatedAt: now, UpdatedAt: now}
	if sourceTemplate != nil {
		stored.SourceTemplateID = sourceTemplate.TemplateID
		stored.SourceTemplateVersionNumber = cloneUint64Pointer(&sourceTemplate.VersionNumber)
	}
	if err := service.transactions.WithinTransaction(ctx, func(store Store) error {
		project, err := store.GetProject(ctx, request.ProjectID, LockUpdate)
		if err != nil {
			if errors.Is(err, ErrNotFound) {
				return ErrNotFound
			}
			return err
		}
		if !service.actorCanAccessProject(actor, project) {
			return ErrNotFound
		}
		if sourceTemplate != nil {
			locked, err := store.GetTemplateVersionForUpdate(ctx, request.TemplateID, request.TemplateVersion)
			if err != nil {
				if hideTemplateReadError(err) {
					return ErrNotFound
				}
				return err
			}
			if !templateVersionVisibleToActor(locked, actor, request) || !sameTemplateVersionIdentity(*sourceTemplate, locked) {
				return ErrNotFound
			}
		}
		if err := store.CreateDocument(ctx, stored); err != nil {
			if errors.Is(err, ErrProjectBuilderExists) {
				return ErrProjectBuilderExists
			}
			return err
		}
		return nil
	}); err != nil {
		return DocumentResult{}, service.withConflictAudit(ctx, actor, request.ProjectID, err)
	}
	result, err := documentResult(stored)
	if err != nil {
		return DocumentResult{}, err
	}
	service.recordBestEffortAudit(ctx, actor, auditDocumentCreated, stored.Document.ID, AuditOutcomeSuccess, map[string]string{"projectId": stored.Document.ProjectID, "revision": auditRevision(stored.Revision)})
	return result, nil
}

func (service *Service) loadDocumentSource(ctx context.Context, actor Actor, request CreateDocumentRequest) (builder.Document, *StoredTemplateVersion, error) {
	if request.InitialDocument != nil {
		document, err := cloneBuilderDocument(*request.InitialDocument)
		return document, nil, err
	}
	version, err := service.read.GetTemplateVersion(ctx, request.TemplateID, request.TemplateVersion)
	if err != nil {
		if hideTemplateReadError(err) {
			return builder.Document{}, nil, ErrNotFound
		}
		return builder.Document{}, nil, err
	}
	if !templateVersionVisibleToActor(version, actor, request) {
		return builder.Document{}, nil, ErrNotFound
	}
	var document builder.Document
	if err := json.Unmarshal(version.DocumentJSON, &document); err != nil {
		return builder.Document{}, nil, fmt.Errorf("decode template version document: %w: %v", ErrValidation, err)
	}
	owned := version.Clone()
	return document, &owned, nil
}

func hideTemplateReadError(err error) bool {
	return errors.Is(err, ErrNotFound) || errors.Is(err, ErrValidation) || errors.Is(err, ErrLimitExceeded) || errors.Is(err, ErrTemplatePackageUnsupported)
}

func sameTemplateVersionIdentity(preflight, locked StoredTemplateVersion) bool {
	return preflight.ID == locked.ID && preflight.TemplateID == locked.TemplateID && preflight.VersionNumber == locked.VersionNumber &&
		preflight.SchemaVersion == locked.SchemaVersion && preflight.ContentSHA256 == locked.ContentSHA256 &&
		bytes.Equal(preflight.DocumentJSON, locked.DocumentJSON) &&
		preflight.Template.ID == locked.Template.ID && preflight.Template.TemplatePackageID == locked.Template.TemplatePackageID && preflight.Template.TemplatePackageVersion == locked.Template.TemplatePackageVersion &&
		preflight.TemplatePackageVersion == locked.TemplatePackageVersion &&
		preflight.Template.OwnerID == locked.Template.OwnerID && preflight.Template.Kind == locked.Template.Kind &&
		preflight.Template.Status == locked.Template.Status && equalOptionalUint64(preflight.Template.CurrentVersionNumber, locked.Template.CurrentVersionNumber)
}

func equalOptionalUint64(left, right *uint64) bool {
	return left == nil && right == nil || left != nil && right != nil && *left == *right
}

func templateVersionVisibleToActor(version StoredTemplateVersion, actor Actor, request CreateDocumentRequest) bool {
	template := version.Template
	metadataValid := version.TemplateID == request.TemplateID && version.VersionNumber == *request.TemplateVersion &&
		template.ID == request.TemplateID && template.TemplatePackageID == request.TemplatePackageID && template.TemplatePackageVersion == request.TemplatePackageVersion && version.TemplatePackageVersion == request.TemplatePackageVersion &&
		version.SchemaVersion == builder.BuilderSchemaVersion && template.Kind.Valid() && template.Status.Valid() &&
		(template.Kind == TemplateOfficial && template.OwnerID == "" || template.Kind == TemplatePersonal && strings.TrimSpace(template.OwnerID) != "")
	if !metadataValid {
		return false
	}
	if actor.HasPermission(adminPermission) {
		return true
	}
	if template.Kind == TemplateOfficial {
		return template.Status == TemplatePublished
	}
	return template.OwnerID == actor.ID && (template.Status == TemplateDraft || template.Status == TemplatePublished)
}

func remapTemplatePageIDs(document *builder.Document, documentID string) error {
	seen := make(map[string]struct{}, len(document.Pages))
	for index := range document.Pages {
		// Task 6 owns only page-row identity. Node IDs and typed node references
		// remain untouched until the explicit deep-remap work in Task 10.
		sum := sha256.Sum256([]byte(documentID + "\x00" + document.Pages[index].ID))
		pageID := fmt.Sprintf("bpage_%x", sum[:29])
		if !ValidRepositoryID(pageID) {
			return fmt.Errorf("derived builder page ID is invalid: %w", ErrValidation)
		}
		if _, duplicate := seen[pageID]; duplicate {
			return fmt.Errorf("derived builder page ID collides: %w", ErrValidation)
		}
		seen[pageID] = struct{}{}
		document.Pages[index].ID = pageID
	}
	return nil
}

func validateCreateDocumentPageCount(document builder.Document, limits Limits) error {
	if limits.MaxPages <= 0 || len(document.Pages) > limits.MaxPages {
		return fmt.Errorf("builder document page count exceeds %d: %w", limits.MaxPages, ErrLimitExceeded)
	}
	return nil
}

func validateCanonicalPageSizes(document builder.Document, limits Limits) error {
	if limits.MaxPageJSONBytes <= 0 {
		return fmt.Errorf("builder page JSON limit is invalid: %w", ErrLimitExceeded)
	}
	for index := range document.Pages {
		payload, err := json.Marshal(document.Pages[index])
		if err != nil {
			return fmt.Errorf("marshal builder page %d: %w: %v", index, ErrValidation, err)
		}
		if len(payload) > limits.MaxPageJSONBytes {
			return fmt.Errorf("builder page %d exceeds %d bytes: %w", index, limits.MaxPageJSONBytes, ErrLimitExceeded)
		}
	}
	return nil
}

func validatePageUTF8(document builder.Document) error {
	for _, page := range document.Pages {
		if !utf8.ValidString(page.ID) || !utf8.ValidString(page.Key) || !utf8.ValidString(page.Title) || !utf8.ValidString(page.RoutePath) {
			return fmt.Errorf("builder page contains invalid UTF-8: %w", ErrValidation)
		}
	}
	return nil
}

func validatePersistentDocumentPages(document builder.Document) error {
	if err := validatePageUTF8(document); err != nil {
		return err
	}
	seen := make(map[int]struct{}, len(document.Pages))
	for _, page := range document.Pages {
		if !ValidRepositoryID(page.ID) {
			return fmt.Errorf("builder page ID is invalid: %w", ErrValidation)
		}
		if strings.TrimSpace(page.Key) == "" || utf8.RuneCountInString(page.Key) > 190 {
			return fmt.Errorf("builder page key is invalid: %w", ErrValidation)
		}
		if strings.TrimSpace(page.Title) == "" || utf8.RuneCountInString(page.Title) > 190 {
			return fmt.Errorf("builder page title is invalid: %w", ErrValidation)
		}
		if strings.TrimSpace(page.RoutePath) == "" || utf8.RuneCountInString(page.RoutePath) > 512 {
			return fmt.Errorf("builder page route is invalid: %w", ErrValidation)
		}
		if page.SortOrder < -1<<31 || page.SortOrder > 1<<31-1 {
			return fmt.Errorf("builder page sort order is outside int32: %w", ErrValidation)
		}
		if _, duplicate := seen[page.SortOrder]; duplicate {
			return fmt.Errorf("builder page sort order %d is duplicated: %w", page.SortOrder, ErrValidation)
		}
		seen[page.SortOrder] = struct{}{}
	}
	return nil
}

func (service *Service) GetDocument(ctx context.Context, actor Actor, documentID string) (DocumentResult, error) {
	if service == nil || strings.TrimSpace(actor.ID) == "" {
		return DocumentResult{}, fmt.Errorf("get builder document arguments: %w", ErrInvalidArgument)
	}
	if !ValidRepositoryID(documentID) {
		return DocumentResult{}, ErrNotFound
	}
	projection, err := service.read.GetDocumentProject(ctx, documentID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return DocumentResult{}, ErrNotFound
		}
		return DocumentResult{}, err
	}
	if projection.DocumentID != documentID || !ValidRepositoryID(projection.ProjectID) || projection.ProjectCreatedBy != actor.ID && !actor.HasPermission(adminPermission) {
		return DocumentResult{}, ErrNotFound
	}
	stored, err := service.read.GetDocument(ctx, documentID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return DocumentResult{}, ErrNotFound
		}
		return DocumentResult{}, err
	}
	if stored.Document.ID != projection.DocumentID || stored.Document.ProjectID != projection.ProjectID {
		return DocumentResult{}, ErrNotFound
	}
	result, err := documentResult(stored)
	result.ProjectName = projection.ProjectName
	return result, err
}

func (service *Service) actorCanAccessProject(actor Actor, project StoredProject) bool {
	return project.CreatedBy == actor.ID || actor.HasPermission(adminPermission)
}

func (service *Service) newID(prefix string) (string, error) {
	switch prefix {
	case documentIDPrefix, versionIDPrefix, templateIDPrefix, templateVersionIDPrefix, projectIDPrefix, pageIDPrefix, nodeIDPrefix, receiptIDPrefix, creationReceiptIDPrefix:
	default:
		return "", fmt.Errorf("unsupported builder ID prefix %q: %w", prefix, ErrInvalidArgument)
	}
	id, err := service.ids.NewID(prefix)
	if err != nil {
		return "", fmt.Errorf("generate builder ID: %w", err)
	}
	if !strings.HasPrefix(id, prefix) || len(id) == len(prefix) || !ValidRepositoryID(id) {
		return "", fmt.Errorf("generated builder ID %q for %s has invalid prefix: %w", id, prefix, ErrInvalidArgument)
	}
	return id, nil
}

func documentResult(stored StoredDocument) (DocumentResult, error) {
	owned, err := stored.Clone()
	if err != nil {
		return DocumentResult{}, err
	}
	return DocumentResult{Document: owned.Document, Revision: owned.Revision, PageRevisions: owned.PageRevisions, ETag: fmt.Sprintf("builder-%s-r%d", owned.Document.ID, owned.Revision)}, nil
}
