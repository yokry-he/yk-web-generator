// yk-web-generator 后端 HTTP 服务入口。
//
// 这个进程把模板生成、项目归档、本地预览、部署运行、平台登录权限和私有化数据库迁移
// 聚合在一个 API 服务中。当前版本尽量使用 Go 标准库，降低私有化部署时的运行时依赖。
package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"yk-web-generator/backend/internal/authn"
	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapi"
	"yk-web-generator/backend/internal/builderapp"
	"yk-web-generator/backend/internal/businessdata"
	"yk-web-generator/backend/internal/generator"
	"yk-web-generator/backend/internal/platform"
	"yk-web-generator/backend/internal/storage"
	"yk-web-generator/backend/internal/studioai"
	"yk-web-generator/backend/internal/worker"
)

type generationRecord struct {
	ProjectID string    `json:"projectId"`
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

// builderMigrationTarget is the single server-side compatibility target for
// explicit migration, startup verification, audit metadata, and responses.
const builderMigrationTarget = "012"

var (
	// Source project snapshots are restored at startup. Personal-site documents use MySQL.
	recordsMu         sync.Mutex
	generationRecords []generationRecord
	projectsMu        sync.Mutex
	projectRecords    []projectRecord
	projectBlueprints map[string]generator.Blueprint

	// platformService 管理平台账号、角色、权限、会话和审计。
	// 这里延迟初始化，方便测试替换服务实例，也避免 main 启动时读取环境变量过早。
	platformMu      sync.Mutex
	platformService *platform.Service

	// previewWorker 和 deploymentWorker 负责启动本地子进程。
	// 它们都需要互斥保护，避免并发请求重复初始化 worker 或覆盖运行状态。
	previewMu        sync.Mutex
	previewWorker    *worker.PreviewWorker
	deploymentMu     sync.Mutex
	deploymentWorker *worker.DeploymentWorker

	authorizePrivateMigration = func(w http.ResponseWriter, r *http.Request) bool {
		_, ok := requirePlatformSession(w, r, "settings.manage")
		return ok
	}
	openPrivateMigrationDatabase = storage.OpenMySQL
	runPrivateMigrationsTo       = func(ctx context.Context, db *sql.DB, target string) error {
		runner := storage.MigrationRunner{DB: db, Migrations: storage.DefaultMigrations()}
		return runner.Up(ctx, target)
	}
	applyPrivateMigrations = func(ctx context.Context, db *sql.DB) error {
		return runPrivateMigrationsTo(ctx, db, builderMigrationTarget)
	}
	verifyBuilderMigrationsTo = func(ctx context.Context, db *sql.DB, target string) error {
		runner := storage.MigrationRunner{DB: db, Migrations: storage.DefaultMigrations()}
		return runner.Verify(ctx, target)
	}
	verifyBuilderMigrations = func(ctx context.Context, db *sql.DB) error {
		return verifyBuilderMigrationsTo(ctx, db, builderMigrationTarget)
	}
	applyPrivateSeeds = func(ctx context.Context, db *sql.DB) (int, error) {
		plan := storage.PrivateAssetSeedPlan()
		if err := storage.RunPrivateAssetSeeds(ctx, db, plan); err != nil {
			return 0, err
		}
		return len(plan.Statements), nil
	}
	runPrivateMigration = defaultPrivateMigrationWorkflow
)

func defaultPrivateMigrationWorkflow(ctx context.Context) (int, error) {
	db, err := openPrivateMigrationDatabase(ctx, storage.MySQLConfigFromEnv(os.Getenv))
	if err != nil {
		return 0, fmt.Errorf("open mysql for migration: %w", err)
	}
	defer db.Close()
	if err := applyPrivateMigrations(ctx, db); err != nil {
		return 0, err
	}
	return applyPrivateSeeds(ctx, db)
}

func main() {
	logger := slog.New(slog.NewTextHandler(os.Stdout, nil))
	if err := openSourceArchive(os.Getenv("SOURCE_PROJECT_STORE_DIR")); err != nil {
		logger.Error("open source project archive", "error", err)
		os.Exit(1)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := runServer(ctx, logger, os.Getenv, defaultServerDependencies(logger)); err != nil {
		logger.Error("server stopped", "error", err)
		os.Exit(1)
	}
}

type serverConfig struct {
	port                      string
	builderPersistenceEnabled bool
	mysql                     storage.MySQLConfig
}

type builderRuntime struct {
	publishedSite   http.Handler
	handler         http.Handler
	authHandler     http.Handler
	themeStore      storage.ThemeStore
	loginAppearance loginAppearanceStore
	studioAI        studioAIClient
	close           func() error
}

type serverDependencies struct {
	openBuilder func(context.Context, storage.MySQLConfig) (builderRuntime, error)
	listen      func(*http.Server) error
	shutdown    func(context.Context, *http.Server) error
}

func defaultServerDependencies(logger *slog.Logger) serverDependencies {
	return serverDependencies{
		openBuilder: func(ctx context.Context, config storage.MySQLConfig) (builderRuntime, error) {
			return openBuilderPersistence(ctx, config, logger)
		},
		listen:   func(server *http.Server) error { return server.ListenAndServe() },
		shutdown: func(ctx context.Context, server *http.Server) error { return server.Shutdown(ctx) },
	}
}

func serverConfigFromEnv(getenv func(string) string) (serverConfig, error) {
	if getenv == nil {
		return serverConfig{}, errors.New("server environment reader is not configured")
	}
	rawEnabled := strings.ToLower(strings.TrimSpace(getenv("BUILDER_PERSISTENCE_ENABLED")))
	enabled := false
	switch rawEnabled {
	case "", "false":
	case "true":
		enabled = true
	default:
		return serverConfig{}, errors.New("BUILDER_PERSISTENCE_ENABLED must be true or false")
	}
	configuredPort := strings.TrimSpace(getenv("PORT"))
	if configuredPort == "" {
		configuredPort = "8090"
	}
	return serverConfig{port: configuredPort, builderPersistenceEnabled: enabled, mysql: storage.MySQLConfigFromEnv(getenv)}, nil
}

func runServer(ctx context.Context, logger *slog.Logger, getenv func(string) string, dependencies serverDependencies) (returnErr error) {
	if logger == nil || dependencies.listen == nil {
		return errors.New("server dependencies are not configured")
	}
	config, err := serverConfigFromEnv(getenv)
	if err != nil {
		return err
	}

	runtime := builderRuntime{handler: disabledBuilderHandler()}
	if config.builderPersistenceEnabled {
		if dependencies.openBuilder == nil {
			return errors.New("Builder persistence startup is not configured")
		}
		runtime, err = dependencies.openBuilder(ctx, config.mysql)
		if err != nil {
			return safeBuilderStartupError(err)
		}
		if runtime.close != nil {
			defer func() {
				if closeErr := runtime.close(); closeErr != nil {
					returnErr = errors.Join(returnErr, fmt.Errorf("close Builder persistence runtime: %w", closeErr))
				}
			}()
		}
		if runtime.handler == nil {
			return errors.New("Builder persistence startup returned no HTTP handler")
		}
		runtime.studioAI = studioai.NewFromEnv(getenv)
	}

	handler := newServerHTTPHandler(logger, runtime)
	// worker 生命周期：启动时清空历史预览/部署工作区残留，周期清理过期会话，
	// 并在进程退出前停掉所有活跃会话，避免留下孤儿进程和端口占用。
	lifecycle := startWorkerLifecycle(logger)
	defer lifecycle.stop()
	addr := ":" + config.port
	if strings.EqualFold(strings.TrimSpace(getenv("YK_DEV_LOOPBACK_ONLY")), "true") {
		addr = "127.0.0.1" + addr
	}
	server := &http.Server{Addr: addr, Handler: handler, ReadHeaderTimeout: 5 * time.Second}
	logger.Info("api server listening", "addr", server.Addr)
	listenResult := make(chan error, 1)
	go func() {
		var listenErr error
		// Always notify the coordinator, even when a test listener terminates its
		// goroutine with runtime.Goexit (for example through testing.FailNow).
		defer func() { listenResult <- listenErr }()
		listenErr = dependencies.listen(server)
	}()

	select {
	case err := <-listenResult:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			return err
		}
		return nil
	case <-ctx.Done():
		shutdown := dependencies.shutdown
		if shutdown == nil {
			shutdown = func(shutdownCtx context.Context, server *http.Server) error { return server.Shutdown(shutdownCtx) }
		}
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		shutdownErr := shutdown(shutdownCtx, server)
		cancel()
		if shutdownErr != nil {
			shutdownErr = errors.Join(shutdownErr, server.Close())
		}
		listenErr := <-listenResult
		if errors.Is(listenErr, http.ErrServerClosed) {
			listenErr = nil
		}
		return errors.Join(shutdownErr, listenErr)
	}
}

func safeBuilderStartupError(err error) error {
	switch {
	case errors.Is(err, storage.ErrMigrationTargetNotApplied):
		return fmt.Errorf("Builder persistence requires applied migration %s", builderMigrationTarget)
	case errors.Is(err, storage.ErrMigrationChecksumMismatch), errors.Is(err, storage.ErrMigrationSchemaMismatch):
		return fmt.Errorf("Builder persistence migration %s verification failed", builderMigrationTarget)
	case errors.Is(err, storage.ErrMySQLConnect):
		return errors.New("Builder persistence MySQL is unavailable")
	default:
		return errors.New("Builder persistence initialization failed")
	}
}

// workerLifecycle 管理预览与部署 worker 的进程级生命周期：
// 启动时清理工作区残留、每分钟清理过期会话、退出前停止全部活跃会话与部署。
type workerLifecycle struct {
	logger     *slog.Logger
	cancel     context.CancelFunc
	preview    *worker.PreviewWorker
	deployment *worker.DeploymentWorker
}

func startWorkerLifecycle(logger *slog.Logger) *workerLifecycle {
	preview := currentPreviewWorker()
	deployment := currentDeploymentWorker()
	// 预览与部署进程不可能跨主进程重启存活，历史工作区目录直接清空。
	if err := preview.PurgeWorkspace(); err != nil {
		logger.Error("purge preview workspace failed", "error", err)
	}
	if err := deployment.PurgeWorkspace(); err != nil {
		logger.Error("purge deployment workspace failed", "error", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	go preview.StartMaintenance(ctx, time.Minute)
	return &workerLifecycle{
		logger:     logger,
		cancel:     cancel,
		preview:    preview,
		deployment: deployment,
	}
}

func (lifecycle *workerLifecycle) stop() {
	lifecycle.cancel()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	stoppedPreviews := lifecycle.preview.StopAll(ctx)
	stoppedDeployments := lifecycle.deployment.StopAll(ctx)
	if stoppedPreviews > 0 || stoppedDeployments > 0 {
		lifecycle.logger.Info("worker sessions stopped", "previews", stoppedPreviews, "deployments", stoppedDeployments)
	}
}

func openBuilderPersistence(ctx context.Context, mysqlConfig storage.MySQLConfig, loggers ...*slog.Logger) (builderRuntime, error) {
	securityLogger := slog.Default()
	if len(loggers) != 0 && loggers[0] != nil {
		securityLogger = loggers[0]
	}
	db, err := storage.OpenMySQL(ctx, mysqlConfig)
	if err != nil {
		return builderRuntime{}, err
	}
	closeOnError := func(err error) (builderRuntime, error) {
		_ = db.Close()
		return builderRuntime{}, err
	}
	if err := verifyBuilderMigrations(ctx, db); err != nil {
		return closeOnError(err)
	}
	// 主题内置目录与迁移台账同为启动前置条件：结构验收通过后幂等确保
	// mist/sage/sky/rose/sand 五个内置主题存在，失败时拒绝启动（可安全重试）。
	if err := storage.EnsureBuiltInThemes(ctx, db); err != nil {
		return closeOnError(err)
	}
	themeStore, err := storage.NewMySQLThemeStore(db)
	if err != nil {
		return closeOnError(err)
	}
	// 生成链路的 DB 主题解析与 Theme API 共用同一个存储实例；
	// persistence 关闭时全局保持 nil，生成侧整体回退内置 catalog。
	setThemeStoreForGenerate(themeStore)
	limits := builderapp.DefaultLimits()
	registry := personalSiteRegistryProvider{}
	transactions := storage.NewMySQLTransactions(db, registry, limits)
	service, err := builderapp.NewService(transactions, systemClock{}, cryptoIDGenerator{}, registry, platformBuilderAuditSink{}, limits)
	if err != nil {
		return closeOnError(err)
	}
	runtimeDir := os.Getenv("SITE_VISITOR_RUNTIME_DIR")
	if runtimeDir == "" {
		runtimeDir = "frontend/public/site-visitor"
	}
	business := businessdata.NewService(db)
	service.SetPublicationQueryColumns(business.PublicColumns)
	service.SetPublicationActionCheck(func(ctx context.Context, docID, actionID string) error {
		_, err := business.Action(ctx, docID, actionID)
		return err
	})
	site := &publishedSite{readDocument: service.GetPublishedDocument, files: os.DirFS(runtimeDir), resolveQuery: business.Resolve}
	handler, err := newBuilderHTTPHandler(service, authenticateBuilderRequest, site.prepare)
	if err != nil {
		return closeOnError(err)
	}
	handler = withBusinessRoutes(handler, business, transactions.ReadStore().GetDocumentProject, func(ctx context.Context, id string) (string, []string, builder.ManagementColumns, error) {
		return publishedProductLayout(ctx, service.GetPublishedDocument, id)
	})
	handler = withStudioRoutes(handler, storage.NewStudioStore(db))
	authRepository, err := storage.NewMySQLAuthRepository(db)
	if err != nil {
		return closeOnError(err)
	}
	passwordHasher, err := authn.NewArgon2idHasher(authn.DefaultArgon2Params())
	if err != nil {
		return closeOnError(err)
	}
	authService, err := authn.NewService(authRepository, passwordHasher, systemClock{}, authCryptoIDGenerator{}, authCryptoSecretGenerator{}, authn.DefaultSessionPolicy())
	if err != nil {
		return closeOnError(err)
	}
	otpProviders, err := otpProviderRuntimeFromEnv(os.Getenv, time.Now)
	if err != nil {
		return closeOnError(err)
	}
	if otpProviders.email != nil || otpProviders.sms != nil {
		if err := authService.ConfigureOTP(authn.OTPConfig{Pepper: otpProviders.pepper, EmailSender: otpProviders.email, SMSSender: otpProviders.sms, Policy: authn.DefaultOTPPolicy()}); err != nil {
			return closeOnError(err)
		}
	}
	legacyExchangeEnabled, legacyExchangeDeadline, err := legacyExchangeConfigFromEnv(os.Getenv)
	if err != nil {
		return closeOnError(err)
	}
	authHandler, err := NewAuthHTTP(authService, AuthHTTPConfig{
		AllowInsecureLoopback:  strings.EqualFold(strings.TrimSpace(os.Getenv("AUTH_ALLOW_INSECURE_LOOPBACK")), "true"),
		PublicOrigin:           strings.TrimSpace(os.Getenv("AUTH_PUBLIC_ORIGIN")),
		TrustedProxyCIDRs:      strings.TrimSpace(os.Getenv("AUTH_TRUSTED_PROXY_CIDRS")),
		LegacyExchangeEnabled:  legacyExchangeEnabled,
		LegacyExchangeDeadline: legacyExchangeDeadline,
		LegacyAuthenticate: func(token string) (string, bool) {
			session, ok := currentPlatformService().Authenticate(token)
			if !ok {
				return "", false
			}
			return session.User.ID, true
		},
		LegacyRevoke:     func(token string) bool { return currentPlatformService().Logout(token) },
		SecurityEvent:    func(event string) { securityLogger.Error("authentication security event", "event", event) },
		DevelopmentInbox: otpProviders.inbox,
	})
	if err != nil {
		return closeOnError(err)
	}
	return builderRuntime{handler: handler, publishedSite: site, authHandler: authHandler, themeStore: themeStore, loginAppearance: authRepository, close: db.Close}, nil
}

func newBuilderHTTPHandler(service builderapi.Service, authenticate builderapi.Authenticator, preparePublication func() error) (http.Handler, error) {
	ids := cryptoIDGenerator{}
	return builderapi.NewHandler(builderapi.Config{
		Service: service, Authenticate: authenticate, Limits: builderapp.DefaultLimits(), PreparePublication: preparePublication,
		NewRequestID: func() (string, error) { return ids.NewID("req_") },
	})
}

func authenticateBuilderRequest(request *http.Request) (builderapp.Actor, bool) {
	actor, ok := authn.ApplicationActorFromContext(request.Context())
	if !ok {
		return builderapp.Actor{}, false
	}
	return builderapp.NewActor(actor.UserID, actor.PermissionCodes()), true
}

type systemClock struct{}

func (systemClock) Now() time.Time { return time.Now().UTC() }

type cryptoIDGenerator struct{}

func (cryptoIDGenerator) NewID(prefix string) (string, error) {
	bytes := make([]byte, 24)
	if _, err := rand.Read(bytes); err != nil {
		return "", fmt.Errorf("generate secure identifier: %w", err)
	}
	return prefix + hex.EncodeToString(bytes), nil
}

type personalSiteRegistryProvider struct{}

func (personalSiteRegistryProvider) RegistryFor(templatePackageID, templatePackageVersion string) (*builder.Registry, error) {
	if templatePackageID != "personal-site" || templatePackageVersion != "1.0.0" {
		return nil, builderapp.ErrTemplatePackageUnsupported
	}
	return builder.PersonalSiteRegistry(), nil
}

func (personalSiteRegistryProvider) MigrationRegistryFor(templatePackageID string) (*builder.MigrationRegistry, error) {
	if templatePackageID != "personal-site" {
		return nil, builderapp.ErrTemplatePackageUnsupported
	}
	return builder.PersonalSiteMigrationRegistry(), nil
}

type platformBuilderAuditSink struct{}

func (platformBuilderAuditSink) Record(_ context.Context, event builderapp.AuditEvent) error {
	currentPlatformService().RecordActorAuditAt(event.ActorID, event.Action, "builder", event.TargetID, string(event.Outcome), event.Metadata, event.OccurredAt)
	return nil
}

func disabledBuilderHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusServiceUnavailable, "builder_persistence_disabled", "Builder persistence is disabled by server configuration.")
	})
}

func newServerHTTPHandler(logger *slog.Logger, runtime builderRuntime) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("/api/builder/", runtime.handler)
	mux.Handle("/api/studio/", runtime.handler)
	mux.Handle("/api/studio/ai", &studioAIHandler{client: runtime.studioAI})
	mux.Handle("/api/manage/", runtime.handler)
	site := runtime.publishedSite
	if site == nil {
		site = disabledBuilderHandler()
	}
	mux.Handle("GET /s/{documentID}", site)
	authConfig := applicationSessionConfig{CookieName: authSessionCookieName}

	mux.HandleFunc("GET /api/health", handleHealth)
	appearance := loginAppearanceAPI{store: runtime.loginAppearance}
	mux.HandleFunc("GET /api/auth/login-appearance", appearance.get)
	mux.HandleFunc("PUT /api/settings/login-appearance", appearance.publish)
	if cookieAuth := runtime.authHandler; cookieAuth != nil {
		if source, ok := cookieAuth.(interface {
			applicationSessionConfig() applicationSessionConfig
		}); ok {
			authConfig = source.applicationSessionConfig()
		}
		mux.Handle("GET /api/auth/config", cookieAuth)
		mux.Handle("POST /api/auth/password", cookieAuth)
		mux.Handle("POST /api/login", cookieAuth)
		mux.Handle("GET /api/auth/session", cookieAuth)
		mux.Handle("POST /api/auth/logout", cookieAuth)
		mux.Handle("POST /api/auth/exchange", cookieAuth)
		mux.Handle("POST /api/auth/otp/request", cookieAuth)
		mux.Handle("POST /api/auth/otp/verify", cookieAuth)
		mux.Handle("GET /api/auth/dev/inbox", cookieAuth)
		mux.HandleFunc("POST /api/auth/login", legacyBearerDisabled)
		mux.HandleFunc("GET /api/auth/me", legacyBearerDisabled)
	} else {
		// Persistence-disabled mode keeps bootstrap endpoints reachable but never
		// falls back to issuing or accepting a legacy Bearer session.
		mux.HandleFunc("GET /api/auth/config", authenticationUnavailable)
		mux.HandleFunc("POST /api/auth/password", authenticationUnavailable)
		mux.HandleFunc("POST /api/login", authenticationUnavailable)
		mux.HandleFunc("GET /api/auth/session", authenticationUnavailable)
		mux.HandleFunc("POST /api/auth/logout", authenticationUnavailable)
		mux.HandleFunc("POST /api/auth/exchange", authenticationUnavailable)
		mux.HandleFunc("POST /api/auth/otp/request", authenticationUnavailable)
		mux.HandleFunc("POST /api/auth/otp/verify", authenticationUnavailable)
		mux.HandleFunc("GET /api/auth/dev/inbox", authenticationUnavailable)
		mux.HandleFunc("POST /api/auth/login", legacyBearerDisabled)
		mux.HandleFunc("GET /api/auth/me", legacyBearerDisabled)
	}
	mux.HandleFunc("GET /api/users", handleUsers)
	mux.HandleFunc("GET /api/roles", handleRoles)
	mux.HandleFunc("GET /api/audit-events", handleAuditEvents)

	// Theme Studio API：内置/公开/本人主题的读取走 theme.read，
	// 创建、克隆、更新、删除走 theme.write；变更类请求由外层中间件统一校验 CSRF。
	themes := themeAPI{store: runtime.themeStore}
	mux.HandleFunc("GET /api/themes", themes.handleList)
	mux.HandleFunc("POST /api/themes", themes.handleCreate)
	mux.HandleFunc("GET /api/themes/{id}", themes.handleGet)
	mux.HandleFunc("PATCH /api/themes/{id}", themes.handlePatch)
	mux.HandleFunc("DELETE /api/themes/{id}", themes.handleDelete)
	mux.HandleFunc("GET /api/themes/{id}/export", themes.handleExport)
	mux.HandleFunc("GET /api/themes/{id}/versions", themes.handleVersions)

	// 生成器目录接口：向前端暴露技术栈、模板、行业包、主题和预设等只读目录。
	mux.HandleFunc("GET /api/stacks", handleStacks)
	mux.HandleFunc("GET /api/generations", handleGenerationRecords)
	mux.HandleFunc("GET /api/projects", handleProjects)
	mux.HandleFunc("GET /api/projects/{id}/blueprint", handleProjectBlueprint)
	mux.HandleFunc("GET /api/projects/{id}/package", handleSavedProjectPackage)
	mux.HandleFunc("GET /api/projects/{id}/artifacts", handleProjectArtifacts)

	// 预览和部署接口：围绕已保存的 blueprint 启动本地预览或部署任务。
	mux.HandleFunc("POST /api/projects/{id}/preview", handleProjectPreview)
	mux.HandleFunc("POST /api/projects/{id}/deployments", handleProjectDeployment)
	mux.HandleFunc("GET /api/preview-sessions/{id}/preview", handlePreviewSessionHTML)
	mux.HandleFunc("POST /api/preview-sessions/{id}/stop", handleStopPreviewSession)
	mux.HandleFunc("GET /api/deploy-targets", handleDeployTargets)
	mux.HandleFunc("GET /api/deployment-runs", handleDeploymentRuns)
	mux.HandleFunc("POST /api/deployment-runs/{id}/stop", handleStopDeploymentRun)
	mux.HandleFunc("GET /api/jobs/{id}/logs", handleJobLogs)

	// 私有化资产治理接口：模板、行业包、数据库 schema 和宏扫描都服务于商业化模板目录。
	mux.HandleFunc("GET /api/template-families", handleTemplateFamilies)
	mux.HandleFunc("GET /api/templates", handleTemplates)
	mux.HandleFunc("GET /api/templates/{id}/versions", handleTemplateVersions)
	mux.HandleFunc("GET /api/industry-packs", handleIndustryPacks)
	mux.HandleFunc("GET /api/private-deployment/schema", handlePrivateDeploymentSchema)
	mux.HandleFunc("POST /api/private-deployment/migrate", handlePrivateDeploymentMigration)
	mux.HandleFunc("POST /api/templates/scan", handleScanTemplate)
	mux.Handle("GET /template-examples/", http.StripPrefix("/template-examples/", http.FileServer(http.Dir("template-examples"))))

	// 项目生成接口：同一个 ProjectRequest 可以生成 JSON blueprint、zip 包或写入本地目录。
	mux.HandleFunc("POST /api/projects/generate", handleGenerate)
	mux.HandleFunc("POST /api/projects/package", handlePackage)
	mux.HandleFunc("POST /api/projects/write", handleWriteProject)

	protected := requireApplicationSession(mux, authConfig)
	return requestLog(logger, cors(protected, corsPolicy{ExpectedOrigin: authConfig.ExpectedOrigin}))
}

func authenticationUnavailable(w http.ResponseWriter, _ *http.Request) {
	writeError(w, http.StatusServiceUnavailable, "authentication_unavailable", "Authentication persistence is not configured.")
}

func legacyBearerDisabled(w http.ResponseWriter, _ *http.Request) {
	writeError(w, http.StatusGone, "legacy_bearer_disabled", "Legacy Bearer authentication is disabled.")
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
	// 数据库迁移是高风险操作，必须显式打开环境变量开关。
	// 这样可以避免私有化部署运行中的普通管理员误触发 schema 初始化。
	if strings.ToLower(strings.TrimSpace(os.Getenv("ALLOW_PRIVATE_DB_MIGRATION"))) != "true" {
		writeError(w, http.StatusForbidden, "migration_disabled", "Set ALLOW_PRIVATE_DB_MIGRATION=true before running private deployment migrations.")
		return
	}
	if !authorizePrivateMigration(w, r) {
		return
	}

	seedCount, err := runPrivateMigration(r.Context())
	if err != nil {
		recordRequestAudit(r, "private_deployment.migrate", "migration", builderMigrationTarget, "failure", map[string]string{
			"error": err.Error(),
		})
		status, code := http.StatusInternalServerError, "migration_failed"
		message := err.Error()
		switch {
		case errors.Is(err, storage.ErrMigrationChecksumMismatch):
			status, code = http.StatusConflict, "migration_checksum_mismatch"
		case errors.Is(err, storage.ErrMigrationLockUnavailable):
			status, code = http.StatusLocked, "migration_lock_unavailable"
		case errors.Is(err, storage.ErrBaselineSchemaIncomplete):
			status, code = http.StatusConflict, "baseline_schema_incomplete"
		case errors.Is(err, storage.ErrMigrationSchemaMismatch):
			status, code = http.StatusConflict, "migration_schema_mismatch"
		case errors.Is(err, storage.ErrMySQLConnect):
			status, code = http.StatusBadGateway, "mysql_connect_failed"
		case errors.Is(err, storage.ErrPrivateAssetSeed):
			status, code = http.StatusInternalServerError, "private_asset_seed_failed"
			message = "Migration " + builderMigrationTarget + " schema is applied, but idempotent seed failed; it is safe to retry this endpoint. " + err.Error()
		}
		writeError(w, status, code, message)
		return
	}

	migration := storage.StudioProjectRevisionsMigration()
	tableCount := len(migration.Tables)
	recordRequestAudit(r, "private_deployment.migrate", "migration", builderMigrationTarget, "success", map[string]string{
		"tables":         strconv.Itoa(tableCount),
		"seedStatements": strconv.Itoa(seedCount),
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"engine":         "mysql",
		"version":        builderMigrationTarget,
		"migrationPath":  migration.UpPath,
		"tables":         tableCount,
		"seedStatements": seedCount,
	})
}

func handleGenerate(w http.ResponseWriter, r *http.Request) {
	var req generator.ProjectRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", "Request body must be valid JSON.")
		return
	}

	// Generate 只负责构建 blueprint，不直接写磁盘。
	// 保存内存记录是为了让前端 Projects、Preview、Deployment 页面能继续引用这次生成结果。
	// ThemeIDs 中的 DB 主题 id 在边界解析（拍平 v1 + 保留 v2 元数据），
	// 查不到的 id 由 generator 回退内置 catalog。
	blueprint, err := generateWithResolvedThemes(r, req)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}

	if err := recordSourceProject(blueprint, "generate", "generated"); err != nil {
		writeError(w, http.StatusInternalServerError, "project_store_failed", "Could not save the source project.")
		return
	}
	recordRequestAudit(r, "projects.generate", "project", blueprint.ID, "success", map[string]string{
		"name":     blueprint.Name,
		"template": blueprint.Template.ID,
	})
	writeJSON(w, http.StatusOK, blueprint)
}

func handleGenerationRecords(w http.ResponseWriter, _ *http.Request) {
	recordsMu.Lock()
	defer recordsMu.Unlock()

	records := append([]generationRecord{}, generationRecords...)
	writeJSON(w, http.StatusOK, records)
}

func handleProjects(w http.ResponseWriter, _ *http.Request) {
	projectsMu.Lock()
	defer projectsMu.Unlock()

	records := append([]projectRecord{}, projectRecords...)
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

	// 目录模式：只传 templateId 时扫描 templates/<id>/source 下的真实文件，
	// 并与磁盘 manifest 声明的 required/optional 变量比对覆盖率。
	if strings.TrimSpace(req.Content) == "" && strings.TrimSpace(req.TemplateID) != "" {
		if report, ok := generator.ScanTemplateDirectory(req.TemplateID); ok {
			writeJSON(w, http.StatusOK, report)
			return
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"source":            "content",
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

	blueprint, err := generateWithResolvedThemes(r, req)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}

	// 质量门禁：任一检查 fail 时默认拒绝交付，除非请求显式 force:true。
	if !req.Force {
		if failed := failedQualityChecks(blueprint.Quality); len(failed) > 0 {
			recordRequestAudit(r, "projects.package", "project", blueprint.ID, "failure", map[string]string{
				"reason": "quality_gate",
				"failed": strconv.Itoa(len(failed)),
			})
			writeJSON(w, http.StatusConflict, map[string]any{
				"error":  "quality_gate",
				"checks": blueprint.Quality,
			})
			return
		}
	}

	payload, err := zipBlueprint(blueprint)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "zip_failed", err.Error())
		return
	}

	if err := recordSourceProject(blueprint, "download", "packaged"); err != nil {
		writeError(w, http.StatusInternalServerError, "project_store_failed", "Could not save the source project.")
		return
	}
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

	blueprint, err := generateWithResolvedThemes(r, req)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}

	// 质量门禁：任一检查 fail 时默认拒绝交付，除非请求显式 force:true。
	if !req.Force {
		if failed := failedQualityChecks(blueprint.Quality); len(failed) > 0 {
			recordRequestAudit(r, "projects.write", "project", blueprint.ID, "failure", map[string]string{
				"reason": "quality_gate",
				"failed": strconv.Itoa(len(failed)),
			})
			writeJSON(w, http.StatusConflict, map[string]any{
				"error":  "quality_gate",
				"checks": blueprint.Quality,
			})
			return
		}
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

	if err := recordSourceProject(blueprint, "local", "written"); err != nil {
		writeError(w, http.StatusInternalServerError, "project_store_failed", "Could not save the source project.")
		return
	}
	recordRequestAudit(r, "projects.write", "project", blueprint.ID, "success", map[string]string{
		"name":   blueprint.Name,
		"target": target,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"path":  target,
		"files": len(blueprint.Files),
	})
}

func failedQualityChecks(checks []generator.QualityCheck) []generator.QualityCheck {
	failed := []generator.QualityCheck{}
	for _, check := range checks {
		if check.Status == "fail" {
			failed = append(failed, check)
		}
	}
	return failed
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
			Runtime: previewRuntimeFromEnv(os.Getenv),
		})
	}
	return previewWorker
}

// previewRuntimeFromEnv 默认使用 Go 原生静态文件服务；只有显式设置
// PREVIEW_RUNTIME=python 时才回退到 python3 -m http.server 子进程。
func previewRuntimeFromEnv(getenv func(string) string) worker.PreviewRuntime {
	if strings.EqualFold(strings.TrimSpace(getenv("PREVIEW_RUNTIME")), "python") {
		return worker.StaticHTTPRuntime{
			BindHost:   previewBindHost(),
			PythonPath: previewPythonPath(),
		}
	}
	return worker.GoStaticRuntime{BindHost: previewBindHost()}
}

// deploymentRuntimeFromEnv 与预览共用同一套运行时选择语义：
// DEPLOYMENT_RUNTIME 优先，缺省回落到 PREVIEW_RUNTIME，默认 Go 原生。
func deploymentRuntimeFromEnv(getenv func(string) string) worker.DeploymentRuntime {
	choice := strings.ToLower(strings.TrimSpace(getenv("DEPLOYMENT_RUNTIME")))
	if choice == "" {
		choice = strings.ToLower(strings.TrimSpace(getenv("PREVIEW_RUNTIME")))
	}
	if choice == "python" {
		return worker.StaticDeploymentRuntime{
			BindHost:   deploymentBindHost(),
			PythonPath: deploymentPythonPath(),
		}
	}
	return worker.GoStaticRuntime{BindHost: deploymentBindHost(), Name: "go-static-deployment"}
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
			Runtime:    deploymentRuntimeFromEnv(os.Getenv),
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

func handleUsers(w http.ResponseWriter, r *http.Request) {
	// 用户列表包含账号状态和角色归属，只允许具备 users.manage 的平台管理员查看。
	if _, ok := requirePlatformSession(w, r, "users.manage"); !ok {
		return
	}
	writeJSON(w, http.StatusOK, currentPlatformService().Users())
}

func handleRoles(w http.ResponseWriter, r *http.Request) {
	// 角色列表会暴露权限码集合，因此同样通过后端权限校验保护。
	if _, ok := requirePlatformSession(w, r, "roles.manage"); !ok {
		return
	}
	writeJSON(w, http.StatusOK, currentPlatformService().Roles())
}

func handleAuditEvents(w http.ResponseWriter, r *http.Request) {
	// 审计记录是安全敏感数据，只开放给具备 audit.read 的会话。
	if _, ok := requirePlatformSession(w, r, "audit.read"); !ok {
		return
	}
	writeJSON(w, http.StatusOK, currentPlatformService().AuditEvents())
}

func currentPlatformService() *platform.Service {
	platformMu.Lock()
	defer platformMu.Unlock()

	// 延迟创建服务可以让测试通过 setPlatformServiceForTest 注入固定时钟、
	// 固定 token 生成器或预置用户状态。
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

func requirePlatformSession(w http.ResponseWriter, r *http.Request, permissionCodes ...string) (authn.ApplicationActor, bool) {
	actor, ok := authn.ApplicationActorFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "unauthorized", "Authentication is required.")
		return authn.ApplicationActor{}, false
	}
	// 权限检查全部放在后端执行。前端的导航隐藏只能改善体验，不能替代这里的强制授权。
	for _, code := range permissionCodes {
		if !actor.HasPermission(code) {
			writeError(w, http.StatusForbidden, "permission_denied", "Required permission: "+code)
			return authn.ApplicationActor{}, false
		}
	}
	return actor, true
}

func optionalPlatformSession(r *http.Request) (authn.ApplicationActor, bool) {
	return authn.ApplicationActorFromContext(r.Context())
}

func recordRequestAudit(r *http.Request, action string, resourceType string, resourceID string, outcome string, detail map[string]string) {
	// 业务操作可以在未登录的本地开发模式下运行；没有会话时不写审计。
	// 当后续把生成、部署等接口全部收口到登录态后，这里会成为统一审计入口。
	session, ok := optionalPlatformSession(r)
	if !ok {
		return
	}
	currentPlatformService().RecordActorAuditAt(session.UserID, action, resourceType, resourceID, outcome, detail, time.Now().UTC())
}

func bearerToken(r *http.Request) string {
	// 仅接受标准 Authorization: Bearer <token> 格式，其他格式直接视为未登录。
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
