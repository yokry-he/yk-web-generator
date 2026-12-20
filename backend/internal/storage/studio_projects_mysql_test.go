package storage

import (
	"database/sql/driver"
	"encoding/json"
	"errors"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/go-sql-driver/mysql"

	"yk-web-generator/backend/internal/generator"
	"yk-web-generator/backend/internal/studioproject"
)

func TestStudioProjectsMigration(t *testing.T) {
	checkStudioMigration(t, StudioProjectsMigration(), 10, studioOwnerProjectKey)
	checkStudioMigration(t, StudioProjectRevisionsMigration(), 11, studioRevisionKey)
}

func checkStudioMigration(t *testing.T, m generator.MigrationDefinition, prior int, index string) {
	t.Helper()
	for path, want := range map[string]string{m.UpPath: m.UpSQL, m.DownPath: m.DownSQL} {
		got, err := os.ReadFile(filepath.Join("..", "..", "..", path))
		if err != nil {
			t.Fatal(err)
		}
		if string(got) != want {
			t.Fatalf("迁移副本与生成内容不一致: %s", path)
		}
	}
	if checksum(m.UpSQL) != m.UpChecksum || checksum(m.DownSQL) != m.DownChecksum {
		t.Fatalf("%s 迁移摘要不一致", m.Version)
	}

	// 模拟建表已提交、台账写入前中断。仅完整结构可补记，业务键丢失唯一性必须拒绝。
	for _, drift := range []bool{false, true} {
		steps := []dbStep{acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep(canonicalRecoveryLedgerRows()[:prior])}
		schema := schemaVerificationSteps(m.Tables)
		if drift {
			recoveryEditIndexRow(t, schema, m.Tables[0].Name, index, 1)[2] = int64(1)
			recoveryEditIndexRow(t, schema, m.Tables[0].Name, index, 2)[2] = int64(1)
		}
		steps = append(steps, schema...)
		if !drift {
			steps = append(steps, insertStep(m.Version))
		}
		runner, fake := newScriptedMigrationRunner(t, append(steps, releaseStep()))
		err := runner.Up(t.Context(), m.Version)
		if drift && !errors.Is(err, ErrMigrationSchemaMismatch) || !drift && err != nil {
			t.Fatalf("接管 %s 时唯一索引漂移=%t，错误=%v", m.Version, drift, err)
		}
		fake.assertDone(t)
	}
}

func TestStudioRevisionsMigrationBoundaries(t *testing.T) {
	ctx := t.Context()
	rows := canonicalRecoveryLedgerRows()
	runner, fake := newScriptedMigrationRunner(t, []dbStep{acquireStep(), ledgerStep(rows[:11]), releaseStep()})
	if err := runner.Verify(ctx, "012"); !errors.Is(err, ErrMigrationTargetNotApplied) {
		t.Fatalf("011 不应通过 012 验收: %v", err)
	}
	fake.assertDone(t)
	runner, fake = newScriptedMigrationRunner(t, []dbStep{acquireStep(), releaseStep()})
	if err := runner.Up(ctx, "013"); !errors.Is(err, ErrUnknownMigrationTarget) {
		t.Fatalf("不应允许未知目标: %v", err)
	}
	fake.assertDone(t)

	runner, fake = newScriptedMigrationRunner(t, []dbStep{
		acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep(rows),
		execStep("DROP TABLE IF EXISTS yk_studio_project_revisions;\n\nDELETE FROM yk_schema_migrations WHERE version = '012';\n"),
		queryRowStep("SELECT COUNT(*) FROM yk_schema_migrations WHERE version = ?", []driver.Value{"012"}, []string{"count"}, [][]driver.Value{{int64(0)}}),
		releaseStep(),
	})
	if err := runner.Down(ctx, "011"); err != nil {
		t.Fatal(err)
	}
	fake.assertDone(t)
}

func TestStudioStoreRejectsInvalidInputBeforeSQL(t *testing.T) {
	db, state := newSeedTestDatabase(t, seedDriverConfig{})
	store := NewStudioStore(db)
	ctx := t.Context()
	if _, err := store.List(ctx, " "); err == nil {
		t.Fatal("未拒绝空身份")
	}
	if _, err := store.Get(ctx, strings.Repeat("甲", 65), "id"); err == nil {
		t.Fatal("未拒绝超长身份")
	}
	if _, err := store.ListRevisions(ctx, "", "p"); err == nil {
		t.Fatal("允许空账号读取历史")
	}
	if _, err := store.GetRevision(ctx, "user", " ", 1); err == nil {
		t.Fatal("允许空项目读取快照")
	}
	for _, revision := range []int64{-1, 0} {
		if _, err := store.GetRevision(ctx, "user", "p", revision); !errors.Is(err, studioproject.ErrNotFound) {
			t.Fatalf("应拒绝无效修订号 %d: %v", revision, err)
		}
	}
	for _, doc := range []string{"", "null", "[]", "{", "{}{}", "\v{}", "{\"x\":\"\xff\"}"} {
		if _, err := store.Save(ctx, "user", "id", 0, json.RawMessage(doc)); err == nil {
			t.Fatalf("未拒绝无效草稿 %q", doc)
		}
	}
	for _, id := range []string{"", " ", strings.Repeat("a", 257)} {
		if _, err := store.Save(ctx, "user", id, 0, json.RawMessage("{}")); err == nil {
			t.Fatal("未拒绝无效项目 ID")
		}
	}
	for _, rev := range []int64{-1, math.MaxInt64} {
		if _, err := store.Save(ctx, "user", "id", rev, json.RawMessage("{}")); !errors.Is(err, studioproject.ErrConflict) {
			t.Fatalf("非法修订号 %d: %v", rev, err)
		}
	}
	if events := state.snapshotEvents(); len(events) != 0 {
		t.Fatalf("无效参数触发了 SQL: %v", events)
	}
}

func TestStudioStoreWriteRollback(t *testing.T) {
	for _, tc := range []struct {
		key      string
		failAt   int
		conflict bool
	}{
		{"yk_studio_projects.uq_studio_projects_owner_project", 1, true},
		{"yk_studio_projects.PRIMARY", 1, false},
		{"other_key", 1, false},
		{"yk_studio_project_revisions.uq_studio_project_revision", 2, false},
	} {
		failure := &mysql.MySQLError{Number: 1062, Message: "Duplicate entry 'test' for key '" + tc.key + "'"}
		db, state := newSeedTestDatabase(t, seedDriverConfig{failExecAt: tc.failAt, execErr: failure})
		got, err := NewStudioStore(db).Save(t.Context(), "user", "p", 0, json.RawMessage("{}"))
		var want error = failure
		if tc.conflict {
			want = studioproject.ErrConflict
		}
		events := []string{"begin"}
		for range tc.failAt {
			events = append(events, "tx-exec")
		}
		if !errors.Is(err, want) || got.ID != "" || !slices.Equal(state.snapshotEvents(), append(events, "rollback")) {
			t.Fatalf("写入失败未正确分类或回滚: %v %v", err, state.snapshotEvents())
		}
	}
}
