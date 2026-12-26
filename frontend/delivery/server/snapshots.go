package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strings"
)

const snapshotPrefix = "/api/public/datasets/"

var feedID = regexp.MustCompile(`^[a-z][a-z0-9-]{0,39}$`)

// 构建产物只允许两列文本。即使接手方手改文件，也不直接转发未知结构或整份配置。
func validRows(body json.RawMessage) bool {
	var rows []map[string]*string
	if len(body) > 256*1024 || json.Unmarshal(body, &rows) != nil || len(rows) == 0 || len(rows) > 100 {
		return false
	}
	for _, row := range rows {
		if len(row) != 2 {
			return false
		}
		for key, value := range row {
			if value == nil || rows[0][key] == nil || key == "" || strings.TrimSpace(key) != key {
				return false
			}
		}
	}
	return true
}

// 构建时的可用清单与启动时的显式白名单取交集。配置错误拒绝启动，绝不退回全量公开。
func withSnapshots(next http.Handler, data []byte, enabled string) (http.Handler, error) {
	allowed := make(map[string]json.RawMessage)
	if enabled != "" {
		var all map[string]json.RawMessage
		if json.Unmarshal(data, &all) != nil {
			return nil, errors.New("公开快照格式错误，请重新构建")
		}
		for _, id := range strings.Split(enabled, ",") {
			if !feedID.MatchString(id) || allowed[id] != nil || !validRows(all[id]) {
				return nil, errors.New("STUDIO_PUBLIC_DATASETS 含未知、重复或不可用的标识，请核对交付清单")
			}
			allowed[id] = all[id]
		}
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// 先于 ServeMux 路径清理处理，拒绝编码别名、穿越和查询参数。请求不参与文件或 URL 拼接。
		if !strings.HasPrefix(r.URL.Path, snapshotPrefix) {
			next.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		body := allowed[strings.TrimPrefix(r.URL.Path, snapshotPrefix)]
		if body == nil || r.URL.EscapedPath() != r.URL.Path || r.URL.RawQuery != "" || r.URL.ForceQuery {
			http.NotFound(w, r)
			return
		}
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", http.MethodGet)
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_, _ = w.Write(body)
	}), nil
}
