package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/go-sql-driver/mysql"

	"yk-web-generator/backend/internal/generator"
)

// Theme Studio 集成测试只运行在 YK_AUTH_TEST_MYSQL_DSN 指向的隔离 MySQL 测试库
// （库名必须是 yk_test_auth_<suffix>），绝不触碰开发/主库。迁移 006 由测试自身
// 通过 MigrationRunner 幂等应用与验收，重复执行安全。

func openThemeIntegrationDB(t *testing.T) *sql.DB {
	t.Helper()
	dsn := os.Getenv("YK_AUTH_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("YK_AUTH_TEST_MYSQL_DSN is not configured; refusing to use a development database")
	}
	parsed, err := mysql.ParseDSN(dsn)
	if err != nil {
		t.Fatal("YK_AUTH_TEST_MYSQL_DSN is invalid")
	}
	if !strings.HasPrefix(strings.ToLower(parsed.DBName), "yk_test_auth_") || len(parsed.DBName) == len("yk_test_auth_") {
		t.Fatal("YK_AUTH_TEST_MYSQL_DSN database must use the yk_test_auth_<suffix> prefix")
	}
	if !parsed.MultiStatements || !parsed.ParseTime {
		t.Fatal("YK_AUTH_TEST_MYSQL_DSN must enable multiStatements=true and parseTime=true for migration 006 and DATETIME round-trip")
	}
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	ctx := context.Background()
	if err := db.PingContext(ctx); err != nil {
		t.Fatal(err)
	}
	// Up 幂等：006 已应用时只校验台账；Verify 再从 information_schema 严格验收结构。
	runner := MigrationRunner{DB: db, Migrations: DefaultMigrations()}
	if err := runner.Up(ctx, themeStudioMigrationVersionForTest); err != nil {
		t.Fatalf("apply theme studio migration: %v", err)
	}
	if err := runner.Verify(ctx, themeStudioMigrationVersionForTest); err != nil {
		t.Fatalf("verify theme studio migration schema: %v", err)
	}
	return db
}

const themeStudioMigrationVersionForTest = "006"

var themeIntegrationTokens = json.RawMessage(`{
  "schema": "theme/v2",
  "color": {"primary": {"500": "#2563eb", "600": "#1d4ed8"}, "neutral": {}, "semantic": {"success": "#16a34a"}},
  "semantic": {"light": {
    "bg": "#f4f8fc", "surface": "#ffffff", "ink": "#172233", "muted": "#637184",
    "line": "#d5dfec", "accent": "#2563eb", "accent2": "#1d4ed8", "focus": "#1d4ed8",
    "danger": "#b42318", "radius": "8px", "shadow": "0 18px 50px rgb(24 33 29 / 10%)",
    "fontBody": "Inter, ui-sans-serif, system-ui, sans-serif"
  }},
  "typography": {"fontBody": "Inter", "fontDisplay": "Inter", "scaleRatio": 1.25}
}`)

func themeIntegrationFixture(suffix string) Theme {
	return Theme{
		ID: "theme-it-" + suffix, OwnerID: "theme-it-user-" + suffix,
		Name: "Integration Theme", Description: "theme store integration fixture",
		Mode: "light", Visibility: "private", Type: "custom",
		Tags: []string{"integration", "test"}, Tokens: themeIntegrationTokens,
		ComponentLibraries: []string{"naive-ui"}, SeedColor: "#2563eb",
	}
}

func TestThemeStoreMySQLRoundTripOnPreapplied006(t *testing.T) {
	db := openThemeIntegrationDB(t)
	store, err := NewMySQLThemeStore(db)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	suffix := fmt.Sprintf("%d", time.Now().UTC().UnixNano())
	fixture := themeIntegrationFixture(suffix)
	// 无论中途成败都清理夹具行，保证测试库可重复执行。
	t.Cleanup(func() {
		_, _ = db.ExecContext(ctx, "DELETE FROM theme_versions WHERE theme_id = ?", fixture.ID)
		_, _ = db.ExecContext(ctx, "DELETE FROM themes WHERE id = ?", fixture.ID)
	})

	created, err := store.Create(ctx, fixture)
	if err != nil {
		t.Fatalf("create theme: %v", err)
	}
	if created.Version != 1 || created.CreatedAt.IsZero() || created.UpdatedAt.IsZero() {
		t.Fatalf("unexpected created metadata: %+v", created)
	}

	loaded, err := store.Get(ctx, fixture.ID)
	if err != nil {
		t.Fatalf("get theme: %v", err)
	}
	if loaded.Name != fixture.Name || loaded.OwnerID != fixture.OwnerID || loaded.Mode != "light" || loaded.Visibility != "private" || loaded.Type != "custom" || loaded.SeedColor != "#2563eb" {
		t.Fatalf("round-trip scalar mismatch: %+v", loaded)
	}
	if strings.Join(loaded.Tags, ",") != "integration,test" || strings.Join(loaded.ComponentLibraries, ",") != "naive-ui" {
		t.Fatalf("round-trip json slice mismatch: tags=%v libraries=%v", loaded.Tags, loaded.ComponentLibraries)
	}
	assertThemeTokensEqual(t, loaded.Tokens, themeIntegrationTokens)

	// 创建即写入 version 1 快照。
	versions, err := store.ListVersions(ctx, fixture.ID)
	if err != nil {
		t.Fatalf("list versions after create: %v", err)
	}
	if len(versions) != 1 || versions[0].Version != 1 || versions[0].CreatedBy != fixture.OwnerID {
		t.Fatalf("unexpected versions after create: %+v", versions)
	}

	// 列表作用域：mine 只含本人；all 对他人只暴露 public。
	mine, err := store.List(ctx, ThemeFilter{OwnerID: fixture.OwnerID, Scope: ThemeScopeMine})
	if err != nil || !themeListContains(mine, fixture.ID) {
		t.Fatalf("mine list=%+v err=%v", mine, err)
	}
	other, err := store.List(ctx, ThemeFilter{OwnerID: "theme-it-stranger-" + suffix, Scope: ThemeScopeAll})
	if err != nil {
		t.Fatalf("all list for stranger: %v", err)
	}
	if themeListContains(other, fixture.ID) {
		t.Fatal("private theme leaked to another owner via scope=all")
	}

	// 乐观锁：正确 version 更新成功并递增、写快照；过期 version 明确冲突。
	loaded.Name = "Integration Theme v2"
	loaded.Visibility = "public"
	updated, err := store.Update(ctx, loaded, "theme-it-editor-"+suffix)
	if err != nil {
		t.Fatalf("update theme: %v", err)
	}
	if updated.Version != 2 {
		t.Fatalf("expected version 2, got %+v", updated)
	}
	versions, err = store.ListVersions(ctx, fixture.ID)
	if err != nil {
		t.Fatalf("list versions after update: %v", err)
	}
	if len(versions) != 2 || versions[0].Version != 2 || versions[0].CreatedBy != "theme-it-editor-"+suffix || versions[1].Version != 1 {
		t.Fatalf("unexpected versions after update: %+v", versions)
	}

	stale := updated
	stale.Version = 1
	stale.Name = "stale write"
	if _, err := store.Update(ctx, stale, fixture.OwnerID); !errors.Is(err, ErrThemeVersionConflict) {
		t.Fatalf("stale update must conflict, got %v", err)
	}
	if _, err := store.Update(ctx, Theme{ID: "theme-it-missing-" + suffix, Version: 1}, "nobody"); !errors.Is(err, ErrThemeNotFound) {
		t.Fatalf("update of missing theme must be not found, got %v", err)
	}
	if err := store.AppendVersion(ctx, ThemeVersion{ThemeID: fixture.ID, Version: 2, Tokens: themeIntegrationTokens, CreatedBy: fixture.OwnerID}); !errors.Is(err, ErrThemeVersionConflict) {
		t.Fatalf("duplicate (theme_id, version) append must conflict, got %v", err)
	}

	if err := store.Delete(ctx, fixture.ID); err != nil {
		t.Fatalf("delete theme: %v", err)
	}
	if _, err := store.Get(ctx, fixture.ID); !errors.Is(err, ErrThemeNotFound) {
		t.Fatalf("deleted theme must be not found, got %v", err)
	}
	versions, err = store.ListVersions(ctx, fixture.ID)
	if err != nil || len(versions) != 0 {
		t.Fatalf("delete must clean versions, versions=%+v err=%v", versions, err)
	}
	if err := store.Delete(ctx, fixture.ID); !errors.Is(err, ErrThemeNotFound) {
		t.Fatalf("second delete must be not found, got %v", err)
	}
}

func TestEnsureBuiltInThemesIdempotentOnMySQL(t *testing.T) {
	db := openThemeIntegrationDB(t)
	ctx := context.Background()

	for run := 1; run <= 2; run++ {
		if err := EnsureBuiltInThemes(ctx, db); err != nil {
			t.Fatalf("seed run %d: %v", run, err)
		}
	}
	rows, err := db.QueryContext(ctx, "SELECT id, owner_id, visibility, type, version, tokens FROM themes WHERE type = 'built-in' ORDER BY id")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	ids := []string{}
	for rows.Next() {
		var id, owner, visibility, themeType string
		var version int
		var tokens []byte
		if err := rows.Scan(&id, &owner, &visibility, &themeType, &version, &tokens); err != nil {
			t.Fatal(err)
		}
		if owner != "system" || visibility != "public" || themeType != "built-in" || version != 1 {
			t.Fatalf("built-in theme %s metadata mismatch: owner=%s visibility=%s type=%s version=%d", id, owner, visibility, themeType, version)
		}
		warnings, err := generator.ValidateThemeV2Document(tokens)
		if err != nil || len(warnings) != 0 {
			t.Fatalf("built-in theme %s tokens invalid: warnings=%v err=%v", id, warnings, err)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	want := []string{"mist", "rose", "sage", "sand", "sky"}
	if strings.Join(ids, ",") != strings.Join(want, ",") {
		t.Fatalf("built-in themes=%v want=%v", ids, want)
	}
}

func themeListContains(themes []Theme, id string) bool {
	for _, theme := range themes {
		if theme.ID == id {
			return true
		}
	}
	return false
}

func assertThemeTokensEqual(t *testing.T, got, want json.RawMessage) {
	t.Helper()
	var gotDoc, wantDoc map[string]any
	if err := json.Unmarshal(got, &gotDoc); err != nil {
		t.Fatalf("stored tokens are not an object: %v", err)
	}
	if err := json.Unmarshal(want, &wantDoc); err != nil {
		t.Fatalf("fixture tokens are not an object: %v", err)
	}
	gotCanonical, _ := json.Marshal(gotDoc)
	wantCanonical, _ := json.Marshal(wantDoc)
	if string(gotCanonical) != string(wantCanonical) {
		t.Fatalf("tokens round-trip mismatch:\ngot:  %s\nwant: %s", gotCanonical, wantCanonical)
	}
}
