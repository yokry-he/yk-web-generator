package storage

import (
	"context"

	"yk-web-generator/backend/internal/builderapp"
)

func (r *mySQLBuilderReadStore) GetPublication(ctx context.Context, documentID string) (builderapp.Publication, error) {
	return r.store.GetPublication(ctx, documentID)
}

// GetPublication 使用主键定位文档，再按版本表的复合唯一键读取稳定版本 ID。
// 无记录即未发布，在查询中使用同一快照，避免读到两个不同版本的 ID 和版本号。
func (s *mySQLBuilderStore) GetPublication(ctx context.Context, documentID string) (builderapp.Publication, error) {
	if !builderapp.ValidRepositoryID(documentID) {
		return builderapp.Publication{}, builderapp.ErrNotFound
	}
	var publication builderapp.Publication
	var id string
	err := s.exec.QueryRowContext(ctx, `SELECT p.id, v.id, v.version_number
		FROM yk_builder_publications p JOIN yk_builder_versions v
		ON v.document_id=p.id AND v.version_number=p.version_number
		WHERE p.id=?`, documentID).Scan(&id, &publication.VersionID, &publication.VersionNumber)
	if err != nil {
		return builderapp.Publication{}, mapQueryError("get builder publication", err)
	}
	// 数据库排序规则不区分大小写，访客路径只接受文档的规范 ID。
	if id != documentID {
		return builderapp.Publication{}, builderapp.ErrNotFound
	}
	if !publication.Valid() {
		return builderapp.Publication{}, validationError("invalid published version", nil)
	}
	return publication, nil
}

func (s *mySQLBuilderStore) SetPublication(ctx context.Context, documentID string, version builderapp.VersionSummary) error {
	if err := s.requireTransaction(); err != nil {
		return err
	}
	if version.DocumentID != documentID {
		return validationError("published version belongs to another document", nil)
	}
	if err := validatePersistentVersionIdentity(documentID, version.ID, version.VersionNumber); err != nil {
		return err
	}
	// 应用已锁定文档。通过版本号唯一索引取数，并校验稳定 ID，防止摘要字段
	// 不一致时误选同文档内的另一个版本。
	result, err := s.exec.ExecContext(ctx, `INSERT INTO yk_builder_publications (id, version_number)
		SELECT document_id, version_number FROM yk_builder_versions
		WHERE document_id=? AND version_number=? AND BINARY id=? AND BINARY document_id=?
		ON DUPLICATE KEY UPDATE version_number=?`, documentID, version.VersionNumber, version.ID, documentID, version.VersionNumber)
	if err != nil {
		return mapWriteError("set builder publication", err, builderapp.ErrValidation)
	}
	count, err := result.RowsAffected()
	if err != nil {
		return persistenceError("count builder publication update", err)
	}
	if count > 0 {
		return nil
	}
	// MySQL 对重复写入同一值和 SELECT 未命中都返回 0，只有前者是成功重试。
	current, err := s.GetPublication(ctx, documentID)
	if err != nil {
		return err
	}
	if current.VersionID != version.ID || current.VersionNumber != version.VersionNumber {
		return builderapp.ErrNotFound
	}
	return nil
}
