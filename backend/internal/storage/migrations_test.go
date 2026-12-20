package storage

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"yk-web-generator/backend/internal/generator"
)

func TestMigrationRunnerBootstrapsCleanDatabaseInOrder(t *testing.T) {
	steps := commonUpSteps(nil, nil)
	steps = append(steps, successfulMigrationSteps(DefaultMigrations()[0])...)
	steps = append(steps, successfulMigrationSteps(DefaultMigrations()[1])...)
	steps = append(steps, releaseStep())
	runner, fake := newScriptedMigrationRunner(t, steps)
	if err := runner.Up(context.Background(), "002"); err != nil {
		t.Fatalf("Up returned error: %v", err)
	}
	fake.assertDone(t)
}

func TestMigrationRunnerAdoptsComplete001AndApplies002(t *testing.T) {
	steps := commonUpSteps(nil, baselineColumnRows())
	steps = append(steps,
		insertStep("001"),
	)
	steps = append(steps, successfulMigrationSteps(DefaultMigrations()[1])...)
	steps = append(steps, releaseStep())
	runner, fake := newScriptedMigrationRunner(t, steps)
	if err := runner.Up(context.Background(), "002"); err != nil {
		t.Fatalf("Up returned error: %v", err)
	}
	fake.assertDone(t)
}

func TestMigrationRunnerRejectsPartial001(t *testing.T) {
	partial := [][]driver.Value{{"yk_users", "id", "varchar(64)", "NO"}}
	steps := append(commonUpSteps(nil, partial), releaseStep())
	runner, fake := newScriptedMigrationRunner(t, steps)
	err := runner.Up(context.Background(), "002")
	if !errors.Is(err, ErrBaselineSchemaIncomplete) {
		t.Fatalf("expected baseline_schema_incomplete, got %v", err)
	}
	fake.assertDone(t)
}

func TestMigrationRunnerRejectsAppliedChecksumDrift(t *testing.T) {
	for _, operation := range []struct {
		name string
		run  func(*MigrationRunner) error
	}{
		{name: "status", run: func(r *MigrationRunner) error { _, err := r.Status(context.Background()); return err }},
		{name: "up", run: func(r *MigrationRunner) error { return r.Up(context.Background(), "002") }},
	} {
		t.Run(operation.name, func(t *testing.T) {
			steps := []dbStep{acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep([][]driver.Value{{"001", "private_asset_model", strings.Repeat("0", 64), emptyChecksum(), time.Unix(1, 0), int64(1)}}), releaseStep()}
			runner, fake := newScriptedMigrationRunner(t, steps)
			err := operation.run(runner)
			if !errors.Is(err, ErrMigrationChecksumMismatch) {
				t.Fatalf("expected migration_checksum_mismatch, got %v", err)
			}
			fake.assertDone(t)
		})
	}
}

func TestMigrationRunnerUpRejectsApplied002UpOrDownChecksumDrift(t *testing.T) {
	m1, m2 := DefaultMigrations()[0], DefaultMigrations()[1]
	for _, test := range []struct{ name, up, down string }{
		{"up_checksum", strings.Repeat("e", 64), checksum(m2.DownSQL)},
		{"down_checksum", m2.Checksum, strings.Repeat("d", 64)},
	} {
		t.Run(test.name, func(t *testing.T) {
			rows := [][]driver.Value{{m1.Version, m1.Name, m1.Checksum, checksum(m1.DownSQL), time.Unix(1, 0), int64(1)}, {m2.Version, m2.Name, test.up, test.down, time.Unix(2, 0), int64(2)}}
			steps := []dbStep{acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep(rows), releaseStep()}
			runner, fake := newScriptedMigrationRunner(t, steps)
			if err := runner.Up(context.Background(), "002"); !errors.Is(err, ErrMigrationChecksumMismatch) {
				t.Fatalf("expected checksum mismatch, got %v", err)
			}
			fake.assertDone(t)
		})
	}
}

func TestMigrationRunnerDown002DoesNotDrop001OrLedger(t *testing.T) {
	m1, m2 := DefaultMigrations()[0], DefaultMigrations()[1]
	rows := [][]driver.Value{
		{m1.Version, m1.Name, m1.Checksum, checksum(m1.DownSQL), time.Unix(1, 0), int64(1)},
		{m2.Version, m2.Name, m2.Checksum, checksum(m2.DownSQL), time.Unix(2, 0), int64(2)},
	}
	steps := []dbStep{acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep(rows), execStep(m2.DownSQL), queryRowStep("SELECT COUNT(*) FROM yk_schema_migrations WHERE version = ?", []driver.Value{"002"}, []string{"count"}, [][]driver.Value{{int64(0)}}), releaseStep()}
	runner, fake := newScriptedMigrationRunner(t, steps)
	if err := runner.Down(context.Background(), "001"); err != nil {
		t.Fatalf("Down returned error: %v", err)
	}
	for _, call := range fake.calls {
		if strings.Contains(call.query, "DROP TABLE IF EXISTS yk_projects") || strings.Contains(call.query, "DROP TABLE IF EXISTS yk_schema_migrations") {
			t.Fatalf("down touched 001 or ledger: %s", call.query)
		}
	}
	fake.assertDone(t)
}

func TestMigrationRunnerLockAndFailurePaths(t *testing.T) {
	ddlFailure := errors.New("ddl exploded")
	insertFailure := errors.New("ledger unavailable")
	for _, test := range []struct {
		name  string
		steps []dbStep
		run   func(*MigrationRunner) error
		is    error
	}{
		{"lock_false", []dbStep{queryRowStep("SELECT GET_LOCK(?, ?)", []driver.Value{migrationLockName, 10}, []string{"locked"}, [][]driver.Value{{int64(0)}})}, func(r *MigrationRunner) error { _, err := r.Status(context.Background()); return err }, ErrMigrationLockUnavailable},
		{"unknown_target_releases", []dbStep{acquireStep(), releaseStep()}, func(r *MigrationRunner) error { return r.Up(context.Background(), "999") }, ErrUnknownMigrationTarget},
		{"ddl_failure_releases_without_ledger", append(commonUpSteps(nil, nil), dbStep{kind: "exec", contains: generator.AssetSchema().SQL, err: ddlFailure}, releaseStep()), func(r *MigrationRunner) error { return r.Up(context.Background(), "002") }, ddlFailure},
		{"ledger_insert_failure_releases", append(append(append(commonUpSteps(nil, nil), execStep(generator.AssetSchema().SQL)), schemaVerificationSteps(DefaultMigrations()[0].schemaTables)...), dbStep{kind: "exec", contains: "INSERT INTO yk_schema_migrations", args: []driver.Value{"001"}, err: insertFailure}, releaseStep()), func(r *MigrationRunner) error { return r.Up(context.Background(), "002") }, insertFailure},
	} {
		t.Run(test.name, func(t *testing.T) {
			runner, fake := newScriptedMigrationRunner(t, test.steps)
			err := test.run(runner)
			if !errors.Is(err, test.is) {
				t.Fatalf("expected errors.Is(%v), got %v", test.is, err)
			}
			fake.assertDone(t)
		})
	}
}

func TestMigrationRunnerAdvisoryLockNullableResults(t *testing.T) {
	for _, test := range []struct {
		name     string
		value    driver.Value
		acquired bool
	}{
		{"get_null", nil, false},
		{"release_zero", int64(0), true},
		{"release_null", nil, true},
	} {
		t.Run(test.name, func(t *testing.T) {
			var steps []dbStep
			if !test.acquired {
				steps = []dbStep{queryRowStep("SELECT GET_LOCK(?, ?)", []driver.Value{migrationLockName, 10}, []string{"locked"}, [][]driver.Value{{test.value}})}
			} else {
				steps = []dbStep{acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep(nil), queryRowStep("SELECT RELEASE_LOCK(?)", []driver.Value{migrationLockName}, []string{"released"}, [][]driver.Value{{test.value}})}
			}
			runner, fake := newScriptedMigrationRunner(t, steps)
			_, err := runner.Status(context.Background())
			if !test.acquired && !errors.Is(err, ErrMigrationLockUnavailable) {
				t.Fatalf("expected lock unavailable, got %v", err)
			}
			if test.acquired && (err == nil || !strings.Contains(err.Error(), "RELEASE_LOCK")) {
				t.Fatalf("expected visible release failure, got %v", err)
			}
			fake.assertDone(t)
		})
	}
}

func TestMigrationRunnerGetLockQueryErrorIsStableAndDoesNotRelease(t *testing.T) {
	queryErr := errors.New("lock query failed")
	steps := []dbStep{{kind: "query_row", contains: "SELECT GET_LOCK(?, ?)", args: []driver.Value{migrationLockName, 10}, err: queryErr}}
	runner, fake := newScriptedMigrationRunner(t, steps)
	_, err := runner.Status(context.Background())
	if !errors.Is(err, ErrMigrationLockUnavailable) || !errors.Is(err, queryErr) || !strings.Contains(err.Error(), queryErr.Error()) {
		t.Fatalf("expected stable lock error with cause, got %v", err)
	}
	fake.assertDone(t)
}

func TestMigrationRunnerValidates001DownChecksumStrategy(t *testing.T) {
	m1 := DefaultMigrations()[0]
	rows := [][]driver.Value{{m1.Version, m1.Name, m1.Checksum, strings.Repeat("b", 64), time.Unix(1, 0), int64(1)}}
	steps := []dbStep{acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep(rows), releaseStep()}
	runner, fake := newScriptedMigrationRunner(t, steps)
	if err := runner.Up(context.Background(), "001"); !errors.Is(err, ErrMigrationChecksumMismatch) {
		t.Fatalf("expected 001 empty-down checksum mismatch, got %v", err)
	}
	fake.assertDone(t)
}

func TestMigrationRunnerReleasesLockAfterContextFailure(t *testing.T) {
	for _, cause := range []error{context.Canceled, context.DeadlineExceeded} {
		t.Run(cause.Error(), func(t *testing.T) {
			steps := []dbStep{acquireStep(), dbStep{kind: "exec", contains: generator.MigrationInfrastructureSQL(), err: cause}, releaseStep()}
			runner, fake := newScriptedMigrationRunner(t, steps)
			ctx := context.Background()
			if errors.Is(cause, context.Canceled) {
				cancelCtx, cancel := context.WithCancel(ctx)
				ctx = cancelCtx
				fake.cancelAfterAcquire = cancel
			}
			_, err := runner.Status(ctx)
			if !errors.Is(err, cause) {
				t.Fatalf("expected context cause retained, got %v", err)
			}
			fake.assertDone(t)
			if !fake.closed {
				t.Fatal("expected migration connection to close after release")
			}
			for _, call := range fake.calls {
				if strings.Contains(call.query, "RELEASE_LOCK") && call.contextErr != nil {
					t.Fatalf("release reused canceled context: %v", call.contextErr)
				}
			}
		})
	}
}

func TestMigrationRunnerBaselineAdoptionBoundaries(t *testing.T) {
	complete := baselineColumnRows()
	clone := func() [][]driver.Value {
		out := make([][]driver.Value, len(complete))
		for i := range complete {
			out[i] = append([]driver.Value(nil), complete[i]...)
		}
		return out
	}
	for _, test := range []struct {
		name    string
		columns [][]driver.Value
		adopt   bool
	}{
		{"missing_required_column", clone()[1:], false},
		{"wrong_column_type", func() [][]driver.Value { rows := clone(); rows[0][2] = "varchar(63)"; return rows }(), false},
		{"wrong_unsigned_type", func() [][]driver.Value {
			rows := clone()
			for i := range rows {
				if rows[i][2] == "int" {
					rows[i][2] = "int unsigned"
					break
				}
			}
			return rows
		}(), false},
		{"wrong_nullable", func() [][]driver.Value {
			rows := clone()
			if rows[0][3] == "NO" {
				rows[0][3] = "YES"
			} else {
				rows[0][3] = "NO"
			}
			return rows
		}(), false},
		{"current_schema_clean_ignores_other_schema", nil, false},
		{"complete_with_extension_table_and_column", append(clone(), []driver.Value{"yk_users", "extension_column", "varchar(32)", "YES"}, []driver.Value{"customer_extension", "id", "varchar(64)", "NO"}), true},
	} {
		t.Run(test.name, func(t *testing.T) {
			steps := commonUpSteps(nil, test.columns)
			if test.adopt {
				steps = append(steps, insertStep("001"), releaseStep())
			} else if test.columns == nil {
				steps = append(steps, successfulMigrationSteps(DefaultMigrations()[0])...)
				steps = append(steps, releaseStep())
			} else {
				steps = append(steps, releaseStep())
			}
			runner, fake := newScriptedMigrationRunner(t, steps)
			err := runner.Up(context.Background(), "001")
			if test.columns != nil && !test.adopt {
				if !errors.Is(err, ErrBaselineSchemaIncomplete) {
					t.Fatalf("expected incomplete baseline, got %v", err)
				}
			} else if err != nil {
				t.Fatalf("unexpected up error: %v", err)
			}
			fake.assertDone(t)
		})
	}
}

func TestMigrationRunnerRejects001ConstraintMismatchBeforeAdoption(t *testing.T) {
	for _, test := range []struct {
		name      string
		stepIndex int
		edit      func(*dbStep)
	}{
		{"wrong_column_collation", 5, func(step *dbStep) {
			for _, row := range step.rows {
				if row[0] == "yk_users" && row[1] == "email" {
					row[8] = "utf8mb4_bin"
				}
			}
		}},
		{"missing_primary", 6, func(step *dbStep) {
			step.rows = removeRows(step.rows, func(row []driver.Value) bool { return row[1] == "PRIMARY" })
		}},
		{"missing_required_index", 6, func(step *dbStep) {
			step.rows = removeRows(step.rows, func(row []driver.Value) bool { return row[1] == "idx_yk_users_email" })
		}},
		{"wrong_index_order_unique", 6, func(step *dbStep) {
			for _, row := range step.rows {
				if row[1] == "idx_yk_users_email" {
					row[2], row[3] = int64(0), int64(2)
				}
			}
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			steps := commonUpSteps(nil, baselineColumnRows())
			test.edit(&steps[test.stepIndex])
			steps = append(steps, releaseStep())
			runner, fake := newScriptedMigrationRunner(t, steps)
			if err := runner.Up(context.Background(), "001"); !errors.Is(err, ErrBaselineSchemaIncomplete) {
				t.Fatalf("expected baseline incomplete, got %v", err)
			}
			fake.assertDone(t)
		})
	}
}

func TestMigrationRunnerVerifies002AfterDDLBeforeLedger(t *testing.T) {
	steps := commonUpSteps(nil, baselineColumnRows())
	steps = append(steps, insertStep("001"))
	steps = append(steps, missingMigrationSchemaSteps(DefaultMigrations()[1])...)
	steps = append(steps, execStep(DefaultMigrations()[1].UpSQL))
	verify := schemaVerificationSteps(DefaultMigrations()[1].schemaTables)
	verify[1].rows = [][]driver.Value{{"yk_media_assets", "InnoDB", "utf8mb4_0900_ai_ci", "BASE TABLE", "Media assets."}}
	verify[2].rows = [][]driver.Value{{"yk_media_assets", "id", "varchar(64)", "NO", nil, "", "", "utf8mb4", "utf8mb4_0900_ai_ci", int64(1), "Stable asset identifier."}}
	verify[3].rows = [][]driver.Value{{"yk_media_assets", "PRIMARY", int64(0), int64(1), "id", nil, nil, "A", "BTREE", "YES"}}
	verify[4].rows, verify[5].rows = nil, nil
	steps = append(steps, verify...)
	steps = append(steps, releaseStep())
	runner, fake := newScriptedMigrationRunner(t, steps)
	err := runner.Up(context.Background(), "002")
	if !errors.Is(err, ErrMigrationSchemaMismatch) {
		t.Fatalf("expected schema mismatch, got %v", err)
	}
	if strings.Contains(err.Error(), "Down") || !strings.Contains(err.Error(), "remove unrecorded residual objects") {
		t.Fatalf("post-DDL verification guidance must describe manual repair without Down: %v", err)
	}
	fake.assertDone(t)
}

func TestMigrationRunnerPreservesPrimaryErrorWhenReleaseFails(t *testing.T) {
	primary, release := errors.New("primary DDL failure"), errors.New("release failure")
	steps := append(commonUpSteps(nil, nil), dbStep{kind: "exec", contains: generator.AssetSchema().SQL, err: primary}, dbStep{kind: "query_row", contains: "SELECT RELEASE_LOCK(?)", args: []driver.Value{migrationLockName}, err: release})
	runner, fake := newScriptedMigrationRunner(t, steps)
	err := runner.Up(context.Background(), "002")
	if !errors.Is(err, primary) || !errors.Is(err, release) {
		t.Fatalf("expected joined primary/release errors, got %v", err)
	}
	fake.assertDone(t)
}

func TestMigrationRunnerReportsReleaseFailureAfterSuccessfulOperation(t *testing.T) {
	release := errors.New("release failure")
	steps := []dbStep{acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep(nil), dbStep{kind: "query_row", contains: "SELECT RELEASE_LOCK(?)", args: []driver.Value{migrationLockName}, err: release}}
	runner, fake := newScriptedMigrationRunner(t, steps)
	_, err := runner.Status(context.Background())
	if !errors.Is(err, release) {
		t.Fatalf("expected release failure, got %v", err)
	}
	fake.assertDone(t)
}

func TestMigrationRunnerValidatesCatalogAndContext(t *testing.T) {
	valid := DefaultMigrations()
	for _, test := range []struct {
		name   string
		runner *MigrationRunner
		is     error
	}{
		{"nil", nil, ErrInvalidMigrationRunner},
		{"nil_db", &MigrationRunner{Migrations: valid}, ErrInvalidMigrationRunner},
		{"empty", &MigrationRunner{DB: &sql.DB{}}, ErrInvalidMigrationCatalog},
		{"duplicate", &MigrationRunner{DB: &sql.DB{}, Migrations: []Migration{valid[0], valid[0]}}, ErrInvalidMigrationCatalog},
		{"unsorted", &MigrationRunner{DB: &sql.DB{}, Migrations: []Migration{valid[1], valid[0]}}, ErrInvalidMigrationCatalog},
		{"checksum", &MigrationRunner{DB: &sql.DB{}, Migrations: []Migration{{Version: "001", Name: "bad", Checksum: strings.Repeat("0", 64), UpSQL: "SELECT 1"}}}, ErrInvalidMigrationCatalog},
	} {
		t.Run(test.name, func(t *testing.T) {
			_, err := test.runner.Status(context.Background())
			if !errors.Is(err, test.is) {
				t.Fatalf("expected %v, got %v", test.is, err)
			}
		})
	}
	runner, fake := newScriptedMigrationRunner(t, nil)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := runner.Status(ctx); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected canceled, got %v", err)
	}
	fake.assertDone(t)
}

func TestMigrationRunnerDownChecksumDriftAndNoop(t *testing.T) {
	m1, m2 := DefaultMigrations()[0], DefaultMigrations()[1]
	t.Run("drift", func(t *testing.T) {
		rows := [][]driver.Value{{m1.Version, m1.Name, m1.Checksum, checksum(m1.DownSQL), time.Unix(1, 0), int64(1)}, {m2.Version, m2.Name, m2.Checksum, strings.Repeat("f", 64), time.Unix(2, 0), int64(2)}}
		steps := []dbStep{acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep(rows), releaseStep()}
		runner, fake := newScriptedMigrationRunner(t, steps)
		if err := runner.Down(context.Background(), "001"); !errors.Is(err, ErrMigrationChecksumMismatch) {
			t.Fatalf("expected down checksum drift, got %v", err)
		}
		fake.assertDone(t)
	})
	t.Run("target_at_current_is_noop", func(t *testing.T) {
		rows := [][]driver.Value{{m1.Version, m1.Name, m1.Checksum, checksum(m1.DownSQL), time.Unix(1, 0), int64(1)}, {m2.Version, m2.Name, m2.Checksum, checksum(m2.DownSQL), time.Unix(2, 0), int64(2)}}
		steps := []dbStep{acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep(rows), releaseStep()}
		runner, fake := newScriptedMigrationRunner(t, steps)
		if err := runner.Down(context.Background(), "002"); err != nil {
			t.Fatal(err)
		}
		fake.assertDone(t)
	})
}

func TestMigrationRunnerStatusSortedAndExecutionMSClamped(t *testing.T) {
	m1 := DefaultMigrations()[0]
	rows := [][]driver.Value{{m1.Version, m1.Name, m1.Checksum, checksum(m1.DownSQL), time.Unix(1, 0), int64(7)}}
	steps := []dbStep{acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep(rows), releaseStep()}
	runner, fake := newScriptedMigrationRunner(t, steps)
	statuses, err := runner.Status(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	wantVersions := []string{"001", "002", "003", "004", "005", "006", "007", "008", "009", "010", "011", "012"}
	if len(statuses) != len(wantVersions) {
		t.Fatalf("unexpected statuses: %+v", statuses)
	}
	for i, status := range statuses {
		if status.Version != wantVersions[i] || status.Applied != (i == 0) {
			t.Fatalf("unexpected status at index %d: %+v", i, status)
		}
	}
	fake.assertDone(t)

	// 倒退的注入时钟必须被 clamp 为 0；insertStep 会精确检查参数类型与非负值。
	upSteps := append(commonUpSteps(nil, nil), successfulMigrationSteps(DefaultMigrations()[0])...)
	upSteps = append(upSteps, releaseStep())
	runner, fake = newScriptedMigrationRunner(t, upSteps)
	times := []time.Time{time.Unix(2, 0), time.Unix(1, 0), time.Unix(3, 0)}
	runner.Now = func() time.Time { value := times[0]; times = times[1:]; return value }
	if err := runner.Up(context.Background(), "001"); err != nil {
		t.Fatal(err)
	}
	fake.assertDone(t)
	if got := ledgerExecutionMS(fake.calls); got != 0 {
		t.Fatalf("expected negative duration clamp 0, got %d", got)
	}

	positiveSteps := append(commonUpSteps(nil, nil), successfulMigrationSteps(DefaultMigrations()[0])...)
	positiveSteps = append(positiveSteps, releaseStep())
	runner, fake = newScriptedMigrationRunner(t, positiveSteps)
	times = []time.Time{time.Unix(5, 0), time.Unix(5, int64(25*time.Millisecond)), time.Unix(6, 0)}
	runner.Now = func() time.Time { value := times[0]; times = times[1:]; return value }
	if err := runner.Up(context.Background(), "001"); err != nil {
		t.Fatal(err)
	}
	fake.assertDone(t)
	if got := ledgerExecutionMS(fake.calls); got != 25 {
		t.Fatalf("expected injected 25ms duration, got %d", got)
	}
}

func TestDefaultMigrationsIncludesStudioRevisionsAsLatest(t *testing.T) {
	migrations := DefaultMigrations()
	wantVersions := []string{"001", "002", "003", "004", "005", "006", "007", "008", "009", "010", "011", "012"}
	gotVersions := make([]string, 0, len(migrations))
	for _, migration := range migrations {
		gotVersions = append(gotVersions, migration.Version)
		if migration.Checksum != checksum(migration.UpSQL) {
			t.Fatalf("migration %s checksum does not match canonical UpSQL", migration.Version)
		}
	}
	if !reflect.DeepEqual(gotVersions, wantVersions) {
		t.Fatalf("migration versions=%v want=%v", gotVersions, wantVersions)
	}
	latest := migrations[len(migrations)-1]
	if latest.Name != "studio_project_revisions" || len(latest.schemaTables) != 1 {
		t.Fatalf("unexpected latest migration: version=%s name=%s tables=%d", latest.Version, latest.Name, len(latest.schemaTables))
	}
}

func TestMigrationRunnerVerifyPublicationRequiresThemeMigration(t *testing.T) {
	var ledger [][]driver.Value
	for _, migration := range DefaultMigrations() {
		if migration.Version != "006" {
			ledger = append(ledger, []driver.Value{migration.Version, migration.Name, migration.Checksum, checksum(migration.DownSQL), time.Unix(1, 0), int64(1)})
		}
	}
	runner, fake := newScriptedMigrationRunner(t, []dbStep{acquireStep(), ledgerStep(ledger), releaseStep()})
	if err := runner.Verify(t.Context(), "007"); !errors.Is(err, ErrMigrationTargetNotApplied) {
		t.Fatalf("缺少 006 台账的数据库通过了 007 验收：%v", err)
	}
	fake.assertDone(t)
}

func TestMigrationRunnerVerifyRequiresAppliedTargetAndValidSchemaWithoutDDL(t *testing.T) {
	migrations := DefaultMigrations()
	required := append(migrations[0].schemaTables, migrations[1].schemaTables...)
	ledger := [][]driver.Value{
		{migrations[0].Version, migrations[0].Name, migrations[0].Checksum, checksum(migrations[0].DownSQL), time.Unix(1, 0), int64(1)},
		{migrations[1].Version, migrations[1].Name, migrations[1].Checksum, checksum(migrations[1].DownSQL), time.Unix(2, 0), int64(2)},
	}
	steps := []dbStep{acquireStep(), ledgerStep(ledger)}
	steps = append(steps, schemaVerificationSteps(required)...)
	steps = append(steps, releaseStep())
	runner, fake := newScriptedMigrationRunner(t, steps)
	if err := runner.Verify(context.Background(), "002"); err != nil {
		t.Fatalf("Verify returned error: %v", err)
	}
	for _, call := range fake.calls {
		if call.kind == "exec" {
			t.Fatalf("verify performed database write: %s", call.query)
		}
	}
	fake.assertDone(t)

	steps = []dbStep{acquireStep(), ledgerStep(ledger[:1]), releaseStep()}
	runner, fake = newScriptedMigrationRunner(t, steps)
	if err := runner.Verify(context.Background(), "002"); !errors.Is(err, ErrMigrationTargetNotApplied) {
		t.Fatalf("expected target-not-applied, got %v", err)
	}
	fake.assertDone(t)

	ledger003 := append(append([][]driver.Value(nil), ledger...), []driver.Value{migrations[2].Version, migrations[2].Name, migrations[2].Checksum, checksum(migrations[2].DownSQL), time.Unix(3, 0), int64(3)})
	steps = []dbStep{acquireStep(), ledgerStep(ledger003), releaseStep()}
	runner, fake = newScriptedMigrationRunner(t, steps)
	if err := runner.Verify(context.Background(), "004"); !errors.Is(err, ErrMigrationTargetNotApplied) {
		t.Fatalf("003-only database must fail 004 startup verification, got %v", err)
	}
	fake.assertDone(t)
}

func TestMigrationRunnerVerifyErrorPathsNeverExecuteWrites(t *testing.T) {
	migrations := DefaultMigrations()
	required := append(migrations[0].schemaTables, migrations[1].schemaTables...)
	validLedger := [][]driver.Value{
		{migrations[0].Version, migrations[0].Name, migrations[0].Checksum, checksum(migrations[0].DownSQL), time.Unix(1, 0), int64(1)},
		{migrations[1].Version, migrations[1].Name, migrations[1].Checksum, checksum(migrations[1].DownSQL), time.Unix(2, 0), int64(2)},
	}
	ledgerFailure := errors.New("ledger query failed")
	releaseFailure := errors.New("release failed")

	schemaMismatchSteps := []dbStep{acquireStep(), ledgerStep(validLedger)}
	invalidSchema := schemaVerificationSteps(required)
	invalidSchema[1].rows = nil
	schemaMismatchSteps = append(schemaMismatchSteps, invalidSchema...)
	schemaMismatchSteps = append(schemaMismatchSteps, releaseStep())

	validThenReleaseFailure := []dbStep{acquireStep(), ledgerStep(validLedger)}
	validThenReleaseFailure = append(validThenReleaseFailure, schemaVerificationSteps(required)...)
	validThenReleaseFailure = append(validThenReleaseFailure, dbStep{kind: "query_row", contains: "SELECT RELEASE_LOCK(?)", args: []driver.Value{migrationLockName}, err: releaseFailure})

	badChecksum := cloneDriverRows(validLedger)
	badChecksum[1][2] = strings.Repeat("f", 64)
	for _, test := range []struct {
		name  string
		steps []dbStep
		is    error
	}{
		{name: "checksum", steps: []dbStep{acquireStep(), ledgerStep(badChecksum), releaseStep()}, is: ErrMigrationChecksumMismatch},
		{name: "schema", steps: schemaMismatchSteps, is: ErrMigrationSchemaMismatch},
		{name: "ledger query", steps: []dbStep{acquireStep(), {kind: "query", contains: "SELECT version, name, checksum", err: ledgerFailure}, releaseStep()}, is: ledgerFailure},
		{name: "release", steps: validThenReleaseFailure, is: releaseFailure},
	} {
		t.Run(test.name, func(t *testing.T) {
			runner, fake := newScriptedMigrationRunner(t, test.steps)
			if err := runner.Verify(t.Context(), "002"); !errors.Is(err, test.is) {
				t.Fatalf("Verify error=%v want errors.Is(%v)", err, test.is)
			}
			for _, call := range fake.calls {
				if call.kind == "exec" {
					t.Fatalf("Verify error path executed write: %s", call.query)
				}
			}
			fake.assertDone(t)
		})
	}
}

func cloneDriverRows(rows [][]driver.Value) [][]driver.Value {
	cloned := make([][]driver.Value, len(rows))
	for index := range rows {
		cloned[index] = append([]driver.Value(nil), rows[index]...)
	}
	return cloned
}

func ledgerExecutionMS(calls []dbCall) int64 {
	for _, call := range calls {
		if strings.Contains(call.query, "INSERT INTO yk_schema_migrations") {
			return call.args[5].(int64)
		}
	}
	return -1
}

func commonUpSteps(ledgerRows, columns [][]driver.Value) []dbStep {
	steps := []dbStep{
		acquireStep(),
		execStep(generator.MigrationInfrastructureSQL()),
		ledgerStep(ledgerRows),
	}
	verification := schemaVerificationSteps(DefaultMigrations()[0].schemaTables)
	present := map[string]bool{}
	converted := make([][]driver.Value, 0, len(columns))
	for _, row := range columns {
		present[row[0].(string)] = true
		var characterSet, collation driver.Value
		if isCharacterColumnSQLType(row[2].(string)) {
			characterSet, collation = generator.DefaultSchemaCharacterSet, generator.DefaultSchemaCollation
		}
		ordinal, comment := int64(999), "Customer extension."
		for _, table := range DefaultMigrations()[0].schemaTables {
			if table.Name != row[0] {
				continue
			}
			for columnIndex, column := range table.Columns {
				if column.Name == row[1] {
					ordinal, comment = int64(columnIndex+1), column.Comment
					break
				}
			}
		}
		converted = append(converted, []driver.Value{row[0], row[1], row[2], row[3], nil, "", "", characterSet, collation, ordinal, comment})
	}
	verification[1].rows = removeRows(verification[1].rows, func(row []driver.Value) bool { return !present[row[0].(string)] })
	verification[2].rows = converted
	if len(columns) == 0 {
		verification[3].rows = nil
		verification[4].rows = nil
		verification[5].rows = nil
	}
	return append(steps, verification...)
}

func successfulMigrationSteps(migration Migration) []dbStep {
	steps := make([]dbStep, 0)
	if migration.Version != "001" {
		steps = append(steps, missingMigrationSchemaSteps(migration)...)
	}
	steps = append(steps, execStep(migration.UpSQL))
	steps = append(steps, schemaVerificationSteps(migration.schemaTables)...)
	return append(steps, insertStep(migration.Version))
}

func missingMigrationSchemaSteps(migration Migration) []dbStep {
	inspection := schemaVerificationSteps(migration.schemaTables)
	for index := 1; index < len(inspection); index++ {
		inspection[index].rows = nil
	}
	return inspection
}

func baselineColumnRows() [][]driver.Value {
	var rows [][]driver.Value
	for _, table := range generator.AssetSchema().Tables {
		for _, column := range table.ColumnDefinitions {
			rows = append(rows, []driver.Value{table.Name, column.Name, strings.ToLower(column.SQLType), yesNo(column.Nullable)})
		}
	}
	return rows
}

func yesNo(nullable bool) string {
	if nullable {
		return "YES"
	}
	return "NO"
}

type dbStep struct {
	kind     string
	contains string
	args     []driver.Value
	columns  []string
	rows     [][]driver.Value
	err      error
}

func acquireStep() dbStep {
	return queryRowStep("SELECT GET_LOCK(?, ?)", []driver.Value{migrationLockName, 10}, []string{"locked"}, [][]driver.Value{{int64(1)}})
}
func releaseStep() dbStep {
	return queryRowStep("SELECT RELEASE_LOCK(?)", []driver.Value{migrationLockName}, []string{"released"}, [][]driver.Value{{int64(1)}})
}
func execStep(sql string) dbStep { return dbStep{kind: "exec", contains: sql} }
func insertStep(version string) dbStep {
	return dbStep{kind: "exec", contains: "INSERT INTO yk_schema_migrations"}.withVersion(version)
}
func ledgerStep(rows [][]driver.Value) dbStep {
	return queryStep("SELECT version, name, checksum, down_checksum, applied_at, execution_ms FROM yk_schema_migrations", nil, []string{"version", "name", "checksum", "down_checksum", "applied_at", "execution_ms"}, rows)
}
func queryStep(contains string, args []driver.Value, columns []string, rows [][]driver.Value) dbStep {
	return dbStep{kind: "query", contains: contains, args: args, columns: columns, rows: rows}
}
func queryRowStep(contains string, args []driver.Value, columns []string, rows [][]driver.Value) dbStep {
	return dbStep{kind: "query_row", contains: contains, args: args, columns: columns, rows: rows}
}

// withVersion 对 ledger INSERT 的参数做精确语义校验；时间值和 execution_ms 在 driver 层保持可比较。
func (s dbStep) withVersion(version string) dbStep {
	s.args = []driver.Value{version}
	return s
}

type dbCall struct {
	kind, query string
	args        []driver.Value
	contextErr  error
}
type scriptedDB struct {
	mu                 sync.Mutex
	steps              []dbStep
	calls              []dbCall
	failure            error
	closed             bool
	cancelAfterAcquire context.CancelFunc
}

func newScriptedMigrationRunner(t *testing.T, steps []dbStep) (*MigrationRunner, *scriptedDB) {
	t.Helper()
	fake := &scriptedDB{steps: append([]dbStep(nil), steps...)}
	now := time.Unix(100, 0)
	runner := &MigrationRunner{
		DB: &sql.DB{}, Migrations: DefaultMigrations(),
		Now:               func() time.Time { now = now.Add(time.Millisecond); return now },
		acquireConnection: func(context.Context) (migrationConnection, error) { return fake, nil },
	}
	return runner, fake
}

func (f *scriptedDB) assertDone(t *testing.T) {
	t.Helper()
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.failure != nil {
		t.Fatal(f.failure)
	}
	if len(f.steps) != 0 {
		t.Fatalf("%d database steps were not executed; next=%s %q", len(f.steps), f.steps[0].kind, f.steps[0].contains)
	}
}

func (f *scriptedDB) Close() error {
	f.mu.Lock()
	f.closed = true
	f.mu.Unlock()
	return nil
}
func (f *scriptedDB) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	step, err := f.take(ctx, "exec", query, values(args))
	if err != nil {
		return nil, err
	}
	if step.err != nil {
		return nil, step.err
	}
	return driver.RowsAffected(1), nil
}
func (f *scriptedDB) QueryContext(ctx context.Context, query string, args ...any) (migrationRows, error) {
	step, err := f.take(ctx, "query", query, values(args))
	if err != nil {
		return nil, err
	}
	if step.err != nil {
		return nil, step.err
	}
	return &scriptedRows{rows: step.rows, current: -1}, nil
}
func (f *scriptedDB) QueryRowContext(ctx context.Context, query string, args ...any) migrationRow {
	step, err := f.take(ctx, "query_row", query, values(args))
	if strings.Contains(query, "GET_LOCK") && f.cancelAfterAcquire != nil {
		f.cancelAfterAcquire()
	}
	if err != nil {
		return scriptedRow{err: err}
	}
	if step.err != nil {
		return scriptedRow{err: step.err}
	}
	if len(step.rows) == 0 {
		return scriptedRow{err: sql.ErrNoRows}
	}
	return scriptedRow{values: step.rows[0]}
}
func values(args []any) []driver.Value {
	out := make([]driver.Value, len(args))
	for i := range args {
		out[i] = args[i]
	}
	return out
}
func (f *scriptedDB) take(ctx context.Context, kind, query string, args []driver.Value) (dbStep, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, dbCall{kind: kind, query: query, args: args, contextErr: ctx.Err()})
	if f.failure != nil {
		return dbStep{}, f.failure
	}
	if len(f.steps) == 0 {
		f.failure = fmt.Errorf("unexpected %s: %q args=%v", kind, query, args)
		return dbStep{}, f.failure
	}
	step := f.steps[0]
	if step.kind != kind || !strings.Contains(query, step.contains) {
		f.failure = fmt.Errorf("database call mismatch: got %s %q args=%v, want %s containing %q", kind, query, args, step.kind, step.contains)
		return dbStep{}, f.failure
	}
	if step.contains == "INSERT INTO yk_schema_migrations" {
		if len(args) != 6 || args[0] != step.args[0] {
			f.failure = fmt.Errorf("ledger insert args mismatch: got %v, want version=%v plus name/checksums/time/execution_ms", args, step.args[0])
			return dbStep{}, f.failure
		}
		if ms, ok := args[5].(int64); !ok || ms < 0 {
			f.failure = fmt.Errorf("execution_ms must be non-negative int64, got %T(%v)", args[5], args[5])
			return dbStep{}, f.failure
		}
	} else if !(len(args) == 0 && len(step.args) == 0) && !reflect.DeepEqual(args, step.args) {
		f.failure = fmt.Errorf("database args mismatch for %q: got %#v want %#v", query, args, step.args)
		return dbStep{}, f.failure
	}
	f.steps = f.steps[1:]
	return step, nil
}

type scriptedRows struct {
	rows    [][]driver.Value
	index   int
	current int
	err     error
}

func (r *scriptedRows) Close() error { return nil }
func (r *scriptedRows) Next() bool {
	if r.index >= len(r.rows) {
		return false
	}
	r.current = r.index
	r.index++
	return true
}
func (r *scriptedRows) Scan(dest ...any) error {
	if r.current < 0 || r.current >= len(r.rows) {
		return errors.New("Scan called without Next")
	}
	return scanValues(dest, r.rows[r.current])
}
func (r *scriptedRows) Err() error { return r.err }

type scriptedRow struct {
	values []driver.Value
	err    error
}

func (r scriptedRow) Scan(dest ...any) error {
	if r.err != nil {
		return r.err
	}
	return scanValues(dest, r.values)
}

func scanValues(dest []any, values []driver.Value) error {
	if len(dest) != len(values) {
		return fmt.Errorf("scan destination mismatch: got %d want %d", len(dest), len(values))
	}
	for i := range dest {
		if nullInt, ok := dest[i].(*sql.NullInt64); ok {
			if values[i] == nil {
				*nullInt = sql.NullInt64{}
				continue
			}
			value := reflect.ValueOf(values[i])
			if !value.Type().ConvertibleTo(reflect.TypeOf(int64(0))) {
				return fmt.Errorf("cannot scan %T into sql.NullInt64", values[i])
			}
			*nullInt = sql.NullInt64{Int64: value.Convert(reflect.TypeOf(int64(0))).Int(), Valid: true}
			continue
		}
		if nullString, ok := dest[i].(*sql.NullString); ok {
			if values[i] == nil {
				*nullString = sql.NullString{}
			} else {
				*nullString = sql.NullString{String: fmt.Sprint(values[i]), Valid: true}
			}
			continue
		}
		pointer := reflect.ValueOf(dest[i])
		if pointer.Kind() != reflect.Pointer || pointer.IsNil() {
			return fmt.Errorf("scan destination %d is not a pointer", i)
		}
		if values[i] == nil {
			pointer.Elem().SetZero()
			continue
		}
		value := reflect.ValueOf(values[i])
		if value.Type().AssignableTo(pointer.Elem().Type()) {
			pointer.Elem().Set(value)
			continue
		}
		if value.Type().ConvertibleTo(pointer.Elem().Type()) {
			pointer.Elem().Set(value.Convert(pointer.Elem().Type()))
			continue
		}
		return fmt.Errorf("cannot scan %T into %s", values[i], pointer.Elem().Type())
	}
	return nil
}
