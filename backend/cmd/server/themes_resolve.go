package main

import (
	"context"
	"net/http"
	"strings"
	"sync"

	"yk-web-generator/backend/internal/generator"
	"yk-web-generator/backend/internal/storage"
)

// Theme Studio P0-2 生成链路接入（方案第 5 节）：ProjectRequest.ThemeIDs 中
// 能在 ThemeStore 命中的 id 在 API 边界解析为完整 generator.ThemeOption
// （tokens 拍平成 v1 键，TokensV2 保留原文供 writer 输出增量键）。
// generator 保持纯函数，不感知存储；查不到或不可见的 id 不报错，
// 由 generator 回退到内置 catalog / 默认主题。

var (
	themeStoreMu          sync.Mutex
	themeStoreForGenerate storage.ThemeStore
)

// currentThemeStore 返回生成链路可用的主题存储；未配置（本地开发、
// persistence 关闭）时返回 nil，解析整体回退到内置 catalog。
func currentThemeStore() storage.ThemeStore {
	themeStoreMu.Lock()
	defer themeStoreMu.Unlock()
	return themeStoreForGenerate
}

// setThemeStoreForGenerate 在 openBuilderPersistence 装配主题存储；
// 测试用同名语义注入内存实现。
func setThemeStoreForGenerate(store storage.ThemeStore) func() {
	themeStoreMu.Lock()
	previous := themeStoreForGenerate
	themeStoreForGenerate = store
	themeStoreMu.Unlock()
	return func() {
		themeStoreMu.Lock()
		themeStoreForGenerate = previous
		themeStoreMu.Unlock()
	}
}

// resolveProjectThemes 把 ThemeIDs 解析为 generator.ThemeOption，保持请求内
// id 顺序并去重。可见性与主题读 API 一致：public 全员可用，private 仅属主；
// 他人 private 主题按“查不到”静默跳过，避免泄露存在性。
func resolveProjectThemes(ctx context.Context, store storage.ThemeStore, actorID string, ids []string) []generator.ThemeOption {
	if store == nil || len(ids) == 0 {
		return nil
	}
	seen := map[string]bool{}
	resolved := make([]generator.ThemeOption, 0, len(ids))
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		theme, err := store.Get(ctx, id)
		if err != nil {
			continue
		}
		if theme.Visibility != "public" && theme.OwnerID != actorID {
			continue
		}
		flat, err := generator.FlattenThemeV2Tokens(theme.Tokens)
		if err != nil {
			continue
		}
		resolved = append(resolved, generator.ThemeOption{
			ID:                 theme.ID,
			Label:              theme.Name,
			Description:        theme.Description,
			Mode:               theme.Mode,
			Type:               theme.Type,
			SeedColor:          theme.SeedColor,
			ComponentLibraries: append([]string(nil), theme.ComponentLibraries...),
			Tags:               append([]string(nil), theme.Tags...),
			Tokens:             flat,
			TokensV2:           theme.Tokens,
		})
	}
	return resolved
}

// generateWithResolvedThemes 是三个生成入口（generate/package/write）共用的
// 编排：解析 DB 主题后调用 generator 纯函数。请求未登录时 actorID 为空，
// 只有 public 主题可解析，行为与主题读 API 对齐。
func generateWithResolvedThemes(r *http.Request, req generator.ProjectRequest) (generator.Blueprint, error) {
	actor, _ := optionalPlatformSession(r)
	resolved := resolveProjectThemes(r.Context(), currentThemeStore(), actor.UserID, req.ThemeIDs)
	return generator.GenerateWithResolvedThemes(req, resolved)
}
