package storage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"sort"
	"strings"
	"testing"
	"time"

	mysqldriver "github.com/go-sql-driver/mysql"

	"yk-web-generator/backend/internal/generator"
)

const migrationIntegrationDatabasePrefix = "yk_test_migration_"

func TestValidateMigrationIntegrationDSN(t *testing.T) {
	for _, test := range []struct {
		name, dsn, database string
		wantErr             bool
	}{
		{name: "dedicated", dsn: "tester:secret@tcp(127.0.0.1:3306)/yk_test_migration_case?multiStatements=true&parseTime=true", database: "yk_test_migration_case"},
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

// TestMigrationRunnerMySQL84Integration 默认跳过。只有同时提供专用 DSN 和显式破坏性
// gate 才运行，并且 DSN database 必须使用 yk_test_migration_ 前缀。测试只清理该专用库，
// 永不枚举、连接或修改用户的普通 MySQL schema。
func TestMigrationRunnerMySQL84Integration(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("YK_TEST_MYSQL_DSN"))
	if dsn == "" || os.Getenv("YK_TEST_MYSQL_DESTRUCTIVE") != "1" {
		t.Skip("set YK_TEST_MYSQL_DSN and YK_TEST_MYSQL_DESTRUCTIVE=1 for isolated destructive MySQL verification")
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
	reset := func(t *testing.T) {
		t.Helper()
		resetMigrationIntegrationDatabase(t, ctx, db, database)
	}
	t.Cleanup(func() {
		cleanupContext, cleanupCancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cleanupCancel()
		resetMigrationIntegrationDatabase(t, cleanupContext, db, database)
	})

	t.Run("clean_up_002_and_status", func(t *testing.T) {
		reset(t)
		runner := &MigrationRunner{DB: db, Migrations: DefaultMigrations()}
		if err := runner.Up(ctx, "002"); err != nil {
			t.Fatalf("clean MySQL 8.4 up 002 failed: %v", err)
		}
		statuses, err := runner.Status(ctx)
		if err != nil {
			t.Fatalf("status after clean up: %v", err)
		}
		if len(statuses) != 2 || !statuses[0].Applied || !statuses[1].Applied || statuses[0].Version != "001" || statuses[1].Version != "002" {
			t.Fatalf("unexpected clean ledger status: %+v", statuses)
		}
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
	if !strings.HasPrefix(database, migrationIntegrationDatabasePrefix) || len(database) == len(migrationIntegrationDatabasePrefix) {
		return "", fmt.Errorf("database must use dedicated %q prefix", migrationIntegrationDatabasePrefix)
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

func resetMigrationIntegrationDatabase(t *testing.T, ctx context.Context, db *sql.DB, database string) {
	t.Helper()
	if !strings.HasPrefix(strings.ToLower(database), migrationIntegrationDatabasePrefix) {
		t.Fatalf("refusing cleanup for non-test database %q", database)
	}
	rows, err := db.QueryContext(ctx, "SELECT table_name FROM information_schema.tables WHERE table_schema = ?", database)
	if err != nil {
		t.Fatalf("list isolated test tables: %v", err)
	}
	var tables []string
	for rows.Next() {
		var table string
		if err := rows.Scan(&table); err != nil {
			rows.Close()
			t.Fatalf("scan isolated test table: %v", err)
		}
		tables = append(tables, table)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		t.Fatalf("iterate isolated test tables: %v", err)
	}
	if err := rows.Close(); err != nil {
		t.Fatalf("close isolated table rows: %v", err)
	}
	if _, err := db.ExecContext(ctx, "SET FOREIGN_KEY_CHECKS=0"); err != nil {
		t.Fatalf("disable isolated foreign key checks: %v", err)
	}
	defer func() {
		if _, err := db.ExecContext(context.WithoutCancel(ctx), "SET FOREIGN_KEY_CHECKS=1"); err != nil {
			t.Errorf("restore isolated foreign key checks: %v", err)
		}
	}()
	for _, table := range tables {
		quoted := "`" + strings.ReplaceAll(table, "`", "``") + "`"
		if _, err := db.ExecContext(ctx, "DROP TABLE IF EXISTS "+quoted); err != nil {
			t.Fatalf("drop isolated test table %s: %v", table, err)
		}
	}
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
