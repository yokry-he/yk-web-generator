package studioproject

import "context"

// Revision 只暴露列表所需的元数据，避免每次打开历史都传输整组设计树和图片。
type Revision struct {
	Revision int64 `json:"revision"`
	Updated  int64 `json:"updated"`
}

// VersionedStore 与 Store 使用相同的会话归属。列表包含当前稿，按修订号倒序。
// 不存在、无权访问或已淘汰的快照统一返回 ErrNotFound。恢复仍走 Save。
type VersionedStore interface {
	Store
	ListRevisions(ctx context.Context, owner, id string) ([]Revision, error)
	GetRevision(ctx context.Context, owner, id string, revision int64) (Record, error)
}
