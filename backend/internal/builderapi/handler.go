package builderapi

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"reflect"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapp"
)

const (
	readPermission = "builder.read"
	editPermission = "builder.edit"
)

type Service interface {
	GetPublication(context.Context, builderapp.Actor, string) (*builderapp.Publication, error)
	PublishVersion(context.Context, builderapp.Actor, string, string, string) (builderapp.Publication, error)
	ListSiteProjects(context.Context, builderapp.Actor, builderapp.PageRequest) (builderapp.SiteProjectPage, error)
	CreateDocument(context.Context, builderapp.Actor, builderapp.CreateDocumentRequest) (builderapp.DocumentResult, error)
	GetDocument(context.Context, builderapp.Actor, string) (builderapp.DocumentResult, error)
	ApplyCommandBatch(context.Context, builderapp.Actor, builderapp.CommandBatch) (builderapp.CommandBatchResult, error)
	CreateVersion(context.Context, builderapp.Actor, string, builderapp.CreateVersionRequest) (builderapp.StoredVersion, error)
	ListVersions(context.Context, builderapp.Actor, string, builderapp.PageRequest) (builderapp.VersionPage, error)
	GetVersion(context.Context, builderapp.Actor, string, string) (builderapp.StoredVersion, error)
	RestoreVersion(context.Context, builderapp.Actor, string, string, builderapp.RestoreVersionRequest) (builderapp.DocumentResult, error)
	SavePersonalTemplate(context.Context, builderapp.Actor, builderapp.SavePersonalTemplateRequest) (builderapp.StoredTemplateVersion, error)
	ListTemplates(context.Context, builderapp.Actor, builderapp.TemplateFilter) (builderapp.TemplatePage, error)
	CloneTemplate(context.Context, builderapp.Actor, builderapp.CloneTemplateRequest) (builderapp.CloneTemplateResult, error)
}

type Authenticator func(*http.Request) (builderapp.Actor, bool)
type RequestIDGenerator func() (string, error)

type Config struct {
	// 独立 Go 部署可在首次发布时检查访客运行时，失败时保留原线上版本。
	PreparePublication func() error
	Service            Service
	Authenticate       Authenticator
	Limits             builderapp.Limits
	NewRequestID       RequestIDGenerator
}

type Handler struct {
	preparePublication func() error
	service            Service
	authenticate       Authenticator
	newRequestID       RequestIDGenerator
	maxBodyBytes       int64
	maxCommands        int
}

type CreateDocumentRequest struct {
	ProjectID              string            `json:"projectId"`
	TemplatePackageID      string            `json:"templatePackageId"`
	TemplatePackageVersion string            `json:"templatePackageVersion"`
	TemplateID             string            `json:"templateId,omitempty"`
	TemplateVersion        *uint64           `json:"templateVersion,omitempty"`
	InitialDocument        *builder.Document `json:"initialDocument,omitempty"`
}

type CommandBatchRequest struct {
	BaseRevision     *uint64           `json:"baseRevision"`
	PageID           string            `json:"pageId,omitempty"`
	BasePageRevision *uint64           `json:"basePageRevision,omitempty"`
	ClientSessionID  string            `json:"clientSessionId,omitempty"`
	Commands         []builder.Command `json:"commands"`
}

type CreateVersionRequest struct {
	Label        string  `json:"label,omitempty"`
	Description  string  `json:"description,omitempty"`
	BaseRevision *uint64 `json:"baseRevision"`
}

type RestoreVersionRequest struct {
	BaseRevision *uint64 `json:"baseRevision"`
}

type SaveTemplateRequest struct {
	Name         string  `json:"name"`
	Slug         string  `json:"slug"`
	Description  string  `json:"description,omitempty"`
	BaseRevision *uint64 `json:"baseRevision"`
}

type CloneTemplateRequest struct {
	VersionNumber      *uint64 `json:"versionNumber"`
	PresetID           string  `json:"presetId,omitempty"`
	ThemeID            string  `json:"themeId,omitempty"`
	ProjectName        string  `json:"projectName"`
	ProjectDescription string  `json:"projectDescription,omitempty"`
}

type documentResponse struct {
	ProjectName   string            `json:"projectName,omitempty"`
	Document      builder.Document  `json:"document"`
	Revision      uint64            `json:"revision"`
	PageRevisions map[string]uint64 `json:"pageRevisions"`
}

type versionSummaryResponse struct {
	ID             string    `json:"id"`
	DocumentID     string    `json:"documentId"`
	VersionNumber  uint64    `json:"versionNumber"`
	SourceRevision uint64    `json:"sourceRevision"`
	SchemaVersion  int       `json:"schemaVersion"`
	Label          string    `json:"label,omitempty"`
	Description    string    `json:"description,omitempty"`
	ContentSHA256  string    `json:"contentSha256"`
	CreatedBy      string    `json:"createdBy,omitempty"`
	CreatedAt      time.Time `json:"createdAt"`
}

type storedVersionResponse struct {
	versionSummaryResponse
	Document json.RawMessage `json:"document"`
}

type versionPageResponse struct {
	Versions   []versionSummaryResponse `json:"versions"`
	NextCursor string                   `json:"nextCursor,omitempty"`
}

type templateSummaryResponse struct {
	ID                     string                    `json:"id"`
	TemplatePackageID      string                    `json:"templatePackageId"`
	TemplatePackageVersion string                    `json:"templatePackageVersion"`
	OwnerID                string                    `json:"ownerId,omitempty"`
	Kind                   builderapp.TemplateKind   `json:"kind"`
	Name                   string                    `json:"name"`
	Slug                   string                    `json:"slug"`
	Description            string                    `json:"description,omitempty"`
	Status                 builderapp.TemplateStatus `json:"status"`
	CurrentVersionNumber   *uint64                   `json:"currentVersionNumber,omitempty"`
	CreatedAt              time.Time                 `json:"createdAt"`
	UpdatedAt              time.Time                 `json:"updatedAt"`
}

type storedTemplateVersionResponse struct {
	Template               templateSummaryResponse `json:"template"`
	ID                     string                  `json:"id"`
	TemplateID             string                  `json:"templateId"`
	TemplatePackageVersion string                  `json:"templatePackageVersion"`
	VersionNumber          uint64                  `json:"versionNumber"`
	SchemaVersion          int                     `json:"schemaVersion"`
	Document               json.RawMessage         `json:"document"`
	ContentSHA256          string                  `json:"contentSha256"`
	ReleaseNotes           string                  `json:"releaseNotes,omitempty"`
	CreatedBy              string                  `json:"createdBy,omitempty"`
	CreatedAt              time.Time               `json:"createdAt"`
}

type templatePageResponse struct {
	Templates  []templateSummaryResponse `json:"templates"`
	NextCursor string                    `json:"nextCursor,omitempty"`
}

type projectResponse struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Description string    `json:"description,omitempty"`
	Status      string    `json:"status"`
	CreatedBy   string    `json:"createdBy"`
	CreatedAt   time.Time `json:"createdAt"`
	UpdatedAt   time.Time `json:"updatedAt"`
}

type cloneResponse struct {
	Project  projectResponse  `json:"project"`
	Document documentResponse `json:"document"`
}

type route struct {
	method     string
	permission string
	documentID string
	versionID  string
	templateID string
	handle     func(http.ResponseWriter, *http.Request, requestContext)
	allowQuery bool
}

type requestContext struct {
	actor     builderapp.Actor
	requestID string
	route     route
}

func NewHandler(config Config) (http.Handler, error) {
	if dependencyNil(config.Service) || config.Authenticate == nil || config.NewRequestID == nil {
		return nil, fmt.Errorf("builder API dependency is nil: %w", builderapp.ErrInvalidArgument)
	}
	limits := config.Limits
	if limits == (builderapp.Limits{}) {
		limits = builderapp.DefaultLimits()
	}
	maxBody := limits.MaxBodyBytes
	if maxBody <= 0 || maxBody > absoluteMaxBodyBytes {
		maxBody = absoluteMaxBodyBytes
	}
	maxCommands := limits.MaxCommands
	if maxCommands <= 0 || maxCommands > 100 {
		maxCommands = 100
	}
	return &Handler{preparePublication: config.PreparePublication, service: config.Service, authenticate: config.Authenticate, newRequestID: config.NewRequestID, maxBodyBytes: maxBody, maxCommands: maxCommands}, nil
}

func dependencyNil(value any) bool {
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

func (handler *Handler) ServeHTTP(w http.ResponseWriter, request *http.Request) {
	requestID, requestIDOK := handler.requestID(request)
	w.Header().Set("X-Request-ID", requestID)
	if !requestIDOK {
		handler.writeTransportError(w, requestID, &transportError{status: http.StatusServiceUnavailable, code: "internal_error", message: publicMessage("internal_error")})
		return
	}
	route, allowed, ok := handler.match(request.URL.Path, request.Method)
	if !ok {
		if len(allowed) != 0 {
			w.Header().Set("Allow", strings.Join(allowed, ", "))
			handler.writeTransportError(w, requestID, &transportError{status: http.StatusMethodNotAllowed, code: "method_not_allowed", message: "Method is not allowed for this Builder route."})
			return
		}
		handler.writeTransportError(w, requestID, &transportError{status: http.StatusNotFound, code: "route_not_found", message: "Builder route was not found."})
		return
	}
	actor, authenticated := handler.authenticate(request)
	if !authenticated || strings.TrimSpace(actor.ID) == "" {
		handler.writeTransportError(w, requestID, &transportError{status: http.StatusUnauthorized, code: "unauthorized", message: "A valid authenticated session is required."})
		return
	}
	if !actor.HasPermission(route.permission) {
		handler.writeTransportError(w, requestID, &transportError{status: http.StatusForbidden, code: "forbidden", message: "The authenticated session lacks the required Builder permission."})
		return
	}
	if _, err := url.ParseQuery(request.URL.RawQuery); err != nil {
		handler.writeTransportError(w, requestID, badRequest("invalid_query", "Query string is malformed."))
		return
	}
	if !route.allowQuery && len(request.URL.Query()) != 0 {
		handler.writeTransportError(w, requestID, badRequest("invalid_query", "This Builder route does not accept query parameters."))
		return
	}
	route.handle(w, request, requestContext{actor: actor, requestID: requestID, route: route})
}

func (handler *Handler) match(path, method string) (route, []string, bool) {
	if path == "" || path != strings.TrimSuffix(path, "/") {
		return route{}, nil, false
	}
	segments := strings.Split(strings.TrimPrefix(path, "/"), "/")
	if len(segments) < 3 || segments[0] != "api" || segments[1] != "builder" {
		return route{}, nil, false
	}
	var candidate route
	switch {
	case len(segments) == 3 && segments[2] == "projects":
		candidate = route{method: http.MethodGet, permission: readPermission, allowQuery: true, handle: handler.listSiteProjects}
	case len(segments) == 3 && segments[2] == "documents":
		candidate = route{method: http.MethodPost, permission: editPermission, handle: handler.createDocument}
	case len(segments) == 4 && segments[2] == "documents" && validPathID(segments[3]):
		candidate = route{method: http.MethodGet, permission: readPermission, documentID: segments[3], handle: handler.getDocument}
	case len(segments) == 5 && segments[2] == "documents" && validPathID(segments[3]) && segments[4] == "commands":
		candidate = route{method: http.MethodPost, permission: editPermission, documentID: segments[3], handle: handler.commands}
	case len(segments) == 5 && segments[2] == "documents" && validPathID(segments[3]) && segments[4] == "publication":
		switch method {
		case http.MethodGet:
			candidate = route{method: http.MethodGet, permission: readPermission, documentID: segments[3], handle: handler.getPublication}
		case http.MethodPut:
			candidate = route{method: http.MethodPut, permission: editPermission, documentID: segments[3], handle: handler.publishVersion}
		default:
			return route{}, []string{http.MethodGet, http.MethodPut}, false
		}
	case len(segments) == 5 && segments[2] == "documents" && validPathID(segments[3]) && segments[4] == "versions":
		switch method {
		case http.MethodGet:
			candidate = route{method: http.MethodGet, permission: readPermission, documentID: segments[3], allowQuery: true, handle: handler.listVersions}
		case http.MethodPost:
			candidate = route{method: http.MethodPost, permission: editPermission, documentID: segments[3], handle: handler.createVersion}
		default:
			return route{}, []string{http.MethodGet, http.MethodPost}, false
		}
	case len(segments) == 6 && segments[2] == "documents" && validPathID(segments[3]) && segments[4] == "versions" && validPathID(segments[5]):
		candidate = route{method: http.MethodGet, permission: readPermission, documentID: segments[3], versionID: segments[5], handle: handler.getVersion}
	case len(segments) == 7 && segments[2] == "documents" && validPathID(segments[3]) && segments[4] == "versions" && validPathID(segments[5]) && segments[6] == "restore":
		candidate = route{method: http.MethodPost, permission: editPermission, documentID: segments[3], versionID: segments[5], handle: handler.restoreVersion}
	case len(segments) == 5 && segments[2] == "documents" && validPathID(segments[3]) && segments[4] == "templates":
		candidate = route{method: http.MethodPost, permission: editPermission, documentID: segments[3], handle: handler.saveTemplate}
	case len(segments) == 3 && segments[2] == "templates":
		candidate = route{method: http.MethodGet, permission: readPermission, handle: handler.listTemplates, allowQuery: true}
	case len(segments) == 5 && segments[2] == "templates" && validPathID(segments[3]) && segments[4] == "clone":
		candidate = route{method: http.MethodPost, permission: editPermission, templateID: segments[3], handle: handler.cloneTemplate}
	default:
		return route{}, nil, false
	}
	if candidate.handle == nil || method != candidate.method {
		return route{}, []string{candidate.method}, false
	}
	return candidate, nil, true
}

func validPathID(id string) bool {
	decoded, err := url.PathUnescape(id)
	return err == nil && decoded == id && builderapp.ValidRepositoryID(id)
}

func (handler *Handler) createDocument(w http.ResponseWriter, request *http.Request, context requestContext) {
	var body CreateDocumentRequest
	if err := decodeStrictJSON(w, request, handler.maxBodyBytes, &body); err != nil {
		handler.writeTransportError(w, context.requestID, err)
		return
	}
	hasInitial := body.InitialDocument != nil
	hasTemplate := body.TemplateID != "" || body.TemplateVersion != nil
	if !validID(body.ProjectID) || !validID(body.TemplatePackageID) || !validRuneText(body.TemplatePackageVersion, 64, false) || hasInitial == hasTemplate || hasTemplate && (!validID(body.TemplateID) || body.TemplateVersion == nil || *body.TemplateVersion == 0 || *body.TemplateVersion > builderapp.MaxJavaScriptSafeInteger) {
		handler.writeTransportError(w, context.requestID, badRequest("invalid_request", "Document creation request is invalid."))
		return
	}
	result, err := handler.service.CreateDocument(request.Context(), context.actor, builderapp.CreateDocumentRequest{ProjectID: body.ProjectID, TemplatePackageID: body.TemplatePackageID, TemplatePackageVersion: body.TemplatePackageVersion, TemplateID: body.TemplateID, TemplateVersion: body.TemplateVersion, InitialDocument: body.InitialDocument})
	if err != nil {
		handler.writeApplicationError(w, context.requestID, err)
		return
	}
	if result.Revision != 0 {
		handler.writeApplicationError(w, context.requestID, errors.New("created builder document revision is invalid"))
		return
	}
	handler.writeDocument(w, http.StatusCreated, context.requestID, "", body.ProjectID, body.TemplatePackageID, result)
}

func (handler *Handler) getDocument(w http.ResponseWriter, request *http.Request, context requestContext) {
	result, err := handler.service.GetDocument(request.Context(), context.actor, context.route.documentID)
	if err != nil {
		handler.writeApplicationError(w, context.requestID, err)
		return
	}
	handler.writeDocument(w, http.StatusOK, context.requestID, context.route.documentID, "", "", result)
}

func (handler *Handler) commands(w http.ResponseWriter, request *http.Request, context requestContext) {
	keys := request.Header.Values("Idempotency-Key")
	if len(keys) == 0 || keys[0] == "" {
		handler.writeTransportError(w, context.requestID, badRequest("idempotency_key_required", "Idempotency-Key is required."))
		return
	}
	if len(keys) != 1 {
		handler.writeTransportError(w, context.requestID, badRequest("invalid_idempotency_key", "Idempotency-Key must contain one value."))
		return
	}
	key := keys[0]
	if !validIdempotencyKey(key) {
		handler.writeTransportError(w, context.requestID, badRequest("invalid_idempotency_key", "Idempotency-Key has an invalid format."))
		return
	}
	var body CommandBatchRequest
	if err := decodeStrictJSON(w, request, handler.maxBodyBytes, &body); err != nil {
		handler.writeTransportError(w, context.requestID, err)
		return
	}
	if body.BaseRevision == nil || *body.BaseRevision > builderapp.MaxJavaScriptSafeInteger || len(body.Commands) == 0 || body.PageID != "" && !validID(body.PageID) || body.BasePageRevision != nil && *body.BasePageRevision > builderapp.MaxJavaScriptSafeInteger || body.ClientSessionID != "" && !validID(body.ClientSessionID) {
		handler.writeTransportError(w, context.requestID, badRequest("invalid_request", "Command batch request is invalid."))
		return
	}
	if len(body.Commands) > handler.maxCommands {
		handler.writeTransportError(w, context.requestID, &transportError{status: http.StatusUnprocessableEntity, code: "limit_exceeded", message: "Command batch exceeds the configured limit."})
		return
	}
	if err := validateIfMatch(request, context.route.documentID, *body.BaseRevision); err != nil {
		handler.writeTransportError(w, context.requestID, err)
		return
	}
	result, err := handler.service.ApplyCommandBatch(request.Context(), context.actor, builderapp.CommandBatch{DocumentID: context.route.documentID, BaseRevision: *body.BaseRevision, PageID: body.PageID, BasePageRevision: body.BasePageRevision, ClientSessionID: body.ClientSessionID, IdempotencyKey: key, Commands: body.Commands})
	if len(result.Response.JSON) != 0 && (err == nil || result.Response.ErrorCode != "") {
		handler.writeCommandResponse(w, context.requestID, context.route.documentID, result.Response)
		return
	}
	if err != nil {
		handler.writeApplicationError(w, context.requestID, err)
		return
	}
	handler.writeApplicationError(w, context.requestID, errors.New("builder command response is missing"))
}

func (handler *Handler) createVersion(w http.ResponseWriter, request *http.Request, context requestContext) {
	var body CreateVersionRequest
	if err := decodeStrictJSON(w, request, handler.maxBodyBytes, &body); err != nil {
		handler.writeTransportError(w, context.requestID, err)
		return
	}
	if body.BaseRevision == nil || *body.BaseRevision > builderapp.MaxJavaScriptSafeInteger || !validRuneText(body.Label, 190, true) || !validByteText(body.Description, 65535, true) {
		handler.writeTransportError(w, context.requestID, badRequest("invalid_request", "Version creation request is invalid."))
		return
	}
	if err := validateIfMatch(request, context.route.documentID, *body.BaseRevision); err != nil {
		handler.writeTransportError(w, context.requestID, err)
		return
	}
	result, err := handler.service.CreateVersion(request.Context(), context.actor, context.route.documentID, builderapp.CreateVersionRequest{Label: body.Label, Description: body.Description, BaseRevision: *body.BaseRevision})
	if err != nil {
		handler.writeApplicationError(w, context.requestID, err)
		return
	}
	if !validStoredVersion(result, context.route.documentID, "") {
		handler.writeApplicationError(w, context.requestID, errors.New("invalid created builder version response"))
		return
	}
	handler.writeSuccessJSON(w, context.requestID, http.StatusCreated, storedVersionDTO(result), "")
}

func (handler *Handler) listVersions(w http.ResponseWriter, request *http.Request, context requestContext) {
	page, err := parsePage(request.URL.Query())
	if err != nil {
		handler.writeTransportError(w, context.requestID, err)
		return
	}
	result, appErr := handler.service.ListVersions(request.Context(), context.actor, context.route.documentID, page)
	if appErr != nil {
		handler.writeApplicationError(w, context.requestID, appErr)
		return
	}
	if len(result.Versions) > page.Limit {
		handler.writeApplicationError(w, context.requestID, errors.New("builder version list exceeds requested limit"))
		return
	}
	versions := make([]versionSummaryResponse, len(result.Versions))
	seenVersions := make(map[string]bool, len(result.Versions))
	for index, version := range result.Versions {
		if !validVersionSummary(version, context.route.documentID, "") || seenVersions[version.ID] {
			handler.writeApplicationError(w, context.requestID, errors.New("invalid builder version list response"))
			return
		}
		seenVersions[version.ID] = true
		versions[index] = versionSummaryDTO(version)
	}
	if !validCursor(result.NextCursor) {
		handler.writeApplicationError(w, context.requestID, errors.New("invalid builder version cursor response"))
		return
	}
	handler.writeSuccessJSON(w, context.requestID, http.StatusOK, versionPageResponse{Versions: versions, NextCursor: result.NextCursor}, "")
}

func (handler *Handler) getVersion(w http.ResponseWriter, request *http.Request, context requestContext) {
	if err := rejectQuery(request.URL.Query(), nil); err != nil {
		handler.writeTransportError(w, context.requestID, err)
		return
	}
	result, err := handler.service.GetVersion(request.Context(), context.actor, context.route.documentID, context.route.versionID)
	if err != nil {
		handler.writeApplicationError(w, context.requestID, err)
		return
	}
	if !validStoredVersion(result, context.route.documentID, context.route.versionID) {
		handler.writeApplicationError(w, context.requestID, errors.New("invalid builder version response"))
		return
	}
	handler.writeSuccessJSON(w, context.requestID, http.StatusOK, storedVersionDTO(result), "")
}

func (handler *Handler) restoreVersion(w http.ResponseWriter, request *http.Request, context requestContext) {
	var body RestoreVersionRequest
	if err := decodeStrictJSON(w, request, handler.maxBodyBytes, &body); err != nil {
		handler.writeTransportError(w, context.requestID, err)
		return
	}
	if body.BaseRevision == nil || *body.BaseRevision > builderapp.MaxJavaScriptSafeInteger {
		handler.writeTransportError(w, context.requestID, badRequest("invalid_request", "Version restore request is invalid."))
		return
	}
	if err := validateIfMatch(request, context.route.documentID, *body.BaseRevision); err != nil {
		handler.writeTransportError(w, context.requestID, err)
		return
	}
	result, err := handler.service.RestoreVersion(request.Context(), context.actor, context.route.documentID, context.route.versionID, builderapp.RestoreVersionRequest{BaseRevision: *body.BaseRevision})
	if err != nil {
		handler.writeApplicationError(w, context.requestID, err)
		return
	}
	handler.writeDocument(w, http.StatusOK, context.requestID, context.route.documentID, "", "", result)
}

func (handler *Handler) saveTemplate(w http.ResponseWriter, request *http.Request, context requestContext) {
	var body SaveTemplateRequest
	if err := decodeStrictJSON(w, request, handler.maxBodyBytes, &body); err != nil {
		handler.writeTransportError(w, context.requestID, err)
		return
	}
	if body.BaseRevision == nil || *body.BaseRevision > builderapp.MaxJavaScriptSafeInteger || !validRuneText(body.Name, 190, false) || !validSlug(body.Slug) || !validByteText(body.Description, 65535, true) {
		handler.writeTransportError(w, context.requestID, badRequest("invalid_request", "Personal template request is invalid."))
		return
	}
	if err := validateIfMatch(request, context.route.documentID, *body.BaseRevision); err != nil {
		handler.writeTransportError(w, context.requestID, err)
		return
	}
	result, err := handler.service.SavePersonalTemplate(request.Context(), context.actor, builderapp.SavePersonalTemplateRequest{DocumentID: context.route.documentID, BaseRevision: *body.BaseRevision, Name: body.Name, Slug: body.Slug, Description: body.Description})
	if err != nil {
		handler.writeApplicationError(w, context.requestID, err)
		return
	}
	if !validStoredTemplateVersion(result, context.actor, context.route.documentID, *body.BaseRevision) {
		handler.writeApplicationError(w, context.requestID, errors.New("invalid saved template response"))
		return
	}
	handler.writeSuccessJSON(w, context.requestID, http.StatusCreated, storedTemplateVersionDTO(result), "")
}

func (handler *Handler) listSiteProjects(w http.ResponseWriter, r *http.Request, ctx requestContext) {
	page, err := parsePage(r.URL.Query())
	if err != nil {
		handler.writeTransportError(w, ctx.requestID, err)
		return
	}
	result, listErr := handler.service.ListSiteProjects(r.Context(), ctx.actor, page)
	if listErr != nil {
		handler.writeApplicationError(w, ctx.requestID, listErr)
		return
	}
	handler.writeSuccessJSON(w, ctx.requestID, http.StatusOK, result, "")
}

func (handler *Handler) listTemplates(w http.ResponseWriter, request *http.Request, context requestContext) {
	filter, err := parseTemplateFilter(request.URL.Query())
	if err != nil {
		handler.writeTransportError(w, context.requestID, err)
		return
	}
	result, appErr := handler.service.ListTemplates(request.Context(), context.actor, filter)
	if appErr != nil {
		handler.writeApplicationError(w, context.requestID, appErr)
		return
	}
	if len(result.Templates) > filter.Page.Limit {
		handler.writeApplicationError(w, context.requestID, errors.New("template list exceeds requested limit"))
		return
	}
	templates := make([]templateSummaryResponse, len(result.Templates))
	seenTemplates := make(map[string]bool, len(result.Templates))
	for index, template := range result.Templates {
		filterMatches := (filter.Kind == "" || template.Kind == filter.Kind) && (filter.Status == "" || template.Status == filter.Status) && (filter.TemplatePackageID == "" || template.TemplatePackageID == filter.TemplatePackageID)
		if !validTemplateSummary(template) || !templateVisibleToActor(template, context.actor) || !filterMatches || seenTemplates[template.ID] {
			handler.writeApplicationError(w, context.requestID, errors.New("invalid template list response"))
			return
		}
		seenTemplates[template.ID] = true
		templates[index] = templateSummaryDTO(template)
	}
	if !validCursor(result.NextCursor) {
		handler.writeApplicationError(w, context.requestID, errors.New("invalid template cursor response"))
		return
	}
	handler.writeSuccessJSON(w, context.requestID, http.StatusOK, templatePageResponse{Templates: templates, NextCursor: result.NextCursor}, "")
}

func (handler *Handler) cloneTemplate(w http.ResponseWriter, request *http.Request, context requestContext) {
	keys := request.Header.Values("Idempotency-Key")
	if len(keys) == 0 || keys[0] == "" {
		handler.writeTransportError(w, context.requestID, badRequest("idempotency_key_required", "Idempotency-Key is required."))
		return
	}
	if len(keys) != 1 || !validIdempotencyKey(keys[0]) {
		handler.writeTransportError(w, context.requestID, badRequest("invalid_idempotency_key", "Idempotency-Key must contain exactly one valid value."))
		return
	}
	var body CloneTemplateRequest
	if err := decodeStrictJSON(w, request, handler.maxBodyBytes, &body); err != nil {
		handler.writeTransportError(w, context.requestID, err)
		return
	}
	if body.VersionNumber == nil || *body.VersionNumber == 0 || *body.VersionNumber > builderapp.MaxJavaScriptSafeInteger || !validRuneText(body.ProjectName, 190, false) || !validByteText(body.ProjectDescription, 65535, true) {
		handler.writeTransportError(w, context.requestID, badRequest("invalid_request", "Template clone request is invalid."))
		return
	}
	applicationRequest := builderapp.CloneTemplateRequest{TemplateID: context.route.templateID, TemplateVersion: body.VersionNumber, PresetID: body.PresetID, ThemeID: body.ThemeID, ProjectName: body.ProjectName, ProjectDescription: body.ProjectDescription, StackJSON: json.RawMessage(`{"frontend":"vue","language":"typescript"}`), FeaturesJSON: json.RawMessage(`{}`), VariablesJSON: json.RawMessage(`{}`), ProjectStatus: "draft", IdempotencyKey: keys[0], RequestID: context.requestID}
	fingerprint, fingerprintErr := builderapp.CloneTemplateRequestFingerprint(applicationRequest)
	if fingerprintErr != nil {
		handler.writeApplicationError(w, context.requestID, fingerprintErr)
		return
	}
	applicationRequest.RequestFingerprint = fingerprint
	result, err := handler.service.CloneTemplate(request.Context(), context.actor, applicationRequest)
	if err != nil {
		if len(result.Response.JSON) != 0 {
			handler.writeCloneFailureResponse(w, context.requestID, err, result.Response)
			return
		}
		handler.writeApplicationError(w, context.requestID, err)
		return
	}
	if !validCloneResult(result, context.actor) {
		handler.writeApplicationError(w, context.requestID, errors.New("invalid cloned builder document response"))
		return
	}
	payload := cloneResponse{Project: projectDTO(result.Project), Document: documentDTO(result.Document)}
	if len(result.Response.JSON) != 0 {
		expected, marshalErr := json.Marshal(payload)
		if marshalErr != nil || result.Response.Outcome != builderapp.ResponseSucceeded || result.Response.ErrorCode != "" || result.Response.ETag != result.Document.ETag || !bytes.Equal(expected, result.Response.JSON) {
			handler.writeApplicationError(w, context.requestID, errors.New("invalid cloned builder replay response"))
			return
		}
		w.Header().Set("ETag", strconv.Quote(result.Document.ETag))
		_ = writeRawJSON(w, http.StatusCreated, result.Response.JSON)
		return
	}
	handler.writeSuccessJSON(w, context.requestID, http.StatusCreated, payload, result.Document.ETag)
}

func (handler *Handler) writeCloneFailureResponse(w http.ResponseWriter, requestID string, cloneErr error, response builderapp.ResponseRecord) {
	if response.Outcome != builderapp.ResponseRejected || response.ErrorCode == "" || builderapp.Code(cloneErr) != response.ErrorCode || response.ETag != "" || !json.Valid(response.JSON) {
		handler.writeApplicationError(w, requestID, errors.New("invalid template clone failure response"))
		return
	}
	status, allowed := replayStatus(response)
	message, messageOK := canonicalReplayMessage(response.ErrorCode)
	var envelope struct {
		Error struct {
			Code      string `json:"code"`
			Message   string `json:"message"`
			RequestID string `json:"requestId"`
		} `json:"error"`
	}
	if !allowed || !messageOK || decodeCanonicalJSON(response.JSON, &envelope) != nil || envelope.Error.Code != response.ErrorCode || envelope.Error.Message != message || !validRequestID(envelope.Error.RequestID) {
		handler.writeApplicationError(w, requestID, errors.New("invalid canonical template clone failure response"))
		return
	}
	w.Header().Del("ETag")
	_ = writeRawJSON(w, status, response.JSON)
}

func (handler *Handler) writeDocument(w http.ResponseWriter, status int, requestID, expectedDocumentID, expectedProjectID, expectedTemplatePackageID string, result builderapp.DocumentResult) {
	if !validDocumentResult(expectedDocumentID, expectedProjectID, expectedTemplatePackageID, result) {
		handler.writeApplicationError(w, requestID, errors.New("invalid builder document response"))
		return
	}
	handler.writeSuccessJSON(w, requestID, status, documentDTO(result), result.ETag)
}

func validDocumentResult(expectedDocumentID, expectedProjectID, expectedTemplatePackageID string, result builderapp.DocumentResult) bool {
	revision, revisionErr := builderapp.BuilderRevision(result.Revision)
	if revisionErr != nil || !validID(result.Document.ID) || !validID(result.Document.ProjectID) || !validRuneText(result.Document.TemplatePackageID, 190, false) || !validRuneText(result.Document.TemplatePackageVersion, 64, false) || result.Document.SchemaVersion != builder.CurrentSchemaVersion || expectedDocumentID != "" && result.Document.ID != expectedDocumentID || expectedProjectID != "" && result.Document.ProjectID != expectedProjectID || expectedTemplatePackageID != "" && result.Document.TemplatePackageID != expectedTemplatePackageID || result.Document.Revision != revision || result.ETag != fmt.Sprintf("builder-%s-r%d", result.Document.ID, result.Revision) || !validApplicationETag(result.ETag) || len(result.PageRevisions) != len(result.Document.Pages) {
		return false
	}
	seen := make(map[string]bool, len(result.Document.Pages))
	for _, page := range result.Document.Pages {
		revision, ok := result.PageRevisions[page.ID]
		if !validID(page.ID) || seen[page.ID] || !ok || revision > builderapp.MaxJavaScriptSafeInteger {
			return false
		}
		seen[page.ID] = true
	}
	return true
}

func validVersionSummary(version builderapp.VersionSummary, documentID, versionID string) bool {
	return validID(version.ID) && (versionID == "" || version.ID == versionID) && version.DocumentID == documentID && version.VersionNumber > 0 && version.VersionNumber <= builderapp.MaxJavaScriptSafeInteger && version.SourceRevision <= builderapp.MaxJavaScriptSafeInteger && version.SchemaVersion > 0 && validChecksum(version.ContentSHA256) && validRuneText(version.Label, 190, true) && validByteText(version.Description, 65535, true) && validRuneText(version.CreatedBy, 64, true) && validTimestamp(version.CreatedAt)
}

func validStoredVersion(version builderapp.StoredVersion, documentID, versionID string) bool {
	if !validVersionSummary(version.VersionSummary, documentID, versionID) || len(version.DocumentJSON) == 0 {
		return false
	}
	metadata, canonical, err := builder.InspectRawDocumentJSON(version.DocumentJSON)
	if err != nil || !reflect.DeepEqual([]byte(canonical), []byte(version.DocumentJSON)) || metadata.ID != documentID || metadata.SchemaVersion != version.SchemaVersion {
		return false
	}
	revision, revisionErr := builderapp.StorageRevision(metadata.Revision)
	return revisionErr == nil && revision == version.SourceRevision && checksum(version.DocumentJSON) == version.ContentSHA256
}

func validTemplateSummary(template builderapp.TemplateSummary) bool {
	ownerValid := template.Kind == builderapp.TemplateOfficial && template.OwnerID == "" || template.Kind == builderapp.TemplatePersonal && validID(template.OwnerID)
	currentValid := template.CurrentVersionNumber == nil || *template.CurrentVersionNumber > 0 && *template.CurrentVersionNumber <= builderapp.MaxJavaScriptSafeInteger
	return validID(template.ID) && validID(template.TemplatePackageID) && validRuneText(template.TemplatePackageVersion, 64, false) && template.Kind.Valid() && template.Status.Valid() && ownerValid && validRuneText(template.Name, 190, false) && validTemplateSlug(template.Slug) && validByteText(template.Description, 65535, true) && currentValid && validTimestamp(template.CreatedAt) && validTimestamp(template.UpdatedAt) && !template.UpdatedAt.Before(template.CreatedAt)
}

func validStoredTemplateVersion(version builderapp.StoredTemplateVersion, actor builderapp.Actor, documentID string, baseRevision uint64) bool {
	if !validTemplateSummary(version.Template) || version.Template.Kind != builderapp.TemplatePersonal || version.Template.OwnerID != actor.ID || version.TemplateID != version.Template.ID || !validID(version.ID) || version.VersionNumber == 0 || version.VersionNumber > builderapp.MaxJavaScriptSafeInteger || version.SchemaVersion != builder.CurrentSchemaVersion || !validChecksum(version.ContentSHA256) || !validByteText(version.ReleaseNotes, 65535, true) || version.CreatedBy != actor.ID || !validTimestamp(version.CreatedAt) || len(version.DocumentJSON) == 0 {
		return false
	}
	metadata, canonical, err := builder.InspectRawDocumentJSON(version.DocumentJSON)
	revision, revisionErr := builderapp.StorageRevision(metadata.Revision)
	return err == nil && revisionErr == nil && reflect.DeepEqual([]byte(canonical), []byte(version.DocumentJSON)) && metadata.ID == documentID && revision == baseRevision && metadata.SchemaVersion == version.SchemaVersion && metadata.TemplatePackageID == version.Template.TemplatePackageID && metadata.TemplatePackageVersion == version.TemplatePackageVersion && version.TemplatePackageVersion == version.Template.TemplatePackageVersion && checksum(version.DocumentJSON) == version.ContentSHA256
}

func templateVisibleToActor(template builderapp.TemplateSummary, actor builderapp.Actor) bool {
	if actor.HasPermission("settings.manage") {
		return true
	}
	if template.Kind == builderapp.TemplateOfficial {
		return template.Status == builderapp.TemplatePublished
	}
	return template.OwnerID == actor.ID
}

func validCloneResult(result builderapp.CloneTemplateResult, actor builderapp.Actor) bool {
	project := result.Project
	if !validID(project.ID) || !validRuneText(project.Name, 190, false) || !validByteText(project.Description, 65535, true) || project.Status != "draft" || project.CreatedBy != actor.ID || !validTimestamp(project.CreatedAt) || !validTimestamp(project.UpdatedAt) || project.UpdatedAt.Before(project.CreatedAt) || !json.Valid(project.StackJSON) || !json.Valid(project.FeaturesJSON) || !json.Valid(project.VariablesJSON) || !validDocumentResult("", project.ID, "", result.Document) || result.Document.Revision != 0 {
		return false
	}
	for _, revision := range result.Document.PageRevisions {
		if revision != 0 {
			return false
		}
	}
	return true
}

func validTimestamp(value time.Time) bool {
	return !value.IsZero() && value.Location() == time.UTC && value.Year() >= 1000 && value.Year() <= 9999 && value.Nanosecond()%1000 == 0
}

func validChecksum(value string) bool {
	if len(value) != sha256.Size*2 {
		return false
	}
	for _, character := range []byte(value) {
		if !(character >= '0' && character <= '9') && !(character >= 'a' && character <= 'f') {
			return false
		}
	}
	return true
}

func checksum(value []byte) string {
	digest := sha256.Sum256(value)
	return fmt.Sprintf("%x", digest[:])
}

func validCursor(cursor string) bool {
	if len(cursor) > 4096 || !utf8.ValidString(cursor) {
		return false
	}
	for _, character := range []byte(cursor) {
		if !lowerAlphaNumeric(character) && !(character >= 'A' && character <= 'Z') && character != '_' && character != '-' {
			return false
		}
	}
	return true
}

func validTemplateSlug(value string) bool {
	if len(value) == 0 || len(value) > 190 || value[0] == '-' || value[len(value)-1] == '-' {
		return false
	}
	previousHyphen := false
	for _, character := range []byte(value) {
		if character == '-' {
			if previousHyphen {
				return false
			}
			previousHyphen = true
			continue
		}
		previousHyphen = false
		if !lowerAlphaNumeric(character) {
			return false
		}
	}
	return true
}

func (handler *Handler) writeCommandResponse(w http.ResponseWriter, requestID, documentID string, response builderapp.ResponseRecord) {
	if !response.Outcome.Valid() || len(response.JSON) == 0 || !json.Valid(response.JSON) || response.Outcome == builderapp.ResponseSucceeded && response.ErrorCode != "" || response.Outcome != builderapp.ResponseSucceeded && response.ErrorCode == "" {
		handler.writeApplicationError(w, requestID, errors.New("invalid canonical command response"))
		return
	}
	status, codeAllowed := replayStatus(response)
	if !codeAllowed {
		handler.writeApplicationError(w, requestID, errors.New("canonical command response code is invalid"))
		return
	}
	if response.Outcome == builderapp.ResponseSucceeded {
		var envelope documentResponse
		if err := decodeCanonicalJSON(response.JSON, &envelope); err != nil || !validDocumentResult(documentID, "", "", builderapp.DocumentResult{Document: envelope.Document, Revision: envelope.Revision, PageRevisions: envelope.PageRevisions, ETag: response.ETag}) {
			handler.writeApplicationError(w, requestID, errors.New("canonical command success response is invalid"))
			return
		}
	} else {
		var envelope struct {
			Error struct {
				Code    string `json:"code"`
				Message string `json:"message"`
			} `json:"error"`
		}
		message, messageOK := canonicalReplayMessage(response.ErrorCode)
		if err := decodeCanonicalJSON(response.JSON, &envelope); err != nil || !messageOK || envelope.Error.Code != response.ErrorCode || envelope.Error.Message != message {
			handler.writeApplicationError(w, requestID, errors.New("canonical command error response is invalid"))
			return
		}
	}
	if response.Outcome == builderapp.ResponseSucceeded {
		status = http.StatusOK
	}
	if response.ETag != "" {
		etagDocumentID, _, etagOK := parseIfMatch(strconv.Quote(response.ETag))
		if !etagOK || etagDocumentID != documentID || response.Outcome != builderapp.ResponseSucceeded {
			handler.writeApplicationError(w, requestID, errors.New("invalid replay ETag"))
			return
		}
		w.Header().Set("ETag", strconv.Quote(response.ETag))
	} else if response.Outcome == builderapp.ResponseSucceeded {
		handler.writeApplicationError(w, requestID, errors.New("successful replay ETag is missing"))
		return
	}
	if err := writeRawJSON(w, status, response.JSON); err != nil {
		// Headers may already be committed only if the write itself failed. The
		// application response is validated before this boundary in normal use.
		return
	}
}

func canonicalReplayMessage(code string) (string, bool) {
	switch code {
	case "invalid_argument":
		return builderapp.ErrInvalidArgument.Error(), true
	case "not_found":
		return builderapp.ErrNotFound.Error(), true
	case "validation_failed":
		return builderapp.ErrValidation.Error(), true
	case "document_revision_conflict":
		return builderapp.ErrDocumentConflict.Error(), true
	case "page_revision_conflict":
		return builderapp.ErrPageConflict.Error(), true
	case "command_scope_invalid":
		return builderapp.ErrCommandScope.Error(), true
	case "revision_out_of_range":
		return builderapp.ErrRevisionOutOfRange.Error(), true
	case "limit_exceeded":
		return builderapp.ErrLimitExceeded.Error(), true
	case "template_package_unsupported":
		return builderapp.ErrTemplatePackageUnsupported.Error(), true
	case "persistence_unavailable":
		return builderapp.ErrPersistenceUnavailable.Error(), true
	default:
		return "", false
	}
}

func replayStatus(response builderapp.ResponseRecord) (int, bool) {
	if response.Outcome == builderapp.ResponseSucceeded {
		return http.StatusOK, response.ErrorCode == ""
	}
	if response.Outcome == builderapp.ResponseFailed {
		return http.StatusServiceUnavailable, response.ErrorCode == "persistence_unavailable"
	}
	switch response.ErrorCode {
	case "invalid_argument", "not_found", "validation_failed", "document_revision_conflict", "page_revision_conflict", "command_scope_invalid", "revision_out_of_range", "limit_exceeded", "template_package_unsupported":
		return statusForCode(response.ErrorCode), true
	default:
		return http.StatusServiceUnavailable, false
	}
}

func (handler *Handler) writeSuccessJSON(w http.ResponseWriter, requestID string, status int, payload any, etag string) {
	body, err := json.Marshal(payload)
	if err != nil {
		w.Header().Del("ETag")
		handler.writeApplicationError(w, requestID, errors.New("marshal Builder API response"))
		return
	}
	if etag != "" {
		if !validApplicationETag(etag) {
			handler.writeApplicationError(w, requestID, errors.New("invalid Builder API response ETag"))
			return
		}
		w.Header().Set("ETag", strconv.Quote(etag))
	}
	_ = writeRawJSON(w, status, body)
}

func (handler *Handler) writeApplicationError(w http.ResponseWriter, requestID string, err error) {
	code := builderapp.Code(err)
	status := statusForCode(code)
	message := publicMessage(code)
	handler.writeTransportError(w, requestID, &transportError{status: status, code: code, message: message})
}

func (handler *Handler) writeTransportError(w http.ResponseWriter, requestID string, err *transportError) {
	_ = writeJSON(w, err.status, ErrorEnvelope{Error: ErrorBody{Code: err.code, Message: err.message, RequestID: requestID}})
}

func (handler *Handler) requestID(request *http.Request) (string, bool) {
	if inbound := request.Header.Get("X-Request-ID"); validRequestID(inbound) {
		return inbound, true
	}
	generated, err := handler.newRequestID()
	if err == nil && validRequestID(generated) {
		return generated, true
	}
	return "request-id-unavailable", false
}

func validateIfMatch(request *http.Request, documentID string, bodyRevision uint64) *transportError {
	values := request.Header.Values("If-Match")
	if len(values) == 0 || values[0] == "" {
		return badRequest("precondition_required", "If-Match is required for this Builder write.")
	}
	if len(values) != 1 {
		return badRequest("invalid_precondition", "If-Match must contain one exact Builder ETag.")
	}
	id, revision, ok := parseIfMatch(values[0])
	if !ok {
		return badRequest("invalid_precondition", "If-Match must be an exact quoted Builder ETag.")
	}
	if id != documentID {
		return &transportError{status: http.StatusPreconditionFailed, code: "precondition_failed", message: "If-Match does not identify the requested Builder document."}
	}
	if revision != bodyRevision {
		return badRequest("precondition_mismatch", "If-Match revision and body baseRevision must agree.")
	}
	return nil
}

func parseIfMatch(value string) (string, uint64, bool) {
	if len(value) < len(`"builder--r0"`) || value[0] != '"' || value[len(value)-1] != '"' {
		return "", 0, false
	}
	unquoted := value[1 : len(value)-1]
	if !strings.HasPrefix(unquoted, "builder-") {
		return "", 0, false
	}
	separator := strings.LastIndex(unquoted, "-r")
	if separator <= len("builder-") {
		return "", 0, false
	}
	id := unquoted[len("builder-"):separator]
	revisionText := unquoted[separator+2:]
	if !validPathID(id) || revisionText == "" || len(revisionText) > 1 && revisionText[0] == '0' {
		return "", 0, false
	}
	revision, err := strconv.ParseUint(revisionText, 10, 64)
	if err != nil || revision > builderapp.MaxJavaScriptSafeInteger {
		return "", 0, false
	}
	return id, revision, true
}

func validApplicationETag(value string) bool {
	if strings.ContainsAny(value, "\r\n\"") {
		return false
	}
	_, _, ok := parseIfMatch(strconv.Quote(value))
	return ok
}

func parsePage(query url.Values) (builderapp.PageRequest, *transportError) {
	if err := rejectQuery(query, map[string]bool{"limit": true, "cursor": true}); err != nil {
		return builderapp.PageRequest{}, err
	}
	limit := 20
	if raw := query.Get("limit"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 1 || parsed > 100 {
			return builderapp.PageRequest{}, badRequest("invalid_pagination", "limit must be between 1 and 100.")
		}
		limit = parsed
	}
	cursor := query.Get("cursor")
	if len(cursor) > 4096 || !utf8.ValidString(cursor) {
		return builderapp.PageRequest{}, badRequest("invalid_pagination", "cursor is invalid.")
	}
	return builderapp.PageRequest{Limit: limit, Cursor: cursor}, nil
}

func parseTemplateFilter(query url.Values) (builderapp.TemplateFilter, *transportError) {
	if err := rejectQuery(query, map[string]bool{"kind": true, "status": true, "templatePackageId": true, "limit": true, "cursor": true}); err != nil {
		return builderapp.TemplateFilter{}, &transportError{status: err.status, code: "invalid_filter", message: "Template filter is invalid."}
	}
	pageQuery := url.Values{}
	for _, key := range []string{"limit", "cursor"} {
		if values, ok := query[key]; ok {
			pageQuery[key] = append([]string(nil), values...)
		}
	}
	page, pageErr := parsePage(pageQuery)
	if pageErr != nil {
		return builderapp.TemplateFilter{}, pageErr
	}
	filter := builderapp.TemplateFilter{TemplatePackageID: query.Get("templatePackageId"), Page: page}
	if filter.TemplatePackageID != "" && !validID(filter.TemplatePackageID) {
		return builderapp.TemplateFilter{}, badRequest("invalid_filter", "Template package filter is invalid.")
	}
	switch query.Get("kind") {
	case "":
	case string(builderapp.TemplateOfficial):
		filter.Kind = builderapp.TemplateOfficial
	case string(builderapp.TemplatePersonal):
		filter.Kind = builderapp.TemplatePersonal
	default:
		return builderapp.TemplateFilter{}, badRequest("invalid_filter", "Template kind filter is invalid.")
	}
	switch query.Get("status") {
	case "":
	case string(builderapp.TemplateDraft):
		filter.Status = builderapp.TemplateDraft
	case string(builderapp.TemplatePublished):
		filter.Status = builderapp.TemplatePublished
	case string(builderapp.TemplateArchived):
		filter.Status = builderapp.TemplateArchived
	default:
		return builderapp.TemplateFilter{}, badRequest("invalid_filter", "Template status filter is invalid.")
	}
	return filter, nil
}

func rejectQuery(query url.Values, allowed map[string]bool) *transportError {
	for key, values := range query {
		if !allowed[key] || len(values) != 1 {
			return badRequest("invalid_filter", "Query contains an unsupported or repeated parameter.")
		}
	}
	return nil
}

func validIdempotencyKey(key string) bool {
	if len(key) == 0 || len(key) > 190 || !lowerAlphaNumeric(key[0]) {
		return false
	}
	for index := 1; index < len(key); index++ {
		character := key[index]
		if !lowerAlphaNumeric(character) && character != '.' && character != '_' && character != ':' && character != '-' {
			return false
		}
	}
	return true
}

func lowerAlphaNumeric(character byte) bool {
	return character >= 'a' && character <= 'z' || character >= '0' && character <= '9'
}

func validRequestID(value string) bool {
	return builderapp.ValidCloneRequestID(value)
}

func validID(value string) bool { return builderapp.ValidRepositoryID(value) }

func validByteText(value string, max int, empty bool) bool {
	return utf8.ValidString(value) && len(value) <= max && (empty || strings.TrimSpace(value) != "")
}

func validRuneText(value string, max int, empty bool) bool {
	return utf8.ValidString(value) && utf8.RuneCountInString(value) <= max && (empty || strings.TrimSpace(value) != "")
}

func validSlug(value string) bool {
	if len(value) == 0 || len(value) > 80 || value[0] == '-' || value[len(value)-1] == '-' {
		return false
	}
	previousHyphen := false
	for index := range []byte(value) {
		character := value[index]
		if character == '-' {
			if previousHyphen {
				return false
			}
			previousHyphen = true
			continue
		}
		previousHyphen = false
		if !lowerAlphaNumeric(character) {
			return false
		}
	}
	return true
}

func statusForCode(code string) int {
	switch code {
	case "":
		return http.StatusOK
	case "invalid_argument":
		return http.StatusBadRequest
	case "unauthorized":
		return http.StatusUnauthorized
	case "forbidden":
		return http.StatusForbidden
	case "not_found":
		return http.StatusNotFound
	case "publication_conflict", "document_revision_conflict", "page_revision_conflict", "request_in_progress", "project_builder_exists", "repository_conflict", "template_immutable":
		return http.StatusConflict
	case "management_action_unavailable", "business_query_unavailable", "validation_failed", "command_scope_invalid", "idempotency_key_reused", "template_package_unsupported", "revision_out_of_range", "limit_exceeded":
		return http.StatusUnprocessableEntity
	default:
		return http.StatusServiceUnavailable
	}
}

func publicMessage(code string) string {
	switch code {
	case "invalid_argument":
		return "Request parameters are invalid."
	case "unauthorized":
		return "A valid authenticated session is required."
	case "forbidden":
		return "The authenticated session cannot access this Builder resource."
	case "not_found":
		return "Builder resource was not found."
	case "management_action_unavailable":
		return "请在商品管理页放置表格或编辑表单，并将管理组件绑定到同一已启用的项目操作。"
	case "business_query_unavailable":
		return "请检查查询的访客权限、启用状态和绑定列。"
	case "publication_conflict":
		return "线上版本已更新，请刷新后重试。"
	case "document_revision_conflict":
		return "Builder document revision has changed."
	case "page_revision_conflict":
		return "Builder page revision has changed."
	case "request_in_progress":
		return "An identical Builder request is still processing."
	case "project_builder_exists":
		return "The project already has a Builder document."
	case "repository_conflict":
		return "Builder data changed concurrently."
	case "template_immutable":
		return "The requested template version is immutable."
	case "validation_failed":
		return "Builder document validation failed."
	case "command_scope_invalid":
		return "Builder command scope is invalid."
	case "idempotency_key_reused":
		return "Idempotency-Key was reused for a different request."
	case "template_package_unsupported":
		return "Builder template package is unsupported."
	case "revision_out_of_range":
		return "Builder revision exceeds the supported range."
	case "limit_exceeded":
		return "Builder request exceeds a supported limit."
	default:
		return "Builder persistence is temporarily unavailable."
	}
}

func documentDTO(result builderapp.DocumentResult) documentResponse {
	return documentResponse{ProjectName: result.ProjectName, Document: result.Document, Revision: result.Revision, PageRevisions: result.PageRevisions}
}

func versionSummaryDTO(version builderapp.VersionSummary) versionSummaryResponse {
	return versionSummaryResponse{ID: version.ID, DocumentID: version.DocumentID, VersionNumber: version.VersionNumber, SourceRevision: version.SourceRevision, SchemaVersion: version.SchemaVersion, Label: version.Label, Description: version.Description, ContentSHA256: version.ContentSHA256, CreatedBy: version.CreatedBy, CreatedAt: version.CreatedAt}
}

func storedVersionDTO(version builderapp.StoredVersion) storedVersionResponse {
	return storedVersionResponse{versionSummaryResponse: versionSummaryDTO(version.VersionSummary), Document: version.DocumentJSON}
}

func templateSummaryDTO(template builderapp.TemplateSummary) templateSummaryResponse {
	return templateSummaryResponse{ID: template.ID, TemplatePackageID: template.TemplatePackageID, TemplatePackageVersion: template.TemplatePackageVersion, OwnerID: template.OwnerID, Kind: template.Kind, Name: template.Name, Slug: template.Slug, Description: template.Description, Status: template.Status, CurrentVersionNumber: template.CurrentVersionNumber, CreatedAt: template.CreatedAt, UpdatedAt: template.UpdatedAt}
}

func storedTemplateVersionDTO(version builderapp.StoredTemplateVersion) storedTemplateVersionResponse {
	return storedTemplateVersionResponse{Template: templateSummaryDTO(version.Template), ID: version.ID, TemplateID: version.TemplateID, TemplatePackageVersion: version.TemplatePackageVersion, VersionNumber: version.VersionNumber, SchemaVersion: version.SchemaVersion, Document: version.DocumentJSON, ContentSHA256: version.ContentSHA256, ReleaseNotes: version.ReleaseNotes, CreatedBy: version.CreatedBy, CreatedAt: version.CreatedAt}
}

func projectDTO(project builderapp.StoredProject) projectResponse {
	return projectResponse{ID: project.ID, Name: project.Name, Description: project.Description, Status: project.Status, CreatedBy: project.CreatedBy, CreatedAt: project.CreatedAt, UpdatedAt: project.UpdatedAt}
}

var _ Service = (*builderapp.Service)(nil)
