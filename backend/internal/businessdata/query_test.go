package businessdata

import (
	"errors"
	"strings"
	"testing"
)

func TestReadPlanRestrictsProjectionAndBindsFilter(t *testing.T) {
	q := QueryInput{Name: "上架目录", ConnectionID: "conn_1", Table: "products", Columns: []string{"title", "price"}, FilterColumn: "on_sale", FilterValue: "yes", OrderColumn: "sort_order", Public: true}
	statement, args, err := q.statement()
	if err != nil || !strings.Contains(statement, "FROM `products` WHERE `on_sale` = ? ORDER BY `sort_order` ASC LIMIT 100") || len(args) != 1 || args[0] != "yes" || strings.Contains(statement, "yes") {
		t.Fatalf("plan=%q args=%v err=%v", statement, args, err)
	}
	for _, modify := range []func(*QueryInput){
		func(q *QueryInput) { q.Table = "other.products" }, func(q *QueryInput) { q.Columns = []string{"*"} }, func(q *QueryInput) { q.Columns = []string{"Name", "name"} }, func(q *QueryInput) { q.OrderColumn = "id DESC" }, func(q *QueryInput) { q.FilterColumn = "" }, func(q *QueryInput) { q.Columns = nil },
	} {
		invalid := q
		modify(&invalid)
		if _, _, err := invalid.statement(); !errors.Is(err, ErrInvalid) {
			t.Fatalf("accepted %+v", invalid)
		}
	}
}
func TestConnectionLimitsEnvironmentNamespaceAndAddress(t *testing.T) {
	c := Connection{Name: "商品", Host: "127.0.0.1", Port: 3306, Database: "catalog", User: "reader", SecretRef: "YK_BUSINESS_SECRET_CATALOG", Enabled: true}
	if err := c.validate(); err != nil {
		t.Fatal(err)
	}
	for _, change := range []func(*Connection){func(c *Connection) { c.SecretRef = "PATH" }, func(c *Connection) { c.Host = "host:123" }, func(c *Connection) { c.Database = "mysql" }, func(c *Connection) { c.Port = 65536 }} {
		invalid := c
		change(&invalid)
		if invalid.validate() == nil {
			t.Fatalf("accepted %+v", invalid)
		}
	}
}

func TestTrustedTLSRequiredOutsideLoopback(t *testing.T) {
	t.Setenv("YK_BUSINESS_SECRET_TEST", "test-only")
	c := Connection{Name: "商品", Port: 3306, Database: "catalog", User: "reader", SecretRef: "YK_BUSINESS_SECRET_TEST", Enabled: true}
	for _, tc := range []struct{ host, want string }{{"127.0.0.1", ""}, {"::1", ""}, {"localhost", ""}, {"catalog.internal", "true"}, {"10.1.2.3", "true"}} {
		c.Host = tc.host
		cfg, err := c.config()
		if err != nil || cfg.TLSConfig != tc.want {
			t.Fatalf("host %s 应使用 TLS 模式 %q", tc.host, tc.want)
		}
	}
}
