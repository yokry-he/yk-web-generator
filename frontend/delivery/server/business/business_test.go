package business

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const testForms = `[{"id":"contact","title":"联系门店","fields":[
	{"id":"mail","label":"邮箱","kind":"email","required":true},
	{"id":"name","label":"称呼","kind":"text","required":true},
	{"id":"note","label":"留言","kind":"textarea","required":false}
]}]`

const sampleForm = `{"formId":"contact","fields":{"name":"小林","mail":"lin@example.com","note":"第一行\n第二行"}}`

func serve(t *testing.T, dir, password, forms string) *httptest.Server {
	t.Helper()
	h, err := New(dir, password, []byte(forms))
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.Handle("/api/", h)
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)
	return server
}

func client() *http.Client {
	jar, _ := cookiejar.New(nil)
	return &http.Client{Jar: jar, Timeout: 10 * time.Second}
}

type response struct {
	BookingEnabled bool         `json:"bookingEnabled"`
	FormsEnabled   bool         `json:"formsEnabled"`
	Code           string       `json:"code"`
	Message        string       `json:"message"`
	FieldID        string       `json:"fieldId"`
	ID             string       `json:"id"`
	Booking        booking      `json:"booking"`
	Paused         bool         `json:"paused"`
	Bookings       []booking    `json:"bookings"`
	Slots          []slot       `json:"slots"`
	Forms          []submission `json:"forms"`
}

func request(t *testing.T, c *http.Client, server *httptest.Server, path, body, key string, want int) response {
	t.Helper()
	method := "GET"
	if body != "" {
		method = "POST"
	}
	req, err := http.NewRequest(method, server.URL+"/api/"+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json; charset=utf-8")
	req.Header.Set("Origin", server.URL)
	if key != "" {
		req.Header.Set("Idempotency-Key", key)
	}
	res, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(res.Body)
	if err != nil || res.Header.Get("Cache-Control") != "no-store" ||
		!strings.HasPrefix(res.Header.Get("Content-Type"), "application/json") {
		t.Fatalf("%s 响应无效：%v", path, err)
	}
	var got response
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatal(err)
	}
	if want != res.StatusCode || (want >= 400 && (got.Code == "" || got.Message == "")) {
		t.Fatalf("%s 期望 %d，实际 %d %s", path, want, res.StatusCode, got.Code)
	}
	for _, private := range []string{"ownerHash", "keyHash", "password", "business.json"} {
		if strings.Contains(string(raw), private) && !(private == "password" && got.Code == "invalid_password") {
			t.Fatalf("响应中不应包含 %s", private)
		}
	}
	return got
}

func loginAs(t *testing.T, s *httptest.Server, password string) *http.Client {
	t.Helper()
	c := client()
	request(t, c, s, "staff/login", fmt.Sprintf(`{"password":%q}`, password), "", 200)
	return c
}

func reserveBody(t *testing.T, res response, clock string) string {
	t.Helper()
	for _, item := range res.Slots {
		if item.Time == clock {
			return fmt.Sprintf(`{"name":"小林","date":%q,"time":%q}`, item.Date, item.Time)
		}
	}
	t.Fatal("缺少预约时段")
	return ""
}

func TestFormsOnlyKeepsHistoricalBookings(t *testing.T) {
	dir, password := t.TempDir(), randomID()
	first := serve(t, dir, password, "[]")
	owner := client()
	catalog := request(t, owner, first, "bookings", "", "", 200)
	booked := request(t, owner, first, "bookings", reserveBody(t, catalog, "14:00"), randomID(), 201).Booking
	previous := request(t, loginAs(t, first, password), first, "staff/dashboard", "", "", 200)
	if !previous.BookingEnabled || previous.FormsEnabled {
		t.Fatal("纯预约站点能力错误")
	}
	first.Close()

	handler, err := NewWithServices(dir, password, []byte(testForms), false)
	if err != nil {
		t.Fatal(err)
	}
	next := httptest.NewServer(handler)
	defer next.Close()
	staff := loginAs(t, next, password)
	request(t, owner, next, "bookings", "", "", 404)
	request(t, staff, next, "staff/settings", `{"paused":false}`, "", 404)
	view := request(t, staff, next, "staff/dashboard", "", "", 200)
	if view.BookingEnabled || !view.FormsEnabled || len(view.Bookings) != 1 || view.Bookings[0].ID != booked.ID {
		t.Fatal("关闭预约后应保留历史记录，隐藏暂停设置")
	}
	request(t, staff, next, "staff/bookings/"+booked.ID, `{"status":"confirmed"}`, "", 200)
}

func TestBookingLifecycleAndRecovery(t *testing.T) {
	dir, password := t.TempDir(), randomID()
	s := serve(t, dir, password, testForms)
	owner, other := client(), client()
	staff := loginAs(t, s, password)
	catalog := request(t, owner, s, "bookings", "", "", 200)
	if catalog.Bookings == nil || len(catalog.Bookings) != 0 || len(catalog.Slots) != 6 || catalog.Paused {
		t.Fatal("初始状态错误")
	}
	key := randomID()
	body := reserveBody(t, catalog, "14:00")
	request(t, other, s, "bookings", body, key, 401)
	b := request(t, owner, s, "bookings", body, key, 201).Booking
	if b.ID == "" || b.Status != pending || b.CreatedAt.IsZero() || !b.UpdatedAt.Equal(b.CreatedAt) {
		t.Fatal("新预约状态错误")
	}
	cancel := "bookings/" + b.ID + "/cancel"
	process := "staff/bookings/" + b.ID
	request(t, other, s, cancel, "{}", "", 404)
	if got := request(t, other, s, "bookings", "", "", 200); len(got.Bookings) != 0 {
		t.Fatal("其他顾客看到了预约")
	}
	request(t, other, s, cancel, "{}", "", 404)
	request(t, other, s, "bookings", body, key, 409)
	request(t, owner, s, process, `{"status":"confirmed"}`, "", 401)
	request(t, staff, s, process, `{"status":"completed"}`, "", 409)
	request(t, staff, s, process, `{"status":"confirmed"}`, "", 200)
	request(t, staff, s, "staff/settings", `{"paused":true}`, "", 200)
	request(t, owner, s, "bookings", strings.Replace(body, "小林", "小宋", 1), key, 409)
	if got := request(t, other, s, "bookings", body, randomID(), 409); got.Code != "paused" {
		t.Fatal("暂停后仍允许预约")
	}
	s.Close()

	s = serve(t, dir, password, testForms)
	request(t, staff, s, "staff/dashboard", "", "", 401)
	staff = loginAs(t, s, password)
	got := request(t, staff, s, "staff/dashboard", "", "", 200)
	if !got.Paused || len(got.Bookings) != 1 || got.Bookings[0].Status != confirmed {
		t.Fatal("重启后状态未恢复")
	}
	if mine := request(t, owner, s, "bookings", "", "", 200); len(mine.Bookings) != 1 || mine.Bookings[0].ID != b.ID {
		t.Fatal("重启后顾客归属错误")
	}
	if replay := request(t, owner, s, "bookings", body, key, 200); replay.Booking.Status != confirmed {
		t.Fatal("幂等重放不应受暂停影响")
	}
	request(t, owner, s, cancel, "{}", "", 200)
	request(t, owner, s, cancel, "{}", "", 200)
	request(t, staff, s, process, `{"status":"confirmed"}`, "", 409)
	request(t, staff, s, "staff/settings", `{"paused":false}`, "", 200)
	if replay := request(t, owner, s, "bookings", body, key, 200); replay.Booking.Status != cancelled {
		t.Fatal("重试复活了已取消的预约")
	}
	next := request(t, other, s, "bookings", body, key, 201).Booking
	process = "staff/bookings/" + next.ID
	request(t, staff, s, process, `{"status":"confirmed"}`, "", 200)
	request(t, staff, s, process, `{"status":"completed"}`, "", 200)
	request(t, other, s, "bookings/"+next.ID+"/cancel", "{}", "", 409)
	request(t, staff, s, process, `{"status":"cancelled"}`, "", 409)
	if res := request(t, owner, s, "bookings", body, randomID(), 409); res.Code != "full" {
		t.Fatal("核销不应释放名额")
	}
}

func TestStaffAccess(t *testing.T) {
	for _, password := range []string{"", " \t "} {
		s := serve(t, t.TempDir(), password, "[]")
		request(t, client(), s, "staff/", "", "", 404)
		request(t, client(), s, "staff/login", `{"password":""}`, "", 404)
		request(t, client(), s, "staff/dashboard", "", "", 404)
		request(t, client(), s, "staff/settings", `{"paused":true}`, "", 404)
	}
	password := randomID()
	s := serve(t, t.TempDir(), password, testForms)
	c := client()
	request(t, c, s, "staff/login", `{"password":"wrong"}`, "", 401)
	request(t, c, s, "staff/dashboard", "", "", 401)
	request(t, c, s, "staff/settings", `{"paused":true}`, "", 401)
	staff := loginAs(t, s, password)
	u, _ := url.Parse(s.URL + "/api/staff/")
	copyClient := client()
	copyClient.Jar.SetCookies(u, staff.Jar.Cookies(u))
	request(t, staff, s, "staff/logout", "{}", "", 200)
	request(t, copyClient, s, "staff/dashboard", "", "", 401)
	request(t, staff, s, "staff/dashboard", "", "", 401)
	for range 5 {
		request(t, c, s, "staff/login", `{"password":"wrong"}`, "", 401)
	}
	request(t, c, s, "staff/login", `{"password":"wrong"}`, "", 429)
}

func TestEmbeddedStaffAndCookiePolicy(t *testing.T) {
	password := randomID()
	s := serve(t, t.TempDir(), password, "[]")
	c := client()
	for path, media := range map[string]string{
		"staff/": "text/html", "staff/staff.css": "text/css", "staff/staff.js": "text/javascript",
	} {
		res, err := c.Get(s.URL + "/api/" + path)
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(res.Body)
		res.Body.Close()
		if err != nil || res.StatusCode != 200 || len(body) == 0 ||
			!strings.HasPrefix(res.Header.Get("Content-Type"), media) ||
			res.Header.Get("Content-Security-Policy") == "" || strings.Contains(string(body), password) {
			t.Fatalf("店员资源无效：%s", path)
		}
	}
	request(t, c, s, "staff/business.json", "", "", 404)
	req, _ := http.NewRequest("GET", s.URL+"/api/bookings", nil)
	req.Header.Set("Sec-Fetch-Site", "cross-site")
	res, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 403 || len(res.Cookies()) != 0 {
		t.Fatal("跨站请求不能替换顾客身份")
	}

	h, err := New(t.TempDir(), password, []byte("[]"))
	if err != nil {
		t.Fatal(err)
	}
	secure := httptest.NewTLSServer(h)
	defer secure.Close()
	for _, item := range []struct{ method, path, body, name string }{
		{"GET", "bookings", "", customerCookie},
		{"POST", "staff/login", fmt.Sprintf(`{"password":%q}`, password), staffCookie},
	} {
		req, _ := http.NewRequest(item.method, secure.URL+"/api/"+item.path, strings.NewReader(item.body))
		req.Header.Set("Content-Type", "application/json")
		res, err := secure.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		cookies := res.Cookies()
		if len(cookies) != 1 || cookies[0].Name != item.name || !cookies[0].Secure ||
			!cookies[0].HttpOnly || cookies[0].SameSite != http.SameSiteStrictMode || cookies[0].MaxAge <= 0 {
			t.Fatal("HTTPS 凭证属性错误")
		}
	}
}

func TestShopDateAndPrivacy(t *testing.T) {
	now := time.Date(2026, 12, 31, 15, 59, 59, 0, time.UTC)
	data := snapshot{Bookings: []bookingRecord{{
		Booking: booking{Date: "2027-01-01", Time: "14:00", Status: confirmed}, OwnerHash: "owner",
	}}}
	before, after := data.slots(now)[3], data.slots(now.Add(time.Second))[3]
	if before.Date != "2027-01-01" || before.Remaining != 0 || after.Date != "2027-01-02" || after.Remaining != 1 {
		t.Fatal("跨日后未使用门店当地日期独立计数")
	}
	if len(data.listBookings(viewer{})) != 0 {
		t.Fatal("空身份不能查看预约")
	}
}

func TestPersistenceFailsClosed(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "business.json")
	for _, corrupt := range []string{
		"{", "null", `{"schemaVersion":1}`,
		`{"schemaVersion":2,"paused":false,"bookings":[],"forms":[]}`,
		`{"schemaVersion":1,"paused":false,"bookings":[{}],"forms":[]}`,
		`{"schemaVersion":1,"paused":false,"bookings":[],"forms":null}`,
	} {
		if err := os.WriteFile(path, []byte(corrupt), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := New(dir, "", []byte("[]")); err == nil {
			t.Fatal("不应接收损坏或未来版本的数据")
		}
		if raw, err := os.ReadFile(path); err != nil || string(raw) != corrupt {
			t.Fatal("不应覆盖原文件")
		}
	}
	dir = filepath.Join(t.TempDir(), "test-data")
	s := serve(t, dir, "", testForms)
	c := client()
	body := reserveBody(t, request(t, c, s, "bookings", "", "", 200), "10:00")
	if err := os.Rename(dir, dir+".backup"); err != nil {
		t.Fatal(err)
	}
	key := randomID()
	request(t, c, s, "bookings", body, key, 500)
	res := request(t, c, s, "bookings", "", "", 200)
	if len(res.Bookings) != 0 || res.Slots[0].Remaining != res.Slots[0].Capacity {
		t.Fatal("失败写入改变了内存数据")
	}
	if err := os.Rename(dir+".backup", dir); err != nil {
		t.Fatal(err)
	}
	request(t, c, s, "bookings", body, key, 201)
	raw, err := os.ReadFile(filepath.Join(dir, "business.json"))
	if err != nil {
		t.Fatal(err)
	}
	u, _ := url.Parse(s.URL + "/api/bookings")
	if strings.Contains(string(raw), key) || strings.Contains(string(raw), c.Jar.Cookies(u)[0].Value) {
		t.Fatal("不应明文持久化凭证")
	}
}
