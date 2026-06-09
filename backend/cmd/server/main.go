package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"yk-web-generator/backend/internal/generator"
	"yk-web-generator/backend/internal/platform"
	"yk-web-generator/backend/internal/storage"
	"yk-web-generator/backend/internal/worker"
)

type generationRecord struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Template  string    `json:"template"`
	Mode      string    `json:"mode"`
	Status    string    `json:"status"`
	FileCount int       `json:"fileCount"`
	CreatedAt time.Time `json:"createdAt"`
}

type projectRecord struct {
	ID                string    `json:"id"`
	Name              string    `json:"name"`
	Description       string    `json:"description"`
	TemplateID        string    `json:"templateId"`
	TemplateLabel     string    `json:"templateLabel"`
	IndustryPackID    string    `json:"industryPackId"`
	IndustryPackLabel string    `json:"industryPackLabel"`
	Frontend          string    `json:"frontend"`
	Backend           string    `json:"backend"`
	Status            string    `json:"status"`
	FileCount         int       `json:"fileCount"`
	Presets           []string  `json:"presets"`
	Themes            []string  `json:"themes"`
	CreatedAt         time.Time `json:"createdAt"`
	UpdatedAt         time.Time `json:"updatedAt"`
}

type artifactFile struct {
	Path    string `json:"path"`
	Purpose string `json:"purpose"`
}

type projectArtifactsResponse struct {
	ProjectID string         `json:"projectId"`
	ZipName   string         `json:"zipName"`
	FileCount int            `json:"fileCount"`
	Files     []artifactFile `json:"files"`
}

type previewSessionResponse struct {
	ID           string    `json:"id"`
	ProjectID    string    `json:"projectId"`
	Status       string    `json:"status"`
	URL          string    `json:"url"`
	Runtime      string    `json:"runtime"`
	PID          int       `json:"pid"`
	Port         int       `json:"port"`
	Command      []string  `json:"command"`
	WorkspaceDir string    `json:"workspaceDir"`
	LogPath      string    `json:"logPath"`
	FileCount    int       `json:"fileCount"`
	CreatedAt    time.Time `json:"createdAt"`
	ExpiresAt    time.Time `json:"expiresAt"`
}

type scanTemplateRequest struct {
	TemplateID string `json:"templateId"`
	Content    string `json:"content"`
}

type deploymentRunRequest struct {
	TargetID string `json:"targetId"`
}

var (
	recordsMu         sync.Mutex
	generationRecords []generationRecord
	projectsMu        sync.Mutex
	projectRecords    []projectRecord
	projectBlueprints map[string]generator.Blueprint
	platformMu        sync.Mutex
	platformService   *platform.Service
	previewMu         sync.Mutex
	previewWorker     *worker.PreviewWorker
	deploymentMu      sync.Mutex
	deploymentWorker  *worker.DeploymentWorker
)

func main() {
	logger := slog.New(slog.NewTextHandler(os.Stdout, nil))
	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/health", handleHealth)
	mux.HandleFunc("POST /api/auth/login", handleAuthLogin)
	mux.HandleFunc("GET /api/auth/me", handleAuthMe)
	mux.HandleFunc("POST /api/auth/logout", handleAuthLogout)
	mux.HandleFunc("GET /api/users", handleUsers)
	mux.HandleFunc("GET /api/roles", handleRoles)
	mux.HandleFunc("GET /api/audit-events", handleAuditEvents)
	mux.HandleFunc("GET /api/stacks", handleStacks)
	mux.HandleFunc("GET /api/generations", handleGenerationRecords)
	mux.HandleFunc("GET /api/projects", handleProjects)
	mux.HandleFunc("GET /api/projects/{id}/blueprint", handleProjectBlueprint)
	mux.HandleFunc("GET /api/projects/{id}/artifacts", handleProjectArtifacts)
	mux.HandleFunc("POST /api/projects/{id}/preview", handleProjectPreview)
	mux.HandleFunc("POST /api/projects/{id}/deployments", handleProjectDeployment)
	mux.HandleFunc("GET /api/preview-sessions/{id}/preview", handlePreviewSessionHTML)
	mux.HandleFunc("POST /api/preview-sessions/{id}/stop", handleStopPreviewSession)
	mux.HandleFunc("GET /api/deploy-targets", handleDeployTargets)
	mux.HandleFunc("GET /api/deployment-runs", handleDeploymentRuns)
	mux.HandleFunc("POST /api/deployment-runs/{id}/stop", handleStopDeploymentRun)
	mux.HandleFunc("GET /api/jobs/{id}/logs", handleJobLogs)
	mux.HandleFunc("GET /api/template-families", handleTemplateFamilies)
	mux.HandleFunc("GET /api/templates", handleTemplates)
	mux.HandleFunc("GET /api/templates/{id}/versions", handleTemplateVersions)
	mux.HandleFunc("GET /api/industry-packs", handleIndustryPacks)
	mux.HandleFunc("GET /api/private-deployment/schema", handlePrivateDeploymentSchema)
	mux.HandleFunc("POST /api/private-deployment/migrate", handlePrivateDeploymentMigration)
	mux.HandleFunc("POST /api/templates/scan", handleScanTemplate)
	mux.HandleFunc("POST /api/projects/generate", handleGenerate)
	mux.HandleFunc("POST /api/projects/package", handlePackage)
	mux.HandleFunc("POST /api/projects/write", handleWriteProject)

	handler := requestLog(logger, cors(mux))
	server := &http.Server{
		Addr:              ":" + port(),
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
	}

	logger.Info("api server listening", "addr", server.Addr)
	if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		logger.Error("server stopped", "error", err)
		os.Exit(1)
	}
}

func handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{
		"status": "ok",
		"time":   time.Now().Format(time.RFC3339),
	})
}

func port() string {
	value := strings.TrimSpace(os.Getenv("PORT"))
	if value == "" {
		return "8090"
	}
	return value
}

func handleStacks(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, generator.StackCatalog())
}

func handleTemplateFamilies(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, generator.TemplateFamilies())
}

func handleTemplates(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, generator.Templates())
}

func handleTemplateVersions(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, generator.TemplateVersions(r.PathValue("id")))
}

func handleIndustryPacks(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, generator.IndustryPacks())
}

func handlePrivateDeploymentSchema(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, generator.AssetSchema())
}

func handlePrivateDeploymentMigration(w http.ResponseWriter, r *http.Request) {
	if strings.ToLower(strings.TrimSpace(os.Getenv("ALLOW_PRIVATE_DB_MIGRATION"))) != "true" {
		writeError(w, http.StatusForbidden, "migration_disabled", "Set ALLOW_PRIVATE_DB_MIGRATION=true before running private deployment migrations.")
		return
	}

	config := storage.MySQLConfigFromEnv(os.Getenv)
	db, err := storage.OpenMySQL(r.Context(), config)
	if err != nil {
		writeError(w, http.StatusBadGateway, "mysql_connect_failed", err.Error())
		return
	}
	defer db.Close()

	plan := storage.PrivateAssetMigrationPlan()
	if err := storage.RunPrivateAssetMigration(r.Context(), db, plan); err != nil {
		recordRequestAudit(r, "private_deployment.migrate", "migration", plan.Schema.Version, "failure", map[string]string{
			"error": err.Error(),
		})
		writeError(w, http.StatusInternalServerError, "migration_failed", err.Error())
		return
	}

	recordRequestAudit(r, "private_deployment.migrate", "migration", plan.Schema.Version, "success", map[string]string{
		"tables":         strconv.Itoa(len(plan.Schema.Tables)),
		"seedStatements": strconv.Itoa(len(plan.SeedStatements)),
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"engine":         plan.Schema.Engine,
		"version":        plan.Schema.Version,
		"migrationPath":  plan.Schema.MigrationPath,
		"tables":         len(plan.Schema.Tables),
		"seedStatements": len(plan.SeedStatements),
	})
}

func handleGenerate(w http.ResponseWriter, r *http.Request) {
	var req generator.ProjectRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", "Request body must be valid JSON.")
		return
	}

	blueprint, err := generator.Generate(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}

	addGenerationRecord(blueprint, "generate", "completed")
	saveProjectBlueprint(blueprint, "generated")
	recordRequestAudit(r, "projects.generate", "project", blueprint.ID, "success", map[string]string{
		"name":     blueprint.Name,
		"template": blueprint.Template.ID,
	})
	writeJSON(w, http.StatusOK, blueprint)
}

func handleGenerationRecords(w http.ResponseWriter, _ *http.Request) {
	recordsMu.Lock()
	defer recordsMu.Unlock()

	records := append([]generationRecord(nil), generationRecords...)
	writeJSON(w, http.StatusOK, records)
}

func handleProjects(w http.ResponseWriter, _ *http.Request) {
	projectsMu.Lock()
	defer projectsMu.Unlock()

	records := append([]projectRecord(nil), projectRecords...)
	writeJSON(w, http.StatusOK, records)
}

func handleProjectBlueprint(w http.ResponseWriter, r *http.Request) {
	blueprint, ok := findProjectBlueprint(r.PathValue("id"))
	if !ok {
		writeError(w, http.StatusNotFound, "project_not_found", "Project blueprint was not found.")
		return
	}
	writeJSON(w, http.StatusOK, blueprint)
}

func handleProjectArtifacts(w http.ResponseWriter, r *http.Request) {
	blueprint, ok := findProjectBlueprint(r.PathValue("id"))
	if !ok {
		writeError(w, http.StatusNotFound, "project_not_found", "Project artifacts were not found.")
		return
	}

	files := make([]artifactFile, 0, len(blueprint.Files))
	for _, file := range blueprint.Files {
		files = append(files, artifactFile{
			Path:    file.Path,
			Purpose: file.Purpose,
		})
	}
	writeJSON(w, http.StatusOK, projectArtifactsResponse{
		ProjectID: blueprint.ID,
		ZipName:   blueprint.Delivery.ZipName,
		FileCount: len(blueprint.Files),
		Files:     files,
	})
}

func handleProjectPreview(w http.ResponseWriter, r *http.Request) {
	blueprint, ok := findProjectBlueprint(r.PathValue("id"))
	if !ok {
		writeError(w, http.StatusNotFound, "project_not_found", "Project blueprint was not found.")
		return
	}

	session, err := currentPreviewWorker().StartPreview(r.Context(), blueprint)
	if err != nil {
		recordRequestAudit(r, "projects.preview", "project", blueprint.ID, "failure", map[string]string{
			"error": err.Error(),
		})
		writeError(w, http.StatusInternalServerError, "preview_failed", err.Error())
		return
	}

	recordRequestAudit(r, "projects.preview", "project", blueprint.ID, "success", map[string]string{
		"session": session.ID,
		"url":     session.URL,
	})
	writeJSON(w, http.StatusOK, previewSessionFromWorker(session))
}

func handlePreviewSessionHTML(w http.ResponseWriter, r *http.Request) {
	html, err := currentPreviewWorker().PreviewHTML(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusNotFound, "preview_not_found", err.Error())
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	if _, err := w.Write([]byte(html)); err != nil {
		slog.Error("write preview html failed", "error", err)
	}
}

func handleStopPreviewSession(w http.ResponseWriter, r *http.Request) {
	session, err := currentPreviewWorker().StopPreview(r.Context(), r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusNotFound, "preview_not_found", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, previewSessionFromWorker(session))
}

func handleDeployTargets(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, currentDeploymentWorker().ListTargets())
}

func handleDeploymentRuns(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, currentDeploymentWorker().ListRuns())
}

func handleProjectDeployment(w http.ResponseWriter, r *http.Request) {
	blueprint, ok := findProjectBlueprint(r.PathValue("id"))
	if !ok {
		writeError(w, http.StatusNotFound, "project_not_found", "Project blueprint was not found.")
		return
	}

	var req deploymentRunRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", "Request body must be valid JSON.")
		return
	}
	if strings.TrimSpace(req.TargetID) == "" {
		req.TargetID = "local-static"
	}

	run, err := currentDeploymentWorker().Run(r.Context(), req.TargetID, blueprint)
	if err != nil {
		recordRequestAudit(r, "deployments.run", "project", blueprint.ID, "failure", map[string]string{
			"target": req.TargetID,
			"error":  err.Error(),
		})
		writeError(w, http.StatusBadRequest, "deployment_failed", err.Error())
		return
	}

	recordRequestAudit(r, "deployments.run", "project", blueprint.ID, "success", map[string]string{
		"target": run.TargetID,
		"run":    run.ID,
		"url":    run.URL,
	})
	writeJSON(w, http.StatusOK, run)
}

func handleStopDeploymentRun(w http.ResponseWriter, r *http.Request) {
	run, err := currentDeploymentWorker().Stop(r.Context(), r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusNotFound, "deployment_not_found", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, run)
}

func handleJobLogs(w http.ResponseWriter, r *http.Request) {
	logs, err := currentPreviewWorker().Logs(r.PathValue("id"))
	if err != nil {
		logs, err = currentDeploymentWorker().Logs(r.PathValue("id"))
		if err != nil {
			writeError(w, http.StatusNotFound, "job_logs_not_found", err.Error())
			return
		}
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	if _, err := w.Write([]byte(logs)); err != nil {
		slog.Error("write job logs failed", "error", err)
	}
}

func handleScanTemplate(w http.ResponseWriter, r *http.Request) {
	var req scanTemplateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", "Request body must be valid JSON.")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"syntax":            generator.MacroSyntax,
		"variables":         generator.ScanTemplateVariables(req.Content),
		"requiredVariables": generator.RequiredVariablesForTemplate(req.TemplateID),
		"missingVariables":  generator.MissingTemplateVariables(req.TemplateID, req.Content),
		"extraVariables":    generator.ExtraTemplateVariables(req.TemplateID, req.Content),
		"coverage":          generator.TemplateVariableCoverage(req.TemplateID, req.Content),
	})
}

func handlePackage(w http.ResponseWriter, r *http.Request) {
	var req generator.ProjectRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", "Request body must be valid JSON.")
		return
	}

	blueprint, err := generator.Generate(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}

	payload, err := zipBlueprint(blueprint)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "zip_failed", err.Error())
		return
	}

	addGenerationRecord(blueprint, "download", "completed")
	saveProjectBlueprint(blueprint, "packaged")
	recordRequestAudit(r, "projects.package", "project", blueprint.ID, "success", map[string]string{
		"name":     blueprint.Name,
		"template": blueprint.Template.ID,
	})
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", `attachment; filename="`+blueprint.Delivery.ZipName+`"`)
	w.WriteHeader(http.StatusOK)
	if _, err := w.Write(payload); err != nil {
		slog.Error("write zip failed", "error", err)
	}
}

func handleWriteProject(w http.ResponseWriter, r *http.Request) {
	var req generator.ProjectRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", "Request body must be valid JSON.")
		return
	}

	blueprint, err := generator.Generate(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}

	target, err := safeTargetDir(blueprint.Delivery.TargetDir, blueprint.ID)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_target_dir", err.Error())
		return
	}
	if err := writeBlueprint(target, blueprint); err != nil {
		writeError(w, http.StatusInternalServerError, "write_failed", err.Error())
		return
	}

	addGenerationRecord(blueprint, "local", "completed")
	saveProjectBlueprint(blueprint, "written")
	recordRequestAudit(r, "projects.write", "project", blueprint.ID, "success", map[string]string{
		"name":   blueprint.Name,
		"target": target,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"path":  target,
		"files": len(blueprint.Files),
	})
}

func addGenerationRecord(blueprint generator.Blueprint, mode string, status string) {
	recordsMu.Lock()
	defer recordsMu.Unlock()

	generationRecords = append([]generationRecord{{
		ID:        blueprint.ID + "-" + time.Now().Format("20060102150405"),
		Name:      blueprint.Name,
		Template:  blueprint.Template.Label,
		Mode:      mode,
		Status:    status,
		FileCount: len(blueprint.Files),
		CreatedAt: time.Now(),
	}}, generationRecords...)
	if len(generationRecords) > 25 {
		generationRecords = generationRecords[:25]
	}
}

func saveProjectBlueprint(blueprint generator.Blueprint, status string) projectRecord {
	projectsMu.Lock()
	defer projectsMu.Unlock()

	if projectBlueprints == nil {
		projectBlueprints = map[string]generator.Blueprint{}
	}

	now := time.Now()
	record := projectRecord{
		ID:                blueprint.ID,
		Name:              blueprint.Name,
		Description:       blueprint.Summary,
		TemplateID:        blueprint.Template.ID,
		TemplateLabel:     blueprint.Template.Label,
		IndustryPackID:    projectIndustryPackID(blueprint),
		IndustryPackLabel: projectIndustryPackLabel(blueprint),
		Frontend:          blueprint.Stack.Frontend,
		Backend:           blueprint.Stack.Backend,
		Status:            status,
		FileCount:         len(blueprint.Files),
		Presets:           presetIDs(blueprint.Presets),
		Themes:            themeIDs(blueprint.Themes),
		CreatedAt:         now,
		UpdatedAt:         now,
	}
	for index, existing := range projectRecords {
		if existing.ID == blueprint.ID {
			record.CreatedAt = existing.CreatedAt
			projectRecords = append(projectRecords[:index], projectRecords[index+1:]...)
			break
		}
	}
	projectRecords = append([]projectRecord{record}, projectRecords...)
	projectBlueprints[blueprint.ID] = blueprint
	return record
}

func findProjectBlueprint(projectID string) (generator.Blueprint, bool) {
	projectsMu.Lock()
	defer projectsMu.Unlock()

	blueprint, ok := projectBlueprints[strings.TrimSpace(projectID)]
	return blueprint, ok
}

func resetProjectsForTest() func() {
	projectsMu.Lock()
	previousRecords := projectRecords
	previousBlueprints := projectBlueprints
	projectRecords = []projectRecord{}
	projectBlueprints = map[string]generator.Blueprint{}
	projectsMu.Unlock()

	return func() {
		projectsMu.Lock()
		projectRecords = previousRecords
		projectBlueprints = previousBlueprints
		projectsMu.Unlock()
	}
}

func presetIDs(presets []generator.PresetOption) []string {
	ids := make([]string, 0, len(presets))
	for _, preset := range presets {
		ids = append(ids, preset.ID)
	}
	return ids
}

func themeIDs(themes []generator.ThemeOption) []string {
	ids := make([]string, 0, len(themes))
	for _, theme := range themes {
		ids = append(ids, theme.ID)
	}
	return ids
}

func projectIndustryPackID(blueprint generator.Blueprint) string {
	if blueprint.IndustryPack == nil {
		return ""
	}
	return blueprint.IndustryPack.ID
}

func projectIndustryPackLabel(blueprint generator.Blueprint) string {
	if blueprint.IndustryPack == nil {
		return ""
	}
	return blueprint.IndustryPack.Label
}

func currentPreviewWorker() *worker.PreviewWorker {
	previewMu.Lock()
	defer previewMu.Unlock()

	if previewWorker == nil {
		previewWorker = worker.NewPreviewWorker(worker.PreviewConfig{
			RootDir: previewWorkspaceDir(),
			BaseURL: previewBaseURL(),
			TTL:     previewTTL(),
			Runtime: worker.StaticHTTPRuntime{
				BindHost:   previewBindHost(),
				PythonPath: previewPythonPath(),
			},
		})
	}
	return previewWorker
}

func resetPreviewWorkerForTest(rootDir string, runtime ...worker.PreviewRuntime) func() {
	selectedRuntime := worker.PreviewRuntime(nil)
	if len(runtime) > 0 {
		selectedRuntime = runtime[0]
	}
	previewMu.Lock()
	previous := previewWorker
	previewWorker = worker.NewPreviewWorker(worker.PreviewConfig{
		RootDir: rootDir,
		BaseURL: "http://localhost:8090",
		TTL:     time.Hour,
		Runtime: selectedRuntime,
	})
	previewMu.Unlock()

	return func() {
		previewMu.Lock()
		previewWorker = previous
		previewMu.Unlock()
	}
}

func currentDeploymentWorker() *worker.DeploymentWorker {
	deploymentMu.Lock()
	defer deploymentMu.Unlock()

	if deploymentWorker == nil {
		deploymentWorker = worker.NewDeploymentWorker(worker.DeploymentConfig{
			RootDir:    deploymentWorkspaceDir(),
			BindHost:   deploymentBindHost(),
			PythonPath: deploymentPythonPath(),
		})
	}
	return deploymentWorker
}

func resetDeploymentWorkerForTest(rootDir string, runtime ...worker.DeploymentRuntime) func() {
	selectedRuntime := worker.DeploymentRuntime(nil)
	if len(runtime) > 0 {
		selectedRuntime = runtime[0]
	}
	deploymentMu.Lock()
	previous := deploymentWorker
	deploymentWorker = worker.NewDeploymentWorker(worker.DeploymentConfig{
		RootDir:    rootDir,
		BindHost:   "127.0.0.1",
		PythonPath: "python3",
		Runtime:    selectedRuntime,
	})
	deploymentMu.Unlock()

	return func() {
		deploymentMu.Lock()
		deploymentWorker = previous
		deploymentMu.Unlock()
	}
}

func deploymentWorkspaceDir() string {
	if value := strings.TrimSpace(os.Getenv("DEPLOYMENT_WORKSPACE_DIR")); value != "" {
		return value
	}
	return "deployment-runs"
}

func deploymentBindHost() string {
	if value := strings.TrimSpace(os.Getenv("DEPLOYMENT_BIND_HOST")); value != "" {
		return value
	}
	return previewBindHost()
}

func deploymentPythonPath() string {
	if value := strings.TrimSpace(os.Getenv("DEPLOYMENT_PYTHON_PATH")); value != "" {
		return value
	}
	return previewPythonPath()
}

func previewSessionFromWorker(session worker.PreviewSession) previewSessionResponse {
	return previewSessionResponse{
		ID:           session.ID,
		ProjectID:    session.ProjectID,
		Status:       session.Status,
		URL:          session.URL,
		Runtime:      session.Runtime,
		PID:          session.PID,
		Port:         session.Port,
		Command:      append([]string(nil), session.Command...),
		WorkspaceDir: session.WorkspaceDir,
		LogPath:      session.LogPath,
		FileCount:    session.FileCount,
		CreatedAt:    session.CreatedAt,
		ExpiresAt:    session.ExpiresAt,
	}
}

func previewWorkspaceDir() string {
	if value := strings.TrimSpace(os.Getenv("PREVIEW_WORKSPACE_DIR")); value != "" {
		return value
	}
	return "previews"
}

func previewBaseURL() string {
	if value := strings.TrimSpace(os.Getenv("PREVIEW_BASE_URL")); value != "" {
		return strings.TrimRight(value, "/")
	}
	return "http://localhost:" + port()
}

func previewTTL() time.Duration {
	value := strings.TrimSpace(os.Getenv("PREVIEW_TTL_MINUTES"))
	if value == "" {
		return 30 * time.Minute
	}
	minutes, err := strconv.Atoi(value)
	if err != nil || minutes <= 0 {
		return 30 * time.Minute
	}
	return time.Duration(minutes) * time.Minute
}

func previewBindHost() string {
	if value := strings.TrimSpace(os.Getenv("PREVIEW_BIND_HOST")); value != "" {
		return value
	}
	return "127.0.0.1"
}

func previewPythonPath() string {
	if value := strings.TrimSpace(os.Getenv("PREVIEW_PYTHON_PATH")); value != "" {
		return value
	}
	return "python3"
}

func handleAuthLogin(w http.ResponseWriter, r *http.Request) {
	var req platform.LoginRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", "Request body must be valid JSON.")
		return
	}

	session, err := currentPlatformService().Login(req)
	if errors.Is(err, platform.ErrInvalidCredentials) {
		writeError(w, http.StatusUnauthorized, "invalid_credentials", "Email or password is incorrect.")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "login_failed", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, session)
}

func handleAuthMe(w http.ResponseWriter, r *http.Request) {
	session, ok := requirePlatformSession(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, session)
}

func handleAuthLogout(w http.ResponseWriter, r *http.Request) {
	token := bearerToken(r)
	if token == "" {
		writeError(w, http.StatusUnauthorized, "missing_token", "Bearer token is required.")
		return
	}
	currentPlatformService().Logout(token)
	writeJSON(w, http.StatusOK, map[string]string{"status": "signed_out"})
}

func handleUsers(w http.ResponseWriter, r *http.Request) {
	if _, ok := requirePlatformSession(w, r, "users.manage"); !ok {
		return
	}
	writeJSON(w, http.StatusOK, currentPlatformService().Users())
}

func handleRoles(w http.ResponseWriter, r *http.Request) {
	if _, ok := requirePlatformSession(w, r, "roles.manage"); !ok {
		return
	}
	writeJSON(w, http.StatusOK, currentPlatformService().Roles())
}

func handleAuditEvents(w http.ResponseWriter, r *http.Request) {
	if _, ok := requirePlatformSession(w, r, "audit.read"); !ok {
		return
	}
	writeJSON(w, http.StatusOK, currentPlatformService().AuditEvents())
}

func currentPlatformService() *platform.Service {
	platformMu.Lock()
	defer platformMu.Unlock()

	if platformService == nil {
		platformService = platform.NewService(platform.ConfigFromEnv(os.Getenv))
	}
	return platformService
}

func setPlatformServiceForTest(service *platform.Service) func() {
	platformMu.Lock()
	previous := platformService
	platformService = service
	platformMu.Unlock()

	return func() {
		platformMu.Lock()
		platformService = previous
		platformMu.Unlock()
	}
}

func requirePlatformSession(w http.ResponseWriter, r *http.Request, permissionCodes ...string) (platform.Session, bool) {
	session, ok := currentPlatformService().Authenticate(bearerToken(r))
	if !ok {
		writeError(w, http.StatusUnauthorized, "unauthorized", "Valid Bearer token is required.")
		return platform.Session{}, false
	}
	for _, code := range permissionCodes {
		if !session.HasPermission(code) {
			writeError(w, http.StatusForbidden, "permission_denied", "Required permission: "+code)
			return platform.Session{}, false
		}
	}
	return session, true
}

func optionalPlatformSession(r *http.Request) (platform.Session, bool) {
	return currentPlatformService().Authenticate(bearerToken(r))
}

func recordRequestAudit(r *http.Request, action string, resourceType string, resourceID string, outcome string, detail map[string]string) {
	session, ok := optionalPlatformSession(r)
	if !ok {
		return
	}
	currentPlatformService().RecordAudit(session.User, action, resourceType, resourceID, outcome, detail)
}

func bearerToken(r *http.Request) string {
	header := strings.TrimSpace(r.Header.Get("Authorization"))
	if header == "" {
		return ""
	}
	prefix := "Bearer "
	if len(header) < len(prefix) || !strings.EqualFold(header[:len(prefix)], prefix) {
		return ""
	}
	return strings.TrimSpace(header[len(prefix):])
}

func zipBlueprint(blueprint generator.Blueprint) ([]byte, error) {
	var buffer bytes.Buffer
	writer := zip.NewWriter(&buffer)
	root := blueprint.ID + "/"

	for _, file := range blueprint.Files {
		entry, err := writer.Create(root + filepath.ToSlash(file.Path))
		if err != nil {
			return nil, err
		}
		if _, err := entry.Write([]byte(fileContent(file))); err != nil {
			return nil, err
		}
	}

	if err := writer.Close(); err != nil {
		return nil, err
	}
	return buffer.Bytes(), nil
}

func writeBlueprint(target string, blueprint generator.Blueprint) error {
	for _, file := range blueprint.Files {
		path := filepath.Join(target, filepath.FromSlash(file.Path))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return err
		}
		if err := os.WriteFile(path, []byte(fileContent(file)), 0o644); err != nil {
			return err
		}
	}
	return nil
}

func safeTargetDir(targetDir string, fallback string) (string, error) {
	targetDir = strings.TrimSpace(targetDir)
	if targetDir == "" {
		targetDir = filepath.Join("generated", fallback)
	}
	if filepath.IsAbs(targetDir) {
		return "", errors.New("target directory must be relative to the workspace")
	}

	clean := filepath.Clean(targetDir)
	if clean == "." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) || clean == ".." {
		return "", errors.New("target directory cannot escape the workspace")
	}

	workspace, err := os.Getwd()
	if err != nil {
		return "", err
	}
	return filepath.Join(workspace, clean), nil
}

func fileContent(file generator.FilePlan) string {
	if strings.TrimSpace(file.Content) != "" {
		return file.Content
	}
	return "# " + file.Path + "\n\nGenerated placeholder for " + file.Purpose + "\n"
}

func cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "http://localhost:5173")
		w.Header().Set("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type,Authorization")

		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}

		next.ServeHTTP(w, r)
	})
}

func requestLog(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		next.ServeHTTP(w, r)
		logger.Info("request", "method", r.Method, "path", r.URL.Path, "duration", time.Since(start))
	})
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(payload); err != nil {
		slog.Error("write json failed", "error", err)
	}
}

func writeError(w http.ResponseWriter, status int, code string, message string) {
	writeJSON(w, status, map[string]string{
		"code":    code,
		"message": strings.TrimSpace(message),
	})
}
