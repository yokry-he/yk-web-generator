package storage

import (
	"encoding/json"
	"errors"
	"testing"
	"time"

	"yk-web-generator/backend/internal/builderapp"
)

// 使用独占的可丢弃仓储测试库，先在 006 创建已有草稿和版本，再覆盖实际升级与降级。
func TestMySQLBuilderPublicationUpgradeAndRollback(t *testing.T) {
	ctx := t.Context()
	db := builderIntegrationDB(t)
	runner := MigrationRunner{DB: db, Migrations: DefaultMigrations()}
	if err := runner.Down(ctx, "006"); err != nil {
		t.Fatal(err)
	}
	if err := runner.Up(ctx, "006"); err != nil {
		t.Fatal(err)
	}
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	stored := createIntegrationDocument(t, transactions, "published")
	document := stored.Document
	saveVersion := func(id, title string, number uint64) builderapp.VersionSummary {
		t.Helper()
		document.Pages[0].Title = title
		payload, err := json.Marshal(document)
		if err != nil {
			t.Fatal(err)
		}
		version := builderapp.StoredVersion{
			VersionSummary: builderapp.VersionSummary{
				ID: id, DocumentID: document.ID, VersionNumber: number,
				SchemaVersion: document.SchemaVersion, SourceRevision: uint64(document.Revision),
				ContentSHA256: snapshotDigest(payload), CreatedAt: stored.CreatedAt.Add(time.Duration(number) * time.Second),
			},
			DocumentJSON: payload,
		}
		if err := transactions.WithinTransaction(ctx, func(s builderapp.Store) error { return s.CreateVersion(ctx, version) }); err != nil {
			t.Fatal(err)
		}
		return version.VersionSummary
	}
	first := saveVersion("bver_public_first", "旧版", 1)
	if err := runner.Up(ctx, "007"); err != nil {
		t.Fatal(err)
	}
	if err := runner.Verify(ctx, "007"); err != nil {
		t.Fatal(err)
	}
	// 修改隔离库的主题索引并立即恢复，以证明新的启动门禁仍检查 006 的结构。
	if _, err := db.ExecContext(ctx, "ALTER TABLE themes RENAME INDEX ix_themes_owner TO missing_owner_007"); err != nil {
		t.Fatal(err)
	}
	verifyErr := runner.Verify(ctx, "007")
	if _, err := db.ExecContext(ctx, "ALTER TABLE themes RENAME INDEX missing_owner_007 TO ix_themes_owner"); err != nil {
		t.Fatal(err)
	}
	if !errors.Is(verifyErr, ErrMigrationSchemaMismatch) {
		t.Fatalf("007 未识别 006 主题索引漂移：%v", verifyErr)
	}
	read := transactions.ReadStore()
	if _, err := read.GetPublication(ctx, document.ID); !errors.Is(err, builderapp.ErrNotFound) {
		t.Fatalf("升级后已有草稿及其版本应保持未发布，实际错误 %v", err)
	}
	publish := func(v builderapp.VersionSummary) error {
		return transactions.WithinTransaction(ctx, func(s builderapp.Store) error { return s.SetPublication(ctx, document.ID, v) })
	}
	assertOnline := func(v builderapp.VersionSummary) {
		t.Helper()
		got, err := read.GetPublication(ctx, document.ID)
		if err != nil || got.VersionID != v.ID || got.VersionNumber != v.VersionNumber {
			t.Fatalf("公开版本为 %+v，期望 %s/v%d，错误 %v", got, v.ID, v.VersionNumber, err)
		}
	}
	if err := publish(first); err != nil {
		t.Fatal(err)
	}
	second := saveVersion("bver_public_second", "新版", 2)
	assertOnline(first)
	rollback := errors.New("中止本次发布事务")
	err := transactions.WithinTransaction(ctx, func(s builderapp.Store) error {
		if err := s.SetPublication(ctx, document.ID, second); err != nil {
			return err
		}
		got, err := s.GetPublication(ctx, document.ID)
		if err != nil || got.VersionID != second.ID {
			t.Fatalf("事务内应读到刚设置的版本，实际 %+v，错误 %v", got, err)
		}
		assertOnline(first)
		return rollback
	})
	if !errors.Is(err, rollback) {
		t.Fatal(err)
	}
	assertOnline(first)
	if err := publish(second); err != nil {
		t.Fatal(err)
	}
	if err := publish(second); err != nil {
		t.Fatalf("重复发布同一版本应成功：%v", err)
	}
	assertOnline(second)
	wrong := first
	wrong.ID = second.ID
	if err := publish(wrong); err == nil {
		t.Fatal("版本号和版本 ID 不匹配时仍更改了指针")
	}
	assertOnline(second)
	other := createIntegrationDocument(t, transactions, "unpublished")
	if _, err := db.ExecContext(ctx, "INSERT INTO yk_builder_publications (id, version_number) VALUES (?, ?)", other.Document.ID, second.VersionNumber); err == nil {
		t.Fatal("数据库接受了其他文档的版本号")
	}
	if err := runner.Down(ctx, "006"); err != nil {
		t.Fatal(err)
	}
	if err := runner.Verify(ctx, "006"); err != nil {
		t.Fatal(err)
	}
	if _, err := read.GetDocument(ctx, document.ID); err != nil {
		t.Fatalf("回滚丢失草稿：%v", err)
	}
	for _, v := range []builderapp.VersionSummary{first, second} {
		if _, err := read.GetVersion(ctx, document.ID, v.ID); err != nil {
			t.Fatalf("回滚丢失版本 %s：%v", v.ID, err)
		}
	}
	if err := runner.Up(ctx, "007"); err != nil {
		t.Fatal(err)
	}
	if _, err := read.GetPublication(ctx, document.ID); !errors.Is(err, builderapp.ErrNotFound) {
		t.Fatalf("重新升级后不得自动选定版本：%v", err)
	}
}
