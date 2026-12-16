package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/go-sql-driver/mysql"
	"yk-web-generator/backend/internal/authn"
)

func (r *MySQLAuthRepository) ReadLoginAppearance(ctx context.Context) (authn.LoginAppearance, error) {
	catalog, err := authn.CurrentLoginCatalog()
	if err != nil {
		return authn.LoginAppearance{}, err
	}
	var p authn.LoginAppearance
	var ids []byte
	err = r.db.QueryRowContext(ctx, "SELECT enabled_ids_json,default_id,revision FROM yk_login_appearance WHERE id=1").Scan(&ids, &p.DefaultID, &p.Revision)
	if errors.Is(err, sql.ErrNoRows) {
		return authn.InitialLoginAppearance(catalog), nil
	}
	if err != nil {
		return authn.LoginAppearance{}, fmt.Errorf("读取登录外观: %w", err)
	}
	if err = json.Unmarshal(ids, &p.EnabledIDs); err != nil || !p.ValidFor(catalog) {
		return authn.LoginAppearance{}, errors.New("已发布登录外观不符合当前主题目录")
	}
	return p, nil
}

func (r *MySQLAuthRepository) PublishLoginAppearance(ctx context.Context, p authn.LoginAppearance) (authn.LoginAppearance, error) {
	catalog, err := authn.CurrentLoginCatalog()
	if err != nil {
		return authn.LoginAppearance{}, err
	}
	if !p.ValidFor(catalog) {
		return authn.LoginAppearance{}, authn.ErrInvalidLoginAppearance
	}
	ids, err := json.Marshal(p.EnabledIDs)
	if err != nil {
		return authn.LoginAppearance{}, err
	}
	// 首次发布由单行主键仲裁。后续通过带预期版本的 UPDATE 同时替换列表和默认值；
	// 两条路径都只有一个写语句，跨进程竞争时仅一个提交可以成功。
	var result sql.Result
	if p.Revision == 0 {
		result, err = r.db.ExecContext(ctx, "INSERT INTO yk_login_appearance(id,enabled_ids_json,default_id,revision) VALUES (1,?,?,1)", ids, p.DefaultID)
		var mysqlErr *mysql.MySQLError
		if errors.As(err, &mysqlErr) && mysqlErr.Number == 1062 {
			return authn.LoginAppearance{}, authn.ErrLoginAppearanceConflict
		}
	} else {
		result, err = r.db.ExecContext(ctx, "UPDATE yk_login_appearance SET enabled_ids_json=?,default_id=?,revision=revision+1 WHERE id=1 AND revision=?", ids, p.DefaultID, p.Revision)
	}
	if err != nil {
		return authn.LoginAppearance{}, fmt.Errorf("发布登录外观: %w", err)
	}
	rows, err := result.RowsAffected()
	if err != nil {
		return authn.LoginAppearance{}, err
	}
	if rows == 0 {
		return authn.LoginAppearance{}, authn.ErrLoginAppearanceConflict
	}
	p.Revision++
	return p, nil
}
