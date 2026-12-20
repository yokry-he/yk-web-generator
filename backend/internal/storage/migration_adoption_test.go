package storage

import (
	"database/sql"
	"database/sql/driver"
	"errors"
	"strings"
	"testing"

	"yk-web-generator/backend/internal/generator"
)

func TestDefaultMigrationSchemaAdoptionSafetyMatchesDataSideEffects(t *testing.T) {
	for _, migration := range DefaultMigrations() {
		wantSafe := migration.Version == "002" || migration.Version == "003" || migration.Version == "005" || migration.Version == "006" || migration.Version == "007" || migration.Version == "008" || migration.Version == "009" || migration.Version == "010" || migration.Version == "011" || migration.Version == "012"
		if migration.schemaAdoptionSafe != wantSafe {
			t.Errorf("migration %s schemaAdoptionSafe=%v want=%v", migration.Version, migration.schemaAdoptionSafe, wantSafe)
		}
		if migration.schemaAdoptionSafe && !schemaAdoptionSQLIsDDLOnly(migration.UpSQL) {
			t.Errorf("migration %s is marked adoption-safe but includes non-DDL SQL", migration.Version)
		}
	}
}

func TestSchemaAdoptionSQLClassifierFailsClosed(t *testing.T) {
	for _, test := range []struct {
		name string
		sql  string
		safe bool
	}{
		{name: "alter_nullable_column", sql: "ALTER TABLE yk_users ADD COLUMN safe_value INT NULL COMMENT 'Schema-only nullable value.' AFTER id;", safe: true},
		{name: "alter_add_index", sql: "ALTER TABLE yk_users ADD KEY idx_safe_value (safe_value);", safe: true},
		{name: "alter_add_unique_index", sql: "ALTER TABLE yk_users ADD UNIQUE KEY uq_safe_value (safe_value);", safe: true},
		{name: "alter_add_check", sql: "ALTER TABLE yk_users ADD CONSTRAINT chk_safe_value CHECK (safe_value IS NULL OR safe_value > 0);", safe: true},
		{name: "create_table", sql: "CREATE TABLE IF NOT EXISTS safe_table (id VARCHAR(64), label VARCHAR(64) COMMENT 'SELECT is text');", safe: true},
		{name: "create_table_as_select", sql: "CREATE TABLE copied AS SELECT * FROM yk_users;"},
		{name: "create_table_select", sql: "CREATE TABLE copied SELECT * FROM yk_users;"},
		{name: "create_definition_as_values", sql: "CREATE TABLE IF NOT EXISTS copied (id INT) AS VALUES ROW(1);"},
		{name: "create_as_values", sql: "CREATE TABLE IF NOT EXISTS copied AS VALUES ROW(1);"},
		{name: "create_like", sql: "CREATE TABLE IF NOT EXISTS copied LIKE yk_users;"},
		{name: "procedure", sql: "CREATE PROCEDURE populate_rows() INSERT INTO yk_roles VALUES ('basic-creator');"},
		{name: "trigger", sql: "CREATE TRIGGER seed_after_insert AFTER INSERT ON yk_users FOR EACH ROW SET @seen = 1;"},
		{name: "leading_comment", sql: "/* schema only */ CREATE TABLE safe_table (id INT);"},
		{name: "line_comment", sql: "CREATE TABLE safe_table (id INT); -- hidden\nINSERT INTO yk_roles VALUES ('basic-creator');"},
		{name: "string_semicolon", sql: "CREATE TABLE safe_table (label VARCHAR(64) COMMENT 'first; second');"},
		{name: "quoted_identifier_semicolon", sql: "CREATE TABLE `unsafe;name` (id INT);"},
		{name: "mixed_ddl_dml", sql: "CREATE TABLE safe_table (id INT); INSERT INTO yk_roles VALUES ('basic-creator');"},
		{name: "update_backfill", sql: "ALTER TABLE safe_table ADD COLUMN value INT NULL; UPDATE safe_table SET value = 1;"},
		{name: "add_not_null_default_column", sql: "ALTER TABLE safe_table ADD COLUMN value INT NOT NULL DEFAULT 1;"},
		{name: "add_foreign_key", sql: "ALTER TABLE safe_table ADD CONSTRAINT fk_safe_parent FOREIGN KEY (parent_id) REFERENCES parent (id);"},
		{name: "add_partition", sql: "ALTER TABLE safe_table ADD PARTITION (PARTITION p1 VALUES LESS THAN (100));"},
		{name: "truncate_partition", sql: "ALTER TABLE safe_table TRUNCATE PARTITION p0;"},
		{name: "drop_partition", sql: "ALTER TABLE safe_table DROP PARTITION p0;"},
		{name: "reorganize_partition", sql: "ALTER TABLE safe_table REORGANIZE PARTITION p0 INTO (PARTITION p1 VALUES LESS THAN (100));"},
		{name: "drop_column", sql: "ALTER TABLE safe_table DROP COLUMN value;"},
		{name: "change_column", sql: "ALTER TABLE safe_table CHANGE COLUMN value renamed INT NULL;"},
		{name: "modify_column", sql: "ALTER TABLE safe_table MODIFY COLUMN value BIGINT NULL;"},
		{name: "rename_column", sql: "ALTER TABLE safe_table RENAME COLUMN value TO renamed;"},
		{name: "import_tablespace", sql: "ALTER TABLE safe_table IMPORT TABLESPACE;"},
		{name: "discard_tablespace", sql: "ALTER TABLE safe_table DISCARD TABLESPACE;"},
		{name: "exchange_partition", sql: "ALTER TABLE safe_table EXCHANGE PARTITION p0 WITH TABLE staged_rows;"},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := schemaAdoptionSQLIsDDLOnly(test.sql); got != test.safe {
				t.Fatalf("schemaAdoptionSQLIsDDLOnly()=%v want=%v for %q", got, test.safe, test.sql)
			}
		})
	}
}

func TestMigrationRunnerRejectsSchemaAdoptionWhenUpSQLContainsSeedDML(t *testing.T) {
	migrations := DefaultMigrations()
	migrations[4].UpSQL += "\nINSERT INTO yk_roles (id) VALUES ('basic-creator');\n"
	migrations[4].Checksum = checksum(migrations[4].UpSQL)
	runner := &MigrationRunner{DB: &sql.DB{}, Migrations: migrations}

	err := runner.Up(t.Context(), "005")
	if !errors.Is(err, ErrInvalidMigrationCatalog) || !strings.Contains(err.Error(), "data side effects") {
		t.Fatalf("seed-bearing adoption-safe migration error=%v", err)
	}
}

func TestMigrationRunnerAdoptsComplete005SchemaWithoutReplayingDDL(t *testing.T) {
	migrations := DefaultMigrations()
	steps := []dbStep{acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep(cloneDriverRows(canonicalRecoveryLedgerRows()[:4]))}
	steps = append(steps, schemaVerificationSteps(migrations[4].schemaTables)...)
	steps = append(steps, insertStep("005"), releaseStep())
	runner, fake := newScriptedMigrationRunner(t, steps)

	if err := runner.Up(t.Context(), "005"); err != nil {
		t.Fatalf("adopt complete 005 schema: %v", err)
	}
	fake.assertDone(t)
	for _, call := range fake.calls {
		if call.kind == "exec" && call.query == migrations[4].UpSQL {
			t.Fatal("complete 005 schema replayed migration DDL")
		}
	}
	if got := ledgerExecutionMS(fake.calls); got != 0 {
		t.Fatalf("adopted 005 execution_ms=%d want=0", got)
	}
}

func TestMigrationRunnerRejects005AdoptionWithoutMySQLImplicitForeignKeyIndex(t *testing.T) {
	migrations := DefaultMigrations()
	inspection := schemaVerificationSteps(migrations[4].schemaTables)
	inspection[3].rows = removeRows(inspection[3].rows, func(row []driver.Value) bool {
		return row[0] == "yk_auth_brand_configs" && row[1] == "fk_auth_brand_configs_creator"
	})
	steps := []dbStep{acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep(cloneDriverRows(canonicalRecoveryLedgerRows()[:4]))}
	steps = append(steps, inspection...)
	steps = append(steps, releaseStep())
	runner, fake := newScriptedMigrationRunner(t, steps)

	err := runner.Up(t.Context(), "005")
	if !errors.Is(err, ErrMigrationSchemaMismatch) || !strings.Contains(err.Error(), "exact index") {
		t.Fatalf("missing implicit FK index adoption error=%v", err)
	}
	assertNoMigrationApplicationWrites(t, fake, migrations[4])
	fake.assertDone(t)
}

func TestMigrationRunnerRejectsMixed005SchemaBeforeMutation(t *testing.T) {
	migrations := DefaultMigrations()
	inspection := schemaVerificationSteps(migrations[4].schemaTables)
	inspection[3].rows = removeRows(inspection[3].rows, func(row []driver.Value) bool {
		return row[0] == "yk_users" && row[1] == "uq_users_normalized_phone"
	})
	steps := []dbStep{acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep(cloneDriverRows(canonicalRecoveryLedgerRows()[:4]))}
	steps = append(steps, inspection...)
	steps = append(steps, releaseStep())
	runner, fake := newScriptedMigrationRunner(t, steps)

	err := runner.Up(t.Context(), "005")
	if !errors.Is(err, ErrMigrationSchemaMismatch) || !strings.Contains(err.Error(), "mixed owned and missing") {
		t.Fatalf("mixed 005 schema error=%v", err)
	}
	assertNoMigrationApplicationWrites(t, fake, migrations[4])
	fake.assertDone(t)
}

func TestMigrationRunnerRejectsDrifted005SchemaBeforeMutation(t *testing.T) {
	migrations := DefaultMigrations()
	inspection := schemaVerificationSteps(migrations[4].schemaTables)
	recoveryEditColumnRow(t, inspection, "yk_auth_brand_configs", "published_slot")[6] = "CASE WHEN status = 'draft' THEN 1 ELSE NULL END"
	steps := []dbStep{acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep(cloneDriverRows(canonicalRecoveryLedgerRows()[:4]))}
	steps = append(steps, inspection...)
	steps = append(steps, releaseStep())
	runner, fake := newScriptedMigrationRunner(t, steps)

	err := runner.Up(t.Context(), "005")
	if !errors.Is(err, ErrMigrationSchemaMismatch) {
		t.Fatalf("drifted 005 schema error=%v", err)
	}
	assertNoMigrationApplicationWrites(t, fake, migrations[4])
	fake.assertDone(t)
}

func TestMigrationRunnerAdoptsMultipleCompleteSchemaOnlyVersionsInOrder(t *testing.T) {
	migrations := DefaultMigrations()
	steps := []dbStep{acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep(cloneDriverRows(canonicalRecoveryLedgerRows()[:1]))}
	steps = append(steps, schemaVerificationSteps(migrations[1].schemaTables)...)
	steps = append(steps, insertStep("002"))
	steps = append(steps, schemaVerificationSteps(migrations[2].schemaTables)...)
	steps = append(steps, insertStep("003"), releaseStep())
	runner, fake := newScriptedMigrationRunner(t, steps)

	if err := runner.Up(t.Context(), "003"); err != nil {
		t.Fatalf("adopt complete 002/003 schemas: %v", err)
	}
	fake.assertDone(t)
	for _, migration := range migrations[1:3] {
		for _, call := range fake.calls {
			if call.kind == "exec" && call.query == migration.UpSQL {
				t.Fatalf("complete schema replayed migration %s DDL", migration.Version)
			}
		}
	}
}

func TestMigrationRunnerRefusesToAdopt004BecauseBackfillDMLCannotBeProvenFromSchema(t *testing.T) {
	migrations := DefaultMigrations()
	steps := []dbStep{acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep(cloneDriverRows(canonicalRecoveryLedgerRows()[:3]))}
	steps = append(steps, schemaVerificationSteps(migrations[3].schemaTables)...)
	steps = append(steps, releaseStep())
	runner, fake := newScriptedMigrationRunner(t, steps)

	err := runner.Up(t.Context(), "004")
	if !errors.Is(err, ErrMigrationSchemaMismatch) || !strings.Contains(err.Error(), "data side effects") {
		t.Fatalf("unsafe 004 adoption error=%v", err)
	}
	assertNoMigrationApplicationWrites(t, fake, migrations[3])
	fake.assertDone(t)
}

func assertNoMigrationApplicationWrites(t *testing.T, fake *scriptedDB, migration Migration) {
	t.Helper()
	for _, call := range fake.calls {
		if call.kind != "exec" {
			continue
		}
		if call.query == migration.UpSQL || strings.Contains(call.query, "INSERT INTO yk_schema_migrations") {
			t.Fatalf("failed adoption mutated migration state: %s", call.query)
		}
	}
}
