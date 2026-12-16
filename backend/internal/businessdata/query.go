// Package businessdata 管理项目专属 MySQL 连接，在服务端执行已登记的只读查询与受控写操作。
package businessdata

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-sql-driver/mysql"
	"yk-web-generator/backend/internal/builderapp"
)

const (
	maxCellBytes   = 96 << 10
	maxResultBytes = 512 << 10
	queryTimeout   = 4 * time.Second
)

var (
	ErrInvalid     = errors.New("业务数据配置无效")
	ErrNotFound    = errors.New("业务数据连接或查询不存在，或未获准访问")
	ErrUnavailable = errors.New("业务数据库暂时不可用，请检查连接、凭据和查询字段")
	ErrSize        = errors.New("查询结果超过允许的大小，或包含非文本数据")
	identifier     = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]{0,63}$`)
	secretName     = regexp.MustCompile(`^YK_BUSINESS_SECRET_[A-Z][A-Z0-9_]{0,108}$`)
	hostLabel      = regexp.MustCompile(`^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$`)
)

type Connection struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Host      string `json:"host"`
	Port      int    `json:"port"`
	Database  string `json:"database"`
	User      string `json:"user"`
	SecretRef string `json:"secretRef"`
	Enabled   bool   `json:"enabled"`
}

func validName(name string) bool {
	return strings.TrimSpace(name) != "" && utf8.RuneCountInString(name) <= 100
}

func (c Connection) validate() error {
	if !validName(c.Name) || len(c.Host) == 0 || len(c.Host) > 253 || c.Port < 1 || c.Port > 65535 ||
		!identifier.MatchString(c.Database) || strings.TrimSpace(c.User) == "" ||
		utf8.RuneCountInString(c.User) > 32 || !secretName.MatchString(c.SecretRef) {
		return ErrInvalid
	}
	if net.ParseIP(c.Host) == nil {
		for _, part := range strings.Split(c.Host, ".") {
			if !hostLabel.MatchString(part) {
				return ErrInvalid
			}
		}
	}
	switch strings.ToLower(c.Database) {
	case "mysql", "sys", "information_schema", "performance_schema":
		return ErrInvalid
	}
	return nil
}

type QueryInput struct {
	Name         string   `json:"name"`
	ConnectionID string   `json:"connectionId"`
	Table        string   `json:"table"`
	Columns      []string `json:"columns"`
	FilterColumn string   `json:"filterColumn,omitempty"`
	FilterValue  string   `json:"filterValue,omitempty"`
	OrderColumn  string   `json:"orderColumn,omitempty"`
	Public       bool     `json:"public"`
}

type Query struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	Columns []string `json:"columns"`
	Public  bool     `json:"public"`
}

// statement 仅拼入通过单个标识符语法校验的表和列；等值条件作为独立驱动参数。
// 在 MySQL 内裁剪超长单元格至上限加一字节，Go 端可拒绝整个结果，同时限制读包大小。
func (q QueryInput) statement() (string, []any, error) {
	if !validName(q.Name) || !builderapp.ValidRepositoryID(q.ConnectionID) || !identifier.MatchString(q.Table) ||
		len(q.Columns) == 0 || len(q.Columns) > 16 || len(q.FilterValue) > 1024 {
		return "", nil, ErrInvalid
	}
	seen := map[string]bool{}
	fields := make([]string, 0, len(q.Columns))
	for _, c := range q.Columns {
		key := strings.ToLower(c)
		if !identifier.MatchString(c) || seen[key] {
			return "", nil, ErrInvalid
		}
		seen[key] = true
		fields = append(fields, fmt.Sprintf("LEFT(CAST(`%s` AS BINARY), %d)", c, maxCellBytes+1))
	}
	s := "SELECT /*+ MAX_EXECUTION_TIME(3000) */ " + strings.Join(fields, ", ") + " FROM `" + q.Table + "`"
	var args []any
	if q.FilterColumn != "" {
		if !identifier.MatchString(q.FilterColumn) {
			return "", nil, ErrInvalid
		}
		s += " WHERE `" + q.FilterColumn + "` = ?"
		args = append(args, q.FilterValue)
	} else if q.FilterValue != "" {
		return "", nil, ErrInvalid
	}
	if q.OrderColumn != "" {
		if !identifier.MatchString(q.OrderColumn) {
			return "", nil, ErrInvalid
		}
		s += " ORDER BY `" + q.OrderColumn + "` ASC"
	}
	return s + " LIMIT 100", args, nil
}

func (c Connection) config() (*mysql.Config, error) {
	if err := c.validate(); err != nil {
		return nil, err
	}
	password, ok := os.LookupEnv(c.SecretRef)
	if !ok || password == "" {
		return nil, ErrUnavailable
	}
	cfg := mysql.NewConfig()
	cfg.User = c.User
	cfg.Passwd = password
	cfg.Net = "tcp"
	cfg.Addr = net.JoinHostPort(c.Host, strconv.Itoa(c.Port))
	cfg.DBName = c.Database
	cfg.Timeout = queryTimeout
	cfg.ReadTimeout = queryTimeout
	cfg.WriteTimeout = queryTimeout
	// 远端业务库在发送认证数据前校验证书与主机名。本机演示允许回环 TCP。
	if !strings.EqualFold(c.Host, "localhost") && !net.ParseIP(c.Host).IsLoopback() {
		cfg.TLSConfig = "true"
	}
	return cfg, nil
}

func (c Connection) open() (*sql.DB, error) {
	cfg, err := c.config()
	if err != nil {
		return nil, err
	}
	connector, err := mysql.NewConnector(cfg)
	if err != nil {
		return nil, ErrUnavailable
	}
	db := sql.OpenDB(connector)
	db.SetMaxOpenConns(1)
	return db, nil
}

// execute 使用只读事务与请求超时。失败返回整个查询错误，避免部分结果被误当作完整目录。
func (s *Service) execute(ctx context.Context, c Connection, q QueryInput) ([]map[string]string, error) {
	statement, args, err := q.statement()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	select {
	case s.slots <- struct{}{}:
		defer func() { <-s.slots }()
	default:
		return nil, ErrUnavailable
	}
	db, err := c.open()
	if err != nil {
		return nil, err
	}
	defer db.Close()
	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, ErrUnavailable
	}
	defer tx.Rollback()
	rows, err := tx.QueryContext(ctx, statement, args...)
	if err != nil {
		return nil, ErrUnavailable
	}
	defer rows.Close()
	result := make([]map[string]string, 0)
	size := 2
	cells := make([]sql.RawBytes, len(q.Columns))
	dest := make([]any, len(cells))
	for i := range cells {
		dest[i] = &cells[i]
	}
	for rows.Next() {
		if err := rows.Scan(dest...); err != nil {
			return nil, ErrUnavailable
		}
		row := make(map[string]string, len(cells))
		for i, b := range cells {
			if len(b) > maxCellBytes || !utf8.Valid(b) {
				return nil, ErrSize
			}
			row[q.Columns[i]] = string(b)
		}
		data, err := json.Marshal(row)
		if err != nil {
			return nil, ErrSize
		}
		size += len(data) + 1
		if size > maxResultBytes {
			return nil, ErrSize
		}
		result = append(result, row)
	}
	if rows.Err() != nil || tx.Commit() != nil {
		return nil, ErrUnavailable
	}
	return result, nil
}
