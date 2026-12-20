package storage

import (
	"context"
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"

	"yk-web-generator/backend/internal/studioproject"
)

const studioRevisionLimit = 20

// 先按账号锁定项目再判断版本，避免两个窗口同时补录 011 原稿。冲突时不写历史。
func lockStudioRevision(ctx context.Context, tx *sql.Tx, owner, id string, expected int64) ([]byte, error) {
	var key []byte
	var revision int64
	var missing bool
	err := tx.QueryRowContext(ctx, `SELECT p.id, p.revision, h.id IS NULL
		FROM yk_studio_projects p LEFT JOIN yk_studio_project_revisions h
		ON h.project_key = p.id AND h.revision = p.revision
		WHERE p.owner_id = ? AND p.project_id = ? FOR UPDATE OF p`, owner, id).Scan(&key, &revision, &missing)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, studioproject.ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("锁定 Studio 项目当前修订: %w", err)
	}
	if revision != expected {
		return nil, studioproject.ErrConflict
	}
	if missing {
		if err := appendStudioRevision(ctx, tx, key, revision); err != nil {
			return nil, fmt.Errorf("补录 Studio 项目原稿: %w", err)
		}
	}
	return key, nil
}

// 仅接受本事务新建或按账号锁定的内部主键。由数据库直接复制 JSON 和原时间，不重编码图片。
func appendStudioRevision(ctx context.Context, tx *sql.Tx, key []byte, revision int64) error {
	var snapshotID [16]byte
	rand.Read(snapshotID[:])
	result, err := tx.ExecContext(ctx, `INSERT INTO yk_studio_project_revisions
		(id, project_key, revision, updated_ms, document_json)
		SELECT ?, id, revision, updated_ms, document_json FROM yk_studio_projects
		WHERE id = ? AND revision = ?`, snapshotID[:], key, revision)
	if err != nil {
		return fmt.Errorf("保存 Studio 项目快照: %w", err)
	}
	count, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("确认 Studio 快照写入行数: %w", err)
	}
	if count != 1 {
		return fmt.Errorf("Studio 快照写入行数异常: %d", count)
	}
	return nil
}

// 当前行始终从项目表读取，兼容尚未写过历史的 011 草稿。单条语句保证并发保存时不重不漏。
const studioPastRevisions = ` FROM yk_studio_projects p JOIN yk_studio_project_revisions h ON h.project_key = p.id
	WHERE p.owner_id = ? AND p.project_id = ? AND h.revision < p.revision`

func (s *studioStore) ListRevisions(ctx context.Context, owner, id string) ([]studioproject.Revision, error) {
	if err := s.validateProject(owner, id); err != nil {
		return nil, err
	}
	const query = `SELECT revision, updated_ms FROM yk_studio_projects WHERE owner_id = ? AND project_id = ?
		UNION ALL SELECT h.revision, h.updated_ms` + studioPastRevisions + " ORDER BY revision DESC LIMIT ?"
	rows, err := s.db.QueryContext(ctx, query, owner, id, owner, id, studioRevisionLimit)
	if err != nil {
		return nil, fmt.Errorf("查询 Studio 项目历史: %w", err)
	}
	defer rows.Close()
	var revisions []studioproject.Revision
	for rows.Next() {
		var r studioproject.Revision
		if err := rows.Scan(&r.Revision, &r.Updated); err != nil {
			return nil, fmt.Errorf("读取 Studio 项目历史: %w", err)
		}
		if r.Revision <= 0 || r.Updated <= 0 {
			return nil, errors.New("Studio 项目历史记录不符合存储约定")
		}
		revisions = append(revisions, r)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("遍历 Studio 项目历史: %w", err)
	}
	if len(revisions) == 0 {
		return nil, studioproject.ErrNotFound
	}
	return revisions, nil
}

func (s *studioStore) GetRevision(ctx context.Context, owner, id string, revision int64) (studioproject.Record, error) {
	if err := s.validateProject(owner, id); err != nil {
		return studioproject.Record{}, err
	}
	if revision <= 0 {
		return studioproject.Record{}, studioproject.ErrNotFound
	}
	const query = studioGet + ` AND revision = ?
		UNION ALL SELECT p.project_id, h.revision, h.updated_ms, h.document_json` + studioPastRevisions + " AND h.revision = ?"
	return scanStudioProject(s.db.QueryRowContext(ctx, query, owner, id, revision, owner, id, revision))
}
