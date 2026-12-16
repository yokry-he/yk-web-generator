package generator

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

type ProjectRequest struct {
	Name         string            `json:"name"`
	Description  string            `json:"description"`
	Frontend     string            `json:"frontend"`
	Backend      string            `json:"backend"`
	Features     []string          `json:"features"`
	DesignMode   string            `json:"designMode"`
	Template     string            `json:"template"`
	IndustryPack string            `json:"industryPack"`
	Presets      []string          `json:"presets"`
	ThemeIDs     []string          `json:"themeIds"`
	CustomThemes []ThemeOption     `json:"customThemes"`
	Variables    map[string]string `json:"variables"`
	DeliveryMode string            `json:"deliveryMode"`
	TargetDir    string            `json:"targetDir"`
	// Force 允许调用方在质量检查失败（quality gate 409）时强制打包或写盘。
	Force bool `json:"force,omitempty"`
}

type Blueprint struct {
	ID             string         `json:"id"`
	Name           string         `json:"name"`
	Summary        string         `json:"summary"`
	Stack          StackSelection `json:"stack"`
	Template       TemplateOption `json:"template"`
	IndustryPack   *IndustryPack  `json:"industryPack,omitempty"`
	Presets        []PresetOption `json:"presets"`
	Themes         []ThemeOption  `json:"themes"`
	Variables      []Variable     `json:"variables"`
	Routes         []Route        `json:"routes"`
	Modules        []Module       `json:"modules"`
	Files          []FilePlan     `json:"files"`
	Preview        Preview        `json:"preview"`
	Delivery       DeliveryPlan   `json:"delivery"`
	Quality        []QualityCheck `json:"quality"`
	NextSteps      []string       `json:"nextSteps"`
	Accessibility  []string       `json:"accessibility"`
	DesignDecision string         `json:"designDecision"`
}

type StackSelection struct {
	Frontend string `json:"frontend"`
	Backend  string `json:"backend"`
}

type Route struct {
	Path        string `json:"path"`
	Purpose     string `json:"purpose"`
	AccessLevel string `json:"accessLevel"`
}

type Module struct {
	Name           string   `json:"name"`
	Responsibility string   `json:"responsibility"`
	Includes       []string `json:"includes"`
}

type FilePlan struct {
	Path    string `json:"path"`
	Purpose string `json:"purpose"`
	Content string `json:"content,omitempty"`
}

type TemplateOption struct {
	ID                          string   `json:"id"`
	FamilyID                    string   `json:"familyId"`
	Prototype                   string   `json:"prototype"`
	Label                       string   `json:"label"`
	Description                 string   `json:"description"`
	Category                    string   `json:"category"`
	Tags                        []string `json:"tags"`
	Status                      string   `json:"status"`
	Version                     string   `json:"version"`
	Owner                       string   `json:"owner"`
	Source                      string   `json:"source"`
	License                     string   `json:"license"`
	RiskLevel                   string   `json:"riskLevel"`
	UpdatedAt                   string   `json:"updatedAt"`
	Compatibility               []string `json:"compatibility"`
	CompatibleIndustries        []string `json:"compatibleIndustries"`
	Variables                   []string `json:"variables"`
	OptionalVars                []string `json:"optionalVariables"`
	Presets                     []string `json:"presets"`
	RequiredPresets             []string `json:"requiredPresets"`
	Themes                      []string `json:"themes"`
	DefaultComponentLibrary     string   `json:"defaultComponentLibrary,omitempty"`
	DefaultComponentLibraries   []string `json:"defaultComponentLibraries,omitempty"`
	SupportedComponentLibraries []string `json:"supportedComponentLibraries,omitempty"`
	// SourceDir 指向 templates/ 下的磁盘模板目录（内含 source/ 源码树）。
	// 设置后生成走真实模板管线；未设置时回退到内置骨架管线。
	SourceStack  *StackSelection  `json:"sourceStack,omitempty"`
	SourceRoutes []Route          `json:"sourceRoutes,omitempty"`
	WebRoot      string           `json:"webRoot,omitempty"`
	SourceDir    string           `json:"sourceDir,omitempty"`
	Example      *TemplateExample `json:"example,omitempty"`
	Files        []TemplateFile   `json:"files"`
	Quality      []QualityCheck   `json:"quality"`
}

type TemplateExample struct {
	Path       string `json:"path"`
	PreviewURL string `json:"previewUrl"`
	OpenLabel  string `json:"openLabel"`
}

type TemplateFamily struct {
	ID          string   `json:"id"`
	Label       string   `json:"label"`
	Description string   `json:"description"`
	Category    string   `json:"category"`
	Examples    []string `json:"examples"`
	UseCases    []string `json:"useCases"`
	Tags        []string `json:"tags"`
}

type IndustryPack struct {
	ID                  string            `json:"id"`
	Label               string            `json:"label"`
	Description         string            `json:"description"`
	Sectors             []string          `json:"sectors"`
	RecommendedFamilies []string          `json:"recommendedFamilies"`
	DefaultVariables    map[string]string `json:"defaultVariables"`
	Sections            []string          `json:"sections"`
	Presets             []string          `json:"presets"`
}

type TemplateVersion struct {
	TemplateID string         `json:"templateId"`
	Version    string         `json:"version"`
	Status     string         `json:"status"`
	UpdatedAt  string         `json:"updatedAt"`
	Owner      string         `json:"owner"`
	Quality    []QualityCheck `json:"quality"`
}

type PresetOption struct {
	ID          string   `json:"id"`
	Label       string   `json:"label"`
	Description string   `json:"description"`
	Preview     string   `json:"preview"`
	Tags        []string `json:"tags"`
	Status      string   `json:"status"`
}

type ThemeOption struct {
	ID                 string                 `json:"id"`
	Label              string                 `json:"label"`
	Description        string                 `json:"description"`
	Mode               string                 `json:"mode"`
	Type               string                 `json:"type"`
	SeedColor          string                 `json:"seedColor,omitempty"`
	FrontendStack      string                 `json:"frontendStack,omitempty"`
	ComponentLibrary   string                 `json:"componentLibrary,omitempty"`
	ComponentLibraries []string               `json:"componentLibraries,omitempty"`
	ComponentTheme     *ComponentThemeOutput  `json:"componentTheme,omitempty"`
	ComponentThemes    []ComponentThemeOutput `json:"componentThemes,omitempty"`
	Tokens             map[string]string      `json:"tokens"`
	Tags               []string               `json:"tags"`
	// TokensV2 承载 API 边界解析来的 theme/v2 原始文档，仅供 writer 输出增量键
	// 与 dark 变体；不参与序列化，纯 v1 主题（空值）产物保持 byte 级不变。
	TokensV2 json.RawMessage `json:"-"`
}

type ComponentThemeOutput struct {
	LibraryID    string               `json:"libraryId"`
	LibraryLabel string               `json:"libraryLabel"`
	Stack        string               `json:"stack"`
	Files        []ComponentThemeFile `json:"files"`
}

type ComponentThemeFile struct {
	Path    string `json:"path"`
	Purpose string `json:"purpose"`
	Content string `json:"content,omitempty"`
}

type Variable struct {
	Key         string `json:"key"`
	Label       string `json:"label"`
	Value       string `json:"value"`
	Placeholder string `json:"placeholder"`
}

type Preview struct {
	Title      string   `json:"title"`
	Subtitle   string   `json:"subtitle"`
	PrimaryCTA string   `json:"primaryCta"`
	Sections   []string `json:"sections"`
	Badges     []string `json:"badges"`
}

type DeliveryPlan struct {
	Mode      string `json:"mode"`
	TargetDir string `json:"targetDir,omitempty"`
	ZipName   string `json:"zipName"`
}

type QualityCheck struct {
	ID       string `json:"id"`
	Label    string `json:"label"`
	Status   string `json:"status"`
	Detail   string `json:"detail"`
	Severity string `json:"severity"`
}

type TemplateFile struct {
	Path      string   `json:"path"`
	Purpose   string   `json:"purpose"`
	Required  bool     `json:"required"`
	Variables []string `json:"variables"`
}

type TemplateScanResult struct {
	Syntax            string   `json:"syntax"`
	Variables         []string `json:"variables"`
	RequiredVariables []string `json:"requiredVariables"`
	MissingVariables  []string `json:"missingVariables"`
	ExtraVariables    []string `json:"extraVariables"`
	Coverage          int      `json:"coverage"`
}

type StackOption struct {
	ID          string   `json:"id"`
	Label       string   `json:"label"`
	Description string   `json:"description"`
	Tags        []string `json:"tags"`
}

type StackCatalogResponse struct {
	Frontends        []StackOption    `json:"frontends"`
	Backends         []StackOption    `json:"backends"`
	Features         []StackOption    `json:"features"`
	TemplateFamilies []TemplateFamily `json:"templateFamilies"`
	IndustryPacks    []IndustryPack   `json:"industryPacks"`
	Templates        []TemplateOption `json:"templates"`
	Presets          []PresetOption   `json:"presets"`
	Themes           []ThemeOption    `json:"themes"`
	Variables        []Variable       `json:"variables"`
}

var slugPattern = regexp.MustCompile(`[^a-z0-9-]+`)

func StackCatalog() StackCatalogResponse {
	return StackCatalogResponse{
		Frontends: []StackOption{
			{ID: "vue", Label: "Vue 3", Description: "Composition API, TypeScript, Vite, VueUse.", Tags: []string{"recommended", "spa"}},
			{ID: "react", Label: "React", Description: "TypeScript SPA with component-first architecture.", Tags: []string{"supported"}},
		},
		Backends: []StackOption{
			{ID: "none", Label: "Static", Description: "Standalone frontend without a backend."},
			{ID: "nestjs", Label: "NestJS", Description: "NestJS, Prisma and MySQL."},
			{ID: "go", Label: "Go", Description: "Fast standard-library API server with clear module boundaries.", Tags: []string{"recommended", "api"}},
			{ID: "python", Label: "Python", Description: "FastAPI-oriented service for data-heavy apps.", Tags: []string{"supported"}},
			{ID: "java", Label: "Java", Description: "Spring Boot-oriented backend for enterprise workflows.", Tags: []string{"supported"}},
		},
		Features: []StackOption{
			{ID: "auth", Label: "Auth", Description: "Login, session handling, role-aware navigation.", Tags: []string{"security"}},
			{ID: "dashboard", Label: "Dashboard", Description: "Operational overview with metrics and recent activity.", Tags: []string{"ui"}},
			{ID: "api-client", Label: "API Client", Description: "Typed frontend client and error handling.", Tags: []string{"frontend"}},
			{ID: "admin", Label: "Admin", Description: "Settings, user management, and audit-friendly operations.", Tags: []string{"ops"}},
			{ID: "docs", Label: "Docs", Description: "Generated project notes and API docs.", Tags: []string{"content"}},
		},
		TemplateFamilies: templateFamilyCatalog(),
		IndustryPacks:    industryPackCatalog(),
		Templates:        templateCatalog(),
		Presets:          presetCatalog(),
		Themes:           themeCatalog(),
		Variables: defaultVariables(map[string]string{
			"brand.name":         "Yokry Studio",
			"brand.headline":     "Launch useful web experiences faster",
			"brand.tagline":      "A generated project with thoughtful defaults.",
			"brand.primaryCta":   "Get started",
			"brand.contactEmail": "hello@example.com",
		}),
	}
}

func TemplateFamilies() []TemplateFamily {
	return templateFamilyCatalog()
}

func IndustryPacks() []IndustryPack {
	return industryPackCatalog()
}

func Templates() []TemplateOption {
	return templateCatalog()
}

func TemplateVersions(id string) []TemplateVersion {
	template := selectTemplate(id)
	return []TemplateVersion{{
		TemplateID: template.ID,
		Version:    template.Version,
		Status:     template.Status,
		UpdatedAt:  template.UpdatedAt,
		Owner:      template.Owner,
		Quality:    template.Quality,
	}}
}

func Generate(req ProjectRequest) (Blueprint, error) {
	return generateWithResolved(req, nil)
}

// GenerateWithResolvedThemes 与 Generate 相同，但允许 API 边界把已从主题库
// 解析好的 DB 主题（tokens 拍平 v1、TokensV2 保留原文）并入选择目录。
// generator 保持纯函数：解析入参从边界传入，本包不感知任何存储。
func GenerateWithResolvedThemes(req ProjectRequest, resolved []ThemeOption) (Blueprint, error) {
	return generateWithResolved(req, resolved)
}

func generateWithResolved(req ProjectRequest, resolved []ThemeOption) (Blueprint, error) {
	name := normalizeName(req.Name)
	if name == "" {
		return Blueprint{}, errors.New("project name is required")
	}

	frontend := normalizeChoice(req.Frontend, "vue", []string{"vue", "react"})
	backend := normalizeChoice(req.Backend, "go", []string{"go", "java", "python"})
	features := normalizeFeatures(req.Features)
	template := selectTemplate(req.Template)
	if req.Template != "" && template.ID != req.Template {
		return Blueprint{}, fmt.Errorf("unknown template %q", req.Template)
	}
	if template.SourceDir != "" && template.SourceStack == nil {
		return Blueprint{}, fmt.Errorf("source manifest unavailable for %s", template.ID)
	}
	if stack := template.SourceStack; stack != nil {
		if (req.Frontend != "" && req.Frontend != stack.Frontend) || (req.Backend != "" && req.Backend != stack.Backend) {
			return Blueprint{}, fmt.Errorf("template %s requires %s / %s", template.ID, stack.Frontend, stack.Backend)
		}
		frontend, backend = stack.Frontend, stack.Backend
		features = nil
		if len(req.Features) > 0 {
			return Blueprint{}, fmt.Errorf("template %s has a fixed feature set", template.ID)
		}
		for _, id := range req.Presets {
			if !contains(template.Presets, id) {
				return Blueprint{}, fmt.Errorf("unsupported preset %s for %s", id, template.ID)
			}
		}
	}
	industryPack, hasIndustryPack := selectIndustryPack(req.IndustryPack)
	if strings.TrimSpace(req.IndustryPack) != "" && !hasIndustryPack {
		return Blueprint{}, fmt.Errorf("industry pack %q was not found", strings.TrimSpace(req.IndustryPack))
	}
	if hasIndustryPack && !templateSupportsIndustry(template, industryPack.ID) {
		return Blueprint{}, fmt.Errorf("industry pack %q is not compatible with template %q", industryPack.ID, template.ID)
	}
	presetIDs := mergeIDs(req.Presets, template.RequiredPresets)
	if hasIndustryPack && template.SourceStack == nil {
		presetIDs = mergeIDs(presetIDs, industryPack.Presets)
	}
	presets := selectPresets(presetIDs)
	themes := selectThemes(req.ThemeIDs, req.CustomThemes, resolved)
	variableInput := req.Variables
	if hasIndustryPack {
		variableInput = mergeVariables(industryPack.DefaultVariables, req.Variables)
	}
	variables := defaultVariables(variableInput)
	delivery := DeliveryPlan{
		Mode:      normalizeChoice(req.DeliveryMode, "download", []string{"download", "local"}),
		TargetDir: strings.TrimSpace(req.TargetDir),
		ZipName:   name + ".zip",
	}
	description := strings.TrimSpace(req.Description)
	if description == "" {
		description = variablesByKey(variables)["brand.tagline"]
	}

	files, err := filesFor(name, template.ID, frontend, backend, features, presets, themes, variables)
	if err != nil {
		return Blueprint{}, err
	}

	summaryLead := strings.TrimRight(description, ".。 ")
	summary := fmt.Sprintf("%s. Built with %s frontend, %s backend, and the %s template.", summaryLead, label(frontend), label(backend), template.Label)
	if hasIndustryPack {
		summary = fmt.Sprintf("%s. Built with %s frontend, %s backend, the %s template, and the %s industry pack.", summaryLead, label(frontend), label(backend), template.Label, industryPack.Label)
	}

	blueprint := Blueprint{
		ID:      name,
		Name:    titleFromSlug(name),
		Summary: summary,
		Stack: StackSelection{
			Frontend: frontend,
			Backend:  backend,
		},
		Template:       template,
		IndustryPack:   industryPackPointer(industryPack, hasIndustryPack),
		Presets:        presets,
		Themes:         themes,
		Variables:      variables,
		Routes:         routesFor(template.ID, features),
		Modules:        modulesFor(template.ID, frontend, backend, features, presets),
		Files:          files,
		Preview:        previewFor(template.ID, presets, variables, industryPackPointer(industryPack, hasIndustryPack)),
		Delivery:       delivery,
		Quality:        qualityChecks(files, variables, themes),
		NextSteps:      nextStepsFor(frontend, backend, features),
		Accessibility:  accessibilityChecklist(),
		DesignDecision: designDecision(req.DesignMode),
	}

	if template.SourceStack != nil {
		blueprint.Routes = template.SourceRoutes
		blueprint.Modules = []Module{{Name: template.Label, Responsibility: template.Description, Includes: template.Presets}}
		blueprint.NextSteps = []string{"Follow README.md in the exported project."}
		blueprint.Preview.Sections = nil
		for _, route := range template.SourceRoutes {
			blueprint.Preview.Sections = append(blueprint.Preview.Sections, route.Purpose)
		}
		blueprint.Template.Files = make([]TemplateFile, 0, len(files))
		for _, f := range files {
			blueprint.Template.Files = append(blueprint.Template.Files, TemplateFile{Path: f.Path, Purpose: f.Purpose, Required: true, Variables: []string{}})
		}
	}
	return blueprint, nil
}

func normalizeName(value string) string {
	slug := strings.ToLower(strings.TrimSpace(value))
	slug = strings.ReplaceAll(slug, "_", "-")
	slug = slugPattern.ReplaceAllString(slug, "-")
	slug = strings.Trim(slug, "-")
	for strings.Contains(slug, "--") {
		slug = strings.ReplaceAll(slug, "--", "-")
	}
	return slug
}

func normalizeChoice(value, fallback string, allowed []string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	for _, item := range allowed {
		if value == item {
			return value
		}
	}
	return fallback
}

func normalizeFeatures(features []string) []string {
	allowed := map[string]bool{
		"auth":       true,
		"dashboard":  true,
		"api-client": true,
		"admin":      true,
		"docs":       true,
	}
	seen := map[string]bool{}
	var clean []string
	for _, feature := range features {
		id := strings.ToLower(strings.TrimSpace(feature))
		if allowed[id] && !seen[id] {
			seen[id] = true
			clean = append(clean, id)
		}
	}
	if len(clean) == 0 {
		clean = []string{"dashboard", "api-client"}
	}
	sort.Strings(clean)
	return clean
}

func selectIndustryPack(id string) (IndustryPack, bool) {
	id = strings.TrimSpace(id)
	if id == "" {
		return IndustryPack{}, false
	}
	for _, pack := range industryPackCatalog() {
		if pack.ID == id {
			return pack, true
		}
	}
	return IndustryPack{}, false
}

func templateSupportsIndustry(template TemplateOption, industryID string) bool {
	for _, compatible := range template.CompatibleIndustries {
		if compatible == industryID {
			return true
		}
	}
	return false
}

func industryPackPointer(pack IndustryPack, ok bool) *IndustryPack {
	if !ok {
		return nil
	}
	return &pack
}

func mergeIDs(primary []string, defaults []string) []string {
	seen := map[string]bool{}
	merged := []string{}
	for _, values := range [][]string{primary, defaults} {
		for _, value := range values {
			id := strings.TrimSpace(value)
			if id == "" || seen[id] {
				continue
			}
			seen[id] = true
			merged = append(merged, id)
		}
	}
	return merged
}

func mergeVariables(defaults map[string]string, overrides map[string]string) map[string]string {
	merged := map[string]string{}
	for key, value := range defaults {
		merged[key] = value
	}
	for key, value := range overrides {
		merged[key] = value
	}
	return merged
}

func routesFor(template string, features []string) []Route {
	routes := routesByTemplate(template)
	if contains(features, "dashboard") {
		routes = append(routes, Route{Path: "/dashboard", Purpose: "Metrics, recent generated projects, and operational status.", AccessLevel: "member"})
	}
	if contains(features, "admin") {
		routes = append(routes, Route{Path: "/admin", Purpose: "Users, templates, permissions, and audit settings.", AccessLevel: "admin"})
	}
	if contains(features, "docs") {
		routes = append(routes, Route{Path: "/docs", Purpose: "Generated implementation notes and API references.", AccessLevel: "member"})
	}
	return routes
}

func modulesFor(template, frontend, backend string, features []string, presets []PresetOption) []Module {
	modules := []Module{
		{Name: "project-intake", Responsibility: "Capture requirements and normalize stack decisions.", Includes: []string{"form schema", "validation", "saved drafts"}},
		{Name: "blueprint-engine", Responsibility: "Convert intent into routes, modules, files, and next actions.", Includes: []string{backend + " API", "generation rules"}},
		{Name: template + "-template", Responsibility: "Provide a ready-to-run " + template + " project structure.", Includes: []string{frontend + " components", "responsive layout"}},
		{Name: "preview-workbench", Responsibility: "Review template output before exporting or scaffolding.", Includes: presetIDs(presets)},
	}
	if contains(features, "auth") {
		modules = append(modules, Module{Name: "identity", Responsibility: "Protect generated projects and personalize saved work.", Includes: []string{"login", "sessions", "roles"}})
	}
	if contains(features, "api-client") {
		modules = append(modules, Module{Name: "typed-api-client", Responsibility: "Keep frontend requests typed and predictable.", Includes: []string{"fetch wrapper", "error mapping", "response types"}})
	}
	return modules
}

func filesFor(projectID, template, frontend, backend string, features []string, presets []PresetOption, themes []ThemeOption, variables []Variable) ([]FilePlan, error) {
	values := variablesByKey(variables)
	// 磁盘模板管线：templates/<id>/source 存在时直接遍历真实模板源码树，
	// 文本文件做 $M{} 宏替换、二进制原样保留。预设与组件库适配对磁盘模板
	// 不注入代码，只记录在 blueprint 元数据（Presets/Themes 字段）中。
	if source, ok := resolveTemplateSource(template); ok {
		return filesFromTemplateSource(source, values, themes)
	}
	if selectTemplate(template).SourceDir != "" {
		return nil, fmt.Errorf("source directory unavailable for %s", template)
	}
	files := []FilePlan{
		{Path: "README.md", Purpose: "Run instructions and project conventions.", Content: readmeContent(projectID, template, frontend, backend, presets)},
		{Path: "frontend/package.json", Purpose: "Generated frontend package manifest.", Content: packageContent(projectID, frontend)},
		{Path: "frontend/index.html", Purpose: "Frontend HTML entry.", Content: strings.Replace(indexContent(), "/src/main.ts", "/"+strings.TrimPrefix(frontendMainPath(frontend), "frontend/"), 1)},
		{Path: frontendMainPath(frontend), Purpose: "Frontend bootstrap entry.", Content: mainContent(frontend)},
		{Path: backendPath(backend), Purpose: "Backend entrypoint and HTTP API.", Content: backendContent(backend)},
		{Path: frontendPath(frontend), Purpose: "Generated template application entry.", Content: appContent(frontend, template, presets)},
		{Path: "frontend/src/styles.css", Purpose: "Theme and preset styling.", Content: styleContent(presets)},
		{Path: "frontend/src/theme/tokens.css", Purpose: "Selected theme CSS tokens.", Content: themeCSSContent(themes)},
		{Path: "frontend/src/theme/themes.ts", Purpose: "Selected theme metadata.", Content: themeTSContent(themes)},
		{Path: "frontend/src/presets.ts", Purpose: "Enabled feature preset metadata.", Content: presetContent(presets)},
	}
	if frontend == "vue" {
		files = append(files, FilePlan{Path: "frontend/vite.config.ts", Purpose: "Vue SFC support.", Content: "import {defineConfig} from 'vite'\nimport vue from '@vitejs/plugin-vue'\nexport default defineConfig({plugins:[vue()]})\n"},
			FilePlan{Path: "frontend/tsconfig.json", Purpose: "Vue type checking.", Content: `{"compilerOptions":{"target":"ES2022","module":"ESNext","moduleResolution":"Bundler","strict":true,"skipLibCheck":true,"resolveJsonModule":true},"include":["src/**/*.ts","src/**/*.vue"]}`})
	} else {
		files = append(files, FilePlan{Path: "frontend/vite.config.ts", Purpose: "React JSX transform.", Content: "import {defineConfig} from 'vite'\nexport default defineConfig({esbuild:{jsx:'automatic'}})\n"})
	}
	if backend == "go" {
		files = append(files, FilePlan{Path: "backend/go.mod", Purpose: "Independent Go module.", Content: "module " + projectID + "/api\n\ngo 1.22\n"})
	}
	if backend == "python" {
		files = append(files, FilePlan{Path: "backend/requirements.txt", Purpose: "API dependencies.", Content: "fastapi\nuvicorn\n"})
	}
	files = append(files, componentThemeFiles(frontend, themes)...)
	if contains(features, "api-client") {
		files = append(files, FilePlan{Path: "frontend/src/composables/useApi.ts", Purpose: "Typed API request helper.", Content: apiClientContent()})
	}
	if contains(features, "docs") {
		files = append(files, FilePlan{Path: "docs/API.md", Purpose: "Generated API endpoint documentation."})
	}
	for index, file := range files {
		if strings.TrimSpace(file.Content) == "" {
			continue
		}
		rendered, err := renderSourceFile(file.Path, file.Content, values, themes)
		if err != nil {
			return nil, err
		}
		files[index].Content = rendered
	}
	brand := map[string]string{}
	for _, key := range []string{"name", "headline", "tagline", "primaryCta", "contactEmail"} {
		brand[key] = values["brand."+key]
	}
	payload, err := json.MarshalIndent(brand, "", "  ")
	if err != nil {
		return nil, err
	}
	files = append(files, FilePlan{Path: "frontend/src/brand.json", Purpose: "Editable brand copy.", Content: string(payload) + "\n"})
	return files, nil
}

func templateFamilyCatalog() []TemplateFamily {
	return []TemplateFamily{
		{ID: "brand-marketing", Label: "Brand Marketing", Description: "Marketing pages for brand presence, conversion, campaigns, and franchise growth.", Category: "品牌营销", Examples: []string{"官网", "产品落地页", "活动页", "招商加盟页"}, UseCases: []string{"企业展示", "获客转化", "活动传播"}, Tags: []string{"marketing", "landing"}},
		{ID: "enterprise-portal", Label: "Enterprise Portal", Description: "Authenticated entry points for customers, vendors, members, and internal services.", Category: "企业门户", Examples: []string{"企业门户", "客户门户", "供应商门户", "会员中心"}, UseCases: []string{"服务入口", "资料查询", "状态追踪"}, Tags: []string{"portal", "auth"}},
		{ID: "management-system", Label: "Management System", Description: "Operational workspaces with dense tables, filters, settings, and audit-friendly flows.", Category: "管理系统", Examples: []string{"通用后台", "CRM", "ERP 轻量版", "OA 审批", "库存管理"}, UseCases: []string{"企业内部运营", "数据维护", "审批管理"}, Tags: []string{"admin", "ops"}},
		{ID: "ecommerce", Label: "Ecommerce", Description: "Transaction and inquiry sites for products, services, subscriptions, and bookings.", Category: "电商交易", Examples: []string{"B2C 商城", "B2B 询价站", "订阅会员", "预约预订"}, UseCases: []string{"商品销售", "订单处理", "线索收集"}, Tags: []string{"commerce", "orders"}},
		{ID: "content-publishing", Label: "Content Publishing", Description: "Content-heavy sites with categories, search, articles, docs, and knowledge bases.", Category: "内容出版", Examples: []string{"博客", "新闻站", "文档中心", "知识库", "帮助中心"}, UseCases: []string{"内容管理", "知识沉淀", "搜索浏览"}, Tags: []string{"content", "docs"}},
		{ID: "education-training", Label: "Education Training", Description: "Learning and training experiences with course catalogs, schedules, and practice flows.", Category: "教育培训", Examples: []string{"课程官网", "在线课程", "培训机构", "题库练习"}, UseCases: []string{"课程展示", "报名", "学习练习"}, Tags: []string{"education", "learning"}},
		{ID: "data-dashboard", Label: "Data Dashboard", Description: "BI, report, metric, and monitoring surfaces for operational decision making.", Category: "数据看板", Examples: []string{"BI 看板", "运营大屏", "报表中心", "指标监控"}, UseCases: []string{"数据展示", "趋势分析", "运营决策"}, Tags: []string{"dashboard", "analytics"}},
		{ID: "tool-application", Label: "Tool Application", Description: "Focused utility applications centered on input, output, history, and saved results.", Category: "工具应用", Examples: []string{"表单工具", "转换器", "计算器", "文件处理", "AI 对话工具"}, UseCases: []string{"单点功能产品", "效率工具", "文件处理"}, Tags: []string{"tool", "utility"}},
		{ID: "community", Label: "Community", Description: "User-generated content and interaction systems with moderation and feedback patterns.", Category: "社区互动", Examples: []string{"论坛", "问答", "评价反馈", "用户投稿"}, UseCases: []string{"用户内容", "互动反馈", "社群运营"}, Tags: []string{"community", "ugc"}},
		{ID: "creator-site", Label: "Creator Site", Description: "Personal and creator brand sites for work, resumes, cases, and visual portfolios.", Category: "个人创作", Examples: []string{"个人主页", "作品集", "简历站", "摄影/设计展示"}, UseCases: []string{"个人品牌", "作品展示", "求职展示"}, Tags: []string{"creator", "portfolio"}},
		{ID: "industry-service", Label: "Industry Service", Description: "Local and professional service sites driven by industry packs and booking/contact patterns.", Category: "行业服务", Examples: []string{"餐饮", "酒店", "房产", "诊所", "律所", "美业", "物流"}, UseCases: []string{"行业交付包", "预约咨询", "门店服务"}, Tags: []string{"service", "industry"}},
		{ID: "playful-interactive", Label: "Playful Interactive", Description: "Lightweight interactive campaigns and playful pages for sharing and events.", Category: "趣味互动", Examples: []string{"抽奖", "测试", "小游戏", "节日活动页"}, UseCases: []string{"活动传播", "互动分享", "营销玩法"}, Tags: []string{"interactive", "campaign"}},
	}
}

func industryPackCatalog() []IndustryPack {
	return []IndustryPack{
		{ID: "education", Label: "Education", Description: "Defaults for schools, course providers, training organizations, and learning products.", Sectors: []string{"学校", "在线课程", "培训机构", "题库"}, RecommendedFamilies: []string{"education-training", "brand-marketing", "content-publishing", "enterprise-portal"}, DefaultVariables: map[string]string{"industry.name": "Education", "industry.primaryObject": "Course", "industry.primaryAction": "Enroll"}, Sections: []string{"Course catalog", "Teacher profiles", "Schedule", "Registration", "Learning resources"}, Presets: []string{"theme-switch", "i18n", "responsive-nav", "analytics-cards"}},
		{ID: "restaurant", Label: "Restaurant", Description: "Defaults for restaurants, cafes, catering, and booking-oriented food businesses.", Sectors: []string{"餐厅", "咖啡馆", "外卖", "宴会"}, RecommendedFamilies: []string{"industry-service", "ecommerce", "brand-marketing"}, DefaultVariables: map[string]string{"industry.name": "Restaurant", "industry.primaryObject": "Menu", "industry.primaryAction": "Book a table"}, Sections: []string{"Menu", "Reservation", "Locations", "Promotions", "Reviews"}, Presets: []string{"theme-switch", "i18n", "responsive-nav", "analytics-cards"}},
		{ID: "real-estate", Label: "Real Estate", Description: "Defaults for property listing, agency, rental, and inquiry workflows.", Sectors: []string{"房产中介", "租赁", "新房", "商业地产"}, RecommendedFamilies: []string{"industry-service", "ecommerce", "enterprise-portal", "data-dashboard"}, DefaultVariables: map[string]string{"industry.name": "Real Estate", "industry.primaryObject": "Property", "industry.primaryAction": "Book a viewing"}, Sections: []string{"Listings", "Filters", "Agent profiles", "Viewing booking", "Mortgage notes"}, Presets: []string{"theme-switch", "i18n", "responsive-nav", "data-table"}},
		{ID: "healthcare", Label: "Healthcare", Description: "Defaults for clinics, wellness centers, appointment flows, and patient information portals.", Sectors: []string{"诊所", "体检", "康复", "健康管理"}, RecommendedFamilies: []string{"industry-service", "enterprise-portal", "content-publishing"}, DefaultVariables: map[string]string{"industry.name": "Healthcare", "industry.primaryObject": "Service", "industry.primaryAction": "Book appointment"}, Sections: []string{"Departments", "Doctor profiles", "Appointment", "Patient guidance", "FAQ"}, Presets: []string{"theme-switch", "i18n", "responsive-nav", "auth-shell"}},
		{ID: "legal", Label: "Legal", Description: "Defaults for law firms, consulting, case intake, and professional service sites.", Sectors: []string{"律所", "咨询", "合同服务", "知识产权"}, RecommendedFamilies: []string{"industry-service", "content-publishing", "enterprise-portal"}, DefaultVariables: map[string]string{"industry.name": "Legal", "industry.primaryObject": "Practice area", "industry.primaryAction": "Request consultation"}, Sections: []string{"Practice areas", "Case studies", "Attorney profiles", "Consultation form", "Insights"}, Presets: []string{"theme-switch", "i18n", "responsive-nav", "data-table"}},
		{ID: "manufacturing", Label: "Manufacturing", Description: "Defaults for manufacturers, suppliers, product catalogs, and B2B inquiry flows.", Sectors: []string{"制造", "工厂", "供应链", "设备"}, RecommendedFamilies: []string{"ecommerce", "industry-service", "data-dashboard", "enterprise-portal"}, DefaultVariables: map[string]string{"industry.name": "Manufacturing", "industry.primaryObject": "Product line", "industry.primaryAction": "Request quote"}, Sections: []string{"Product catalog", "Capabilities", "Certifications", "Inquiry", "Factory overview"}, Presets: []string{"theme-switch", "i18n", "responsive-nav", "data-table"}},
		{ID: "logistics", Label: "Logistics", Description: "Defaults for shipping, freight, warehousing, and tracking-oriented service sites.", Sectors: []string{"物流", "仓储", "货运", "跨境"}, RecommendedFamilies: []string{"industry-service", "enterprise-portal", "data-dashboard"}, DefaultVariables: map[string]string{"industry.name": "Logistics", "industry.primaryObject": "Shipment", "industry.primaryAction": "Track shipment"}, Sections: []string{"Service lanes", "Tracking", "Quote request", "Warehouse network", "Operations metrics"}, Presets: []string{"theme-switch", "i18n", "responsive-nav", "data-table", "analytics-cards"}},
		{ID: "beauty", Label: "Beauty", Description: "Defaults for salons, beauty clinics, appointment booking, and membership marketing.", Sectors: []string{"美业", "美容", "美发", "医美"}, RecommendedFamilies: []string{"industry-service", "ecommerce", "brand-marketing"}, DefaultVariables: map[string]string{"industry.name": "Beauty", "industry.primaryObject": "Treatment", "industry.primaryAction": "Book service"}, Sections: []string{"Services", "Pricing", "Booking", "Before and after", "Membership"}, Presets: []string{"theme-switch", "i18n", "responsive-nav", "analytics-cards"}},
	}
}

func templateCatalog() []TemplateOption {
	defaultVariables := []string{"brand.name", "brand.headline", "brand.tagline", "brand.primaryCta", "brand.contactEmail"}
	optionalVariables := []string{"seo.title", "seo.description", "theme.default"}
	defaultPresets := []string{"theme-switch", "i18n", "responsive-nav"}
	defaultThemes := []string{"mist", "sage", "sky", "rose", "sand"}
	allIndustries := []string{"education", "restaurant", "real-estate", "healthcare", "legal", "manufacturing", "logistics", "beauty"}
	templates := []TemplateOption{
		commercialTemplate("official-site", "brand-marketing", "marketing-page", "Official Site", "Brand homepage with hero, sections, and conversion actions.", "品牌营销", []string{"marketing", "landing"}, "published", "1.3.0", "Growth Design", "low", []string{"vue", "react", "go", "python", "java"}, defaultVariables, optionalVariables, defaultPresets, []string{}, defaultThemes, allIndustries),
		commercialTemplate("product-landing", "brand-marketing", "marketing-page", "Product Landing Page", "Conversion-focused product page with proof, pricing, and lead capture.", "品牌营销", []string{"marketing", "saas", "conversion"}, "published", "1.0.0", "Growth Design", "low", []string{"vue", "react", "go", "python"}, defaultVariables, []string{"pricing.plan", "lead.formTitle"}, defaultPresets, []string{}, defaultThemes, allIndustries),
		commercialTemplate("enterprise-portal", "enterprise-portal", "portal", "Enterprise Portal", "Authenticated service entry for customers, vendors, or members.", "企业门户", []string{"portal", "member"}, "published", "1.0.0", "Platform UX", "medium", []string{"vue", "react", "go", "java"}, defaultVariables, []string{"portal.audience", "portal.supportEmail"}, []string{"theme-switch", "i18n", "responsive-nav", "auth-shell", "data-table"}, []string{"auth-shell"}, defaultThemes, allIndustries),
		commercialTemplate("customer-portal", "enterprise-portal", "portal", "Customer Portal", "Self-service customer workspace with requests, documents, and status views.", "企业门户", []string{"portal", "customer-service"}, "published", "1.0.0", "Platform UX", "medium", []string{"vue", "react", "go", "java"}, defaultVariables, []string{"portal.ticketLabel", "portal.documentLabel"}, []string{"theme-switch", "i18n", "responsive-nav", "auth-shell", "data-table"}, []string{"auth-shell"}, defaultThemes, allIndustries),
		commercialTemplate("admin-system", "management-system", "admin-shell", "Admin System", "Dense dashboard shell with tables, filters, and settings.", "管理系统", []string{"dashboard", "ops"}, "published", "1.4.0", "Platform UX", "medium", []string{"vue", "react", "go", "java"}, defaultVariables, []string{"auth.provider", "table.pageSize", "audit.enabled"}, []string{"theme-switch", "i18n", "responsive-nav", "data-table", "analytics-cards", "auth-shell"}, []string{"data-table"}, defaultThemes, allIndustries),
		commercialTemplate("crm-system", "management-system", "admin-shell", "CRM System", "Lead, customer, pipeline, and follow-up management workspace.", "管理系统", []string{"crm", "sales", "data"}, "published", "1.0.0", "Platform UX", "medium", []string{"vue", "react", "go", "java"}, defaultVariables, []string{"crm.pipelineName", "crm.leadSource"}, []string{"theme-switch", "i18n", "responsive-nav", "data-table", "analytics-cards", "auth-shell"}, []string{"data-table"}, defaultThemes, allIndustries),
		commercialTemplate("ecommerce-store", "ecommerce", "commerce", "Ecommerce Store", "B2C storefront with product listing, cart, order, and payment-ready structure.", "电商交易", []string{"commerce", "retail", "orders"}, "published", "1.0.0", "Commerce Team", "medium", []string{"vue", "react", "go", "python", "java"}, defaultVariables, []string{"commerce.currency", "commerce.fulfillment"}, []string{"theme-switch", "i18n", "responsive-nav", "data-table", "analytics-cards"}, []string{}, defaultThemes, []string{"restaurant", "real-estate", "healthcare", "manufacturing", "logistics", "beauty", "retail"}),
		commercialTemplate("b2b-inquiry-site", "ecommerce", "commerce", "B2B Inquiry Site", "Catalog and inquiry workflow for wholesale, manufacturing, and service sales.", "电商交易", []string{"commerce", "b2b", "lead"}, "published", "1.0.0", "Commerce Team", "low", []string{"vue", "react", "go", "python"}, defaultVariables, []string{"inquiry.formTitle", "product.catalogName"}, []string{"theme-switch", "i18n", "responsive-nav", "data-table"}, []string{}, defaultThemes, []string{"manufacturing", "logistics", "legal", "real-estate"}),
		commercialTemplate("content-hub", "content-publishing", "content-site", "Content Hub", "Article, news, resource, and search-oriented publishing site.", "内容出版", []string{"content", "search", "publishing"}, "published", "1.0.0", "Content Systems", "low", []string{"vue", "react", "go", "python"}, defaultVariables, []string{"content.primaryTopic", "content.authorName"}, []string{"theme-switch", "i18n", "responsive-nav"}, []string{}, defaultThemes, allIndustries),
		commercialTemplate("docs-center", "content-publishing", "content-site", "Docs Center", "Documentation and help center shell with categories, search, and article pages.", "内容出版", []string{"docs", "knowledge-base"}, "published", "1.0.0", "Content Systems", "low", []string{"vue", "react", "go", "python"}, defaultVariables, []string{"docs.productName", "docs.supportUrl"}, []string{"theme-switch", "i18n", "responsive-nav"}, []string{}, defaultThemes, allIndustries),
		commercialTemplate("education-course-site", "education-training", "learning-site", "Course Site", "Course marketing, catalog, registration, and learning path structure.", "教育培训", []string{"education", "course"}, "published", "1.0.0", "Learning Team", "low", []string{"vue", "react", "go", "python"}, defaultVariables, []string{"course.category", "course.level"}, []string{"theme-switch", "i18n", "responsive-nav", "analytics-cards"}, []string{}, defaultThemes, []string{"education"}),
		commercialTemplate("training-center", "education-training", "learning-site", "Training Center", "Training organization site with classes, schedules, enrollment, and resources.", "教育培训", []string{"education", "training", "booking"}, "published", "1.0.0", "Learning Team", "low", []string{"vue", "react", "go", "python"}, defaultVariables, []string{"training.scheduleName", "training.location"}, []string{"theme-switch", "i18n", "responsive-nav", "data-table"}, []string{}, defaultThemes, []string{"education"}),
		commercialTemplate("data-dashboard", "data-dashboard", "dashboard", "Data Dashboard", "BI-style dashboard with KPI cards, charts, filters, and report routes.", "数据看板", []string{"dashboard", "bi", "analytics"}, "published", "1.0.0", "Analytics Team", "medium", []string{"vue", "react", "go", "python", "java"}, defaultVariables, []string{"dashboard.primaryMetric", "dashboard.refreshInterval"}, []string{"theme-switch", "i18n", "responsive-nav", "data-table", "analytics-cards"}, []string{"analytics-cards"}, defaultThemes, allIndustries),
		commercialTemplate("report-center", "data-dashboard", "dashboard", "Report Center", "Operational report center with saved views, tables, and export-friendly layouts.", "数据看板", []string{"reports", "analytics", "data"}, "published", "1.0.0", "Analytics Team", "medium", []string{"vue", "react", "go", "python", "java"}, defaultVariables, []string{"report.defaultPeriod", "report.owner"}, []string{"theme-switch", "i18n", "responsive-nav", "data-table", "analytics-cards"}, []string{"data-table"}, defaultThemes, allIndustries),
		commercialTemplate("tool-site", "tool-application", "tool-workspace", "Tool Site", "Focused utility interface with input, output, and history.", "工具应用", []string{"utility"}, "published", "1.2.0", "Tooling Team", "low", []string{"vue", "react", "go", "python"}, defaultVariables, []string{"tool.inputLabel", "tool.outputLabel"}, []string{"theme-switch", "i18n", "responsive-nav", "data-table"}, []string{}, defaultThemes, allIndustries),
		commercialTemplate("ai-chat-tool", "tool-application", "tool-workspace", "AI Chat Tool", "Prompt, chat, transcript, and saved output shell for AI-assisted tools.", "工具应用", []string{"utility", "ai", "chat"}, "draft", "0.9.0", "Tooling Team", "medium", []string{"vue", "react", "go", "python"}, defaultVariables, []string{"ai.modelName", "ai.promptPlaceholder"}, []string{"theme-switch", "i18n", "responsive-nav", "auth-shell"}, []string{}, defaultThemes, allIndustries),
		commercialTemplate("community-forum", "community", "community", "Community Forum", "Forum and user-generated content shell with categories and moderation routes.", "社区互动", []string{"community", "ugc"}, "published", "1.0.0", "Community Team", "medium", []string{"vue", "react", "go", "python", "java"}, defaultVariables, []string{"community.topicName", "moderation.enabled"}, []string{"theme-switch", "i18n", "responsive-nav", "auth-shell", "data-table"}, []string{"auth-shell"}, defaultThemes, allIndustries),
		commercialTemplate("feedback-board", "community", "community", "Feedback Board", "Public or member feedback collection board with status and voting patterns.", "社区互动", []string{"feedback", "ugc", "product"}, "published", "1.0.0", "Community Team", "medium", []string{"vue", "react", "go", "python"}, defaultVariables, []string{"feedback.topicLabel", "feedback.voteLabel"}, []string{"theme-switch", "i18n", "responsive-nav", "auth-shell", "data-table"}, []string{}, defaultThemes, allIndustries),
		commercialTemplate("personal-homepage", "creator-site", "creator-site", "Personal Homepage", "Portfolio-style personal site with profile, work, and contact.", "个人创作", []string{"portfolio"}, "published", "1.1.0", "Creator Experience", "low", []string{"vue", "react", "go"}, defaultVariables, optionalVariables, defaultPresets, []string{}, defaultThemes, allIndustries),
		commercialTemplate("portfolio-site", "creator-site", "creator-site", "Portfolio Site", "Case-study portfolio for designers, studios, consultants, and creators.", "个人创作", []string{"portfolio", "case-study"}, "published", "1.0.0", "Creator Experience", "low", []string{"vue", "react", "go"}, defaultVariables, []string{"portfolio.caseStudyLabel", "person.availability"}, defaultPresets, []string{}, defaultThemes, allIndustries),
		commercialTemplate("industry-service-site", "industry-service", "service-site", "Industry Service Site", "Reusable service business shell for local and professional service industries.", "行业服务", []string{"service", "industry"}, "published", "1.0.0", "Industry Solutions", "low", []string{"vue", "react", "go", "python"}, defaultVariables, []string{"service.primaryService", "service.bookingLabel"}, []string{"theme-switch", "i18n", "responsive-nav", "analytics-cards"}, []string{}, defaultThemes, allIndustries),
		commercialTemplate("restaurant-site", "industry-service", "service-site", "Restaurant Site", "Restaurant service shell with menu, booking, locations, and promotions.", "行业服务", []string{"restaurant", "service", "booking"}, "published", "1.0.0", "Industry Solutions", "low", []string{"vue", "react", "go", "python"}, defaultVariables, []string{"restaurant.cuisine", "booking.phone"}, []string{"theme-switch", "i18n", "responsive-nav", "analytics-cards"}, []string{}, defaultThemes, []string{"restaurant"}),
		commercialTemplate("fun-site", "playful-interactive", "interactive-page", "Fun Site", "Playful interactive page for lightweight experiments.", "趣味互动", []string{"playful"}, "draft", "0.8.0", "Creative Lab", "medium", []string{"vue", "react"}, defaultVariables, []string{"share.title", "share.description"}, []string{"theme-switch", "responsive-nav", "analytics-cards"}, []string{}, defaultThemes, allIndustries),
		commercialTemplate("lottery-campaign", "playful-interactive", "interactive-page", "Lottery Campaign", "Campaign microsite with draw, share, prize, and result states.", "趣味互动", []string{"campaign", "interactive"}, "draft", "0.9.0", "Creative Lab", "medium", []string{"vue", "react"}, defaultVariables, []string{"campaign.prizeName", "share.description"}, []string{"theme-switch", "responsive-nav", "analytics-cards"}, []string{}, defaultThemes, allIndustries),
	}
	for index := range templates {
		switch templates[index].ID {
		case "official-site":
			templates[index].SourceDir = "official-site-vue-go"
		case "personal-homepage":
			templates[index].SourceDir = "personal-homepage-vue"
		case "admin-system":
			templates[index].SourceDir = "admin-system-vue-nest"
		}
		templates[index].Files = templateFilesFor(templates[index].ID, templates[index].FamilyID)
		if dir := templates[index].SourceDir; dir != "" {
			manifest, ok := readTemplateManifest(filepath.Join(templatesDirResolver(), dir, "manifest.json"))
			if ok && manifest.WebRoot != "" {
				entry := &templates[index]
				entry.SourceStack = &StackSelection{Frontend: manifest.Frontend, Backend: manifest.Backend}
				entry.Compatibility = []string{manifest.Frontend, manifest.Backend}
				entry.SourceRoutes = manifest.Routes
				entry.Files = nil
				for _, file := range manifest.EntryFiles {
					entry.Files = append(entry.Files, TemplateFile{Path: file, Required: true, Purpose: templateSourceFilePurpose(file)})
				}
				entry.WebRoot = manifest.WebRoot
				entry.Version = manifest.Version
				entry.Variables = manifest.RequiredVariables
				entry.OptionalVars = append([]string{}, manifest.OptionalVariables...)
				entry.RequiredPresets = append([]string{}, manifest.SupportedPresets...)
				entry.Presets = entry.RequiredPresets
			}
		}
		templates[index].Files = normalizeTemplateFiles(templates[index].Files)
		templates[index].Quality = templateGovernanceChecks(templates[index])
	}
	return templates
}

func commercialTemplate(id, familyID, prototype, label, description, category string, tags []string, status, version, owner, riskLevel string, compatibility, variables, optionalVars, presets, requiredPresets, themes, compatibleIndustries []string) TemplateOption {
	defaultComponentLibraries := defaultComponentLibrariesFor(compatibility, prototype)
	return TemplateOption{
		ID:                          id,
		FamilyID:                    familyID,
		Prototype:                   prototype,
		Label:                       label,
		Description:                 description,
		Category:                    category,
		Tags:                        tags,
		Status:                      status,
		Version:                     version,
		Owner:                       owner,
		Source:                      "built-in",
		License:                     "Commercial internal",
		RiskLevel:                   riskLevel,
		UpdatedAt:                   "2026-06-09",
		Compatibility:               compatibility,
		CompatibleIndustries:        compatibleIndustries,
		Variables:                   variables,
		OptionalVars:                optionalVars,
		Presets:                     presets,
		RequiredPresets:             requiredPresets,
		Themes:                      themes,
		DefaultComponentLibrary:     firstString(defaultComponentLibraries),
		DefaultComponentLibraries:   defaultComponentLibraries,
		SupportedComponentLibraries: supportedComponentLibrariesFor(compatibility),
	}
}

func defaultComponentLibrariesFor(compatibility []string, prototype string) []string {
	stacks := setFromStrings(compatibility)
	switch {
	case strings.Contains(prototype, "admin") || strings.Contains(prototype, "dashboard") || strings.Contains(prototype, "portal"):
		if stacks["vue"] {
			return []string{"naive-ui"}
		}
		if stacks["react"] {
			return []string{"ant-design"}
		}
	case stacks["vue"]:
		return []string{"element-plus"}
	case stacks["react"]:
		return []string{"mui"}
	}
	return []string{}
}

func supportedComponentLibrariesFor(compatibility []string) []string {
	stacks := setFromStrings(compatibility)
	libraries := []string{}
	if stacks["vue"] {
		libraries = append(libraries, "element-plus", "naive-ui", "arco-vue", "tdesign-vue", "ant-design-vue")
	}
	if stacks["react"] {
		libraries = append(libraries, "ant-design", "mui", "chakra-ui", "mantine", "arco-react")
	}
	return libraries
}

func firstString(values []string) string {
	if len(values) == 0 {
		return ""
	}
	return values[0]
}

func templateFilesFor(_ string, familyID string) []TemplateFile {
	files := []TemplateFile{
		{Path: "README.md", Purpose: "Run instructions and project conventions.", Required: true, Variables: []string{"brand.name", "brand.headline", "brand.tagline", "brand.primaryCta"}},
		{Path: "frontend/package.json", Purpose: "Frontend package manifest.", Required: true},
		{Path: "frontend/index.html", Purpose: "Frontend HTML entry.", Required: true, Variables: []string{"brand.name"}},
		{Path: "frontend/src/App.*", Purpose: "Generated template application entry.", Required: true, Variables: []string{"brand.name", "brand.headline", "brand.tagline", "brand.primaryCta"}},
		{Path: "frontend/src/styles.css", Purpose: "Theme and preset styling.", Required: true, Variables: []string{"brand.contactEmail"}},
		{Path: "frontend/src/theme/tokens.css", Purpose: "Selected theme CSS tokens.", Required: true},
		{Path: "frontend/src/presets.ts", Purpose: "Enabled feature preset metadata.", Required: true},
		{Path: "backend/*", Purpose: "Backend entrypoint and health API.", Required: true, Variables: []string{"brand.name"}},
	}
	switch familyID {
	case "brand-marketing":
		files = append(files, TemplateFile{Path: "frontend/src/sections/*", Purpose: "Marketing page sections.", Required: false})
	case "enterprise-portal":
		files = append(files, TemplateFile{Path: "frontend/src/modules/portal/*", Purpose: "Authenticated portal modules.", Required: false})
	case "management-system":
		files = append(files,
			TemplateFile{Path: "frontend/src/modules/records/*", Purpose: "Management table module.", Required: false},
			TemplateFile{Path: "frontend/src/modules/settings/*", Purpose: "Workspace settings module.", Required: false},
		)
	case "ecommerce":
		files = append(files, TemplateFile{Path: "frontend/src/modules/commerce/*", Purpose: "Catalog, cart, order, and inquiry modules.", Required: false})
	case "content-publishing":
		files = append(files, TemplateFile{Path: "frontend/src/content/*", Purpose: "Article, category, and search content models.", Required: false})
	case "education-training":
		files = append(files, TemplateFile{Path: "frontend/src/modules/learning/*", Purpose: "Course, schedule, enrollment, and learning modules.", Required: false})
	case "data-dashboard":
		files = append(files, TemplateFile{Path: "frontend/src/modules/reports/*", Purpose: "Dashboard, filter, chart, and report modules.", Required: false})
	case "tool-application":
		files = append(files, TemplateFile{Path: "frontend/src/modules/history/*", Purpose: "Tool run history module.", Required: false})
	case "community":
		files = append(files, TemplateFile{Path: "frontend/src/modules/community/*", Purpose: "User-generated content and moderation modules.", Required: false})
	case "creator-site":
		files = append(files, TemplateFile{Path: "frontend/src/modules/portfolio/*", Purpose: "Portfolio, case study, and contact modules.", Required: false})
	case "industry-service":
		files = append(files, TemplateFile{Path: "frontend/src/modules/service/*", Purpose: "Service catalog, booking, location, and contact modules.", Required: false})
	case "playful-interactive":
		files = append(files, TemplateFile{Path: "frontend/src/modules/interactive/*", Purpose: "Interactive state, variants, and sharing modules.", Required: false})
	}
	return files
}

func normalizeTemplateFiles(files []TemplateFile) []TemplateFile {
	for index := range files {
		if files[index].Variables == nil {
			files[index].Variables = []string{}
		}
	}
	return files
}

func templateGovernanceChecks(template TemplateOption) []QualityCheck {
	requiredFiles := 0
	for _, file := range template.Files {
		if file.Required {
			requiredFiles++
		}
	}
	status := "pass"
	detail := "Template is ready for commercial generation."
	if template.Status != "published" {
		status = "warn"
		detail = "Template is not published yet."
	}
	return []QualityCheck{
		{ID: "template-status", Label: "Template status", Status: status, Detail: detail, Severity: "high"},
		{ID: "template-files", Label: "Template files", Status: "pass", Detail: fmt.Sprintf("%d required file groups declared.", requiredFiles), Severity: "medium"},
		{ID: "template-variables", Label: "Template variables", Status: "pass", Detail: fmt.Sprintf("%d required variables declared.", len(template.Variables)), Severity: "medium"},
	}
}

func presetCatalog() []PresetOption {
	return []PresetOption{
		{ID: "theme-switch", Label: "Theme Switch", Description: "Light monochrome theme picker with persistent preference.", Preview: "Adds a top-right theme control and CSS variables.", Tags: []string{"ui", "preference"}, Status: "published"},
		{ID: "i18n", Label: "Language Switch", Description: "Chinese, English, and Japanese interface language switcher.", Preview: "Adds a language menu and locale-aware labels.", Tags: []string{"i18n"}, Status: "published"},
		{ID: "responsive-nav", Label: "Responsive Nav", Description: "Adaptive navigation for desktop and mobile.", Preview: "Desktop sidebar or top nav collapses into compact mobile layout.", Tags: []string{"layout"}, Status: "published"},
		{ID: "auth-shell", Label: "Auth Shell", Description: "Login-ready route guards and account menu placeholder.", Preview: "Adds sign-in state, protected pages, and account affordances.", Tags: []string{"auth"}, Status: "draft"},
		{ID: "data-table", Label: "Data Table", Description: "Sortable table preset for management and tool outputs.", Preview: "Adds table header actions, filters, and empty states.", Tags: []string{"data"}, Status: "published"},
		{ID: "analytics-cards", Label: "Analytics Cards", Description: "Metric cards for dashboards and landing proof points.", Preview: "Adds KPI cards and trend summaries.", Tags: []string{"dashboard"}, Status: "published"},
	}
}

func themeCatalog() []ThemeOption {
	return []ThemeOption{
		{ID: "mist", Label: "Mist", Description: "Neutral light theme for quiet tools.", Mode: "light", Type: "built-in", Tags: []string{"mono", "neutral"}, Tokens: themeTokens("#f6f7f4", "#ffffff", "#18211d", "#647067", "#d9dfd8", "#475569", "#334155")},
		{ID: "sage", Label: "Sage", Description: "Soft green theme for calm workspaces.", Mode: "light", Type: "built-in", Tags: []string{"mono", "green"}, Tokens: themeTokens("#f5f8f3", "#ffffff", "#1d281f", "#657466", "#d7e0d5", "#52796f", "#315c54")},
		{ID: "sky", Label: "Sky", Description: "Clear blue theme for SaaS and tools.", Mode: "light", Type: "built-in", Tags: []string{"mono", "blue"}, Tokens: themeTokens("#f4f8fc", "#ffffff", "#172233", "#637184", "#d5dfec", "#2563eb", "#1d4ed8")},
		{ID: "rose", Label: "Rose", Description: "Warm rose theme for editorial pages.", Mode: "light", Type: "built-in", Tags: []string{"mono", "rose"}, Tokens: themeTokens("#fbf5f7", "#ffffff", "#321d25", "#7b6570", "#ead6dd", "#be3455", "#9f2443")},
		{ID: "sand", Label: "Sand", Description: "Warm amber theme for landing pages.", Mode: "light", Type: "built-in", Tags: []string{"mono", "amber"}, Tokens: themeTokens("#faf7f1", "#ffffff", "#2d2416", "#756b5b", "#e5dbc8", "#b45309", "#92400e")},
	}
}

func themeTokens(bg, surface, ink, muted, line, accent, accent2 string) map[string]string {
	scale := derivePrimaryScale(accent)
	tokens := map[string]string{
		"bg":       bg,
		"surface":  surface,
		"ink":      ink,
		"muted":    muted,
		"line":     line,
		"accent":   accent,
		"accent2":  accent2,
		"radius":   "8px",
		"shadow":   "0 18px 50px rgb(24 33 29 / 10%)",
		"focus":    scale["600"],
		"danger":   "#b42318",
		"fontBody": "Inter, ui-sans-serif, system-ui, sans-serif",
	}
	for step, value := range scale {
		tokens["primary"+step] = value
	}
	return tokens
}

func defaultVariables(input map[string]string) []Variable {
	input = normalizeVariableInput(input)
	values := map[string]string{
		"brand.name":         "Yokry Studio",
		"brand.headline":     "Launch useful web experiences faster",
		"brand.tagline":      "A generated project with thoughtful defaults.",
		"brand.primaryCta":   "Get started",
		"brand.secondaryCta": "Learn more",
		"brand.contactEmail": "hello@example.com",
		"brand.websiteUrl":   "https://example.com",
		"brand.primaryHref":  "#workflow",
		"case.title":         "YK Web Generator 项目交付工作台",
		"case.summary":       "把官网、作品集和管理后台的常用交付流程放进一个工作台。",
		"case.challenge":     "不同项目各自维护配置、页面和主题，交付时需要逐项核对。",
		"case.approach":      "以模板清单声明技术栈、变量和路由，同一份配置驱动预览和源码导出。",
		"case.result":        "官网与管理后台可独立构建；个人站点的已保存版本可以直接导出为单文件网页。",

		"profile.name":            "Yokry",
		"profile.title":           "Frontend Engineer / Product Builder",
		"profile.location":        "Shanghai, China",
		"profile.headline":        "Building clear, maintainable web experiences people enjoy using.",
		"profile.bio":             "I focus on Vue, TypeScript, design systems, and AI workflows, turning product problems into deliverable interfaces.",
		"profile.email":           "hello@example.com",
		"profile.availability":    "Available for select product and frontend engagements.",
		"profile.social.github":   "",
		"profile.social.x":        "",
		"profile.social.linkedin": "",
	}
	for key, value := range input {
		if strings.TrimSpace(value) != "" {
			values[key] = strings.TrimSpace(value)
		}
	}
	variables := []Variable{
		{Key: "brand.name", Label: "Brand name", Value: values["brand.name"], Placeholder: "Yokry Studio"},
		{Key: "brand.headline", Label: "Headline", Value: values["brand.headline"], Placeholder: "Launch useful web experiences faster"},
		{Key: "brand.tagline", Label: "Tagline", Value: values["brand.tagline"], Placeholder: "A generated project with thoughtful defaults."},
		{Key: "brand.primaryCta", Label: "Primary CTA", Value: values["brand.primaryCta"], Placeholder: "Get started"},
		{Key: "brand.contactEmail", Label: "Contact email", Value: values["brand.contactEmail"], Placeholder: "hello@example.com"},
	}
	builtIns := setFromStrings([]string{"brand.name", "brand.headline", "brand.tagline", "brand.primaryCta", "brand.contactEmail"})
	extraKeys := make([]string, 0, len(values))
	for key := range values {
		if !builtIns[key] {
			extraKeys = append(extraKeys, key)
		}
	}
	sort.Strings(extraKeys)
	for _, key := range extraKeys {
		variables = append(variables, Variable{
			Key:         key,
			Label:       titleFromVariableKey(key),
			Value:       values[key],
			Placeholder: values[key],
		})
	}
	return variables
}

func normalizeVariableInput(input map[string]string) map[string]string {
	aliases := map[string]string{
		"brandName":    "brand.name",
		"headline":     "brand.headline",
		"tagline":      "brand.tagline",
		"primaryCta":   "brand.primaryCta",
		"contactEmail": "brand.contactEmail",
	}
	normalized := map[string]string{}
	for key, value := range input {
		if alias, ok := aliases[key]; ok {
			normalized[alias] = value
			continue
		}
		normalized[key] = value
	}
	return normalized
}

func variablesByKey(variables []Variable) map[string]string {
	values := map[string]string{}
	for _, variable := range variables {
		values[variable.Key] = variable.Value
	}
	return values
}

func selectTemplate(id string) TemplateOption {
	id = strings.TrimSpace(id)
	for _, template := range templateCatalog() {
		if template.ID == id {
			return template
		}
	}
	return templateCatalog()[0]
}

func familyIDForTemplate(id string) string {
	return selectTemplate(id).FamilyID
}

func RequiredVariablesForTemplate(id string) []string {
	return append([]string(nil), selectTemplate(id).Variables...)
}

func MissingTemplateVariables(id string, content string) []string {
	required := setFromStrings(RequiredVariablesForTemplate(id))
	present := setFromStrings(ScanTemplateVariables(content))
	missing := []string{}
	for key := range required {
		if !present[key] {
			missing = append(missing, key)
		}
	}
	sort.Strings(missing)
	return missing
}

func ExtraTemplateVariables(id string, content string) []string {
	required := setFromStrings(RequiredVariablesForTemplate(id))
	extra := []string{}
	for _, key := range ScanTemplateVariables(content) {
		if !required[key] {
			extra = append(extra, key)
		}
	}
	sort.Strings(extra)
	return extra
}

func TemplateVariableCoverage(id string, content string) int {
	required := RequiredVariablesForTemplate(id)
	if len(required) == 0 {
		return 100
	}
	missing := MissingTemplateVariables(id, content)
	return ((len(required) - len(missing)) * 100) / len(required)
}

func selectPresets(ids []string) []PresetOption {
	seen := map[string]bool{}
	var selected []PresetOption
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if seen[id] {
			continue
		}
		for _, preset := range presetCatalog() {
			if preset.ID == id {
				selected = append(selected, preset)
				seen[id] = true
			}
		}
	}
	if len(selected) == 0 {
		return []PresetOption{presetCatalog()[0], presetCatalog()[1], presetCatalog()[2]}
	}
	return selected
}

// selectThemes 生成主题选择目录：DB 已解析主题优先（P0 双读的 DB 侧），
// 代码内置 catalog 作离线回退，内联 CustomThemes 最后（保持既有覆盖语义）。
// 选择按 id 首个命中生效，因此同 id 时 DB 主题赢过代码 catalog。
func selectThemes(ids []string, customThemes []ThemeOption, resolved []ThemeOption) []ThemeOption {
	catalog := make([]ThemeOption, 0, len(resolved)+len(customThemes)+len(themeCatalog()))
	catalog = append(catalog, resolved...)
	catalog = append(catalog, themeCatalog()...)
	generatedThemeIDs := []string{}
	for _, theme := range customThemes {
		theme.ID = normalizeName(theme.ID)
		if len(theme.Tokens) == 0 {
			continue
		}
		if theme.ID == "" {
			theme.ID = newThemeUUID()
			generatedThemeIDs = append(generatedThemeIDs, theme.ID)
		}
		theme.Type = "custom"
		theme.FrontendStack = normalizeChoice(theme.FrontendStack, "", []string{"vue", "react", ""})
		theme.ComponentLibraries = componentLibraryIDs(theme)
		theme.ComponentLibrary = firstString(theme.ComponentLibraries)
		theme.ComponentThemes = componentThemeMetadata(theme)
		if len(theme.ComponentThemes) > 0 {
			theme.ComponentTheme = &theme.ComponentThemes[0]
		} else {
			theme.ComponentTheme = nil
		}
		catalog = append(catalog, theme)
	}
	ids = mergeIDs(ids, generatedThemeIDs)

	seen := map[string]bool{}
	var selected []ThemeOption
	for _, id := range ids {
		id = normalizeName(id)
		if seen[id] {
			continue
		}
		for _, theme := range catalog {
			if theme.ID == id {
				selected = append(selected, theme)
				seen[id] = true
				break
			}
		}
	}
	if len(selected) == 0 {
		return []ThemeOption{themeCatalog()[2]}
	}
	return selected
}

func newThemeUUID() string {
	var bytes [16]byte
	if _, err := rand.Read(bytes[:]); err != nil {
		bytes = [16]byte{}
	}
	bytes[6] = (bytes[6] & 0x0f) | 0x40
	bytes[8] = (bytes[8] & 0x3f) | 0x80
	return fmt.Sprintf("theme-%x-%x-%x-%x-%x", bytes[0:4], bytes[4:6], bytes[6:8], bytes[8:10], bytes[10:16])
}

func normalizeComponentLibrary(id string) string {
	id = strings.ToLower(strings.TrimSpace(id))
	id = strings.ReplaceAll(id, "_", "-")
	return slugPattern.ReplaceAllString(id, "-")
}

func componentLibraryIDs(theme ThemeOption) []string {
	seen := map[string]bool{}
	libraries := []string{}
	values := append([]string{theme.ComponentLibrary}, theme.ComponentLibraries...)
	if theme.ComponentTheme != nil {
		values = append(values, theme.ComponentTheme.LibraryID)
	}
	for _, componentTheme := range theme.ComponentThemes {
		values = append(values, componentTheme.LibraryID)
	}
	for _, value := range values {
		libraryID := normalizeComponentLibrary(value)
		if libraryID == "" || seen[libraryID] {
			continue
		}
		if theme.FrontendStack != "" {
			stack := stackForComponentLibrary(libraryID)
			if stack != "" && stack != theme.FrontendStack {
				continue
			}
		}
		libraries = append(libraries, libraryID)
		seen[libraryID] = true
	}
	return libraries
}

func componentThemeMetadata(theme ThemeOption) []ComponentThemeOutput {
	contents := componentThemeContentByLibrary(theme)
	outputs := []ComponentThemeOutput{}
	for _, libraryID := range componentLibraryIDs(theme) {
		stack := theme.FrontendStack
		if stack == "" {
			stack = stackForComponentLibrary(libraryID)
		}
		if stack == "" {
			continue
		}
		outputs = append(outputs, ComponentThemeOutput{
			LibraryID:    libraryID,
			LibraryLabel: componentLibraryLabel(libraryID),
			Stack:        stack,
			Files: []ComponentThemeFile{{
				Path:    componentThemePath(theme.ID, libraryID),
				Purpose: componentLibraryLabel(libraryID) + " component theme generated from selected color tokens.",
				Content: contents[libraryID],
			}},
		})
	}
	return outputs
}

func componentThemeContentByLibrary(theme ThemeOption) map[string]string {
	contents := map[string]string{}
	if theme.ComponentTheme != nil {
		for _, file := range theme.ComponentTheme.Files {
			if strings.TrimSpace(file.Content) == "" {
				continue
			}
			libraryID := normalizeComponentLibrary(theme.ComponentTheme.LibraryID)
			if libraryID == "" {
				libraryID = normalizeComponentLibrary(theme.ComponentLibrary)
			}
			if libraryID != "" {
				contents[libraryID] = file.Content
			}
			break
		}
	}
	for _, output := range theme.ComponentThemes {
		libraryID := normalizeComponentLibrary(output.LibraryID)
		if libraryID == "" {
			continue
		}
		for _, file := range output.Files {
			if strings.TrimSpace(file.Content) != "" {
				contents[libraryID] = file.Content
				break
			}
		}
	}
	return contents
}

func componentThemeFiles(frontend string, themes []ThemeOption) []FilePlan {
	seen := map[string]bool{}
	var files []FilePlan
	for _, theme := range themes {
		contents := componentThemeContentByLibrary(theme)
		for _, libraryID := range componentLibraryIDs(theme) {
			stack := theme.FrontendStack
			if stack == "" {
				stack = stackForComponentLibrary(libraryID)
			}
			if stack != "" && stack != frontend {
				continue
			}
			path := componentThemePath(theme.ID, libraryID)
			if seen[path] {
				continue
			}
			content := contents[libraryID]
			if strings.TrimSpace(content) == "" {
				content = componentThemeContent(theme, libraryID)
			}
			if strings.TrimSpace(content) == "" {
				continue
			}
			files = append(files, FilePlan{
				Path:    path,
				Purpose: componentLibraryLabel(libraryID) + " component theme generated from selected color tokens.",
				Content: content,
			})
			seen[path] = true
		}
	}
	return files
}

func stackForComponentLibrary(libraryID string) string {
	switch libraryID {
	case "element-plus", "naive-ui", "vuetify", "arco-vue", "tdesign-vue", "ant-design-vue", "vant":
		return "vue"
	case "ant-design", "mui", "chakra-ui", "mantine", "arco-react", "tdesign-react", "heroui":
		return "react"
	default:
		return ""
	}
}

func componentLibraryLabel(libraryID string) string {
	labels := map[string]string{
		"element-plus":   "Element Plus",
		"naive-ui":       "Naive UI",
		"vuetify":        "Vuetify",
		"arco-vue":       "Arco Design Vue",
		"tdesign-vue":    "TDesign Vue Next",
		"ant-design-vue": "Ant Design Vue",
		"vant":           "Vant",
		"ant-design":     "Ant Design",
		"mui":            "MUI",
		"chakra-ui":      "Chakra UI",
		"mantine":        "Mantine",
		"arco-react":     "Arco Design React",
		"tdesign-react":  "TDesign React",
		"heroui":         "HeroUI",
	}
	if label, ok := labels[libraryID]; ok {
		return label
	}
	return libraryID
}

func componentThemePath(themeID, libraryID string) string {
	switch libraryID {
	case "element-plus":
		return fmt.Sprintf("frontend/src/theme/%s.element-plus.css", themeID)
	case "naive-ui":
		return fmt.Sprintf("frontend/src/theme/%s.naive-theme.ts", themeID)
	case "vuetify":
		return fmt.Sprintf("frontend/src/theme/%s.vuetify-theme.ts", themeID)
	case "ant-design-vue":
		return fmt.Sprintf("frontend/src/theme/%s.ant-design-vue-theme.ts", themeID)
	case "ant-design":
		return fmt.Sprintf("frontend/src/theme/%s.antd-theme.ts", themeID)
	case "mui":
		return fmt.Sprintf("frontend/src/theme/%s.mui-theme.ts", themeID)
	case "chakra-ui":
		return fmt.Sprintf("frontend/src/theme/%s.chakra-theme.ts", themeID)
	case "mantine":
		return fmt.Sprintf("frontend/src/theme/%s.mantine-theme.ts", themeID)
	default:
		return fmt.Sprintf("frontend/src/theme/%s.%s.css", themeID, libraryID)
	}
}

func routesByTemplate(template string) []Route {
	switch familyIDForTemplate(template) {
	case "creator-site":
		return []Route{{Path: "/", Purpose: "Personal introduction and featured work.", AccessLevel: "public"}, {Path: "/work", Purpose: "Portfolio projects and case studies.", AccessLevel: "public"}, {Path: "/contact", Purpose: "Contact and social links.", AccessLevel: "public"}}
	case "management-system":
		return []Route{{Path: "/", Purpose: "Dashboard overview.", AccessLevel: "member"}, {Path: "/records", Purpose: "Data table and management actions.", AccessLevel: "member"}, {Path: "/settings", Purpose: "Workspace configuration.", AccessLevel: "admin"}}
	case "tool-application":
		return []Route{{Path: "/", Purpose: "Tool input and output workspace.", AccessLevel: "public"}, {Path: "/history", Purpose: "Recent tool runs and saved outputs.", AccessLevel: "member"}}
	case "playful-interactive":
		return []Route{{Path: "/", Purpose: "Interactive playful experience.", AccessLevel: "public"}, {Path: "/gallery", Purpose: "Saved variants and shareable results.", AccessLevel: "public"}}
	case "enterprise-portal":
		return []Route{{Path: "/", Purpose: "Portal overview and service entry.", AccessLevel: "member"}, {Path: "/requests", Purpose: "Requests, tickets, and service status.", AccessLevel: "member"}, {Path: "/account", Purpose: "Account profile and permissions.", AccessLevel: "member"}}
	case "ecommerce":
		return []Route{{Path: "/", Purpose: "Storefront or catalog landing.", AccessLevel: "public"}, {Path: "/products", Purpose: "Product catalog and filters.", AccessLevel: "public"}, {Path: "/orders", Purpose: "Cart, orders, and inquiry workflow.", AccessLevel: "member"}}
	case "content-publishing":
		return []Route{{Path: "/", Purpose: "Featured content and categories.", AccessLevel: "public"}, {Path: "/articles", Purpose: "Article index and search.", AccessLevel: "public"}, {Path: "/docs", Purpose: "Documentation or knowledge base detail.", AccessLevel: "public"}}
	case "education-training":
		return []Route{{Path: "/", Purpose: "Course or training overview.", AccessLevel: "public"}, {Path: "/courses", Purpose: "Course catalog and filters.", AccessLevel: "public"}, {Path: "/enroll", Purpose: "Registration and learning path entry.", AccessLevel: "public"}}
	case "data-dashboard":
		return []Route{{Path: "/", Purpose: "KPI dashboard overview.", AccessLevel: "member"}, {Path: "/reports", Purpose: "Saved reports and filters.", AccessLevel: "member"}, {Path: "/exports", Purpose: "Export and scheduled report actions.", AccessLevel: "admin"}}
	case "community":
		return []Route{{Path: "/", Purpose: "Community feed and featured discussions.", AccessLevel: "public"}, {Path: "/topics", Purpose: "Topic list and posting workflow.", AccessLevel: "member"}, {Path: "/moderation", Purpose: "Moderation queue and review actions.", AccessLevel: "admin"}}
	case "industry-service":
		return []Route{{Path: "/", Purpose: "Service homepage and trust proof.", AccessLevel: "public"}, {Path: "/services", Purpose: "Service catalog and details.", AccessLevel: "public"}, {Path: "/booking", Purpose: "Booking, inquiry, or consultation flow.", AccessLevel: "public"}}
	default:
		return []Route{{Path: "/", Purpose: "Official homepage and hero.", AccessLevel: "public"}, {Path: "/about", Purpose: "Brand story and proof points.", AccessLevel: "public"}, {Path: "/contact", Purpose: "Lead capture and contact details.", AccessLevel: "public"}}
	}
}

func previewFor(template string, presets []PresetOption, variables []Variable, industryPack *IndustryPack) Preview {
	values := variablesByKey(variables)
	sections := []string{"Hero", "Highlights", "Contact"}
	if industryPack != nil && len(industryPack.Sections) > 0 {
		sections = append([]string(nil), industryPack.Sections...)
	}
	switch familyIDForTemplate(template) {
	case "management-system":
		if industryPack == nil {
			sections = []string{"Dashboard", "Records", "Settings"}
		}
	case "tool-application":
		if industryPack == nil {
			sections = []string{"Input", "Output", "History"}
		}
	case "creator-site":
		if industryPack == nil {
			sections = []string{"Profile", "Work", "Contact"}
		}
	case "playful-interactive":
		if industryPack == nil {
			sections = []string{"Play", "Variants", "Share"}
		}
	case "enterprise-portal":
		if industryPack == nil {
			sections = []string{"Overview", "Requests", "Account"}
		}
	case "ecommerce":
		if industryPack == nil {
			sections = []string{"Catalog", "Cart", "Orders"}
		}
	case "content-publishing":
		if industryPack == nil {
			sections = []string{"Featured", "Articles", "Search"}
		}
	case "education-training":
		if industryPack == nil {
			sections = []string{"Courses", "Schedule", "Enroll"}
		}
	case "data-dashboard":
		if industryPack == nil {
			sections = []string{"KPIs", "Reports", "Exports"}
		}
	case "community":
		if industryPack == nil {
			sections = []string{"Feed", "Topics", "Moderation"}
		}
	case "industry-service":
		if industryPack == nil {
			sections = []string{"Services", "Booking", "Contact"}
		}
	}
	return Preview{
		Title:      values["brand.headline"],
		Subtitle:   values["brand.tagline"],
		PrimaryCTA: values["brand.primaryCta"],
		Sections:   sections,
		Badges:     presetIDs(presets),
	}
}

func presetIDs(presets []PresetOption) []string {
	var ids []string
	for _, preset := range presets {
		ids = append(ids, preset.ID)
	}
	return ids
}

func readmeContent(projectID, template, frontend, backend string, presets []PresetOption) string {
	return fmt.Sprintf(`# %s

Generated from the %s template.

## Stack

- Frontend: %s
- Backend: %s
- Presets: %s

## Brand Variables

- Brand: $M{brand.name}
- Headline: $M{brand.headline}
- Tagline: $M{brand.tagline}
- CTA: $M{brand.primaryCta}

## Run

From frontend/ run npm install and npm run dev. For a release run npm run build.

%s
`, titleFromSlug(projectID), template, label(frontend), label(backend), strings.Join(presetIDs(presets), ", "), map[string]string{"go": "From backend/ run go run ./cmd/server.", "python": "From backend/ install requirements.txt and run python -m uvicorn main:app.", "java": "From backend/ run java src/main/java/App.java with JDK 17 or newer."}[backend])
}

func packageContent(projectID, frontend string) string {
	if frontend == "react" {
		return fmt.Sprintf(`{"name":%q,"private":true,"type":"module","scripts":{"dev":"vite","build":"vite build"},"dependencies":{"vite":"^7.2.4","react":"^19.2.7","react-dom":"^19.2.7","typescript":"^5.9.3"}}`, projectID)
	}
	return fmt.Sprintf(`{"name":%q,"private":true,"type":"module","scripts":{"dev":"vite","build":"vue-tsc -b && vite build"},"dependencies":{"@vitejs/plugin-vue":"^6.0.1","vite":"^7.2.4","vue":"^3.5.25","vue-router":"^5.1.0","typescript":"^5.9.3","vue-tsc":"^3.1.5"}}`, projectID)
}

func backendContent(backend string) string {
	switch backend {
	case "python":
		return `from fastapi import FastAPI

app = FastAPI(title="Project API")

@app.get("/health")
def health():
    return {"status": "ok"}
`
	case "java":
		return `public class App {
  public static void main(String[] args) {
    try {
      var server = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress(8080), 0);
      server.createContext("/health", exchange -> {
        byte[] data = "{\"status\":\"ok\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(200, data.length);
        try (var body = exchange.getResponseBody()) { body.write(data); }
      });
      server.start();
    } catch (java.io.IOException error) { throw new IllegalStateException(error); }
  }
}
`
	default:
		return `package main

import (
	"encoding/json"
	"net/http"
)

func main() {
	http.HandleFunc("/health", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]string{"status": "ok"})
	})
	_ = http.ListenAndServe(":8080", nil)
}
`
	}
}

func apiClientContent() string {
	return `export async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  if (!response.ok) {
    throw new Error(` + "`Request failed: ${response.status}`" + `)
  }
  return response.json() as Promise<T>
}
`
}

func indexContent() string {
	return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>$M{brand.name}</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>
`
}

func mainContent(frontend string) string {
	if frontend == "react" {
		return `import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'

createRoot(document.getElementById('app')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
`
	}
	return `import { createApp } from 'vue'
import App from './App.vue'
import './styles.css'

createApp(App).mount('#app')
`
}

func appContent(frontend, template string, presets []PresetOption) string {
	if frontend == "react" {
		return fmt.Sprintf(`import { useEffect, useMemo, useState } from 'react'
import brand from './brand.json'
import { generatedThemes } from './theme/themes'

const themeStorageKey = 'generated-project-theme'

export default function App() {
  const defaultTheme = generatedThemes[0]?.id ?? 'sky'
  const [activeTheme, setActiveTheme] = useState(defaultTheme)
  const activeThemeLabel = useMemo(
    () => generatedThemes.find((theme) => theme.id === activeTheme)?.label ?? activeTheme,
    [activeTheme],
  )

  useEffect(() => {
    const savedTheme = window.localStorage.getItem(themeStorageKey)
    if (savedTheme && generatedThemes.some((theme) => theme.id === savedTheme)) {
      setActiveTheme(savedTheme)
    }
  }, [])

  useEffect(() => {
    const root = document.documentElement
    for (const theme of generatedThemes) {
      root.classList.remove('theme-' + theme.id)
    }
    if (activeTheme !== defaultTheme) {
      root.classList.add('theme-' + activeTheme)
    }
    window.localStorage.setItem(themeStorageKey, activeTheme)
  }, [activeTheme, defaultTheme])

  return (
    <main className="app %s">
      <label className="theme-switcher">
        <span>Theme</span>
        <select value={activeTheme} onChange={(event) => setActiveTheme(event.target.value)}>
          {generatedThemes.map((theme) => (
            <option key={theme.id} value={theme.id}>{theme.label}</option>
          ))}
        </select>
      </label>
      <p className="eyebrow">{brand.name}</p>
      <h1>{brand.headline}</h1>
      <p>{brand.tagline}</p>
      <a href={'mailto:' + brand.contactEmail}>{brand.primaryCta}</a>
      <small>Active theme: {activeThemeLabel}</small>
    </main>
  )
}
`, template)
	}
	return fmt.Sprintf(`<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import brand from './brand.json'
import { generatedThemes } from './theme/themes'

const presets = %q
const themeStorageKey = 'generated-project-theme'
const defaultTheme = generatedThemes[0]?.id ?? 'sky'
const activeTheme = ref(defaultTheme)
const activeThemeLabel = computed(
  () => generatedThemes.find((theme) => theme.id === activeTheme.value)?.label ?? activeTheme.value,
)

function applyTheme(themeId: string) {
  const root = document.documentElement
  for (const theme of generatedThemes) {
    root.classList.remove('theme-' + theme.id)
  }
  if (themeId !== defaultTheme) {
    root.classList.add('theme-' + themeId)
  }
  window.localStorage.setItem(themeStorageKey, themeId)
}

onMounted(() => {
  const savedTheme = window.localStorage.getItem(themeStorageKey)
  if (savedTheme && generatedThemes.some((theme) => theme.id === savedTheme)) {
    activeTheme.value = savedTheme
  }
  applyTheme(activeTheme.value)
})

watch(activeTheme, applyTheme)
</script>

<template>
  <main class="app %s">
    <label class="theme-switcher">
      <span>Theme</span>
      <select v-model="activeTheme">
        <option
          v-for="theme in generatedThemes"
          :key="theme.id"
          :value="theme.id"
        >
          {{ theme.label }}
        </option>
      </select>
    </label>
    <p class="eyebrow">{{ brand.name }}</p>
    <h1>{{ brand.headline }}</h1>
    <p>{{ brand.tagline }}</p>
    <a :href="'mailto:' + brand.contactEmail">{{ brand.primaryCta }}</a>
    <small>Active theme: {{ activeThemeLabel }}</small>
  </main>
</template>
`, strings.Join(presetIDs(presets), ","), template)
}

func styleContent(presets []PresetOption) string {
	return fmt.Sprintf(`@import "./theme/tokens.css";

:root {
  color-scheme: light;
}

body {
  margin: 0;
  background: var(--bg);
  color: var(--ink);
  font-family: Inter, ui-sans-serif, system-ui, sans-serif;
}

.app {
  min-height: 100vh;
  display: grid;
  place-content: center;
  gap: 16px;
  padding: 32px;
}

.theme-switcher {
  justify-self: end;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--muted);
  font-size: 14px;
}

.theme-switcher select {
  min-width: 148px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--ink);
  padding: 8px 10px;
}

.eyebrow {
  color: var(--accent);
  font-weight: 800;
  text-transform: uppercase;
}

button {
  border: 0;
  border-radius: 8px;
  background: var(--accent);
  color: white;
  padding: 12px 16px;
  font-weight: 800;
}

/* Enabled presets: %s */
/* Contact: $M{brand.contactEmail} */
`, strings.Join(presetIDs(presets), ", "))
}

func presetContent(presets []PresetOption) string {
	var lines []string
	for _, preset := range presets {
		lines = append(lines, fmt.Sprintf("  { id: %q, label: %q, preview: %q },", preset.ID, preset.Label, preset.Preview))
	}
	return "export const enabledPresets = [\n" + strings.Join(lines, "\n") + "\n]\n"
}

// themeCSSContent 是 v1 契约入口：内联骨架管线与离线调用保持 byte 级不变。
// 磁盘模板按 manifest themeContract 走 themeCSSContentForContract。
func themeCSSContent(themes []ThemeOption) string {
	return themeCSSContentForContract(themes, ThemeContractV1)
}

// themeTSContent 是 v1 契约入口；v2 契约下携带 theme/v2 数据的主题
// 会追加 variants 字段，纯 v1 主题行格式不变。
func themeTSContent(themes []ThemeOption) string {
	return themeTSContentForContract(themes, ThemeContractV1)
}

func quotedStringArray(values []string) string {
	quoted := make([]string, 0, len(values))
	for _, value := range values {
		quoted = append(quoted, fmt.Sprintf("%q", value))
	}
	return strings.Join(quoted, ", ")
}

func componentThemeContent(theme ThemeOption, libraryID string) string {
	accent := themeToken(theme, "accent")
	accent2 := themeToken(theme, "accent2")
	bg := themeToken(theme, "bg")
	surface := themeToken(theme, "surface")
	ink := themeToken(theme, "ink")
	muted := themeToken(theme, "muted")
	line := themeToken(theme, "line")
	success := themeTokenOr(theme, "success", "#16a34a")
	warning := themeTokenOr(theme, "warning", "#d97706")
	danger := themeToken(theme, "danger")
	info := themeTokenOr(theme, "info", "#0284c7")
	onPrimary := themeTokenOr(theme, "onPrimary", "#ffffff")
	// accent 缺失的色阶档不再塌缩为 accent 本身，而是从 accent 混合推导。
	scale := derivePrimaryScale(accent)
	primary50 := themeTokenOr(theme, "primary50", scale["50"])
	primary100 := themeTokenOr(theme, "primary100", scale["100"])
	primary200 := themeTokenOr(theme, "primary200", scale["200"])
	primary300 := themeTokenOr(theme, "primary300", scale["300"])
	primary400 := themeTokenOr(theme, "primary400", scale["400"])
	primary500 := themeTokenOr(theme, "primary500", scale["500"])
	neutral50 := themeTokenOr(theme, "neutral50", surface)
	neutral100 := themeTokenOr(theme, "neutral100", surface)
	neutral200 := themeTokenOr(theme, "neutral200", line)
	neutral300 := themeTokenOr(theme, "neutral300", line)
	neutral400 := themeTokenOr(theme, "neutral400", muted)
	neutral500 := themeTokenOr(theme, "neutral500", muted)
	neutral600 := themeTokenOr(theme, "neutral600", muted)
	focus := themeTokenOr(theme, "focus", scale["600"])
	link := themeTokenOr(theme, "link", accent)
	surfaceElevated := themeTokenOr(theme, "surfaceElevated", surface)

	switch libraryID {
	case "element-plus":
		return fmt.Sprintf(`:root {
  --el-color-primary: %s;
  --el-color-primary-light-3: %s;
  --el-color-primary-light-5: %s;
  --el-color-primary-light-7: %s;
  --el-color-primary-light-8: %s;
  --el-color-primary-light-9: %s;
  --el-color-primary-dark-2: %s;
  --el-color-success: %s;
  --el-color-success-light-9: %s;
  --el-color-success-dark-2: %s;
  --el-color-warning: %s;
  --el-color-warning-light-9: %s;
  --el-color-warning-dark-2: %s;
  --el-color-danger: %s;
  --el-color-danger-light-9: %s;
  --el-color-danger-dark-2: %s;
  --el-color-error: %s;
  --el-color-info: %s;
  --el-color-info-light-9: %s;
  --el-color-info-dark-2: %s;
  --el-bg-color: %s;
  --el-bg-color-page: %s;
  --el-bg-color-overlay: %s;
  --el-text-color-primary: %s;
  --el-text-color-regular: %s;
  --el-text-color-secondary: %s;
  --el-text-color-placeholder: %s;
  --el-text-color-disabled: %s;
  --el-border-color: %s;
  --el-border-color-light: %s;
  --el-border-color-lighter: %s;
  --el-border-color-extra-light: %s;
  --el-border-color-dark: %s;
  --el-fill-color: %s;
  --el-fill-color-light: %s;
  --el-fill-color-lighter: %s;
  --el-fill-color-extra-light: %s;
  --el-fill-color-dark: %s;
  --el-fill-color-blank: %s;
  --el-disabled-bg-color: %s;
  --el-disabled-text-color: %s;
  --el-disabled-border-color: %s;
  --el-table-header-bg-color: %s;
  --el-table-header-text-color: %s;
  --el-table-tr-bg-color: %s;
  --el-table-row-hover-bg-color: %s;
}
`, accent, primary300, primary200, primary100, primary100, primary50, accent2, success, neutral50, success, warning, neutral50, warning, danger, neutral50, danger, danger, info, neutral50, info, surface, bg, surfaceElevated, ink, muted, neutral600, neutral500, neutral400, line, neutral200, neutral100, neutral50, neutral300, neutral100, neutral50, neutral50, neutral50, neutral200, surface, neutral100, neutral400, neutral200, primary50, ink, surface, neutral50)
	case "naive-ui":
		return fmt.Sprintf(`export const naiveThemeOverrides = {
  common: {
    primaryColor: %q,
    primaryColorHover: %q,
    primaryColorPressed: %q,
    primaryColorSuppl: %q,
    infoColor: %q,
    infoColorHover: %q,
    infoColorPressed: %q,
    successColor: %q,
    successColorHover: %q,
    successColorPressed: %q,
    warningColor: %q,
    warningColorHover: %q,
    warningColorPressed: %q,
    errorColor: %q,
    errorColorHover: %q,
    errorColorPressed: %q,
    bodyColor: %q,
    cardColor: %q,
    modalColor: %q,
    popoverColor: %q,
    tableColor: %q,
    hoverColor: %q,
    inputColor: %q,
    textColorBase: %q,
    textColor1: %q,
    textColor2: %q,
    textColor3: %q,
    placeholderColor: %q,
    borderColor: %q,
    dividerColor: %q,
    railColor: %q,
  },
}
`, accent, primary500, accent2, primary400, info, info, info, success, success, success, warning, warning, warning, danger, danger, danger, bg, surface, surfaceElevated, surfaceElevated, surface, neutral50, surface, ink, ink, muted, neutral500, neutral500, line, neutral200, neutral200)
	case "vuetify":
		return fmt.Sprintf(`export const vuetifyTheme = {
  defaultTheme: %q,
  themes: {
    %q: {
      dark: %t,
      colors: {
        primary: %q,
        secondary: %q,
        background: %q,
        surface: %q,
        error: %q,
        info: %q,
        success: %q,
        warning: %q,
        onPrimary: %q,
      },
    },
  },
}
`, theme.ID, theme.ID, theme.Mode == "dark", accent, themeTokenOr(theme, "accent500", accent2), bg, surface, danger, info, success, warning, onPrimary)
	case "ant-design-vue":
		algorithm := "theme.defaultAlgorithm"
		if theme.Mode == "dark" {
			algorithm = "theme.darkAlgorithm"
		}
		return fmt.Sprintf(`import { theme } from 'ant-design-vue'

export const antDesignVueTheme = {
  algorithm: %s,
  token: {
    colorPrimary: %q,
    colorPrimaryHover: %q,
    colorPrimaryActive: %q,
    colorPrimaryBg: %q,
    colorPrimaryBgHover: %q,
    colorInfo: %q,
    colorSuccess: %q,
    colorWarning: %q,
    colorError: %q,
    colorBgLayout: %q,
    colorBgContainer: %q,
    colorBgElevated: %q,
    colorBgContainerDisabled: %q,
    colorText: %q,
    colorTextSecondary: %q,
    colorTextTertiary: %q,
    colorTextDisabled: %q,
    colorBorder: %q,
    colorBorderSecondary: %q,
    colorFillSecondary: %q,
    colorFillTertiary: %q,
    colorLink: %q,
    colorLinkHover: %q,
    colorLinkActive: %q,
    colorSplit: %q,
    controlItemBgHover: %q,
    controlOutline: %q,
  },
}
`, algorithm, accent, primary500, accent2, primary50, primary100, info, success, warning, danger, bg, surface, surfaceElevated, neutral100, ink, muted, neutral500, neutral400, line, neutral200, neutral100, neutral50, link, primary500, accent2, neutral200, neutral50, focus)
	case "ant-design":
		algorithm := "theme.defaultAlgorithm"
		if theme.Mode == "dark" {
			algorithm = "theme.darkAlgorithm"
		}
		return fmt.Sprintf(`import { theme } from 'antd'

export const antdTheme = {
  algorithm: %s,
  token: {
    colorPrimary: %q,
    colorPrimaryHover: %q,
    colorPrimaryActive: %q,
    colorPrimaryBg: %q,
    colorPrimaryBgHover: %q,
    colorInfo: %q,
    colorSuccess: %q,
    colorWarning: %q,
    colorError: %q,
    colorBgLayout: %q,
    colorBgContainer: %q,
    colorBgElevated: %q,
    colorBgContainerDisabled: %q,
    colorText: %q,
    colorTextSecondary: %q,
    colorTextTertiary: %q,
    colorTextDisabled: %q,
    colorBorder: %q,
    colorBorderSecondary: %q,
    colorFillSecondary: %q,
    colorFillTertiary: %q,
    colorLink: %q,
    colorLinkHover: %q,
    colorLinkActive: %q,
    colorSplit: %q,
    controlItemBgHover: %q,
    controlOutline: %q,
  },
}
`, algorithm, accent, primary500, accent2, primary50, primary100, info, success, warning, danger, bg, surface, surfaceElevated, neutral100, ink, muted, neutral500, neutral400, line, neutral200, neutral100, neutral50, link, primary500, accent2, neutral200, neutral50, focus)
	case "mui":
		return fmt.Sprintf(`import { createTheme } from '@mui/material/styles'

export const muiTheme = createTheme({
  cssVariables: true,
  palette: {
    mode: %q,
    primary: { main: %q, light: %q, dark: %q, contrastText: %q },
    secondary: { main: %q, light: %q, dark: %q },
    background: { default: %q, paper: %q },
    text: { primary: %q, secondary: %q },
    divider: %q,
    action: {
      hover: %q,
      selected: %q,
      disabled: %q,
      disabledBackground: %q,
    },
    error: { main: %q },
    info: { main: %q },
    success: { main: %q },
    warning: { main: %q },
  },
})
`, theme.Mode, accent, primary300, accent2, onPrimary, themeTokenOr(theme, "accent500", accent2), themeTokenOr(theme, "accent300", accent2), themeTokenOr(theme, "accent700", accent2), bg, surface, ink, muted, line, neutral50, neutral100, neutral400, neutral100, danger, info, success, warning)
	case "chakra-ui":
		return fmt.Sprintf(`import { createSystem, defaultConfig, defineConfig } from '@chakra-ui/react'

const config = defineConfig({
  theme: {
    tokens: {
      colors: {
        brand: {
%s
        },
      },
    },
    semanticTokens: {
      colors: {
        bg: { value: %q },
        fg: { value: %q },
        muted: { value: %q },
        border: { value: %q },
        primary: { value: %q },
      },
    },
  },
})

export const chakraSystem = createSystem(defaultConfig, config)
`, chakraScale(theme), bg, ink, muted, line, accent)
	case "mantine":
		return fmt.Sprintf(`import { createTheme } from '@mantine/core'

export const mantineTheme = createTheme({
  colors: {
    brand: [%s],
  },
  primaryColor: 'brand',
  primaryShade: { light: 6, dark: 7 },
  autoContrast: true,
})
`, colorArray(theme, "primary", []string{"50", "100", "200", "300", "400", "500", "600", "700", "800", "900"}))
	default:
		return fmt.Sprintf(`:root {
  --color-primary: %s;
  --color-primary-hover: %s;
  --color-primary-text: %s;
  --color-bg: %s;
  --color-surface: %s;
  --color-text: %s;
  --color-text-muted: %s;
  --color-border: %s;
  --color-success: %s;
  --color-warning: %s;
  --color-danger: %s;
  --color-info: %s;
}
`, accent, accent2, onPrimary, bg, surface, ink, muted, line, success, warning, danger, info)
	}
}

func chakraScale(theme ThemeOption) string {
	scale := derivePrimaryScale(themeToken(theme, "accent"))
	var lines []string
	for _, step := range []string{"50", "100", "200", "300", "400", "500", "600", "700", "800", "900", "950"} {
		fallback := scale[step]
		if fallback == "" {
			fallback = themeToken(theme, "accent")
		}
		lines = append(lines, fmt.Sprintf("          %q: { value: %q },", step, themeTokenOr(theme, "primary"+step, fallback)))
	}
	return strings.Join(lines, "\n")
}

func colorArray(theme ThemeOption, prefix string, steps []string) string {
	scale := derivePrimaryScale(themeToken(theme, "accent"))
	var values []string
	for _, step := range steps {
		fallback := scale[step]
		if fallback == "" {
			fallback = themeToken(theme, "accent")
		}
		values = append(values, fmt.Sprintf("%q", themeTokenOr(theme, prefix+step, fallback)))
	}
	return strings.Join(values, ", ")
}

func themeToken(theme ThemeOption, key string) string {
	if value := strings.TrimSpace(theme.Tokens[key]); value != "" {
		return value
	}
	return themeTokens("#f4f8fc", "#ffffff", "#172233", "#637184", "#d5dfec", "#2563eb", "#1d4ed8")[key]
}

func themeTokenOr(theme ThemeOption, key, fallback string) string {
	if value := strings.TrimSpace(theme.Tokens[key]); value != "" {
		return value
	}
	return fallback
}

func qualityChecks(files []FilePlan, variables []Variable, themes []ThemeOption) []QualityCheck {
	var unresolved []string
	for _, file := range files {
		unresolved = append(unresolved, ScanTemplateVariables(file.Content)...)
	}

	var requiredMissing []string
	for _, variable := range variables {
		if strings.TrimSpace(variable.Value) == "" && !strings.HasPrefix(variable.Key, "profile.social.") {
			requiredMissing = append(requiredMissing, variable.Key)
		}
	}

	macroStatus := "pass"
	macroDetail := "All generator macros were rendered."
	if len(unresolved) > 0 {
		macroStatus = "fail"
		macroDetail = "Unresolved macros: " + strings.Join(unresolved, ", ")
	}

	variableStatus := "pass"
	variableDetail := "Required variables are present."
	if len(requiredMissing) > 0 {
		variableStatus = "warn"
		variableDetail = "Empty variables: " + strings.Join(requiredMissing, ", ")
	}

	return []QualityCheck{
		{ID: "macro-render", Label: "Macro render", Status: macroStatus, Detail: macroDetail, Severity: "high"},
		{ID: "file-count", Label: "Generated files", Status: "pass", Detail: fmt.Sprintf("%d files planned.", len(files)), Severity: "medium"},
		{ID: "theme-selection", Label: "Theme selection", Status: "pass", Detail: fmt.Sprintf("%d theme(s) selected.", len(themes)), Severity: "medium"},
		{ID: "variables", Label: "Variable coverage", Status: variableStatus, Detail: variableDetail, Severity: "medium"},
	}
}

func nextStepsFor(frontend, backend string, features []string) []string {
	steps := []string{
		"Review route map and remove screens that do not support the core generation workflow.",
		"Add template packs for common " + label(frontend) + " project types.",
		"Persist generated blueprints from the " + label(backend) + " API.",
	}
	if contains(features, "auth") {
		steps = append(steps, "Define role matrix before implementing protected routes.")
	}
	return steps
}

func accessibilityChecklist() []string {
	return []string{
		"Use one h1 per view and landmark regions for navigation, main content, and complementary panels.",
		"Keep all generator controls keyboard reachable with visible focus states.",
		"Attach validation errors to form fields and announce generation status updates.",
		"Maintain AA contrast for text and UI component boundaries.",
	}
}

func designDecision(mode string) string {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case "expressive":
		return "Expressive workspace: higher contrast accents and a stronger preview reveal for creative teams."
	case "minimal":
		return "Minimal workspace: restrained surfaces, compact controls, and typography-led hierarchy."
	default:
		return "Operational workspace: dense, calm layout optimized for repeated project generation and comparison."
	}
}

func frontendPath(frontend string) string {
	if frontend == "react" {
		return "frontend/src/App.tsx"
	}
	return "frontend/src/App.vue"
}

func frontendMainPath(frontend string) string {
	if frontend == "react" {
		return "frontend/src/main.tsx"
	}
	return "frontend/src/main.ts"
}

func backendPath(backend string) string {
	switch backend {
	case "python":
		return "backend/main.py"
	case "java":
		return "backend/src/main/java/App.java"
	default:
		return "backend/cmd/server/main.go"
	}
}

func titleFromSlug(slug string) string {
	parts := strings.Split(slug, "-")
	for index, part := range parts {
		if part == "" {
			continue
		}
		parts[index] = strings.ToUpper(part[:1]) + part[1:]
	}
	return strings.Join(parts, " ")
}

func titleFromVariableKey(key string) string {
	key = strings.ReplaceAll(key, ".", "-")
	return titleFromSlug(normalizeName(key))
}

func label(id string) string {
	switch id {
	case "go":
		return "Go"
	case "vue":
		return "Vue"
	case "react":
		return "React"
	case "java":
		return "Java"
	case "python":
		return "Python"
	default:
		return id
	}
}

func contains(values []string, target string) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}

func setFromStrings(values []string) map[string]bool {
	result := map[string]bool{}
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value != "" {
			result[value] = true
		}
	}
	return result
}
