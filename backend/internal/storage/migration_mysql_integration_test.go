package storage

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"

	mysqldriver "github.com/go-sql-driver/mysql"

	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapp"
	"yk-web-generator/backend/internal/generator"
)

const (
	migrationIntegrationDatabasePrefix = "yk_test_migration_"
	builderIntegrationDatabasePrefix   = "yk_test_builder_"
)

var errMigrationCleanupRestoreFailed = errors.New("migration cleanup foreign key restoration failed")

func TestValidateMigrationIntegrationDSN(t *testing.T) {
	for _, test := range []struct {
		name, dsn, database string
		wantErr             bool
	}{
		{name: "dedicated migration compatibility", dsn: "tester:secret@tcp(127.0.0.1:3306)/yk_test_migration_case?multiStatements=true&parseTime=true", database: "yk_test_migration_case"},
		{name: "shared builder matrix", dsn: "tester:secret@tcp(127.0.0.1:3306)/yk_test_builder_case?multiStatements=true&parseTime=true", database: "yk_test_builder_case"},
		{name: "builder prefix without suffix", dsn: "tester:secret@tcp(127.0.0.1:3306)/yk_test_builder_?multiStatements=true", wantErr: true},
		{name: "builder near miss", dsn: "tester:secret@tcp(127.0.0.1:3306)/yk_test_builders_case?multiStatements=true", wantErr: true},
		{name: "system_mysql", dsn: "tester:secret@tcp(127.0.0.1:3306)/mysql?multiStatements=true", wantErr: true},
		{name: "ordinary_database", dsn: "tester:secret@tcp(127.0.0.1:3306)/yk_web_generator?multiStatements=true", wantErr: true},
		{name: "prefix_too_broad", dsn: "tester:secret@tcp(127.0.0.1:3306)/yk_test_customer?multiStatements=true", wantErr: true},
		{name: "multi_statements_required", dsn: "tester:secret@tcp(127.0.0.1:3306)/yk_test_migration_case", wantErr: true},
		{name: "malformed", dsn: "://", wantErr: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			database, err := validateMigrationIntegrationDSN(test.dsn)
			if test.wantErr {
				if err == nil {
					t.Fatalf("unsafe DSN accepted with database %q", database)
				}
				return
			}
			if err != nil || database != test.database {
				t.Fatalf("database=%q err=%v", database, err)
			}
		})
	}
}

func TestDropMigrationIntegrationTablesUsesOneConnectionAndRestoresChecks(t *testing.T) {
	executor := &recordingMigrationCleanupExecutor{}

	if err := dropMigrationIntegrationTables(t.Context(), executor, []string{"yk_permissions", "yk_roles"}); err != nil {
		t.Fatalf("drop isolated tables: %v", err)
	}

	want := []string{
		"SET FOREIGN_KEY_CHECKS=0",
		"DROP TABLE IF EXISTS `yk_permissions`",
		"DROP TABLE IF EXISTS `yk_roles`",
		"SET FOREIGN_KEY_CHECKS=1",
	}
	if strings.Join(executor.queries, "\n") != strings.Join(want, "\n") {
		t.Fatalf("queries=%q want=%q", executor.queries, want)
	}
}

func TestDropMigrationIntegrationTablesJoinsDropAndRestoreErrors(t *testing.T) {
	dropErr := errors.New("drop failed")
	restoreErr := errors.New("restore failed")
	executor := &recordingMigrationCleanupExecutor{errorsByQuery: map[string]error{
		"DROP TABLE IF EXISTS `yk_permissions`": dropErr,
		"SET FOREIGN_KEY_CHECKS=1":              restoreErr,
	}}

	err := dropMigrationIntegrationTables(t.Context(), executor, []string{"yk_permissions", "yk_roles"})
	if !errors.Is(err, dropErr) || !errors.Is(err, restoreErr) {
		t.Fatalf("error=%v must join drop=%v and restore=%v", err, dropErr, restoreErr)
	}
	want := []string{
		"SET FOREIGN_KEY_CHECKS=0",
		"DROP TABLE IF EXISTS `yk_permissions`",
		"SET FOREIGN_KEY_CHECKS=1",
	}
	if strings.Join(executor.queries, "\n") != strings.Join(want, "\n") {
		t.Fatalf("queries=%q want=%q", executor.queries, want)
	}
}

func TestDropMigrationIntegrationTablesRestoresAfterDisableFailureWithFreshContext(t *testing.T) {
	disableErr := errors.New("disable failed")
	restoreErr := errors.New("restore failed")
	executor := &recordingMigrationCleanupExecutor{errorsByQuery: map[string]error{
		"SET FOREIGN_KEY_CHECKS=0": disableErr,
		"SET FOREIGN_KEY_CHECKS=1": restoreErr,
	}}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	err := dropMigrationIntegrationTables(ctx, executor, []string{"yk_permissions"})
	if !errors.Is(err, disableErr) || !errors.Is(err, restoreErr) {
		t.Fatalf("error=%v must join disable=%v and restore=%v", err, disableErr, restoreErr)
	}
	if len(executor.contextErrors) != 2 || executor.contextErrors[0] != context.Canceled || executor.contextErrors[1] != nil {
		t.Fatalf("context errors=%v; restore must use a live context derived with WithoutCancel", executor.contextErrors)
	}
}

func TestValidateMySQL84Version(t *testing.T) {
	for _, test := range []struct {
		version string
		wantErr bool
	}{
		{version: "8.4.0"},
		{version: "8.4.8-commercial"},
		{version: "8.0.42", wantErr: true},
		{version: "9.0.1", wantErr: true},
		{version: "10.11.13-MariaDB", wantErr: true},
	} {
		t.Run(test.version, func(t *testing.T) {
			err := validateMySQL84Version(test.version)
			if (err != nil) != test.wantErr {
				t.Fatalf("validateMySQL84Version(%q) error=%v wantErr=%v", test.version, err, test.wantErr)
			}
		})
	}
}

type recordingMigrationCleanupExecutor struct {
	queries       []string
	contextErrors []error
	errorsByQuery map[string]error
}

func (executor *recordingMigrationCleanupExecutor) ExecContext(ctx context.Context, query string, _ ...any) (sql.Result, error) {
	executor.queries = append(executor.queries, query)
	executor.contextErrors = append(executor.contextErrors, ctx.Err())
	return migrationCleanupResult(0), executor.errorsByQuery[query]
}

type migrationCleanupResult int64

func (result migrationCleanupResult) LastInsertId() (int64, error) { return int64(result), nil }
func (result migrationCleanupResult) RowsAffected() (int64, error) { return int64(result), nil }

// TestMigrationRunnerMySQL84Integration 默认跳过。只有提供专用 BUILDER_MYSQL_TEST_DSN
// 和显式破坏性 gate 才运行；DSN database 使用文档统一的 yk_test_builder_ 前缀，
// 同时兼容历史 yk_test_migration_ 前缀。测试只清理该专用库，
// 永不枚举、连接或修改用户的普通 MySQL schema。
func TestMigrationRunnerMySQL84Integration(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("BUILDER_MYSQL_TEST_DSN"))
	if dsn == "" {
		t.Skip("BUILDER_MYSQL_TEST_DSN is not configured")
	}
	if os.Getenv("BUILDER_MYSQL_TEST_ALLOW_DESTRUCTIVE") != "builder-repository" {
		t.Fatal("BUILDER_MYSQL_TEST_ALLOW_DESTRUCTIVE must equal builder-repository")
	}
	database, err := validateMigrationIntegrationDSN(dsn)
	if err != nil {
		t.Fatalf("refusing unsafe integration DSN: %v", err)
	}
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		t.Fatalf("open isolated MySQL test database: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Minute)
	t.Cleanup(cancel)
	if err := db.PingContext(ctx); err != nil {
		t.Fatalf("ping isolated MySQL test database %s: %v", database, err)
	}
	var serverVersion string
	if err := db.QueryRowContext(ctx, "SELECT VERSION()").Scan(&serverVersion); err != nil {
		t.Fatalf("query isolated MySQL server version: %v", err)
	}
	if err := validateMySQL84Version(serverVersion); err != nil {
		t.Fatalf("explicit MySQL 8.4 integration gate rejected server: %v", err)
	}
	reset := func(t *testing.T) {
		t.Helper()
		if err := resetMigrationIntegrationDatabase(ctx, db, database); err != nil {
			t.Fatalf("reset isolated migration database: %v", err)
		}
	}
	t.Cleanup(func() {
		cleanupContext, cleanupCancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cleanupCancel()
		if err := resetMigrationIntegrationDatabase(cleanupContext, db, database); err != nil {
			t.Errorf("final reset of isolated migration database: %v", err)
		}
	})

	t.Run("clean_004_roundtrips_through_002_and_001", func(t *testing.T) {
		reset(t)
		runner := &MigrationRunner{DB: db, Migrations: DefaultMigrations()}
		if err := runner.Up(ctx, "004"); err != nil {
			t.Fatalf("clean MySQL 8.4 up 004 failed: %v", err)
		}
		if err := runner.Verify(ctx, "004"); err != nil {
			t.Fatalf("verify clean 004: %v", err)
		}
		assertMigrationLedgerVersions(t, ctx, db, []string{"001", "002", "003", "004"})
		assertBuilderMigrationTableCount(t, ctx, db, database, 9)

		if err := runner.Down(ctx, "002"); err != nil {
			t.Fatalf("down 004 through 003 to 002: %v", err)
		}
		if err := runner.Verify(ctx, "002"); err != nil {
			t.Fatalf("verify 002 after 003 down: %v", err)
		}
		assertMigrationLedgerVersions(t, ctx, db, []string{"001", "002"})
		assertBuilderMigrationTableCount(t, ctx, db, database, 8)
		if err := runner.Up(ctx, "004"); err != nil {
			t.Fatalf("restore 004 from 002: %v", err)
		}
		if err := runner.Verify(ctx, "004"); err != nil {
			t.Fatalf("verify restored 004 from 002: %v", err)
		}
		assertMigrationLedgerVersions(t, ctx, db, []string{"001", "002", "003", "004"})
		assertBuilderMigrationTableCount(t, ctx, db, database, 9)

		if err := runner.Down(ctx, "001"); err != nil {
			t.Fatalf("down 004 through 002 to 001: %v", err)
		}
		if err := runner.Verify(ctx, "001"); err != nil {
			t.Fatalf("verify clean 001 recovery point: %v", err)
		}
		assertMigrationLedgerVersions(t, ctx, db, []string{"001"})
		assertBuilderMigrationTableCount(t, ctx, db, database, 0)
		if err := runner.Up(ctx, "004"); err != nil {
			t.Fatalf("restore 004 from 001: %v", err)
		}
		if err := runner.Verify(ctx, "004"); err != nil {
			t.Fatalf("verify restored 004 from 001: %v", err)
		}
		assertMigrationLedgerVersions(t, ctx, db, []string{"001", "002", "003", "004"})
		assertBuilderMigrationTableCount(t, ctx, db, database, 9)
	})

	t.Run("004_backfills_only_personal_site_and_roundtrips_to_003", func(t *testing.T) {
		reset(t)
		runner := &MigrationRunner{DB: db, Migrations: DefaultMigrations()}
		if err := runner.Up(ctx, "003"); err != nil {
			t.Fatalf("prepare legacy 003 schema: %v", err)
		}
		if err := runner.Verify(ctx, "003"); err != nil {
			t.Fatalf("verify prepared 003 schema: %v", err)
		}

		const fixtureSQL = `
INSERT INTO yk_projects (id,name,stack_json,features_json,variables_json,status,created_at,updated_at) VALUES
  ('project_personal_legacy','personal legacy',JSON_OBJECT(),JSON_OBJECT(),JSON_OBJECT(),'draft',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)),
  ('project_unknown_legacy','unknown legacy',JSON_OBJECT(),JSON_OBJECT(),JSON_OBJECT(),'draft',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6));
INSERT INTO yk_builder_documents (id,project_id,template_package_id,schema_version,revision,status,global_settings_json,data_sources_json,asset_ids_json,created_at,updated_at) VALUES
  ('doc_personal_legacy','project_personal_legacy','personal-site',1,0,'draft',JSON_OBJECT(),JSON_OBJECT(),JSON_ARRAY(),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)),
  ('doc_unknown_legacy','project_unknown_legacy','unknown-package',1,0,'draft',JSON_OBJECT(),JSON_OBJECT(),JSON_ARRAY(),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6));
INSERT INTO yk_builder_templates (id,template_package_id,kind,name,slug,status,current_version_number,created_at,updated_at) VALUES
  ('tpl_personal_legacy','personal-site','official','personal legacy','personal-legacy','published',1,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)),
  ('tpl_unknown_legacy','unknown-package','official','unknown legacy','unknown-legacy','published',1,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6));
INSERT INTO yk_builder_template_versions (id,template_id,version_number,schema_version,document_json,content_sha256,created_at) VALUES
  ('tplv_personal_legacy','tpl_personal_legacy',1,1,JSON_OBJECT('schemaVersion',1),REPEAT('a',64),UTC_TIMESTAMP(6)),
  ('tplv_unknown_legacy','tpl_unknown_legacy',1,1,JSON_OBJECT('schemaVersion',1),REPEAT('b',64),UTC_TIMESTAMP(6));`
		if _, err := db.ExecContext(ctx, fixtureSQL); err != nil {
			t.Fatalf("insert 003 legacy package fixtures: %v", err)
		}
		legacyDocument := builder.FixtureDocument()
		legacyDocument.ID, legacyDocument.ProjectID = "doc_personal_valid_v1", "project_personal_valid_v1"
		globalJSON, err := json.Marshal(legacyDocument.GlobalSettings)
		if err != nil {
			t.Fatal(err)
		}
		dataSourcesJSON, err := json.Marshal(legacyDocument.DataSources)
		if err != nil {
			t.Fatal(err)
		}
		assetIDsJSON, err := json.Marshal(legacyDocument.AssetIDs)
		if err != nil {
			t.Fatal(err)
		}
		now := time.Date(2026, 7, 15, 1, 2, 3, 0, time.UTC)
		if _, err := db.ExecContext(ctx, `INSERT INTO yk_projects (id,name,stack_json,features_json,variables_json,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)`, legacyDocument.ProjectID, "valid schema v1", `{}`, `{}`, `{}`, "draft", now, now); err != nil {
			t.Fatalf("insert valid schema-v1 project: %v", err)
		}
		if _, err := db.ExecContext(ctx, `INSERT INTO yk_builder_documents (id,project_id,template_package_id,schema_version,revision,status,default_theme_id,global_settings_json,data_sources_json,asset_ids_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, legacyDocument.ID, legacyDocument.ProjectID, legacyDocument.TemplatePackageID, 1, 0, "draft", legacyDocument.GlobalSettings.DefaultThemeID, globalJSON, dataSourcesJSON, assetIDsJSON, now, now); err != nil {
			t.Fatalf("insert valid schema-v1 document: %v", err)
		}
		for _, page := range legacyDocument.Pages {
			pageJSON, marshalErr := json.Marshal(page)
			if marshalErr != nil {
				t.Fatal(marshalErr)
			}
			if _, err := db.ExecContext(ctx, `INSERT INTO yk_builder_pages (id,document_id,page_key,route_path,title,sort_order,page_revision,page_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`, page.ID, legacyDocument.ID, page.Key, page.RoutePath, page.Title, page.SortOrder, 0, pageJSON, now, now); err != nil {
				t.Fatalf("insert valid schema-v1 page: %v", err)
			}
		}
		legacySnapshotMap := map[string]any{}
		currentSnapshot, err := json.Marshal(legacyDocument)
		if err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(currentSnapshot, &legacySnapshotMap); err != nil {
			t.Fatal(err)
		}
		delete(legacySnapshotMap, "templatePackageVersion")
		legacySnapshotMap["schemaVersion"] = 1
		legacySnapshot, err := json.Marshal(legacySnapshotMap)
		if err != nil {
			t.Fatal(err)
		}
		legacyEnvelope, err := encodeLosslessJSONWithinLimit(legacySnapshot, builderapp.DefaultLimits().MaxSnapshotJSONBytes)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.ExecContext(ctx, `UPDATE yk_builder_template_versions SET document_json=?,content_sha256=? WHERE id='tplv_personal_legacy'`, legacyEnvelope, snapshotDigest(legacySnapshot)); err != nil {
			t.Fatalf("replace personal template fixture with valid schema-v1 snapshot: %v", err)
		}

		assertPackageVersionColumnCount(t, ctx, db, database, 0)
		if err := runner.Up(ctx, "004"); err != nil {
			t.Fatalf("upgrade legacy 003 fixtures to 004: %v", err)
		}
		if err := runner.Verify(ctx, "004"); err != nil {
			t.Fatalf("verify upgraded legacy 004 schema: %v", err)
		}
		assertLegacyPackageVersions(t, ctx, db)

		transactions := NewMySQLTransactions(db, legacyPersonalSiteRegistryProvider{}, builderapp.DefaultLimits())
		migrated, err := transactions.ReadStore().GetDocument(ctx, legacyDocument.ID)
		if err != nil || migrated.Document.SchemaVersion != builder.CurrentSchemaVersion || migrated.Document.TemplatePackageVersion != "1.0.0" || len(migrated.Document.Pages) != len(legacyDocument.Pages) {
			t.Fatalf("read valid schema-v1 document after 004: schema=%d packageVersion=%q pages=%d err=%v", migrated.Document.SchemaVersion, migrated.Document.TemplatePackageVersion, len(migrated.Document.Pages), err)
		}
		legacyTemplate, err := transactions.ReadStore().GetTemplateVersion(ctx, "tpl_personal_legacy", nil)
		if err != nil || legacyTemplate.SchemaVersion != 1 || !json.Valid(legacyTemplate.DocumentJSON) || !strings.Contains(string(legacyTemplate.DocumentJSON), `"schemaVersion":1`) {
			t.Fatalf("read valid immutable schema-v1 template after 004: version=%#v err=%v", legacyTemplate, err)
		}
		if _, err := transactions.ReadStore().GetDocument(ctx, "doc_unknown_legacy"); !errors.Is(err, builderapp.ErrValidation) {
			t.Fatalf("unknown legacy document must fail closed with validation error, got %v", err)
		}
		if _, err := transactions.ReadStore().GetTemplateVersion(ctx, "tpl_unknown_legacy", nil); !errors.Is(err, builderapp.ErrValidation) {
			t.Fatalf("unknown legacy template version must fail closed with validation error, got %v", err)
		}
		listed, err := transactions.ReadStore().ListTemplates(ctx, builderapp.TemplateFilter{VisibilityAll: true, Page: builderapp.PageRequest{Limit: 10}})
		if err != nil || len(listed) != 1 || listed[0].ID != "tpl_personal_legacy" {
			t.Fatalf("template list must exclude unknown legacy package row: listed=%#v err=%v", listed, err)
		}

		if err := runner.Down(ctx, "003"); err != nil {
			t.Fatalf("down 004 to 003: %v", err)
		}
		if err := runner.Verify(ctx, "003"); err != nil {
			t.Fatalf("verify 003 after 004 down: %v", err)
		}
		assertPackageVersionColumnCount(t, ctx, db, database, 0)
		if err := runner.Up(ctx, "004"); err != nil {
			t.Fatalf("restore 004 after legacy down roundtrip: %v", err)
		}
		if err := runner.Verify(ctx, "004"); err != nil {
			t.Fatalf("verify restored 004 after legacy down roundtrip: %v", err)
		}
		assertLegacyPackageVersions(t, ctx, db)
	})

	t.Run("005_verifies_and_adopts_complete_mysql_schema", func(t *testing.T) {
		reset(t)
		runner := &MigrationRunner{DB: db, Migrations: DefaultMigrations()}
		if err := runner.Up(ctx, "001"); err != nil {
			t.Fatalf("prepare isolated 001 schema: %v", err)
		}
		if err := runner.Up(ctx, "005"); err != nil {
			t.Fatalf("upgrade isolated 001 schema through 005: %v", err)
		}
		if err := runner.Verify(ctx, "005"); err != nil {
			t.Fatalf("verify clean MySQL 8.4 005 schema: %v", err)
		}
		assertMigrationLedgerVersions(t, ctx, db, []string{"001", "002", "003", "004", "005"})
		authentication := DefaultMigrations()[4]
		assertMigrationColumnOrdinals(t, ctx, db, database, authentication)
		assertAuthenticationImplicitForeignKeyIndex(t, ctx, db, database)

		if _, err := db.ExecContext(ctx, "DELETE FROM yk_schema_migrations WHERE version = '005'"); err != nil {
			t.Fatalf("remove only isolated 005 ledger row: %v", err)
		}
		assertMigrationLedgerVersions(t, ctx, db, []string{"001", "002", "003", "004"})
		if err := runner.Up(ctx, "005"); err != nil {
			t.Fatalf("adopt complete MySQL 8.4 005 schema: %v", err)
		}
		var executionMS int64
		if err := db.QueryRowContext(ctx, "SELECT execution_ms FROM yk_schema_migrations WHERE version = '005'").Scan(&executionMS); err != nil {
			t.Fatalf("read adopted isolated 005 ledger row: %v", err)
		}
		if executionMS != 0 {
			t.Fatalf("adopted isolated 005 execution_ms=%d want=0", executionMS)
		}
		if err := runner.Verify(ctx, "005"); err != nil {
			t.Fatalf("verify adopted MySQL 8.4 005 schema: %v", err)
		}
		assertMigrationColumnOrdinals(t, ctx, db, database, authentication)
		assertAuthenticationImplicitForeignKeyIndex(t, ctx, db, database)
	})

	t.Run("004_complete_schema_refuses_data_side_effect_adoption", func(t *testing.T) {
		reset(t)
		runner := &MigrationRunner{DB: db, Migrations: DefaultMigrations()}
		if err := runner.Up(ctx, "004"); err != nil {
			t.Fatalf("prepare complete isolated 004 schema: %v", err)
		}
		if _, err := db.ExecContext(ctx, "DELETE FROM yk_schema_migrations WHERE version = '004'"); err != nil {
			t.Fatalf("remove only isolated 004 ledger row: %v", err)
		}
		err := runner.Up(ctx, "004")
		if !errors.Is(err, ErrMigrationSchemaMismatch) || !strings.Contains(err.Error(), "data side effects") {
			t.Fatalf("complete 004 schema adoption error=%v", err)
		}
		assertMigrationLedgerVersions(t, ctx, db, []string{"001", "002", "003"})
	})

	for _, malformed := range []struct {
		name, alter string
	}{
		{name: "missing_primary_key", alter: "ALTER TABLE yk_permissions DROP PRIMARY KEY"},
		{name: "missing_required_index", alter: "ALTER TABLE yk_permissions DROP INDEX idx_yk_permissions_code"},
	} {
		t.Run("malformed_001_"+malformed.name, func(t *testing.T) {
			reset(t)
			if _, err := db.ExecContext(ctx, generator.AssetSchema().SQL); err != nil {
				t.Fatalf("create malformed 001 fixture: %v", err)
			}
			if _, err := db.ExecContext(ctx, malformed.alter); err != nil {
				t.Fatalf("alter malformed 001 fixture: %v", err)
			}
			runner := &MigrationRunner{DB: db, Migrations: DefaultMigrations()}
			if err := runner.Up(ctx, "001"); !errors.Is(err, ErrBaselineSchemaIncomplete) {
				t.Fatalf("expected baseline_schema_incomplete, got %v", err)
			}
			assertMigrationLedgerVersions(t, ctx, db, nil)
		})
	}

	t.Run("malformed_002_id_only_is_not_recorded", func(t *testing.T) {
		reset(t)
		runner := &MigrationRunner{DB: db, Migrations: DefaultMigrations()}
		if err := runner.Up(ctx, "001"); err != nil {
			t.Fatalf("prepare 001: %v", err)
		}
		if _, err := db.ExecContext(ctx, "CREATE TABLE yk_builder_documents (id VARCHAR(64) NOT NULL, PRIMARY KEY (id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci"); err != nil {
			t.Fatalf("create malformed 002 fixture: %v", err)
		}
		if err := runner.Up(ctx, "002"); !errors.Is(err, ErrMigrationSchemaMismatch) {
			t.Fatalf("expected migration_schema_mismatch, got %v", err)
		}
		assertMigrationLedgerVersions(t, ctx, db, []string{"001"})
	})
}

func validateMigrationIntegrationDSN(dsn string) (string, error) {
	config, err := mysqldriver.ParseDSN(dsn)
	if err != nil {
		return "", fmt.Errorf("parse DSN: %w", err)
	}
	database := strings.ToLower(strings.TrimSpace(config.DBName))
	if !dedicatedMigrationIntegrationDatabase(database) {
		return "", fmt.Errorf("database must use dedicated %q or %q prefix", builderIntegrationDatabasePrefix, migrationIntegrationDatabasePrefix)
	}
	switch database {
	case "mysql", "information_schema", "performance_schema", "sys":
		return "", fmt.Errorf("system database is forbidden")
	}
	if !config.MultiStatements {
		return "", fmt.Errorf("multiStatements=true is required for migration SQL")
	}
	return config.DBName, nil
}

func dedicatedMigrationIntegrationDatabase(database string) bool {
	for _, prefix := range []string{builderIntegrationDatabasePrefix, migrationIntegrationDatabasePrefix} {
		if strings.HasPrefix(database, prefix) && len(database) > len(prefix) {
			return true
		}
	}
	return false
}

func validateMySQL84Version(version string) error {
	parts := strings.SplitN(strings.TrimSpace(version), ".", 3)
	if len(parts) < 3 {
		return fmt.Errorf("requires MySQL 8.4.x, server reported %q", version)
	}
	major, majorErr := strconv.Atoi(parts[0])
	minor, minorErr := strconv.Atoi(parts[1])
	if majorErr != nil || minorErr != nil || major != 8 || minor != 4 {
		return fmt.Errorf("requires MySQL 8.4.x, server reported %q", version)
	}
	return nil
}

func resetMigrationIntegrationDatabase(ctx context.Context, db *sql.DB, database string) (err error) {
	if !dedicatedMigrationIntegrationDatabase(strings.ToLower(strings.TrimSpace(database))) {
		return fmt.Errorf("refusing cleanup for non-test database %q", database)
	}

	// FOREIGN_KEY_CHECKS is scoped to a MySQL session. Reserve one connection for
	// discovery, disabling checks, ordered drops, and restoration so a disabled
	// session can never be returned to the pool or observed by unrelated tests.
	conn, err := db.Conn(ctx)
	if err != nil {
		return fmt.Errorf("acquire isolated cleanup connection: %w", err)
	}
	discarded := false
	defer func() {
		if closeErr := conn.Close(); closeErr != nil && !(discarded && errors.Is(closeErr, sql.ErrConnDone)) {
			err = errors.Join(err, fmt.Errorf("close isolated cleanup connection: %w", closeErr))
		}
	}()

	rows, err := conn.QueryContext(ctx, "SELECT table_name FROM information_schema.tables WHERE table_schema = ? ORDER BY table_name", database)
	if err != nil {
		return fmt.Errorf("list isolated test tables: %w", err)
	}
	var tables []string
	for rows.Next() {
		var table string
		if err := rows.Scan(&table); err != nil {
			return errors.Join(
				fmt.Errorf("scan isolated test table: %w", err),
				wrapMigrationCleanupRowsCloseError(rows.Close()),
			)
		}
		tables = append(tables, table)
	}
	if err := rows.Err(); err != nil {
		return errors.Join(
			fmt.Errorf("iterate isolated test tables: %w", err),
			wrapMigrationCleanupRowsCloseError(rows.Close()),
		)
	}
	if err := rows.Close(); err != nil {
		return fmt.Errorf("close isolated table rows: %w", err)
	}
	err = dropMigrationIntegrationTables(ctx, conn, tables)
	if !errors.Is(err, errMigrationCleanupRestoreFailed) {
		return err
	}

	// A failed restore leaves the session state unknown. Mark the physical
	// driver connection bad before Close so database/sql discards it instead of
	// returning a potentially FOREIGN_KEY_CHECKS=0 session to the shared pool.
	discardErr := conn.Raw(func(any) error { return driver.ErrBadConn })
	if errors.Is(discardErr, driver.ErrBadConn) {
		discarded = true
		return err
	}
	if discardErr == nil {
		return errors.Join(err, errors.New("discard isolated cleanup connection did not mark it bad"))
	}
	return errors.Join(err, fmt.Errorf("discard isolated cleanup connection: %w", discardErr))
}

func wrapMigrationCleanupRowsCloseError(err error) error {
	if err == nil {
		return nil
	}
	return fmt.Errorf("close isolated table rows: %w", err)
}

type migrationCleanupExecutor interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}

func dropMigrationIntegrationTables(ctx context.Context, conn migrationCleanupExecutor, tables []string) (err error) {
	// Register restoration before disabling checks. Even if MySQL reports an
	// ambiguous SET failure, restoration is attempted on this same connection.
	defer func() {
		restoreContext, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		if _, restoreErr := conn.ExecContext(restoreContext, "SET FOREIGN_KEY_CHECKS=1"); restoreErr != nil {
			err = errors.Join(
				err,
				errMigrationCleanupRestoreFailed,
				fmt.Errorf("restore isolated foreign key checks: %w", restoreErr),
			)
		}
	}()

	if _, err := conn.ExecContext(ctx, "SET FOREIGN_KEY_CHECKS=0"); err != nil {
		return fmt.Errorf("disable isolated foreign key checks: %w", err)
	}
	for _, table := range tables {
		quoted := "`" + strings.ReplaceAll(table, "`", "``") + "`"
		if _, err := conn.ExecContext(ctx, "DROP TABLE IF EXISTS "+quoted); err != nil {
			return fmt.Errorf("drop isolated test table %s: %w", table, err)
		}
	}
	return nil
}

func assertMigrationLedgerVersions(t *testing.T, ctx context.Context, db *sql.DB, want []string) {
	t.Helper()
	rows, err := db.QueryContext(ctx, "SELECT version FROM yk_schema_migrations ORDER BY version")
	if err != nil {
		t.Fatalf("query integration ledger: %v", err)
	}
	defer rows.Close()
	var got []string
	for rows.Next() {
		var version string
		if err := rows.Scan(&version); err != nil {
			t.Fatalf("scan integration ledger: %v", err)
		}
		got = append(got, version)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate integration ledger: %v", err)
	}
	sort.Strings(got)
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("ledger versions=%v want=%v", got, want)
	}
}

func assertBuilderMigrationTableCount(t *testing.T, ctx context.Context, db *sql.DB, database string, want int) {
	t.Helper()
	const tables = "'yk_builder_documents','yk_builder_pages','yk_builder_command_receipts','yk_builder_versions','yk_builder_templates','yk_builder_template_versions','yk_media_assets','yk_builder_asset_references','yk_builder_creation_receipts'"
	var got int
	query := "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=? AND table_name IN (" + tables + ")"
	if err := db.QueryRowContext(ctx, query, database).Scan(&got); err != nil {
		t.Fatalf("count Builder migration tables: %v", err)
	}
	if got != want {
		t.Fatalf("Builder migration table count=%d want=%d", got, want)
	}
}

func assertPackageVersionColumnCount(t *testing.T, ctx context.Context, db *sql.DB, database string, want int) {
	t.Helper()
	const tables = "'yk_builder_documents','yk_builder_templates','yk_builder_template_versions'"
	query := "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=? AND table_name IN (" + tables + ") AND column_name='template_package_version'"
	var got int
	if err := db.QueryRowContext(ctx, query, database).Scan(&got); err != nil {
		t.Fatalf("count package version columns: %v", err)
	}
	if got != want {
		t.Fatalf("package version column count=%d want=%d", got, want)
	}
}

func assertMigrationColumnOrdinals(t *testing.T, ctx context.Context, db *sql.DB, database string, migration Migration) {
	t.Helper()
	for _, table := range migration.schemaTables {
		for position, column := range table.Columns {
			var got int
			if err := db.QueryRowContext(ctx, `SELECT ordinal_position FROM information_schema.columns WHERE table_schema=? AND table_name=? AND column_name=?`, database, table.Name, column.Name).Scan(&got); err != nil {
				t.Fatalf("read %s.%s ordinal: %v", table.Name, column.Name, err)
			}
			if want := position + 1; got != want {
				t.Fatalf("%s.%s ordinal=%d want=%d", table.Name, column.Name, got, want)
			}
		}
	}
}

func assertAuthenticationImplicitForeignKeyIndex(t *testing.T, ctx context.Context, db *sql.DB, database string) {
	t.Helper()
	var column, collation, indexType, visible string
	var nonUnique, sequence int
	err := db.QueryRowContext(ctx, `SELECT non_unique,seq_in_index,column_name,collation,index_type,is_visible FROM information_schema.statistics WHERE table_schema=? AND table_name='yk_auth_brand_configs' AND index_name='fk_auth_brand_configs_creator'`, database).Scan(&nonUnique, &sequence, &column, &collation, &indexType, &visible)
	if err != nil {
		t.Fatalf("read MySQL implicit authentication FK index: %v", err)
	}
	if nonUnique != 1 || sequence != 1 || column != "created_by" || !strings.EqualFold(collation, "A") || !strings.EqualFold(indexType, "BTREE") || !strings.EqualFold(visible, "YES") {
		t.Fatalf("implicit authentication FK index metadata nonUnique=%d sequence=%d column=%q collation=%q type=%q visible=%q", nonUnique, sequence, column, collation, indexType, visible)
	}
}

func assertLegacyPackageVersions(t *testing.T, ctx context.Context, db *sql.DB) {
	t.Helper()
	for _, test := range []struct {
		name, query, id, want string
	}{
		{name: "personal document", query: "SELECT COALESCE(template_package_version,'<NULL>') FROM yk_builder_documents WHERE id=?", id: "doc_personal_legacy", want: "1.0.0"},
		{name: "unknown document", query: "SELECT COALESCE(template_package_version,'<NULL>') FROM yk_builder_documents WHERE id=?", id: "doc_unknown_legacy", want: "<NULL>"},
		{name: "personal template", query: "SELECT COALESCE(template_package_version,'<NULL>') FROM yk_builder_templates WHERE id=?", id: "tpl_personal_legacy", want: "1.0.0"},
		{name: "unknown template", query: "SELECT COALESCE(template_package_version,'<NULL>') FROM yk_builder_templates WHERE id=?", id: "tpl_unknown_legacy", want: "<NULL>"},
		{name: "personal template version", query: "SELECT COALESCE(template_package_version,'<NULL>') FROM yk_builder_template_versions WHERE id=?", id: "tplv_personal_legacy", want: "1.0.0"},
		{name: "unknown template version", query: "SELECT COALESCE(template_package_version,'<NULL>') FROM yk_builder_template_versions WHERE id=?", id: "tplv_unknown_legacy", want: "<NULL>"},
	} {
		t.Run(test.name, func(t *testing.T) {
			var got string
			if err := db.QueryRowContext(ctx, test.query, test.id).Scan(&got); err != nil {
				t.Fatalf("read legacy package version: %v", err)
			}
			if got != test.want {
				t.Fatalf("legacy package version=%q want=%q", got, test.want)
			}
		})
	}
}
