package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"strconv"
	"sync"
	"time"

	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapp"
	"yk-web-generator/backend/internal/personalsite"
)

const visitorTemplateName = "personal-site-1.0.0.html"

type publicQueryResolver func(context.Context, string, string, bool) ([]map[string]string, error)

type publishedDocumentReader func(context.Context, string) (builder.Document, error)

// Go 可先于前端启动。仅首次发布或访问时加载模板，构建完成后可以直接重试。
// 只缓存加载成功的受信任运行时，缺少文件时其他工作台功能仍然可用。
type publishedSite struct {
	readDocument publishedDocumentReader
	resolveQuery publicQueryResolver
	files        fs.FS
	mu           sync.Mutex
	handler      http.Handler
}

func (s *publishedSite) prepare() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.handler != nil {
		return nil
	}
	h, err := newPublishedSiteHandler(s.readDocument, s.files, s.resolveQuery)
	if err == nil {
		s.handler = h
	}
	return err
}

func (s *publishedSite) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if err := s.prepare(); err != nil {
		w.Header().Set("Cache-Control", "no-store")
		http.Error(w, "访客页面暂时不可用。", http.StatusServiceUnavailable)
		return
	}
	s.handler.ServeHTTP(w, r)
}

// 模板由本地受信任的构建生成。加载时拆分一次，访客请求只从已发布的快照插入 JSON。
// CSP 只启用构建脚本，并用独立沙箱隔离与工作台同源的访客页面。
func newPublishedSiteHandler(readDocument publishedDocumentReader, runtime fs.FS, resolve publicQueryResolver) (http.Handler, error) {
	template, err := fs.ReadFile(runtime, visitorTemplateName)
	if err != nil {
		return nil, fmt.Errorf("读取访客运行时: %w", err)
	}
	const marker = "__SITE_DOCUMENT__"
	before, after, ok := bytes.Cut(template, []byte(`>`+marker+`</script>`))
	if !ok {
		return nil, errors.New("访客运行时缺少文档插槽")
	}
	before = append(bytes.Clone(before), '>')
	after = append([]byte("</script>"), after...)
	_, scriptBlock, ok := bytes.Cut(after, []byte("<script>"))
	script, _, closed := bytes.Cut(scriptBlock, []byte("</script>"))
	if !ok || !closed {
		return nil, errors.New("访客运行时缺少脚本")
	}
	sum := sha256.Sum256(script)
	csp := "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; default-src 'none'; script-src 'sha256-" +
		base64.StdEncoding.EncodeToString(sum[:]) + "'; style-src 'unsafe-inline'; img-src data: https: http:; base-uri 'none'; form-action 'none'"

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", csp)
		document, err := readDocument(r.Context(), r.PathValue("documentID"))
		if errors.Is(err, builderapp.ErrNotFound) {
			http.Error(w, "站点尚未发布或不存在。", http.StatusNotFound)
			return
		}
		if err != nil {
			http.Error(w, "站点暂时无法访问。", http.StatusServiceUnavailable)
			return
		}
		data, err := visitorPageData(r.Context(), document, resolve)
		if err != nil {
			http.Error(w, "站点版本暂时无法显示。", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Content-Length", strconv.Itoa(len(before)+len(data)+len(after)))
		if r.Method == http.MethodHead {
			return
		}
		if _, err := w.Write(before); err != nil {
			return
		}
		if _, err := w.Write(data); err != nil {
			return
		}
		_, _ = w.Write(after)
	}), nil
}

// 请求只解析已发布快照引用的查询，每个查询最多执行一次。结果仅在本次请求中有效。
// 将结果映射为普通组件再生成 HTML，访客无需连接工作台 API 或取得业务库凭据。
func visitorPageData(ctx context.Context, document builder.Document, resolve publicQueryResolver) ([]byte, error) {
	document = builder.PublicSiteDocument(document)
	ids, err := builder.BusinessQueryIDs(document)
	if err != nil {
		return nil, err
	}
	if len(ids) > 0 {
		if resolve == nil {
			return nil, errors.New("缺少业务查询服务")
		}
		ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
		defer cancel()
		rows := make(map[string][]map[string]string, len(ids))
		for _, id := range ids {
			result, err := resolve(ctx, document.ID, id, true)
			if err != nil {
				return nil, err
			}
			rows[id] = result
		}
		document, err = builder.MaterializeBusinessLists(document, rows)
		if err != nil {
			return nil, err
		}
	}
	return personalsite.VisitorPayload(document)
}

// 运行端每次请求都从同一个已发布快照取动作和组件顺序，不能通过传入草稿或旧版动作发起写入。
func publishedProductLayout(ctx context.Context, read publishedDocumentReader, docID string) (string, []string, builder.ManagementColumns, error) {
	document, err := read(ctx, docID)
	if err != nil {
		return "", nil, builder.ManagementColumns{}, err
	}
	id, layout, err := builder.ProductManagementLayout(document)
	if err != nil || id == "" {
		return "", nil, builder.ManagementColumns{}, builderapp.ErrNotFound
	}
	return id, layout, builder.PublishedManagementColumns(document), nil
}
