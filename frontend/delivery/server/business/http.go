// Package business 为独立交付应用提供同源预约、表单和店员管理服务。
package business

import (
	_ "embed"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"
)

//go:embed staff.html
var staffPage []byte

//go:embed staff.css
var staffCSS []byte

//go:embed staff.js
var staffJS []byte

type service struct {
	bookingEnabled bool
	db             *store
	auth           *staffAuth
	forms          map[string]formSpec
}

// New 初始化一个数据目录的唯一写入者。挂载到 /api/，保留原路径。
// 空白密码不注册店员路由；没有表单时 formsJSON 应为 []。
func New(dataDir, staffPassword string, formsJSON []byte) (http.Handler, error) {
	return NewWithServices(dataDir, staffPassword, formsJSON, true)
}

// NewWithServices 关闭的是新预约入口。店员仍可跟进上一版本已受理的预约。
func NewWithServices(dataDir, staffPassword string, formsJSON []byte, bookingEnabled bool) (http.Handler, error) {
	forms, err := parseForms(formsJSON)
	if err != nil {
		return nil, err
	}
	db, err := openStore(dataDir)
	if err != nil {
		return nil, err
	}
	s := &service{db: db, auth: newStaffAuth(staffPassword), forms: forms, bookingEnabled: bookingEnabled}
	mux := http.NewServeMux()
	if bookingEnabled {
		mux.HandleFunc("GET /api/bookings", s.customer)
		mux.HandleFunc("POST /api/bookings", post(s.reserve))
		mux.HandleFunc("POST /api/bookings/{id}/cancel", post(s.cancel))
	}
	mux.HandleFunc("POST /api/forms", post(s.submit))
	for _, spec := range forms {
		if spec.Records != nil && spec.Records.Access == "owner" {
			mux.HandleFunc("POST /api/forms/session", post(s.formSession))
			mux.HandleFunc("GET /api/forms", s.ownForms)
			break
		}
	}
	if s.auth != nil {
		mux.HandleFunc("GET /api/staff/{$}", asset("text/html", staffPage))
		mux.HandleFunc("GET /api/staff/staff.css", asset("text/css", staffCSS))
		mux.HandleFunc("GET /api/staff/staff.js", asset("text/javascript", staffJS))
		mux.HandleFunc("POST /api/staff/login", post(s.login))
		mux.HandleFunc("POST /api/staff/logout", s.staffOnly(post(s.logout)))
		mux.HandleFunc("GET /api/staff/dashboard", s.staffOnly(s.dashboard))
		if bookingEnabled {
			mux.HandleFunc("POST /api/staff/settings", s.staffOnly(post(s.settings)))
		}
		mux.HandleFunc("POST /api/staff/bookings/{id}", s.staffOnly(post(s.process)))
		mux.HandleFunc("POST /api/staff/forms/{id}", s.staffOnly(post(s.review)))
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
		// 首次读取预约也会设置凭证，不能让跨站导航覆盖顾客原有的 Cookie。
		if (r.Method == http.MethodPost || r.URL.Path == "/api/bookings" || r.URL.Path == "/api/forms") && !sameOrigin(r) {
			reject(w, fail(403, "forbidden", "请求来源不允许。"))
			return
		}
		if _, pattern := mux.Handler(r); pattern == "" {
			// 保留 HTTP 方法错误语义，并让未注册的店员接口与未知路径一致。
			var allowed []string
			for _, method := range []string{"GET", "HEAD", "POST"} {
				probe := r.WithContext(r.Context())
				probe.Method = method
				if _, match := mux.Handler(probe); match != "" {
					allowed = append(allowed, method)
				}
			}
			if len(allowed) > 0 {
				w.Header().Set("Allow", strings.Join(allowed, ", "))
				reject(w, fail(405, "method_not_allowed", "请求方法不允许。"))
				return
			}
			reject(w, notFound())
			return
		}
		mux.ServeHTTP(w, r)
	}), nil
}

func asset(contentType string, data []byte) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", contentType+"; charset=utf-8")
		_, _ = w.Write(data)
	}
}

func sameOrigin(r *http.Request) bool {
	if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" && site != "none" {
		return false
	}
	// 不依赖反向代理头。无 Origin 的非浏览器客户端仍受 JSON 类型和凭证限制。
	origin := r.Header.Get("Origin")
	return origin == "" || origin == "https://"+r.Host || (r.TLS == nil && origin == "http://"+r.Host)
}

type problem struct {
	status  int
	Code    string `json:"code"`
	Message string `json:"message"`
	FieldID string `json:"fieldId,omitempty"`
}

func fail(status int, code, message string) *problem {
	return &problem{status: status, Code: code, Message: message}
}

func badRequest(code, message string) *problem { return fail(400, code, message) }
func conflict(code, message string) *problem   { return fail(409, code, message) }
func notFound() *problem                       { return fail(404, "not_found", "未找到对应记录或页面。") }
func keyConflict() *problem {
	return conflict("idempotency_conflict", "本次请求标识已用于其他内容，请重新提交。")
}

func send(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func reject(w http.ResponseWriter, p *problem) { send(w, p.status, p) }

func post[T any](handle func(http.ResponseWriter, *http.Request, T) *problem) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		kind, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if err != nil || kind != "application/json" {
			reject(w, fail(415, "invalid_type", "请使用 JSON 提交。"))
			return
		}
		raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 96<<10))
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			reject(w, fail(413, "too_large", "提交内容过大。"))
			return
		}
		var body T
		if err != nil || decodeStrict(raw, &body) != nil {
			reject(w, badRequest("invalid_json", "请求格式错误，请检查提交内容。"))
			return
		}
		if p := handle(w, r, body); p != nil {
			reject(w, p)
		}
	}
}

var keyPattern = regexp.MustCompile("^[A-Za-z0-9_-]{16,128}$")

func idempotencyKey(r *http.Request) (string, *problem) {
	keys := r.Header.Values("Idempotency-Key")
	if len(keys) != 1 || !keyPattern.MatchString(keys[0]) {
		return "", badRequest("invalid_key", "请求标识缺失或无效，请重新提交。")
	}
	return digest(keys[0]), nil
}

func (s *service) customer(w http.ResponseWriter, r *http.Request) {
	owner := cookieHash(r, customerCookie)
	if owner == "" {
		token := randomID()
		setCookie(w, r, customerCookie, token, 90*24*60*60)
		owner = digest(token)
	}
	data := s.db.read()
	send(w, 200, map[string]any{
		"paused": data.Paused, "slots": data.slots(time.Now()), "bookings": data.listBookings(viewer{owner: owner}),
	})
}

func (s *service) reserve(w http.ResponseWriter, r *http.Request, input bookingInput) *problem {
	owner := cookieHash(r, customerCookie)
	if owner == "" {
		return fail(401, "customer_required", "请启用 Cookie 并刷新预约页面。")
	}
	key, p := idempotencyKey(r)
	if p != nil {
		return p
	}
	b, created, p := s.db.reserve(owner, key, input)
	if p != nil {
		return p
	}
	send(w, creationStatus(created), map[string]booking{"booking": b})
	return nil
}

func creationStatus(created bool) int {
	if created {
		return http.StatusCreated
	}
	return http.StatusOK
}

func (s *service) cancel(w http.ResponseWriter, r *http.Request, _ struct{}) *problem {
	owner := cookieHash(r, customerCookie)
	if owner == "" {
		return notFound()
	}
	return s.change(w, r, viewer{owner: owner}, cancelled)
}

func (s *service) change(w http.ResponseWriter, r *http.Request, v viewer, status string) *problem {
	b, p := s.db.changeBooking(r.PathValue("id"), v, status)
	if p != nil {
		return p
	}
	send(w, 200, map[string]booking{"booking": b})
	return nil
}

func (s *service) submit(w http.ResponseWriter, r *http.Request, input formInput) *problem {
	key, p := idempotencyKey(r)
	if p != nil {
		return p
	}
	entry, p := s.validateForm(input)
	if p != nil {
		return p
	}
	var owner string
	if records := s.forms[input.FormID].Records; records != nil && records.Access == "owner" {
		owner = cookieHash(r, formCookie)
		if owner == "" {
			return fail(401, "customer_required", "请启用 Cookie 后重新提交。")
		}
	}
	result, created, p := s.db.submit(owner, key, entry)
	if p != nil {
		return p
	}
	send(w, creationStatus(created), map[string]any{"id": result.ID, "createdAt": result.CreatedAt})
	return nil
}

// 会话建立与提交分开，禁用 Cookie 时不得产生无法找回的记录。
func (s *service) formSession(w http.ResponseWriter, r *http.Request, _ struct{}) *problem {
	if cookieHash(r, formCookie) == "" {
		setCookie(w, r, formCookie, randomID(), 90*24*60*60)
	}
	send(w, 200, map[string]bool{"ok": true})
	return nil
}

func (s *service) ownForms(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("formId")
	records := s.forms[id].Records
	if records == nil || records.Access != "owner" {
		reject(w, notFound())
		return
	}
	owner := cookieHash(r, formCookie)
	items := []submission{}
	if owner != "" {
		rows := s.db.read().Forms
		for i := len(rows) - 1; i >= 0 && len(items) < 20; i-- {
			row := rows[i]
			if row.Submission.FormID == id && row.OwnerHash == owner {
				items = append(items, row.Submission)
			}
		}
	}
	send(w, 200, map[string]any{"forms": items})
}

func (s *service) review(w http.ResponseWriter, r *http.Request, input statusInput) *problem {
	item, p := s.db.review(r.PathValue("id"), input.Status)
	if p != nil {
		return p
	}
	send(w, 200, item)
	return nil
}

func (s *service) staffOnly(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.auth.loggedIn(r) {
			reject(w, fail(401, "login_required", "请先登录店员账号。"))
			return
		}
		next(w, r)
	}
}

type loginInput struct {
	Password string `json:"password"`
}

func (s *service) login(w http.ResponseWriter, r *http.Request, input loginInput) *problem {
	if p := s.auth.login(w, r, input.Password); p != nil {
		return p
	}
	send(w, 200, map[string]bool{"ok": true})
	return nil
}

func (s *service) logout(w http.ResponseWriter, r *http.Request, _ struct{}) *problem {
	s.auth.logout(w, r)
	send(w, 200, map[string]bool{"ok": true})
	return nil
}

func (s *service) dashboard(w http.ResponseWriter, r *http.Request) {
	data := s.db.read()
	forms := make([]submission, 0, len(data.Forms))
	for i := len(data.Forms) - 1; i >= 0; i-- {
		forms = append(forms, data.Forms[i].Submission)
	}
	send(w, 200, map[string]any{
		"bookingEnabled": s.bookingEnabled, "formsEnabled": len(s.forms) > 0,
		"paused": data.Paused, "bookings": data.listBookings(viewer{staff: true}), "forms": forms,
	})
}

type settingsInput struct {
	Paused bool `json:"paused"`
}

func (s *service) settings(w http.ResponseWriter, r *http.Request, input settingsInput) *problem {
	_, p := s.db.update(func(data *snapshot, _ time.Time) (bool, *problem) {
		changed := data.Paused != input.Paused
		data.Paused = input.Paused
		return changed, nil
	})
	if p != nil {
		return p
	}
	send(w, 200, input)
	return nil
}

type statusInput struct {
	Status string `json:"status"`
}

func (s *service) process(w http.ResponseWriter, r *http.Request, input statusInput) *problem {
	if !slices.Contains([]string{confirmed, completed, cancelled}, input.Status) {
		return badRequest("invalid_status", "请选择有效的预约操作。")
	}
	return s.change(w, r, viewer{staff: true}, input.Status)
}
