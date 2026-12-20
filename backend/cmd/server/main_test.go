package main

import (
	"archive/zip"
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"yk-web-generator/backend/internal/authn"
	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapi"
	"yk-web-generator/backend/internal/builderapp"
	"yk-web-generator/backend/internal/generator"
	"yk-web-generator/backend/internal/platform"
	"yk-web-generator/backend/internal/storage"
	"yk-web-generator/backend/internal/worker"
)

type serverTestAuthHandler struct {
	actor        authn.ApplicationActor
	calls        int
	publicOrigin string
}

func (handler *serverTestAuthHandler) ServeHTTP(w http.ResponseWriter, _ *http.Request) {
	handler.calls++
	w.WriteHeader(http.StatusAccepted)
}

func (handler *serverTestAuthHandler) AuthorizeApplicationRequest(context.Context, string, string, bool) (authn.AuthorizedApplicationRequest, error) {
	return authn.AuthorizedApplicationRequest{Actor: handler.actor, ExpiresAt: time.Now().Add(time.Hour)}, nil
}

func (handler *serverTestAuthHandler) applicationSessionConfig() applicationSessionConfig {
	expectedOrigin, _ := canonicalAuthOrigin(handler.publicOrigin, false)
	return applicationSessionConfig{Authorizer: handler, CookieName: authSessionCookieName, SameOrigin: func(*http.Request) bool { return true }, ExpectedOrigin: expectedOrigin}
}

func permissionSnapshots(codes ...string) []authn.PermissionSnapshot {
	permissions := make([]authn.PermissionSnapshot, len(codes))
	for index, code := range codes {
		permissions[index] = authn.PermissionSnapshot{Code: code}
	}
	return permissions
}

func requestWithApplicationActor(request *http.Request, userID string, permissions ...string) *http.Request {
	actor := authn.NewApplicationActor(userID, "session-test", authn.RoleSnapshot{ID: "role-test", Name: "test"}, permissionSnapshots(permissions...))
	return request.WithContext(authn.ContextWithApplicationActor(request.Context(), actor))
}

func TestStudioLocalAPIAddress(t *testing.T) {
	for _, test := range []struct{ local, want string }{
		{"true", "127.0.0.1:8092"},
		{"", ":8092"},
	} {
		env := map[string]string{"PORT": "8092", "YK_DEV_LOOPBACK_ONLY": test.local}
		var addr string
		err := runServer(t.Context(), testLogger(), func(key string) string { return env[key] }, serverDependencies{
			listen: func(server *http.Server) error {
				addr = server.Addr
				return http.ErrServerClosed
			},
		})
		if err != nil || addr != test.want {
			t.Fatalf("addr=%q want=%q err=%v", addr, test.want, err)
		}
	}
}

func TestBuilderPersistenceDisabledKeepsPublicAuthReachableAndProtectsBusinessRoutes(t *testing.T) {
	opened := false
	var listenerErr error
	dependencies := serverDependencies{
		openBuilder: func(context.Context, storage.MySQLConfig) (builderRuntime, error) {
			opened = true
			return builderRuntime{}, errors.New("must not open")
		},
		listen: func(server *http.Server) error {
			for _, test := range []struct {
				path string
				want int
			}{
				{path: "/api/builder/templates", want: http.StatusUnauthorized},
				{path: "/api/health", want: http.StatusOK},
				{path: "/api/stacks", want: http.StatusUnauthorized},
				{path: "/api/auth/config", want: http.StatusServiceUnavailable},
			} {
				response := httptest.NewRecorder()
				server.Handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, test.path, nil))
				if response.Code != test.want {
					listenerErr = fmt.Errorf("path=%s status=%d want=%d body=%s", test.path, response.Code, test.want, response.Body.String())
					return listenerErr
				}
			}
			return http.ErrServerClosed
		},
	}
	if err := runServer(t.Context(), testLogger(), func(string) string { return "" }, dependencies); err != nil {
		t.Fatal(err)
	}
	if opened {
		t.Fatal("disabled Builder persistence opened MySQL")
	}
	if listenerErr != nil {
		t.Fatal(listenerErr)
	}
}

func TestBuilderPersistenceInvalidConfigAndDatabaseFailBeforeListenWithoutSecrets(t *testing.T) {
	for _, test := range []struct {
		name      string
		getenv    func(string) string
		open      func(context.Context, storage.MySQLConfig) (builderRuntime, error)
		wantError string
	}{
		{
			name: "invalid flag",
			getenv: func(key string) string {
				if key == "BUILDER_PERSISTENCE_ENABLED" {
					return "sometimes"
				}
				return ""
			},
			wantError: "BUILDER_PERSISTENCE_ENABLED must be true or false",
		},
		{
			name: "database unavailable",
			getenv: func(key string) string {
				switch key {
				case "BUILDER_PERSISTENCE_ENABLED":
					return "true"
				case "MYSQL_PASSWORD":
					return "supersecret"
				}
				return ""
			},
			open: func(context.Context, storage.MySQLConfig) (builderRuntime, error) {
				return builderRuntime{}, errors.New("dial user:supersecret@tcp(localhost:3306)/db")
			},
			wantError: "Builder persistence initialization failed",
		},
		{
			name: "migration pending",
			getenv: func(key string) string {
				if key == "BUILDER_PERSISTENCE_ENABLED" {
					return "true"
				}
				return ""
			},
			open: func(context.Context, storage.MySQLConfig) (builderRuntime, error) {
				return builderRuntime{}, fmt.Errorf("outdated deployment detail: %w", storage.ErrMigrationTargetNotApplied)
			},
			wantError: "Builder persistence requires applied migration 012",
		},
		{
			name: "schema outdated",
			getenv: func(key string) string {
				if key == "BUILDER_PERSISTENCE_ENABLED" {
					return "true"
				}
				return ""
			},
			open: func(context.Context, storage.MySQLConfig) (builderRuntime, error) {
				return builderRuntime{}, fmt.Errorf("unsafe table detail: %w", storage.ErrMigrationSchemaMismatch)
			},
			wantError: "Builder persistence migration 012 verification failed",
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			listened := false
			err := runServer(t.Context(), testLogger(), test.getenv, serverDependencies{openBuilder: test.open, listen: func(*http.Server) error {
				listened = true
				return nil
			}})
			if err == nil || listened {
				t.Fatalf("err=%v listened=%v", err, listened)
			}
			if err.Error() != test.wantError {
				t.Fatalf("error=%q want=%q", err, test.wantError)
			}
			if strings.Contains(err.Error(), "supersecret") || strings.Contains(err.Error(), "user:") {
				t.Fatalf("startup error leaked connection secret: %v", err)
			}
		})
	}
}

func TestBuilderPersistenceInjectedHandlerUsesCookieContextActor(t *testing.T) {
	actor := authn.NewApplicationActor("user-builder", "session-builder", authn.RoleSnapshot{ID: "role-admin", Name: "admin"}, permissionSnapshots("builder.read", "builder.edit", "builder.templates.manage"))
	authHandler := &serverTestAuthHandler{actor: actor}
	service := newCaptureBuilderService()
	var listenerErr error
	dependencies := serverDependencies{
		openBuilder: func(context.Context, storage.MySQLConfig) (builderRuntime, error) {
			handler, err := newBuilderHTTPHandler(service, authenticateBuilderRequest, nil)
			return builderRuntime{handler: handler, authHandler: authHandler}, err
		},
		listen: func(server *http.Server) error {
			request := httptest.NewRequest(http.MethodGet, "/api/builder/documents/bdoc_api", nil)
			request.AddCookie(&http.Cookie{Name: authSessionCookieName, Value: "cookie-secret"})
			response := httptest.NewRecorder()
			server.Handler.ServeHTTP(response, request)
			if response.Code != http.StatusOK {
				listenerErr = fmt.Errorf("status=%d body=%s", response.Code, response.Body.String())
				return listenerErr
			}
			return http.ErrServerClosed
		},
	}
	getenv := func(key string) string {
		if key == "BUILDER_PERSISTENCE_ENABLED" {
			return "true"
		}
		return ""
	}
	if err := runServer(t.Context(), testLogger(), getenv, dependencies); err != nil {
		t.Fatal(err)
	}
	if listenerErr != nil {
		t.Fatal(listenerErr)
	}
	if service.actor.ID != actor.UserID || !service.actor.HasPermission("builder.read") || !service.actor.HasPermission("builder.edit") || !service.actor.HasPermission("builder.templates.manage") {
		t.Fatalf("session was not converted to the expected actor: %+v", service.actor)
	}
}

func TestBuilderCORSAllowsConditionalHeadersAndExposesResponseMetadata(t *testing.T) {
	builderHandler := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("ETag", `"builder-bdoc_api-r1"`)
		w.Header().Set("X-Request-ID", "req-cors")
		w.WriteHeader(http.StatusOK)
	})
	authHandler := &serverTestAuthHandler{actor: authn.NewApplicationActor("cors-user", "cors-session", authn.RoleSnapshot{ID: "cors-role", Name: "creator"}, nil), publicOrigin: "http://localhost:5173"}
	handler := newServerHTTPHandler(testLogger(), builderRuntime{handler: builderHandler, authHandler: authHandler})

	preflight := httptest.NewRequest(http.MethodOptions, "/api/builder/documents/bdoc_api/commands", nil)
	preflight.Header.Set("Origin", "http://localhost:5173")
	preflight.Header.Set("Access-Control-Request-Method", http.MethodPost)
	preflight.Header.Set("Access-Control-Request-Headers", "authorization,content-type,if-match,idempotency-key")
	preflightResponse := httptest.NewRecorder()
	handler.ServeHTTP(preflightResponse, preflight)
	if preflightResponse.Code != http.StatusNoContent {
		t.Fatalf("preflight status=%d body=%s", preflightResponse.Code, preflightResponse.Body.String())
	}
	allowed := strings.ToLower(preflightResponse.Header().Get("Access-Control-Allow-Headers"))
	for _, header := range []string{"authorization", "content-type", "if-match", "idempotency-key"} {
		if !strings.Contains(allowed, header) {
			t.Fatalf("preflight allow headers=%q missing %q", allowed, header)
		}
	}

	response := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/api/builder/documents/bdoc_api", nil)
	request.Header.Set("Origin", "http://localhost:5173")
	request.AddCookie(&http.Cookie{Name: authSessionCookieName, Value: "cookie"})
	handler.ServeHTTP(response, request)
	exposed := strings.ToLower(response.Header().Get("Access-Control-Expose-Headers"))
	for _, header := range []string{"etag", "x-request-id"} {
		if !strings.Contains(exposed, header) {
			t.Fatalf("response expose headers=%q missing %q", exposed, header)
		}
	}
}

func TestBuilderRuntimeClosesExactlyOnceAndPreservesLifecycleErrors(t *testing.T) {
	listenFailure := errors.New("listen failed")
	closeFailure := errors.New("close failed")
	for _, test := range []struct {
		name       string
		handler    http.Handler
		listenErr  error
		closeErr   error
		wantListen error
		wantClose  error
	}{
		{name: "normal server close", handler: http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}), listenErr: http.ErrServerClosed},
		{name: "close error after normal stop", handler: http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}), listenErr: http.ErrServerClosed, closeErr: closeFailure, wantClose: closeFailure},
		{name: "listen and close errors", handler: http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}), listenErr: listenFailure, closeErr: closeFailure, wantListen: listenFailure, wantClose: closeFailure},
		{name: "nil handler closes", closeErr: closeFailure, wantClose: closeFailure},
	} {
		t.Run(test.name, func(t *testing.T) {
			closeCalls := 0
			err := runServer(t.Context(), testLogger(), func(key string) string {
				if key == "BUILDER_PERSISTENCE_ENABLED" {
					return "true"
				}
				return ""
			}, serverDependencies{
				openBuilder: func(context.Context, storage.MySQLConfig) (builderRuntime, error) {
					return builderRuntime{handler: test.handler, close: func() error { closeCalls++; return test.closeErr }}, nil
				},
				listen: func(*http.Server) error { return test.listenErr },
			})
			if closeCalls != 1 {
				t.Fatalf("close calls=%d", closeCalls)
			}
			if test.wantListen != nil && !errors.Is(err, test.wantListen) || test.wantClose != nil && !errors.Is(err, test.wantClose) {
				t.Fatalf("lifecycle error=%v wantListen=%v wantClose=%v", err, test.wantListen, test.wantClose)
			}
			if test.wantListen == nil && test.wantClose == nil && err != nil {
				t.Fatalf("unexpected lifecycle error=%v", err)
			}
		})
	}
}

func TestServerCancellationShutsListenerBeforeClosingBuilderRuntime(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	listenStarted := make(chan struct{})
	listenerRelease := make(chan struct{})
	result := make(chan error, 1)
	var events []string
	var eventMu sync.Mutex
	record := func(event string) {
		eventMu.Lock()
		defer eventMu.Unlock()
		events = append(events, event)
	}

	go func() {
		result <- runServer(ctx, testLogger(), func(key string) string {
			if key == "BUILDER_PERSISTENCE_ENABLED" {
				return "true"
			}
			return ""
		}, serverDependencies{
			openBuilder: func(context.Context, storage.MySQLConfig) (builderRuntime, error) {
				return builderRuntime{handler: http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}), close: func() error {
					record("runtime-close")
					return nil
				}}, nil
			},
			listen: func(*http.Server) error {
				record("listen-start")
				close(listenStarted)
				<-listenerRelease
				record("listener-stop")
				return http.ErrServerClosed
			},
			shutdown: func(shutdownCtx context.Context, _ *http.Server) error {
				if _, ok := shutdownCtx.Deadline(); !ok {
					t.Error("shutdown context has no deadline")
				}
				record("shutdown")
				close(listenerRelease)
				return nil
			},
		})
	}()

	select {
	case <-listenStarted:
	case <-time.After(time.Second):
		t.Fatal("listener did not start")
	}
	cancel()
	select {
	case err := <-result:
		if err != nil {
			t.Fatalf("runServer cancellation error=%v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("runServer did not stop after cancellation")
	}
	eventMu.Lock()
	defer eventMu.Unlock()
	if got := strings.Join(events, ","); got != "listen-start,shutdown,listener-stop,runtime-close" {
		t.Fatalf("lifecycle order=%s", got)
	}
}

func TestBuilderPersistenceAuthenticationAndPermissionFailures(t *testing.T) {
	service := newCaptureBuilderService()
	handler, err := newBuilderHTTPHandler(service, authenticateBuilderRequest, nil)
	if err != nil {
		t.Fatal(err)
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/builder/documents/bdoc_api", nil))
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated status=%d body=%s", response.Code, response.Body.String())
	}

	handler, err = newBuilderHTTPHandler(service, func(*http.Request) (builderapp.Actor, bool) {
		return builderapp.NewActor("viewer", []string{"builder.read"}), true
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/builder/templates/btpl_api/clone", strings.NewReader(`{"versionNumber":1,"projectName":"Clone"}`)))
	if response.Code != http.StatusForbidden {
		t.Fatalf("read-only status=%d body=%s", response.Code, response.Body.String())
	}
}

func TestBuilderProductionRegistryProviderIsIndependentAndRejectsUnknownPackages(t *testing.T) {
	provider := personalSiteRegistryProvider{}
	first, err := provider.RegistryFor("personal-site", "1.0.0")
	if err != nil {
		t.Fatal(err)
	}
	second, err := provider.RegistryFor("personal-site", "1.0.0")
	if err != nil {
		t.Fatal(err)
	}
	if first == second || len(first.List()) == 0 || len(first.List()) != len(second.List()) {
		t.Fatalf("provider registries are not independent: first=%p second=%p", first, second)
	}
	if _, err := provider.RegistryFor("unknown", "1.0.0"); !errors.Is(err, builderapp.ErrTemplatePackageUnsupported) {
		t.Fatalf("unknown package error=%v", err)
	}
	if _, err := provider.RegistryFor("personal-site", "9.9.9"); !errors.Is(err, builderapp.ErrTemplatePackageUnsupported) {
		t.Fatalf("unknown package version error=%v", err)
	}
}

func TestPlatformBuilderAuditSinkRecordsApplicationEventWithoutSessionMaterial(t *testing.T) {
	service := platform.NewService(platform.Config{})
	restore := setPlatformServiceForTest(service)
	t.Cleanup(restore)
	event := builderapp.AuditEvent{ActorID: "usr-audit", Action: "builder.document.created", TargetID: "bdoc_audit", Outcome: builderapp.AuditOutcomeSuccess, OccurredAt: time.Date(2026, 7, 15, 8, 30, 0, 0, time.UTC), Metadata: map[string]string{"revision": "0"}}
	if err := (platformBuilderAuditSink{}).Record(t.Context(), event); err != nil {
		t.Fatal(err)
	}
	events := service.AuditEvents()
	if len(events) != 1 || events[0].ActorID != event.ActorID || events[0].Action != event.Action || events[0].ResourceID != event.TargetID || events[0].Outcome != string(event.Outcome) || !events[0].CreatedAt.Equal(event.OccurredAt) || events[0].Detail["revision"] != "0" || events[0].ActorEmail != "" {
		t.Fatalf("platform audit events=%#v", events)
	}
}

func TestBuilderMutationFlowsThroughServerIntoPlatformAudit(t *testing.T) {
	platformService := platform.NewService(platform.Config{AdminEmail: "owner@example.com", AdminPassword: "secret", SessionTTL: time.Hour})
	session, err := platformService.Login(platform.LoginRequest{Email: "owner@example.com", Password: "secret"})
	if err != nil {
		t.Fatal(err)
	}
	restore := setPlatformServiceForTest(platformService)
	t.Cleanup(restore)

	store := &serverAuditStore{project: builderapp.StoredProject{ID: "project_server_audit", CreatedBy: session.User.ID}}
	service, err := builderapp.NewService(
		serverAuditTransactions{store: store},
		serverAuditClock{value: time.Date(2026, 7, 15, 9, 0, 0, 0, time.UTC)},
		serverAuditIDGenerator{value: "bdoc_server_audit"},
		personalSiteRegistryProvider{},
		platformBuilderAuditSink{},
		builderapp.DefaultLimits(),
	)
	if err != nil {
		t.Fatal(err)
	}
	handler, err := newBuilderHTTPHandler(service, authenticateBuilderRequest, nil)
	if err != nil {
		t.Fatal(err)
	}
	document := builder.FixtureDocument()
	body, err := json.Marshal(builderapi.CreateDocumentRequest{
		ProjectID:              store.project.ID,
		TemplatePackageID:      "personal-site",
		TemplatePackageVersion: "1.0.0",
		InitialDocument:        &document,
	})
	if err != nil {
		t.Fatal(err)
	}

	authHandler := &serverTestAuthHandler{actor: authn.NewApplicationActor(session.User.ID, "session-audit", authn.RoleSnapshot{ID: "role-admin", Name: "admin"}, permissionSnapshots("builder.read", "builder.edit"))}
	var listenerErr error
	err = runServer(t.Context(), testLogger(), func(key string) string {
		if key == "BUILDER_PERSISTENCE_ENABLED" {
			return "true"
		}
		return ""
	}, serverDependencies{
		openBuilder: func(context.Context, storage.MySQLConfig) (builderRuntime, error) {
			return builderRuntime{handler: handler, authHandler: authHandler}, nil
		},
		listen: func(server *http.Server) error {
			for _, test := range []struct {
				name      string
				createErr error
				want      int
			}{
				{name: "success", want: http.StatusCreated},
				{name: "conflict", createErr: builderapp.ErrRepositoryConflict, want: http.StatusConflict},
			} {
				store.createErr = test.createErr
				request := httptest.NewRequest(http.MethodPost, "/api/builder/documents", strings.NewReader(string(body)))
				request.AddCookie(&http.Cookie{Name: authSessionCookieName, Value: "cookie-secret"})
				request.Header.Set("Origin", "http://example.com")
				request.Header.Set("X-CSRF-Token", "csrf-secret")
				request.Header.Set("Content-Type", "application/json")
				response := httptest.NewRecorder()
				server.Handler.ServeHTTP(response, request)
				if response.Code != test.want {
					listenerErr = fmt.Errorf("%s status=%d want=%d body=%s", test.name, response.Code, test.want, response.Body.String())
					return listenerErr
				}
			}
			return http.ErrServerClosed
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if listenerErr != nil {
		t.Fatal(listenerErr)
	}
	if store.created.Document.ID != "bdoc_server_audit" || store.created.CreatedBy != session.User.ID {
		t.Fatalf("created document=%+v", store.created)
	}
	foundSuccess, foundConflict := false, false
	for _, event := range platformService.AuditEvents() {
		if event.Action == "builder.document.created" {
			if event.ActorID != session.User.ID || event.ResourceID != "bdoc_server_audit" || event.Outcome != "success" || !event.CreatedAt.Equal(time.Date(2026, 7, 15, 9, 0, 0, 0, time.UTC)) || event.ActorEmail != "" || event.Detail["projectId"] != store.project.ID {
				t.Fatalf("builder audit event=%+v", event)
			}
			foundSuccess = true
		}
		if event.Action == "builder.conflict" {
			if event.ActorID != session.User.ID || event.ResourceID != store.project.ID || event.Outcome != "rejected" || !event.CreatedAt.Equal(time.Date(2026, 7, 15, 9, 0, 0, 0, time.UTC)) || event.ActorEmail != "" || event.Detail["errorCode"] != "repository_conflict" {
				t.Fatalf("builder conflict audit event=%+v", event)
			}
			foundConflict = true
		}
	}
	if !foundSuccess || !foundConflict {
		t.Fatalf("builder audit events missing success=%v conflict=%v events=%+v", foundSuccess, foundConflict, platformService.AuditEvents())
	}
}

type serverAuditTransactions struct{ store *serverAuditStore }

func (transactions serverAuditTransactions) WithinTransaction(ctx context.Context, run func(builderapp.Store) error) error {
	return run(transactions.store)
}

func (transactions serverAuditTransactions) ReadStore() builderapp.ReadStore {
	return serverAuditReadStore{}
}

type serverAuditReadStore struct{ builderapp.ReadStore }

type serverAuditStore struct {
	builderapp.Store
	project   builderapp.StoredProject
	created   builderapp.StoredDocument
	createErr error
}

func (store *serverAuditStore) GetProject(context.Context, string, builderapp.LockMode) (builderapp.StoredProject, error) {
	return store.project.Clone(), nil
}

func (store *serverAuditStore) CreateDocument(_ context.Context, document builderapp.StoredDocument) error {
	if store.createErr != nil {
		return store.createErr
	}
	store.created = document
	return nil
}

type serverAuditClock struct{ value time.Time }

func (clock serverAuditClock) Now() time.Time { return clock.value }

type serverAuditIDGenerator struct{ value string }

func (generator serverAuditIDGenerator) NewID(string) (string, error) { return generator.value, nil }

func testLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

type captureBuilderService struct {
	document builderapp.DocumentResult
	actor    builderapp.Actor
}

func newCaptureBuilderService() *captureBuilderService {
	document := builder.FixtureDocument()
	document.ID, document.ProjectID, document.Revision = "bdoc_api", "project_api", 0
	return &captureBuilderService{document: builderapp.DocumentResult{Document: document, Revision: 0, PageRevisions: map[string]uint64{document.Pages[0].ID: 0}, ETag: "builder-bdoc_api-r0"}}
}

func (service *captureBuilderService) CreateDocument(context.Context, builderapp.Actor, builderapp.CreateDocumentRequest) (builderapp.DocumentResult, error) {
	return builderapp.DocumentResult{}, errors.New("unexpected CreateDocument")
}
func (service *captureBuilderService) GetDocument(_ context.Context, actor builderapp.Actor, _ string) (builderapp.DocumentResult, error) {
	service.actor = actor
	return service.document, nil
}
func (service *captureBuilderService) ApplyCommandBatch(context.Context, builderapp.Actor, builderapp.CommandBatch) (builderapp.CommandBatchResult, error) {
	return builderapp.CommandBatchResult{}, errors.New("unexpected ApplyCommandBatch")
}
func (service *captureBuilderService) CreateVersion(context.Context, builderapp.Actor, string, builderapp.CreateVersionRequest) (builderapp.StoredVersion, error) {
	return builderapp.StoredVersion{}, errors.New("unexpected CreateVersion")
}
func (service *captureBuilderService) ListVersions(context.Context, builderapp.Actor, string, builderapp.PageRequest) (builderapp.VersionPage, error) {
	return builderapp.VersionPage{}, errors.New("unexpected ListVersions")
}
func (service *captureBuilderService) GetVersion(context.Context, builderapp.Actor, string, string) (builderapp.StoredVersion, error) {
	return builderapp.StoredVersion{}, errors.New("unexpected GetVersion")
}
func (service *captureBuilderService) GetPublication(context.Context, builderapp.Actor, string) (*builderapp.Publication, error) {
	return nil, errors.New("unexpected GetPublication")
}
func (service *captureBuilderService) PublishVersion(context.Context, builderapp.Actor, string, string, string) (builderapp.Publication, error) {
	return builderapp.Publication{}, errors.New("unexpected PublishVersion")
}
func (service *captureBuilderService) RestoreVersion(context.Context, builderapp.Actor, string, string, builderapp.RestoreVersionRequest) (builderapp.DocumentResult, error) {
	return builderapp.DocumentResult{}, errors.New("unexpected RestoreVersion")
}
func (service *captureBuilderService) SavePersonalTemplate(context.Context, builderapp.Actor, builderapp.SavePersonalTemplateRequest) (builderapp.StoredTemplateVersion, error) {
	return builderapp.StoredTemplateVersion{}, errors.New("unexpected SavePersonalTemplate")
}
func (service *captureBuilderService) ListTemplates(context.Context, builderapp.Actor, builderapp.TemplateFilter) (builderapp.TemplatePage, error) {
	return builderapp.TemplatePage{}, errors.New("unexpected ListTemplates")
}
func (service *captureBuilderService) CloneTemplate(context.Context, builderapp.Actor, builderapp.CloneTemplateRequest) (builderapp.CloneTemplateResult, error) {
	return builderapp.CloneTemplateResult{}, errors.New("unexpected CloneTemplate")
}

var _ builderapi.Service = (*captureBuilderService)(nil)

func TestPrivateDeploymentMigrationRequiresExplicitEnable(t *testing.T) {
	original := os.Getenv("ALLOW_PRIVATE_DB_MIGRATION")
	t.Cleanup(func() {
		if original == "" {
			os.Unsetenv("ALLOW_PRIVATE_DB_MIGRATION")
			return
		}
		os.Setenv("ALLOW_PRIVATE_DB_MIGRATION", original)
	})
	os.Unsetenv("ALLOW_PRIVATE_DB_MIGRATION")

	request := httptest.NewRequest(http.MethodPost, "/api/private-deployment/migrate", nil)
	response := httptest.NewRecorder()

	handlePrivateDeploymentMigration(response, request)

	if response.Code != http.StatusForbidden {
		t.Fatalf("expected forbidden migration response, got %d", response.Code)
	}
	if !strings.Contains(response.Body.String(), "migration_disabled") {
		t.Fatalf("expected migration_disabled response, got %s", response.Body.String())
	}
}

func TestPrivateDeploymentMigrationUsesVersionedRunner(t *testing.T) {
	withEnabledMigration(t)
	original := runPrivateMigration
	t.Cleanup(func() { runPrivateMigration = original })
	called := false
	runPrivateMigration = func(context.Context) (int, error) {
		called = true
		return len(storage.PrivateAssetSeedPlan().Statements), nil
	}
	request := authorizedMigrationRequest(t)
	response := httptest.NewRecorder()
	handlePrivateDeploymentMigration(response, request)
	if response.Code != http.StatusOK || !called {
		t.Fatalf("expected runner success, code=%d called=%v body=%s", response.Code, called, response.Body.String())
	}
	if !strings.Contains(response.Body.String(), `"version":"012"`) {
		t.Fatalf("expected 012 response, got %s", response.Body.String())
	}
	if !strings.Contains(response.Body.String(), `"migrationPath":"deployments/mysql/012_studio_project_revisions.up.sql"`) || !strings.Contains(response.Body.String(), `"tables":1`) {
		t.Fatalf("expected latest migration response metadata, got %s", response.Body.String())
	}
	wantSeedCount := fmt.Sprintf(`"seedStatements":%d`, len(storage.PrivateAssetSeedPlan().Statements))
	if !strings.Contains(response.Body.String(), wantSeedCount) {
		t.Fatalf("expected real seed count, got %s", response.Body.String())
	}
}

func TestServerUsesLatestBuilderMigrationForApplyAndStartupVerify(t *testing.T) {
	originalUp, originalVerify := runPrivateMigrationsTo, verifyBuilderMigrationsTo
	t.Cleanup(func() { runPrivateMigrationsTo, verifyBuilderMigrationsTo = originalUp, originalVerify })
	var upTarget, verifyTarget string
	runPrivateMigrationsTo = func(_ context.Context, _ *sql.DB, target string) error { upTarget = target; return nil }
	verifyBuilderMigrationsTo = func(_ context.Context, _ *sql.DB, target string) error { verifyTarget = target; return nil }
	if err := applyPrivateMigrations(t.Context(), nil); err != nil {
		t.Fatal(err)
	}
	if err := verifyBuilderMigrations(t.Context(), nil); err != nil {
		t.Fatal(err)
	}
	if upTarget != "012" || verifyTarget != "012" || builderMigrationTarget != "012" {
		t.Fatalf("migration targets apply=%q verify=%q server=%q", upTarget, verifyTarget, builderMigrationTarget)
	}
}

func TestPrivateDeploymentMigrationRequiresSettingsManageBeforeWorkflow(t *testing.T) {
	withEnabledMigration(t)
	original := runPrivateMigration
	t.Cleanup(func() { runPrivateMigration = original })
	called := false
	runPrivateMigration = func(context.Context) (int, error) { called = true; return 0, nil }
	request := httptest.NewRequest(http.MethodPost, "/api/private-deployment/migrate", nil)
	response := httptest.NewRecorder()
	handlePrivateDeploymentMigration(response, request)
	if response.Code != http.StatusUnauthorized || called {
		t.Fatalf("expected unauthenticated request rejected before workflow, code=%d called=%v", response.Code, called)
	}
}

func TestPrivateDeploymentMigrationRejectsSessionWithoutPermission(t *testing.T) {
	withEnabledMigration(t)
	originalAuth, originalRun := authorizePrivateMigration, runPrivateMigration
	t.Cleanup(func() { authorizePrivateMigration, runPrivateMigration = originalAuth, originalRun })
	called := false
	authorizePrivateMigration = func(w http.ResponseWriter, _ *http.Request) bool {
		writeError(w, http.StatusForbidden, "permission_denied", "Required permission: settings.manage")
		return false
	}
	runPrivateMigration = func(context.Context) (int, error) { called = true; return 0, nil }
	response := httptest.NewRecorder()
	handlePrivateDeploymentMigration(response, httptest.NewRequest(http.MethodPost, "/api/private-deployment/migrate", nil))
	if response.Code != http.StatusForbidden || called {
		t.Fatalf("expected permission rejection before workflow, code=%d called=%v", response.Code, called)
	}
}

func TestPrivateDeploymentMigrationMapsStableRunnerErrors(t *testing.T) {
	for _, test := range []struct {
		name   string
		err    error
		status int
		code   string
	}{
		{"checksum", storage.ErrMigrationChecksumMismatch, http.StatusConflict, "migration_checksum_mismatch"},
		{"lock", storage.ErrMigrationLockUnavailable, http.StatusLocked, "migration_lock_unavailable"},
		{"connect", storage.ErrMySQLConnect, http.StatusBadGateway, "mysql_connect_failed"},
		{"seed", fmt.Errorf("commit private asset seed transaction: %w", storage.ErrPrivateAssetSeed), http.StatusInternalServerError, "private_asset_seed_failed"},
		{"runner", errors.New("ddl failed"), http.StatusInternalServerError, "migration_failed"},
	} {
		t.Run(test.name, func(t *testing.T) {
			withEnabledMigration(t)
			original := runPrivateMigration
			t.Cleanup(func() { runPrivateMigration = original })
			runPrivateMigration = func(context.Context) (int, error) { return 0, test.err }
			request := authorizedMigrationRequest(t)
			response := httptest.NewRecorder()
			handlePrivateDeploymentMigration(response, request)
			if response.Code != test.status || !strings.Contains(response.Body.String(), test.code) {
				t.Fatalf("got status=%d body=%s", response.Code, response.Body.String())
			}
			if test.name == "seed" && !strings.Contains(response.Body.String(), "safe to retry") {
				t.Fatalf("seed failure lacks recovery guidance: %s", response.Body.String())
			}
		})
	}
}

func TestPrivateMigrationWorkflowRunsSeedsOnlyAfterRunner(t *testing.T) {
	originalOpen, originalUp, originalSeeds := openPrivateMigrationDatabase, applyPrivateMigrations, applyPrivateSeeds
	t.Cleanup(func() {
		openPrivateMigrationDatabase, applyPrivateMigrations, applyPrivateSeeds = originalOpen, originalUp, originalSeeds
	})
	db, err := sql.Open("mysql", "ignored:ignored@tcp(127.0.0.1:1)/ignored")
	if err != nil {
		t.Fatal(err)
	}
	openPrivateMigrationDatabase = func(context.Context, storage.MySQLConfig) (*sql.DB, error) { return db, nil }
	order := []string{}
	applyPrivateMigrations = func(context.Context, *sql.DB) error { order = append(order, "up"); return nil }
	applyPrivateSeeds = func(context.Context, *sql.DB) (int, error) { order = append(order, "seed"); return 7, nil }
	count, err := defaultPrivateMigrationWorkflow(context.Background())
	if err != nil || count != 7 || strings.Join(order, ",") != "up,seed" {
		t.Fatalf("count=%d order=%v err=%v", count, order, err)
	}

	db2, _ := sql.Open("mysql", "ignored:ignored@tcp(127.0.0.1:1)/ignored")
	openPrivateMigrationDatabase = func(context.Context, storage.MySQLConfig) (*sql.DB, error) { return db2, nil }
	order = nil
	applyPrivateMigrations = func(context.Context, *sql.DB) error { order = append(order, "up"); return errors.New("runner failed") }
	if _, err := defaultPrivateMigrationWorkflow(context.Background()); err == nil || strings.Join(order, ",") != "up" {
		t.Fatalf("seed ran after runner failure: order=%v err=%v", order, err)
	}
}

func TestAuthorizedPrivateMigrationRecordsAudit(t *testing.T) {
	withEnabledMigration(t)
	service := platform.NewService(platform.Config{AdminEmail: "owner@example.com", AdminPassword: "secret"})
	session, err := service.Login(platform.LoginRequest{Email: "owner@example.com", Password: "secret"})
	if err != nil {
		t.Fatal(err)
	}
	restore := setPlatformServiceForTest(service)
	t.Cleanup(restore)
	original := runPrivateMigration
	t.Cleanup(func() { runPrivateMigration = original })
	runPrivateMigration = func(context.Context) (int, error) { return 3, nil }
	request := requestWithApplicationActor(httptest.NewRequest(http.MethodPost, "/api/private-deployment/migrate", nil), session.User.ID, "settings.manage")
	response := httptest.NewRecorder()
	handlePrivateDeploymentMigration(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("migration failed: %s", response.Body.String())
	}
	found := false
	for _, event := range service.AuditEvents() {
		if event.Action == "private_deployment.migrate" && event.Outcome == "success" {
			found = true
		}
	}
	if !found {
		t.Fatal("authorized migration did not record success audit")
	}
}

func authorizedMigrationRequest(t *testing.T) *http.Request {
	t.Helper()
	service := platform.NewService(platform.Config{AdminEmail: "owner@example.com", AdminPassword: "secret"})
	session, err := service.Login(platform.LoginRequest{Email: "owner@example.com", Password: "secret"})
	if err != nil {
		t.Fatal(err)
	}
	restore := setPlatformServiceForTest(service)
	t.Cleanup(restore)
	return requestWithApplicationActor(httptest.NewRequest(http.MethodPost, "/api/private-deployment/migrate", nil), session.User.ID, "settings.manage")
}

func withEnabledMigration(t *testing.T) {
	t.Helper()
	original, ok := os.LookupEnv("ALLOW_PRIVATE_DB_MIGRATION")
	t.Cleanup(func() {
		if ok {
			_ = os.Setenv("ALLOW_PRIVATE_DB_MIGRATION", original)
		} else {
			_ = os.Unsetenv("ALLOW_PRIVATE_DB_MIGRATION")
		}
	})
	_ = os.Setenv("ALLOW_PRIVATE_DB_MIGRATION", "true")
}

func TestGeneratePersistsProjectBlueprintAndArtifacts(t *testing.T) {
	restore := resetProjectsForTest()
	t.Cleanup(restore)

	generateRequest := httptest.NewRequest(http.MethodPost, "/api/projects/generate", strings.NewReader(`{"name":"customer-portal","template":"enterprise-portal","frontend":"vue","backend":"go"}`))
	generateResponse := httptest.NewRecorder()

	handleGenerate(generateResponse, generateRequest)

	if generateResponse.Code != http.StatusOK {
		t.Fatalf("expected ok generate response, got %d: %s", generateResponse.Code, generateResponse.Body.String())
	}
	var blueprint struct {
		ID string `json:"id"`
	}
	if err := json.NewDecoder(generateResponse.Body).Decode(&blueprint); err != nil {
		t.Fatalf("decode blueprint: %v", err)
	}

	projectsRequest := httptest.NewRequest(http.MethodGet, "/api/projects", nil)
	projectsResponse := httptest.NewRecorder()
	handleProjects(projectsResponse, projectsRequest)

	if projectsResponse.Code != http.StatusOK {
		t.Fatalf("expected ok projects response, got %d", projectsResponse.Code)
	}
	var projects []projectRecord
	if err := json.NewDecoder(projectsResponse.Body).Decode(&projects); err != nil {
		t.Fatalf("decode projects: %v", err)
	}
	if len(projects) != 1 || projects[0].ID != blueprint.ID {
		t.Fatalf("expected persisted generated project, got %+v", projects)
	}

	blueprintRequest := httptest.NewRequest(http.MethodGet, "/api/projects/"+blueprint.ID+"/blueprint", nil)
	blueprintRequest.SetPathValue("id", blueprint.ID)
	blueprintResponse := httptest.NewRecorder()
	handleProjectBlueprint(blueprintResponse, blueprintRequest)

	if blueprintResponse.Code != http.StatusOK {
		t.Fatalf("expected ok blueprint response, got %d", blueprintResponse.Code)
	}

	artifactsRequest := httptest.NewRequest(http.MethodGet, "/api/projects/"+blueprint.ID+"/artifacts", nil)
	artifactsRequest.SetPathValue("id", blueprint.ID)
	artifactsResponse := httptest.NewRecorder()
	handleProjectArtifacts(artifactsResponse, artifactsRequest)

	if artifactsResponse.Code != http.StatusOK {
		t.Fatalf("expected ok artifacts response, got %d", artifactsResponse.Code)
	}
	var artifacts projectArtifactsResponse
	if err := json.NewDecoder(artifactsResponse.Body).Decode(&artifacts); err != nil {
		t.Fatalf("decode artifacts: %v", err)
	}
	if artifacts.ProjectID != blueprint.ID || artifacts.FileCount == 0 {
		t.Fatalf("expected artifact summary for generated project, got %+v", artifacts)
	}
}

func TestProjectPreviewCreatesSessionAndLog(t *testing.T) {
	restoreProjects := resetProjectsForTest()
	t.Cleanup(restoreProjects)
	runtime := &serverRecordingRuntime{}
	restorePreview := resetPreviewWorkerForTest(t.TempDir(), runtime)
	t.Cleanup(restorePreview)

	generateRequest := httptest.NewRequest(http.MethodPost, "/api/projects/generate", strings.NewReader(`{"name":"preview-app","template":"tool-site","frontend":"vue","backend":"go"}`))
	generateResponse := httptest.NewRecorder()
	handleGenerate(generateResponse, generateRequest)
	if generateResponse.Code != http.StatusOK {
		t.Fatalf("expected ok generate response, got %d: %s", generateResponse.Code, generateResponse.Body.String())
	}

	previewRequest := httptest.NewRequest(http.MethodPost, "/api/projects/preview-app/preview", nil)
	previewRequest.SetPathValue("id", "preview-app")
	previewResponse := httptest.NewRecorder()
	handleProjectPreview(previewResponse, previewRequest)

	if previewResponse.Code != http.StatusOK {
		t.Fatalf("expected ok preview response, got %d: %s", previewResponse.Code, previewResponse.Body.String())
	}
	var session previewSessionResponse
	if err := json.NewDecoder(previewResponse.Body).Decode(&session); err != nil {
		t.Fatalf("decode preview session: %v", err)
	}
	if session.ID == "" || session.ProjectID != "preview-app" || session.URL == "" {
		t.Fatalf("unexpected preview session: %+v", session)
	}
	if session.PID != 777 || session.Port != 49000 {
		t.Fatalf("expected runtime metadata, got %+v", session)
	}

	logRequest := httptest.NewRequest(http.MethodGet, "/api/jobs/"+session.ID+"/logs", nil)
	logRequest.SetPathValue("id", session.ID)
	logResponse := httptest.NewRecorder()
	handleJobLogs(logResponse, logRequest)

	if logResponse.Code != http.StatusOK {
		t.Fatalf("expected ok log response, got %d", logResponse.Code)
	}
	if !strings.Contains(logResponse.Body.String(), "preview session started") {
		t.Fatalf("expected preview logs, got %q", logResponse.Body.String())
	}

	stopRequest := httptest.NewRequest(http.MethodPost, "/api/preview-sessions/"+session.ID+"/stop", nil)
	stopRequest.SetPathValue("id", session.ID)
	stopResponse := httptest.NewRecorder()
	handleStopPreviewSession(stopResponse, stopRequest)

	if stopResponse.Code != http.StatusOK {
		t.Fatalf("expected ok stop response, got %d", stopResponse.Code)
	}
	if runtime.stopCount != 1 {
		t.Fatalf("expected runtime stop, got %d", runtime.stopCount)
	}
}

func TestProjectDeploymentCreatesRunAndLog(t *testing.T) {
	restoreProjects := resetProjectsForTest()
	t.Cleanup(restoreProjects)
	runtime := &serverRecordingRuntime{}
	restoreDeployment := resetDeploymentWorkerForTest(t.TempDir(), runtime)
	t.Cleanup(restoreDeployment)

	generateRequest := httptest.NewRequest(http.MethodPost, "/api/projects/generate", strings.NewReader(`{"name":"deploy-api","template":"tool-site","frontend":"vue","backend":"go"}`))
	generateResponse := httptest.NewRecorder()
	handleGenerate(generateResponse, generateRequest)
	if generateResponse.Code != http.StatusOK {
		t.Fatalf("expected ok generate response, got %d: %s", generateResponse.Code, generateResponse.Body.String())
	}

	targetsRequest := httptest.NewRequest(http.MethodGet, "/api/deploy-targets", nil)
	targetsResponse := httptest.NewRecorder()
	handleDeployTargets(targetsResponse, targetsRequest)
	if targetsResponse.Code != http.StatusOK {
		t.Fatalf("expected ok targets response, got %d", targetsResponse.Code)
	}
	var targets []worker.DeployTarget
	if err := json.NewDecoder(targetsResponse.Body).Decode(&targets); err != nil {
		t.Fatalf("decode targets: %v", err)
	}
	if len(targets) == 0 || targets[0].ID != "local-static" {
		t.Fatalf("expected local static target, got %+v", targets)
	}

	deployRequest := httptest.NewRequest(http.MethodPost, "/api/projects/deploy-api/deployments", strings.NewReader(`{"targetId":"local-static"}`))
	deployRequest.SetPathValue("id", "deploy-api")
	deployResponse := httptest.NewRecorder()
	handleProjectDeployment(deployResponse, deployRequest)

	if deployResponse.Code != http.StatusOK {
		t.Fatalf("expected ok deployment response, got %d: %s", deployResponse.Code, deployResponse.Body.String())
	}
	var run worker.DeploymentRun
	if err := json.NewDecoder(deployResponse.Body).Decode(&run); err != nil {
		t.Fatalf("decode deployment run: %v", err)
	}
	if run.ID == "" || run.ProjectID != "deploy-api" || run.TargetID != "local-static" || run.URL == "" {
		t.Fatalf("unexpected deployment run: %+v", run)
	}

	logRequest := httptest.NewRequest(http.MethodGet, "/api/jobs/"+run.ID+"/logs", nil)
	logRequest.SetPathValue("id", run.ID)
	logResponse := httptest.NewRecorder()
	handleJobLogs(logResponse, logRequest)
	if logResponse.Code != http.StatusOK {
		t.Fatalf("expected ok deployment log response, got %d: %s", logResponse.Code, logResponse.Body.String())
	}
	if !strings.Contains(logResponse.Body.String(), "deployment run started") {
		t.Fatalf("expected deployment logs, got %q", logResponse.Body.String())
	}

	stopRequest := httptest.NewRequest(http.MethodPost, "/api/deployment-runs/"+run.ID+"/stop", nil)
	stopRequest.SetPathValue("id", run.ID)
	stopResponse := httptest.NewRecorder()
	handleStopDeploymentRun(stopResponse, stopRequest)
	if stopResponse.Code != http.StatusOK {
		t.Fatalf("expected ok stop deployment response, got %d", stopResponse.Code)
	}
	if runtime.stopCount != 1 {
		t.Fatalf("expected deployment runtime stop, got %d", runtime.stopCount)
	}
}

type serverRecordingRuntime struct {
	stopCount int
}

func (runtime *serverRecordingRuntime) Start(_ context.Context, _ string, _ string) (worker.RuntimeProcess, error) {
	return worker.RuntimeProcess{
		Runtime: "server-test-runtime",
		PID:     777,
		Port:    49000,
		URL:     "http://127.0.0.1:49000",
		Command: []string{"server-test-preview"},
	}, nil
}

func (runtime *serverRecordingRuntime) Stop(_ context.Context, _ worker.RuntimeProcess) error {
	runtime.stopCount++
	return nil
}

func TestPersistentAuthDisablesLegacyBearerRoutesAndReservesExchange(t *testing.T) {
	persistent := &serverTestAuthHandler{actor: authn.NewApplicationActor("user-1", "session-1", authn.RoleSnapshot{ID: "role", Name: "creator"}, nil)}
	handler := newServerHTTPHandler(testLogger(), builderRuntime{handler: disabledBuilderHandler(), authHandler: persistent})
	login := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(`{"email":"owner@example.com","password":"secret"}`))
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, login)
	if response.Code != http.StatusUnauthorized || persistent.calls != 0 {
		t.Fatalf("legacy login status=%d persistent=%d body=%s", response.Code, persistent.calls, response.Body)
	}
	for _, path := range []string{"/api/login", "/api/auth/password", "/api/auth/session", "/api/auth/logout"} {
		method := http.MethodPost
		if path == "/api/auth/session" {
			method = http.MethodGet
		}
		request := httptest.NewRequest(method, path, nil)
		response = httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if response.Code != http.StatusAccepted {
			t.Fatalf("path=%s status=%d", path, response.Code)
		}
	}
	exchange := httptest.NewRequest(http.MethodPost, "/api/auth/exchange", nil)
	exchange.Header.Set("Authorization", "Bearer legacy-token")
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, exchange)
	if response.Code != http.StatusAccepted {
		t.Fatalf("exchange status=%d body=%s", response.Code, response.Body.String())
	}
	business := httptest.NewRequest(http.MethodGet, "/api/projects", nil)
	business.Header.Set("Authorization", "Bearer legacy-token")
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, business)
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("legacy bearer business status=%d", response.Code)
	}
	if persistent.calls != 5 {
		t.Fatalf("persistent calls=%d", persistent.calls)
	}
}

func TestAuditEventsRequireAuditPermission(t *testing.T) {
	service := platform.NewService(platform.Config{
		AdminEmail:    "owner@example.com",
		AdminPassword: "secret",
	})
	session, err := service.Login(platform.LoginRequest{
		Email:    "owner@example.com",
		Password: "secret",
	})
	if err != nil {
		t.Fatalf("Login returned error: %v", err)
	}
	restore := setPlatformServiceForTest(service)
	t.Cleanup(restore)

	request := httptest.NewRequest(http.MethodGet, "/api/audit-events", nil)
	request = requestWithApplicationActor(request, session.User.ID, "audit.read")
	response := httptest.NewRecorder()

	handleAuditEvents(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected ok audit response, got %d: %s", response.Code, response.Body.String())
	}
	if !strings.Contains(response.Body.String(), "auth.login") {
		t.Fatalf("expected login audit event, got %s", response.Body.String())
	}
}

func TestServerGovernanceRoutesUseTheSameCookieContextActor(t *testing.T) {
	service := platform.NewService(platform.Config{AdminEmail: "owner@example.com", AdminPassword: "secret"})
	restore := setPlatformServiceForTest(service)
	t.Cleanup(restore)
	authHandler := &serverTestAuthHandler{actor: authn.NewApplicationActor("admin-user", "session-admin", authn.RoleSnapshot{ID: "admin", Name: "admin"}, permissionSnapshots("users.manage", "roles.manage", "audit.read"))}
	handler := newServerHTTPHandler(testLogger(), builderRuntime{handler: disabledBuilderHandler(), authHandler: authHandler})
	for _, path := range []string{"/api/users", "/api/roles", "/api/audit-events"} {
		request := httptest.NewRequest(http.MethodGet, path, nil)
		request.AddCookie(&http.Cookie{Name: authSessionCookieName, Value: "cookie-secret"})
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if response.Code != http.StatusOK {
			t.Fatalf("path=%s status=%d body=%s", path, response.Code, response.Body.String())
		}
	}

	request := httptest.NewRequest(http.MethodGet, "/api/users", nil)
	request.Header.Set("Authorization", "Bearer legacy-token")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("legacy bearer governance status=%d", response.Code)
	}

	limited := &serverTestAuthHandler{actor: authn.NewApplicationActor("limited-user", "session-limited", authn.RoleSnapshot{ID: "creator", Name: "creator"}, nil)}
	handler = newServerHTTPHandler(testLogger(), builderRuntime{handler: disabledBuilderHandler(), authHandler: limited})
	request = httptest.NewRequest(http.MethodGet, "/api/users", nil)
	request.AddCookie(&http.Cookie{Name: authSessionCookieName, Value: "cookie-secret"})
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusForbidden {
		t.Fatalf("permission status=%d body=%s", response.Code, response.Body.String())
	}
}

func TestPackageQualityGateBlocksFailedChecks(t *testing.T) {
	restore := resetProjectsForTest()
	t.Cleanup(restore)

	body := `{"name":"gate-app","template":"tool-site","variables":{"brand.name":"$M{unresolved.deep}"}}`
	request := httptest.NewRequest(http.MethodPost, "/api/projects/package", strings.NewReader(body))
	response := httptest.NewRecorder()
	handlePackage(response, request)

	if response.Code != http.StatusConflict {
		t.Fatalf("expected 409 quality gate, got %d: %s", response.Code, response.Body.String())
	}
	var payload struct {
		Error  string `json:"error"`
		Checks []struct {
			ID     string `json:"id"`
			Status string `json:"status"`
		} `json:"checks"`
	}
	if err := json.NewDecoder(response.Body).Decode(&payload); err != nil {
		t.Fatalf("decode quality gate body: %v", err)
	}
	if payload.Error != "quality_gate" {
		t.Fatalf("expected quality_gate error, got %+v", payload)
	}
	foundFail := false
	for _, check := range payload.Checks {
		if check.ID == "macro-render" && check.Status == "fail" {
			foundFail = true
		}
	}
	if !foundFail {
		t.Fatalf("expected macro-render fail check in payload, got %+v", payload.Checks)
	}
}

func TestPackageQualityGateForceBypasses(t *testing.T) {
	restore := resetProjectsForTest()
	t.Cleanup(restore)

	body := `{"name":"gate-app","template":"tool-site","force":true,"variables":{"brand.name":"$M{unresolved.deep}"}}`
	request := httptest.NewRequest(http.MethodPost, "/api/projects/package", strings.NewReader(body))
	response := httptest.NewRecorder()
	handlePackage(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected forced package to succeed, got %d: %s", response.Code, response.Body.String())
	}
	if contentType := response.Header().Get("Content-Type"); contentType != "application/zip" {
		t.Fatalf("expected zip response, got %q", contentType)
	}
}

func TestWriteQualityGateBlocksFailedChecks(t *testing.T) {
	restore := resetProjectsForTest()
	t.Cleanup(restore)
	t.Chdir(t.TempDir())

	body := `{"name":"gate-app","template":"tool-site","variables":{"brand.name":"$M{unresolved.deep}"}}`
	request := httptest.NewRequest(http.MethodPost, "/api/projects/write", strings.NewReader(body))
	response := httptest.NewRecorder()
	handleWriteProject(response, request)

	if response.Code != http.StatusConflict {
		t.Fatalf("expected 409 quality gate, got %d: %s", response.Code, response.Body.String())
	}
	var payload struct {
		Error string `json:"error"`
	}
	if err := json.NewDecoder(response.Body).Decode(&payload); err != nil {
		t.Fatalf("decode quality gate body: %v", err)
	}
	if payload.Error != "quality_gate" {
		t.Fatalf("expected quality_gate error, got %+v", payload)
	}
	if _, err := os.Stat("generated/gate-app"); !os.IsNotExist(err) {
		t.Fatalf("expected no project directory written, got %v", err)
	}
}

func TestWriteQualityGateForceWritesProject(t *testing.T) {
	restore := resetProjectsForTest()
	t.Cleanup(restore)
	t.Chdir(t.TempDir())

	body := `{"name":"gate-app","template":"tool-site","force":true,"variables":{"brand.name":"$M{unresolved.deep}"}}`
	request := httptest.NewRequest(http.MethodPost, "/api/projects/write", strings.NewReader(body))
	response := httptest.NewRecorder()
	handleWriteProject(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected forced write to succeed, got %d: %s", response.Code, response.Body.String())
	}
	if _, err := os.Stat("generated/gate-app/README.md"); err != nil {
		t.Fatalf("expected written project files, got %v", err)
	}
}

func TestGenerateKeepsQualityChecksInformational(t *testing.T) {
	restore := resetProjectsForTest()
	t.Cleanup(restore)

	body := `{"name":"gate-app","template":"tool-site","variables":{"brand.name":"$M{unresolved.deep}"}}`
	request := httptest.NewRequest(http.MethodPost, "/api/projects/generate", strings.NewReader(body))
	response := httptest.NewRecorder()
	handleGenerate(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected generate to stay informational, got %d: %s", response.Code, response.Body.String())
	}
	var blueprint struct {
		Quality []struct {
			ID     string `json:"id"`
			Status string `json:"status"`
		} `json:"quality"`
	}
	if err := json.NewDecoder(response.Body).Decode(&blueprint); err != nil {
		t.Fatalf("decode blueprint: %v", err)
	}
	foundFail := false
	for _, check := range blueprint.Quality {
		if check.ID == "macro-render" && check.Status == "fail" {
			foundFail = true
		}
	}
	if !foundFail {
		t.Fatalf("expected generate response to carry the fail check, got %+v", blueprint.Quality)
	}
}

func TestScanTemplateDirectoryMode(t *testing.T) {
	root := t.TempDir()
	manifest := `{
  "id": "fixture-site",
  "requiredVariables": ["brand.name"],
  "optionalVariables": ["brand.headline"]
}`
	for rel, content := range map[string]string{
		"fixture-site/manifest.json":     manifest,
		"fixture-site/source/index.html": "<title>$M{brand.name}</title>$M{unknown.var}",
		"fixture-site/source/src/app.ts": "export const h = \"$M{brand.headline}\"\n",
	} {
		path := filepath.Join(root, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("TEMPLATES_DIR", root)

	request := httptest.NewRequest(http.MethodPost, "/api/templates/scan", strings.NewReader(`{"templateId":"fixture-site"}`))
	response := httptest.NewRecorder()
	handleScanTemplate(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("expected ok scan response, got %d: %s", response.Code, response.Body.String())
	}
	var report struct {
		Source           string   `json:"source"`
		Variables        []string `json:"variables"`
		MissingVariables []string `json:"missingVariables"`
		ExtraVariables   []string `json:"extraVariables"`
		Coverage         int      `json:"coverage"`
		ScannedFiles     int      `json:"scannedFiles"`
	}
	if err := json.NewDecoder(response.Body).Decode(&report); err != nil {
		t.Fatalf("decode scan report: %v", err)
	}
	if report.Source != "directory" || report.ScannedFiles != 2 {
		t.Fatalf("expected directory scan of 2 files, got %+v", report)
	}
	if report.Coverage != 100 || len(report.MissingVariables) != 0 {
		t.Fatalf("expected full coverage, got %+v", report)
	}
	if len(report.ExtraVariables) != 1 || report.ExtraVariables[0] != "unknown.var" {
		t.Fatalf("expected unknown.var extra, got %+v", report.ExtraVariables)
	}
	if len(report.Variables) != 3 {
		t.Fatalf("expected three scanned variables, got %+v", report.Variables)
	}
}

func TestScanTemplateContentModeStillWorks(t *testing.T) {
	request := httptest.NewRequest(http.MethodPost, "/api/templates/scan", strings.NewReader(`{"templateId":"official-site","content":"$M{brand.name} $M{brand.headline}"}`))
	response := httptest.NewRecorder()
	handleScanTemplate(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("expected ok scan response, got %d: %s", response.Code, response.Body.String())
	}
	var report struct {
		Source           string   `json:"source"`
		MissingVariables []string `json:"missingVariables"`
		Coverage         int      `json:"coverage"`
	}
	if err := json.NewDecoder(response.Body).Decode(&report); err != nil {
		t.Fatalf("decode scan report: %v", err)
	}
	if report.Source != "content" {
		t.Fatalf("expected content mode, got %+v", report)
	}
	if report.Coverage != 40 || len(report.MissingVariables) != 3 {
		t.Fatalf("expected catalog-based coverage for content mode, got %+v", report)
	}
}

func TestOfficialCaseDownloadMatchesConfiguredSite(t *testing.T) {
	req := generator.ProjectRequest{Name: "studio-case", Template: "official-site", ThemeIDs: []string{"sage", "rose"}, Variables: map[string]string{
		"brand.name": "YK & Studio", "case.title": "A < B", "brand.primaryCta": "Read the case", "brand.primaryHref": "/cases", "brand.contactEmail": "studio@example.test",
	}}
	bp, err := generator.Generate(req)
	if err != nil {
		t.Fatal(err)
	}
	payload, err := zipBlueprint(bp)
	if err != nil {
		t.Fatal(err)
	}
	reader, err := zip.NewReader(bytes.NewReader(payload), int64(len(payload)))
	if err != nil {
		t.Fatal(err)
	}
	read := func(name string) string {
		t.Helper()
		f, err := reader.Open(bp.ID + "/frontend/" + name)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		data, err := io.ReadAll(f)
		if err != nil {
			t.Fatal(err)
		}
		return string(data)
	}
	if html := read("cases/index.html"); !strings.Contains(html, "A &lt; B · YK &amp; Studio") {
		t.Fatal("Missing static case metadata")
	}
	var settings struct {
		Values map[string]string
		Themes []struct{ ID string }
	}
	raw := strings.TrimSuffix(strings.TrimSpace(strings.TrimPrefix(read("public/site-settings.js"), "window.siteSettings = ")), ";")
	if err := json.Unmarshal([]byte(raw), &settings); err != nil {
		t.Fatal(err)
	}
	for key, value := range req.Variables {
		if settings.Values[key] != value {
			t.Errorf("Settings mismatch for %s", key)
		}
	}
	css := read("src/theme/generated-tokens.css")
	if len(settings.Themes) != 2 {
		t.Fatalf("Got %d themes", len(settings.Themes))
	}
	for i, theme := range settings.Themes {
		selector := ".theme-" + theme.ID
		if i == 0 {
			selector = ":root"
		}
		if theme.ID != req.ThemeIDs[i] || !strings.Contains(css, selector+" {") {
			t.Errorf("Missing selected theme %s", theme.ID)
		}
	}
}

func (*captureBuilderService) ListSiteProjects(context.Context, builderapp.Actor, builderapp.PageRequest) (builderapp.SiteProjectPage, error) {
	return builderapp.SiteProjectPage{}, builderapp.ErrInvalidArgument
}
