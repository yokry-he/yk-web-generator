package cms

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	recordLimit     = 100
	recordBytes     = 256 << 10
	recordFileBytes = 8 << 20
	recordFormat    = 1
	// 浏览器须能无损往返乐观锁版本。
	recordMaxVersion = 1<<53 - 1
)

type storedRecord struct {
	ID        string            `json:"id"`
	Version   int64             `json:"version"`
	Owner     string            `json:"owner"`
	Published bool              `json:"published"`
	Values    map[string]string `json:"values"`
}

type recordGroup struct {
	Schema string         `json:"schema"`
	Rows   []storedRecord `json:"rows"`
}

type recordFile struct {
	Format int                    `json:"schemaVersion"`
	Groups map[string]recordGroup `json:"collections"`
}

// Records 由单进程独占。读者只持有不可变快照，不在锁内读写 HTTP。
type Records struct {
	mu     sync.RWMutex
	path   string
	models map[string]Collection
	charts []string
	data   recordFile
}

// 只绑定存储语义；改标题、调顺序不影响数据。换公开列需显式迁移，不能自动公开历史私有字段。
func recordSchema(c Collection) string {
	fields := make([]string, 0, len(c.Fields))
	for _, f := range c.Fields {
		fields = append(fields, f.Key+":"+f.Kind+":"+f.Target+":"+strconv.FormatBool(f.Required))
	}
	slices.Sort(fields)
	if p := c.Publish; p != nil {
		fields = append(fields, "publish:"+p.Label+":"+p.Value)
	}
	return strings.Join(fields, ",")
}

// OpenRecords 首次启动创建私有快照。已存在的非法文件绝不当作空库重建。
func OpenRecords(dir string, models []Collection, charts ...string) (*Records, error) {
	if err := Validate(models); err != nil {
		return nil, err
	}
	if dir == "" || os.MkdirAll(dir, 0700) != nil {
		return nil, errors.New("无法创建内容目录，请检查配置和写权限")
	}
	s := &Records{path: filepath.Join(dir, "cms-records.json"), models: make(map[string]Collection)}
	s.charts = slices.Clone(charts)
	for _, c := range models {
		c.Fields = slices.Clone(c.Fields)
		if c.Publish != nil {
			p := *c.Publish
			c.Publish = &p
		}
		s.models[c.Key] = c
	}
	info, err := os.Lstat(s.path)
	if errors.Is(err, os.ErrNotExist) {
		if _, markerErr := os.Lstat(filepath.Join(dir, ".cms-initialized")); !errors.Is(markerErr, os.ErrNotExist) {
			return nil, errors.New("内容文件缺失，拒绝重建，请检查备份")
		}
		if err := s.persist(recordFile{recordFormat, make(map[string]recordGroup)}); err != nil {
			return nil, errors.New("初始化内容存储失败，请检查写权限和剩余空间")
		}
		return s, s.remember()
	}
	if err != nil || !info.Mode().IsRegular() || info.Size() > recordFileBytes {
		return nil, errors.New("内容存储不是可用的普通文件或文件过大")
	}
	raw, err := os.ReadFile(s.path)
	if err != nil {
		return nil, errors.New("无法读取内容存储，请检查权限")
	}
	// v1 只接受本服务编码的规范 JSON，防止重复键、未知字段、null 零值等被静默转换。
	if json.Unmarshal(raw, &s.data) == nil && s.validSnapshot() {
		expected, err := json.Marshal(s.data)
		if err == nil && bytes.Equal(raw, expected) {
			return s, s.remember()
		}
	}
	return nil, errors.New("内容存储损坏、版本或集合定义不兼容，请核对备份和发布映射")
}

func (s *Records) remember() error {
	marker := filepath.Join(filepath.Dir(s.path), ".cms-initialized")
	if info, err := os.Lstat(marker); err == nil && info.Mode().IsRegular() {
		return nil
	}
	file, err := os.OpenFile(marker, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil || file.Close() != nil {
		return errors.New("无法记录 CMS 初始化状态")
	}
	return nil
}

func (s *Records) validSnapshot() bool {
	if s.data.Format != recordFormat || s.data.Groups == nil {
		return false
	}
	for key, group := range s.data.Groups {
		c, ok := s.models[key]
		if !ok || group.Schema != recordSchema(c) || len(group.Rows) == 0 || !fitsRecords(c, group.Rows) {
			return false
		}
		seen := make(map[string]bool)
		for _, row := range group.Rows {
			if !recordID.MatchString(row.ID) || seen[row.ID] || !validRecordUser(row.Owner) ||
				row.Version < 1 || row.Version > recordMaxVersion || s.checkValues(c, row.Values) != "" ||
				(row.Published && s.publishIssue(c, row.Values) != "") {
				return false
			}
			seen[row.ID] = true
		}
	}
	return true
}

var (
	recordID     = regexp.MustCompile(`^[0-9a-f]{32}$`)
	recordNumber = regexp.MustCompile(`^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$`)
)

func validRecordUser(user string) bool {
	return utf8.ValidString(user) && strings.TrimSpace(user) != "" && len(user) <= 256
}

func recordIndex(rows []storedRecord, id string) int {
	return slices.IndexFunc(rows, func(row storedRecord) bool { return row.ID == id })
}

func (s *Records) checkValues(c Collection, values map[string]string) string {
	if values == nil {
		return "请提供字段内容"
	}
	for key := range values {
		if !slices.ContainsFunc(c.Fields, func(f Field) bool { return f.Key == key }) {
			return "包含未定义字段"
		}
	}
	for _, f := range c.Fields {
		v := values[f.Key]
		if f.Required && strings.TrimSpace(v) == "" {
			return f.Label + "不能为空"
		}
		if v == "" {
			continue
		}
		switch f.Kind {
		case "number":
			if _, err := strconv.ParseFloat(v, 64); err != nil || !recordNumber.MatchString(v) {
				return f.Label + "须为有限十进制数"
			}
		case "date":
			if d, err := time.Parse(time.DateOnly, v); err != nil || d.Year() < 1 {
				return f.Label + "须为有效日期（YYYY-MM-DD）"
			}
		case "ref":
			if recordIndex(s.data.Groups[f.Target].Rows, v) < 0 {
				return f.Label + "关联的记录不存在"
			}
		}
	}
	return ""
}

var chartValue = regexp.MustCompile(`^[0-9]{1,7}$`)

// 与访客 projectRows 的显示约束一致，避免发布成功后退回旧快照。
func (s *Records) publishIssue(c Collection, values map[string]string) string {
	if c.Publish == nil {
		return ""
	}
	left, right := values[c.Publish.Label], values[c.Publish.Value]
	if strings.TrimSpace(left) == "" || utf8.RuneCountInString(left) > 60 {
		return "公开名称需要 1 至 60 个字符"
	}
	if utf8.RuneCountInString(right) > 500 {
		return "第二个公开字段不能超过 500 字"
	}
	if slices.Contains(s.charts, c.Key) && !chartValue.MatchString(right) {
		return "图表数值需要 1 至 7 位数字"
	}
	return ""
}

func (s *Records) referenced(key, id string) bool {
	for _, c := range s.models {
		for _, f := range c.Fields {
			if f.Target != key {
				continue
			}
			for _, row := range s.data.Groups[c.Key].Rows {
				if row.Values[f.Key] == id {
					return true
				}
			}
		}
	}
	return false
}

func (s *Records) rows(key string) []storedRecord {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.data.Groups[key].Rows
}

func (row storedRecord) editable(user, role string) bool {
	return role == "admin" || role == "editor" && !row.Published && row.Owner == user
}

// 从版本比较到提交不可交错，避免两次并发修改同时通过或在删除后新增悬挂引用。
func (s *Records) change(c Collection, cmd recordCommand, remove bool, user, role string, scope map[string]bool) (int, string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows := slices.Clone(s.data.Groups[c.Key].Rows)
	index := len(rows)
	row := storedRecord{Owner: user}
	if cmd.ID != "" {
		index = recordIndex(rows, cmd.ID)
		if index < 0 || rows[index].Version != cmd.Version {
			return 409, "记录已被修改或删除，请刷新后重试"
		}
		row = rows[index]
		if !row.editable(user, role) {
			return 403, "仅可编辑自己的草稿"
		}
		if remove {
			if s.referenced(c.Key, row.ID) {
				return 409, "记录仍被引用，请先解除关联"
			}
			return s.commit(c, slices.Delete(rows, index, index+1))
		}
	} else {
		if len(rows) >= recordLimit {
			return 409, "每个集合最多保存 100 条记录"
		}
		rows = append(rows, storedRecord{})
		for {
			var id [16]byte
			rand.Read(id[:])
			row.ID = hex.EncodeToString(id[:])
			if recordIndex(rows, row.ID) < 0 {
				break
			}
		}
	}
	// 不接受越权提交的目标 ID，也不能用空值或省略字段清除已有的隐藏关联。
	for _, f := range c.Fields {
		if f.Kind == "ref" && !scope[f.Target] {
			if cmd.Values[f.Key] != "" || f.Required && row.Values[f.Key] == "" {
				return 403, "无权设置此关联字段"
			}
			if old := row.Values[f.Key]; old != "" {
				cmd.Values[f.Key] = old
			}
		}
	}
	if msg := s.checkValues(c, cmd.Values); msg != "" {
		return 400, msg
	}
	if cmd.Published {
		if c.Key == "page-copy" && c.Publish != nil && c.Publish.Label == "variable" && c.Publish.Value == "copy" {
			for i, existing := range rows {
				if i != index && existing.Published && existing.Values["variable"] == cmd.Values["variable"] {
					return 409, "该变量已有发布文案，请编辑原记录或先撤回"
				}
			}
		}
		if msg := s.publishIssue(c, cmd.Values); msg != "" {
			if !fitsRecords(c, []storedRecord{{Values: cmd.Values, Published: true}}) {
				return 413, msg
			}
			return 400, msg
		}
	}
	if row.Version == recordMaxVersion {
		return 409, "记录版本已达上限，请联系管理员"
	}
	row.Version++
	row.Published, row.Values = cmd.Published, cmd.Values
	rows[index] = row
	return s.commit(c, rows)
}

func (s *Records) commit(c Collection, rows []storedRecord) (int, string) {
	if !fitsRecords(c, rows) {
		return 413, "集合响应超过 256 KiB，请缩短内容"
	}
	next := recordFile{recordFormat, maps.Clone(s.data.Groups)}
	if len(rows) == 0 {
		delete(next.Groups, c.Key)
	} else {
		next.Groups[c.Key] = recordGroup{recordSchema(c), rows}
	}
	if err := s.persist(next); err != nil {
		return 500, "保存未能确认，请刷新核对后再操作"
	}
	return 200, ""
}

// rename 是提交点；此前失败保留旧快照，此后即使目录同步失败内存也必须跟随新文件。
func (s *Records) persist(next recordFile) error {
	dir, err := os.Open(filepath.Dir(s.path))
	if err != nil {
		return err
	}
	defer dir.Close()
	raw, err := json.Marshal(next)
	if err != nil {
		return err
	}
	if len(raw) > recordFileBytes {
		return errors.New("内容存储超过容量")
	}
	file, err := os.CreateTemp(dir.Name(), ".cms-records-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	if _, err = file.Write(raw); err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if err := os.Rename(file.Name(), s.path); err != nil {
		return err
	}
	s.data = next
	return dir.Sync()
}
