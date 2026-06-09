package generator

import (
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
		Name: "macro-app",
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
		if file.Path == "frontend/src/App.vue" {
			appContent = file.Content
			break
		}
	}
	if appContent == "" {
		t.Fatal("expected frontend/src/App.vue content")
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

	tables := map[string]AssetTable{}
	for _, table := range schema.Tables {
		if len(table.Columns) == 0 {
			t.Fatalf("expected columns for table %+v", table)
		}
		tables[table.Name] = table
	}
	for _, name := range []string{
		"users",
		"roles",
		"permissions",
		"sessions",
		"template_families",
		"templates",
		"template_versions",
		"industry_packs",
		"presets",
		"themes",
		"projects",
		"generation_runs",
		"preview_sessions",
		"deploy_targets",
		"deployment_runs",
		"audit_events",
	} {
		if _, ok := tables[name]; !ok {
			t.Fatalf("expected asset schema table %q", name)
		}
		if !strings.Contains(schema.SQL, "CREATE TABLE IF NOT EXISTS "+name) {
			t.Fatalf("expected migration SQL for table %q", name)
		}
	}

	templateVersions := tables["template_versions"]
	if !contains(templateVersions.Columns, "template_id") || !contains(templateVersions.Columns, "asset_json") {
		t.Fatalf("expected template version persistence columns, got %+v", templateVersions.Columns)
	}

	users := tables["users"]
	if !contains(users.Columns, "role_id") {
		t.Fatalf("expected users role assignment column, got %+v", users.Columns)
	}

	roles := tables["roles"]
	if !contains(roles.Columns, "permission_codes_json") {
		t.Fatalf("expected role permission seed column, got %+v", roles.Columns)
	}
}
