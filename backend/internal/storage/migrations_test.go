package storage

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"io"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"yk-web-generator/backend/internal/generator"
)

func TestMigrationRunnerBootstrapsCleanDatabaseInOrder(t *testing.T) {
	steps := commonUpSteps(nil, nil)
	steps = append(steps,
		execStep(generator.AssetSchema().SQL),
		insertStep("001"),
		execStep(generator.BuilderPersistenceMigration().UpSQL),
		insertStep("002"),
		releaseStep(),
	)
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
		execStep(generator.BuilderPersistenceMigration().UpSQL),
		insertStep("002"),
		releaseStep(),
	)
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

func TestMigrationRunnerDown002DoesNotDrop001OrLedger(t *testing.T) {
	m1, m2 := DefaultMigrations()[0], DefaultMigrations()[1]
	rows := [][]driver.Value{
		{m1.Version, m1.Name, m1.Checksum, checksum(m1.DownSQL), time.Unix(1, 0), int64(1)},
		{m2.Version, m2.Name, m2.Checksum, checksum(m2.DownSQL), time.Unix(2, 0), int64(2)},
	}
	steps := []dbStep{acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep(rows), execStep(m2.DownSQL), queryStep("SELECT COUNT(*) FROM yk_schema_migrations WHERE version = ?", []driver.Value{"002"}, []string{"count"}, [][]driver.Value{{int64(0)}}), releaseStep()}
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
		{"lock_false", []dbStep{queryStep("SELECT GET_LOCK(?, ?)", []driver.Value{migrationLockName, 10}, []string{"locked"}, [][]driver.Value{{int64(0)}})}, func(r *MigrationRunner) error { _, err := r.Status(context.Background()); return err }, ErrMigrationLockUnavailable},
		{"unknown_target_releases", []dbStep{acquireStep(), releaseStep()}, func(r *MigrationRunner) error { return r.Up(context.Background(), "999") }, ErrUnknownMigrationTarget},
		{"ddl_failure_releases_without_ledger", append(commonUpSteps(nil, nil), dbStep{kind: "exec", contains: generator.AssetSchema().SQL, err: ddlFailure}, releaseStep()), func(r *MigrationRunner) error { return r.Up(context.Background(), "002") }, ddlFailure},
		{"ledger_insert_failure_releases", append(commonUpSteps(nil, nil), execStep(generator.AssetSchema().SQL), dbStep{kind: "exec", contains: "INSERT INTO yk_schema_migrations", args: []driver.Value{"001"}, err: insertFailure}, releaseStep()), func(r *MigrationRunner) error { return r.Up(context.Background(), "002") }, insertFailure},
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

func TestMigrationRunnerPreservesPrimaryErrorWhenReleaseFails(t *testing.T) {
	primary, release := errors.New("primary DDL failure"), errors.New("release failure")
	steps := append(commonUpSteps(nil, nil), dbStep{kind: "exec", contains: generator.AssetSchema().SQL, err: primary}, dbStep{kind: "query", contains: "SELECT RELEASE_LOCK(?)", args: []driver.Value{migrationLockName}, err: release})
	runner, fake := newScriptedMigrationRunner(t, steps)
	err := runner.Up(context.Background(), "002")
	if !errors.Is(err, primary) || !errors.Is(err, release) {
		t.Fatalf("expected joined primary/release errors, got %v", err)
	}
	fake.assertDone(t)
}

func TestMigrationRunnerReportsReleaseFailureAfterSuccessfulOperation(t *testing.T) {
	release := errors.New("release failure")
	steps := []dbStep{acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep(nil), dbStep{kind: "query", contains: "SELECT RELEASE_LOCK(?)", args: []driver.Value{migrationLockName}, err: release}}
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
	if len(statuses) != 2 || statuses[0].Version != "001" || statuses[1].Version != "002" || !statuses[0].Applied || statuses[1].Applied {
		t.Fatalf("unexpected sorted statuses: %+v", statuses)
	}
	fake.assertDone(t)

	// 倒退的注入时钟必须被 clamp 为 0；insertStep 会精确检查参数类型与非负值。
	upSteps := append(commonUpSteps(nil, nil), execStep(generator.AssetSchema().SQL), insertStep("001"), releaseStep())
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

	positiveSteps := append(commonUpSteps(nil, nil), execStep(generator.AssetSchema().SQL), insertStep("001"), releaseStep())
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

func ledgerExecutionMS(calls []dbCall) int64 {
	for _, call := range calls {
		if strings.Contains(call.query, "INSERT INTO yk_schema_migrations") {
			return call.args[5].(int64)
		}
	}
	return -1
}

func commonUpSteps(ledgerRows, columns [][]driver.Value) []dbStep {
	return []dbStep{
		acquireStep(),
		execStep(generator.MigrationInfrastructureSQL()),
		ledgerStep(ledgerRows),
		queryStep("SELECT DATABASE()", nil, []string{"database"}, [][]driver.Value{{"yk_test"}}),
		queryStep("FROM information_schema.columns", []driver.Value{"yk_test"}, []string{"table_name", "column_name", "column_type", "is_nullable"}, columns),
	}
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
	return queryStep("SELECT GET_LOCK(?, ?)", []driver.Value{migrationLockName, 10}, []string{"locked"}, [][]driver.Value{{int64(1)}})
}
func releaseStep() dbStep {
	return queryStep("SELECT RELEASE_LOCK(?)", []driver.Value{migrationLockName}, []string{"released"}, [][]driver.Value{{int64(1)}})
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

// withVersion 对 ledger INSERT 的参数做精确语义校验；时间值和 execution_ms 在 driver 层保持可比较。
func (s dbStep) withVersion(version string) dbStep {
	s.args = []driver.Value{version}
	return s
}

type dbCall struct {
	kind, query string
	args        []driver.Value
}
type scriptedDB struct {
	mu      sync.Mutex
	steps   []dbStep
	calls   []dbCall
	failure error
}

var scriptedDriverSequence atomic.Uint64

func newScriptedMigrationRunner(t *testing.T, steps []dbStep) (*MigrationRunner, *scriptedDB) {
	t.Helper()
	fake := &scriptedDB{steps: append([]dbStep(nil), steps...)}
	name := fmt.Sprintf("migration-script-%d", scriptedDriverSequence.Add(1))
	sql.Register(name, scriptedDriver{fake})
	db, err := sql.Open(name, "")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	now := time.Unix(100, 0)
	runner := &MigrationRunner{DB: db, Migrations: DefaultMigrations(), Now: func() time.Time { now = now.Add(time.Millisecond); return now }}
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

type scriptedDriver struct{ db *scriptedDB }

func (d scriptedDriver) Open(string) (driver.Conn, error) { return &scriptedConn{db: d.db}, nil }

type scriptedConn struct{ db *scriptedDB }

func (c *scriptedConn) Prepare(string) (driver.Stmt, error) {
	return nil, errors.New("prepare not supported")
}
func (c *scriptedConn) Close() error { return nil }
func (c *scriptedConn) Begin() (driver.Tx, error) {
	return nil, errors.New("transactions not supported")
}
func (c *scriptedConn) CheckNamedValue(*driver.NamedValue) error { return nil }
func (c *scriptedConn) ExecContext(_ context.Context, query string, args []driver.NamedValue) (driver.Result, error) {
	step, err := c.db.take("exec", query, namedValues(args))
	if err != nil {
		return nil, err
	}
	if step.err != nil {
		return nil, step.err
	}
	return driver.RowsAffected(1), nil
}
func (c *scriptedConn) QueryContext(_ context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	step, err := c.db.take("query", query, namedValues(args))
	if err != nil {
		return nil, err
	}
	if step.err != nil {
		return nil, step.err
	}
	return &scriptedRows{columns: step.columns, rows: step.rows}, nil
}
func namedValues(values []driver.NamedValue) []driver.Value {
	out := make([]driver.Value, len(values))
	for i := range values {
		out[i] = values[i].Value
	}
	return out
}
func (f *scriptedDB) take(kind, query string, args []driver.Value) (dbStep, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, dbCall{kind, query, args})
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
	columns []string
	rows    [][]driver.Value
	index   int
}

func (r *scriptedRows) Columns() []string { return r.columns }
func (r *scriptedRows) Close() error      { return nil }
func (r *scriptedRows) Next(dest []driver.Value) error {
	if r.index >= len(r.rows) {
		return io.EOF
	}
	copy(dest, r.rows[r.index])
	r.index++
	return nil
}
