package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"yk-web-generator/backend/internal/platform"
	"yk-web-generator/backend/internal/storage"
	"yk-web-generator/backend/internal/worker"
)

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
	runPrivateMigration = func(context.Context) (int, error) { called = true; return 42, nil }
	request := authorizedMigrationRequest(t)
	response := httptest.NewRecorder()
	handlePrivateDeploymentMigration(response, request)
	if response.Code != http.StatusOK || !called {
		t.Fatalf("expected runner success, code=%d called=%v body=%s", response.Code, called, response.Body.String())
	}
	if !strings.Contains(response.Body.String(), `"version":"002"`) {
		t.Fatalf("expected 002 response, got %s", response.Body.String())
	}
	if !strings.Contains(response.Body.String(), `"migrationPath":"deployments/mysql/002_builder_persistence.up.sql"`) || !strings.Contains(response.Body.String(), `"tables":8`) {
		t.Fatalf("expected backward-compatible migration response metadata, got %s", response.Body.String())
	}
	if !strings.Contains(response.Body.String(), `"seedStatements":42`) {
		t.Fatalf("expected real seed count, got %s", response.Body.String())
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
	request := httptest.NewRequest(http.MethodPost, "/api/private-deployment/migrate", nil)
	request.Header.Set("Authorization", "Bearer "+session.Token)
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
	request := httptest.NewRequest(http.MethodPost, "/api/private-deployment/migrate", nil)
	request.Header.Set("Authorization", "Bearer "+session.Token)
	return request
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

	generateRequest := httptest.NewRequest(http.MethodPost, "/api/projects/generate", strings.NewReader(`{"name":"preview-app","template":"official-site","frontend":"vue","backend":"go"}`))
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

	generateRequest := httptest.NewRequest(http.MethodPost, "/api/projects/generate", strings.NewReader(`{"name":"deploy-api","template":"official-site","frontend":"vue","backend":"go"}`))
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

func TestAuthLoginReturnsPlatformSession(t *testing.T) {
	restore := setPlatformServiceForTest(platform.NewService(platform.Config{
		AdminEmail:    "owner@example.com",
		AdminName:     "Owner",
		AdminPassword: "secret",
	}))
	t.Cleanup(restore)

	request := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(`{"email":"owner@example.com","password":"secret"}`))
	response := httptest.NewRecorder()

	handleAuthLogin(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected ok login response, got %d: %s", response.Code, response.Body.String())
	}
	var session platform.Session
	if err := json.NewDecoder(response.Body).Decode(&session); err != nil {
		t.Fatalf("decode session: %v", err)
	}
	if session.Token == "" || session.User.Email != "owner@example.com" {
		t.Fatalf("unexpected session response: %+v", session)
	}
}

func TestAuthMeRequiresBearerToken(t *testing.T) {
	restore := setPlatformServiceForTest(platform.NewService(platform.Config{
		AdminEmail:    "owner@example.com",
		AdminPassword: "secret",
	}))
	t.Cleanup(restore)

	request := httptest.NewRequest(http.MethodGet, "/api/auth/me", nil)
	response := httptest.NewRecorder()

	handleAuthMe(response, request)

	if response.Code != http.StatusUnauthorized {
		t.Fatalf("expected unauthorized response, got %d", response.Code)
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
	request.Header.Set("Authorization", "Bearer "+session.Token)
	response := httptest.NewRecorder()

	handleAuditEvents(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("expected ok audit response, got %d: %s", response.Code, response.Body.String())
	}
	if !strings.Contains(response.Body.String(), "auth.login") {
		t.Fatalf("expected login audit event, got %s", response.Body.String())
	}
}
