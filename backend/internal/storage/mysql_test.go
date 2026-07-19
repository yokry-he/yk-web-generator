package storage

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

func TestMySQLConfigFromEnvBuildsPrivateDeploymentDSN(t *testing.T) {
	env := map[string]string{
		"MYSQL_HOST":     "mysql",
		"MYSQL_PORT":     "3307",
		"MYSQL_DATABASE": "yk_private",
		"MYSQL_USER":     "yk_admin",
		"MYSQL_PASSWORD": "secret",
	}

	config := MySQLConfigFromEnv(func(key string) string {
		return env[key]
	})

	expected := "yk_admin:secret@tcp(mysql:3307)/yk_private?charset=utf8mb4&loc=UTC&multiStatements=true&parseTime=true"
	if config.DSN() != expected {
		t.Fatalf("expected DSN %q, got %q", expected, config.DSN())
	}
}

func TestMySQLConfigFromEnvUsesPrivateDefaults(t *testing.T) {
	config := MySQLConfigFromEnv(func(string) string {
		return ""
	})

	if config.Host != "127.0.0.1" || config.Port != "3306" || config.Database != "yk_web_generator" {
		t.Fatalf("unexpected defaults: %+v", config)
	}
	if config.User != "yk_admin" {
		t.Fatalf("expected default user yk_admin, got %q", config.User)
	}
}

func TestMySQLConfigStringRedactsPasswordAndDSN(t *testing.T) {
	config := MySQLConfig{Host: "mysql", Port: "3306", Database: "yk_private", User: "yk_admin", Password: "super-secret"}
	got := config.String()
	if strings.Contains(got, "super-secret") || strings.Contains(got, "@tcp(") {
		t.Fatalf("safe config string leaked password or DSN syntax: %q", got)
	}
	if !strings.Contains(got, "mysql:3306") || !strings.Contains(got, "yk_private") {
		t.Fatalf("safe config string lacks useful endpoint context: %q", got)
	}
}

func TestPrivateAssetMigrationPlanSeedsBuiltInCatalogs(t *testing.T) {
	plan := PrivateAssetMigrationPlan()
	if plan.Schema.Engine != "mysql" {
		t.Fatalf("expected mysql schema, got %q", plan.Schema.Engine)
	}

	counts := map[string]int{}
	for _, statement := range plan.SeedStatements {
		if strings.TrimSpace(statement.SQL) == "" {
			t.Fatalf("expected seed SQL for %+v", statement)
		}
		counts[statement.Table]++
	}

	if counts["yk_template_families"] != 12 {
		t.Fatalf("expected 12 template family seeds, got %d", counts["yk_template_families"])
	}
	if counts["yk_industry_packs"] != 8 {
		t.Fatalf("expected 8 industry pack seeds, got %d", counts["yk_industry_packs"])
	}
	if counts["yk_templates"] < 20 {
		t.Fatalf("expected expanded template seeds, got %d", counts["yk_templates"])
	}
	if counts["yk_roles"] != 5 {
		t.Fatalf("expected 5 platform role seeds, got %d", counts["yk_roles"])
	}
	if counts["yk_permissions"] < 10 {
		t.Fatalf("expected platform permission seeds, got %d", counts["yk_permissions"])
	}
}

func TestPrivateAssetSeedPlanIncludesIdempotentBasicCreatorRole(t *testing.T) {
	for _, statement := range PrivateAssetSeedPlan().Statements {
		if statement.Table != "yk_roles" || len(statement.Args) == 0 || statement.Args[0] != "basic-creator" {
			continue
		}
		if !strings.Contains(statement.SQL, "ON DUPLICATE KEY UPDATE") {
			t.Fatalf("basic-creator seed is not idempotent: %s", statement.SQL)
		}
		if got, ok := statement.Args[4].(string); !ok || got != `["templates.read","theme.read","theme.write","projects.generate","builder.read","builder.edit"]` {
			t.Fatalf("basic-creator seed permissions=%v", statement.Args[4])
		}
		return
	}
	t.Fatal("private asset seed plan is missing basic-creator")
}

func TestPrivateAssetSeedPlanContainsOnlyIdempotentDML(t *testing.T) {
	plan := PrivateAssetSeedPlan()
	if len(plan.Statements) == 0 {
		t.Fatal("expected private asset seed statements")
	}
	for _, statement := range plan.Statements {
		if !strings.HasPrefix(statement.SQL, "INSERT INTO ") || !strings.Contains(statement.SQL, "ON DUPLICATE KEY UPDATE") || strings.Contains(statement.SQL, "CREATE TABLE") {
			t.Fatalf("seed plan contains non-idempotent DML: %q", statement.SQL)
		}
	}
}

func TestRunPrivateAssetSeedsUsesSingleTransaction(t *testing.T) {
	plan := AssetSeedPlan{Statements: PrivateAssetSeedPlan().Statements[:3]}
	db, state := newSeedTestDatabase(t, seedDriverConfig{})
	if err := RunPrivateAssetSeeds(t.Context(), db, plan); err != nil {
		t.Fatalf("seed transaction failed: %v", err)
	}
	if got := strings.Join(state.snapshotEvents(), ","); got != "begin,tx-exec,tx-exec,tx-exec,commit" {
		t.Fatalf("unexpected transaction events: %s", got)
	}
}

func TestRunPrivateAssetSeedsRollsBackAndStopsAfterMidPlanFailure(t *testing.T) {
	failure := errors.New("seed unavailable")
	plan := AssetSeedPlan{Statements: PrivateAssetSeedPlan().Statements[:3]}
	db, state := newSeedTestDatabase(t, seedDriverConfig{failExecAt: 2, execErr: failure})
	err := RunPrivateAssetSeeds(t.Context(), db, plan)
	if !errors.Is(err, ErrPrivateAssetSeed) || !errors.Is(err, failure) {
		t.Fatalf("expected stable seed error, got %v", err)
	}
	if got := strings.Join(state.snapshotEvents(), ","); got != "begin,tx-exec,tx-exec,rollback" {
		t.Fatalf("expected rollback without later statements, got %s", got)
	}
}

func TestRunPrivateAssetSeedsReportsCommitAndRollbackFailures(t *testing.T) {
	t.Run("commit", func(t *testing.T) {
		failure := errors.New("commit unavailable")
		db, state := newSeedTestDatabase(t, seedDriverConfig{commitErr: failure})
		err := RunPrivateAssetSeeds(t.Context(), db, AssetSeedPlan{Statements: PrivateAssetSeedPlan().Statements[:1]})
		if !errors.Is(err, ErrPrivateAssetSeed) || !errors.Is(err, failure) {
			t.Fatalf("expected stable commit error, got %v", err)
		}
		if got := strings.Join(state.snapshotEvents(), ","); got != "begin,tx-exec,commit" {
			t.Fatalf("unexpected commit failure events: %s", got)
		}
	})
	t.Run("rollback", func(t *testing.T) {
		execFailure := errors.New("exec unavailable")
		rollbackFailure := errors.New("rollback unavailable")
		db, _ := newSeedTestDatabase(t, seedDriverConfig{failExecAt: 1, execErr: execFailure, rollbackErr: rollbackFailure})
		err := RunPrivateAssetSeeds(t.Context(), db, AssetSeedPlan{Statements: PrivateAssetSeedPlan().Statements[:1]})
		if !errors.Is(err, ErrPrivateAssetSeed) || !errors.Is(err, execFailure) || !errors.Is(err, rollbackFailure) {
			t.Fatalf("expected joined exec/rollback error, got %v", err)
		}
	})
}

func TestRunPrivateAssetMigrationExecutesSchemaBeforeSeeds(t *testing.T) {
	exec := &recordingExecutor{}
	plan := PrivateAssetMigrationPlan()

	if err := RunPrivateAssetMigration(context.Background(), exec, plan); err != nil {
		t.Fatalf("RunPrivateAssetMigration returned error: %v", err)
	}
	if len(exec.queries) < 2 {
		t.Fatalf("expected schema and seed queries, got %d", len(exec.queries))
	}
	if !strings.Contains(exec.queries[0], "CREATE TABLE IF NOT EXISTS yk_users") {
		t.Fatalf("expected schema SQL first, got %q", exec.queries[0])
	}
	if !strings.Contains(exec.queries[1], "INSERT INTO yk_permissions") {
		t.Fatalf("expected permission seed SQL after schema, got %q", exec.queries[1])
	}
}

type recordingExecutor struct {
	queries []string
	args    [][]any
	failAt  int
	err     error
}

var seedDriverSequence atomic.Uint64

type seedDriverState struct {
	mu        sync.Mutex
	events    []string
	execCount int
	seedDriverConfig
}

type seedDriverConfig struct {
	failExecAt  int
	execErr     error
	commitErr   error
	rollbackErr error
}

func (state *seedDriverState) record(event string) {
	state.mu.Lock()
	defer state.mu.Unlock()
	state.events = append(state.events, event)
}

func (state *seedDriverState) snapshotEvents() []string {
	state.mu.Lock()
	defer state.mu.Unlock()
	return append([]string(nil), state.events...)
}

func newSeedTestDatabase(t *testing.T, config seedDriverConfig) (*sql.DB, *seedDriverState) {
	t.Helper()
	state := &seedDriverState{seedDriverConfig: config}
	name := fmt.Sprintf("seed-transaction-%d", seedDriverSequence.Add(1))
	sql.Register(name, seedTestDriver{state: state})
	db, err := sql.Open(name, "")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = db.Close() })
	return db, state
}

type seedTestDriver struct{ state *seedDriverState }

func (testDriver seedTestDriver) Open(string) (driver.Conn, error) {
	return &seedTestConnection{state: testDriver.state}, nil
}

type seedTestConnection struct {
	state *seedDriverState
	inTx  bool
}

func (connection *seedTestConnection) Prepare(string) (driver.Stmt, error) {
	return nil, errors.New("prepare is not supported")
}
func (connection *seedTestConnection) Close() error { return nil }
func (connection *seedTestConnection) Begin() (driver.Tx, error) {
	return connection.BeginTx(context.Background(), driver.TxOptions{})
}
func (connection *seedTestConnection) BeginTx(context.Context, driver.TxOptions) (driver.Tx, error) {
	connection.inTx = true
	connection.state.record("begin")
	return &seedTestTransaction{connection: connection}, nil
}
func (connection *seedTestConnection) ExecContext(context.Context, string, []driver.NamedValue) (driver.Result, error) {
	connection.state.mu.Lock()
	connection.state.execCount++
	count := connection.state.execCount
	failAt, failure := connection.state.failExecAt, connection.state.execErr
	event := "direct-exec"
	if connection.inTx {
		event = "tx-exec"
	}
	connection.state.events = append(connection.state.events, event)
	connection.state.mu.Unlock()
	if failAt > 0 && count == failAt {
		return nil, failure
	}
	return driver.RowsAffected(1), nil
}

type seedTestTransaction struct{ connection *seedTestConnection }

func (transaction *seedTestTransaction) Commit() error {
	transaction.connection.state.record("commit")
	transaction.connection.inTx = false
	return transaction.connection.state.commitErr
}
func (transaction *seedTestTransaction) Rollback() error {
	transaction.connection.state.record("rollback")
	transaction.connection.inTx = false
	return transaction.connection.state.rollbackErr
}

func (exec *recordingExecutor) ExecContext(_ context.Context, query string, args ...any) (Result, error) {
	exec.queries = append(exec.queries, query)
	exec.args = append(exec.args, args)
	if exec.failAt > 0 && len(exec.queries) == exec.failAt {
		return nil, exec.err
	}
	return nil, nil
}
