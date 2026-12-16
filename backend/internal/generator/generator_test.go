package generator

import (
	"os"
	"strings"
	"testing"
)

func TestGenerateDefaultsToPreferredStack(t *testing.T) {
	blueprint, err := Generate(ProjectRequest{Name: "My App"})
	if err != nil {
		t.Fatalf("Generate returned error: %v", err)
	}

	if blueprint.ID != "my-app" {
		t.Fatalf("expected normalized id, got %q", blueprint.ID)
	}
	if blueprint.Stack.Frontend != "vue" || blueprint.Stack.Backend != "go" {
		t.Fatalf("expected preferred stack, got %+v", blueprint.Stack)
	}
	if len(blueprint.Modules) == 0 || len(blueprint.Files) == 0 {
		t.Fatal("expected generated modules and files")
	}
}

func TestGenerateRejectsMissingName(t *testing.T) {
	_, err := Generate(ProjectRequest{Name: "   "})
	if err == nil {
		t.Fatal("expected missing name error")
	}
}

func TestScanTemplateVariablesIgnoresVueMustache(t *testing.T) {
	content := `<template>
  <h1>{{ title }}</h1>
  <p>$M{brand.name}</p>
  <button>$M{brand.primaryCta}</button>
</template>`

	keys := ScanTemplateVariables(content)
	if len(keys) != 2 {
		t.Fatalf("expected 2 macro keys, got %v", keys)
	}
	if keys[0] != "brand.name" || keys[1] != "brand.primaryCta" {
		t.Fatalf("unexpected keys: %v", keys)
	}
}

func TestRenderTemplateReplacesMacroSyntax(t *testing.T) {
	rendered, err := RenderTemplate("Hello $M{brand.name}", map[string]string{
		"brand.name": "Yokry",
	})
	if err != nil {
		t.Fatalf("RenderTemplate returned error: %v", err)
	}
	if rendered != "Hello Yokry" {
		t.Fatalf("unexpected render result: %q", rendered)
	}
}

func TestGenerateRendersNamespacedVariables(t *testing.T) {
	blueprint, err := Generate(ProjectRequest{
		Template: "tool-site",
		Name:     "macro-app",
		Variables: map[string]string{
			"brand.name":       "Macro Studio",
			"brand.headline":   "Build with macros",
			"brand.primaryCta": "Ship now",
		},
	})
	if err != nil {
		t.Fatalf("Generate returned error: %v", err)
	}

	var appContent string
	for _, file := range blueprint.Files {
		if file.Path == "frontend/src/brand.json" {
			appContent = file.Content
			break
		}
	}
	if appContent == "" {
		t.Fatal("expected frontend/src/brand.json content")
	}
	if strings.Contains(appContent, "$M{brand.name}") {
		t.Fatalf("expected macros to be rendered, got %q", appContent)
	}
	if !strings.Contains(appContent, "Macro Studio") || !strings.Contains(appContent, "Build with macros") {
		t.Fatalf("expected rendered variables in app content, got %q", appContent)
	}
}

func TestGenerateIncludesSelectedThemeAssets(t *testing.T) {
	blueprint, err := Generate(ProjectRequest{
		Template: "tool-site",
		Name:     "theme-app",
		ThemeIDs: []string{"sage", "rose", "custom-brand"},
		CustomThemes: []ThemeOption{{
			ID:          "custom-brand",
			Label:       "Custom Brand",
			Description: "Custom commercial theme",
			Mode:        "light",
			Tokens:      themeTokens("#f8fbff", "#ffffff", "#111827", "#64748b", "#dbe3ef", "#0f766e", "#115e59"),
		}},
	})
	if err != nil {
		t.Fatalf("Generate returned error: %v", err)
	}
	if len(blueprint.Themes) != 3 {
		t.Fatalf("expected three selected themes, got %d", len(blueprint.Themes))
	}

	var tokensContent string
	for _, file := range blueprint.Files {
		if file.Path == "frontend/src/theme/tokens.css" {
			tokensContent = file.Content
			break
		}
	}
	if tokensContent == "" {
		t.Fatal("expected generated theme token file")
	}
	if !strings.Contains(tokensContent, ":root") || !strings.Contains(tokensContent, ".theme-rose") || !strings.Contains(tokensContent, ".theme-custom-brand") {
		t.Fatalf("expected selected theme selectors in token file, got %q", tokensContent)
	}
}

func TestGenerateIncludesComponentLibraryThemeAsset(t *testing.T) {
	blueprint, err := Generate(ProjectRequest{
		Template: "tool-site",
		Name:     "component-theme-app",
		Frontend: "react",
		ThemeIDs: []string{"custom-brand"},
		CustomThemes: []ThemeOption{{
			ID:               "custom-brand",
			Label:            "Custom Brand",
			Description:      "Custom commercial theme",
			Mode:             "light",
			FrontendStack:    "react",
			ComponentLibrary: "ant-design",
			Tokens: map[string]string{
				"bg":        "#f8fbff",
				"surface":   "#ffffff",
				"ink":       "#111827",
				"muted":     "#64748b",
				"line":      "#dbe3ef",
				"accent":    "#0f766e",
				"accent2":   "#115e59",
				"onPrimary": "#ffffff",
				"success":   "#16a34a",
				"warning":   "#d97706",
				"danger":    "#b42318",
				"info":      "#0284c7",
			},
		}},
	})
	if err != nil {
		t.Fatalf("Generate returned error: %v", err)
	}

	var themeContent string
	for _, file := range blueprint.Files {
		if file.Path == "frontend/src/theme/custom-brand.antd-theme.ts" {
			themeContent = file.Content
			break
		}
	}
	if themeContent == "" {
		t.Fatal("expected Ant Design theme asset")
	}
	if !strings.Contains(themeContent, "colorPrimary") || !strings.Contains(themeContent, "#0f766e") {
		t.Fatalf("expected Ant Design token content, got %q", themeContent)
	}
}

func TestGenerateIncludesMultipleComponentLibraryThemeAssets(t *testing.T) {
	blueprint, err := Generate(ProjectRequest{
		Template: "tool-site",
		Name:     "multi-component-theme-app",
		Frontend: "vue",
		ThemeIDs: []string{"custom-brand"},
		CustomThemes: []ThemeOption{{
			ID:                 "custom-brand",
			Label:              "Custom Brand",
			Description:        "Custom commercial theme",
			Mode:               "light",
			FrontendStack:      "vue",
			ComponentLibraries: []string{"element-plus", "naive-ui"},
			Tokens: map[string]string{
				"bg":        "#f8fbff",
				"surface":   "#ffffff",
				"ink":       "#111827",
				"muted":     "#64748b",
				"line":      "#dbe3ef",
				"accent":    "#0f766e",
				"accent2":   "#115e59",
				"onPrimary": "#ffffff",
				"success":   "#16a34a",
				"warning":   "#d97706",
				"danger":    "#b42318",
				"info":      "#0284c7",
			},
		}},
	})
	if err != nil {
		t.Fatalf("Generate returned error: %v", err)
	}
	if len(blueprint.Themes) != 1 {
		t.Fatalf("expected one generated custom theme, got %d", len(blueprint.Themes))
	}
	theme := blueprint.Themes[0]
	if theme.ComponentLibrary != "element-plus" {
		t.Fatalf("expected first component library to remain compatibility field, got %q", theme.ComponentLibrary)
	}
	if len(theme.ComponentThemes) != 2 {
		t.Fatalf("expected two component theme outputs, got %+v", theme.ComponentThemes)
	}

	paths := map[string]string{}
	for _, file := range blueprint.Files {
		paths[file.Path] = file.Content
	}
	for _, path := range []string{
		"frontend/src/theme/custom-brand.element-plus.css",
		"frontend/src/theme/custom-brand.naive-theme.ts",
	} {
		if strings.TrimSpace(paths[path]) == "" {
			t.Fatalf("expected generated component theme file %q", path)
		}
	}
	elementPlusTheme := paths["frontend/src/theme/custom-brand.element-plus.css"]
	for _, token := range []string{
		"--el-text-color-placeholder",
		"--el-border-color-lighter",
		"--el-fill-color",
		"--el-disabled-bg-color",
		"--el-table-header-bg-color",
	} {
		if !strings.Contains(elementPlusTheme, token) {
			t.Fatalf("expected expanded Element Plus token %q in generated theme:\n%s", token, elementPlusTheme)
		}
	}
}

func TestGenerateIncludesRuntimeThemeSwitcher(t *testing.T) {
	blueprint, err := Generate(ProjectRequest{
		Template: "tool-site",
		Name:     "runtime-theme-app",
		Frontend: "vue",
		ThemeIDs: []string{"sky", "rose"},
	})
	if err != nil {
		t.Fatalf("Generate returned error: %v", err)
	}

	var appContent string
	for _, file := range blueprint.Files {
		if file.Path == "frontend/src/App.vue" {
			appContent = file.Content
			break
		}
	}
	if !strings.Contains(appContent, "generatedThemes") {
		t.Fatalf("expected generated app to import theme metadata, got %q", appContent)
	}
	if !strings.Contains(appContent, "localStorage") {
		t.Fatalf("expected generated app to persist selected theme, got %q", appContent)
	}
	if !strings.Contains(appContent, "<select") {
		t.Fatalf("expected generated app to render a theme selector, got %q", appContent)
	}
}

func TestGenerateFiltersMultiComponentThemeAssetsByFrontendStack(t *testing.T) {
	blueprint, err := Generate(ProjectRequest{
		Template: "tool-site",
		Name:     "filtered-component-theme-app",
		Frontend: "react",
		ThemeIDs: []string{"custom-brand"},
		CustomThemes: []ThemeOption{{
			ID:                 "custom-brand",
			Label:              "Custom Brand",
			Description:        "Custom commercial theme",
			Mode:               "light",
			FrontendStack:      "react",
			ComponentLibraries: []string{"ant-design", "mui", "naive-ui"},
			Tokens: map[string]string{
				"bg":        "#f8fbff",
				"surface":   "#ffffff",
				"ink":       "#111827",
				"muted":     "#64748b",
				"line":      "#dbe3ef",
				"accent":    "#0f766e",
				"accent2":   "#115e59",
				"onPrimary": "#ffffff",
				"success":   "#16a34a",
				"warning":   "#d97706",
				"danger":    "#b42318",
				"info":      "#0284c7",
			},
		}},
	})
	if err != nil {
		t.Fatalf("Generate returned error: %v", err)
	}

	paths := map[string]bool{}
	for _, file := range blueprint.Files {
		paths[file.Path] = true
	}
	for _, path := range []string{
		"frontend/src/theme/custom-brand.antd-theme.ts",
		"frontend/src/theme/custom-brand.mui-theme.ts",
	} {
		if !paths[path] {
			t.Fatalf("expected generated React component theme file %q", path)
		}
	}
	if paths["frontend/src/theme/custom-brand.naive-theme.ts"] {
		t.Fatal("did not expect Vue component theme file for a React project")
	}
}

func TestGenerateAssignsUUIDToCustomThemeWithoutID(t *testing.T) {
	blueprint, err := Generate(ProjectRequest{
		Template: "tool-site",
		Name:     "uuid-theme-app",
		Frontend: "react",
		CustomThemes: []ThemeOption{{
			Label:            "Generated Theme",
			Description:      "Custom theme without a user-facing id",
			Mode:             "light",
			FrontendStack:    "react",
			ComponentLibrary: "ant-design",
			Tokens: map[string]string{
				"bg":        "#f8fbff",
				"surface":   "#ffffff",
				"ink":       "#111827",
				"muted":     "#64748b",
				"line":      "#dbe3ef",
				"accent":    "#0f766e",
				"accent2":   "#115e59",
				"onPrimary": "#ffffff",
				"success":   "#16a34a",
				"warning":   "#d97706",
				"danger":    "#b42318",
				"info":      "#0284c7",
			},
		}},
	})
	if err != nil {
		t.Fatalf("Generate returned error: %v", err)
	}
	if len(blueprint.Themes) != 1 {
		t.Fatalf("expected generated custom theme to be selected, got %d themes", len(blueprint.Themes))
	}

	themeID := blueprint.Themes[0].ID
	if !strings.HasPrefix(themeID, "theme-") {
		t.Fatalf("expected generated theme id to start with theme-, got %q", themeID)
	}
	uuid := strings.TrimPrefix(themeID, "theme-")
	if len(uuid) != 36 || uuid[8] != '-' || uuid[13] != '-' || uuid[14] != '4' || uuid[18] != '-' || uuid[23] != '-' {
		t.Fatalf("expected UUID v4-shaped theme id, got %q", themeID)
	}

	expectedPath := "frontend/src/theme/" + themeID + ".antd-theme.ts"
	for _, file := range blueprint.Files {
		if file.Path == expectedPath {
			return
		}
	}
	t.Fatalf("expected generated component theme file %q", expectedPath)
}

func TestTemplateVariableAuditReportsCoverage(t *testing.T) {
	content := `$M{brand.name}
$M{brand.headline}
$M{unexpected.value}`

	missing := MissingTemplateVariables("official-site", content)
	if len(missing) != 3 {
		t.Fatalf("expected three missing variables, got %v", missing)
	}

	extra := ExtraTemplateVariables("official-site", content)
	if len(extra) != 1 || extra[0] != "unexpected.value" {
		t.Fatalf("expected unexpected extra variable, got %v", extra)
	}

	coverage := TemplateVariableCoverage("official-site", content)
	if coverage != 40 {
		t.Fatalf("expected 40 percent coverage, got %d", coverage)
	}

	if variables := ScanTemplateVariables("no macros here"); variables == nil {
		t.Fatal("expected empty variable slice, got nil")
	}
	if extra := ExtraTemplateVariables("official-site", "$M{brand.name}"); extra == nil {
		t.Fatal("expected empty extra variable slice, got nil")
	}
}

func TestTemplateCatalogIncludesGovernanceMetadata(t *testing.T) {
	template := selectTemplate("admin-system")
	if template.Version == "" || template.Owner == "" || template.Source == "" {
		t.Fatalf("expected governance metadata, got %+v", template)
	}
	if len(template.Files) == 0 {
		t.Fatal("expected template file manifest")
	}
	if len(template.Quality) == 0 {
		t.Fatal("expected template governance checks")
	}
	for _, file := range template.Files {
		if file.Variables == nil {
			t.Fatalf("expected stable empty variable slice for %s", file.Path)
		}
	}
}

func TestTemplateCatalogCoversCommercialFamilies(t *testing.T) {
	catalog := StackCatalog()
	if len(catalog.TemplateFamilies) != 12 {
		t.Fatalf("expected 12 template families, got %d", len(catalog.TemplateFamilies))
	}
	if len(catalog.IndustryPacks) != 8 {
		t.Fatalf("expected 8 industry packs, got %d", len(catalog.IndustryPacks))
	}
	if len(catalog.Templates) < 12 {
		t.Fatalf("expected at least 12 templates, got %d", len(catalog.Templates))
	}

	families := map[string]bool{}
	for _, family := range catalog.TemplateFamilies {
		if len(family.Examples) == 0 || len(family.UseCases) == 0 {
			t.Fatalf("expected family examples and use cases for %+v", family)
		}
		families[family.ID] = true
	}
	for _, required := range []string{"brand-marketing", "enterprise-portal", "management-system", "ecommerce", "content-publishing", "education-training", "data-dashboard", "tool-application", "community", "creator-site", "industry-service", "playful-interactive"} {
		if !families[required] {
			t.Fatalf("expected template family %q", required)
		}
	}

	packs := map[string]IndustryPack{}
	for _, pack := range catalog.IndustryPacks {
		if len(pack.DefaultVariables) == 0 || len(pack.Sections) == 0 {
			t.Fatalf("expected industry defaults and sections for %+v", pack)
		}
		packs[pack.ID] = pack
	}
	if packs["education"].DefaultVariables["industry.name"] != "Education" {
		t.Fatalf("expected education industry defaults, got %+v", packs["education"].DefaultVariables)
	}

	ecommerce := selectTemplate("ecommerce-store")
	if ecommerce.FamilyID != "ecommerce" {
		t.Fatalf("expected ecommerce template family metadata, got %+v", ecommerce)
	}
	if !contains(ecommerce.CompatibleIndustries, "retail") {
		t.Fatalf("expected ecommerce compatible industries, got %+v", ecommerce.CompatibleIndustries)
	}
}

func TestGenerateAppliesIndustryPackDefaults(t *testing.T) {
	blueprint, err := Generate(ProjectRequest{
		Name:         "learning-portal",
		Template:     "education-course-site",
		IndustryPack: "education",
	})
	if err != nil {
		t.Fatalf("Generate returned error: %v", err)
	}
	if blueprint.IndustryPack == nil || blueprint.IndustryPack.ID != "education" {
		t.Fatalf("expected education industry pack, got %+v", blueprint.IndustryPack)
	}

	values := variablesByKey(blueprint.Variables)
	if values["industry.name"] != "Education" || values["industry.primaryObject"] != "Course" {
		t.Fatalf("expected industry variables, got %+v", values)
	}
	if blueprint.Preview.Sections[0] != "Course catalog" {
		t.Fatalf("expected industry preview sections, got %+v", blueprint.Preview.Sections)
	}
	if !contains(presetIDs(blueprint.Presets), "analytics-cards") {
		t.Fatalf("expected industry preset merge, got %+v", presetIDs(blueprint.Presets))
	}
}

func TestGenerateRejectsIncompatibleIndustryPack(t *testing.T) {
	_, err := Generate(ProjectRequest{
		Name:         "school-restaurant",
		Template:     "restaurant-site",
		IndustryPack: "education",
	})
	if err == nil {
		t.Fatal("expected incompatible industry pack error")
	}
	if !strings.Contains(err.Error(), "not compatible") {
		t.Fatalf("expected compatibility error, got %v", err)
	}
}

func TestAssetSchemaDefinesPrivateDeploymentTables(t *testing.T) {
	schema := AssetSchema()
	if schema.Engine != "mysql" {
		t.Fatalf("expected mysql schema engine, got %q", schema.Engine)
	}
	if schema.MigrationPath != "deployments/mysql/001_private_asset_model.sql" {
		t.Fatalf("unexpected migration path: %q", schema.MigrationPath)
	}
	if !strings.Contains(schema.SQL, "COMMENT='平台用户账号表") {
		t.Fatal("expected generated migration SQL to include Chinese table comments")
	}

	tables := map[string]AssetTable{}
	for _, table := range schema.Tables {
		if len(table.Columns) == 0 {
			t.Fatalf("expected columns for table %+v", table)
		}
		if table.CharacterSet != DefaultSchemaCharacterSet || table.Collation != DefaultSchemaCollation {
			t.Fatalf("table %s lacks explicit charset/collation metadata", table.Name)
		}
		tables[table.Name] = table
	}
	for _, name := range []string{
		"yk_users",
		"yk_roles",
		"yk_permissions",
		"yk_sessions",
		"yk_template_families",
		"yk_templates",
		"yk_template_versions",
		"yk_industry_packs",
		"yk_presets",
		"yk_themes",
		"yk_projects",
		"yk_generation_runs",
		"yk_preview_sessions",
		"yk_deploy_targets",
		"yk_deployment_runs",
		"yk_audit_events",
	} {
		if _, ok := tables[name]; !ok {
			t.Fatalf("expected asset schema table %q", name)
		}
		if !strings.Contains(schema.SQL, "CREATE TABLE IF NOT EXISTS "+name) {
			t.Fatalf("expected migration SQL for table %q", name)
		}
	}

	templateVersions := tables["yk_template_versions"]
	if !contains(templateVersions.Columns, "template_id") || !contains(templateVersions.Columns, "asset_json") {
		t.Fatalf("expected template version persistence columns, got %+v", templateVersions.Columns)
	}

	users := tables["yk_users"]
	if !contains(users.Columns, "role_id") {
		t.Fatalf("expected users role assignment column, got %+v", users.Columns)
	}

	roles := tables["yk_roles"]
	if !contains(roles.Columns, "permission_codes_json") {
		t.Fatalf("expected role permission seed column, got %+v", roles.Columns)
	}
}

func TestAssetSchemaSQLMatchesMigrationFile(t *testing.T) {
	schema := AssetSchema()
	payload, err := os.ReadFile("../../../deployments/mysql/001_private_asset_model.sql")
	if err != nil {
		t.Fatalf("read migration file: %v", err)
	}

	fileSQL := stripLeadingSQLComments(string(payload))
	if fileSQL != schema.SQL {
		index := firstDiffIndex(fileSQL, schema.SQL)
		t.Fatalf("expected generated asset schema SQL to match deployments/mysql/001_private_asset_model.sql; first diff at byte %d\nfile: %q\ngenerated: %q", index, snippetAt(string(payload), index), snippetAt(schema.SQL, index))
	}
}

func stripLeadingSQLComments(value string) string {
	lines := strings.Split(value, "\n")
	for len(lines) > 0 && strings.HasPrefix(lines[0], "--") {
		lines = lines[1:]
	}
	for len(lines) > 0 && strings.TrimSpace(lines[0]) == "" {
		lines = lines[1:]
	}
	return strings.Join(lines, "\n")
}

func firstDiffIndex(left string, right string) int {
	limit := len(left)
	if len(right) < limit {
		limit = len(right)
	}
	for index := 0; index < limit; index++ {
		if left[index] != right[index] {
			return index
		}
	}
	return limit
}

func snippetAt(value string, index int) string {
	if index < 0 {
		index = 0
	}
	start := index - 40
	if start < 0 {
		start = 0
	}
	end := index + 80
	if end > len(value) {
		end = len(value)
	}
	return value[start:end]
}
