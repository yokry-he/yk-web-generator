package main

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

type sampleTransport func(*http.Request) (*http.Response, error)

func (f sampleTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestAdapterProjection(t *testing.T) {
	a := adapter{URL: "https://example.org/items?p=2", Path: "data.rows", Columns: map[string]string{"title": "name", "count": "metrics.total"}, Bearer: true, Token: "demo"}
	reply := `{"data":{"rows":[{"name":"项目","metrics":{"total":30},"private":"禁止透传"}]}}`
	c := &http.Client{Transport: sampleTransport(func(r *http.Request) (*http.Response, error) {
		if r.Header.Get("Authorization") != "Bearer demo" || r.URL.RawQuery != "p=2" || r.Method != "GET" {
			t.Fatal("请求未使用固定配置")
		}
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(reply))}, nil
	})}
	if got, e := a.read(context.Background(), c); e != nil || string(got) != `[{"count":"30","title":"项目"}]` {
		t.Fatalf("投影错误: %s %v", got, e)
	}
	for _, s := range []string{`{"data":{"rows":[{}]}}`, `{}`, reply + "{}", strings.Repeat(" ", 256*1024) + reply} {
		reply = s
		if _, e := a.read(context.Background(), c); e == nil {
			t.Fatal("接受不完整或过大的数据")
		}
	}
}
func TestAdapterRestrictions(t *testing.T) {
	for _, ip := range []string{"::1", "::ffff:192.168.1.1", "10.0.0.1", "127.0.0.1", "169.254.169.254", "100.64.1.2", "192.0.2.1"} {
		if externalAddr(ip) {
			t.Fatal(ip)
		}
	}
	if !externalAddr("1.1.1.1") {
		t.Fatal("公网地址应可用")
	}
	raw := `[{"id":"news","url":"https://example.org/list","path":"data","columns":{"a":"name","b":"value"}}]`
	data := []byte(`{"news":[{"a":"1","b":"2"}]}`)
	if _, err := withAdapters(nil, raw, data, ""); err != nil {
		t.Fatal(err)
	}
	if _, err := withAdapters(nil, raw, data, "news"); err == nil {
		t.Fatal("未阻止重名")
	}
	for _, s := range []string{strings.Replace(raw, "https", "http", 1), strings.Replace(raw, "example", "user@example", 1), strings.Replace(raw, "news", "bad", 1), strings.Replace(raw, "name", "x..y", 1)} {
		if _, err := withAdapters(nil, s, data, ""); err == nil {
			t.Fatal("不应接受此配置")
		}
	}
}
