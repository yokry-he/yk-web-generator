package business

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sync"
	"time"
)

const schemaVersion = 1

// 存储记录和公开响应分离，店员也不需要看到归属凭证或幂等摘要。
type bookingRecord struct {
	Booking   booking `json:"booking"`
	OwnerHash string  `json:"ownerHash"`
	KeyHash   string  `json:"keyHash"`
}

type formRecord struct {
	OwnerHash  string     `json:"ownerHash,omitempty"`
	Submission submission `json:"submission"`
	KeyHash    string     `json:"keyHash"`
}

type snapshot struct {
	Version  int             `json:"schemaVersion"`
	Paused   bool            `json:"paused"`
	Bookings []bookingRecord `json:"bookings"`
	Forms    []formRecord    `json:"forms"`
}

type store struct {
	mu   sync.RWMutex
	path string
	data snapshot
}

func openStore(dir string) (*store, error) {
	if dir == "" || os.MkdirAll(dir, 0700) != nil {
		return nil, errors.New("无法创建业务目录，请检查目录配置和写权限")
	}
	db := &store{path: filepath.Join(dir, "business.json")}
	info, err := os.Lstat(db.path)
	if errors.Is(err, os.ErrNotExist) {
		db.data = snapshot{Version: schemaVersion, Bookings: []bookingRecord{}, Forms: []formRecord{}}
		if _, err := db.persist(db.data); err != nil {
			return nil, errors.New("初始化业务存储失败，请检查空间和写权限")
		}
		return db, nil
	}
	if err != nil || !info.Mode().IsRegular() {
		return nil, errors.New("业务存储不是可用的普通文件")
	}
	raw, err := os.ReadFile(db.path)
	if err != nil {
		return nil, errors.New("无法读取业务存储，请检查权限")
	}
	if decodeStrict(raw, &db.data) != nil || db.data.Version != schemaVersion || !db.data.valid() {
		return nil, errors.New("业务数据损坏或版本不兼容，已停止启动，请检查备份")
	}
	return db, nil
}

var hexDigest = regexp.MustCompile("^[a-f0-9]{64}$")

// 检查历史快照本身的约束，不用当前配置重验旧表单或已下架的时段。
func (data snapshot) valid() bool {
	ids := make(map[string]bool)
	keys := make(map[string]bool)
	for _, record := range data.Bookings {
		b := record.Booking
		key := record.OwnerHash + record.KeyHash
		_, dayErr := time.Parse(time.DateOnly, b.Date)
		_, slotErr := time.Parse("15:04", b.Time)
		if !hexDigest.MatchString(b.ID) || ids[b.ID] || !hexDigest.MatchString(record.OwnerHash) ||
			!hexDigest.MatchString(record.KeyHash) || keys[key] || !requiredText(b.Name, 24) ||
			dayErr != nil || slotErr != nil || b.CreatedAt.IsZero() || b.UpdatedAt.Before(b.CreatedAt) ||
			!slices.Contains([]string{pending, confirmed, completed, cancelled}, b.Status) {
			return false
		}
		ids[b.ID], keys[key] = true, true
	}
	for _, record := range data.Forms {
		f := record.Submission
		// 旧表单没有归属和流程，不自动授予新访客读取历史数据的权限。
		if f.Status == "" {
			if record.OwnerHash != "" || f.Collection != "" || f.ReviewedAt != nil {
				return false
			}
		} else {
			final := f.Status == "approved" || f.Status == "rejected"
			if !requiredText(f.Collection, 40) || (record.OwnerHash != "" && !hexDigest.MatchString(record.OwnerHash)) ||
				(!final && f.Status != "received" && f.Status != pending) || final != (f.ReviewedAt != nil) ||
				(final && f.ReviewedAt.Before(f.CreatedAt)) {
				return false
			}
		}
		if !hexDigest.MatchString(f.ID) || ids[f.ID] || !hexDigest.MatchString(record.KeyHash) ||
			keys[record.KeyHash] || f.CreatedAt.IsZero() || !requiredText(f.FormID, 256) ||
			!requiredText(f.Title, 500) || len(f.Fields) < 1 || len(f.Fields) > 8 {
			return false
		}
		ids[f.ID], keys[record.KeyHash] = true, true
		seen := make(map[string]bool)
		for _, field := range f.Fields {
			if !requiredText(field.ID, 256) || seen[field.ID] || !requiredText(field.Label, 40) || !validText(field.Value, 2000, true) {
				return false
			}
			seen[field.ID] = true
		}
	}
	return true
}

func (db *store) read() snapshot {
	db.mu.RLock()
	defer db.mu.RUnlock()
	return db.data
}

// 已发布的切片不可变，更新方只复制改动的切片；不能在锁内执行网络读写。
// 以 rename 为提交点。之后若目录同步失败，内存仍跟随磁盘，并提示客户端重试。
func (db *store) update(change func(*snapshot, time.Time) (bool, *problem)) (bool, *problem) {
	db.mu.Lock()
	defer db.mu.Unlock()
	next := db.data
	changed, p := change(&next, time.Now().UTC())
	if !changed || p != nil {
		return false, p
	}
	committed, err := db.persist(next)
	if committed {
		db.data = next
	}
	if err != nil {
		return false, fail(500, "storage_error", "保存失败，请刷新确认后重试。")
	}
	return true, nil
}

func (db *store) persist(next snapshot) (bool, error) {
	dir, err := os.Open(filepath.Dir(db.path))
	if err != nil {
		return false, err
	}
	defer dir.Close()
	file, err := os.CreateTemp(dir.Name(), ".business-*.tmp")
	if err != nil {
		return false, err
	}
	defer os.Remove(file.Name())
	err = json.NewEncoder(file).Encode(next)
	if err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return false, err
	}
	if err := os.Rename(file.Name(), db.path); err != nil {
		return false, err
	}
	return true, dir.Sync()
}
