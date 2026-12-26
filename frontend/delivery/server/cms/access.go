package cms

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"
)

//go:embed admin.html admin.css admin.js
var adminFiles embed.FS

const feedPrefix = "/api/public/datasets/"
const sessionCookie = "studio_cms"

type account struct {
	User   string       `json:"user"`
	Role   string       `json:"role"`
	Models []Collection `json:"models"`
	digest [32]byte
}
type signedIn struct {
	account
	until time.Time
}
type portal struct {
	records  *Records
	accounts map[string]account
	mu       sync.Mutex
	sessions map[string]signedIn
	attempts map[string][]time.Time
}

func strictRead(r io.Reader, v any) bool {
	d := json.NewDecoder(r)
	d.DisallowUnknownFields()
	return d.Decode(v) == nil && d.Decode(&struct{}{}) == io.EOF
}

func users(config string, models []Collection) (map[string]account, error) {
	var defs []struct {
		User        string   `json:"user"`
		Password    string   `json:"password"`
		Role        string   `json:"role"`
		Collections []string `json:"collections"`
	}
	invalid := errors.New("请核对 STUDIO_CMS_USERS 的账号、口令、角色和集合授权")
	if len(models) == 0 || !strictRead(strings.NewReader(config), &defs) || len(defs) == 0 || len(defs) > 100 {
		return nil, invalid
	}
	accounts := map[string]account{}
	for _, d := range defs {
		if !validTitle(d.User) || accounts[d.User].User != "" || len(strings.TrimSpace(d.Password)) < 16 || len(d.Password) > 256 || !slices.Contains([]string{"admin", "viewer", "editor"}, d.Role) {
			return nil, invalid
		}
		a := account{User: d.User, Role: d.Role, digest: sha256.Sum256([]byte(d.Password))}
		for _, m := range models {
			if slices.Contains(d.Collections, m.Key) {
				a.Models = append(a.Models, m)
			}
		}
		if len(a.Models) == 0 || len(a.Models) != len(d.Collections) {
			return nil, invalid
		}
		accounts[a.User] = a
	}
	return accounts, nil
}

// Wrap 将登录与静态发布分开。只有显式配置用户且指定双列映射的集合才提供访客读取。
func Wrap(next http.Handler, dir string, raw []byte, config, snapshots string, charts []string) (http.Handler, error) {
	if config == "" {
		return next, nil
	}
	var models []Collection
	if !strictRead(strings.NewReader(string(raw)), &models) || Validate(models) != nil {
		return nil, errors.New("CMS 集合定义不合法")
	}
	accounts, err := users(config, models)
	if err != nil {
		return nil, err
	}
	public := map[string]bool{}
	for _, m := range models {
		if m.Publish != nil {
			if slices.Contains(strings.Split(snapshots, ","), m.Key) {
				return nil, errors.New("CMS 发布标识与公开快照重复，请取消同名快照")
			}
			public[feedPrefix+m.Key] = true
		}
	}
	records, err := OpenRecords(dir, models, charts...)
	if err != nil {
		return nil, err
	}
	p := portal{records: records, accounts: accounts, sessions: map[string]signedIn{}, attempts: map[string][]time.Time{}}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := r.URL.Path
		if !strings.HasPrefix(path, "/cms/") && path != "/cms" && !public[path] {
			next.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		if path != r.URL.EscapedPath() || r.URL.RawQuery != "" || r.URL.ForceQuery {
			http.NotFound(w, r)
			return
		}
		if public[path] {
			if r.Method != http.MethodGet {
				w.WriteHeader(405)
				return
			}
			records.Public(w, r)
			return
		}
		p.serve(w, r)
	}), nil
}

func accessError(w http.ResponseWriter, status int, msg string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"message": msg})
}

func (p *portal) serve(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'")
	path := r.URL.Path
	if r.Method == http.MethodGet {
		if path == "/cms" {
			http.Redirect(w, r, "/cms/", http.StatusTemporaryRedirect)
			return
		}
		name := map[string]string{"/cms/": "admin.html", "/cms/admin.css": "admin.css", "/cms/admin.js": "admin.js"}[path]
		if name != "" {
			http.ServeFileFS(w, r, adminFiles, name)
			return
		}
	} else {
		typ, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if typ != "application/json" || r.Header.Get("X-Studio-CMS") != "1" || !localWrite(r) {
			accessError(w, 403, "请求来源或格式不正确")
			return
		}
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	c, _ := r.Cookie(sessionCookie)
	token := ""
	if c != nil {
		token = c.Value
	}
	if path == "/cms/api/login" && r.Method == http.MethodPost {
		p.login(w, r, token)
		return
	}
	p.mu.Lock()
	a, ok := p.sessions[token]
	if path == "/cms/api/logout" && r.Method == http.MethodPost {
		delete(p.sessions, token)
	}
	p.mu.Unlock()
	if !ok || !time.Now().Before(a.until) {
		accessError(w, 401, "请重新登录")
		return
	}
	switch {
	case path == "/cms/api/logout" && r.Method == http.MethodPost:
		setSession(w, r, "", -1)
		_, _ = io.WriteString(w, `{"ok":true}`)
	case path == "/cms/api/session" && r.Method == http.MethodGet:
		_ = json.NewEncoder(w).Encode(a.account)
	case strings.HasPrefix(path, "/cms/api/records/"):
		key := strings.TrimPrefix(path, "/cms/api/records/")
		if !slices.ContainsFunc(a.Models, func(m Collection) bool { return m.Key == key }) || (r.Method != "GET" && (a.Role == "viewer" || r.Method == "DELETE" && a.Role != "admin")) {
			accessError(w, 403, "无权操作此集合")
			return
		}
		p.records.Manage(w, r, a.User, a.Role, a.Models)
	default:
		accessError(w, 404, "请求路径无效")
	}
}
func localWrite(r *http.Request) bool {
	if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" {
		return false
	}
	if origin := r.Header.Get("Origin"); origin != "" {
		u, err := url.Parse(origin)
		return err == nil && u.User == nil && u.Host == r.Host && (u.Scheme == "https" || u.Scheme == "http" && r.TLS == nil)
	}
	return true
}
func setSession(w http.ResponseWriter, r *http.Request, value string, age int) {
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: value, Path: "/cms/", MaxAge: age, HttpOnly: true, Secure: r.TLS != nil || strings.HasPrefix(r.Header.Get("Origin"), "https://"), SameSite: http.SameSiteStrictMode})
}

// 不信任转发头。按直连来源限制一分钟内的连续失败，并对内存会话和来源数设置上限。
func (p *portal) login(w http.ResponseWriter, r *http.Request, old string) {
	var body struct{ User, Password string }
	if !strictRead(http.MaxBytesReader(w, r.Body, 4096), &body) {
		accessError(w, 400, "登录参数无效")
		return
	}
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	d := sha256.Sum256([]byte(body.Password))
	a, ok := p.accounts[body.User]
	p.mu.Lock()
	defer p.mu.Unlock()
	now := time.Now()
	for k, v := range p.sessions {
		if !now.Before(v.until) {
			delete(p.sessions, k)
		}
	}
	for k, v := range p.attempts {
		if now.Sub(v[len(v)-1]) >= time.Minute {
			delete(p.attempts, k)
		}
	}
	attempts := p.attempts[ip]
	if len(attempts) >= 10 || len(p.sessions) >= 512 || len(p.attempts) >= 1024 {
		accessError(w, 429, "请求过于频繁，请稍后重试")
		return
	}
	if subtle.ConstantTimeCompare(d[:], a.digest[:]) != 1 || !ok {
		p.attempts[ip] = append(attempts, now)
		accessError(w, 401, "账号或口令不正确")
		return
	}
	delete(p.attempts, ip)
	delete(p.sessions, old)
	var buf [32]byte
	_, _ = rand.Read(buf[:])
	token := hex.EncodeToString(buf[:])
	p.sessions[token] = signedIn{a, now.Add(2 * time.Hour)}
	setSession(w, r, token, 7200)
	_, _ = io.WriteString(w, `{"ok":true}`)
}
