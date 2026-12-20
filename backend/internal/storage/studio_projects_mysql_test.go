package storage

import (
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
	m := StudioProjectsMigration()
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
		t.Fatal("011 迁移摘要不一致")
	}

	// 模拟建表已提交、台账写入前中断。仅完整结构可补记，业务键丢失唯一性必须拒绝。
	for _, drift := range []bool{false, true} {
		steps := []dbStep{acquireStep(), execStep(generator.MigrationInfrastructureSQL()), ledgerStep(canonicalRecoveryLedgerRows()[:10])}
		schema := schemaVerificationSteps(m.Tables)
		if drift {
			recoveryEditIndexRow(t, schema, "yk_studio_projects", studioOwnerProjectKey, 1)[2] = int64(1)
			recoveryEditIndexRow(t, schema, "yk_studio_projects", studioOwnerProjectKey, 2)[2] = int64(1)
		}
		steps = append(steps, schema...)
		if !drift {
			steps = append(steps, insertStep("011"))
		}
		runner, fake := newScriptedMigrationRunner(t, append(steps, releaseStep()))
		err := runner.Up(t.Context(), "011")
		if drift && !errors.Is(err, ErrMigrationSchemaMismatch) || !drift && err != nil {
			t.Fatalf("接管 011 时唯一索引漂移=%t，错误=%v", drift, err)
		}
		fake.assertDone(t)
	}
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
		expected int64
		conflict bool
	}{
		{"yk_studio_projects.uq_studio_projects_owner_project", 0, true},
		{"yk_studio_projects.PRIMARY", 0, false},
		{"other_key", 1, false},
	} {
		failure := &mysql.MySQLError{Number: 1062, Message: "Duplicate entry 'test' for key '" + tc.key + "'"}
		db, state := newSeedTestDatabase(t, seedDriverConfig{failExecAt: 1, execErr: failure})
		got, err := NewStudioStore(db).Save(t.Context(), "user", "p", tc.expected, json.RawMessage("{}"))
		var want error = failure
		if tc.conflict {
			want = studioproject.ErrConflict
		}
		if !errors.Is(err, want) || got.ID != "" || !slices.Equal(state.snapshotEvents(), []string{"begin", "tx-exec", "rollback"}) {
			t.Fatalf("写入失败未正确分类或回滚: %v %v", err, state.snapshotEvents())
		}
	}
}
