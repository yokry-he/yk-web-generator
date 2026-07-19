package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"yk-web-generator/backend/internal/authn"
	"yk-web-generator/backend/internal/generator"
	"yk-web-generator/backend/internal/storage"
)

// Theme Studio P0-1 REST API（docs/theme-studio-p0-plan.md 第 4 节）。
// 路由在 newServerHTTPHandler 注册，统一经过 requireApplicationSession（Cookie + CSRF），
// 读操作要求 theme.read，变更操作要求 theme.write。

type themeAPI struct {
	store storage.ThemeStore
}

type themeResponse struct {
	ID                 string          `json:"id"`
	OwnerID            string          `json:"ownerId"`
	Name               string          `json:"name"`
	Description        string          `json:"description"`
	Mode               string          `json:"mode"`
	Visibility         string          `json:"visibility"`
	Type               string          `json:"type"`
	Tags               []string        `json:"tags"`
	Tokens             json.RawMessage `json:"tokens"`
	ComponentLibraries []string        `json:"componentLibraries"`
	SeedColor          string          `json:"seedColor"`
	Version            int             `json:"version"`
	ParentID           string          `json:"parentId,omitempty"`
	CreatedAt          time.Time       `json:"createdAt"`
	UpdatedAt          time.Time       `json:"updatedAt"`
	Warnings           []string        `json:"warnings,omitempty"`
}

type themeVersionResponse struct {
	ID        string          `json:"id"`
	ThemeID   string          `json:"themeId"`
	Version   int             `json:"version"`
	Tokens    json.RawMessage `json:"tokens"`
	CreatedBy string          `json:"createdBy"`
	CreatedAt time.Time       `json:"createdAt"`
}

type themeExportResponse struct {
	ID       string `json:"id"`
	Target   string `json:"target"`
	FileName string `json:"fileName"`
	Content  string `json:"content"`
}

type themeCreateRequest struct {
	Name               string          `json:"name"`
	Description        string          `json:"description"`
	Mode               string          `json:"mode"`
	Visibility         string          `json:"visibility"`
	Tags               []string        `json:"tags"`
	Tokens             json.RawMessage `json:"tokens"`
	ComponentLibraries []string        `json:"componentLibraries"`
	SeedColor          string          `json:"seedColor"`
	ParentID           string          `json:"parentId"`
}

type themePatchRequest struct {
	Name               *string         `json:"name"`
	Description        *string         `json:"description"`
	Mode               *string         `json:"mode"`
	Visibility         *string         `json:"visibility"`
	Tags               *[]string       `json:"tags"`
	Tokens             json.RawMessage `json:"tokens"`
	ComponentLibraries *[]string       `json:"componentLibraries"`
	SeedColor          *string         `json:"seedColor"`
	Version            *int            `json:"version"`
}

var themeExportTargets = map[string]bool{
	"css": true, "ts": true, "naive-ui": true, "element-plus": true,
	"arco-vue": true, "tdesign-vue": true, "ant-design-vue": true,
}

func themeResponseFromStore(theme storage.Theme, warnings []string) themeResponse {
	return themeResponse{
		ID: theme.ID, OwnerID: theme.OwnerID, Name: theme.Name, Description: theme.Description,
		Mode: theme.Mode, Visibility: theme.Visibility, Type: theme.Type,
		Tags: theme.Tags, Tokens: theme.Tokens, ComponentLibraries: theme.ComponentLibraries,
		SeedColor: theme.SeedColor, Version: theme.Version, ParentID: theme.ParentID,
		CreatedAt: theme.CreatedAt, UpdatedAt: theme.UpdatedAt, Warnings: warnings,
	}
}

func (api themeAPI) requireStore(w http.ResponseWriter) bool {
	if api.store == nil {
		writeError(w, http.StatusServiceUnavailable, "theme_store_unavailable", "Theme persistence is not configured.")
		return false
	}
	return true
}

func (api themeAPI) handleList(w http.ResponseWriter, r *http.Request) {
	actor, ok := requirePlatformSession(w, r, "theme.read")
	if !ok || !api.requireStore(w) {
		return
	}
	scope := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("scope")))
	switch scope {
	case "", storage.ThemeScopeAll:
		scope = storage.ThemeScopeAll
	case storage.ThemeScopeMine, storage.ThemeScopeBuiltin:
	default:
		writeError(w, http.StatusBadRequest, "invalid_scope", "scope must be one of all, mine, builtin.")
		return
	}
	themes, err := api.store.List(r.Context(), storage.ThemeFilter{OwnerID: actor.UserID, Scope: scope})
	if err != nil {
		writeThemeStoreError(w, err)
		return
	}
	response := make([]themeResponse, 0, len(themes))
	for _, theme := range themes {
		response = append(response, themeResponseFromStore(theme, nil))
	}
	writeJSON(w, http.StatusOK, response)
}

func (api themeAPI) handleCreate(w http.ResponseWriter, r *http.Request) {
	actor, ok := requirePlatformSession(w, r, "theme.write")
	if !ok || !api.requireStore(w) {
		return
	}
	var req themeCreateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", "Request body must be valid JSON.")
		return
	}

	theme := storage.Theme{
		OwnerID:    actor.UserID,
		Name:       strings.TrimSpace(req.Name),
		Mode:       "light",
		Visibility: "private",
		Type:       "custom",
		Version:    1,
	}
	// 克隆入口：parentId 指向内置或可读主题时继承其 tokens 与展示元数据，
	// 新副本始终是调用者本人的 custom/private 主题。
	if parentID := strings.TrimSpace(req.ParentID); parentID != "" {
		parent, found := api.readableTheme(w, r, actor, parentID)
		if !found {
			return
		}
		theme.ParentID = parent.ID
		theme.Name = parent.Name + " copy"
		theme.Description = parent.Description
		theme.Mode = parent.Mode
		theme.Tags = parent.Tags
		theme.Tokens = parent.Tokens
		theme.ComponentLibraries = parent.ComponentLibraries
		theme.SeedColor = parent.SeedColor
	}
	if req.Name != "" {
		theme.Name = strings.TrimSpace(req.Name)
	}
	if req.Description != "" {
		theme.Description = strings.TrimSpace(req.Description)
	}
	if req.Mode != "" {
		theme.Mode = strings.ToLower(strings.TrimSpace(req.Mode))
	}
	if req.Visibility != "" {
		theme.Visibility = strings.ToLower(strings.TrimSpace(req.Visibility))
	}
	if req.Tags != nil {
		theme.Tags = req.Tags
	}
	if raw := trimRawJSON(req.Tokens); raw != nil {
		theme.Tokens = raw
	}
	if req.ComponentLibraries != nil {
		theme.ComponentLibraries = req.ComponentLibraries
	}
	if req.SeedColor != "" {
		theme.SeedColor = strings.TrimSpace(req.SeedColor)
	}

	warnings, valid := validateThemePayload(w, theme)
	if !valid {
		return
	}
	theme.ID = generator.NewThemeID()
	created, err := api.store.Create(r.Context(), theme)
	if err != nil {
		writeThemeStoreError(w, err)
		return
	}
	recordRequestAudit(r, "themes.create", "theme", created.ID, "success", map[string]string{
		"name": created.Name, "parentId": created.ParentID,
	})
	writeJSON(w, http.StatusCreated, themeResponseFromStore(created, warnings))
}

func (api themeAPI) handleGet(w http.ResponseWriter, r *http.Request) {
	actor, ok := requirePlatformSession(w, r, "theme.read")
	if !ok || !api.requireStore(w) {
		return
	}
	theme, found := api.readableTheme(w, r, actor, r.PathValue("id"))
	if !found {
		return
	}
	writeJSON(w, http.StatusOK, themeResponseFromStore(theme, nil))
}

func (api themeAPI) handlePatch(w http.ResponseWriter, r *http.Request) {
	actor, ok := requirePlatformSession(w, r, "theme.write")
	if !ok || !api.requireStore(w) {
		return
	}
	theme, found := api.loadTheme(w, r, r.PathValue("id"))
	if !found {
		return
	}
	if !writableTheme(w, theme, actor.UserID) {
		return
	}

	var req themePatchRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", "Request body must be valid JSON.")
		return
	}
	expectedVersion, ok := patchExpectedVersion(w, r, req.Version)
	if !ok {
		return
	}

	if req.Name != nil {
		theme.Name = strings.TrimSpace(*req.Name)
	}
	if req.Description != nil {
		theme.Description = strings.TrimSpace(*req.Description)
	}
	if req.Mode != nil {
		theme.Mode = strings.ToLower(strings.TrimSpace(*req.Mode))
	}
	if req.Visibility != nil {
		theme.Visibility = strings.ToLower(strings.TrimSpace(*req.Visibility))
	}
	if req.Tags != nil {
		theme.Tags = *req.Tags
	}
	if raw := trimRawJSON(req.Tokens); raw != nil {
		theme.Tokens = raw
	}
	if req.ComponentLibraries != nil {
		theme.ComponentLibraries = *req.ComponentLibraries
	}
	if req.SeedColor != nil {
		theme.SeedColor = strings.TrimSpace(*req.SeedColor)
	}

	warnings, valid := validateThemePayload(w, theme)
	if !valid {
		return
	}
	theme.Version = expectedVersion
	updated, err := api.store.Update(r.Context(), theme, actor.UserID)
	if err != nil {
		writeThemeStoreError(w, err)
		return
	}
	recordRequestAudit(r, "themes.update", "theme", updated.ID, "success", map[string]string{
		"name": updated.Name, "version": strconv.Itoa(updated.Version),
	})
	writeJSON(w, http.StatusOK, themeResponseFromStore(updated, warnings))
}

func (api themeAPI) handleDelete(w http.ResponseWriter, r *http.Request) {
	actor, ok := requirePlatformSession(w, r, "theme.write")
	if !ok || !api.requireStore(w) {
		return
	}
	theme, found := api.loadTheme(w, r, r.PathValue("id"))
	if !found {
		return
	}
	if !writableTheme(w, theme, actor.UserID) {
		return
	}
	if err := api.store.Delete(r.Context(), theme.ID); err != nil {
		writeThemeStoreError(w, err)
		return
	}
	recordRequestAudit(r, "themes.delete", "theme", theme.ID, "success", map[string]string{"name": theme.Name})
	w.WriteHeader(http.StatusNoContent)
}

// handleExport 把 theme/v2 文档拍平为 v1 键后复用 generator 现有 writer 输出，
// 不改变任何既有 v1 调用方行为。
func (api themeAPI) handleExport(w http.ResponseWriter, r *http.Request) {
	actor, ok := requirePlatformSession(w, r, "theme.read")
	if !ok || !api.requireStore(w) {
		return
	}
	theme, found := api.readableTheme(w, r, actor, r.PathValue("id"))
	if !found {
		return
	}
	target := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("target")))
	if !themeExportTargets[target] {
		writeError(w, http.StatusBadRequest, "invalid_target", "target must be one of css, ts, naive-ui, element-plus, arco-vue, tdesign-vue, ant-design-vue.")
		return
	}
	flat, err := generator.FlattenThemeV2Tokens(theme.Tokens)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "theme_export_failed", "Stored theme tokens could not be flattened.")
		return
	}
	option := generator.ThemeOption{
		ID: theme.ID, Label: theme.Name, Mode: theme.Mode, Type: theme.Type,
		SeedColor: theme.SeedColor, ComponentLibraries: theme.ComponentLibraries, Tokens: flat,
	}
	response := themeExportResponse{ID: theme.ID, Target: target}
	switch target {
	case "css":
		response.FileName = "tokens.css"
		response.Content = generator.ExportThemeCSSContent(option)
	case "ts":
		response.FileName = "themes.ts"
		response.Content = generator.ExportThemeTSContent(option)
	default:
		response.FileName = themeExportFileName(theme.ID, target)
		response.Content = generator.ExportComponentThemeContent(option, target)
	}
	writeJSON(w, http.StatusOK, response)
}

func (api themeAPI) handleVersions(w http.ResponseWriter, r *http.Request) {
	actor, ok := requirePlatformSession(w, r, "theme.read")
	if !ok || !api.requireStore(w) {
		return
	}
	theme, found := api.readableTheme(w, r, actor, r.PathValue("id"))
	if !found {
		return
	}
	versions, err := api.store.ListVersions(r.Context(), theme.ID)
	if err != nil {
		writeThemeStoreError(w, err)
		return
	}
	response := make([]themeVersionResponse, 0, len(versions))
	for _, version := range versions {
		response = append(response, themeVersionResponse{
			ID: version.ID, ThemeID: version.ThemeID, Version: version.Version,
			Tokens: version.Tokens, CreatedBy: version.CreatedBy, CreatedAt: version.CreatedAt,
		})
	}
	writeJSON(w, http.StatusOK, response)
}

// loadTheme 读取主题；不存在时统一 404。
func (api themeAPI) loadTheme(w http.ResponseWriter, r *http.Request, id string) (storage.Theme, bool) {
	theme, err := api.store.Get(r.Context(), strings.TrimSpace(id))
	if err != nil {
		writeThemeStoreError(w, err)
		return storage.Theme{}, false
	}
	return theme, true
}

// readableTheme 读取主题并施加读可见性：public 全员可读，private 仅属主可读；
// 他人 private 主题按 404 处理，避免泄露存在性。
func (api themeAPI) readableTheme(w http.ResponseWriter, r *http.Request, actor authn.ApplicationActor, id string) (storage.Theme, bool) {
	theme, found := api.loadTheme(w, r, id)
	if !found {
		return storage.Theme{}, false
	}
	if theme.Visibility != "public" && theme.OwnerID != actor.UserID {
		writeError(w, http.StatusNotFound, "theme_not_found", "Theme was not found.")
		return storage.Theme{}, false
	}
	return theme, true
}

// writableTheme 施加写边界：内置主题只读（克隆是定制入口），自定义主题仅属主可改。
func writableTheme(w http.ResponseWriter, theme storage.Theme, actorID string) bool {
	if theme.Type == "built-in" {
		writeError(w, http.StatusForbidden, "builtin_read_only", "Built-in themes are read-only; clone one to customize it.")
		return false
	}
	if theme.OwnerID != actorID {
		writeError(w, http.StatusForbidden, "theme_forbidden", "Only the theme owner can modify this theme.")
		return false
	}
	return true
}

// patchExpectedVersion 解析乐观锁版本：body.version 优先，缺省回退 If-Match 头。
func patchExpectedVersion(w http.ResponseWriter, r *http.Request, bodyVersion *int) (int, bool) {
	if bodyVersion != nil {
		if *bodyVersion <= 0 {
			writeError(w, http.StatusBadRequest, "version_required", "version must be a positive integer.")
			return 0, false
		}
		return *bodyVersion, true
	}
	header := strings.Trim(strings.TrimSpace(r.Header.Get("If-Match")), `"`)
	if header == "" {
		writeError(w, http.StatusBadRequest, "version_required", "Provide the expected theme version via body.version or the If-Match header.")
		return 0, false
	}
	version, err := strconv.Atoi(header)
	if err != nil || version <= 0 {
		writeError(w, http.StatusBadRequest, "version_required", "If-Match must carry the positive integer theme version.")
		return 0, false
	}
	return version, true
}

// validateThemePayload 校验主题的可写字段与 theme/v2 tokens；失败写 400 并返回 false。
func validateThemePayload(w http.ResponseWriter, theme storage.Theme) ([]string, bool) {
	if theme.Name == "" || utf8.RuneCountInString(theme.Name) > 120 {
		writeError(w, http.StatusBadRequest, "validation_failed", "name is required and must be at most 120 characters.")
		return nil, false
	}
	if utf8.RuneCountInString(theme.Description) > 512 {
		writeError(w, http.StatusBadRequest, "validation_failed", "description must be at most 512 characters.")
		return nil, false
	}
	switch theme.Mode {
	case "light", "dark", "dual":
	default:
		writeError(w, http.StatusBadRequest, "validation_failed", "mode must be one of light, dark, dual.")
		return nil, false
	}
	switch theme.Visibility {
	case "private", "public":
	default:
		writeError(w, http.StatusBadRequest, "validation_failed", "visibility must be one of private, public.")
		return nil, false
	}
	if len(theme.Tags) > 16 {
		writeError(w, http.StatusBadRequest, "validation_failed", "tags must contain at most 16 entries.")
		return nil, false
	}
	for _, tag := range theme.Tags {
		if strings.TrimSpace(tag) == "" || utf8.RuneCountInString(tag) > 64 {
			writeError(w, http.StatusBadRequest, "validation_failed", "each tag must be non-empty and at most 64 characters.")
			return nil, false
		}
	}
	for _, library := range theme.ComponentLibraries {
		if !generator.IsKnownComponentLibrary(library) {
			writeError(w, http.StatusBadRequest, "validation_failed", "unknown component library: "+library)
			return nil, false
		}
	}
	if len(theme.Tokens) == 0 {
		writeError(w, http.StatusBadRequest, "validation_failed", "tokens must contain a theme/v2 document.")
		return nil, false
	}
	warnings, err := generator.ValidateThemeV2Document(theme.Tokens)
	if err != nil {
		writeError(w, http.StatusBadRequest, "validation_failed", err.Error())
		return nil, false
	}
	return warnings, true
}

// trimRawJSON 归一化可选 JSON 字段：空、空白或 null 一律视为未提供。
func trimRawJSON(raw json.RawMessage) json.RawMessage {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || string(trimmed) == "null" {
		return nil
	}
	return trimmed
}

// themeExportFileName 给组件库导出建议一个与生成产物一致的文件名。
func themeExportFileName(themeID, target string) string {
	switch target {
	case "element-plus":
		return themeID + ".element-plus.css"
	case "naive-ui":
		return themeID + ".naive-theme.ts"
	case "ant-design-vue":
		return themeID + ".ant-design-vue-theme.ts"
	case "arco-vue":
		return themeID + ".arco-vue.css"
	case "tdesign-vue":
		return themeID + ".tdesign-vue.css"
	default:
		return themeID + "." + target + ".txt"
	}
}

func writeThemeStoreError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, storage.ErrThemeNotFound):
		writeError(w, http.StatusNotFound, "theme_not_found", "Theme was not found.")
	case errors.Is(err, storage.ErrThemeVersionConflict):
		writeError(w, http.StatusConflict, "theme_version_conflict", "Theme was modified concurrently; reload and retry with the latest version.")
	default:
		writeError(w, http.StatusInternalServerError, "theme_persistence_failed", "Theme persistence operation failed.")
	}
}
