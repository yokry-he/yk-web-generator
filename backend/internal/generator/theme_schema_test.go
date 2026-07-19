package generator

import (
	"reflect"
	"strings"
	"testing"
)

func TestThemeStudioMigrationMetadataAndCopiesAreDeterministic(t *testing.T) {
	first := ThemeStudioMigration()
	second := ThemeStudioMigration()
	if !reflect.DeepEqual(first, second) {
		t.Fatalf("theme studio migration metadata is not deterministic: first=%+v second=%+v", first, second)
	}
	if first.Version != "006" || first.Name != "theme_studio" {
		t.Fatalf("unexpected theme studio migration identity: %+v", first)
	}
	if first.UpPath != "deployments/mysql/006_theme_studio.up.sql" || first.DownPath != "deployments/mysql/006_theme_studio.down.sql" {
		t.Fatalf("unexpected theme studio migration paths: up=%q down=%q", first.UpPath, first.DownPath)
	}
	assertSHA256Matches(t, first.UpChecksum, first.UpSQL)
	assertSHA256Matches(t, first.DownChecksum, first.DownSQL)
	assertMigrationFileMatches(t, first.UpPath, first.UpSQL)
	assertMigrationFileMatches(t, first.DownPath, first.DownSQL)
}

func TestThemeStudioMigrationDefinesRequiredSchemaContracts(t *testing.T) {
	migration := ThemeStudioMigration()
	wantTables := []string{"themes", "theme_versions"}
	gotTables := make([]string, 0, len(migration.Tables))
	for _, table := range migration.Tables {
		gotTables = append(gotTables, table.Name)
		if table.TableComment == "" || table.Purpose == "" || table.CharacterSet != DefaultSchemaCharacterSet || table.Collation != DefaultSchemaCollation {
			t.Fatalf("table %s lacks documented schema metadata: %+v", table.Name, table)
		}
		for _, column := range table.Columns {
			if column.Comment == "" {
				t.Fatalf("table %s column %s lacks a comment", table.Name, column.Name)
			}
		}
	}
	if !reflect.DeepEqual(gotTables, wantTables) {
		t.Fatalf("theme studio migration tables=%v want=%v", gotTables, wantTables)
	}

	themes := themeStudioTestTable(t, migration.Tables, "themes")
	for _, columnName := range []string{"id", "owner_id", "name", "description", "mode", "visibility", "type", "tags", "tokens", "component_libraries", "seed_color", "version", "parent_id", "created_at", "updated_at"} {
		if !themeStudioTestHasColumn(themes, columnName) {
			t.Errorf("themes missing required column %s", columnName)
		}
	}
	versions := themeStudioTestTable(t, migration.Tables, "theme_versions")
	for _, columnName := range []string{"id", "theme_id", "version", "tokens", "created_by", "created_at"} {
		if !themeStudioTestHasColumn(versions, columnName) {
			t.Errorf("theme_versions missing required column %s", columnName)
		}
	}

	for _, fragment := range []string{
		"CREATE TABLE IF NOT EXISTS themes",
		"CREATE TABLE IF NOT EXISTS theme_versions",
		"KEY ix_themes_owner (owner_id)",
		"KEY ix_themes_visibility (visibility)",
		"UNIQUE KEY uq_theme_version (theme_id, version)",
		"CONSTRAINT chk_themes_mode CHECK (mode IN ('light', 'dark', 'dual'))",
		"CONSTRAINT chk_themes_visibility CHECK (visibility IN ('private', 'public'))",
		"CONSTRAINT chk_themes_type CHECK (type IN ('built-in', 'custom'))",
		"CONSTRAINT chk_themes_version CHECK (version > 0)",
		"CONSTRAINT chk_theme_versions_version CHECK (version > 0)",
		"COMMENT '",
	} {
		if !strings.Contains(migration.UpSQL, fragment) {
			t.Errorf("theme studio UpSQL is missing %q", fragment)
		}
	}
}

func TestThemeStudioMigrationDownOwnsOnly006Structures(t *testing.T) {
	downSQL := ThemeStudioMigration().DownSQL
	for _, fragment := range []string{
		"DROP TABLE IF EXISTS theme_versions;",
		"DROP TABLE IF EXISTS themes;",
	} {
		if !strings.Contains(downSQL, fragment) {
			t.Errorf("theme studio DownSQL is missing %q", fragment)
		}
	}
	for _, existingTable := range []string{"yk_users", "yk_sessions", "yk_themes", "yk_schema_migrations", "yk_auth_identities"} {
		if strings.Contains(downSQL, "DROP TABLE IF EXISTS "+existingTable) {
			t.Fatalf("theme studio DownSQL must not drop pre-006 table %s", existingTable)
		}
	}
	if !strings.HasSuffix(downSQL, "DELETE FROM yk_schema_migrations WHERE version = '006';\n") {
		t.Fatalf("theme studio DownSQL must delete only ledger row 006 last:\n%s", downSQL)
	}
}

func themeStudioTestTable(t *testing.T, tables []SchemaTable, name string) SchemaTable {
	t.Helper()
	for _, table := range tables {
		if table.Name == name {
			return table
		}
	}
	t.Fatalf("missing schema table %s", name)
	return SchemaTable{}
}

func themeStudioTestHasColumn(table SchemaTable, name string) bool {
	for _, column := range table.Columns {
		if column.Name == name {
			return true
		}
	}
	return false
}
