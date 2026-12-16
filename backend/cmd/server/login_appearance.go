package main

import (
	"context"
	"errors"
	"net/http"
	"strconv"

	"yk-web-generator/backend/internal/authn"
)

type loginAppearanceStore interface {
	ReadLoginAppearance(context.Context) (authn.LoginAppearance, error)
	PublishLoginAppearance(context.Context, authn.LoginAppearance) (authn.LoginAppearance, error)
}

type loginAppearanceAPI struct{ store loginAppearanceStore }

func (api loginAppearanceAPI) get(w http.ResponseWriter, r *http.Request) {
	// 每次打开登录页都需要看到最新发布；公开响应只包含内置 ID 与版本。
	w.Header().Set("Cache-Control", "no-store")
	var snapshot authn.LoginAppearance
	var err error
	if api.store == nil {
		var catalog authn.LoginAppearance
		catalog, err = authn.CurrentLoginCatalog()
		if err == nil {
			snapshot = authn.InitialLoginAppearance(catalog)
		}
	} else {
		snapshot, err = api.store.ReadLoginAppearance(r.Context())
	}
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "login_appearance_unavailable", "暂时无法读取登录外观。")
		return
	}
	writeJSON(w, http.StatusOK, snapshot)
}

func (api loginAppearanceAPI) publish(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	outcome := "failure"
	var details map[string]string
	defer func() {
		recordRequestAudit(r, "login_appearance.publish", "settings", "login-appearance", outcome, details)
	}()
	if _, ok := requirePlatformSession(w, r, "settings.manage"); !ok {
		return
	}
	if api.store == nil {
		writeError(w, http.StatusServiceUnavailable, "login_appearance_unavailable", "暂时无法发布登录外观。")
		return
	}
	var input struct {
		EnabledIDs []string `json:"enabledIds"`
		DefaultID  string   `json:"defaultId"`
		Revision   *uint32  `json:"revision"`
	}
	if !decodeStrictRequest(w, r, &input) {
		return
	}
	if input.Revision == nil {
		writeError(w, http.StatusBadRequest, "invalid_login_appearance", "请提供上次读取的登录外观版本。")
		return
	}
	p := authn.LoginAppearance{EnabledIDs: input.EnabledIDs, DefaultID: input.DefaultID, Revision: uint64(*input.Revision)}
	snapshot, err := api.store.PublishLoginAppearance(r.Context(), p)
	switch {
	case errors.Is(err, authn.ErrInvalidLoginAppearance):
		writeError(w, http.StatusBadRequest, "invalid_login_appearance", authn.ErrInvalidLoginAppearance.Error())
	case errors.Is(err, authn.ErrLoginAppearanceConflict):
		writeError(w, http.StatusConflict, "login_appearance_conflict", "登录外观已更新，请重新读取后再发布。")
	case err != nil:
		writeError(w, http.StatusServiceUnavailable, "login_appearance_unavailable", "暂时无法发布登录外观。")
	default:
		outcome = "success"
		details = map[string]string{"revision": strconv.FormatUint(snapshot.Revision, 10)}
		writeJSON(w, http.StatusOK, snapshot)
	}
}
