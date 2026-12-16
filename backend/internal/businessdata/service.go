package businessdata

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"yk-web-generator/backend/internal/builderapp"
)

type Service struct {
	db    *sql.DB
	slots chan struct{}
}

func NewService(db *sql.DB) *Service { return &Service{db: db, slots: make(chan struct{}, 16)} }

const connectionFields = "id,name,host_name,port_number,database_name,user_name,secret_ref,enabled"

type scanner interface{ Scan(...any) error }

func scanConnection(row scanner) (Connection, error) {
	var c Connection
	err := row.Scan(&c.ID, &c.Name, &c.Host, &c.Port, &c.Database, &c.User, &c.SecretRef, &c.Enabled)
	if errors.Is(err, sql.ErrNoRows) {
		return c, ErrNotFound
	}
	return c, err
}

func (s *Service) Connections(ctx context.Context, doc string) ([]Connection, error) {
	rows, err := s.db.QueryContext(ctx, "SELECT "+connectionFields+" FROM yk_business_connections WHERE document_id=? ORDER BY name,id", doc)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []Connection{}
	for rows.Next() {
		c, err := scanConnection(rows)
		if err != nil {
			return nil, err
		}
		result = append(result, c)
	}
	return result, rows.Err()
}

func (s *Service) CreateConnection(ctx context.Context, doc string, c Connection) (Connection, error) {
	if c.ID != "" {
		return Connection{}, ErrInvalid
	}
	c.Name = strings.TrimSpace(c.Name)
	if err := c.validate(); err != nil {
		return Connection{}, err
	}
	if c.Enabled {
		db, err := c.open()
		if err != nil {
			return Connection{}, err
		}
		defer db.Close()
		check, cancel := context.WithTimeout(ctx, queryTimeout)
		defer cancel()
		if err = db.PingContext(check); err != nil {
			return Connection{}, ErrUnavailable
		}
	}
	c.ID = "conn_" + rand.Text()
	_, err := s.db.ExecContext(ctx, "INSERT INTO yk_business_connections (document_id,"+connectionFields+") VALUES (?,?,?,?,?,?,?,?,?)", doc, c.ID, c.Name, c.Host, c.Port, c.Database, c.User, c.SecretRef, c.Enabled)
	return c, err
}

// SetEnabled 只允许启停，避免已发布的不可变修订被重定向至新目标。
func (s *Service) SetEnabled(ctx context.Context, doc, id string, enabled bool) (Connection, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Connection{}, err
	}
	defer tx.Rollback()
	c, err := scanConnection(tx.QueryRowContext(ctx, "SELECT "+connectionFields+" FROM yk_business_connections WHERE document_id=? AND id=? FOR UPDATE", doc, id))
	if err != nil {
		return Connection{}, err
	}
	if c.ID != id {
		return Connection{}, ErrNotFound
	}
	_, err = tx.ExecContext(ctx, "UPDATE yk_business_connections SET enabled=? WHERE document_id=? AND id=?", enabled, doc, id)
	if err != nil {
		return Connection{}, err
	}
	c.Enabled = enabled
	return c, tx.Commit()
}

func (s *Service) Catalog(ctx context.Context, doc string) ([]Query, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT q.id,q.definition_json FROM yk_business_queries q JOIN yk_business_connections c ON c.id=q.connection_id WHERE c.document_id=? AND c.enabled=1 ORDER BY q.id`, doc)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []Query{}
	for rows.Next() {
		var id string
		var raw []byte
		var def QueryInput
		if err := rows.Scan(&id, &raw); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(raw, &def); err != nil {
			return nil, err
		}
		result = append(result, Query{id, def.Name, def.Columns, def.Public})
	}
	return result, rows.Err()
}

func (s *Service) CreateQuery(ctx context.Context, doc string, q QueryInput) (Query, error) {
	q.Name = strings.TrimSpace(q.Name)
	if _, _, err := q.statement(); err != nil {
		return Query{}, err
	}
	c, err := scanConnection(s.db.QueryRowContext(ctx, "SELECT "+connectionFields+" FROM yk_business_connections WHERE document_id=? AND id=? AND enabled=1", doc, q.ConnectionID))
	if err != nil {
		return Query{}, err
	}
	if c.ID != q.ConnectionID {
		return Query{}, ErrNotFound
	}
	if _, err = s.execute(ctx, c, q); err != nil {
		return Query{}, err
	}
	data, err := json.Marshal(q)
	if err != nil {
		return Query{}, err
	}
	result := Query{"query_" + rand.Text(), q.Name, q.Columns, q.Public}
	_, err = s.db.ExecContext(ctx, `INSERT INTO yk_business_queries (id,connection_id,definition_json) VALUES (?,?,?)`, result.ID, c.ID, data)
	return result, err
}

// 作用域及启用状态在同一个平台库读取中确认；匿名调用还必须符合该修订的显式公开声明。
func (s *Service) lookup(ctx context.Context, doc, id string, public bool) (Connection, QueryInput, error) {
	var c Connection
	var def QueryInput
	if !builderapp.ValidRepositoryID(doc) || !builderapp.ValidRepositoryID(id) {
		return c, def, ErrNotFound
	}
	var queryID, documentID string
	var raw []byte
	err := s.db.QueryRowContext(ctx, `SELECT c.id,c.name,c.host_name,c.port_number,c.database_name,c.user_name,c.secret_ref,c.enabled,c.document_id,q.id,q.definition_json FROM yk_business_queries q JOIN yk_business_connections c ON c.id=q.connection_id WHERE c.document_id=? AND q.id=? AND c.enabled=1`, doc, id).Scan(&c.ID, &c.Name, &c.Host, &c.Port, &c.Database, &c.User, &c.SecretRef, &c.Enabled, &documentID, &queryID, &raw)
	if errors.Is(err, sql.ErrNoRows) {
		return c, def, ErrNotFound
	}
	if err != nil {
		return c, def, err
	}
	if err = json.Unmarshal(raw, &def); err != nil {
		return c, def, fmt.Errorf("解析查询声明: %w", err)
	}
	if documentID != doc || queryID != id || c.ID != def.ConnectionID || public && !def.Public {
		return c, def, ErrNotFound
	}
	if _, _, err = def.statement(); err != nil {
		return c, def, err
	}
	return c, def, nil
}

// PublicColumns 读取公开修订的输出契约，支持没有任何业务行时的发布校验。
func (s *Service) PublicColumns(ctx context.Context, doc, id string) ([]string, error) {
	_, def, err := s.lookup(ctx, doc, id, true)
	return def.Columns, err
}

// Resolve 以已登记修订读取实时业务行，public 为 true 时只接受显式公开的查询。
func (s *Service) Resolve(ctx context.Context, doc, id string, public bool) ([]map[string]string, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	c, q, err := s.lookup(ctx, doc, id, public)
	if err != nil {
		return nil, err
	}
	return s.execute(ctx, c, q)
}
