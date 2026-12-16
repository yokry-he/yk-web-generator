package builderapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"yk-web-generator/backend/internal/authn"
	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapp"
)

const testApplicationActorMarker = "X-Test-Application-Actor-Context"

const testTemplatePackageVersion = "1.0.0"

type fakeService struct {
	publication      *builderapp.Publication
	publicationInput []string
	calls            []string
	errByCall        map[string]error
	document         builderapp.DocumentResult
	command          builderapp.CommandBatchResult
	version          builderapp.StoredVersion
	versions         builderapp.VersionPage
	template         builderapp.StoredTemplateVersion
	templates        builderapp.TemplatePage
	clone            builderapp.CloneTemplateResult
	lastActor        builderapp.Actor
	lastCommand      builderapp.CommandBatch
	lastPage         builderapp.PageRequest
	lastFilter       builderapp.TemplateFilter
	lastCreate       builderapp.CreateDocumentRequest
	lastSave         builderapp.SavePersonalTemplateRequest
	lastClone        builderapp.CloneTemplateRequest
	lastVersionReq   builderapp.CreateVersionRequest
	lastRestore      builderapp.RestoreVersionRequest
}

func newFakeService() *fakeService {
	document := builder.FixtureDocument()
	document.ID, document.ProjectID, document.Revision = "bdoc_api", "project_api", 0
	documentJSON, _ := json.Marshal(document)
	now := time.Date(2026, 7, 15, 9, 0, 0, 0, time.UTC)
	current := uint64(1)
	result := builderapp.DocumentResult{Document: document, Revision: 0, PageRevisions: map[string]uint64{document.Pages[0].ID: 0}, ETag: "builder-bdoc_api-r0"}
	commandJSON, _ := json.Marshal(struct {
		Document      builder.Document  `json:"document"`
		Revision      uint64            `json:"revision"`
		PageRevisions map[string]uint64 `json:"pageRevisions"`
	}{Document: document, Revision: 0, PageRevisions: result.PageRevisions})
	version := builderapp.StoredVersion{VersionSummary: builderapp.VersionSummary{ID: "bver_api", DocumentID: document.ID, VersionNumber: 1, SourceRevision: 0, SchemaVersion: builder.BuilderSchemaVersion, ContentSHA256: checksum(documentJSON), CreatedBy: "actor_api", CreatedAt: now}, DocumentJSON: documentJSON}
	templateSummary := builderapp.TemplateSummary{ID: "btpl_api", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, Kind: builderapp.TemplateOfficial, Name: "API", Slug: "api", Status: builderapp.TemplatePublished, CurrentVersionNumber: &current, CreatedAt: now, UpdatedAt: now}
	savedSummary := templateSummary
	savedSummary.Kind, savedSummary.Status, savedSummary.OwnerID = builderapp.TemplatePersonal, builderapp.TemplateDraft, "actor_api"
	template := builderapp.StoredTemplateVersion{Template: savedSummary, ID: "btplv_api", TemplateID: savedSummary.ID, TemplatePackageVersion: testTemplatePackageVersion, VersionNumber: 1, SchemaVersion: builder.BuilderSchemaVersion, DocumentJSON: documentJSON, ContentSHA256: checksum(documentJSON), CreatedBy: "actor_api", CreatedAt: now}
	return &fakeService{errByCall: map[string]error{}, document: result, command: builderapp.CommandBatchResult{Document: document, Revision: 0, PageRevisions: result.PageRevisions, Response: builderapp.ResponseRecord{Outcome: builderapp.ResponseSucceeded, ETag: result.ETag, JSON: commandJSON}}, version: version, versions: builderapp.VersionPage{Versions: []builderapp.VersionSummary{version.VersionSummary}, NextCursor: "next"}, template: template, templates: builderapp.TemplatePage{Templates: []builderapp.TemplateSummary{templateSummary}, NextCursor: "templates-next"}, clone: builderapp.CloneTemplateResult{Project: builderapp.StoredProject{ID: "project_clone", Name: "Clone", StackJSON: json.RawMessage(`{"frontend":"vue","language":"typescript"}`), FeaturesJSON: json.RawMessage(`{}`), VariablesJSON: json.RawMessage(`{}`), Status: "draft", CreatedBy: "actor_api", CreatedAt: now, UpdatedAt: now}, Document: builderapp.DocumentResult{Document: cloneDocumentForProject(document, "project_clone"), Revision: 0, PageRevisions: result.PageRevisions, ETag: result.ETag}}}
}

func cloneDocumentForProject(document builder.Document, projectID string) builder.Document {
	document.ProjectID = projectID
	return document
}

func (service *fakeService) record(call string, actor builderapp.Actor) error {
	service.calls = append(service.calls, call)
	service.lastActor = actor
	return service.errByCall[call]
}

func (service *fakeService) CreateDocument(_ context.Context, actor builderapp.Actor, request builderapp.CreateDocumentRequest) (builderapp.DocumentResult, error) {
	service.lastCreate = request
	return service.document, service.record("createDocument", actor)
}
func (service *fakeService) GetDocument(_ context.Context, actor builderapp.Actor, _ string) (builderapp.DocumentResult, error) {
	return service.document, service.record("getDocument", actor)
}
func (service *fakeService) ApplyCommandBatch(_ context.Context, actor builderapp.Actor, request builderapp.CommandBatch) (builderapp.CommandBatchResult, error) {
	service.lastCommand = request
	return service.command, service.record("commands", actor)
}
func (service *fakeService) CreateVersion(_ context.Context, actor builderapp.Actor, _ string, request builderapp.CreateVersionRequest) (builderapp.StoredVersion, error) {
	service.lastVersionReq = request
	return service.version, service.record("createVersion", actor)
}
func (service *fakeService) ListVersions(_ context.Context, actor builderapp.Actor, _ string, page builderapp.PageRequest) (builderapp.VersionPage, error) {
	service.lastPage = page
	return service.versions, service.record("listVersions", actor)
}
func (service *fakeService) GetVersion(_ context.Context, actor builderapp.Actor, _, _ string) (builderapp.StoredVersion, error) {
	return service.version, service.record("getVersion", actor)
}
func (service *fakeService) GetPublication(_ context.Context, actor builderapp.Actor, documentID string) (*builderapp.Publication, error) {
	service.publicationInput = []string{documentID}
	return service.publication, service.record("getPublication", actor)
}
func (service *fakeService) PublishVersion(_ context.Context, actor builderapp.Actor, documentID, versionID, expectedVersionID string) (builderapp.Publication, error) {
	service.publicationInput = []string{documentID, versionID, expectedVersionID}
	return builderapp.Publication{VersionID: versionID, VersionNumber: 2}, service.record("publishVersion", actor)
}
func (service *fakeService) RestoreVersion(_ context.Context, actor builderapp.Actor, _, _ string, request builderapp.RestoreVersionRequest) (builderapp.DocumentResult, error) {
	service.lastRestore = request
	return service.document, service.record("restoreVersion", actor)
}
func (service *fakeService) SavePersonalTemplate(_ context.Context, actor builderapp.Actor, request builderapp.SavePersonalTemplateRequest) (builderapp.StoredTemplateVersion, error) {
	service.lastSave = request
	return service.template, service.record("saveTemplate", actor)
}
func (service *fakeService) ListTemplates(_ context.Context, actor builderapp.Actor, filter builderapp.TemplateFilter) (builderapp.TemplatePage, error) {
	service.lastFilter = filter
	return service.templates, service.record("listTemplates", actor)
}
func (service *fakeService) CloneTemplate(_ context.Context, actor builderapp.Actor, request builderapp.CloneTemplateRequest) (builderapp.CloneTemplateResult, error) {
	service.lastClone = request
	return service.clone, service.record("cloneTemplate", actor)
}

func newTestHandler(t *testing.T, service Service, permissions ...string) http.Handler {
	t.Helper()
	handler, err := NewHandler(Config{
		Service: service,
		Authenticate: func(request *http.Request) (builderapp.Actor, bool) {
			actor, ok := authn.ApplicationActorFromContext(request.Context())
			if !ok {
				return builderapp.Actor{}, false
			}
			return builderapp.NewActor(actor.UserID, permissions), true
		},
		Limits:       builderapp.DefaultLimits(),
		NewRequestID: func() (string, error) { return "req_generated", nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	return handler
}

func perform(handler http.Handler, method, path, body string, headers map[string]string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	for key, value := range headers {
		if key == testApplicationActorMarker {
			request = withTestApplicationActor(request)
			continue
		}
		request.Header.Set(key, value)
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response
}

func withTestApplicationActor(request *http.Request) *http.Request {
	actor := authn.NewApplicationActor("actor_api", "session_api", authn.RoleSnapshot{ID: "role_api", Name: "test"}, nil)
	return request.WithContext(authn.ContextWithApplicationActor(request.Context(), actor))
}

func authorizedHeaders() map[string]string {
	return map[string]string{testApplicationActorMarker: "actor_api"}
}

func TestCommandsRequireAuthorizationIdempotencyKeyIfMatchAndPermissions(t *testing.T) {
	body := `{"baseRevision":0,"commands":[{"type":"ApplyTheme","themeId":"theme-midnight"}]}`
	valid := map[string]string{testApplicationActorMarker: "actor_api", "Idempotency-Key": "request-1", "If-Match": `"builder-bdoc_api-r0"`}
	for _, test := range []struct {
		name        string
		permissions []string
		headers     map[string]string
		status      int
		code        string
	}{
		{name: "session", permissions: []string{"builder.edit"}, headers: map[string]string{"Idempotency-Key": "request-1", "If-Match": `"builder-bdoc_api-r0"`}, status: http.StatusUnauthorized, code: "unauthorized"},
		{name: "permission", permissions: []string{"builder.read"}, headers: valid, status: http.StatusForbidden, code: "forbidden"},
		{name: "idempotency", permissions: []string{"builder.edit"}, headers: map[string]string{testApplicationActorMarker: "actor_api", "If-Match": `"builder-bdoc_api-r0"`}, status: http.StatusBadRequest, code: "idempotency_key_required"},
		{name: "if match", permissions: []string{"builder.edit"}, headers: map[string]string{testApplicationActorMarker: "actor_api", "Idempotency-Key": "request-1"}, status: http.StatusBadRequest, code: "precondition_required"},
	} {
		t.Run(test.name, func(t *testing.T) {
			service := newFakeService()
			response := perform(newTestHandler(t, service, test.permissions...), http.MethodPost, "/api/builder/documents/bdoc_api/commands", body, test.headers)
			assertError(t, response, test.status, test.code)
			if len(service.calls) != 0 {
				t.Fatalf("service called: %v", service.calls)
			}
		})
	}
}

func TestStrictDecoderRejectsUnknownFieldsSecondJSONAndBodyOver2MiB(t *testing.T) {
	for _, test := range []struct {
		name string
		body string
		code string
	}{
		{name: "unknown", body: `{"projectId":"project_api","templatePackageId":"personal-site","templateId":"btpl_api","templateVersion":1,"actorId":"attacker"}`, code: "unknown_field"},
		{name: "second", body: `{"projectId":"project_api","templatePackageId":"personal-site","templateId":"btpl_api","templateVersion":1}{}`, code: "multiple_json_values"},
		{name: "too large", body: `{"projectId":"` + strings.Repeat("x", (2<<20)+1) + `"}`, code: "request_body_too_large"},
	} {
		t.Run(test.name, func(t *testing.T) {
			service := newFakeService()
			response := perform(newTestHandler(t, service, "builder.edit"), http.MethodPost, "/api/builder/documents", test.body, authorizedHeaders())
			assertError(t, response, http.StatusBadRequest, test.code)
			if len(service.calls) != 0 {
				t.Fatalf("service called: %v", service.calls)
			}
		})
	}
}

func TestGetDocumentReturnsETagPageRevisionsAndRequestID(t *testing.T) {
	service := newFakeService()
	headers := authorizedHeaders()
	headers["X-Request-ID"] = "req_existing"
	response := perform(newTestHandler(t, service, "builder.read"), http.MethodGet, "/api/builder/documents/bdoc_api", "", headers)
	if response.Code != http.StatusOK || response.Header().Get("ETag") != `"builder-bdoc_api-r0"` || response.Header().Get("X-Request-ID") != "req_existing" {
		t.Fatalf("status=%d headers=%v body=%s", response.Code, response.Header(), response.Body.String())
	}
	var body struct {
		Document      builder.Document  `json:"document"`
		Revision      *uint64           `json:"revision"`
		PageRevisions map[string]uint64 `json:"pageRevisions"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil || body.Revision == nil || *body.Revision != 0 || body.Document.ID != "bdoc_api" || body.PageRevisions["home"] != 0 {
		t.Fatalf("body=%#v err=%v raw=%s", body, err, response.Body.String())
	}
}

func TestGetDocumentRejectsMismatchedServiceIdentity(t *testing.T) {
	service := newFakeService()
	service.document.Document.ID = "bdoc_other"
	service.document.ETag = "builder-bdoc_other-r0"
	response := perform(newTestHandler(t, service, "builder.read"), http.MethodGet, "/api/builder/documents/bdoc_api", "", authorizedHeaders())
	assertError(t, response, http.StatusServiceUnavailable, "internal_error")
}

func TestConflictErrorsMapTo409AndPreconditionTo412(t *testing.T) {
	body := `{"baseRevision":0,"commands":[{"type":"ApplyTheme","themeId":"theme-midnight"}]}`
	service := newFakeService()
	service.command = builderapp.CommandBatchResult{}
	service.errByCall["commands"] = builderapp.ErrDocumentConflict
	headers := map[string]string{testApplicationActorMarker: "actor_api", "Idempotency-Key": "request-1", "If-Match": `"builder-bdoc_api-r0"`}
	response := perform(newTestHandler(t, service, "builder.edit"), http.MethodPost, "/api/builder/documents/bdoc_api/commands", body, headers)
	assertError(t, response, http.StatusConflict, "document_revision_conflict")

	service = newFakeService()
	headers["If-Match"] = `"builder-other-r0"`
	response = perform(newTestHandler(t, service, "builder.edit"), http.MethodPost, "/api/builder/documents/bdoc_api/commands", body, headers)
	assertError(t, response, http.StatusPreconditionFailed, "precondition_failed")
	if len(service.calls) != 0 {
		t.Fatalf("service called on failed precondition: %v", service.calls)
	}

	service = newFakeService()
	headers["If-Match"] = `"builder-bdoc_api-r1"`
	response = perform(newTestHandler(t, service, "builder.edit"), http.MethodPost, "/api/builder/documents/bdoc_api/commands", body, headers)
	assertError(t, response, http.StatusBadRequest, "precondition_mismatch")
}

func TestCompletedIdempotencyReplayPreservesStatusETagAndBody(t *testing.T) {
	service := newFakeService()
	document := service.document.Document
	document.Revision = 7
	pageRevisions := map[string]uint64{document.Pages[0].ID: 3}
	payload, _ := json.Marshal(struct {
		Document      builder.Document  `json:"document"`
		Revision      uint64            `json:"revision"`
		PageRevisions map[string]uint64 `json:"pageRevisions"`
	}{Document: document, Revision: 7, PageRevisions: pageRevisions})
	raw := string(payload)
	service.command = builderapp.CommandBatchResult{Replay: true, Response: builderapp.ResponseRecord{Outcome: builderapp.ResponseSucceeded, ETag: "builder-bdoc_api-r7", JSON: json.RawMessage(raw)}}
	headers := map[string]string{testApplicationActorMarker: "actor_api", "Idempotency-Key": "request-1", "If-Match": `"builder-bdoc_api-r0"`}
	response := perform(newTestHandler(t, service, "builder.edit"), http.MethodPost, "/api/builder/documents/bdoc_api/commands", `{"baseRevision":0,"commands":[{"type":"ApplyTheme","themeId":"theme-midnight"}]}`, headers)
	if response.Code != http.StatusOK || response.Header().Get("ETag") != `"builder-bdoc_api-r7"` || response.Body.String() != raw {
		t.Fatalf("status=%d etag=%q body=%q", response.Code, response.Header().Get("ETag"), response.Body.String())
	}
}

func TestRejectedIdempotencyReplayPreservesMappedStatusAndBody(t *testing.T) {
	service := newFakeService()
	raw := fmt.Sprintf(`{"error":{"code":"command_scope_invalid","message":%q}}`, builderapp.ErrCommandScope.Error())
	service.command = builderapp.CommandBatchResult{Replay: true, Response: builderapp.ResponseRecord{Outcome: builderapp.ResponseRejected, ErrorCode: "command_scope_invalid", JSON: json.RawMessage(raw)}}
	headers := map[string]string{testApplicationActorMarker: "actor_api", "Idempotency-Key": "request-rejected", "If-Match": `"builder-bdoc_api-r0"`}
	response := perform(newTestHandler(t, service, "builder.edit"), http.MethodPost, "/api/builder/documents/bdoc_api/commands", `{"baseRevision":0,"commands":[{"type":"ApplyTheme","themeId":"theme-midnight"}]}`, headers)
	if response.Code != http.StatusUnprocessableEntity || response.Header().Get("ETag") != "" || response.Body.String() != raw {
		t.Fatalf("status=%d etag=%q body=%q", response.Code, response.Header().Get("ETag"), response.Body.String())
	}
}

func TestVersionListUsesBoundedPagination(t *testing.T) {
	for _, test := range []struct {
		query      string
		wantLimit  int
		wantCursor string
		status     int
	}{
		{query: "", wantLimit: 20, status: http.StatusOK},
		{query: "?limit=100&cursor=opaque", wantLimit: 100, wantCursor: "opaque", status: http.StatusOK},
		{query: "?limit=101", status: http.StatusBadRequest},
	} {
		service := newFakeService()
		response := perform(newTestHandler(t, service, "builder.read"), http.MethodGet, "/api/builder/documents/bdoc_api/versions"+test.query, "", authorizedHeaders())
		if response.Code != test.status {
			t.Fatalf("query=%q status=%d body=%s", test.query, response.Code, response.Body.String())
		}
		if test.status == http.StatusOK && (service.lastPage.Limit != test.wantLimit || service.lastPage.Cursor != test.wantCursor) {
			t.Fatalf("query=%q page=%#v", test.query, service.lastPage)
		}
		if test.status != http.StatusOK && len(service.calls) != 0 {
			t.Fatalf("invalid pagination called service: %v", service.calls)
		}
	}
}

func TestHandlerDoesNotExposePersistenceErrorDetails(t *testing.T) {
	service := newFakeService()
	service.errByCall["getDocument"] = fmt.Errorf("mysql dsn user:password@tcp(secret.internal): %w", builderapp.ErrPersistenceUnavailable)
	response := perform(newTestHandler(t, service, "builder.read"), http.MethodGet, "/api/builder/documents/bdoc_api", "", authorizedHeaders())
	assertError(t, response, http.StatusServiceUnavailable, "persistence_unavailable")
	for _, secret := range []string{"password", "secret.internal", "mysql", "dsn"} {
		if strings.Contains(strings.ToLower(response.Body.String()), secret) {
			t.Fatalf("response leaked %q: %s", secret, response.Body.String())
		}
	}
}

func TestRequestIDGenerationFailureAndInvalidCanonicalReplayFailClosed(t *testing.T) {
	service := newFakeService()
	handler, err := NewHandler(Config{Service: service, Authenticate: func(*http.Request) (builderapp.Actor, bool) {
		return builderapp.NewActor("actor_api", []string{"builder.read"}), true
	}, Limits: builderapp.DefaultLimits(), NewRequestID: func() (string, error) { return "", errors.New("entropy unavailable") }})
	if err != nil {
		t.Fatal(err)
	}
	response := perform(handler, http.MethodGet, "/api/builder/documents/bdoc_api", "", nil)
	assertError(t, response, http.StatusServiceUnavailable, "internal_error")
	if len(service.calls) != 0 {
		t.Fatalf("request ID failure called service: %v", service.calls)
	}

	service = newFakeService()
	service.command = builderapp.CommandBatchResult{Response: builderapp.ResponseRecord{Outcome: builderapp.ResponseRejected, ErrorCode: "validation_failed", JSON: json.RawMessage(`{"error":{"code":"validation_failed","message":"password=secret"}}`)}}
	headers := map[string]string{testApplicationActorMarker: "actor_api", "Idempotency-Key": "bad-replay", "If-Match": `"builder-bdoc_api-r0"`}
	response = perform(newTestHandler(t, service, "builder.edit"), http.MethodPost, "/api/builder/documents/bdoc_api/commands", `{"baseRevision":0,"commands":[{"type":"ApplyTheme","themeId":"theme-midnight"}]}`, headers)
	assertError(t, response, http.StatusServiceUnavailable, "internal_error")
	if strings.Contains(response.Body.String(), "password") || strings.Contains(response.Body.String(), "secret") {
		t.Fatalf("corrupt replay leaked raw body: %s", response.Body.String())
	}
}

func TestAllRouteOutputsRejectCrossResourceMirrors(t *testing.T) {
	tests := []struct {
		name, method, path, body string
		headers                  map[string]string
		mutate                   func(*fakeService)
	}{
		{name: "create project mirror", method: http.MethodPost, path: "/api/builder/documents", body: `{"projectId":"project_api","templatePackageId":"personal-site","templatePackageVersion":"1.0.0","templateId":"btpl_api","templateVersion":1}`, mutate: func(service *fakeService) { service.document.Document.ProjectID = "project_other" }},
		{name: "create template package mirror", method: http.MethodPost, path: "/api/builder/documents", body: `{"projectId":"project_api","templatePackageId":"personal-site","templatePackageVersion":"1.0.0","templateId":"btpl_api","templateVersion":1}`, mutate: func(service *fakeService) { service.document.Document.TemplatePackageID = "other-package" }},
		{name: "create schema envelope", method: http.MethodPost, path: "/api/builder/documents", body: `{"projectId":"project_api","templatePackageId":"personal-site","templatePackageVersion":"1.0.0","templateId":"btpl_api","templateVersion":1}`, mutate: func(service *fakeService) { service.document.Document.SchemaVersion = 0 }},
		{name: "create future schema envelope", method: http.MethodPost, path: "/api/builder/documents", body: `{"projectId":"project_api","templatePackageId":"personal-site","templatePackageVersion":"1.0.0","templateId":"btpl_api","templateVersion":1}`, mutate: func(service *fakeService) { service.document.Document.SchemaVersion = builder.CurrentSchemaVersion + 1 }},
		{name: "create version document", method: http.MethodPost, path: "/api/builder/documents/bdoc_api/versions", body: `{"baseRevision":0}`, headers: map[string]string{"If-Match": `"builder-bdoc_api-r0"`}, mutate: func(service *fakeService) { service.version.DocumentID = "bdoc_other" }},
		{name: "list version document", method: http.MethodGet, path: "/api/builder/documents/bdoc_api/versions", mutate: func(service *fakeService) { service.versions.Versions[0].DocumentID = "bdoc_other" }},
		{name: "list version limit", method: http.MethodGet, path: "/api/builder/documents/bdoc_api/versions?limit=1", mutate: func(service *fakeService) {
			service.versions.Versions = append(service.versions.Versions, service.versions.Versions[0])
		}},
		{name: "get version identity", method: http.MethodGet, path: "/api/builder/documents/bdoc_api/versions/bver_api", mutate: func(service *fakeService) { service.version.ID = "bver_other" }},
		{name: "save template owner", method: http.MethodPost, path: "/api/builder/documents/bdoc_api/templates", body: `{"name":"Mine","slug":"mine","baseRevision":0}`, headers: map[string]string{"If-Match": `"builder-bdoc_api-r0"`}, mutate: func(service *fakeService) {
			service.template.Template.OwnerID = "other"
			service.template.Template.Kind = builderapp.TemplatePersonal
		}},
		{name: "save template source document", method: http.MethodPost, path: "/api/builder/documents/bdoc_api/templates", body: `{"name":"Mine","slug":"mine","baseRevision":0}`, headers: map[string]string{"If-Match": `"builder-bdoc_api-r0"`}, mutate: func(service *fakeService) {
			var document builder.Document
			_ = json.Unmarshal(service.template.DocumentJSON, &document)
			document.ID = "bdoc_other"
			service.template.DocumentJSON, _ = json.Marshal(document)
			service.template.ContentSHA256 = checksum(service.template.DocumentJSON)
		}},
		{name: "save template source revision", method: http.MethodPost, path: "/api/builder/documents/bdoc_api/templates", body: `{"name":"Mine","slug":"mine","baseRevision":0}`, headers: map[string]string{"If-Match": `"builder-bdoc_api-r0"`}, mutate: func(service *fakeService) {
			var document builder.Document
			_ = json.Unmarshal(service.template.DocumentJSON, &document)
			document.Revision = 1
			service.template.DocumentJSON, _ = json.Marshal(document)
			service.template.ContentSHA256 = checksum(service.template.DocumentJSON)
		}},
		{name: "save template future schema", method: http.MethodPost, path: "/api/builder/documents/bdoc_api/templates", body: `{"name":"Mine","slug":"mine","baseRevision":0}`, headers: map[string]string{"If-Match": `"builder-bdoc_api-r0"`}, mutate: func(service *fakeService) {
			var raw map[string]any
			_ = json.Unmarshal(service.template.DocumentJSON, &raw)
			raw["schemaVersion"] = builder.CurrentSchemaVersion + 1
			service.template.DocumentJSON, _ = json.Marshal(raw)
			service.template.SchemaVersion = builder.CurrentSchemaVersion + 1
			service.template.ContentSHA256 = checksum(service.template.DocumentJSON)
		}},
		{name: "list template visibility", method: http.MethodGet, path: "/api/builder/templates", mutate: func(service *fakeService) {
			service.templates.Templates[0].Kind = builderapp.TemplatePersonal
			service.templates.Templates[0].OwnerID = "other"
		}},
		{name: "list template filter mirror", method: http.MethodGet, path: "/api/builder/templates?kind=personal", mutate: func(*fakeService) {}},
		{name: "list template cursor", method: http.MethodGet, path: "/api/builder/templates", mutate: func(service *fakeService) { service.templates.NextCursor = "not allowed!" }},
		{name: "clone project document mirror", method: http.MethodPost, path: "/api/builder/templates/btpl_api/clone", body: `{"versionNumber":1,"projectName":"Clone"}`, headers: map[string]string{"Idempotency-Key": "clone-mirror"}, mutate: func(service *fakeService) { service.clone.Document.Document.ProjectID = "project_other" }},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			service := newFakeService()
			test.mutate(service)
			headers := authorizedHeaders()
			for key, value := range test.headers {
				headers[key] = value
			}
			response := perform(newTestHandler(t, service, "builder.read", "builder.edit"), test.method, test.path, test.body, headers)
			assertError(t, response, http.StatusServiceUnavailable, "internal_error")
		})
	}
}

func TestVersionCreatorUsesPersistenceTextContract(t *testing.T) {
	for _, creator := range []string{"", "owner@example.com", strings.Repeat("界", 64)} {
		t.Run(creator, func(t *testing.T) {
			service := newFakeService()
			service.versions.Versions[0].CreatedBy = creator
			response := perform(newTestHandler(t, service, "builder.read"), http.MethodGet, "/api/builder/documents/bdoc_api/versions", "", authorizedHeaders())
			if response.Code != http.StatusOK {
				t.Fatalf("creator=%q status=%d body=%s", creator, response.Code, response.Body.String())
			}
		})
	}

	service := newFakeService()
	service.versions.Versions[0].CreatedBy = strings.Repeat("界", 65)
	response := perform(newTestHandler(t, service, "builder.read"), http.MethodGet, "/api/builder/documents/bdoc_api/versions", "", authorizedHeaders())
	assertError(t, response, http.StatusServiceUnavailable, "internal_error")
}

func TestSuccessMarshalFailureReturnsGeneric503WithoutETag(t *testing.T) {
	service := newFakeService()
	service.document.Document.Pages[0].Root.Props["unsupported"] = make(chan int)
	response := perform(newTestHandler(t, service, "builder.read"), http.MethodGet, "/api/builder/documents/bdoc_api", "", authorizedHeaders())
	assertError(t, response, http.StatusServiceUnavailable, "internal_error")
	if response.Header().Get("ETag") != "" {
		t.Fatalf("marshal failure retained ETag %q", response.Header().Get("ETag"))
	}
}

func TestExactRoutesMethodsDTOsFiltersAndActorSource(t *testing.T) {
	document := builder.FixtureDocument()
	document.ID, document.ProjectID = "source", "source-project"
	initial, _ := json.Marshal(document)
	commands, _ := json.Marshal([]builder.Command{{Type: builder.CommandApplyTheme, ThemeID: "theme-midnight"}})
	routes := []struct {
		name, method, path, body, call string
		status                         int
		headers                        map[string]string
	}{
		{name: "create document", method: http.MethodPost, path: "/api/builder/documents", body: fmt.Sprintf(`{"projectId":"project_api","templatePackageId":"personal-site","templatePackageVersion":"1.0.0","initialDocument":%s}`, initial), call: "createDocument", status: http.StatusCreated},
		{name: "get document", method: http.MethodGet, path: "/api/builder/documents/bdoc_api", call: "getDocument", status: http.StatusOK},
		{name: "commands", method: http.MethodPost, path: "/api/builder/documents/bdoc_api/commands", body: fmt.Sprintf(`{"baseRevision":0,"clientSessionId":"client-1","commands":%s}`, commands), headers: map[string]string{"Idempotency-Key": "route-key", "If-Match": `"builder-bdoc_api-r0"`}, call: "commands", status: http.StatusOK},
		{name: "create version", method: http.MethodPost, path: "/api/builder/documents/bdoc_api/versions", body: `{"label":"v1","description":"snapshot","baseRevision":0}`, headers: map[string]string{"If-Match": `"builder-bdoc_api-r0"`}, call: "createVersion", status: http.StatusCreated},
		{name: "list versions", method: http.MethodGet, path: "/api/builder/documents/bdoc_api/versions", call: "listVersions", status: http.StatusOK},
		{name: "get version", method: http.MethodGet, path: "/api/builder/documents/bdoc_api/versions/bver_api", call: "getVersion", status: http.StatusOK},
		{name: "restore", method: http.MethodPost, path: "/api/builder/documents/bdoc_api/versions/bver_api/restore", body: `{"baseRevision":0}`, headers: map[string]string{"If-Match": `"builder-bdoc_api-r0"`}, call: "restoreVersion", status: http.StatusOK},
		{name: "save template", method: http.MethodPost, path: "/api/builder/documents/bdoc_api/templates", body: `{"name":"Mine","slug":"mine","description":"personal","baseRevision":0}`, headers: map[string]string{"If-Match": `"builder-bdoc_api-r0"`}, call: "saveTemplate", status: http.StatusCreated},
		{name: "list templates", method: http.MethodGet, path: "/api/builder/templates?kind=official&status=published&templatePackageId=personal-site&limit=20&cursor=opaque", call: "listTemplates", status: http.StatusOK},
		{name: "clone template", method: http.MethodPost, path: "/api/builder/templates/btpl_api/clone", body: `{"versionNumber":1,"projectName":"Clone","projectDescription":"copy"}`, headers: map[string]string{"Idempotency-Key": "clone-route"}, call: "cloneTemplate", status: http.StatusCreated},
	}
	for _, route := range routes {
		t.Run(route.name, func(t *testing.T) {
			service := newFakeService()
			headers := authorizedHeaders()
			for key, value := range route.headers {
				headers[key] = value
			}
			response := perform(newTestHandler(t, service, "builder.read", "builder.edit"), route.method, route.path, route.body, headers)
			if response.Code != route.status || !reflect.DeepEqual(service.calls, []string{route.call}) || service.lastActor.ID != "actor_api" {
				t.Fatalf("status=%d calls=%v actor=%q body=%s", response.Code, service.calls, service.lastActor.ID, response.Body.String())
			}
			if route.call == "listTemplates" && (service.lastFilter.Kind != builderapp.TemplateOfficial || service.lastFilter.Status != builderapp.TemplatePublished || service.lastFilter.TemplatePackageID != "personal-site" || service.lastFilter.Page.Limit != 20 || service.lastFilter.Page.Cursor != "opaque") {
				t.Fatalf("template filter=%#v", service.lastFilter)
			}
			if route.call == "createDocument" && (service.lastCreate.ProjectID != "project_api" || service.lastCreate.TemplatePackageID != "personal-site" || service.lastCreate.TemplatePackageVersion != testTemplatePackageVersion || service.lastCreate.InitialDocument == nil || service.lastCreate.TemplateID != "") {
				t.Fatalf("create request=%#v", service.lastCreate)
			}
			if route.call == "commands" && (service.lastCommand.DocumentID != "bdoc_api" || service.lastCommand.BaseRevision != 0 || service.lastCommand.IdempotencyKey != "route-key" || service.lastCommand.ClientSessionID != "client-1") {
				t.Fatalf("command request=%#v", service.lastCommand)
			}
			if route.call == "saveTemplate" && (service.lastSave.DocumentID != "bdoc_api" || service.lastSave.BaseRevision != 0 || service.lastSave.Name != "Mine" || service.lastSave.Slug != "mine") {
				t.Fatalf("save request=%#v", service.lastSave)
			}
			if route.call == "cloneTemplate" && (service.lastClone.TemplateID != "btpl_api" || service.lastClone.TemplateVersion == nil || *service.lastClone.TemplateVersion != 1 || service.lastClone.ProjectStatus != "draft" || string(service.lastClone.StackJSON) != `{"frontend":"vue","language":"typescript"}` || string(service.lastClone.FeaturesJSON) != `{}` || string(service.lastClone.VariablesJSON) != `{}`) {
				t.Fatalf("clone request=%#v", service.lastClone)
			}
			deniedService := newFakeService()
			deniedPermission := "builder.read"
			if route.method == http.MethodGet {
				deniedPermission = "builder.edit"
			}
			denied := perform(newTestHandler(t, deniedService, deniedPermission), route.method, route.path, route.body, headers)
			assertError(t, denied, http.StatusForbidden, "forbidden")
			if len(deniedService.calls) != 0 {
				t.Fatalf("permission denial called service: %v", deniedService.calls)
			}
		})
	}

	service := newFakeService()
	handler := newTestHandler(t, service, "builder.read", "builder.edit")
	for _, route := range routes {
		response := perform(handler, http.MethodDelete, strings.Split(route.path, "?")[0], `{}`, authorizedHeaders())
		assertError(t, response, http.StatusMethodNotAllowed, "method_not_allowed")
		wantAllow := route.method
		if strings.HasSuffix(strings.Split(route.path, "?")[0], "/versions") {
			wantAllow = "GET, POST"
		}
		if response.Header().Get("Allow") != wantAllow {
			t.Fatalf("route=%s allow=%q want=%q", route.path, response.Header().Get("Allow"), wantAllow)
		}
	}
	assertError(t, perform(handler, http.MethodGet, "/api/builder/unknown", "", authorizedHeaders()), http.StatusNotFound, "route_not_found")
	if len(service.calls) != 0 {
		t.Fatalf("invalid routes called service: %v", service.calls)
	}
}

func TestRequestValidationAndTemplateFiltersFailClosed(t *testing.T) {
	for _, test := range []struct {
		name, method, path, body, code string
		status                         int
		headers                        map[string]string
	}{
		{name: "create source xor", method: http.MethodPost, path: "/api/builder/documents", body: "create-source-xor", code: "invalid_request"},
		{name: "missing zero revision presence", method: http.MethodPost, path: "/api/builder/documents/bdoc_api/versions", body: `{"label":"v1"}`, headers: map[string]string{"If-Match": `"builder-bdoc_api-r0"`}, code: "invalid_request"},
		{name: "bad idempotency grammar", method: http.MethodPost, path: "/api/builder/documents/bdoc_api/commands", body: `{"baseRevision":0,"commands":[{"type":"ApplyTheme","themeId":"theme-midnight"}]}`, headers: map[string]string{"If-Match": `"builder-bdoc_api-r0"`, "Idempotency-Key": "Upper"}, code: "invalid_idempotency_key"},
		{name: "commands over limit", method: http.MethodPost, path: "/api/builder/documents/bdoc_api/commands", body: commandBody(101), headers: map[string]string{"If-Match": `"builder-bdoc_api-r0"`, "Idempotency-Key": "commands-limit"}, code: "limit_exceeded", status: http.StatusUnprocessableEntity},
		{name: "clone unknown field", method: http.MethodPost, path: "/api/builder/templates/btpl_api/clone", body: `{"versionNumber":1,"projectName":"Clone","unknown":true}`, headers: map[string]string{"Idempotency-Key": "clone-unknown"}, code: "unknown_field"},
		{name: "clone trailing json", method: http.MethodPost, path: "/api/builder/templates/btpl_api/clone", body: `{"versionNumber":1,"projectName":"Clone"}{}`, headers: map[string]string{"Idempotency-Key": "clone-trailing"}, code: "multiple_json_values"},
		{name: "bad template kind", method: http.MethodGet, path: "/api/builder/templates?kind=marketplace", code: "invalid_filter"},
		{name: "unknown filter", method: http.MethodGet, path: "/api/builder/templates?ownerId=attacker", code: "invalid_filter"},
		{name: "query on non-list route", method: http.MethodGet, path: "/api/builder/documents/bdoc_api?limit=1", code: "invalid_query"},
		{name: "malformed query", method: http.MethodGet, path: "/api/builder/templates?limit=20;owner=attacker", code: "invalid_query"},
	} {
		t.Run(test.name, func(t *testing.T) {
			service := newFakeService()
			body := test.body
			if body == "create-source-xor" {
				document, _ := json.Marshal(builder.FixtureDocument())
				body = fmt.Sprintf(`{"projectId":"project_api","templatePackageId":"personal-site","templatePackageVersion":"1.0.0","templateId":"btpl_api","templateVersion":1,"initialDocument":%s}`, document)
			}
			headers := authorizedHeaders()
			for key, value := range test.headers {
				headers[key] = value
			}
			response := perform(newTestHandler(t, service, "builder.read", "builder.edit"), test.method, test.path, body, headers)
			status := test.status
			if status == 0 {
				status = http.StatusBadRequest
			}
			assertError(t, response, status, test.code)
			if len(service.calls) != 0 {
				t.Fatalf("service called: %v", service.calls)
			}
		})
	}
}

func TestCloneTemplateRequiresExactlyOneIdempotencyKey(t *testing.T) {
	for _, test := range []struct {
		name   string
		values []string
		code   string
	}{
		{name: "missing", code: "idempotency_key_required"},
		{name: "repeated", values: []string{"clone-one", "clone-two"}, code: "invalid_idempotency_key"},
		{name: "comma combined", values: []string{"clone-one,clone-two"}, code: "invalid_idempotency_key"},
		{name: "whitespace", values: []string{" clone-one"}, code: "invalid_idempotency_key"},
		{name: "invalid", values: []string{"Upper"}, code: "invalid_idempotency_key"},
	} {
		t.Run(test.name, func(t *testing.T) {
			service := newFakeService()
			handler := newTestHandler(t, service, "builder.edit")
			request := httptest.NewRequest(http.MethodPost, "/api/builder/templates/btpl_api/clone", strings.NewReader(`{"versionNumber":1,"projectName":"Clone"}`))
			request = withTestApplicationActor(request)
			for _, value := range test.values {
				request.Header.Add("Idempotency-Key", value)
			}
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, request)
			assertError(t, response, http.StatusBadRequest, test.code)
			if len(service.calls) != 0 {
				t.Fatalf("service called: %v", service.calls)
			}
		})
	}
}

func TestCloneTemplateExactReplayPreservesStatusBodyAndETag(t *testing.T) {
	service := newFakeService()
	handler := newTestHandler(t, service, "builder.edit")
	call := func() *httptest.ResponseRecorder {
		return perform(handler, http.MethodPost, "/api/builder/templates/btpl_api/clone", `{"versionNumber":1,"projectName":"Clone","projectDescription":"copy"}`, map[string]string{testApplicationActorMarker: "actor_api", "Idempotency-Key": "clone-exact"})
	}
	first, replay := call(), call()
	if first.Code != replay.Code || first.Body.String() != replay.Body.String() || first.Header().Get("ETag") != replay.Header().Get("ETag") {
		t.Fatalf("first=%d/%q/%s replay=%d/%q/%s", first.Code, first.Body.String(), first.Header().Get("ETag"), replay.Code, replay.Body.String(), replay.Header().Get("ETag"))
	}
	if service.lastClone.IdempotencyKey != "clone-exact" || len(service.lastClone.RequestFingerprint) != 64 {
		t.Fatalf("clone request lacks key/fingerprint: %#v", service.lastClone)
	}
}

func TestCloneTemplateStableFailurePreservesOriginalRequestIDBodyAndNoETag(t *testing.T) {
	service := newFakeService()
	body, _ := json.Marshal(struct {
		Error struct {
			Code      string `json:"code"`
			Message   string `json:"message"`
			RequestID string `json:"requestId"`
		} `json:"error"`
	}{Error: struct {
		Code      string `json:"code"`
		Message   string `json:"message"`
		RequestID string `json:"requestId"`
	}{Code: "not_found", Message: builderapp.ErrNotFound.Error(), RequestID: "req_original"}})
	service.clone = builderapp.CloneTemplateResult{Response: builderapp.ResponseRecord{Outcome: builderapp.ResponseRejected, ErrorCode: "not_found", JSON: body}}
	service.errByCall["cloneTemplate"] = fmt.Errorf("wrapped clone failure: %w", builderapp.ErrNotFound)
	handler := newTestHandler(t, service, "builder.edit")
	call := func(requestID string) *httptest.ResponseRecorder {
		return perform(handler, http.MethodPost, "/api/builder/templates/btpl_api/clone", `{"versionNumber":1,"projectName":"Clone"}`, map[string]string{testApplicationActorMarker: "actor_api", "Idempotency-Key": "clone-failed", "X-Request-ID": requestID})
	}
	first, replay := call("req_original"), call("req_retry")
	if first.Code != http.StatusNotFound || replay.Code != first.Code || first.Body.String() != string(body) || replay.Body.String() != first.Body.String() || first.Header().Get("ETag") != "" || replay.Header().Get("ETag") != "" {
		t.Fatalf("first=%d/%q/%q replay=%d/%q/%q", first.Code, first.Body.String(), first.Header().Get("ETag"), replay.Code, replay.Body.String(), replay.Header().Get("ETag"))
	}
	if service.lastClone.RequestID != "req_retry" {
		t.Fatalf("request ID not passed to clone service: %#v", service.lastClone)
	}
}

func TestCloneTemplateFailureResponseCodeMustMatchReturnedError(t *testing.T) {
	for _, test := range []struct {
		name         string
		responseCode string
		responseErr  error
		returnedErr  error
	}{
		{name: "response not found error validation", responseCode: "not_found", responseErr: builderapp.ErrNotFound, returnedErr: builderapp.ErrValidation},
		{name: "response validation error not found", responseCode: "validation_failed", responseErr: builderapp.ErrValidation, returnedErr: builderapp.ErrNotFound},
	} {
		t.Run(test.name, func(t *testing.T) {
			service := newFakeService()
			body, _ := json.Marshal(map[string]any{"error": map[string]string{"code": test.responseCode, "message": test.responseErr.Error(), "requestId": "req_mismatch"}})
			service.clone = builderapp.CloneTemplateResult{Response: builderapp.ResponseRecord{Outcome: builderapp.ResponseRejected, ErrorCode: test.responseCode, JSON: body}}
			service.errByCall["cloneTemplate"] = test.returnedErr
			handler := newTestHandler(t, service, "builder.edit")
			response := perform(handler, http.MethodPost, "/api/builder/templates/btpl_api/clone", `{"versionNumber":1,"projectName":"Clone"}`, map[string]string{testApplicationActorMarker: "actor_api", "Idempotency-Key": "clone-mismatch", "X-Request-ID": "req_mismatch"})
			assertError(t, response, http.StatusServiceUnavailable, "internal_error")
			if response.Body.String() == string(body) {
				t.Fatalf("mismatched clone failure was raw-written: %s", response.Body.String())
			}
		})
	}
}

func TestCloneFailureBudgetMaximumRequestIDIsTransportSafe(t *testing.T) {
	maximum := strings.Repeat("r", builderapp.MaxCloneRequestIDBytes)
	if !validRequestID(maximum) || validRequestID(maximum+"r") {
		t.Fatalf("shared clone request ID boundary is not transport-safe: bytes=%d", len(maximum))
	}
}

func commandBody(count int) string {
	commands := make([]builder.Command, count)
	for index := range commands {
		commands[index] = builder.Command{Type: builder.CommandApplyTheme, ThemeID: "theme-midnight"}
	}
	payload, _ := json.Marshal(map[string]any{"baseRevision": 0, "commands": commands})
	return string(payload)
}

func assertError(t *testing.T, response *httptest.ResponseRecorder, status int, code string) {
	t.Helper()
	if response.Code != status {
		t.Fatalf("status=%d want=%d body=%s", response.Code, status, response.Body.String())
	}
	var envelope ErrorEnvelope
	if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("decode error envelope: %v body=%s", err, response.Body.String())
	}
	if envelope.Error.Code != code || envelope.Error.Message == "" || envelope.Error.RequestID == "" || envelope.Error.Details != nil {
		t.Fatalf("error=%#v", envelope.Error)
	}
	if response.Header().Get("X-Request-ID") != envelope.Error.RequestID || response.Header().Get("Content-Type") != "application/json" {
		t.Fatalf("headers=%v envelope=%#v", response.Header(), envelope)
	}
}

var _ Service = (*fakeService)(nil)

func (*fakeService) ListSiteProjects(context.Context, builderapp.Actor, builderapp.PageRequest) (builderapp.SiteProjectPage, error) {
	return builderapp.SiteProjectPage{}, builderapp.ErrInvalidArgument
}
