package generator

import (
	"reflect"
	"strings"
	"testing"
)

func TestAuthenticationMigrationMetadataAndCopiesAreDeterministic(t *testing.T) {
	first := AuthenticationMigration()
	second := AuthenticationMigration()
	if !reflect.DeepEqual(first, second) {
		t.Fatalf("authentication migration metadata is not deterministic: first=%+v second=%+v", first, second)
	}
	if first.Version != "005" || first.Name != "authentication_and_login_branding" {
		t.Fatalf("unexpected authentication migration identity: %+v", first)
	}
	if first.UpPath != "deployments/mysql/005_authentication_and_login_branding.up.sql" || first.DownPath != "deployments/mysql/005_authentication_and_login_branding.down.sql" {
		t.Fatalf("unexpected authentication migration paths: up=%q down=%q", first.UpPath, first.DownPath)
	}
	assertSHA256Matches(t, first.UpChecksum, first.UpSQL)
	assertSHA256Matches(t, first.DownChecksum, first.DownSQL)
	assertMigrationFileMatches(t, first.UpPath, first.UpSQL)
	assertMigrationFileMatches(t, first.DownPath, first.DownSQL)
}

func TestAuthenticationMigrationDefinesRequiredSchemaContracts(t *testing.T) {
	migration := AuthenticationMigration()
	wantTables := []string{
		"yk_users",
		"yk_sessions",
		"yk_media_assets",
		"yk_auth_identities",
		"yk_auth_challenges",
		"yk_auth_brand_configs",
		"yk_auth_brand_asset_references",
	}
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
		t.Fatalf("authentication migration tables=%v want=%v", gotTables, wantTables)
	}

	for tableName, columns := range map[string][]string{
		"yk_users":                       {"normalized_email", "normalized_phone", "password_hash_algorithm", "password_hash_parameters_json", "password_changed_at", "email_verified_at", "phone_verified_at"},
		"yk_sessions":                    {"csrf_hash", "absolute_expires_at", "rotated_from_session_id", "rotated_at", "revoked_at", "revocation_reason", "client_ip_hash", "user_agent_summary", "device_id_hash"},
		"yk_media_assets":                {"purpose", "visibility", "derivative_of_asset_id", "derivative_variant", "derivative_metadata_json", "safety_scan_status", "metadata_sanitized_at"},
		"yk_auth_identities":             {"user_id", "provider", "provider_subject", "normalized_email", "normalized_phone", "verified", "verified_at", "profile_summary_json"},
		"yk_auth_challenges":             {"purpose", "provider", "target_digest", "secret_hash", "pkce_verifier_hash", "state_hash", "expected_redirect", "attempts", "max_attempts", "expires_at", "consumed_at", "request_ip_hash", "user_agent_summary", "created_at"},
		"yk_auth_brand_configs":          {"version", "status", "config_json", "content_sha256", "created_by", "source_version", "published_at", "created_at"},
		"yk_auth_brand_asset_references": {"config_id", "asset_id", "purpose", "created_at"},
	} {
		table := authenticationTestTable(t, migration.Tables, tableName)
		for _, columnName := range columns {
			if !authenticationTestHasColumn(table, columnName) {
				t.Errorf("table %s missing required column %s", tableName, columnName)
			}
		}
	}

	for _, tableName := range []string{"yk_users", "yk_sessions", "yk_media_assets"} {
		table := authenticationTestTable(t, migration.Tables, tableName)
		baseColumns := map[string]struct{}{}
		switch tableName {
		case "yk_users", "yk_sessions":
			for _, baseline := range assetTables() {
				if baseline.Name == tableName {
					for _, column := range baseline.ColumnDefinitions {
						baseColumns[column.Name] = struct{}{}
					}
				}
			}
		case "yk_media_assets":
			for _, column := range mediaAssetsTable().Columns {
				baseColumns[column.Name] = struct{}{}
			}
		}
		for _, column := range table.Columns {
			if _, existed := baseColumns[column.Name]; !existed && !column.Nullable && column.DefaultSQL == "" {
				t.Errorf("ALTER-added column %s.%s must be nullable or safely defaulted", tableName, column.Name)
			}
		}
	}

	for _, fragment := range []string{
		"ALTER TABLE yk_users",
		"ALTER TABLE yk_sessions",
		"ALTER TABLE yk_media_assets",
		"CREATE TABLE IF NOT EXISTS yk_auth_identities",
		"UNIQUE KEY uq_auth_identities_provider_subject (provider, provider_subject)",
		"CREATE TABLE IF NOT EXISTS yk_auth_challenges",
		"CREATE TABLE IF NOT EXISTS yk_auth_brand_configs",
		"UNIQUE KEY uq_auth_brand_configs_published_slot (published_slot)",
		"CREATE TABLE IF NOT EXISTS yk_auth_brand_asset_references",
		"ON DELETE RESTRICT",
		"ON DELETE CASCADE",
		"CHECK (",
		"COMMENT '",
	} {
		if !strings.Contains(migration.UpSQL, fragment) {
			t.Errorf("authentication UpSQL is missing %q", fragment)
		}
	}
}

func TestAuthenticationMigrationExistingTableColumnOrderMatchesDDL(t *testing.T) {
	migration := AuthenticationMigration()
	for tableName, want := range map[string][]string{
		"yk_users": {
			"id", "email", "normalized_email", "normalized_phone", "display_name", "role_id", "password_hash",
			"password_hash_algorithm", "password_hash_parameters_json", "password_changed_at", "email_verified_at", "phone_verified_at",
			"status", "last_login_at", "created_at", "updated_at",
		},
		"yk_sessions": {
			"id", "user_id", "token_hash", "csrf_hash", "status", "expires_at", "absolute_expires_at", "rotated_from_session_id",
			"rotated_at", "revoked_at", "revocation_reason", "client_ip_hash", "user_agent_summary", "device_id_hash", "last_seen_at", "created_at",
		},
		"yk_media_assets": {
			"id", "owner_id", "purpose", "visibility", "kind", "mime_type", "byte_size", "storage_provider", "object_key", "sha256",
			"derivative_of_asset_id", "derivative_variant", "derivative_metadata_json", "safety_scan_status", "metadata_sanitized_at",
			"width", "height", "metadata_json", "status", "created_at", "updated_at",
		},
	} {
		table := authenticationTestTable(t, migration.Tables, tableName)
		got := make([]string, 0, len(table.Columns))
		for _, column := range table.Columns {
			got = append(got, column.Name)
		}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("table %s column order=%v want=%v", tableName, got, want)
		}
	}
	if migration.UpChecksum != "aa4b0945710813032448aab42fb4754c1d85a0f2d4ca3ca0d7be8336c02a36ac" {
		t.Fatalf("005 UpSQL checksum changed while correcting schema metadata: %s", migration.UpChecksum)
	}
}

func TestAuthenticationMigrationDownOwnsOnly005Structures(t *testing.T) {
	downSQL := AuthenticationMigration().DownSQL
	for _, fragment := range []string{
		"DROP TABLE IF EXISTS yk_auth_brand_asset_references;",
		"DROP TABLE IF EXISTS yk_auth_brand_configs;",
		"DROP TABLE IF EXISTS yk_auth_challenges;",
		"DROP TABLE IF EXISTS yk_auth_identities;",
		"ALTER TABLE yk_media_assets",
		"ALTER TABLE yk_sessions",
		"ALTER TABLE yk_users",
	} {
		if !strings.Contains(downSQL, fragment) {
			t.Errorf("authentication DownSQL is missing %q", fragment)
		}
	}
	for _, existingTable := range []string{"yk_users", "yk_sessions", "yk_media_assets", "yk_schema_migrations"} {
		if strings.Contains(downSQL, "DROP TABLE IF EXISTS "+existingTable) {
			t.Fatalf("authentication DownSQL must not drop pre-005 table %s", existingTable)
		}
	}
	if !strings.HasSuffix(downSQL, "DELETE FROM yk_schema_migrations WHERE version = '005';\n") {
		t.Fatalf("authentication DownSQL must delete only ledger row 005 last:\n%s", downSQL)
	}
}

func authenticationTestTable(t *testing.T, tables []SchemaTable, name string) SchemaTable {
	t.Helper()
	for _, table := range tables {
		if table.Name == name {
			return table
		}
	}
	t.Fatalf("missing schema table %s", name)
	return SchemaTable{}
}

func authenticationTestHasColumn(table SchemaTable, name string) bool {
	for _, column := range table.Columns {
		if column.Name == name {
			return true
		}
	}
	return false
}
