package business

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	customerCookie = "studio_customer"
	formCookie     = "studio_forms"
	staffCookie    = "studio_staff"
	sessionTTL     = 8 * time.Hour
)

func randomID() string {
	var b [32]byte
	rand.Read(b[:])
	return hex.EncodeToString(b[:])
}

func digest(value string) string {
	hash := sha256.Sum256([]byte(value))
	return hex.EncodeToString(hash[:])
}

func cookieHash(r *http.Request, name string) string {
	c, err := r.Cookie(name)
	if err != nil || !hexDigest.MatchString(c.Value) {
		return ""
	}
	return digest(c.Value)
}

// 只为本机 HTTP 开发放宽 Secure；不信任来自请求的转发头。
func setCookie(w http.ResponseWriter, r *http.Request, name, token string, age int) {
	host := r.Host
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	local := host == "localhost" || net.ParseIP(strings.Trim(host, "[]")).IsLoopback()
	path := "/api/bookings"
	if name == staffCookie {
		path = "/api/staff/"
	} else if name == formCookie {
		path = "/api/forms"
	}
	http.SetCookie(w, &http.Cookie{
		Name: name, Value: token, Path: path, MaxAge: age, HttpOnly: true,
		Secure: r.TLS != nil || !local, SameSite: http.SameSiteStrictMode,
	})
}

type loginAttempts struct {
	count int
	until time.Time
}

type staffAuth struct {
	mu       sync.Mutex
	password [sha256.Size]byte
	sessions map[string]time.Time
	attempts map[string]loginAttempts
}

func newStaffAuth(password string) *staffAuth {
	if strings.TrimSpace(password) == "" {
		return nil
	}
	return &staffAuth{
		password: sha256.Sum256([]byte(password)),
		sessions: make(map[string]time.Time),
		attempts: make(map[string]loginAttempts),
	}
}

func (a *staffAuth) loggedIn(r *http.Request) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	key := cookieHash(r, staffCookie)
	if !time.Now().Before(a.sessions[key]) {
		delete(a.sessions, key)
		return false
	}
	return true
}

func (a *staffAuth) logout(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	delete(a.sessions, cookieHash(r, staffCookie))
	a.mu.Unlock()
	setCookie(w, r, staffCookie, "", -1)
}

// 共享店员口令只用于换取有时限的随机会话。按直连地址限制失败次数，
// 表有上限，避免每个未登录访问都留下常驻状态。
func (a *staffAuth) login(w http.ResponseWriter, r *http.Request, password string) *problem {
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	supplied := sha256.Sum256([]byte(password))
	a.mu.Lock()
	defer a.mu.Unlock()
	now := time.Now()
	for key, attempt := range a.attempts {
		if !now.Before(attempt.until) {
			delete(a.attempts, key)
		}
	}
	attempt := a.attempts[host]
	if attempt.count >= 5 || (attempt.count == 0 && len(a.attempts) >= 1024) {
		return fail(429, "rate_limited", "登录尝试过多，请一分钟后再试。")
	}
	if subtle.ConstantTimeCompare(a.password[:], supplied[:]) != 1 {
		if attempt.count == 0 {
			attempt.until = now.Add(time.Minute)
		}
		attempt.count++
		a.attempts[host] = attempt
		return fail(401, "invalid_password", "店员密码不正确。")
	}
	delete(a.attempts, host)
	delete(a.sessions, cookieHash(r, staffCookie))
	for key, expiry := range a.sessions {
		if !now.Before(expiry) {
			delete(a.sessions, key)
		}
	}
	if len(a.sessions) >= 256 {
		return fail(429, "session_limit", "登录会话已满，请稍后再试。")
	}
	token := randomID()
	a.sessions[digest(token)] = now.Add(sessionTTL)
	setCookie(w, r, staffCookie, token, int(sessionTTL.Seconds()))
	return nil
}
