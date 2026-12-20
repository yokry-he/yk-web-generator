package storage

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"

	"yk-web-generator/backend/internal/studioproject"
)

// 仅复用显式授权的可丢弃 Builder 测试库。011、012 必须由本测试创建，不能降级已有项目表。
func TestMySQLStudioProjects(t *testing.T) {
	db := builderIntegrationDB(t)
	ctx := t.Context()
	var existing int
	if err := db.QueryRowContext(ctx, "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('yk_studio_projects','yk_studio_project_revisions')").Scan(&existing); err != nil {
		t.Fatal(err)
	}
	if existing != 0 {
		t.Fatal("测试要求没有 Studio 项目表的可丢弃隔离库")
	}
	runner := MigrationRunner{DB: db, Migrations: DefaultMigrations()}
	if err := runner.Up(ctx, "011"); err != nil {
		t.Fatal(err)
	}
	if err := runner.Verify(ctx, "011"); err != nil {
		t.Fatal(err)
	}
	// 011 只有一份当前稿；升级不推测已丢失的 1 至 6 版，也不批量复制大文档。
	const legacyDoc = `{"design":{"media":[{"name":"原图","src":"data:image/webp;base64,AQ=="}]},"archived":true}`
	if _, err := db.ExecContext(ctx, `INSERT INTO yk_studio_projects (id, owner_id, project_id, revision, updated_ms, document_json)
		VALUES (RANDOM_BYTES(16), 'legacy', 'p', 7, 1234, ?)`, legacyDoc); err != nil {
		t.Fatal(err)
	}
	if err := runner.Up(ctx, "012"); err != nil {
		t.Fatal(err)
	}
	if err := runner.Verify(ctx, "012"); err != nil {
		t.Fatal(err)
	}
	store := NewStudioStore(db)
	checkStudioLegacyRevisions(t, db, store)
	if got, err := store.List(ctx, "Alice"); err != nil || got == nil || len(got) != 0 {
		t.Fatalf("空列表: %+v, %v", got, err)
	}
	type outcome struct {
		record studioproject.Record
		err    error
	}
	for _, expected := range []int64{0, 1} {
		start := make(chan struct{})
		results := make(chan outcome, 2)
		for _, doc := range []string{`{"name":"甲","pages":[1]}`, `{"name":"乙","pages":[2]}`} {
			go func() {
				<-start
				record, err := NewStudioStore(db).Save(ctx, "Alice", "p", expected, json.RawMessage(doc))
				results <- outcome{record, err}
			}()
		}
		close(start)
		winner, loser := <-results, <-results
		if winner.err != nil {
			winner, loser = loser, winner
		}
		if winner.err != nil || !errors.Is(loser.err, studioproject.ErrConflict) {
			t.Fatalf("并发保存 expected=%d: %v / %v", expected, winner.err, loser.err)
		}
		got, err := store.Get(ctx, "Alice", "p")
		if err != nil || got.Revision != expected+1 || got.Updated <= 0 || !reflect.DeepEqual(got, winner.record) {
			t.Fatalf("持久化快照与成功结果不同: %+v, %v", got, err)
		}
		checkStudioRevisionCount(t, db, "Alice", "p", expected+1)
		snapshot, err := store.GetRevision(ctx, "Alice", "p", expected+1)
		if err != nil || !reflect.DeepEqual(snapshot, winner.record) {
			t.Fatalf("并发保存历史丢失: %+v, %v", snapshot, err)
		}
	}

	// 同名项目不能泄漏；文档里的 owner 也不改变服务端身份。
	if _, err := store.Get(ctx, "alice", "p"); !errors.Is(err, studioproject.ErrNotFound) {
		t.Fatalf("跨账号读取: %v", err)
	}
	if _, err := store.ListRevisions(ctx, "alice", "p"); !errors.Is(err, studioproject.ErrNotFound) {
		t.Fatalf("跨账号列出历史: %v", err)
	}
	if _, err := store.GetRevision(ctx, "alice", "p", 1); !errors.Is(err, studioproject.ErrNotFound) {
		t.Fatalf("跨账号读取历史: %v", err)
	}
	if _, err := store.Save(ctx, "alice", "p", 2, json.RawMessage("{}")); !errors.Is(err, studioproject.ErrNotFound) {
		t.Fatalf("跨账号更新: %v", err)
	}
	archived := json.RawMessage(`{"owner":"Alice","archived":true,"pages":[{"id":"home"}],"design":{"schemaVersion":1}}`)
	created, err := store.Save(ctx, "alice", "p", 0, archived)
	if err != nil {
		t.Fatal(err)
	}
	list, err := store.List(ctx, "alice")
	var summary map[string]any
	if err != nil || len(list) != 1 || list[0].ID != created.ID || list[0].Revision != created.Revision ||
		json.Unmarshal(list[0].Document, &summary) != nil || summary["design"] != nil || summary["archived"] != true {
		t.Fatalf("归档项目没有隔离或未保留: %+v, %v", list, err)
	}
	full, err := store.Get(ctx, "alice", "p")
	if err != nil || json.Unmarshal(full.Document, &summary) != nil || summary["design"] == nil {
		t.Fatal("项目详情必须包含完整设计树")
	}
	if _, err := store.Save(ctx, "alice", "p", 1, json.RawMessage(`{"archived":false,"pages":[{"id":"home"}]}`)); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Save(ctx, "alice", "P", 0, json.RawMessage("{}")); err != nil {
		t.Fatal(err)
	}
	list, err = store.List(ctx, "alice")
	if err != nil || len(list) != 2 || list[0].Updated < list[1].Updated || list[0].Updated == list[1].Updated && list[0].ID < list[1].ID {
		t.Fatalf("项目顺序异常: %+v, %v", list, err)
	}
	var restored struct {
		Archived bool                `json:"archived"`
		Pages    []map[string]string `json:"pages"`
	}
	got, err := store.Get(ctx, "alice", "p")
	if err != nil || got.Revision != 2 || json.Unmarshal(got.Document, &restored) != nil || restored.Archived || len(restored.Pages) != 1 || restored.Pages[0]["id"] != "home" {
		t.Fatalf("恢复项目内容不完整: %+v, %v", got, err)
	}
	if old, err := store.GetRevision(ctx, "alice", "p", 1); err != nil || !reflect.DeepEqual(old, created) {
		t.Fatalf("历史快照未隔离同名账号或项目: %+v, %v", old, err)
	}
	if err := runner.Down(ctx, "011"); err != nil {
		t.Fatal(err)
	}
	if err := runner.Verify(ctx, "011"); err != nil {
		t.Fatal(err)
	}
	if current, err := store.Get(ctx, "alice", "p"); err != nil || !reflect.DeepEqual(current, got) {
		t.Fatalf("回退 011 破坏了当前稿: %+v, %v", current, err)
	}
	if err := runner.Up(ctx, "012"); err != nil {
		t.Fatal(err)
	}
	if list, err := store.ListRevisions(ctx, "alice", "p"); err != nil || len(list) != 1 || list[0].Revision != got.Revision {
		t.Fatalf("重新升级后应仅有当前稿: %+v, %v", list, err)
	}
	if err := runner.Down(ctx, "010"); err != nil {
		t.Fatal(err)
	}
	if err := runner.Verify(ctx, "010"); err != nil {
		t.Fatal(err)
	}
}

func checkStudioRevisionCount(t *testing.T, db *sql.DB, owner, id string, want int64) {
	t.Helper()
	var count int64
	err := db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM yk_studio_project_revisions h
		JOIN yk_studio_projects p ON p.id = h.project_key WHERE p.owner_id = ? AND p.project_id = ?`, owner, id).Scan(&count)
	if err != nil || count != want {
		t.Fatalf("历史表行数 %d，预期 %d: %v", count, want, err)
	}
}

func checkStudioLegacyRevisions(t *testing.T, db *sql.DB, store studioproject.VersionedStore) {
	t.Helper()
	ctx := t.Context()
	old, err := store.GetRevision(ctx, "legacy", "p", 7)
	if err != nil || old.Updated != 1234 || !strings.Contains(string(old.Document), "data:image/webp;base64,AQ==") {
		t.Fatalf("旧稿未能读取: %+v, %v", old, err)
	}
	if list, err := store.ListRevisions(ctx, "legacy", "p"); err != nil || !reflect.DeepEqual(list, []studioproject.Revision{{Revision: 7, Updated: 1234}}) {
		t.Fatalf("旧稿列表: %+v, %v", list, err)
	}
	if _, err := store.Save(ctx, "legacy", "p", 6, json.RawMessage("{}")); !errors.Is(err, studioproject.ErrConflict) {
		t.Fatalf("过期修订应冲突: %v", err)
	}
	checkStudioRevisionCount(t, db, "legacy", "p", 0)

	// 在隔离库预置冲突行，让历史写入失败。项目更新与首次补录必须一起回滚，且不能误报客户端冲突。
	if _, err := db.ExecContext(ctx, `INSERT INTO yk_studio_project_revisions (id, project_key, revision, updated_ms, document_json)
		SELECT RANDOM_BYTES(16), id, 8, 2345, '{}' FROM yk_studio_projects WHERE owner_id = 'legacy' AND project_id = 'p'`); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Save(ctx, "legacy", "p", 7, json.RawMessage("{}")); err == nil || errors.Is(err, studioproject.ErrConflict) {
		t.Fatalf("快照失败未作为内部错误处理: %v", err)
	}
	checkStudioRevisionCount(t, db, "legacy", "p", 1)
	if current, err := store.Get(ctx, "legacy", "p"); err != nil || !reflect.DeepEqual(current, old) {
		t.Fatalf("历史写入失败后当前稿发生变化: %+v, %v", current, err)
	}
	if _, err := db.ExecContext(ctx, `DELETE h FROM yk_studio_project_revisions h JOIN yk_studio_projects p ON p.id = h.project_key
		WHERE p.owner_id = 'legacy' AND p.project_id = 'p' AND h.revision = 8`); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Save(ctx, "legacy", "p", 7, json.RawMessage("{}")); err != nil {
		t.Fatal(err)
	}
	snapshot, err := store.GetRevision(ctx, "legacy", "p", 7)
	if err != nil || !reflect.DeepEqual(snapshot, old) {
		t.Fatalf("首次更新遗失原稿或图片: %+v, %v", snapshot, err)
	}
	if _, err := store.Save(ctx, "legacy", "p", 8, snapshot.Document); err != nil {
		t.Fatal(err)
	}
	const latest = 9 + studioRevisionLimit - 1
	for expected := int64(9); expected < latest; expected++ {
		doc := json.RawMessage(fmt.Sprintf(`{"number":%d}`, expected))
		if _, err := store.Save(ctx, "legacy", "p", expected, doc); err != nil {
			t.Fatal(err)
		}
	}
	checkStudioRevisionCount(t, db, "legacy", "p", studioRevisionLimit)
	list, err := store.ListRevisions(ctx, "legacy", "p")
	if err != nil || len(list) != studioRevisionLimit {
		t.Fatalf("历史数量不符: %+v, %v", list, err)
	}
	for i, r := range list {
		if r.Revision != latest-int64(i) || r.Updated <= 0 {
			t.Fatalf("历史排序或内容错误: %+v", list)
		}
	}
	if _, err := store.GetRevision(ctx, "legacy", "p", 8); !errors.Is(err, studioproject.ErrNotFound) {
		t.Fatalf("淘汰后仍能读取历史: %v", err)
	}
	if restored, err := store.GetRevision(ctx, "legacy", "p", 9); err != nil || !reflect.DeepEqual(restored.Document, old.Document) {
		t.Fatalf("恢复版本未保留原图: %+v, %v", restored, err)
	}
}
