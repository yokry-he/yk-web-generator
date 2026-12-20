package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"yk-web-generator/backend/internal/builderapp"
	"yk-web-generator/backend/internal/studioproject"
)

const (
	studioProjectsPath = "/api/studio/projects"
	studioBodyLimit    = 1 << 20
)

// withStudioRoutes 必须位于 requireApplicationSession 内层，复用其 Cookie 会话和写请求 CSRF 校验。
func withStudioRoutes(next http.Handler, store studioproject.VersionedStore) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		list := r.URL.Path == studioProjectsPath
		path, item := strings.CutPrefix(r.URL.Path, studioProjectsPath+"/")
		id, suffix, history := strings.Cut(path, "/")
		resource, number, detail := strings.Cut(suffix, "/")
		if !list && (!item || id == "" || history && (resource != "revisions" || strings.Contains(number, "/"))) {
			next.ServeHTTP(w, r)
			return
		}

		w.Header().Set("Cache-Control", "no-store")
		permission := "builder.read"
		writable := item && !history
		if r.Method == http.MethodPut && writable {
			permission = "builder.edit"
		} else if r.Method != http.MethodGet {
			allow := "GET"
			if writable {
				allow = "GET, PUT"
			}
			w.Header().Set("Allow", allow)
			writeError(w, http.StatusMethodNotAllowed, "method_not_allowed", "该项目接口不支持此请求方法。")
			return
		}
		actor, ok := requirePlatformSession(w, r, permission)
		if !ok {
			return
		}
		if r.URL.RawPath != "" || item && !builderapp.ValidRepositoryID(id) {
			writeError(w, http.StatusBadRequest, "invalid_project_id", "项目标识无效。")
			return
		}
		if store == nil {
			writeError(w, http.StatusServiceUnavailable, "studio_unavailable", "项目存储暂不可用。")
			return
		}

		// 同一浏览器的其他标签可能刚刚切换了账号。旧工作台不得加载新账号的项目。
		if expected := r.Header.Get("X-Studio-Account"); expected != "" && expected != actor.UserID {
			writeError(w, http.StatusUnauthorized, "account_changed", "工作台会话已切换。")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
		defer cancel()
		if list {
			projects, err := store.List(ctx, actor.UserID)
			if err != nil {
				writeStudioError(w, err)
				return
			}
			if projects == nil {
				projects = []studioproject.Record{}
			}
			writeJSON(w, http.StatusOK, map[string]any{"projects": projects})
			return
		}

		var record studioproject.Record
		var err error
		switch {
		case history && !detail:
			revisions, err := store.ListRevisions(ctx, actor.UserID, id)
			if err != nil {
				writeStudioError(w, err)
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"revisions": revisions})
			return
		case history:
			revision, parseErr := strconv.ParseInt(number, 10, 64)
			if parseErr != nil || revision < 1 || strconv.FormatInt(revision, 10) != number {
				writeError(w, http.StatusBadRequest, "invalid_revision", "修订号必须为正整数。")
				return
			}
			record, err = store.GetRevision(ctx, actor.UserID, id, revision)
		case r.Method == http.MethodGet:
			record, err = store.Get(ctx, actor.UserID, id)
		default:
			revision, document, valid := readStudioSave(w, r)
			if !valid {
				return
			}
			// 归属和版本必须在存储层原子判断，不能先 Get 再决定是否覆盖。
			record, err = store.Save(ctx, actor.UserID, id, revision, document)
			outcome := "success"
			if err != nil {
				outcome = "failure"
			}
			recordRequestAudit(r, "studio.project.save", "studio_project", id, outcome, nil)
		}
		if err != nil {
			writeStudioError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, record)
	})
}

func readStudioSave(w http.ResponseWriter, r *http.Request) (int64, json.RawMessage, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, studioBodyLimit)
	body, err := io.ReadAll(r.Body)
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		writeError(w, http.StatusRequestEntityTooLarge, "request_body_too_large", "项目请求不能超过 1 MiB。")
		return 0, nil, false
	}
	if err != nil || !utf8.Valid(body) || !json.Valid(body) {
		writeError(w, http.StatusBadRequest, "invalid_request", "请提交有效的 UTF-8 JSON。")
		return 0, nil, false
	}

	// 只接受恰好一份 revision 和 document，避免重复修订号或缺省值被解释为创建。
	decoder := json.NewDecoder(bytes.NewReader(body))
	var revision *int64
	var document json.RawMessage
	open, err := decoder.Token()
	if err == nil && open == json.Delim('{') {
		for range 2 {
			key, keyErr := decoder.Token()
			if keyErr != nil {
				break
			}
			switch key {
			case "revision":
				err = decoder.Decode(&revision)
			case "document":
				err = decoder.Decode(&document)
			}
			if err != nil {
				break
			}
		}
	}
	if err != nil || revision == nil || *revision < 0 || document == nil || decoder.More() {
		writeError(w, http.StatusBadRequest, "invalid_request", "请提交非负整数 revision 和项目对象 document。")
		return 0, nil, false
	}
	if err := studioproject.ValidateDocument(document); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_document", err.Error())
		return 0, nil, false
	}
	return *revision, document, true
}

func writeStudioError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, studioproject.ErrNotFound):
		writeError(w, http.StatusNotFound, "project_not_found", "项目不存在。")
	case errors.Is(err, studioproject.ErrConflict):
		writeError(w, http.StatusConflict, "revision_conflict", "项目已更新，请重新读取后再保存。")
	default:
		writeError(w, http.StatusInternalServerError, "studio_error", "项目操作失败，请稍后重试。")
	}
}
