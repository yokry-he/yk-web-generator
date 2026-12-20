package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"yk-web-generator/backend/internal/studioai"
)

type studioAIClient interface {
	Model() string
	Stream(context.Context, studioai.Request, func(string) error) (studioai.Usage, error)
}

type studioAIHandler struct {
	client studioAIClient
	mu     sync.Mutex
	recent []studioAIAttempt
}

type studioAIAttempt struct {
	user string
	at   time.Time
}

// 滚动一分钟内每账号最多 6 次、每进程最多 60 次，失败和取消也计入。
// 记录数由总配额约束，无需按账号维护无限增长的计数表。
func (h *studioAIHandler) allow(user string, now time.Time) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	count := 0
	kept := h.recent[:0]
	for _, a := range h.recent {
		if now.Sub(a.at) < time.Minute {
			kept = append(kept, a)
			if a.user == user {
				count++
			}
		}
	}
	h.recent = kept
	if count >= 6 || len(kept) >= 60 {
		return false
	}
	h.recent = append(kept, studioAIAttempt{user, now})
	return true
}

func (h *studioAIHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	permission := "builder.read"
	if r.Method == http.MethodPost {
		permission = "builder.edit"
	} else if r.Method != http.MethodGet {
		w.Header().Set("Allow", "GET, POST")
		writeError(w, http.StatusMethodNotAllowed, "method_not_allowed", "创作接口不支持此请求方法。")
		return
	}
	actor, ok := requirePlatformSession(w, r, permission)
	if !ok {
		return
	}
	if r.URL.RawPath != "" {
		writeError(w, http.StatusBadRequest, "invalid_request", "创作请求路径无效。")
		return
	}
	if expected := r.Header.Get("X-Studio-Account"); expected != "" && expected != actor.UserID {
		writeError(w, http.StatusUnauthorized, "account_changed", "工作台会话已切换。")
		return
	}
	var model string
	if h.client != nil {
		model = h.client.Model()
	}
	if r.Method == http.MethodGet {
		var models []string
		if model != "" {
			models = studioai.Models()
		}
		writeJSON(w, http.StatusOK, struct {
			Enabled bool     `json:"enabled"`
			Model   string   `json:"model,omitempty"`
			Models  []string `json:"models,omitempty"`
		}{model != "", model, models})
		return
	}
	if model == "" {
		writeError(w, http.StatusServiceUnavailable, "studio_ai_disabled", "远程创作未启用。")
		return
	}
	input, ok := readStudioAIRequest(w, r)
	if !ok {
		return
	}
	if input.Model == "" {
		input.Model = model
	}
	if !h.allow(actor.UserID, time.Now()) {
		w.Header().Set("Retry-After", "60")
		writeError(w, http.StatusTooManyRequests, "rate_limited", "生成请求过于频繁，请稍后重试。")
		return
	}
	outcome := "failure"
	if h.stream(w, r, input) {
		outcome = "success"
	}
	recordRequestAudit(r, "studio.ai.generate", "studio_ai", input.Model, outcome, nil)
}

func readStudioAIRequest(w http.ResponseWriter, r *http.Request) (studioai.Request, bool) {
	controller := http.NewResponseController(w)
	if err := controller.SetReadDeadline(time.Now().Add(10 * time.Second)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		writeError(w, http.StatusInternalServerError, "studio_ai_error", "暂时无法接收创作请求。")
		return studioai.Request{}, false
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
	if err == nil {
		// 上传期限不能影响后续较长的生成流及断连检测。
		if resetErr := controller.SetReadDeadline(time.Time{}); resetErr != nil && !errors.Is(resetErr, http.ErrNotSupported) {
			writeError(w, http.StatusInternalServerError, "studio_ai_error", "暂时无法接收创作请求。")
			return studioai.Request{}, false
		}
	}
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		writeError(w, http.StatusRequestEntityTooLarge, "request_body_too_large", "创作请求不能超过 64 KiB。")
		return studioai.Request{}, false
	}
	if errors.Is(err, os.ErrDeadlineExceeded) || errors.Is(err, context.DeadlineExceeded) {
		writeError(w, http.StatusRequestTimeout, "request_timeout", "接收创作请求超时。")
		return studioai.Request{}, false
	}
	input, valid := decodeStudioAIRequest(body)
	if err != nil || !valid {
		writeError(w, http.StatusBadRequest, "invalid_request", "请提交非空 prompt 字符串，可选填支持的 model，不得包含其他字段。")
		return studioai.Request{}, false
	}
	if len(input.Prompt) > 32<<10 {
		writeError(w, http.StatusRequestEntityTooLarge, "request_body_too_large", "创作内容不能超过 32 KiB。")
		return studioai.Request{}, false
	}
	return input, true
}

// 按原始字段逐个校验，避免结构体解码接受大小写别名、重复键或把 null 当成省略。
func decodeStudioAIRequest(body []byte) (studioai.Request, bool) {
	if !utf8.Valid(body) || !json.Valid(body) {
		return studioai.Request{}, false
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	if open, _ := decoder.Token(); open != json.Delim('{') {
		return studioai.Request{}, false
	}
	var input studioai.Request
	for decoder.More() {
		key, _ := decoder.Token()
		token, _ := decoder.Token()
		value, ok := token.(string)
		if !ok {
			return studioai.Request{}, false
		}
		switch {
		case key == "prompt" && input.Prompt == "" && strings.TrimSpace(value) != "":
			input.Prompt = value
		case key == "model" && input.Model == "" && studioai.SupportsModel(value):
			input.Model = value
		default:
			return studioai.Request{}, false
		}
	}
	return input, input.Prompt != ""
}

func (h *studioAIHandler) stream(w http.ResponseWriter, r *http.Request, input studioai.Request) bool {
	ctx, cancel := context.WithTimeout(r.Context(), time.Minute)
	defer cancel()
	controller := http.NewResponseController(w)
	// 给超时终帧留出写入时间，同时限制慢客户端占用连接的时长。
	if err := controller.SetWriteDeadline(time.Now().Add(65 * time.Second)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		writeError(w, http.StatusInternalServerError, "studio_ai_error", "暂时无法传送创作提案。")
		return false
	}
	encoder := json.NewEncoder(w)
	send := func(event any) error {
		if err := encoder.Encode(event); err != nil {
			return err
		}
		return controller.Flush()
	}
	started := false
	var writeErr error
	usage, err := h.client.Stream(ctx, input, func(delta string) error {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if !started {
			w.Header().Set("Content-Type", "application/x-ndjson")
			w.Header().Set("X-Accel-Buffering", "no")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			started = true
		}
		writeErr = send(map[string]string{"delta": delta})
		return writeErr
	})
	if writeErr != nil || r.Context().Err() != nil {
		return false
	}
	if err == nil && ctx.Err() == nil && started {
		return send(map[string]any{"done": true, "usage": usage}) == nil
	}
	// 首次输出前仍可返回平台 JSON 错误；已开始的流只追加一个安全的错误终帧。
	status, code, message := http.StatusBadGateway, "studio_ai_failed", "创作失败，请重试或手动编辑。"
	switch {
	case errors.Is(ctx.Err(), context.DeadlineExceeded) || errors.Is(err, context.DeadlineExceeded):
		status, code, message = http.StatusGatewayTimeout, "studio_ai_timeout", "创作超时，请稍后重试。"
	case errors.Is(err, studioai.ErrBusy):
		status, code, message = http.StatusTooManyRequests, "rate_limited", "创作服务繁忙，请稍后重试。"
	}
	if started {
		_ = send(map[string]string{"error": message})
	} else {
		writeError(w, status, code, message)
	}
	return false
}
