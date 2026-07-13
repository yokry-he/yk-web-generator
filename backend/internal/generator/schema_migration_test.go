package generator

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestBuilderMigrationDefinesEveryGovernedTable(t *testing.T) {
	migration := BuilderPersistenceMigration()
	wantTables := []string{
		"yk_builder_documents",
		"yk_builder_pages",
		"yk_builder_command_receipts",
		"yk_builder_versions",
		"yk_builder_templates",
		"yk_builder_template_versions",
		"yk_media_assets",
		"yk_builder_asset_references",
	}
	gotTables := createTableNames(migration.UpSQL)
	if strings.Join(gotTables, ",") != strings.Join(wantTables, ",") {
		t.Fatalf("unexpected CREATE TABLE sequence: got %v, want %v", gotTables, wantTables)
	}
}

func TestBuilderMigrationLocksEveryTableContract(t *testing.T) {
	migration := BuilderPersistenceMigration()
	contracts := map[string][]string{
		"yk_builder_documents": {
			"id VARCHAR(64) NOT NULL", "project_id VARCHAR(64) NOT NULL", "template_package_id VARCHAR(190) NOT NULL",
			"source_template_id VARCHAR(64) NULL", "source_template_version_number BIGINT UNSIGNED NULL", "schema_version INT UNSIGNED NOT NULL",
			"revision BIGINT UNSIGNED NOT NULL", "status VARCHAR(32) NOT NULL", "default_theme_id VARCHAR(190) NULL",
			"global_settings_json JSON NOT NULL", "data_sources_json JSON NOT NULL", "asset_ids_json JSON NOT NULL",
			"created_by VARCHAR(64) NULL", "updated_by VARCHAR(64) NULL", "created_at DATETIME(6) NOT NULL", "updated_at DATETIME(6) NOT NULL",
			"PRIMARY KEY (id)", "UNIQUE KEY uq_builder_documents_project (project_id)",
			"CONSTRAINT fk_builder_documents_project FOREIGN KEY (project_id) REFERENCES yk_projects (id) ON DELETE CASCADE",
			"CONSTRAINT chk_builder_documents_schema_version CHECK (schema_version > 0)",
			"CONSTRAINT chk_builder_documents_status CHECK (status IN ('draft', 'archived'))",
		},
		"yk_builder_pages": {
			"id VARCHAR(64) NOT NULL", "document_id VARCHAR(64) NOT NULL", "page_key VARCHAR(190) NOT NULL", "route_path VARCHAR(512) NOT NULL",
			"title VARCHAR(190) NOT NULL", "sort_order INT NOT NULL", "page_revision BIGINT UNSIGNED NOT NULL", "page_json JSON NOT NULL",
			"created_at DATETIME(6) NOT NULL", "updated_at DATETIME(6) NOT NULL", "PRIMARY KEY (id)",
			"UNIQUE KEY uq_builder_pages_document_key (document_id, page_key)",
			"UNIQUE KEY uq_builder_pages_document_route (document_id, route_path)",
			"UNIQUE KEY uq_builder_pages_document_sort (document_id, sort_order)",
			"CONSTRAINT fk_builder_pages_document FOREIGN KEY (document_id) REFERENCES yk_builder_documents (id) ON DELETE CASCADE",
		},
		"yk_builder_command_receipts": {
			"id VARCHAR(64) NOT NULL", "document_id VARCHAR(64) NOT NULL", "idempotency_key VARCHAR(190) NOT NULL", "request_fingerprint CHAR(64) NOT NULL",
			"status VARCHAR(32) NOT NULL", "base_revision BIGINT UNSIGNED NOT NULL", "result_revision BIGINT UNSIGNED NULL", "page_id VARCHAR(64) NULL",
			"base_page_revision BIGINT UNSIGNED NULL", "result_page_revision BIGINT UNSIGNED NULL", "client_session_id VARCHAR(190) NULL",
			"processing_token CHAR(64) NULL", "processing_expires_at DATETIME(6) NULL", "request_json JSON NOT NULL", "response_json JSON NULL",
			"expires_at DATETIME(6) NOT NULL", "created_at DATETIME(6) NOT NULL", "completed_at DATETIME(6) NULL", "PRIMARY KEY (id)",
			"UNIQUE KEY uq_builder_receipts_document_key (document_id, idempotency_key)",
			"CONSTRAINT fk_builder_receipts_document FOREIGN KEY (document_id) REFERENCES yk_builder_documents (id) ON DELETE CASCADE",
			"CONSTRAINT fk_builder_receipts_page FOREIGN KEY (page_id) REFERENCES yk_builder_pages (id) ON DELETE SET NULL",
			"CONSTRAINT chk_builder_receipts_status CHECK (status IN ('processing', 'completed', 'failed'))",
		},
		"yk_builder_versions": {
			"id VARCHAR(64) NOT NULL", "document_id VARCHAR(64) NOT NULL", "version_number BIGINT UNSIGNED NOT NULL", "source_revision BIGINT UNSIGNED NOT NULL",
			"schema_version INT UNSIGNED NOT NULL", "label VARCHAR(190) NULL", "description TEXT NULL", "document_json JSON NOT NULL",
			"content_sha256 CHAR(64) NOT NULL", "created_by VARCHAR(64) NULL", "created_at DATETIME(6) NOT NULL", "PRIMARY KEY (id)",
			"UNIQUE KEY uq_builder_versions_document_number (document_id, version_number)",
			"UNIQUE KEY uq_builder_versions_document_hash (document_id, content_sha256)",
			"CONSTRAINT fk_builder_versions_document FOREIGN KEY (document_id) REFERENCES yk_builder_documents (id) ON DELETE CASCADE",
			"CONSTRAINT chk_builder_versions_schema_version CHECK (schema_version > 0)",
		},
		"yk_builder_templates": {
			"id VARCHAR(64) NOT NULL", "template_package_id VARCHAR(190) NOT NULL", "owner_id VARCHAR(64) NULL",
			"owner_scope VARCHAR(64) GENERATED ALWAYS AS (COALESCE(owner_id, 'official')) STORED NOT NULL", "kind VARCHAR(32) NOT NULL",
			"name VARCHAR(190) NOT NULL", "slug VARCHAR(190) NOT NULL", "description TEXT NULL", "status VARCHAR(32) NOT NULL",
			"current_version_number BIGINT UNSIGNED NULL", "created_at DATETIME(6) NOT NULL", "updated_at DATETIME(6) NOT NULL", "PRIMARY KEY (id)",
			"UNIQUE KEY uq_builder_templates_owner_slug (owner_scope, slug)",
			"CONSTRAINT chk_builder_templates_kind CHECK (kind IN ('official', 'personal'))",
			"CONSTRAINT chk_builder_templates_owner CHECK ((kind = 'official' AND owner_id IS NULL) OR (kind = 'personal' AND owner_id IS NOT NULL))",
			"CONSTRAINT chk_builder_templates_status CHECK (status IN ('draft', 'published', 'archived'))",
		},
		"yk_builder_template_versions": {
			"id VARCHAR(64) NOT NULL", "template_id VARCHAR(64) NOT NULL", "version_number BIGINT UNSIGNED NOT NULL", "schema_version INT UNSIGNED NOT NULL",
			"document_json JSON NOT NULL", "content_sha256 CHAR(64) NOT NULL", "release_notes TEXT NULL", "created_by VARCHAR(64) NULL",
			"created_at DATETIME(6) NOT NULL", "PRIMARY KEY (id)",
			"UNIQUE KEY uq_builder_template_versions_number (template_id, version_number)",
			"UNIQUE KEY uq_builder_template_versions_hash (template_id, content_sha256)",
			"CONSTRAINT fk_builder_template_versions_template FOREIGN KEY (template_id) REFERENCES yk_builder_templates (id) ON DELETE CASCADE",
			"CONSTRAINT chk_builder_template_versions_schema CHECK (schema_version > 0)",
		},
		"yk_media_assets": {
			"id VARCHAR(64) NOT NULL", "owner_id VARCHAR(64) NOT NULL", "kind VARCHAR(32) NOT NULL", "mime_type VARCHAR(190) NOT NULL",
			"byte_size BIGINT NOT NULL", "storage_provider VARCHAR(64) NOT NULL", "object_key VARCHAR(512) NOT NULL", "sha256 CHAR(64) NOT NULL",
			"width INT UNSIGNED NULL", "height INT UNSIGNED NULL", "metadata_json JSON NULL", "status VARCHAR(32) NOT NULL",
			"created_at DATETIME(6) NOT NULL", "updated_at DATETIME(6) NOT NULL", "PRIMARY KEY (id)",
			"UNIQUE KEY uq_media_assets_storage_object (storage_provider, object_key)",
			"UNIQUE KEY uq_media_assets_owner_hash (owner_id, sha256)",
			"CONSTRAINT chk_media_assets_byte_size CHECK (byte_size >= 0)",
		},
		"yk_builder_asset_references": {
			"id VARCHAR(64) NOT NULL", "document_id VARCHAR(64) NOT NULL", "asset_id VARCHAR(64) NOT NULL", "page_id VARCHAR(64) NULL",
			"node_id VARCHAR(64) NULL", "property_path VARCHAR(512) NULL",
			"page_scope VARCHAR(64) GENERATED ALWAYS AS (COALESCE(page_id, '')) STORED NOT NULL",
			"node_scope VARCHAR(64) GENERATED ALWAYS AS (COALESCE(node_id, '')) STORED NOT NULL",
			"property_scope VARCHAR(512) GENERATED ALWAYS AS (COALESCE(property_path, '')) STORED NOT NULL",
			"created_at DATETIME(6) NOT NULL", "PRIMARY KEY (id)",
			"UNIQUE KEY uq_builder_asset_refs_scope (document_id, page_scope, node_scope, property_scope, asset_id)",
			"CONSTRAINT fk_builder_asset_refs_document FOREIGN KEY (document_id) REFERENCES yk_builder_documents (id) ON DELETE CASCADE",
			"CONSTRAINT fk_builder_asset_refs_asset FOREIGN KEY (asset_id) REFERENCES yk_media_assets (id) ON DELETE RESTRICT",
			"CONSTRAINT fk_builder_asset_refs_page FOREIGN KEY (page_id) REFERENCES yk_builder_pages (id) ON DELETE CASCADE",
		},
	}

	for table, fragments := range contracts {
		tableSQL := createTableSQLForTest(t, migration.UpSQL, table)
		for _, fragment := range fragments {
			if !hasDefinitionPrefix(tableSQL, fragment) {
				t.Errorf("expected table %s SQL to contain %q", table, fragment)
			}
		}
	}
}

func TestBuilderMigrationDownSQLIsExactReverseDependencyOrder(t *testing.T) {
	migration := BuilderPersistenceMigration()
	wantStatements := []string{
		"DROP TABLE IF EXISTS yk_builder_asset_references;",
		"DROP TABLE IF EXISTS yk_media_assets;",
		"DROP TABLE IF EXISTS yk_builder_template_versions;",
		"DROP TABLE IF EXISTS yk_builder_templates;",
		"DROP TABLE IF EXISTS yk_builder_versions;",
		"DROP TABLE IF EXISTS yk_builder_command_receipts;",
		"DROP TABLE IF EXISTS yk_builder_pages;",
		"DROP TABLE IF EXISTS yk_builder_documents;",
		"DELETE FROM yk_schema_migrations WHERE version = '002';",
	}
	gotStatements := nonEmptyLines(migration.DownSQL)
	if strings.Join(gotStatements, "\n") != strings.Join(wantStatements, "\n") {
		t.Fatalf("unexpected down migration statements:\ngot:\n%s\nwant:\n%s", strings.Join(gotStatements, "\n"), strings.Join(wantStatements, "\n"))
	}
	if strings.Contains(migration.DownSQL, "DROP TABLE IF EXISTS yk_schema_migrations") || strings.Contains(migration.DownSQL, "yk_projects") {
		t.Fatalf("down migration must not drop infrastructure or 001 tables:\n%s", migration.DownSQL)
	}
}

func TestMigrationInfrastructureSQLLocksLedgerContract(t *testing.T) {
	sql := MigrationInfrastructureSQL()
	wantFragments := []string{
		"version VARCHAR(32) NOT NULL",
		"name VARCHAR(190) NOT NULL",
		"checksum CHAR(64) NOT NULL",
		"down_checksum CHAR(64) NOT NULL",
		"applied_at DATETIME(6) NOT NULL",
		"execution_ms BIGINT UNSIGNED NOT NULL",
		"PRIMARY KEY (version)",
	}
	for _, fragment := range wantFragments {
		if !hasDefinitionPrefix(sql, fragment) {
			t.Errorf("expected migration infrastructure SQL to contain %q", fragment)
		}
	}
	if strings.Contains(sql, "up_checksum") {
		t.Fatalf("migration infrastructure must use canonical checksum column, got:\n%s", sql)
	}
}

func TestBuilderMigrationMetadataChecksumsAndDiskFilesAreDeterministic(t *testing.T) {
	first := BuilderPersistenceMigration()
	second := BuilderPersistenceMigration()
	if first != second {
		t.Fatalf("expected deterministic migration metadata, first=%+v second=%+v", first, second)
	}
	if first.Version != "002" || first.Name != "builder_persistence" {
		t.Fatalf("unexpected migration identity: %+v", first)
	}
	if first.UpChecksum == "" || first.DownChecksum == "" {
		t.Fatal("expected both migration checksums to be non-empty")
	}
	assertSHA256Matches(t, first.UpChecksum, first.UpSQL)
	assertSHA256Matches(t, first.DownChecksum, first.DownSQL)

	assertMigrationFileMatches(t, first.UpPath, first.UpSQL)
	assertMigrationFileMatches(t, first.DownPath, first.DownSQL)
}

func TestBuilderMigrationDiskSyncIsIndependentOfWorkingDirectory(t *testing.T) {
	originalWorkingDirectory, err := os.Getwd()
	if err != nil {
		t.Fatalf("get original working directory: %v", err)
	}
	defer func() {
		if err := os.Chdir(originalWorkingDirectory); err != nil {
			t.Errorf("restore working directory: %v", err)
		}
	}()

	if err := os.Chdir(t.TempDir()); err != nil {
		t.Fatalf("change to non-repository working directory: %v", err)
	}
	migration := BuilderPersistenceMigration()
	assertMigrationFileMatches(t, migration.UpPath, migration.UpSQL)
	assertMigrationFileMatches(t, migration.DownPath, migration.DownSQL)
}

func TestBuilderMigrationKeepsInfrastructureOutsideVersionedBusinessSQL(t *testing.T) {
	migration := BuilderPersistenceMigration()
	for label, sql := range map[string]string{"up": migration.UpSQL, "down": migration.DownSQL} {
		if strings.Contains(sql, "CREATE TABLE IF NOT EXISTS yk_schema_migrations") {
			t.Fatalf("expected %s SQL not to create migration infrastructure", label)
		}
		if strings.Contains(sql, "DROP TABLE IF EXISTS yk_schema_migrations") {
			t.Fatalf("expected %s SQL not to drop migration infrastructure", label)
		}
	}
	if !strings.Contains(MigrationInfrastructureSQL(), "CREATE TABLE IF NOT EXISTS yk_schema_migrations") {
		t.Fatalf("expected infrastructure SQL to define yk_schema_migrations, got:\n%s", MigrationInfrastructureSQL())
	}
	if strings.Count(MigrationInfrastructureSQL(), "CREATE TABLE") != 1 {
		t.Fatalf("expected infrastructure SQL to create exactly one table, got:\n%s", MigrationInfrastructureSQL())
	}
	if !strings.HasSuffix(migration.DownSQL, "DELETE FROM yk_schema_migrations WHERE version = '002';\n") {
		t.Fatalf("expected down SQL to remove only the 002 ledger row last, got:\n%s", migration.DownSQL)
	}
}

func TestValidateSchemaCollectionRejectsInvalidCrossTableDefinitions(t *testing.T) {
	parent := validCollectionTable("parents")
	child := validCollectionChild()

	tests := []struct {
		name       string
		tables     []SchemaTable
		wantErrors []string
	}{
		{name: "duplicate table", tables: []SchemaTable{parent, parent}, wantErrors: []string{`duplicate table "parents"`}},
		{name: "missing referenced table", tables: []SchemaTable{child}, wantErrors: []string{`table "children"`, `foreign key "fk_children_parent"`, `unknown table "parents"`}},
		{name: "referenced table declared later", tables: []SchemaTable{child, parent}, wantErrors: []string{`table "children"`, `to be created before`}},
		{name: "missing referenced column", tables: []SchemaTable{parent, func() SchemaTable {
			invalid := validCollectionChild()
			invalid.ForeignKeys[0].ReferenceColumns = []string{"missing"}
			return invalid
		}()}, wantErrors: []string{`foreign key "fk_children_parent"`, `unknown column "missing"`}},
		{name: "duplicate constraint name", tables: []SchemaTable{parent, func() SchemaTable {
			invalid := validCollectionChild()
			invalid.Checks = []SchemaCheck{{Name: "fk_children_parent", Expression: "parent_id <> ''"}}
			return invalid
		}()}, wantErrors: []string{"check constraint", `"fk_children_parent"`, "already defined"}},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := validateSchemaCollection(test.tables)
			if err == nil {
				t.Fatal("expected invalid collection to be rejected")
			}
			for _, fragment := range test.wantErrors {
				if !strings.Contains(err.Error(), fragment) {
					t.Fatalf("expected error %q to contain %q", err, fragment)
				}
			}
		})
	}
}

func TestValidateSchemaCollectionAllowsOnlyProjectsIDAsExternalReference(t *testing.T) {
	valid := validCollectionTable("documents")
	valid.Columns = append(valid.Columns, SchemaColumn{Name: "project_id", SQLType: "VARCHAR(64)", Comment: "所属项目 ID。"})
	valid.ForeignKeys = []SchemaForeignKey{{Name: "fk_documents_project", Columns: []string{"project_id"}, ReferenceTable: "yk_projects", ReferenceColumns: []string{"id"}}}
	if err := validateSchemaCollection([]SchemaTable{valid}); err != nil {
		t.Fatalf("expected yk_projects(id) external reference to be accepted: %v", err)
	}

	tests := []struct {
		name           string
		referenceTable string
		referenceCol   string
		wantErrors     []string
	}{
		{
			name:           "unknown external table",
			referenceTable: "yk_external_projects",
			referenceCol:   "id",
			wantErrors:     []string{`table "documents"`, `foreign key "fk_documents_project"`, `unknown table "yk_external_projects"`},
		},
		{
			name:           "non-whitelisted projects column",
			referenceTable: "yk_projects",
			referenceCol:   "tenant_id",
			wantErrors:     []string{`table "documents"`, `foreign key "fk_documents_project"`, `unknown external column "tenant_id"`, `table "yk_projects"`},
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			invalid := valid
			invalid.ForeignKeys = []SchemaForeignKey{{
				Name:             "fk_documents_project",
				Columns:          []string{"project_id"},
				ReferenceTable:   test.referenceTable,
				ReferenceColumns: []string{test.referenceCol},
			}}
			err := validateSchemaCollection([]SchemaTable{invalid})
			if err == nil {
				t.Fatal("expected non-whitelisted external reference to be rejected")
			}
			for _, fragment := range test.wantErrors {
				if !strings.Contains(err.Error(), fragment) {
					t.Fatalf("expected error %q to contain %q", err, fragment)
				}
			}
		})
	}
}

func createTableNames(sql string) []string {
	const prefix = "CREATE TABLE IF NOT EXISTS "
	var names []string
	for _, line := range strings.Split(sql, "\n") {
		if !strings.HasPrefix(line, prefix) {
			continue
		}
		name, _, found := strings.Cut(strings.TrimPrefix(line, prefix), " (")
		if found {
			names = append(names, name)
		}
	}
	return names
}

func createTableSQLForTest(t *testing.T, sql string, table string) string {
	t.Helper()
	marker := "CREATE TABLE IF NOT EXISTS " + table + " ("
	start := strings.Index(sql, marker)
	if start < 0 {
		t.Fatalf("CREATE TABLE statement for %s was not found", table)
	}
	remainder := sql[start:]
	if end := strings.Index(remainder, "\n\n"); end >= 0 {
		return remainder[:end]
	}
	return strings.TrimSuffix(remainder, "\n")
}

func nonEmptyLines(sql string) []string {
	var lines []string
	for _, line := range strings.Split(strings.TrimSpace(sql), "\n") {
		if strings.TrimSpace(line) != "" {
			lines = append(lines, line)
		}
	}
	return lines
}

func hasDefinitionPrefix(sql string, fragment string) bool {
	for _, line := range strings.Split(sql, "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), fragment) {
			return true
		}
	}
	return false
}

func assertSHA256Matches(t *testing.T, checksum string, sql string) {
	t.Helper()
	sum := sha256.Sum256([]byte(sql))
	want := hex.EncodeToString(sum[:])
	if checksum != want {
		t.Fatalf("expected checksum %q, got %q", want, checksum)
	}
}

func assertMigrationFileMatches(t *testing.T, relativePath string, want string) {
	t.Helper()
	_, testFile, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("resolve schema migration test source path")
	}
	repositoryRoot := filepath.Clean(filepath.Join(filepath.Dir(testFile), "..", "..", ".."))
	path := filepath.Join(repositoryRoot, filepath.FromSlash(relativePath))
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read migration file %s: %v", path, err)
	}
	if string(content) != want {
		t.Fatalf("migration file %s differs from generated SQL", path)
	}
}

func validCollectionTable(name string) SchemaTable {
	return SchemaTable{
		Name:         name,
		Purpose:      "集合校验测试表。",
		TableComment: "集合校验测试表。",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "稳定主键。"},
		},
	}
}

func validCollectionChild() SchemaTable {
	child := validCollectionTable("children")
	child.Columns = append(child.Columns, SchemaColumn{Name: "parent_id", SQLType: "VARCHAR(64)", Comment: "父记录 ID。"})
	child.ForeignKeys = []SchemaForeignKey{{Name: "fk_children_parent", Columns: []string{"parent_id"}, ReferenceTable: "parents", ReferenceColumns: []string{"id"}}}
	return child
}

func TestAssetTablePreservesLegacyFieldsAndExplicitDefinitions(t *testing.T) {
	tables := AssetSchema().Tables
	if len(tables) == 0 {
		t.Fatal("expected the asset schema to contain at least one table")
	}

	table := tables[0]
	if len(table.Columns) == 0 {
		t.Fatal("expected legacy columns to remain populated")
	}
	if len(table.Indexes) == 0 {
		t.Fatal("expected legacy indexes to remain populated")
	}
	if len(table.ColumnDefinitions) == 0 {
		t.Fatal("expected explicit column definitions to be populated")
	}
	if table.ColumnDefinitions[0].Name != "id" {
		t.Fatalf("expected the first explicit column to be id, got %q", table.ColumnDefinitions[0].Name)
	}
}

func TestExplicitTableRendersCompositeUniqueAndForeignKey(t *testing.T) {
	table := SchemaTable{
		Name:         "child",
		Purpose:      "Store children belonging to a parent.",
		TableComment: "Child records.",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", DefaultSQL: "'child-1'", Comment: "Stable child identifier."},
			{Name: "parent_id", SQLType: "VARCHAR(64)", Nullable: true, Comment: "Owning parent identifier."},
			{Name: "slug", SQLType: "VARCHAR(190)", DefaultSQL: "'draft'", Comment: "Slug unique within the parent."},
			{Name: "normalized_slug", SQLType: "VARCHAR(190)", GeneratedSQL: "LOWER(slug)", GeneratedStorage: "STORED", Comment: "Normalized slug."},
		},
		Indexes: []SchemaIndex{
			{Name: "uq_child_parent_slug", Columns: []string{"parent_id", "slug"}, Unique: true},
		},
		ForeignKeys: []SchemaForeignKey{
			{
				Name:             "fk_child_parent",
				Columns:          []string{"parent_id"},
				ReferenceTable:   "parent",
				ReferenceColumns: []string{"id"},
				OnDelete:         "CASCADE",
			},
		},
		Checks: []SchemaCheck{
			{Name: "chk_child_slug", Expression: "slug <> ''"},
		},
	}

	sql, err := RenderCreateTable(table)
	if err != nil {
		t.Fatalf("render explicit table: %v", err)
	}
	wantFragments := []string{
		"id VARCHAR(64) NOT NULL DEFAULT 'child-1' COMMENT 'Stable child identifier.'",
		"parent_id VARCHAR(64) NULL COMMENT 'Owning parent identifier.'",
		"slug VARCHAR(190) NOT NULL DEFAULT 'draft' COMMENT 'Slug unique within the parent.'",
		"normalized_slug VARCHAR(190) GENERATED ALWAYS AS (LOWER(slug)) STORED NOT NULL COMMENT 'Normalized slug.'",
		"PRIMARY KEY (id)",
		"UNIQUE KEY uq_child_parent_slug (parent_id, slug)",
		"CONSTRAINT fk_child_parent FOREIGN KEY (parent_id) REFERENCES parent (id) ON DELETE CASCADE",
		"CONSTRAINT chk_child_slug CHECK (slug <> '')",
	}
	lastPosition := -1
	for _, fragment := range wantFragments {
		position := strings.Index(sql, fragment)
		if position < 0 {
			t.Fatalf("expected %q in SQL, got:\n%s", fragment, sql)
		}
		if position <= lastPosition {
			t.Fatalf("expected %q after the preceding definition, got:\n%s", fragment, sql)
		}
		lastPosition = position
	}
}

func TestRenderCreateTableRejectsInvalidDefinitions(t *testing.T) {
	tests := []struct {
		name       string
		mutate     func(*SchemaTable)
		wantErrors []string
	}{
		{
			name: "invalid identifier",
			mutate: func(table *SchemaTable) {
				table.Name = "Invalid-Table"
			},
			wantErrors: []string{"table identifier", "Invalid-Table"},
		},
		{
			name: "identifier longer than mysql limit",
			mutate: func(table *SchemaTable) {
				table.Name = strings.Repeat("a", 65)
			},
			wantErrors: []string{"table identifier", "64 bytes"},
		},
		{
			name: "empty columns",
			mutate: func(table *SchemaTable) {
				table.Columns = nil
			},
			wantErrors: []string{`schema table "child"`, "at least one column"},
		},
		{
			name: "missing id",
			mutate: func(table *SchemaTable) {
				table.Columns = table.Columns[1:]
			},
			wantErrors: []string{`schema table "child"`, "id primary key"},
		},
		{
			name: "duplicate column",
			mutate: func(table *SchemaTable) {
				table.Columns = append(table.Columns, table.Columns[0])
			},
			wantErrors: []string{`table "child"`, `duplicate column "id"`},
		},
		{
			name: "empty sql type",
			mutate: func(table *SchemaTable) {
				table.Columns[1].SQLType = "  "
			},
			wantErrors: []string{`table "child" column "parent_id"`, "sqlType"},
		},
		{
			name: "default and generated conflict",
			mutate: func(table *SchemaTable) {
				table.Columns[2].DefaultSQL = "'draft'"
				table.Columns[2].GeneratedSQL = "LOWER(slug)"
			},
			wantErrors: []string{`table "child" column "slug"`, "defaultSql", "generatedSql"},
		},
		{
			name: "invalid generated storage",
			mutate: func(table *SchemaTable) {
				table.Columns[2].GeneratedSQL = "LOWER(slug)"
				table.Columns[2].GeneratedStorage = "PERSISTED"
			},
			wantErrors: []string{`table "child" column "slug"`, "generatedStorage", "PERSISTED"},
		},
		{
			name: "storage without generated expression",
			mutate: func(table *SchemaTable) {
				table.Columns[2].GeneratedStorage = "STORED"
			},
			wantErrors: []string{`table "child" column "slug"`, "generatedStorage", "generatedSql"},
		},
		{
			name: "empty index",
			mutate: func(table *SchemaTable) {
				table.Indexes = []SchemaIndex{{Name: "idx_child_slug"}}
			},
			wantErrors: []string{`table "child" index "idx_child_slug"`, "at least one column"},
		},
		{
			name: "unknown index column",
			mutate: func(table *SchemaTable) {
				table.Indexes = []SchemaIndex{{Name: "idx_child_missing", Columns: []string{"missing"}}}
			},
			wantErrors: []string{`table "child" index idx_child_missing`, `unknown column "missing"`},
		},
		{
			name: "duplicate index name",
			mutate: func(table *SchemaTable) {
				table.Indexes = []SchemaIndex{
					{Name: "idx_child_slug", Columns: []string{"slug"}},
					{Name: "idx_child_slug", Columns: []string{"parent_id"}},
				}
			},
			wantErrors: []string{`table "child"`, `duplicate index "idx_child_slug"`},
		},
		{
			name: "foreign key column count mismatch",
			mutate: func(table *SchemaTable) {
				table.ForeignKeys = []SchemaForeignKey{{Name: "fk_child_parent", Columns: []string{"parent_id"}, ReferenceTable: "parent", ReferenceColumns: []string{"id", "tenant_id"}}}
			},
			wantErrors: []string{`table "child" foreign key "fk_child_parent"`, "equal non-zero"},
		},
		{
			name: "unknown foreign key column",
			mutate: func(table *SchemaTable) {
				table.ForeignKeys = []SchemaForeignKey{{Name: "fk_child_parent", Columns: []string{"missing"}, ReferenceTable: "parent", ReferenceColumns: []string{"id"}}}
			},
			wantErrors: []string{`table "child" foreign key fk_child_parent`, `unknown column "missing"`},
		},
		{
			name: "invalid foreign key action",
			mutate: func(table *SchemaTable) {
				table.ForeignKeys = []SchemaForeignKey{{Name: "fk_child_parent", Columns: []string{"parent_id"}, ReferenceTable: "parent", ReferenceColumns: []string{"id"}, OnDelete: "ERASE"}}
			},
			wantErrors: []string{`table "child" foreign key "fk_child_parent"`, "ON DELETE", "ERASE"},
		},
		{
			name: "set null requires nullable local columns",
			mutate: func(table *SchemaTable) {
				table.Columns[1].Nullable = false
				table.ForeignKeys = []SchemaForeignKey{{Name: "fk_child_parent", Columns: []string{"parent_id"}, ReferenceTable: "parent", ReferenceColumns: []string{"id"}, OnUpdate: "SET NULL"}}
			},
			wantErrors: []string{`table "child" foreign key "fk_child_parent"`, "SET NULL", `column "parent_id"`, "nullable"},
		},
		{
			name: "duplicate foreign key name",
			mutate: func(table *SchemaTable) {
				foreignKey := SchemaForeignKey{Name: "fk_child_parent", Columns: []string{"parent_id"}, ReferenceTable: "parent", ReferenceColumns: []string{"id"}}
				table.ForeignKeys = []SchemaForeignKey{foreignKey, foreignKey}
			},
			wantErrors: []string{`table "child"`, `duplicate foreign key "fk_child_parent"`},
		},
		{
			name: "empty check expression",
			mutate: func(table *SchemaTable) {
				table.Checks = []SchemaCheck{{Name: "chk_child_slug", Expression: "  "}}
			},
			wantErrors: []string{`table "child" check "chk_child_slug"`, "expression"},
		},
		{
			name: "duplicate check name",
			mutate: func(table *SchemaTable) {
				check := SchemaCheck{Name: "chk_child_slug", Expression: "slug <> ''"}
				table.Checks = []SchemaCheck{check, check}
			},
			wantErrors: []string{`table "child"`, `duplicate check "chk_child_slug"`},
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			table := validExplicitSchemaTable()
			test.mutate(&table)

			_, err := RenderCreateTable(table)
			if err == nil {
				t.Fatalf("expected invalid schema to be rejected: %+v", table)
			}
			for _, fragment := range test.wantErrors {
				if !strings.Contains(err.Error(), fragment) {
					t.Fatalf("expected error %q to contain %q", err, fragment)
				}
			}
		})
	}
}

func validExplicitSchemaTable() SchemaTable {
	return SchemaTable{
		Name:         "child",
		Purpose:      "Store children belonging to a parent.",
		TableComment: "Child records.",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "Stable child identifier."},
			{Name: "parent_id", SQLType: "VARCHAR(64)", Nullable: true, Comment: "Owning parent identifier."},
			{Name: "slug", SQLType: "VARCHAR(190)", Comment: "Child slug."},
		},
	}
}
