package storage

import (
	"errors"
	"net"
	"os"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"github.com/go-sql-driver/mysql"
	"yk-web-generator/backend/internal/builderapp"
	"yk-web-generator/backend/internal/businessdata"
)

// 使用既有的独占 Builder 测试库，覆盖真实 SQL、项目授权、不可变修订与 008 升降级。
func TestMySQLBusinessQueryLifecycle(t *testing.T) {
	db := builderIntegrationDB(t)
	ctx := t.Context()
	runner := MigrationRunner{DB: db, Migrations: DefaultMigrations()}
	if err := runner.Up(ctx, "008"); err != nil {
		t.Fatal(err)
	}
	if err := runner.Verify(ctx, "008"); err != nil {
		t.Fatal(err)
	}
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	doc := createIntegrationDocument(t, transactions, "business").Document.ID
	other := createIntegrationDocument(t, transactions, "second").Document.ID
	if _, err := db.ExecContext(ctx, "CREATE TABLE business_contract_fixture (title VARCHAR(50), cover MEDIUMTEXT, sale INT, position_id INT)"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := db.Exec("DROP TABLE business_contract_fixture"); err != nil {
			t.Error(err)
		}
	})
	cover := strings.Repeat("x", 65560)
	if _, err := db.ExecContext(ctx, "INSERT INTO business_contract_fixture VALUES ('私有商品',NULL,0,0),('在售乙',NULL,1,2),('在售甲',?,1,1)", cover); err != nil {
		t.Fatal(err)
	}
	cfg, err := mysql.ParseDSN(os.Getenv("BUILDER_MYSQL_TEST_DSN"))
	if err != nil {
		t.Fatal(err)
	}
	host, port, err := net.SplitHostPort(cfg.Addr)
	if err != nil {
		t.Fatal(err)
	}
	p, err := strconv.Atoi(port)
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("YK_BUSINESS_SECRET_TEST", cfg.Passwd)
	service := businessdata.NewService(db)
	c, err := service.CreateConnection(ctx, doc, businessdata.Connection{Name: "测试库", Host: host, Port: p, Database: cfg.DBName, User: cfg.User, SecretRef: "YK_BUSINESS_SECRET_TEST", Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	def := businessdata.QueryInput{Name: "在售", ConnectionID: c.ID, Table: "business_contract_fixture", Columns: []string{"title", "cover"}, FilterColumn: "sale", FilterValue: "1", OrderColumn: "position_id"}
	private, err := service.CreateQuery(ctx, doc, def)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := service.PublicColumns(ctx, doc, private.ID); !errors.Is(err, businessdata.ErrNotFound) {
		t.Fatalf("私有修订允许公开检查: %v", err)
	}
	if _, err := service.Resolve(ctx, doc, private.ID, true); !errors.Is(err, businessdata.ErrNotFound) {
		t.Fatalf("私有查询公开: %v", err)
	}
	rows, err := service.Resolve(ctx, doc, private.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 || len(rows[0]) != 2 || rows[0]["title"] != "在售甲" || rows[0]["cover"] != cover || rows[1]["cover"] != "" {
		t.Fatal("列投影、排序、NULL 或图片不符合契约")
	}
	def.Public = true
	public, err := service.CreateQuery(ctx, doc, def)
	if err != nil {
		t.Fatal(err)
	}
	if public.ID == private.ID {
		t.Fatal("登记覆盖旧修订")
	}
	if _, err := service.Resolve(ctx, other, public.ID, true); !errors.Is(err, businessdata.ErrNotFound) {
		t.Fatalf("跨项目访问: %v", err)
	}
	if _, err := service.CreateQuery(ctx, other, def); !errors.Is(err, businessdata.ErrNotFound) {
		t.Fatalf("跨项目注册: %v", err)
	}
	if _, err := db.ExecContext(ctx, "UPDATE business_contract_fixture SET sale=0"); err != nil {
		t.Fatal(err)
	}
	rows, err = service.Resolve(ctx, doc, public.ID, true)
	if err != nil || rows == nil || len(rows) != 0 {
		t.Fatalf("业务行修改后应返回空列表: %v", err)
	}
	columns, err := service.PublicColumns(ctx, doc, public.ID)
	if err != nil || !reflect.DeepEqual(columns, def.Columns) {
		t.Fatalf("空表仍应有字段契约: %v", err)
	}
	if _, err = service.SetEnabled(ctx, other, c.ID, false); !errors.Is(err, businessdata.ErrNotFound) {
		t.Fatalf("跨项目停用: %v", err)
	}
	if _, err = service.SetEnabled(ctx, doc, c.ID, false); err != nil {
		t.Fatal(err)
	}
	if _, err = service.Resolve(ctx, doc, public.ID, true); !errors.Is(err, businessdata.ErrNotFound) {
		t.Fatalf("停用后仍公开: %v", err)
	}
	if err := runner.Down(ctx, "007"); err != nil {
		t.Fatal(err)
	}
	if err := runner.Verify(ctx, "007"); err != nil {
		t.Fatal(err)
	}
	if _, err := transactions.ReadStore().GetDocument(ctx, doc); err != nil {
		t.Fatal(err)
	}
}
