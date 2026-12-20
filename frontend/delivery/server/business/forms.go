package business

import (
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

type formSpec struct {
	Records *recordSpec `json:"records,omitempty"`
	ID      string      `json:"id"`
	Title   string      `json:"title,omitempty"`
	Fields  []fieldSpec `json:"fields"`
}

type recordSpec struct {
	Name     string `json:"name"`
	Access   string `json:"access"`
	Workflow string `json:"workflow"`
}

type fieldSpec struct {
	ID       string `json:"id"`
	Label    string `json:"label"`
	Kind     string `json:"kind"`
	Required bool   `json:"required"`
}

type formInput struct {
	FormID string            `json:"formId"`
	Fields map[string]string `json:"fields"`
}

type fieldValue struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Value string `json:"value"`
}

type submission struct {
	Collection string       `json:"collection,omitempty"`
	Status     string       `json:"status,omitempty"`
	ReviewedAt *time.Time   `json:"reviewedAt,omitempty"`
	ID         string       `json:"id"`
	FormID     string       `json:"formId"`
	Title      string       `json:"title"`
	Fields     []fieldValue `json:"fields"`
	CreatedAt  time.Time    `json:"createdAt"`
}

func validText(s string, limit int, multiline bool) bool {
	if utf8.RuneCountInString(s) > limit {
		return false
	}
	for _, r := range s {
		if unicode.IsControl(r) && !(multiline && (r == '\r' || r == '\n' || r == '\t')) {
			return false
		}
	}
	return true
}

func requiredText(s string, limit int) bool {
	return strings.TrimSpace(s) != "" && validText(s, limit, false)
}

// 规则只在启动时从交付物解析，配置不完整时不能降级为无校验收件箱。
func parseForms(raw []byte) (map[string]formSpec, error) {
	var items []formSpec
	if decodeStrict(raw, &items) != nil {
		return nil, errors.New("表单配置格式错误")
	}
	forms := make(map[string]formSpec, len(items))
	for i, item := range items {
		if r := item.Records; r != nil && (!requiredText(r.Name, 40) ||
			(r.Access != "staff" && r.Access != "owner") || (r.Workflow != "receipt" && r.Workflow != "review")) {
			return nil, fmt.Errorf("第 %d 个表单的记录配置无效", i+1)
		}
		if !requiredText(item.ID, 256) || forms[item.ID].ID != "" || len(item.Fields) < 1 || len(item.Fields) > 8 {
			return nil, fmt.Errorf("第 %d 个表单标识无效、重复或字段数不正确", i+1)
		}
		if item.Title == "" {
			item.Title = item.ID
		}
		if !requiredText(item.Title, 500) {
			return nil, fmt.Errorf("第 %d 个表单标题无效", i+1)
		}
		seen := make(map[string]bool)
		for j, field := range item.Fields {
			if !requiredText(field.ID, 256) || seen[field.ID] || !requiredText(field.Label, 40) ||
				(field.Kind != "email" && field.Kind != "text" && field.Kind != "textarea") {
				return nil, fmt.Errorf("第 %d 个表单的第 %d 个字段无效或重复", i+1, j+1)
			}
			seen[field.ID] = true
		}
		forms[item.ID] = item
	}
	return forms, nil
}

// 对齐浏览器单地址 email 输入，不接受显示名、地址列表或带空白的地址。
var emailPattern = regexp.MustCompile("^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:[.][a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$")

func (field fieldSpec) validate(value string) string {
	if field.Required && value == "" {
		return "此项为必填项。"
	}
	switch field.Kind {
	case "email":
		if value != "" && (len(value) > 254 || !emailPattern.MatchString(value)) {
			return "请输入有效的邮箱地址。"
		}
	case "text":
		if !validText(value, 500, false) {
			return "请输入不超过 500 字的单行文本。"
		}
	case "textarea":
		if !validText(value, 2000, true) {
			return "请输入不超过 2000 字的文本。"
		}
	}
	return ""
}

func (s *service) validateForm(input formInput) (submission, *problem) {
	spec, ok := s.forms[input.FormID]
	if !ok {
		return submission{}, badRequest("invalid_form", "表单不存在，请刷新页面。")
	}
	result := submission{FormID: spec.ID, Title: spec.Title}
	if records := spec.Records; records != nil {
		result.Collection, result.Status = records.Name, "received"
		if records.Workflow == "review" {
			result.Status = pending
		}
	}
	for _, field := range spec.Fields {
		value, exists := input.Fields[field.ID]
		if !exists {
			return submission{}, fieldError(field.ID, "缺少表单字段，请刷新页面。")
		}
		value = strings.TrimSpace(value)
		if message := field.validate(value); message != "" {
			return submission{}, fieldError(field.ID, message)
		}
		result.Fields = append(result.Fields, fieldValue{ID: field.ID, Label: field.Label, Value: value})
	}
	if len(input.Fields) != len(spec.Fields) {
		return submission{}, badRequest("invalid_form", "表单包含多余字段，请刷新页面。")
	}
	return result, nil
}

func fieldError(id, message string) *problem {
	p := badRequest("invalid_field", message)
	p.FieldID = id
	return p
}

func (db *store) submit(owner, key string, entry submission) (submission, bool, *problem) {
	created, p := db.update(func(data *snapshot, now time.Time) (bool, *problem) {
		for _, record := range data.Forms {
			if record.KeyHash != key {
				continue
			}
			// 版本切换可能改变标签或顺序，幂等只比较访客提供的标识与值。
			old := record.Submission
			if record.OwnerHash != owner || old.FormID != entry.FormID || len(old.Fields) != len(entry.Fields) {
				return false, keyConflict()
			}
			values := make(map[string]string, len(old.Fields))
			for _, field := range old.Fields {
				values[field.ID] = field.Value
			}
			for _, field := range entry.Fields {
				if value, ok := values[field.ID]; !ok || value != field.Value {
					return false, keyConflict()
				}
			}
			entry = old
			return false, nil
		}
		entry.ID, entry.CreatedAt = randomID(), now
		data.Forms = append(slices.Clip(data.Forms), formRecord{Submission: entry, KeyHash: key, OwnerHash: owner})
		return true, nil
	})
	return entry, created, p
}

// 审核遵循提交当时的流程。表单改名、改为直接收件或从新版移除后，店员仍可完成历史待审任务。
func (db *store) review(id, status string) (submission, *problem) {
	var result submission
	if status != "approved" && status != "rejected" {
		return result, badRequest("invalid_status", "请选择有效的审核结果。")
	}
	_, p := db.update(func(data *snapshot, now time.Time) (bool, *problem) {
		for i, record := range data.Forms {
			if record.Submission.ID != id {
				continue
			}
			result = record.Submission
			if result.Status != pending {
				return false, conflict("not_pending", "该记录不在待审核状态，请刷新列表。")
			}
			result.Status, result.ReviewedAt = status, &now
			data.Forms = slices.Clone(data.Forms)
			data.Forms[i].Submission = result
			return true, nil
		}
		return false, notFound()
	})
	return result, p
}
