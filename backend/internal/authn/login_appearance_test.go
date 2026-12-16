package authn

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

// 对照随前端构建验收的清单，防止任一端增加、移除或重排主题后另一端静默漂移。
func TestLoginAppearanceCatalogMatchesShippedAssets(t *testing.T) {
	raw, err := os.ReadFile("../../../frontend/public/auth-brand/v1/manifest.json")
	if err != nil {
		t.Fatal(err)
	}
	var manifest struct {
		Assets []struct {
			ID string `json:"id"`
		} `json:"assets"`
	}
	if err := json.Unmarshal(raw, &manifest); err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, asset := range manifest.Assets {
		ids = append(ids, asset.ID)
	}
	defaults := DefaultLoginAppearance()
	if !defaults.ValidFor(defaults) || !slices.Equal(defaults.EnabledIDs, ids) || defaults.Revision != 0 {
		t.Fatalf("内置快照与交付资源不一致，配置 %+v，资源 %v", defaults, ids)
	}
}

func TestDevelopmentCatalogCanEnableNewThemeWithoutRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "themes.json")
	t.Setenv("YK_DEV_LOGIN_CATALOG", path)
	initial := DefaultLoginAppearance()
	catalog, err := CurrentLoginCatalog()
	if err != nil || !slices.Equal(initial.EnabledIDs, catalog.EnabledIDs) {
		t.Fatalf("开发快照生成前应可登录: %v", err)
	}
	newID := "login-dev-only"
	data, err := json.Marshal(map[string]any{
		"defaultId": initial.DefaultID,
		"themes":    []map[string]string{{"id": initial.DefaultID}, {"id": newID}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	catalog, err = CurrentLoginCatalog()
	if err != nil {
		t.Fatal(err)
	}
	draft := LoginAppearance{EnabledIDs: []string{newID}, DefaultID: newID}
	if !draft.ValidFor(catalog) || slices.Contains(InitialLoginAppearance(catalog).EnabledIDs, newID) {
		t.Fatal("新增的开发主题应可发布，首次应用之前应处于停用状态")
	}
	if err := os.WriteFile(path, []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := CurrentLoginCatalog(); err == nil {
		t.Fatal("开发目录损坏时应拒绝读取")
	}
	t.Setenv("YK_DEV_LOGIN_CATALOG", "")
	catalog, err = CurrentLoginCatalog()
	if err != nil || draft.ValidFor(catalog) {
		t.Fatal("正式运行模式应使用内置目录")
	}
}
