package builderapp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"

	"yk-web-generator/backend/internal/builder"
)

const (
	documentIDPrefix = "bdoc_"
	versionIDPrefix  = "bver_"
	templateIDPrefix = "btpl_"
	receiptIDPrefix  = "brec_"

	adminPermission = "settings.manage"
)

// CreateDocumentRequest contains exactly one document source: an owned initial
// document or an immutable template version reference.
type CreateDocumentRequest struct {
	ProjectID         string
	TemplatePackageID string
	TemplateID        string
	TemplateVersion   *uint64
	InitialDocument   *builder.Document
}

// DocumentResult is the API-neutral current aggregate. ETag is the unquoted
// validator input; the HTTP layer is responsible for applying header syntax.
type DocumentResult struct {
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
	transactions Transactions
	read         ReadStore
	clock        Clock
	ids          IDGenerator
	registry     RegistryProvider
	audit        AuditSink
	limits       Limits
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
	if service == nil || strings.TrimSpace(actor.ID) == "" || strings.TrimSpace(request.ProjectID) == "" || strings.TrimSpace(request.TemplatePackageID) == "" {
		return DocumentResult{}, fmt.Errorf("create builder document arguments: %w", ErrInvalidArgument)
	}
	hasInitial := request.InitialDocument != nil
	hasTemplatePart := strings.TrimSpace(request.TemplateID) != "" || request.TemplateVersion != nil
	if hasInitial == hasTemplatePart || hasTemplatePart && (strings.TrimSpace(request.TemplateID) == "" || request.TemplateVersion == nil || *request.TemplateVersion == 0) {
		return DocumentResult{}, fmt.Errorf("create builder document requires exactly one complete source: %w", ErrInvalidArgument)
	}

	document, sourceTemplateID, sourceTemplateVersion, err := service.loadDocumentSource(ctx, request)
	if err != nil {
		return DocumentResult{}, err
	}
	if err := validateCreateDocumentLimits(document, service.limits); err != nil {
		return DocumentResult{}, err
	}
	if err := validateCreateDocumentSortOrders(document); err != nil {
		return DocumentResult{}, err
	}
	registry, err := service.registry.RegistryFor(request.TemplatePackageID)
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
	document.TemplatePackageID = request.TemplatePackageID
	document.Revision = 0
	document, err = builder.MigrateDocument(document, registry)
	if err != nil {
		return DocumentResult{}, fmt.Errorf("normalize builder document: %w: %v", ErrValidation, err)
	}
	if problems := builder.ValidateDocument(document, registry); len(problems) != 0 {
		return DocumentResult{}, fmt.Errorf("validate builder document %s at %s: %w", problems[0].Code, problems[0].Path, ErrValidation)
	}

	now := service.clock.Now().UTC()
	pageRevisions := make(map[string]uint64, len(document.Pages))
	for _, page := range document.Pages {
		pageRevisions[page.ID] = 0
	}
	stored := StoredDocument{Document: document, Revision: 0, Status: DocumentDraft, SourceTemplateID: sourceTemplateID, SourceTemplateVersionNumber: cloneUint64Pointer(sourceTemplateVersion), PageRevisions: pageRevisions, CreatedBy: actor.ID, UpdatedBy: actor.ID, CreatedAt: now, UpdatedAt: now}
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
		if err := store.CreateDocument(ctx, stored); err != nil {
			if errors.Is(err, ErrProjectBuilderExists) {
				return ErrProjectBuilderExists
			}
			return err
		}
		return nil
	}); err != nil {
		return DocumentResult{}, err
	}
	return documentResult(stored)
}

func (service *Service) loadDocumentSource(ctx context.Context, request CreateDocumentRequest) (builder.Document, string, *uint64, error) {
	if request.InitialDocument != nil {
		document, err := cloneBuilderDocument(*request.InitialDocument)
		return document, "", nil, err
	}
	version, err := service.read.GetTemplateVersion(ctx, request.TemplateID, request.TemplateVersion)
	if err != nil {
		return builder.Document{}, "", nil, err
	}
	if version.TemplateID != request.TemplateID || version.VersionNumber != *request.TemplateVersion || version.Template.ID != request.TemplateID || version.Template.TemplatePackageID != request.TemplatePackageID || version.SchemaVersion != builder.BuilderSchemaVersion {
		return builder.Document{}, "", nil, fmt.Errorf("template version metadata is inconsistent: %w", ErrValidation)
	}
	var document builder.Document
	if err := json.Unmarshal(version.DocumentJSON, &document); err != nil {
		return builder.Document{}, "", nil, fmt.Errorf("decode template version document: %w: %v", ErrValidation, err)
	}
	versionNumber := version.VersionNumber
	return document, version.TemplateID, &versionNumber, nil
}

func validateCreateDocumentLimits(document builder.Document, limits Limits) error {
	if limits.MaxPages <= 0 || len(document.Pages) > limits.MaxPages {
		return fmt.Errorf("builder document page count exceeds %d: %w", limits.MaxPages, ErrLimitExceeded)
	}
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

func validateCreateDocumentSortOrders(document builder.Document) error {
	seen := make(map[int]struct{}, len(document.Pages))
	for _, page := range document.Pages {
		if _, duplicate := seen[page.SortOrder]; duplicate {
			return fmt.Errorf("builder page sort order %d is duplicated: %w", page.SortOrder, ErrValidation)
		}
		seen[page.SortOrder] = struct{}{}
	}
	return nil
}

func (service *Service) GetDocument(ctx context.Context, actor Actor, documentID string) (DocumentResult, error) {
	if service == nil || strings.TrimSpace(actor.ID) == "" || strings.TrimSpace(documentID) == "" {
		return DocumentResult{}, fmt.Errorf("get builder document arguments: %w", ErrInvalidArgument)
	}
	stored, err := service.read.GetDocument(ctx, documentID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return DocumentResult{}, ErrNotFound
		}
		return DocumentResult{}, err
	}
	project, err := service.read.GetProject(ctx, stored.Document.ProjectID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return DocumentResult{}, ErrNotFound
		}
		return DocumentResult{}, err
	}
	if !service.actorCanAccessProject(actor, project) {
		return DocumentResult{}, ErrNotFound
	}
	return documentResult(stored)
}

func (service *Service) actorCanAccessProject(actor Actor, project StoredProject) bool {
	return project.CreatedBy == actor.ID || actor.HasPermission(adminPermission)
}

func (service *Service) newID(prefix string) (string, error) {
	switch prefix {
	case documentIDPrefix, versionIDPrefix, templateIDPrefix, receiptIDPrefix:
	default:
		return "", fmt.Errorf("unsupported builder ID prefix %q: %w", prefix, ErrInvalidArgument)
	}
	id, err := service.ids.NewID(prefix)
	if err != nil {
		return "", fmt.Errorf("generate builder ID: %w", err)
	}
	if !strings.HasPrefix(id, prefix) || len(id) == len(prefix) {
		return "", fmt.Errorf("generated builder ID has invalid prefix: %w", ErrInvalidArgument)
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
