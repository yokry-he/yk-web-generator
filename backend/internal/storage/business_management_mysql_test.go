package storage

import (
	"errors"
	"net"
	"os"
	"strconv"
	"testing"

	"github.com/go-sql-driver/mysql"
	"yk-web-generator/backend/internal/builderapp"
	"yk-web-generator/backend/internal/businessdata"
)

func TestMySQLBusinessManagementLifecycle(t *testing.T) {
	db := builderIntegrationDB(t)
	ctx := t.Context()
	runner := MigrationRunner{DB: db, Migrations: DefaultMigrations()}
	if err := runner.Up(ctx, "009"); err != nil {
		t.Fatal(err)
	}
	if err := runner.Verify(ctx, "009"); err != nil {
		t.Fatal(err)
	}
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	doc := createIntegrationDocument(t, transactions, "management").Document.ID
	other := createIntegrationDocument(t, transactions, "other").Document.ID
	_, err := db.ExecContext(ctx, "CREATE TABLE product_management_fixture (id BIGINT UNSIGNED PRIMARY KEY, title VARCHAR(80) NOT NULL, price INT UNSIGNED NOT NULL, listed TINYINT NOT NULL, rev BIGINT UNSIGNED NOT NULL) ENGINE=InnoDB")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, err := db.Exec("DROP TABLE product_management_fixture")
		if err != nil {
			t.Error(err)
		}
	})
	_, err = db.ExecContext(ctx, "INSERT INTO product_management_fixture VALUES (9007199254740992,'甲',50,1,1),(9007199254740993,'乙',51,0,1)")
	if err != nil {
		t.Fatal(err)
	}
	cfg, err := mysql.ParseDSN(os.Getenv("BUILDER_MYSQL_TEST_DSN"))
	if err != nil {
		t.Fatal(err)
	}
	// 可配置仅具备五列 SELECT 和三列 UPDATE 的测试账号，平台迁移仍使用原独占测试库账号。
	if dsn := os.Getenv("BUILDER_BUSINESS_TEST_WRITER_DSN"); dsn != "" {
		restricted, parseErr := mysql.ParseDSN(dsn)
		if parseErr != nil || restricted.Addr != cfg.Addr || restricted.DBName != cfg.DBName {
			t.Fatal("受限账号必须指向同一个独占测试库")
		}
		cfg = restricted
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
	svc := businessdata.NewService(db)
	conn, err := svc.CreateConnection(ctx, doc, businessdata.Connection{Name: "测试", Host: host, Port: p, Database: cfg.DBName, User: cfg.User, SecretRef: "YK_BUSINESS_SECRET_TEST", Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	def := businessdata.ActionInput{Name: "商品维护", ConnectionID: conn.ID, Table: "product_management_fixture", IDColumn: "id", TitleColumn: "title", PriceColumn: "price", ListedColumn: "listed", RevisionColumn: "rev"}
	invalid := def
	invalid.IDColumn = "price"
	invalid.PriceColumn = "id"
	if _, err := svc.CreateAction(ctx, doc, invalid); !errors.Is(err, businessdata.ErrInvalid) {
		t.Fatalf("非主键动作: %v", err)
	}
	act, err := svc.CreateAction(ctx, doc, def)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = svc.Action(ctx, other, act.ID); !errors.Is(err, businessdata.ErrNotFound) {
		t.Fatalf("跨文档动作: %v", err)
	}
	catalog, err := svc.Actions(ctx, doc)
	if err != nil || len(catalog) != 1 || catalog[0] != act {
		t.Fatalf("动作列表: %+v %v", catalog, err)
	}
	page, err := svc.Products(ctx, doc, act.ID, "")
	list := page.Rows
	if err != nil || len(list) != 2 || list[1].ID != "9007199254740993" || list[1].Listed {
		t.Fatalf("管理读取: %+v %v", list, err)
	}
	listed := true
	update := businessdata.ProductUpdate{ActionID: act.ID, ExpectedRevision: "1", PriceCents: "4294967296", Listed: &listed}
	if _, err = svc.UpdateProduct(ctx, doc, list[1].ID, update); !errors.Is(err, businessdata.ErrInvalid) {
		t.Fatalf("越界: %v", err)
	}
	update.PriceCents = "70"
	results := make(chan error, 2)
	for i := 0; i < 2; i++ {
		go func() { _, e := svc.UpdateProduct(ctx, doc, list[1].ID, update); results <- e }()
	}
	first, second := <-results, <-results
	if !((first == nil && errors.Is(second, businessdata.ErrConflict)) || (second == nil && errors.Is(first, businessdata.ErrConflict))) {
		t.Fatalf("并发修改: %v / %v", first, second)
	}
	page, err = svc.Products(ctx, doc, act.ID, "")
	list = page.Rows
	if err != nil || list[0].PriceCents != "50" || list[1].PriceCents != "70" || list[1].Revision != "2" || !list[1].Listed {
		t.Fatalf("事务结果: %+v %v", list, err)
	}
	// 相邻的 BIGINT 主键超过 JavaScript 的安全整数范围，游标仍须精确指向下一行。
	if _, err = db.ExecContext(ctx, `INSERT INTO product_management_fixture
   WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<101)
   SELECT 9007199254740993+n,'后续',15,0,1 FROM seq`); err != nil {
		t.Fatal(err)
	}
	page, err = svc.Products(ctx, doc, act.ID, "")
	if err != nil || len(page.Rows) != 100 || page.NextCursor != "9007199254741091" {
		t.Fatalf("管理页首批数量=%d，游标=%s，错误=%v", len(page.Rows), page.NextCursor, err)
	}
	page, err = svc.Products(ctx, doc, act.ID, page.NextCursor)
	if err != nil || len(page.Rows) != 3 || page.NextCursor != "" || page.Rows[0].ID != "9007199254741092" || page.Rows[2].ID != "9007199254741094" {
		t.Fatalf("第二页 %+v 错误=%v", page, err)
	}
	for _, cursor := range []string{"01", "-1", "18446744073709551616"} {
		if _, err = svc.Products(ctx, doc, act.ID, cursor); !errors.Is(err, businessdata.ErrInvalid) {
			t.Fatal("非法游标", cursor, err)
		}
	}
	if _, err = db.ExecContext(ctx, "ALTER TABLE product_management_fixture DROP PRIMARY KEY, ADD PRIMARY KEY(id,price)"); err != nil {
		t.Fatal(err)
	}
	if _, err = svc.UpdateProduct(ctx, doc, list[1].ID, update); !errors.Is(err, businessdata.ErrInvalid) {
		t.Fatalf("结构发生漂移: %v", err)
	}
	if _, err = svc.SetEnabled(ctx, doc, conn.ID, false); err != nil {
		t.Fatal(err)
	}
	if _, err = svc.Products(ctx, doc, act.ID, ""); !errors.Is(err, businessdata.ErrNotFound) {
		t.Fatalf("停用后仍可访问: %v", err)
	}
	if _, err = db.ExecContext(ctx, "INSERT INTO yk_users(id,email,display_name,password_hash,status) VALUES ('management_user','managed@example.org','管理测试','disabled','active')"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, e := db.Exec("DELETE FROM yk_users WHERE id='management_user'")
		if e != nil {
			t.Error(e)
		}
	})
	for _, access := range []string{"read", "edit", "none"} {
		if err = svc.SetMember(ctx, doc, "management_user", access); err != nil {
			t.Fatal(err)
		}
		list, err := svc.Members(ctx, doc, "managed@example.org")
		if err != nil || len(list) != 1 || list[0].Access != access {
			t.Fatalf("用户目录: %+v %v", list, err)
		}
		got, err := svc.Access(ctx, doc, "management_user")
		if err != nil || got != access {
			t.Fatalf("成员: %v %v", got, err)
		}
		got, err = svc.Access(ctx, other, "management_user")
		if err != nil || got != "none" {
			t.Fatalf("跨项目成员: %v %v", got, err)
		}
	}
	if err := runner.Down(ctx, "008"); err != nil {
		t.Fatal(err)
	}
	if err := runner.Verify(ctx, "008"); err != nil {
		t.Fatal(err)
	}
}
