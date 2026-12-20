package business

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestFormConfigAndSubmission(t *testing.T) {
	for _, invalid := range []string{
		"", "null", "{}", "[{}]", `[{"id":"x","fields":[]}]`,
		testForms + "[]", testForms[:len(testForms)-1] + "," + testForms[1:],
		strings.Replace(testForms, `"required":true`, `"required":null`, 1),
		strings.Replace(testForms, `,"required":true`, "", 1),
		strings.Replace(testForms, `"name"`, `"mail"`, 1),
		strings.Replace(testForms, `"email"`, `"number"`, 1),
		strings.Replace(testForms, `"邮箱"`, `" "`, 1),
	} {
		if _, err := New(t.TempDir(), "", []byte(invalid)); err == nil {
			t.Error("错误配置未阻止启动")
		}
	}
	dir, password, key := t.TempDir(), randomID(), randomID()
	s := serve(t, dir, password, testForms)
	guest := client()
	for _, change := range [][2]string{
		{`"contact"`, `"other"`}, {`"formId"`, `"FormId"`},
		{`"fields"`, `"title":"伪造标题","fields"`},
		{`"fields"`, `"fields":{},"fields"`},
		{`"name"`, `"name":"A","name"`}, {`"name"`, `"na\u006de":"A","name"`},
		{`"name"`, `"extra":"","name"`}, {`"name"`, `"label":"伪造标签","name"`},
		{`,"note":"第一行\n第二行"`, ""}, {`"小林"`, "null"},
		{`"小林"`, "42"}, {`"小林"`, `{"label":"姓名","value":"小林"}`},
	} {
		body := strings.Replace(sampleForm, change[0], change[1], 1)
		request(t, guest, s, "forms", body, key, 400)
	}
	for _, tc := range []struct{ old, value, field string }{
		{"lin@example.com", "abc@", "mail"}, {"lin@example.com", "a@b,c@d", "mail"},
		{"lin@example.com", strings.Repeat("a", 251) + "@e.co", "mail"},
		{"小林", " ", "name"}, {"小林", `林\n先生`, "name"},
		{"小林", strings.Repeat("林", 501), "name"},
		{`第一行\n第二行`, strings.Repeat("字", 2001), "note"},
	} {
		body := strings.Replace(sampleForm, tc.old, tc.value, 1)
		if bad := request(t, guest, s, "forms", body, key, 400); bad.FieldID != tc.field {
			t.Errorf("错误应关联到字段 %s", tc.field)
		}
	}
	first := request(t, guest, s, "forms", sampleForm, key, 201)
	if first.ID == "" || first.Forms != nil {
		t.Fatal("顾客只能收到提交回执")
	}
	request(t, guest, s, "forms", strings.Replace(sampleForm, "小林", "小马", 1), key, 409)
	request(t, guest, s, "forms", "", "", 405)
	request(t, guest, s, "staff/dashboard", "", "", 401)
	s.Close()

	renamed := strings.Replace(testForms, "邮箱", "联系邮箱", 1)
	s = serve(t, dir, password, renamed)
	if replay := request(t, guest, s, "forms", sampleForm, key, 200); replay.ID != first.ID {
		t.Fatal("配置变化不应重复写入相同内容")
	}
	request(t, guest, s, "forms", strings.Replace(sampleForm, `第一行\n第二行`, "", 1), randomID(), 201)
	s.Close()
	s = serve(t, dir, password, "[]")
	request(t, guest, s, "forms", sampleForm, randomID(), 400)
	staff := loginAs(t, s, password)
	got := request(t, staff, s, "staff/dashboard", "", "", 200)
	if len(got.Forms) != 2 || got.Forms[0].Fields[0].Label != "联系邮箱" ||
		got.Forms[1].Fields[0].Label != "邮箱" || got.Forms[1].Fields[0].Value != "lin@example.com" ||
		got.Forms[1].Fields[2].Value != "第一行\n第二行" || got.Forms[1].Title != "联系门店" {
		t.Fatal("历史标签、顺序或多行内容丢失")
	}
}

func TestRequestBoundaries(t *testing.T) {
	password := randomID()
	s := serve(t, t.TempDir(), password, testForms)
	staff := loginAs(t, s, password)
	for _, tc := range []struct {
		header, value string
		status        int
	}{
		{"Origin", "https://external.invalid", 403}, {"Origin", "null", 403},
		{"Sec-Fetch-Site", "cross-site", 403}, {"Sec-Fetch-Site", "same-site", 403},
		{"Content-Type", "text/plain", 415}, {"Content-Type", "", 415},
	} {
		req, _ := http.NewRequest("POST", s.URL+"/api/staff/settings", strings.NewReader(`{"paused":true}`))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set(tc.header, tc.value)
		res, err := staff.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != tc.status {
			t.Errorf("%s 应被拒绝，实际 %d", tc.header, res.StatusCode)
		}
	}
	for _, invalid := range []string{
		"null", "{}", `{"paused":null}`, `{"paused":true}{}`, `{"paused":true,"Paused":true}`,
		`{"paused":true,"extra":0}`, `{"paused":true,"paused":false}`,
	} {
		request(t, staff, s, "staff/settings", invalid, "", 400)
	}
	c := client()
	catalog := request(t, c, s, "bookings", "", "", 200)
	if catalog.Paused {
		t.Fatal("非法请求修改了状态")
	}
	body := reserveBody(t, catalog, "10:00")
	request(t, c, s, "bookings", body, "", 400)
	request(t, c, s, "forms", sampleForm, "bad", 400)
	request(t, c, s, "forms", strings.Repeat("a", 100<<10), randomID(), 413)
	for _, invalid := range []string{
		body + "null", strings.Replace(body, "小林", "  ", 1),
		strings.Replace(body, "小林", strings.Repeat("人", 25), 1),
		strings.Replace(body, "小林", "\xff", 1),
		strings.Replace(body, "10:00", "01:00", 1),
		strings.Replace(body, catalog.Slots[0].Date, "2020-01-01", 1),
		strings.Replace(body, "{", `{"status":"confirmed",`, 1),
	} {
		request(t, c, s, "bookings", invalid, randomID(), 400)
	}
	b := request(t, c, s, "bookings", body, randomID(), 201).Booking
	if got := request(t, c, s, "bookings", body, randomID(), 409); got.Code != "already_booked" {
		t.Fatal("重复预约同一时段")
	}
	request(t, staff, s, "staff/bookings/"+b.ID, `{"status":"other"}`, "", 400)
	request(t, staff, s, "staff/bookings/"+b.ID, `{"status":"cancelled"}`, "", 200)
}

func TestConcurrentLastSeatAndRetries(t *testing.T) {
	password := randomID()
	s := serve(t, t.TempDir(), password, testForms)
	staff := loginAs(t, s, password)
	const n = 20
	clients := make([]*http.Client, n)
	var catalog response
	for i := range clients {
		clients[i] = client()
		catalog = request(t, clients[i], s, "bookings", "", "", 200)
	}
	for _, tc := range []struct {
		path, body string
		shared     bool
	}{
		{"bookings", reserveBody(t, catalog, "14:00"), false},
		{"bookings", reserveBody(t, catalog, "10:00"), true},
		{"forms", sampleForm, true},
	} {
		key := randomID()
		start := make(chan struct{})
		type result struct {
			status int
			body   response
			err    error
		}
		done := make(chan result, n)
		for _, c := range clients {
			go func() {
				id := key
				target := clients[0]
				if !tc.shared {
					id, target = randomID(), c
				}
				req, _ := http.NewRequest("POST", s.URL+"/api/"+tc.path, strings.NewReader(tc.body))
				req.Header.Set("Content-Type", "application/json")
				req.Header.Set("Idempotency-Key", id)
				<-start
				res, err := target.Do(req)
				if err != nil {
					done <- result{err: err}
					return
				}
				defer res.Body.Close()
				out := result{status: res.StatusCode}
				out.err = json.NewDecoder(res.Body).Decode(&out.body)
				done <- out
			}()
		}
		close(start)
		created := 0
		ids := map[string]bool{}
		for range n {
			got := <-done
			if got.err != nil {
				t.Fatal(got.err)
			}
			if got.status == 201 {
				created++
			} else if tc.shared && got.status != 200 || !tc.shared && (got.status != 409 || got.body.Code != "full") {
				t.Fatalf("并发结果异常 %s %d %s", tc.path, got.status, got.body.Code)
			}
			if got.status < 300 {
				ids[got.body.ID+got.body.Booking.ID] = true
			}
		}
		if created != 1 || len(ids) != 1 || ids[""] {
			t.Fatalf("并发写入 %s 产生 %d 条新记录、%d 个不同 ID", tc.path, created, len(ids))
		}
	}
	got := request(t, staff, s, "staff/dashboard", "", "", 200)
	if len(got.Bookings) != 2 || len(got.Forms) != 1 {
		t.Fatal("数据量与并发成功请求不一致")
	}
}
