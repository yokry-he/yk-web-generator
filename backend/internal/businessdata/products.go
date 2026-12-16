package businessdata

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"unicode/utf8"
)

var ErrConflict = errors.New("商品修订已变化，请重新读取后再提交")

type Product struct {
	ID         string `json:"id"`
	Title      string `json:"title"`
	PriceCents string `json:"priceCents"`
	Listed     bool   `json:"listed"`
	Revision   string `json:"revision"`
}

type ProductUpdate struct {
	ActionID         string `json:"actionId"`
	ExpectedRevision string `json:"expectedRevision"`
	PriceCents       string `json:"priceCents"`
	Listed           *bool  `json:"listed"`
}

func unsignedValue(s string) (uint64, bool) {
	value, err := strconv.ParseUint(s, 10, 64)
	return value, err == nil && strconv.FormatUint(value, 10) == s
}

// quote 只接收已经由 ActionInput.validate 检查过的单个标识符。
func quote(identifier string) string { return "`" + identifier + "`" }

func (a ActionInput) projection() string {
	return strings.Join([]string{quote(a.IDColumn), fmt.Sprintf("LEFT(CAST(%s AS BINARY), %d)", quote(a.TitleColumn), maxCellBytes+1), quote(a.PriceColumn), quote(a.ListedColumn), quote(a.RevisionColumn)}, ",")
}

func readProduct(row scanner) (Product, error) {
	var p Product
	var listed int
	err := row.Scan(&p.ID, &p.Title, &p.PriceCents, &listed, &p.Revision)
	if errors.Is(err, sql.ErrNoRows) {
		return p, ErrNotFound
	}
	if err != nil {
		return p, ErrUnavailable
	}
	if len(p.Title) > maxCellBytes || !utf8.ValidString(p.Title) {
		return p, ErrSize
	}
	for _, s := range []string{p.ID, p.Revision, p.PriceCents} {
		if _, ok := unsignedValue(s); !ok {
			return p, ErrInvalid
		}
	}
	if listed != 0 && listed != 1 {
		return p, ErrInvalid
	}
	p.Listed = listed == 1
	return p, nil
}

type productLimits struct{ price, revision uint64 }
type productColumn struct{ dataType, columnType, nullable, extra string }

func (c productColumn) maxInteger() (uint64, bool) {
	bits := map[string]uint{"tinyint": 8, "smallint": 16, "mediumint": 24, "int": 32, "bigint": 64}[c.dataType]
	if bits == 0 {
		return 0, false
	}
	if !strings.Contains(c.columnType, "unsigned") {
		bits--
	}
	return (uint64(1) << bits) - 1, true
}

// 首先读取零行取得事务级元数据锁，之后校验同一张表的引擎、唯一主键、列及数值边界。
// 业务库所有者改表后，随后请求需重新通过契约检查。InnoDB 支持事务回滚及并发行锁。
func (a ActionInput) limits(ctx context.Context, tx *sql.Tx) (productLimits, error) {
	var limits productLimits
	probe, err := tx.QueryContext(ctx, "SELECT "+a.projection()+" FROM "+quote(a.Table)+" LIMIT 0")
	if err != nil {
		return limits, ErrUnavailable
	}
	if err = probe.Close(); err != nil {
		return limits, ErrUnavailable
	}
	var engine, pk string
	var keyCount int
	err = tx.QueryRowContext(ctx, `SELECT t.engine,COUNT(s.seq_in_index),COALESCE(MIN(s.column_name),'')
        FROM information_schema.tables t LEFT JOIN information_schema.statistics s
          ON s.table_schema=t.table_schema AND s.table_name=t.table_name AND s.index_name='PRIMARY'
        WHERE t.table_schema=DATABASE() AND t.table_name=BINARY ? GROUP BY t.engine`, a.Table).Scan(&engine, &keyCount, &pk)
	if err != nil {
		return limits, ErrUnavailable
	}
	if engine != "InnoDB" || keyCount != 1 || !strings.EqualFold(pk, a.IDColumn) {
		return limits, ErrInvalid
	}
	rows, err := tx.QueryContext(ctx, `SELECT column_name,data_type,column_type,is_nullable,extra FROM information_schema.columns
        WHERE table_schema=DATABASE() AND table_name=BINARY ? AND column_name IN (?,?,?,?,?)`, a.Table, a.IDColumn, a.TitleColumn, a.PriceColumn, a.ListedColumn, a.RevisionColumn)
	if err != nil {
		return limits, ErrUnavailable
	}
	defer rows.Close()
	cols := map[string]productColumn{}
	for rows.Next() {
		var c productColumn
		var name string
		if err := rows.Scan(&name, &c.dataType, &c.columnType, &c.nullable, &c.extra); err != nil {
			return limits, ErrUnavailable
		}
		if c.nullable != "NO" {
			return limits, ErrInvalid
		}
		cols[strings.ToLower(name)] = c
	}
	if err := rows.Err(); err != nil {
		return limits, ErrUnavailable
	}
	if len(cols) != 5 {
		return limits, ErrInvalid
	}
	col := func(s string) productColumn { return cols[strings.ToLower(s)] }
	if _, ok := col(a.IDColumn).maxInteger(); !ok {
		return limits, ErrInvalid
	}
	switch col(a.TitleColumn).dataType {
	case "char", "varchar", "tinytext", "text", "mediumtext", "longtext":
	default:
		return limits, ErrInvalid
	}
	if col(a.ListedColumn).dataType != "tinyint" {
		return limits, ErrInvalid
	}
	for _, name := range []string{a.PriceColumn, a.ListedColumn, a.RevisionColumn} {
		if strings.Contains(col(name).extra, "GENERATED") || strings.Contains(col(name).extra, "auto_increment") {
			return limits, ErrInvalid
		}
	}
	var ok bool
	if limits.price, ok = col(a.PriceColumn).maxInteger(); !ok {
		return limits, ErrInvalid
	}
	if limits.revision, ok = col(a.RevisionColumn).maxInteger(); !ok {
		return limits, ErrInvalid
	}
	return limits, nil
}

func (s *Service) productTx(ctx context.Context, c Connection, a ActionInput, readonly bool, fn func(context.Context, *sql.Tx, productLimits) error) error {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	select {
	case s.slots <- struct{}{}:
		defer func() { <-s.slots }()
	default:
		return ErrUnavailable
	}
	db, err := c.open()
	if err != nil {
		return err
	}
	defer db.Close()
	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: readonly})
	if err != nil {
		return ErrUnavailable
	}
	defer tx.Rollback()
	limits, err := a.limits(ctx, tx)
	if err != nil {
		return err
	}
	if err = fn(ctx, tx, limits); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return ErrUnavailable
	}
	return nil
}

type ProductPage struct {
	Action     Action
	Rows       []Product
	NextCursor string
}

// Products 按唯一主键的数值顺序续读。额外一行用于判断是否还有下一页，游标始终指向本页最后一行。
func (s *Service) Products(ctx context.Context, doc, id, after string) (ProductPage, error) {
	if after != "" {
		if _, ok := unsignedValue(after); !ok {
			return ProductPage{}, ErrInvalid
		}
	}
	c, a, err := s.lookupAction(ctx, doc, id)
	if err != nil {
		return ProductPage{}, err
	}
	page := ProductPage{Action: Action{ID: id, Name: a.Name}, Rows: []Product{}}
	err = s.productTx(ctx, c, a, true, func(ctx context.Context, tx *sql.Tx, _ productLimits) error {
		const pageSize = 100
		q := "SELECT " + a.projection() + " FROM " + quote(a.Table)
		var args []any
		if after != "" {
			q += " WHERE " + quote(a.IDColumn) + ">CAST(? AS UNSIGNED)"
			args = append(args, after)
		}
		q += " ORDER BY " + quote(a.IDColumn) + " LIMIT " + strconv.Itoa(pageSize+1)
		rows, err := tx.QueryContext(ctx, q, args...)
		if err != nil {
			return ErrUnavailable
		}
		defer rows.Close()
		size := 2
		for rows.Next() {
			if len(page.Rows) == pageSize {
				page.NextCursor = page.Rows[len(page.Rows)-1].ID
				break
			}
			p, err := readProduct(rows)
			if err != nil {
				return err
			}
			raw, err := json.Marshal(p)
			if err != nil {
				return ErrSize
			}
			size += len(raw) + 1
			if size > maxResultBytes {
				if len(page.Rows) == 0 {
					return ErrSize
				}
				page.NextCursor = page.Rows[len(page.Rows)-1].ID
				break
			}
			page.Rows = append(page.Rows, p)
		}
		if rows.Err() != nil {
			return ErrUnavailable
		}
		return nil
	})
	if err != nil {
		return ProductPage{}, err
	}
	return page, nil
}

// UpdateProduct 只更新指定主键及修订的记录。以无符号整数绑定精确比较超出 JS 安全范围的编号。
// 写后在同一事务重读，只有提交成功才向调用方返回新修订。连接中断时客户端需先重读再决定是否重试。
func (s *Service) UpdateProduct(ctx context.Context, doc, id string, u ProductUpdate) (Product, error) {
	_, validID := unsignedValue(id)
	price, validPrice := unsignedValue(u.PriceCents)
	revision, validRevision := unsignedValue(u.ExpectedRevision)
	if !validID || !validPrice || !validRevision || u.Listed == nil {
		return Product{}, ErrInvalid
	}
	c, a, err := s.lookupAction(ctx, doc, u.ActionID)
	if err != nil {
		return Product{}, err
	}
	var updated Product
	err = s.productTx(ctx, c, a, false, func(ctx context.Context, tx *sql.Tx, limits productLimits) error {
		if price > limits.price || revision >= limits.revision {
			return ErrInvalid
		}
		revisionColumn := quote(a.RevisionColumn)
		q := "UPDATE " + quote(a.Table) +
			" SET " + quote(a.PriceColumn) + "=?, " + quote(a.ListedColumn) + "=?, " + revisionColumn + "=" + revisionColumn + "+1" +
			" WHERE " + quote(a.IDColumn) + "=CAST(? AS UNSIGNED) AND " + revisionColumn + "=CAST(? AS UNSIGNED)"
		res, err := tx.ExecContext(ctx, q, u.PriceCents, *u.Listed, id, u.ExpectedRevision)
		if err != nil {
			return ErrUnavailable
		}
		n, err := res.RowsAffected()
		if err != nil {
			return ErrUnavailable
		}
		if n != 1 {
			return ErrConflict
		}
		updated, err = readProduct(tx.QueryRowContext(ctx, "SELECT "+a.projection()+" FROM "+quote(a.Table)+" WHERE "+quote(a.IDColumn)+"=CAST(? AS UNSIGNED)", id))
		if err != nil {
			return err
		}
		if updated.Revision != strconv.FormatUint(revision+1, 10) || updated.PriceCents != u.PriceCents || updated.Listed != *u.Listed {
			return ErrUnavailable
		}
		return nil
	})
	if err != nil {
		return Product{}, err
	}
	return updated, nil
}
