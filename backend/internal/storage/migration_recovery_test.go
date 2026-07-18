package storage

import (
	"context"
	"database/sql/driver"
	"errors"
	"strings"
	"testing"
	"time"

	"yk-web-generator/backend/internal/generator"
)

func TestMigrationRunnerRecoveryPlanIsReadOnly(t *testing.T) {
	steps := []dbStep{acquireStep(), ledgerStep(canonicalRecoveryLedgerRows())}
	steps = append(steps, schemaVerificationSteps(recoveryTestTables(t))...)
	steps = append(steps, releaseStep())
	runner, fake := newScriptedMigrationRunner(t, steps)
	states, err := runner.RecoveryPlan(context.Background())
	if err != nil || len(states) != 43 {
		t.Fatalf("states=%d err=%v", len(states), err)
	}
	fake.assertDone(t)
	for _, call := range fake.calls {
		if call.kind == "exec" {
			t.Fatalf("read-only recovery plan executed mutation: %s", call.query)
		}
		if !strings.Contains(call.query, "information_schema.") && !strings.Contains(call.query, "SELECT DATABASE()") && !strings.Contains(call.query, "SELECT version, name, checksum") && !strings.Contains(call.query, "GET_LOCK") && !strings.Contains(call.query, "RELEASE_LOCK") {
			t.Fatalf("recovery plan issued unexpected query: %s", call.query)
		}
	}
}

func TestMigrationRunnerRecoveryPlanRejectsLedgerIntegrityDriftBeforeSchemaInspection(t *testing.T) {
	for _, test := range []struct {
		name string
		edit func([][]driver.Value)
	}{
		{"004_name", func(rows [][]driver.Value) { rows[3][1] = "foreign_004" }},
		{"005_name", func(rows [][]driver.Value) { rows[4][1] = "foreign_005" }},
		{"004_up_checksum", func(rows [][]driver.Value) { rows[3][2] = strings.Repeat("a", 64) }},
		{"005_up_checksum", func(rows [][]driver.Value) { rows[4][2] = strings.Repeat("b", 64) }},
		{"004_down_checksum", func(rows [][]driver.Value) { rows[3][3] = strings.Repeat("c", 64) }},
		{"005_down_checksum", func(rows [][]driver.Value) { rows[4][3] = strings.Repeat("d", 64) }},
		{"unknown_applied_version", func(rows [][]driver.Value) {
			rows[4][0], rows[4][1] = "999", "foreign_migration"
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			ledger := cloneDriverRows(canonicalRecoveryLedgerRows())
			test.edit(ledger)
			steps := []dbStep{acquireStep(), ledgerStep(ledger), releaseStep()}
			runner, fake := newScriptedMigrationRunner(t, steps)
			states, err := runner.RecoveryPlan(t.Context())
			if states != nil || !errors.Is(err, ErrMigrationChecksumMismatch) {
				t.Fatalf("states=%+v err=%v, want fail-closed ledger mismatch", states, err)
			}
			fake.assertDone(t)
			for _, call := range fake.calls {
				if call.kind == "exec" || strings.Contains(call.query, "information_schema.") || strings.Contains(call.query, "SELECT DATABASE()") {
					t.Fatalf("ledger drift reached schema inspection or mutation: %s", call.query)
				}
			}
		})
	}
}

func canonicalRecoveryLedgerRows() [][]driver.Value {
	migrations := DefaultMigrations()
	rows := make([][]driver.Value, 0, len(migrations))
	for index, migration := range migrations {
		rows = append(rows, []driver.Value{migration.Version, migration.Name, migration.Checksum, checksum(migration.DownSQL), time.Unix(int64(index+1), 0), int64(index + 1)})
	}
	return rows
}

func TestRecoverySchemaPlanReturnsEveryCanonical005And004Object(t *testing.T) {
	tables := recoveryTestTables(t)
	steps := schemaVerificationSteps(tables)
	// MySQL 8.4 adds outer parentheses around the complete searched-CASE
	// expression and its WHEN condition in information_schema.columns.
	recoveryEditColumnRow(t, steps, "yk_auth_brand_configs", "published_slot")[6] = "((case when (`status` = _utf8mb4'published') then 1 else NULL end))"
	fake := &scriptedDB{steps: steps}
	states, err := recoverySchemaPlan(context.Background(), fake, DefaultMigrations())
	if err != nil {
		t.Fatalf("recovery schema plan: %v", err)
	}
	fake.assertDone(t)
	if len(states) != 43 {
		t.Fatalf("recovery states=%d want=43: %+v", len(states), states)
	}
	for _, state := range states {
		if state.State != MigrationRecoveryObjectOwned {
			t.Fatalf("canonical object not owned: %+v", state)
		}
	}
}

func TestRecoverySchemaPlanRejectsEveryCanonicalMetadataClass(t *testing.T) {
	tests := []struct {
		name string
		edit func([]dbStep)
	}{
		{"table_type", func(steps []dbStep) { recoveryEditTableRow(t, steps, "yk_auth_identities")[3] = "VIEW" }},
		{"table_engine", func(steps []dbStep) { recoveryEditTableRow(t, steps, "yk_auth_identities")[1] = "MyISAM" }},
		{"table_collation", func(steps []dbStep) { recoveryEditTableRow(t, steps, "yk_auth_identities")[2] = "utf8mb4_bin" }},
		{"table_comment", func(steps []dbStep) { recoveryEditTableRow(t, steps, "yk_auth_identities")[4] = "foreign table" }},
		{"column_order", func(steps []dbStep) { recoveryEditColumnRow(t, steps, "yk_auth_identities", "user_id")[9] = int64(99) }},
		{"column_type", func(steps []dbStep) {
			recoveryEditColumnRow(t, steps, "yk_users", "normalized_email")[2] = "varchar(255)"
		}},
		{"column_nullability", func(steps []dbStep) { recoveryEditColumnRow(t, steps, "yk_users", "normalized_email")[3] = "NO" }},
		{"column_default", func(steps []dbStep) { recoveryEditColumnRow(t, steps, "yk_users", "normalized_email")[4] = "foreign" }},
		{"column_extra", func(steps []dbStep) { recoveryEditColumnRow(t, steps, "yk_users", "normalized_email")[5] = "INVISIBLE" }},
		{"column_generation", func(steps []dbStep) {
			recoveryEditColumnRow(t, steps, "yk_users", "normalized_email")[6] = "LOWER(email)"
		}},
		{"column_charset", func(steps []dbStep) { recoveryEditColumnRow(t, steps, "yk_users", "normalized_email")[7] = "latin1" }},
		{"column_collation", func(steps []dbStep) {
			recoveryEditColumnRow(t, steps, "yk_users", "normalized_email")[8] = "latin1_swedish_ci"
		}},
		{"column_comment", func(steps []dbStep) {
			recoveryEditColumnRow(t, steps, "yk_users", "normalized_email")[10] = "foreign column"
		}},
		{"index_order", func(steps []dbStep) {
			recoveryEditIndexRow(t, steps, "yk_sessions", "idx_auth_sessions_user_revoked", 1)[3] = int64(9)
		}},
		{"index_visibility", func(steps []dbStep) {
			recoveryEditIndexRow(t, steps, "yk_sessions", "idx_auth_sessions_user_revoked", 1)[9] = "NO"
		}},
		{"index_type", func(steps []dbStep) {
			recoveryEditIndexRow(t, steps, "yk_sessions", "idx_auth_sessions_user_revoked", 1)[8] = "HASH"
		}},
		{"index_subpart", func(steps []dbStep) {
			recoveryEditIndexRow(t, steps, "yk_sessions", "idx_auth_sessions_user_revoked", 1)[6] = int64(8)
		}},
		{"index_expression", func(steps []dbStep) {
			row := recoveryEditIndexRow(t, steps, "yk_sessions", "idx_auth_sessions_user_revoked", 1)
			row[4], row[5] = nil, "LOWER(user_id)"
		}},
		{"implicit_fk_index_missing", func(steps []dbStep) {
			steps[3].rows = removeRows(steps[3].rows, func(row []driver.Value) bool {
				return row[0] == "yk_auth_brand_configs" && row[1] == "fk_auth_brand_configs_creator"
			})
		}},
		{"implicit_fk_index_visibility", func(steps []dbStep) {
			recoveryEditIndexRow(t, steps, "yk_auth_brand_configs", "fk_auth_brand_configs_creator", 1)[9] = "NO"
		}},
		{"foreign_key_action", func(steps []dbStep) {
			recoveryEditForeignKeyRow(t, steps, "yk_auth_identities", "fk_auth_identities_user")[7] = "SET NULL"
		}},
		{"check_expression", func(steps []dbStep) {
			recoveryEditCheckRow(t, steps, "yk_sessions", "chk_auth_sessions_absolute_expiry")[2] = "absolute_expires_at IS NULL"
		}},
		{"check_enforced", func(steps []dbStep) {
			recoveryEditCheckRow(t, steps, "yk_sessions", "chk_auth_sessions_absolute_expiry")[3] = "NO"
		}},
		{"004_column_comment", func(steps []dbStep) {
			recoveryEditColumnRow(t, steps, "yk_builder_documents", "template_package_version")[10] = "foreign 004 column"
		}},
		{"extra_auth_column", func(steps []dbStep) {
			steps[2].rows = append(steps[2].rows, []driver.Value{"yk_auth_identities", "foreign_column", "varchar(32)", "YES", nil, "", "", "utf8mb4", "utf8mb4_0900_ai_ci", int64(99), "Foreign."})
		}},
		{"extra_auth_index", func(steps []dbStep) {
			steps[3].rows = append(steps[3].rows, []driver.Value{"yk_auth_identities", "idx_foreign", int64(1), int64(1), "provider", nil, nil, "A", "BTREE", "YES"})
		}},
		{"extra_auth_foreign_key", func(steps []dbStep) {
			steps[4].rows = append(steps[4].rows, []driver.Value{"fk_foreign", "yk_auth_identities", "user_id", int64(1), "yk_test", "yk_users", "id", "CASCADE", "NO ACTION"})
		}},
		{"extra_auth_check", func(steps []dbStep) {
			steps[5].rows = append(steps[5].rows, []driver.Value{"chk_foreign", "yk_auth_identities", "verified IN (0, 1)", "YES"})
		}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			steps := schemaVerificationSteps(recoveryTestTables(t))
			test.edit(steps)
			fake := &scriptedDB{steps: steps}
			states, err := recoverySchemaPlan(context.Background(), fake, DefaultMigrations())
			if !errors.Is(err, ErrMigrationSchemaMismatch) || states != nil {
				t.Fatalf("states=%+v err=%v, want fail-closed schema mismatch", states, err)
			}
			fake.assertDone(t)
		})
	}
}

func recoveryTestTables(t *testing.T) []generator.SchemaTable {
	t.Helper()
	tables, err := recoveryInspectionTables(DefaultMigrations())
	if err != nil {
		t.Fatalf("recovery inspection tables: %v", err)
	}
	return tables
}

func recoveryEditTableRow(t *testing.T, steps []dbStep, table string) []driver.Value {
	t.Helper()
	for _, row := range steps[1].rows {
		if row[0] == table {
			return row
		}
	}
	t.Fatalf("table row %s not found", table)
	return nil
}

func recoveryEditColumnRow(t *testing.T, steps []dbStep, table, column string) []driver.Value {
	t.Helper()
	for _, row := range steps[2].rows {
		if row[0] == table && row[1] == column {
			return row
		}
	}
	t.Fatalf("column row %s.%s not found", table, column)
	return nil
}

func recoveryEditIndexRow(t *testing.T, steps []dbStep, table, index string, sequence int64) []driver.Value {
	t.Helper()
	for _, row := range steps[3].rows {
		if row[0] == table && row[1] == index && row[3] == sequence {
			return row
		}
	}
	t.Fatalf("index row %s.%s[%d] not found", table, index, sequence)
	return nil
}

func recoveryEditForeignKeyRow(t *testing.T, steps []dbStep, table, name string) []driver.Value {
	t.Helper()
	for _, row := range steps[4].rows {
		if row[0] == name && row[1] == table {
			return row
		}
	}
	t.Fatalf("foreign key row %s.%s not found", table, name)
	return nil
}

func recoveryEditCheckRow(t *testing.T, steps []dbStep, table, name string) []driver.Value {
	t.Helper()
	for _, row := range steps[5].rows {
		if row[0] == name && row[1] == table {
			return row
		}
	}
	t.Fatalf("check row %s.%s not found", table, name)
	return nil
}
