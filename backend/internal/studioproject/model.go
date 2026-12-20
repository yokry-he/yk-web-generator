package studioproject

import (
	"context"
	"encoding/json"
	"errors"
)

// Record 是项目的最新草稿。用户身份只取自服务端会话，不进入可移植的蓝图。
type Record struct {
	ID       string          `json:"id"`
	Revision int64           `json:"revision"`
	Updated  int64           `json:"updated"` // Unix 毫秒
	Document json.RawMessage `json:"document"`
}

var (
	ErrConflict = errors.New("studio revision conflict")
	ErrNotFound = errors.New("studio project not found")
)

// Store 的所有读写均限定在 owner 下。创建时 expected=0，之后按修订号条件更新。
type Store interface {
	// List 省略设计树；调用方修改项目之前必须通过 Get 读取完整版本。
	List(ctx context.Context, owner string) ([]Record, error)
	Get(ctx context.Context, owner, id string) (Record, error)
	Save(ctx context.Context, owner, id string, expected int64, document json.RawMessage) (Record, error)
}
