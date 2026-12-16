package storage

import (
	"errors"
	"reflect"
	"testing"

	"yk-web-generator/backend/internal/authn"
)

func TestMySQLLoginAppearanceConcurrentPublication(t *testing.T) {
	db := builderIntegrationDB(t)
	ctx := t.Context()
	runner := MigrationRunner{DB: db, Migrations: DefaultMigrations()}
	if err := runner.Up(ctx, "010"); err != nil {
		t.Fatal(err)
	}
	if err := runner.Verify(ctx, "010"); err != nil {
		t.Fatal(err)
	}
	repo, err := NewMySQLAuthRepository(db)
	if err != nil {
		t.Fatal(err)
	}
	initial, err := repo.ReadLoginAppearance(ctx)
	if err != nil || !reflect.DeepEqual(initial, authn.DefaultLoginAppearance()) {
		t.Fatalf("初始快照 %+v, %v", initial, err)
	}
	if _, err := repo.PublishLoginAppearance(ctx, authn.LoginAppearance{}); !errors.Is(err, authn.ErrInvalidLoginAppearance) {
		t.Fatal(err)
	}
	// 并发首次 INSERT 和后续 UPDATE 都需保留一个赢家；两个实例读到同一份快照。
	other, err := NewMySQLAuthRepository(db)
	if err != nil {
		t.Fatal(err)
	}
	for _, revision := range []uint64{0, 1} {
		results := make(chan error, 2)
		variants := []authn.LoginAppearance{
			{EnabledIDs: []string{"login-paper", "login-ink"}, DefaultID: "login-ink", Revision: revision},
			{EnabledIDs: []string{"login-forest"}, DefaultID: "login-forest", Revision: revision},
		}
		for i, store := range []*MySQLAuthRepository{repo, other} {
			go func() { _, err := store.PublishLoginAppearance(ctx, variants[i]); results <- err }()
		}
		a, b := <-results, <-results
		if !(a == nil && errors.Is(b, authn.ErrLoginAppearanceConflict) || b == nil && errors.Is(a, authn.ErrLoginAppearanceConflict)) {
			t.Fatalf("竞争结果 %v / %v", a, b)
		}
		got, err := other.ReadLoginAppearance(ctx)
		if err != nil {
			t.Fatal(err)
		}
		for i := range variants {
			variants[i].Revision++
		}
		if !reflect.DeepEqual(got, variants[0]) && !reflect.DeepEqual(got, variants[1]) {
			t.Fatalf("更新不是完整快照 %+v", got)
		}
	}
	if err := runner.Down(ctx, "009"); err != nil {
		t.Fatal(err)
	}
	if err := runner.Verify(ctx, "009"); err != nil {
		t.Fatal(err)
	}
}
