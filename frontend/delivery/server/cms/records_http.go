package cms

import (
	"bytes"
	"encoding/json"
	"io"
	"maps"
	"mime"
	"net/http"
	"strings"
	"unicode/utf8"
)

type recordCommand struct {
	ID        string
	Version   int64
	Published bool
	Values    map[string]string
}

// 按原始键解析对象。标准库直接解到结构体会忽略大小写、合并重复键，且允许 null 代替字符串。
func recordObject(data []byte, limit int) (map[string]json.RawMessage, bool) {
	d := json.NewDecoder(bytes.NewReader(data))
	if token, err := d.Token(); err != nil || token != json.Delim('{') {
		return nil, false
	}
	fields := make(map[string]json.RawMessage)
	for d.More() {
		if len(fields) >= limit {
			return nil, false
		}
		token, err := d.Token()
		key, ok := token.(string)
		var raw json.RawMessage
		if err != nil || !ok || fields[key] != nil || d.Decode(&raw) != nil || string(raw) == "null" {
			return nil, false
		}
		fields[key] = raw
	}
	if end, err := d.Token(); err != nil || end != json.Delim('}') {
		return nil, false
	}
	_, err := d.Token()
	return fields, err == io.EOF
}

func (cmd *recordCommand) decode(data []byte, remove bool) bool {
	if !utf8.Valid(data) {
		return false
	}
	fields, ok := recordObject(data, 4)
	if !ok || json.Unmarshal(fields["id"], &cmd.ID) != nil || json.Unmarshal(fields["version"], &cmd.Version) != nil {
		return false
	}
	if cmd.ID == "" {
		if remove || cmd.Version != 0 {
			return false
		}
	} else if !recordID.MatchString(cmd.ID) || cmd.Version < 1 || cmd.Version > recordMaxVersion {
		return false
	}
	if remove {
		return len(fields) == 2
	}
	if len(fields) != 4 || json.Unmarshal(fields["published"], &cmd.Published) != nil {
		return false
	}
	values, ok := recordObject(fields["values"], 8)
	if !ok {
		return false
	}
	cmd.Values = make(map[string]string, len(values))
	for key, raw := range values {
		var value string
		if json.Unmarshal(raw, &value) != nil {
			return false
		}
		cmd.Values[key] = value
	}
	return true
}

type recordView struct {
	ID        string            `json:"id"`
	Version   int64             `json:"version"`
	Published bool              `json:"published"`
	Values    map[string]string `json:"values"`
	Editable  bool              `json:"editable"`
}

func recordList(c Collection, rows []storedRecord, user, role string, scope map[string]bool) ([]byte, error) {
	var hidden []string
	for _, f := range c.Fields {
		if f.Kind == "ref" && scope != nil && !scope[f.Target] {
			hidden = append(hidden, f.Key)
		}
	}
	list := make([]recordView, 0, len(rows))
	for _, row := range rows {
		values := row.Values
		if len(hidden) > 0 {
			values = maps.Clone(values)
			for _, key := range hidden {
				delete(values, key)
			}
		}
		list = append(list, recordView{row.ID, row.Version, row.Published, values, row.editable(user, role)})
	}
	return json.Marshal(map[string][]recordView{"rows": list})
}

func projectedRecords(p *Projection, rows []storedRecord) ([]byte, error) {
	list := make([]map[string]string, 0, len(rows))
	for _, row := range rows {
		if row.Published {
			list = append(list, map[string]string{p.Label: row.Values[p.Label], p.Value: row.Values[p.Value]})
		}
	}
	return json.Marshal(list)
}

// viewer 的 editable:false 比 true 多一个字节。可选公开列即使未填写也会输出空串，故分别实测。
func fitsRecords(c Collection, rows []storedRecord) bool {
	if len(rows) > recordLimit {
		return false
	}
	full, err := recordList(c, rows, "", "viewer", nil)
	if err != nil || len(full) > recordBytes {
		return false
	}
	if c.Publish != nil {
		public, err := projectedRecords(c.Publish, rows)
		return err == nil && len(public) <= recordBytes
	}
	return true
}

func recordReply(w http.ResponseWriter, status int, data []byte) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	w.WriteHeader(status)
	_, _ = w.Write(data)
}

func recordResult(w http.ResponseWriter, status int, message string) {
	if status == 200 {
		recordReply(w, status, []byte(`{"ok":true}`))
		return
	}
	data, _ := json.Marshal(map[string]string{"message": message})
	recordReply(w, status, data)
}

func recordResponse(w http.ResponseWriter, data []byte, err error) {
	if err != nil || len(data) > recordBytes {
		recordResult(w, 500, "无法生成内容列表")
		return
	}
	recordReply(w, 200, data)
}

func (s *Records) modelFor(r *http.Request, prefix string) (Collection, bool) {
	key, ok := strings.CutPrefix(r.URL.Path, prefix)
	if !ok || r.URL.EscapedPath() != r.URL.Path || r.URL.RawQuery != "" || r.URL.ForceQuery {
		return Collection{}, false
	}
	c, ok := s.models[key]
	return c, ok
}

// Manage 由外层完成身份、同源校验；授权集合只提供范围，不能替换启动时验证的实际模型。
func (s *Records) Manage(w http.ResponseWriter, r *http.Request, user, role string, models []Collection) {
	scope := make(map[string]bool, len(models))
	for _, c := range models {
		scope[c.Key] = true
	}
	c, ok := s.modelFor(r, "/cms/api/records/")
	if !ok {
		recordResult(w, 404, "集合不存在")
		return
	}
	if !validRecordUser(user) || !scope[c.Key] || (role != "admin" && role != "editor" && role != "viewer") {
		recordResult(w, 403, "无权访问此集合")
		return
	}
	if r.Method == http.MethodGet {
		data, err := recordList(c, s.rows(c.Key), user, role, scope)
		recordResponse(w, data, err)
		return
	}
	remove := r.Method == http.MethodDelete
	if !remove && r.Method != http.MethodPost {
		w.Header().Set("Allow", "GET, POST, DELETE")
		recordResult(w, 405, "不支持此请求方法")
		return
	}
	if role == "viewer" || remove && role != "admin" || r.Header.Get("X-Studio-CMS") != "1" || len(r.Header.Values("X-Studio-CMS")) != 1 {
		recordResult(w, 403, "不允许此写入请求")
		return
	}
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" || len(r.Header.Values("Content-Type")) != 1 {
		recordResult(w, 415, "请求须使用 application/json")
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, recordBytes+1))
	if len(raw) > recordBytes {
		recordResult(w, 413, "请求超过 256 KiB")
		return
	}
	var cmd recordCommand
	if err != nil || !cmd.decode(raw, remove) {
		recordResult(w, 400, "记录请求格式错误，请检查编号、版本和字段类型")
		return
	}
	if cmd.Published && role != "admin" {
		recordResult(w, 403, "仅管理员可以发布")
		return
	}
	status, message := s.change(c, cmd, remove, user, role, scope)
	recordResult(w, status, message)
}

// Public 仅由外层白名单放行的路径调用，不回传记录元数据或关联 ID。
func (s *Records) Public(w http.ResponseWriter, r *http.Request) {
	c, ok := s.modelFor(r, "/api/public/datasets/")
	if !ok || c.Publish == nil {
		recordResult(w, 404, "公开数据集不存在")
		return
	}
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", "GET")
		recordResult(w, 405, "仅支持读取")
		return
	}
	data, err := projectedRecords(c.Publish, s.rows(c.Key))
	recordResponse(w, data, err)
}
