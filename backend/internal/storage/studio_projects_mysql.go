package storage

import (
	"bytes"
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-sql-driver/mysql"

	"yk-web-generator/backend/internal/studioproject"
)

type studioStore struct{ db *sql.DB }

// NewStudioStore 复用已验收 012 的连接池，不执行迁移。owner 必须来自服务端认证会话。
func NewStudioStore(db *sql.DB) studioproject.VersionedStore {
	return &studioStore{db: db}
}

const studioSelect = "SELECT project_id, revision, updated_ms, document_json FROM yk_studio_projects WHERE owner_id = ?"
const studioGet = studioSelect + " AND project_id = ?"

// 列表只需要蓝图和展示字段；不要把所有设计树加载到 API 进程和浏览器。
const studioList = "SELECT project_id, revision, updated_ms, JSON_REMOVE(document_json, '$.design') FROM yk_studio_projects WHERE owner_id = ? ORDER BY updated_ms DESC, project_id DESC"

func validStudioID(id string) bool {
	return len(id) <= 256 && utf8.ValidString(id) && strings.TrimSpace(id) != ""
}

func (s *studioStore) validateOwner(owner string) error {
	if s.db == nil {
		return errors.New("Studio 项目数据库未配置")
	}
	// 不修剪、不折叠大小写，防止把不同的身份映射到同一键。
	if !validStudioID(owner) || utf8.RuneCountInString(owner) > 64 {
		return errors.New("Studio 项目所有者无效")
	}
	return nil
}

func validStudioDocument(document []byte) bool {
	return bytes.HasPrefix(bytes.TrimSpace(document), []byte("{")) && utf8.Valid(document) && json.Valid(document)
}

func scanStudioProject(row rowScanner) (studioproject.Record, error) {
	var r studioproject.Record
	var document []byte
	if err := row.Scan(&r.ID, &r.Revision, &r.Updated, &document); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return studioproject.Record{}, studioproject.ErrNotFound
		}
		return studioproject.Record{}, fmt.Errorf("读取 Studio 项目: %w", err)
	}
	if !validStudioID(r.ID) || r.Revision <= 0 || r.Updated <= 0 || !validStudioDocument(document) {
		return studioproject.Record{}, errors.New("Studio 项目记录不符合存储约定")
	}
	r.Document = document
	return r, nil
}

func (s *studioStore) List(ctx context.Context, owner string) ([]studioproject.Record, error) {
	if err := s.validateOwner(owner); err != nil {
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, studioList, owner)
	if err != nil {
		return nil, fmt.Errorf("查询 Studio 项目列表: %w", err)
	}
	defer rows.Close()
	records := make([]studioproject.Record, 0)
	for rows.Next() {
		record, err := scanStudioProject(rows)
		if err != nil {
			return nil, err
		}
		records = append(records, record)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("遍历 Studio 项目列表: %w", err)
	}
	return records, nil
}

func (s *studioStore) validateProject(owner, id string) error {
	if err := s.validateOwner(owner); err != nil {
		return err
	}
	if !validStudioID(id) {
		return errors.New("Studio 项目 ID 无效")
	}
	return nil
}

func (s *studioStore) Get(ctx context.Context, owner, id string) (studioproject.Record, error) {
	if err := s.validateProject(owner, id); err != nil {
		return studioproject.Record{}, err
	}
	return scanStudioProject(s.db.QueryRowContext(ctx, studioGet, owner, id))
}

func (s *studioStore) Save(ctx context.Context, owner, id string, expected int64, document json.RawMessage) (record studioproject.Record, err error) {
	if err := s.validateProject(owner, id); err != nil {
		return studioproject.Record{}, err
	}
	if !validStudioDocument(document) {
		return studioproject.Record{}, errors.New("Studio 草稿对象无效")
	}
	if expected < 0 || expected == math.MaxInt64 {
		return studioproject.Record{}, studioproject.ErrConflict
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return studioproject.Record{}, fmt.Errorf("开启 Studio 项目保存事务: %w", err)
	}
	defer func() {
		if rollbackErr := tx.Rollback(); rollbackErr != nil && !errors.Is(rollbackErr, sql.ErrTxDone) {
			err = errors.Join(err, fmt.Errorf("回滚 Studio 项目保存事务: %w", rollbackErr))
		}
	}()

	now := time.Now().UnixMilli()
	var result sql.Result
	var projectKey []byte
	if expected == 0 {
		// 不先检查空行，直接由业务唯一键仲裁并发创建，绝不覆盖已有草稿。
		projectKey = make([]byte, 16)
		rand.Read(projectKey)
		result, err = tx.ExecContext(ctx, `INSERT INTO yk_studio_projects
			(id, owner_id, project_id, document_json, revision, updated_ms)
			VALUES (?, ?, ?, ?, 1, ?)`, projectKey, owner, id, string(document), now)
		var duplicate *mysql.MySQLError
		if errors.As(err, &duplicate) && duplicate.Number == 1062 && duplicateKeyName(duplicate.Message) == studioOwnerProjectKey {
			return studioproject.Record{}, studioproject.ErrConflict
		}
	} else {
		projectKey, err = lockStudioRevision(ctx, tx, owner, id, expected)
		if err != nil {
			return studioproject.Record{}, err
		}
		result, err = tx.ExecContext(ctx, `UPDATE yk_studio_projects
			SET document_json = ?, revision = revision + 1, updated_ms = GREATEST(updated_ms, ?)
			WHERE owner_id = ? AND project_id = ? AND revision = ?`, string(document), now, owner, id, expected)
	}
	if err != nil {
		return studioproject.Record{}, fmt.Errorf("写入 Studio 项目: %w", err)
	}
	count, err := result.RowsAffected()
	if err != nil {
		return studioproject.Record{}, fmt.Errorf("确认 Studio 项目写入行数: %w", err)
	}
	if count != 1 {
		return studioproject.Record{}, fmt.Errorf("Studio 项目写入行数异常: %d", count)
	}
	if err := appendStudioRevision(ctx, tx, projectKey, expected+1); err != nil {
		return studioproject.Record{}, err
	}
	if cutoff := expected + 1 - studioRevisionLimit; cutoff > 0 {
		if _, err := tx.ExecContext(ctx, "DELETE FROM yk_studio_project_revisions WHERE project_key = ? AND revision <= ?", projectKey, cutoff); err != nil {
			return studioproject.Record{}, fmt.Errorf("淘汰 Studio 项目过期快照: %w", err)
		}
	}
	// MySQL 会规范化 JSON。持有写锁时读回本次快照，避免提交后读到下一次保存。
	record, err = scanStudioProject(tx.QueryRowContext(ctx, studioGet, owner, id))
	if err != nil {
		return studioproject.Record{}, err
	}
	if record.Revision != expected+1 || record.ID != id {
		return studioproject.Record{}, errors.New("Studio 项目写入结果不一致")
	}
	if err := tx.Commit(); err != nil {
		return studioproject.Record{}, fmt.Errorf("提交 Studio 项目保存事务: %w", err)
	}
	return record, nil
}
