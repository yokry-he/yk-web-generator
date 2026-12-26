package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

// 地址、常量参数和凭据只来自部署者显式注入的配置，访客只能读取预先声明的投影。
type adapter struct {
	ID      string            `json:"id"`
	URL     string            `json:"url"`
	Path    string            `json:"path"`
	Columns map[string]string `json:"columns"`
	Bearer  bool              `json:"bearer"`
	Token   string            `json:"token,omitempty"`
}

var propertyPath = regexp.MustCompile("^[a-zA-Z_][a-zA-Z0-9_-]{0,63}([.][a-zA-Z_][a-zA-Z0-9_-]{0,63}){0,5}$")
var adapterError = errors.New("STUDIO_CONNECTORS 需要唯一的 HTTPS 地址配置、正确的字段映射和鉴权，且不能与 CMS 或快照重叠")

func externalAddr(addr string) bool {
	ip, e := netip.ParseAddr(addr)
	if e != nil {
		return false
	}
	ip = ip.Unmap()
	// 外部服务仅走公网 IPv4，禁止代理环境、重定向、回环、私网、链路本地、运营商共享和保留网段。
	if !ip.Is4() || !ip.IsGlobalUnicast() || ip.IsPrivate() {
		return false
	}
	for _, block := range []string{"0.0.0.0/8", "100.64.0.0/10", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "240.0.0.0/4"} {
		if netip.MustParsePrefix(block).Contains(ip) {
			return false
		}
	}
	return true
}
func adapterClient() *http.Client {
	dialer := net.Dialer{ControlContext: nil, Timeout: 3 * time.Second}
	return &http.Client{Timeout: 6 * time.Second, CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse },
		Transport: &http.Transport{MaxResponseHeaderBytes: 32768, IdleConnTimeout: 30 * time.Second, MaxConnsPerHost: 4,
			DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
				host, port, e := net.SplitHostPort(addr)
				if e != nil || port != "443" {
					return nil, adapterError
				}
				ips, e := net.DefaultResolver.LookupHost(ctx, host)
				if e != nil {
					return nil, adapterError
				}
				for _, ip := range ips {
					if externalAddr(ip) {
						return dialer.DialContext(ctx, "tcp4", net.JoinHostPort(ip, "443"))
					}
				}
				return nil, adapterError
			}}}
}
func pathValue(v any, path string) any {
	if path == "" {
		return v
	}
	for _, key := range strings.Split(path, ".") {
		m, _ := v.(map[string]any)
		v = m[key]
	}
	return v
}
func (a adapter) read(ctx context.Context, client *http.Client) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", a.URL, nil)
	if err != nil {
		return nil, adapterError
	}
	req.Header.Set("Accept", "application/json")
	if a.Bearer {
		req.Header.Set("Authorization", "Bearer "+a.Token)
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, adapterError
	}
	defer res.Body.Close()
	typ, _, _ := mime.ParseMediaType(res.Header.Get("Content-Type"))
	if res.StatusCode != 200 || typ != "application/json" {
		return nil, adapterError
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, 256*1024+1))
	if err != nil || len(body) > 256*1024 {
		return nil, adapterError
	}
	var tree any
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.UseNumber()
	if dec.Decode(&tree) != nil || dec.Decode(&struct{}{}) != io.EOF {
		return nil, adapterError
	}
	list, ok := pathValue(tree, a.Path).([]any)
	if !ok || len(list) > 100 {
		return nil, adapterError
	}
	rows := make([]map[string]string, 0, len(list))
	for _, item := range list {
		row := map[string]string{}
		for k, p := range a.Columns {
			switch x := pathValue(item, p).(type) {
			case string:
				row[k] = x
			case json.Number:
				row[k] = string(x)
			default:
				return nil, adapterError
			}
		}
		rows = append(rows, row)
	}
	result, err := json.Marshal(rows)
	if err != nil || len(result) > 256*1024 {
		return nil, adapterError
	}
	return result, nil
}

type connector struct {
	adapter
	sync.Mutex
	until time.Time
	body  []byte
}

func withAdapters(next http.Handler, raw string, snapshots []byte, reserved string) (http.Handler, error) {
	if raw == "" {
		return next, nil
	}
	var feeds map[string]json.RawMessage
	var configs []adapter
	d := json.NewDecoder(strings.NewReader(raw))
	d.DisallowUnknownFields()
	if json.Unmarshal(snapshots, &feeds) != nil || d.Decode(&configs) != nil || d.Decode(&struct{}{}) != io.EOF || len(configs) < 1 || len(configs) > 16 {
		return nil, adapterError
	}
	all := map[string]*connector{}
	for _, a := range configs {
		u, e := url.Parse(a.URL)
		if e != nil || len(a.URL) > 2048 || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Fragment != "" || u.Port() != "" || a.Bearer != (strings.TrimSpace(a.Token) != "") || len(a.Token) > 4096 {
			return nil, adapterError
		}
		if !feedID.MatchString(a.ID) || all[a.ID] != nil || slices.Contains(strings.Split(reserved, ","), a.ID) || !validRows(feeds[a.ID]) || len(a.Columns) != 2 || (a.Path != "" && !propertyPath.MatchString(a.Path)) {
			return nil, adapterError
		}
		var sample []map[string]string
		if json.Unmarshal(feeds[a.ID], &sample) != nil {
			return nil, adapterError
		}
		for k := range sample[0] {
			if !propertyPath.MatchString(a.Columns[k]) {
				return nil, adapterError
			}
		}
		all[a.ID] = &connector{adapter: a}
	}
	client := adapterClient()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id, ok := strings.CutPrefix(r.URL.Path, snapshotPrefix)
		c := all[id]
		if !ok || c == nil {
			next.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		if r.Method != "GET" || r.URL.RawQuery != "" || r.URL.ForceQuery || r.URL.EscapedPath() != r.URL.Path {
			http.NotFound(w, r)
			return
		}
		// 同一来源合并并发读取，短暂缓存失败，避免刷新风暴持续打到上游。
		c.Lock()
		if time.Now().After(c.until) {
			c.body, _ = c.read(r.Context(), client)
			c.until = time.Now().Add(5 * time.Second)
		}
		body := c.body
		c.Unlock()
		if body == nil {
			http.Error(w, "暂时无法读取公开数据", 502)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_, _ = w.Write(body)
	}), nil
}
