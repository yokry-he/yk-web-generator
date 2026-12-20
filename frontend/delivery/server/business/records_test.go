package business

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRecordsAccessAndReview(t *testing.T) {
	const config = `"records":{"name":"到店申请","access":"owner","workflow":"review"},`
	forms := strings.Replace(testForms, `"fields":`, config+`"fields":`, 1)
	for _, invalid := range []string{"public", "", "staffOnly"} {
		if _, err := parseForms([]byte(strings.Replace(forms, "owner", invalid, 1))); err == nil {
			t.Fatal("应拒绝错误的读取权限")
		}
	}
	dir, password := t.TempDir(), randomID()
	guest, other, key := client(), client(), randomID()
	s := serve(t, dir, password, testForms)
	request(t, guest, s, "forms", sampleForm, randomID(), 201)
	s.Close()
	s = serve(t, dir, password, forms)
	request(t, guest, s, "forms", sampleForm, key, 401)
	const own = "forms?formId=contact"
	for _, c := range []*http.Client{guest, other} {
		request(t, c, s, "forms/session", "{}", "", 200)
		if len(request(t, c, s, own, "", "", 200).Forms) != 0 {
			t.Fatal("不能查看旧表单的历史提交")
		}
	}
	entry := request(t, guest, s, "forms", sampleForm, key, 201)
	request(t, other, s, "forms", sampleForm, key, 409)
	request(t, guest, s, "forms?formId=missing", "", "", 404)
	if len(request(t, other, s, own, "", "", 200).Forms) != 0 {
		t.Fatal("不应泄露记录")
	}
	path := "staff/forms/" + entry.ID
	const approve = `{"status":"approved"}`
	request(t, guest, s, path, approve, "", 401)
	staff := loginAs(t, s, password)
	request(t, staff, s, path, `{"status":"pending"}`, "", 400)
	request(t, staff, s, path, approve, "", 200)
	request(t, staff, s, path, `{"status":"rejected"}`, "", 409)
	s.Close()
	s = serve(t, dir, password, forms)
	request(t, guest, s, "forms", sampleForm, key, 200)
	rows := request(t, guest, s, own, "", "", 200).Forms
	if len(rows) != 1 || rows[0].Status != "approved" || rows[0].ReviewedAt == nil || rows[0].Collection != "到店申请" {
		t.Fatal("审核结果未持久化")
	}
	s.Close()
	s = serve(t, dir, password, strings.Replace(forms, "owner", "staff", 1))
	request(t, guest, s, own, "", "", 405)
}

func TestConcurrentReview(t *testing.T) {
	db, err := openStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	item, _, p := db.submit("", digest(randomID()), submission{FormID: "apply", Title: "申请", Collection: "申请人", Status: pending, Fields: []fieldValue{{ID: "1", Label: "姓名", Value: "小林"}}})
	if p != nil {
		t.Fatal(p)
	}
	before := db.read()
	done := make(chan *problem, 2)
	for _, target := range []string{"approved", "rejected"} {
		go func() { _, p := db.review(item.ID, target); done <- p }()
	}
	a, b := <-done, <-done
	if a == nil {
		a, b = b, a
	}
	if a == nil || a.status != 409 || b != nil || before.Forms[0].Submission.Status != pending {
		t.Fatal("竞争审核必须只提交一次且不能改动旧快照")
	}
}

func TestReceiptLimitAndIsolation(t *testing.T) {
	const records = `"records":{"name":"意见箱","access":"owner","workflow":"receipt"},`
	config := strings.Replace(testForms, `"fields":`, records+`"fields":`, 1)
	second := strings.Replace(config, "contact", "feedback", 1)
	config = strings.TrimSuffix(config, "]") + "," + strings.TrimPrefix(second, "[")
	password, guest := randomID(), client()
	s := serve(t, t.TempDir(), password, config)
	request(t, guest, s, "forms/session", "{}", "", 200)
	var ids []string
	for i := 0; i < 21; i++ {
		result := request(t, guest, s, "forms", sampleForm, randomID(), 201)
		ids = append(ids, result.ID)
	}
	request(t, guest, s, "forms", strings.Replace(sampleForm, "contact", "feedback", 1), randomID(), 201)
	rows := request(t, guest, s, "forms?formId=contact", "", "", 200).Forms
	if len(rows) != 20 || rows[0].ID != ids[20] || rows[19].ID != ids[1] || rows[0].Status != "received" {
		t.Fatal("本人查询应以表单标识隔离并按倒序只返回最近 20 条")
	}
	staff := loginAs(t, s, password)
	request(t, staff, s, "staff/forms/"+rows[0].ID, `{"status":"approved"}`, "", 409)
	if len(request(t, staff, s, "staff/dashboard", "", "", 200).Forms) != 22 {
		t.Fatal("访客读取上限不应删除历史数据")
	}
}

func TestFormCrossSiteDenied(t *testing.T) {
	s, err := New(t.TempDir(), "", []byte(testForms))
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	r := httptest.NewRequest("GET", "/api/forms?formId=contact", nil)
	r.Header.Set("Sec-Fetch-Site", "cross-site")
	s.ServeHTTP(rec, r)
	if rec.Code != 403 {
		t.Fatal("跨站读取没有被阻止")
	}
}
