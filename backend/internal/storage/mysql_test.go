package storage

import (
	"context"
	"errors"
	"strings"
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

	expected := "yk_admin:secret@tcp(mysql:3307)/yk_private?charset=utf8mb4&multiStatements=true&parseTime=true"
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
	if counts["yk_roles"] != 4 {
		t.Fatalf("expected 4 platform role seeds, got %d", counts["yk_roles"])
	}
	if counts["yk_permissions"] < 10 {
		t.Fatalf("expected platform permission seeds, got %d", counts["yk_permissions"])
	}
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

func TestRunPrivateAssetSeedsStopsOnFailureAndCanRetry(t *testing.T) {
	plan := PrivateAssetSeedPlan()
	failure := errors.New("seed unavailable")
	exec := &recordingExecutor{failAt: 2, err: failure}
	err := RunPrivateAssetSeeds(context.Background(), exec, plan)
	if !errors.Is(err, ErrPrivateAssetSeed) || !errors.Is(err, failure) {
		t.Fatalf("expected stable seed error, got %v", err)
	}
	retry := &recordingExecutor{}
	if err := RunPrivateAssetSeeds(context.Background(), retry, plan); err != nil {
		t.Fatalf("idempotent retry failed: %v", err)
	}
	if len(retry.queries) != len(plan.Statements) {
		t.Fatalf("retry executed %d statements, want %d", len(retry.queries), len(plan.Statements))
	}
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

func (exec *recordingExecutor) ExecContext(_ context.Context, query string, args ...any) (Result, error) {
	exec.queries = append(exec.queries, query)
	exec.args = append(exec.args, args)
	if exec.failAt > 0 && len(exec.queries) == exec.failAt {
		return nil, exec.err
	}
	return nil, nil
}
