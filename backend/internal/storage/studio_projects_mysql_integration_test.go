package storage

import (
	"encoding/json"
	"errors"
	"reflect"
	"testing"

	"yk-web-generator/backend/internal/studioproject"
)

// 仅复用显式授权的可丢弃 Builder 测试库。011 必须由本测试创建，不能降级已有项目表。
func TestMySQLStudioProjects(t *testing.T) {
	db := builderIntegrationDB(t)
	ctx := t.Context()
	var existing int
	if err := db.QueryRowContext(ctx, "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'yk_studio_projects'").Scan(&existing); err != nil {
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
	store := NewStudioStore(db)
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
	}

	// 同名项目不能泄漏；文档里的 owner 也不改变服务端身份。
	if _, err := store.Get(ctx, "alice", "p"); !errors.Is(err, studioproject.ErrNotFound) {
		t.Fatalf("跨账号读取: %v", err)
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
	if err := runner.Down(ctx, "010"); err != nil {
		t.Fatal(err)
	}
	if err := runner.Verify(ctx, "010"); err != nil {
		t.Fatal(err)
	}
}
