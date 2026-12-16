package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"yk-web-generator/backend/internal/authn"
	"yk-web-generator/backend/internal/storage"
)

// Theme Studio API 的 handler 级测试：用内存 fakeThemeStore 复刻 MySQLThemeStore 的
// 乐观锁与可见性语义，通过 newServerHTTPHandler 走完整的 Cookie 会话 + CSRF + 权限链路。

var themeHTTPValidTokens = json.RawMessage(`{
  "schema": "theme/v2",
  "color": {"primary": {"500": "#2563eb"}, "neutral": {}, "semantic": {"success": "#16a34a"}},
  "semantic": {"light": {
    "bg": "#f4f8fc", "surface": "#ffffff", "ink": "#172233", "muted": "#637184",
    "line": "#d5dfec", "accent": "#2563eb", "accent2": "#1d4ed8", "focus": "#1d4ed8",
    "danger": "#b42318", "radius": "8px", "shadow": "0 18px 50px rgb(24 33 29 / 10%)",
    "fontBody": "Inter, ui-sans-serif, system-ui, sans-serif"
  }},
  "typography": {"fontBody": "Inter", "fontDisplay": "Inter", "scaleRatio": 1.25}
}`)

// accent #777777 在 #ffffff surface 上对比度 4.48:1：结构合法但触发 WCAG AA 警告。
var themeHTTPWarningTokens = json.RawMessage(`{
  "schema": "theme/v2",
  "color": {"primary": {}, "neutral": {}, "semantic": {}},
  "semantic": {"light": {
    "bg": "#f4f8fc", "surface": "#ffffff", "ink": "#172233", "muted": "#637184",
    "line": "#d5dfec", "accent": "#777777", "accent2": "#1d4ed8", "focus": "#1d4ed8",
    "danger": "#b42318", "radius": "8px", "shadow": "0 18px 50px rgb(24 33 29 / 10%)",
    "fontBody": "Inter, ui-sans-serif, system-ui, sans-serif"
  }}
}`)

// semantic.light 缺 v1 全 12 键：必须被 validation_failed 拒绝。
var themeHTTPBrokenTokens = json.RawMessage(`{
  "schema": "theme/v2",
  "color": {"primary": {}, "neutral": {}, "semantic": {}},
  "semantic": {"light": {"bg": "#ffffff"}}
}`)

type fakeThemeStore struct {
	mu           sync.Mutex
	themes       map[string]storage.Theme
	versions     map[string][]storage.ThemeVersion
	versionSeq   int
	lastListSpec storage.ThemeFilter
}

func newFakeThemeStore(themes ...storage.Theme) *fakeThemeStore {
	store := &fakeThemeStore{themes: map[string]storage.Theme{}, versions: map[string][]storage.ThemeVersion{}}
	for _, theme := range themes {
		store.themes[theme.ID] = theme
	}
	return store
}

func (store *fakeThemeStore) List(_ context.Context, filter storage.ThemeFilter) ([]storage.Theme, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	store.lastListSpec = filter
	themes := []storage.Theme{}
	for _, theme := range store.themes {
		visible := theme.Visibility == "public" || theme.OwnerID == filter.OwnerID
		if !visible {
			continue
		}
		switch filter.Scope {
		case storage.ThemeScopeMine:
			if theme.OwnerID != filter.OwnerID {
				continue
			}
		case storage.ThemeScopeBuiltin:
			if theme.Type != "built-in" {
				continue
			}
		}
		themes = append(themes, theme)
	}
	sort.Slice(themes, func(i, j int) bool { return themes[i].ID < themes[j].ID })
	return themes, nil
}

func (store *fakeThemeStore) Get(_ context.Context, id string) (storage.Theme, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	theme, ok := store.themes[id]
	if !ok {
		return storage.Theme{}, storage.ErrThemeNotFound
	}
	return theme, nil
}

func (store *fakeThemeStore) Create(_ context.Context, theme storage.Theme) (storage.Theme, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, exists := store.themes[theme.ID]; exists {
		return storage.Theme{}, fmt.Errorf("duplicate theme id %s: %w", theme.ID, storage.ErrThemePersistence)
	}
	now := time.Now().UTC()
	theme.Version = 1
	theme.CreatedAt, theme.UpdatedAt = now, now
	store.themes[theme.ID] = theme
	store.appendVersionLocked(theme, theme.OwnerID)
	return theme, nil
}

func (store *fakeThemeStore) Update(_ context.Context, theme storage.Theme, updatedBy string) (storage.Theme, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	existing, ok := store.themes[theme.ID]
	if !ok {
		return storage.Theme{}, storage.ErrThemeNotFound
	}
	if existing.Version != theme.Version {
		return storage.Theme{}, storage.ErrThemeVersionConflict
	}
	theme.Version = existing.Version + 1
	theme.CreatedAt = existing.CreatedAt
	theme.UpdatedAt = time.Now().UTC()
	store.themes[theme.ID] = theme
	store.appendVersionLocked(theme, updatedBy)
	return theme, nil
}

func (store *fakeThemeStore) Delete(_ context.Context, id string) error {
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, ok := store.themes[id]; !ok {
		return storage.ErrThemeNotFound
	}
	delete(store.themes, id)
	delete(store.versions, id)
	return nil
}

func (store *fakeThemeStore) ListVersions(_ context.Context, themeID string) ([]storage.ThemeVersion, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	versions := append([]storage.ThemeVersion(nil), store.versions[themeID]...)
	sort.Slice(versions, func(i, j int) bool { return versions[i].Version > versions[j].Version })
	return versions, nil
}

func (store *fakeThemeStore) AppendVersion(_ context.Context, version storage.ThemeVersion) error {
	store.mu.Lock()
	defer store.mu.Unlock()
	store.versions[version.ThemeID] = append(store.versions[version.ThemeID], version)
	return nil
}

func (store *fakeThemeStore) appendVersionLocked(theme storage.Theme, actorID string) {
	store.versionSeq++
	store.versions[theme.ID] = append(store.versions[theme.ID], storage.ThemeVersion{
		ID:        fmt.Sprintf("thv-fake-%d", store.versionSeq),
		ThemeID:   theme.ID,
		Version:   theme.Version,
		Tokens:    theme.Tokens,
		CreatedBy: actorID,
		CreatedAt: time.Now().UTC(),
	})
}

func (store *fakeThemeStore) versionCount(themeID string) int {
	store.mu.Lock()
	defer store.mu.Unlock()
	return len(store.versions[themeID])
}

func themeHTTPBuiltInSky() storage.Theme {
	return storage.Theme{
		ID: "sky", OwnerID: "system", Name: "Sky", Description: "built-in sky theme",
		Mode: "light", Visibility: "public", Type: "built-in",
		Tags: []string{"builtin"}, Tokens: themeHTTPValidTokens,
		ComponentLibraries: []string{"naive-ui"}, SeedColor: "#2563eb", Version: 1,
		CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
	}
}

func themeHTTPCustom(id, ownerID string, visibility string) storage.Theme {
	return storage.Theme{
		ID: id, OwnerID: ownerID, Name: "Custom " + id, Mode: "light",
		Visibility: visibility, Type: "custom", Tags: []string{"custom"},
		Tokens: themeHTTPValidTokens, ComponentLibraries: []string{"naive-ui"},
		SeedColor: "#2563eb", Version: 1, CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
	}
}

func newThemeHTTPHandler(store storage.ThemeStore, userID string, permissions ...string) http.Handler {
	actor := authn.NewApplicationActor(userID, "session-theme-test", authn.RoleSnapshot{ID: "role-test", Name: "creator"}, permissionSnapshots(permissions...))
	return newServerHTTPHandler(testLogger(), builderRuntime{handler: disabledBuilderHandler(), themeStore: store, authHandler: &serverTestAuthHandler{actor: actor}})
}

func doThemeRequest(t *testing.T, handler http.Handler, method, target, body string, withSession bool) *httptest.ResponseRecorder {
	t.Helper()
	var reader *strings.Reader
	if body == "" {
		reader = strings.NewReader("")
	} else {
		reader = strings.NewReader(body)
	}
	request := httptest.NewRequest(method, target, reader)
	if body != "" {
		request.Header.Set("Content-Type", "application/json")
	}
	if withSession {
		request.AddCookie(&http.Cookie{Name: authSessionCookieName, Value: "cookie-secret"})
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response
}

func decodeThemeError(t *testing.T, response *httptest.ResponseRecorder) string {
	t.Helper()
	var payload map[string]string
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatalf("error response is not JSON: %v (%q)", err, response.Body.String())
	}
	return payload["code"]
}

func decodeThemeResponse(t *testing.T, response *httptest.ResponseRecorder) themeResponse {
	t.Helper()
	var payload themeResponse
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatalf("theme response is not JSON: %v (%q)", err, response.Body.String())
	}
	return payload
}

func TestThemeAPIRequiresSession(t *testing.T) {
	handler := newThemeHTTPHandler(newFakeThemeStore(), "user-1", "theme.read", "theme.write")
	for _, target := range []struct {
		method string
		path   string
	}{
		{http.MethodGet, "/api/themes"},
		{http.MethodPost, "/api/themes"},
		{http.MethodGet, "/api/themes/sky"},
		{http.MethodPatch, "/api/themes/sky"},
		{http.MethodDelete, "/api/themes/sky"},
		{http.MethodGet, "/api/themes/sky/export?target=css"},
		{http.MethodGet, "/api/themes/sky/versions"},
	} {
		response := doThemeRequest(t, handler, target.method, target.path, "", false)
		if response.Code != http.StatusUnauthorized {
			t.Fatalf("%s %s without session: status=%d want 401", target.method, target.path, response.Code)
		}
	}
}

func TestThemeAPIRequiresPermission(t *testing.T) {
	store := newFakeThemeStore(themeHTTPBuiltInSky())
	handler := newThemeHTTPHandler(store, "user-no-perms")
	if response := doThemeRequest(t, handler, http.MethodGet, "/api/themes", "", true); response.Code != http.StatusForbidden {
		t.Fatalf("list without theme.read: status=%d want 403", response.Code)
	}
	if response := doThemeRequest(t, handler, http.MethodPost, "/api/themes", `{"name":"x"}`, true); response.Code != http.StatusForbidden {
		t.Fatalf("create without theme.write: status=%d want 403", response.Code)
	}
	readOnly := newThemeHTTPHandler(store, "user-read-only", "theme.read")
	if response := doThemeRequest(t, readOnly, http.MethodGet, "/api/themes", "", true); response.Code != http.StatusOK {
		t.Fatalf("list with theme.read: status=%d want 200", response.Code)
	}
	if response := doThemeRequest(t, readOnly, http.MethodDelete, "/api/themes/sky", "", true); response.Code != http.StatusForbidden {
		t.Fatalf("delete without theme.write: status=%d want 403", response.Code)
	}
}

func TestThemeAPIListScopes(t *testing.T) {
	store := newFakeThemeStore(
		themeHTTPBuiltInSky(),
		themeHTTPCustom("theme-mine", "user-1", "private"),
		themeHTTPCustom("theme-other-private", "user-2", "private"),
		themeHTTPCustom("theme-other-public", "user-2", "public"),
	)
	handler := newThemeHTTPHandler(store, "user-1", "theme.read")

	if response := doThemeRequest(t, handler, http.MethodGet, "/api/themes?scope=bogus", "", true); response.Code != http.StatusBadRequest || decodeThemeError(t, response) != "invalid_scope" {
		t.Fatalf("invalid scope: status=%d code=%q", response.Code, decodeThemeError(t, response))
	}

	listIDs := func(target string) []string {
		response := doThemeRequest(t, handler, http.MethodGet, target, "", true)
		if response.Code != http.StatusOK {
			t.Fatalf("%s: status=%d want 200 (%s)", target, response.Code, response.Body.String())
		}
		var themes []themeResponse
		if err := json.Unmarshal(response.Body.Bytes(), &themes); err != nil {
			t.Fatalf("%s: decode list: %v", target, err)
		}
		ids := make([]string, 0, len(themes))
		for _, theme := range themes {
			ids = append(ids, theme.ID)
		}
		sort.Strings(ids)
		return ids
	}

	all := strings.Join(listIDs("/api/themes"), ",")
	if all != "sky,theme-mine,theme-other-public" {
		t.Fatalf("scope=all ids=%s want sky,theme-mine,theme-other-public", all)
	}
	if mine := strings.Join(listIDs("/api/themes?scope=mine"), ","); mine != "theme-mine" {
		t.Fatalf("scope=mine ids=%s want theme-mine", mine)
	}
	if builtin := strings.Join(listIDs("/api/themes?scope=builtin"), ","); builtin != "sky" {
		t.Fatalf("scope=builtin ids=%s want sky", builtin)
	}
	if store.lastListSpec.OwnerID != "user-1" {
		t.Fatalf("list filter owner=%q want user-1", store.lastListSpec.OwnerID)
	}
}

func TestThemeAPICreate(t *testing.T) {
	newStore := func() (*fakeThemeStore, http.Handler) {
		store := newFakeThemeStore()
		return store, newThemeHTTPHandler(store, "user-1", "theme.read", "theme.write")
	}

	t.Run("invalid JSON", func(t *testing.T) {
		_, handler := newStore()
		response := doThemeRequest(t, handler, http.MethodPost, "/api/themes", `{"name":`, true)
		if response.Code != http.StatusBadRequest || decodeThemeError(t, response) != "invalid_json" {
			t.Fatalf("status=%d code=%q", response.Code, decodeThemeError(t, response))
		}
	})

	t.Run("broken tokens rejected", func(t *testing.T) {
		_, handler := newStore()
		body := `{"name":"Broken","tokens":` + string(themeHTTPBrokenTokens) + `}`
		response := doThemeRequest(t, handler, http.MethodPost, "/api/themes", body, true)
		if response.Code != http.StatusBadRequest || decodeThemeError(t, response) != "validation_failed" {
			t.Fatalf("status=%d code=%q", response.Code, decodeThemeError(t, response))
		}
	})

	t.Run("contrast warning still creates", func(t *testing.T) {
		_, handler := newStore()
		body := `{"name":"Warned","tokens":` + string(themeHTTPWarningTokens) + `}`
		response := doThemeRequest(t, handler, http.MethodPost, "/api/themes", body, true)
		if response.Code != http.StatusCreated {
			t.Fatalf("status=%d want 201 (%s)", response.Code, response.Body.String())
		}
		created := decodeThemeResponse(t, response)
		if len(created.Warnings) == 0 {
			t.Fatal("expected contrast warnings in create response")
		}
	})

	t.Run("success defaults", func(t *testing.T) {
		store, handler := newStore()
		body := `{"name":"My Theme","tokens":` + string(themeHTTPValidTokens) + `,"componentLibraries":["naive-ui"],"seedColor":"#2563eb"}`
		response := doThemeRequest(t, handler, http.MethodPost, "/api/themes", body, true)
		if response.Code != http.StatusCreated {
			t.Fatalf("status=%d want 201 (%s)", response.Code, response.Body.String())
		}
		created := decodeThemeResponse(t, response)
		if !strings.HasPrefix(created.ID, "theme-") {
			t.Fatalf("id=%q want theme- prefix", created.ID)
		}
		if created.OwnerID != "user-1" || created.Type != "custom" || created.Visibility != "private" || created.Mode != "light" || created.Version != 1 {
			t.Fatalf("unexpected defaults: %+v", created)
		}
		if len(created.Warnings) != 0 {
			t.Fatalf("unexpected warnings: %v", created.Warnings)
		}
		if store.versionCount(created.ID) != 1 {
			t.Fatalf("version rows=%d want 1", store.versionCount(created.ID))
		}
	})

	t.Run("unknown component library rejected", func(t *testing.T) {
		_, handler := newStore()
		body := `{"name":"Bad Lib","tokens":` + string(themeHTTPValidTokens) + `,"componentLibraries":["not-a-library"]}`
		response := doThemeRequest(t, handler, http.MethodPost, "/api/themes", body, true)
		if response.Code != http.StatusBadRequest || decodeThemeError(t, response) != "validation_failed" {
			t.Fatalf("status=%d code=%q", response.Code, decodeThemeError(t, response))
		}
	})
}

func TestThemeAPIClone(t *testing.T) {
	t.Run("clone built-in inherits tokens", func(t *testing.T) {
		store := newFakeThemeStore(themeHTTPBuiltInSky())
		handler := newThemeHTTPHandler(store, "user-1", "theme.read", "theme.write")
		response := doThemeRequest(t, handler, http.MethodPost, "/api/themes", `{"parentId":"sky"}`, true)
		if response.Code != http.StatusCreated {
			t.Fatalf("status=%d want 201 (%s)", response.Code, response.Body.String())
		}
		clone := decodeThemeResponse(t, response)
		if clone.ParentID != "sky" {
			t.Fatalf("parentId=%q want sky", clone.ParentID)
		}
		if clone.Name != "Sky copy" {
			t.Fatalf("name=%q want %q", clone.Name, "Sky copy")
		}
		if clone.OwnerID != "user-1" || clone.Type != "custom" || clone.Visibility != "private" {
			t.Fatalf("clone must be caller-owned custom/private: %+v", clone)
		}
		var gotTokens, wantTokens map[string]any
		if err := json.Unmarshal(clone.Tokens, &gotTokens); err != nil {
			t.Fatalf("clone tokens invalid: %v", err)
		}
		if err := json.Unmarshal(themeHTTPValidTokens, &wantTokens); err != nil {
			t.Fatal(err)
		}
		gotCanonical, _ := json.Marshal(gotTokens)
		wantCanonical, _ := json.Marshal(wantTokens)
		if string(gotCanonical) != string(wantCanonical) {
			t.Fatalf("clone tokens mismatch:\ngot:  %s\nwant: %s", gotCanonical, wantCanonical)
		}
	})

	t.Run("clone other private is 404", func(t *testing.T) {
		store := newFakeThemeStore(themeHTTPCustom("theme-secret", "user-2", "private"))
		handler := newThemeHTTPHandler(store, "user-1", "theme.read", "theme.write")
		response := doThemeRequest(t, handler, http.MethodPost, "/api/themes", `{"parentId":"theme-secret"}`, true)
		if response.Code != http.StatusNotFound || decodeThemeError(t, response) != "theme_not_found" {
			t.Fatalf("status=%d code=%q", response.Code, decodeThemeError(t, response))
		}
	})

	t.Run("clone missing parent is 404", func(t *testing.T) {
		store := newFakeThemeStore()
		handler := newThemeHTTPHandler(store, "user-1", "theme.read", "theme.write")
		response := doThemeRequest(t, handler, http.MethodPost, "/api/themes", `{"parentId":"theme-absent"}`, true)
		if response.Code != http.StatusNotFound {
			t.Fatalf("status=%d want 404", response.Code)
		}
	})
}

func TestThemeAPIPatch(t *testing.T) {
	newStore := func() (*fakeThemeStore, http.Handler) {
		store := newFakeThemeStore(themeHTTPCustom("theme-1", "user-1", "private"))
		return store, newThemeHTTPHandler(store, "user-1", "theme.read", "theme.write")
	}

	t.Run("version required", func(t *testing.T) {
		_, handler := newStore()
		response := doThemeRequest(t, handler, http.MethodPatch, "/api/themes/theme-1", `{"name":"Renamed"}`, true)
		if response.Code != http.StatusBadRequest || decodeThemeError(t, response) != "version_required" {
			t.Fatalf("status=%d code=%q", response.Code, decodeThemeError(t, response))
		}
	})

	t.Run("success bumps version and snapshots", func(t *testing.T) {
		store, handler := newStore()
		response := doThemeRequest(t, handler, http.MethodPatch, "/api/themes/theme-1", `{"name":"Renamed","version":1}`, true)
		if response.Code != http.StatusOK {
			t.Fatalf("status=%d want 200 (%s)", response.Code, response.Body.String())
		}
		updated := decodeThemeResponse(t, response)
		if updated.Version != 2 || updated.Name != "Renamed" {
			t.Fatalf("version=%d name=%q", updated.Version, updated.Name)
		}
		if store.versionCount("theme-1") != 1 {
			t.Fatalf("version rows=%d want 1 (fixture has none, patch appends one)", store.versionCount("theme-1"))
		}
	})

	t.Run("stale version conflicts", func(t *testing.T) {
		_, handler := newStore()
		first := doThemeRequest(t, handler, http.MethodPatch, "/api/themes/theme-1", `{"name":"A","version":1}`, true)
		if first.Code != http.StatusOK {
			t.Fatalf("first patch status=%d", first.Code)
		}
		second := doThemeRequest(t, handler, http.MethodPatch, "/api/themes/theme-1", `{"name":"B","version":1}`, true)
		if second.Code != http.StatusConflict || decodeThemeError(t, second) != "theme_version_conflict" {
			t.Fatalf("status=%d code=%q", second.Code, decodeThemeError(t, second))
		}
	})

	t.Run("If-Match header fallback", func(t *testing.T) {
		_, handler := newStore()
		if response := doThemeRequest(t, handler, http.MethodPatch, "/api/themes/theme-1", `{"name":"A","version":1}`, true); response.Code != http.StatusOK {
			t.Fatalf("seed patch status=%d", response.Code)
		}
		request := httptest.NewRequest(http.MethodPatch, "/api/themes/theme-1", strings.NewReader(`{"name":"C"}`))
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("If-Match", `"2"`)
		request.AddCookie(&http.Cookie{Name: authSessionCookieName, Value: "cookie-secret"})
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if response.Code != http.StatusOK {
			t.Fatalf("status=%d want 200 (%s)", response.Code, response.Body.String())
		}
		if updated := decodeThemeResponse(t, response); updated.Version != 3 {
			t.Fatalf("version=%d want 3", updated.Version)
		}
	})

	t.Run("non-owner forbidden", func(t *testing.T) {
		store := newFakeThemeStore(themeHTTPCustom("theme-1", "user-1", "public"))
		handler := newThemeHTTPHandler(store, "user-2", "theme.read", "theme.write")
		response := doThemeRequest(t, handler, http.MethodPatch, "/api/themes/theme-1", `{"name":"Hijack","version":1}`, true)
		if response.Code != http.StatusForbidden || decodeThemeError(t, response) != "theme_forbidden" {
			t.Fatalf("status=%d code=%q", response.Code, decodeThemeError(t, response))
		}
	})

	t.Run("built-in read only", func(t *testing.T) {
		store := newFakeThemeStore(themeHTTPBuiltInSky())
		handler := newThemeHTTPHandler(store, "user-1", "theme.read", "theme.write")
		response := doThemeRequest(t, handler, http.MethodPatch, "/api/themes/sky", `{"name":"Hijack","version":1}`, true)
		if response.Code != http.StatusForbidden || decodeThemeError(t, response) != "builtin_read_only" {
			t.Fatalf("status=%d code=%q", response.Code, decodeThemeError(t, response))
		}
	})

	t.Run("broken tokens rejected", func(t *testing.T) {
		_, handler := newStore()
		body := `{"version":1,"tokens":` + string(themeHTTPBrokenTokens) + `}`
		response := doThemeRequest(t, handler, http.MethodPatch, "/api/themes/theme-1", body, true)
		if response.Code != http.StatusBadRequest || decodeThemeError(t, response) != "validation_failed" {
			t.Fatalf("status=%d code=%q", response.Code, decodeThemeError(t, response))
		}
	})
}

func TestThemeAPIDelete(t *testing.T) {
	t.Run("built-in read only", func(t *testing.T) {
		store := newFakeThemeStore(themeHTTPBuiltInSky())
		handler := newThemeHTTPHandler(store, "user-1", "theme.read", "theme.write")
		response := doThemeRequest(t, handler, http.MethodDelete, "/api/themes/sky", "", true)
		if response.Code != http.StatusForbidden || decodeThemeError(t, response) != "builtin_read_only" {
			t.Fatalf("status=%d code=%q", response.Code, decodeThemeError(t, response))
		}
	})

	t.Run("non-owner forbidden", func(t *testing.T) {
		store := newFakeThemeStore(themeHTTPCustom("theme-1", "user-1", "public"))
		handler := newThemeHTTPHandler(store, "user-2", "theme.read", "theme.write")
		response := doThemeRequest(t, handler, http.MethodDelete, "/api/themes/theme-1", "", true)
		if response.Code != http.StatusForbidden || decodeThemeError(t, response) != "theme_forbidden" {
			t.Fatalf("status=%d code=%q", response.Code, decodeThemeError(t, response))
		}
	})

	t.Run("owner deletes then get 404", func(t *testing.T) {
		store := newFakeThemeStore(themeHTTPCustom("theme-1", "user-1", "private"))
		handler := newThemeHTTPHandler(store, "user-1", "theme.read", "theme.write")
		if response := doThemeRequest(t, handler, http.MethodDelete, "/api/themes/theme-1", "", true); response.Code != http.StatusNoContent {
			t.Fatalf("delete status=%d want 204", response.Code)
		}
		if response := doThemeRequest(t, handler, http.MethodGet, "/api/themes/theme-1", "", true); response.Code != http.StatusNotFound {
			t.Fatalf("get after delete status=%d want 404", response.Code)
		}
	})
}

func TestThemeAPIExport(t *testing.T) {
	newHandler := func() http.Handler {
		store := newFakeThemeStore(themeHTTPCustom("theme-1", "user-1", "private"))
		return newThemeHTTPHandler(store, "user-1", "theme.read", "theme.write")
	}

	exportContent := func(t *testing.T, handler http.Handler, target string) themeExportResponse {
		t.Helper()
		response := doThemeRequest(t, handler, http.MethodGet, "/api/themes/theme-1/export?target="+target, "", true)
		if response.Code != http.StatusOK {
			t.Fatalf("target=%s status=%d (%s)", target, response.Code, response.Body.String())
		}
		var payload themeExportResponse
		if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
			t.Fatalf("target=%s decode: %v", target, err)
		}
		return payload
	}

	t.Run("css", func(t *testing.T) {
		payload := exportContent(t, newHandler(), "css")
		if !strings.Contains(payload.Content, ":root {") || !strings.Contains(payload.Content, "--accent:") {
			t.Fatalf("css export missing anchors:\n%s", payload.Content)
		}
		if payload.FileName != "tokens.css" {
			t.Fatalf("fileName=%q", payload.FileName)
		}
	})

	t.Run("ts", func(t *testing.T) {
		payload := exportContent(t, newHandler(), "ts")
		if !strings.Contains(payload.Content, "generatedThemes") {
			t.Fatalf("ts export missing generatedThemes:\n%s", payload.Content)
		}
	})

	t.Run("naive-ui", func(t *testing.T) {
		payload := exportContent(t, newHandler(), "naive-ui")
		if !strings.Contains(payload.Content, "naiveThemeOverrides") {
			t.Fatalf("naive-ui export missing overrides:\n%s", payload.Content)
		}
	})

	t.Run("element-plus", func(t *testing.T) {
		payload := exportContent(t, newHandler(), "element-plus")
		if !strings.Contains(payload.Content, "--el-color-primary") {
			t.Fatalf("element-plus export missing vars:\n%s", payload.Content)
		}
	})

	t.Run("invalid target", func(t *testing.T) {
		response := doThemeRequest(t, newHandler(), http.MethodGet, "/api/themes/theme-1/export?target=bogus", "", true)
		if response.Code != http.StatusBadRequest || decodeThemeError(t, response) != "invalid_target" {
			t.Fatalf("status=%d code=%q", response.Code, decodeThemeError(t, response))
		}
	})

	t.Run("other private theme is 404", func(t *testing.T) {
		store := newFakeThemeStore(themeHTTPCustom("theme-secret", "user-2", "private"))
		handler := newThemeHTTPHandler(store, "user-1", "theme.read")
		response := doThemeRequest(t, handler, http.MethodGet, "/api/themes/theme-secret/export?target=css", "", true)
		if response.Code != http.StatusNotFound || decodeThemeError(t, response) != "theme_not_found" {
			t.Fatalf("status=%d code=%q", response.Code, decodeThemeError(t, response))
		}
	})
}

func TestThemeAPIVersions(t *testing.T) {
	store := newFakeThemeStore(themeHTTPCustom("theme-1", "user-1", "private"))
	handler := newThemeHTTPHandler(store, "user-1", "theme.read", "theme.write")

	if response := doThemeRequest(t, handler, http.MethodPatch, "/api/themes/theme-1", `{"name":"V2","version":1}`, true); response.Code != http.StatusOK {
		t.Fatalf("patch to v2 status=%d", response.Code)
	}
	if response := doThemeRequest(t, handler, http.MethodPatch, "/api/themes/theme-1", `{"name":"V3","version":2}`, true); response.Code != http.StatusOK {
		t.Fatalf("patch to v3 status=%d", response.Code)
	}

	response := doThemeRequest(t, handler, http.MethodGet, "/api/themes/theme-1/versions", "", true)
	if response.Code != http.StatusOK {
		t.Fatalf("versions status=%d (%s)", response.Code, response.Body.String())
	}
	var versions []themeVersionResponse
	if err := json.Unmarshal(response.Body.Bytes(), &versions); err != nil {
		t.Fatalf("decode versions: %v", err)
	}
	if len(versions) != 2 {
		t.Fatalf("versions=%d want 2", len(versions))
	}
	if versions[0].Version != 3 || versions[1].Version != 2 {
		t.Fatalf("versions not descending: %d, %d", versions[0].Version, versions[1].Version)
	}
	if versions[0].ThemeID != "theme-1" || versions[0].CreatedBy != "user-1" {
		t.Fatalf("unexpected version row: %+v", versions[0])
	}

	missing := doThemeRequest(t, handler, http.MethodGet, "/api/themes/theme-absent/versions", "", true)
	if missing.Code != http.StatusNotFound {
		t.Fatalf("versions for missing theme status=%d want 404", missing.Code)
	}
}

// fakeThemeStore 必须满足 storage.ThemeStore 契约。
var _ storage.ThemeStore = (*fakeThemeStore)(nil)
