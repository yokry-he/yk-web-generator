package worker

import (
	"context"
	"errors"
	"fmt"
	"html"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"yk-web-generator/backend/internal/generator"
)

type PreviewConfig struct {
	RootDir string
	BaseURL string
	TTL     time.Duration
	Runtime PreviewRuntime
	// Limiter 限制活跃预览与部署的合计进程数；nil 时使用进程级共享上限。
	Limiter *ActiveSlotLimiter
}

type PreviewSession struct {
	ID           string    `json:"id"`
	ProjectID    string    `json:"projectId"`
	Status       string    `json:"status"`
	URL          string    `json:"url"`
	Runtime      string    `json:"runtime"`
	PID          int       `json:"pid"`
	Port         int       `json:"port"`
	Command      []string  `json:"command"`
	WorkspaceDir string    `json:"workspaceDir"`
	LogPath      string    `json:"logPath"`
	FileCount    int       `json:"fileCount"`
	CreatedAt    time.Time `json:"createdAt"`
	ExpiresAt    time.Time `json:"expiresAt"`
}

type PreviewRuntime interface {
	Start(ctx context.Context, previewDir string, logPath string) (RuntimeProcess, error)
	Stop(ctx context.Context, process RuntimeProcess) error
}

type RuntimeProcess struct {
	Runtime string
	PID     int
	Port    int
	URL     string
	Command []string
	process *os.Process
	server  *http.Server
	done    <-chan error
}

type PreviewWorker struct {
	mu        sync.Mutex
	config    PreviewConfig
	runtime   PreviewRuntime
	limiter   *ActiveSlotLimiter
	sessions  map[string]PreviewSession
	processes map[string]RuntimeProcess
	clock     func() time.Time
}

func NewPreviewWorker(config PreviewConfig) *PreviewWorker {
	config.RootDir = strings.TrimSpace(config.RootDir)
	if config.RootDir == "" {
		config.RootDir = "previews"
	}
	config.BaseURL = strings.TrimRight(strings.TrimSpace(config.BaseURL), "/")
	if config.BaseURL == "" {
		config.BaseURL = "http://localhost:8090"
	}
	if config.TTL <= 0 {
		config.TTL = 30 * time.Minute
	}
	runtime := config.Runtime
	if runtime == nil {
		runtime = GoStaticRuntime{}
	}
	limiter := config.Limiter
	if limiter == nil {
		limiter = defaultActiveSlotLimiter()
	}
	return &PreviewWorker{
		config:    config,
		runtime:   runtime,
		limiter:   limiter,
		sessions:  map[string]PreviewSession{},
		processes: map[string]RuntimeProcess{},
		clock:     func() time.Time { return time.Now().UTC() },
	}
}

func (worker *PreviewWorker) StartPreview(ctx context.Context, blueprint generator.Blueprint) (PreviewSession, error) {
	if strings.TrimSpace(blueprint.ID) == "" {
		return PreviewSession{}, errors.New("blueprint id is required")
	}

	worker.mu.Lock()
	defer worker.mu.Unlock()

	// 活跃预览与部署共享同一个并发上限，超限直接失败而不是排队起进程。
	if err := worker.limiter.Acquire(); err != nil {
		return PreviewSession{}, err
	}
	releaseSlot := true
	defer func() {
		if releaseSlot {
			worker.limiter.Release()
		}
	}()

	now := worker.clock()
	sessionID := newRunID(blueprint.ID)
	workspaceDir := filepath.Join(worker.config.RootDir, sessionID)
	sourceDir := filepath.Join(workspaceDir, "source")
	previewDir := filepath.Join(workspaceDir, "preview")
	logPath := filepath.Join(workspaceDir, "worker.log")

	defer func() {
		if releaseSlot {
			_ = os.RemoveAll(workspaceDir)
		}
	}()
	if err := os.MkdirAll(sourceDir, 0o755); err != nil {
		return PreviewSession{}, err
	}
	if err := os.MkdirAll(previewDir, 0o755); err != nil {
		return PreviewSession{}, err
	}
	for _, file := range blueprint.Files {
		if err := writePreviewFile(sourceDir, file.Path, fileContent(file)); err != nil {
			return PreviewSession{}, err
		}
	}
	if err := writeSiteArtifact(previewDir, blueprint); err != nil {
		return PreviewSession{}, err
	}
	if err := os.WriteFile(filepath.Join(workspaceDir, "summary.html"), []byte(renderPreviewHTML(blueprint)), 0644); err != nil {
		return PreviewSession{}, err
	}
	logs := fmt.Sprintf("preview session started\nproject=%s\nfiles=%d\nworkspace=%s\ncreatedAt=%s\n", blueprint.ID, len(blueprint.Files), workspaceDir, now.Format(time.RFC3339))
	if err := os.WriteFile(logPath, []byte(logs), 0o644); err != nil {
		return PreviewSession{}, err
	}
	process, err := worker.runtime.Start(context.Background(), previewDir, logPath)
	if err != nil {
		appendLog(logPath, "preview runtime failed: "+err.Error()+"\n")
		return PreviewSession{}, err
	}

	session := PreviewSession{
		ID:           sessionID,
		ProjectID:    blueprint.ID,
		Status:       "running",
		URL:          process.URL,
		Runtime:      process.Runtime,
		PID:          process.PID,
		Port:         process.Port,
		Command:      append([]string(nil), process.Command...),
		WorkspaceDir: workspaceDir,
		LogPath:      logPath,
		FileCount:    len(blueprint.Files),
		CreatedAt:    now,
		ExpiresAt:    now.Add(worker.config.TTL),
	}
	worker.sessions[sessionID] = session
	worker.processes[sessionID] = process
	releaseSlot = false
	return session, nil
}

func (worker *PreviewWorker) Session(id string) (PreviewSession, bool) {
	worker.mu.Lock()
	defer worker.mu.Unlock()

	session, ok := worker.sessions[strings.TrimSpace(id)]
	return session, ok
}

func (worker *PreviewWorker) Logs(id string) (string, error) {
	session, ok := worker.Session(id)
	if !ok {
		return "", errors.New("preview session was not found")
	}
	return readLogTail(session.LogPath, maxJobLogBytes)
}

func (worker *PreviewWorker) StopPreview(ctx context.Context, id string) (PreviewSession, error) {
	worker.mu.Lock()
	session, ok := worker.sessions[strings.TrimSpace(id)]
	if !ok {
		worker.mu.Unlock()
		return PreviewSession{}, errors.New("preview session was not found")
	}
	process, hasProcess := worker.processes[session.ID]
	worker.mu.Unlock()

	if hasProcess {
		if err := worker.runtime.Stop(ctx, process); err != nil {
			appendLog(session.LogPath, "preview runtime stop failed: "+err.Error()+"\n")
			return PreviewSession{}, err
		}
		appendLog(session.LogPath, "preview runtime stopped\n")
	}

	worker.mu.Lock()
	defer worker.mu.Unlock()
	session.Status = "stopped"
	worker.sessions[session.ID] = session
	delete(worker.processes, session.ID)
	if hasProcess {
		worker.limiter.Release()
	}
	return session, nil
}

func (worker *PreviewWorker) PreviewHTML(id string) (string, error) {
	session, ok := worker.Session(id)
	if !ok {
		return "", errors.New("preview session was not found")
	}
	payload, err := os.ReadFile(filepath.Join(session.WorkspaceDir, "summary.html"))
	if err != nil {
		return "", err
	}
	return string(payload), nil
}

func (worker *PreviewWorker) CleanupExpired(_ context.Context) int {
	worker.mu.Lock()
	defer worker.mu.Unlock()

	now := worker.clock()
	removed := 0
	for id, session := range worker.sessions {
		if now.Before(session.ExpiresAt) {
			continue
		}
		if process, ok := worker.processes[id]; ok {
			_ = worker.runtime.Stop(context.Background(), process)
			delete(worker.processes, id)
			worker.limiter.Release()
		}
		_ = os.RemoveAll(session.WorkspaceDir)
		delete(worker.sessions, id)
		removed++
	}
	return removed
}

// StartMaintenance 周期性清理过期会话，直到 ctx 取消。生产服务在启动时
// 以一分钟为间隔调用，替代之前从未被触发的 CleanupExpired。
func (worker *PreviewWorker) StartMaintenance(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = time.Minute
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			worker.CleanupExpired(ctx)
		}
	}
}

// StopAll 停止全部活跃会话，用于主进程优雅关停。
func (worker *PreviewWorker) StopAll(ctx context.Context) int {
	worker.mu.Lock()
	ids := make([]string, 0, len(worker.processes))
	for id := range worker.processes {
		ids = append(ids, id)
	}
	worker.mu.Unlock()

	stopped := 0
	for _, id := range ids {
		if _, err := worker.StopPreview(ctx, id); err == nil {
			stopped++
		}
	}
	return stopped
}

// PurgeWorkspace 清空预览工作区根目录下的历史残留目录。
func (worker *PreviewWorker) PurgeWorkspace() error {
	return PurgeWorkspaceDir(worker.config.RootDir)
}

type StaticHTTPRuntime struct {
	BindHost   string
	PythonPath string
}

func (runtime StaticHTTPRuntime) Start(ctx context.Context, previewDir string, logPath string) (RuntimeProcess, error) {
	host := strings.TrimSpace(runtime.BindHost)
	if host == "" {
		host = "127.0.0.1"
	}
	pythonPath := strings.TrimSpace(runtime.PythonPath)
	if pythonPath == "" {
		pythonPath = "python3"
	}
	port, err := freePort(host)
	if err != nil {
		return RuntimeProcess{}, err
	}

	command := []string{pythonPath, "-m", "http.server", strconv.Itoa(port), "--bind", host, "--directory", previewDir}
	logFile, err := os.OpenFile(logPath, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return RuntimeProcess{}, err
	}
	appendLog(logPath, "starting static preview runtime\ncommand="+strings.Join(command, " ")+"\n")

	cmd := exec.CommandContext(ctx, command[0], command[1:]...)
	cmd.Stdout = logFile
	cmd.Stderr = logFile
	if err := cmd.Start(); err != nil {
		_ = logFile.Close()
		return RuntimeProcess{}, err
	}

	done := make(chan error, 1)
	go func() {
		err := cmd.Wait()
		if err != nil {
			_, _ = logFile.WriteString("preview runtime exited: " + err.Error() + "\n")
		} else {
			_, _ = logFile.WriteString("preview runtime exited\n")
		}
		_ = logFile.Close()
		done <- err
	}()

	return RuntimeProcess{
		Runtime: "static-http",
		PID:     cmd.Process.Pid,
		Port:    port,
		URL:     "http://" + host + ":" + strconv.Itoa(port),
		Command: command,
		process: cmd.Process,
		done:    done,
	}, nil
}

func (runtime StaticHTTPRuntime) Stop(ctx context.Context, process RuntimeProcess) error {
	if process.process == nil {
		return nil
	}
	_ = process.process.Kill()
	if process.done == nil {
		return nil
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-process.done:
		return nil
	case <-time.After(2 * time.Second):
		return errors.New("preview runtime did not stop within timeout")
	}
}

func freePort(host string) (int, error) {
	listener, err := net.Listen("tcp", host+":0")
	if err != nil {
		return 0, err
	}
	defer listener.Close()
	address, ok := listener.Addr().(*net.TCPAddr)
	if !ok {
		return 0, errors.New("allocated address was not tcp")
	}
	return address.Port, nil
}

func appendLog(path string, content string) {
	file, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	defer file.Close()
	_, _ = file.WriteString(content)
}

func writePreviewFile(root string, relativePath string, content string) error {
	clean := filepath.Clean(filepath.FromSlash(relativePath))
	if clean == "." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) || clean == ".." {
		return fmt.Errorf("preview file path cannot escape workspace: %s", relativePath)
	}
	path := filepath.Join(root, clean)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	return os.WriteFile(path, []byte(content), 0o644)
}

func fileContent(file generator.FilePlan) string {
	if strings.TrimSpace(file.Content) != "" {
		return file.Content
	}
	return "# " + file.Path + "\n\nGenerated placeholder for " + file.Purpose + "\n"
}

func renderPreviewHTML(blueprint generator.Blueprint) string {
	tokens := map[string]string{
		"bg":      "#f4f8fc",
		"surface": "#ffffff",
		"ink":     "#172233",
		"muted":   "#637184",
		"line":    "#d5dfec",
		"accent":  "#2563eb",
	}
	if len(blueprint.Themes) > 0 {
		for key, value := range blueprint.Themes[0].Tokens {
			tokens[key] = value
		}
	}

	sections := []string{}
	for _, section := range blueprint.Preview.Sections {
		sections = append(sections, "<span>"+html.EscapeString(section)+"</span>")
	}
	routes := []string{}
	for _, route := range blueprint.Routes {
		routes = append(routes, "<li><code>"+html.EscapeString(route.Path)+"</code><span>"+html.EscapeString(route.Purpose)+"</span></li>")
	}
	return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>` + html.EscapeString(blueprint.Name) + ` Preview</title>
    <style>
      :root {
        color-scheme: light;
        --bg: ` + html.EscapeString(tokens["bg"]) + `;
        --surface: ` + html.EscapeString(tokens["surface"]) + `;
        --ink: ` + html.EscapeString(tokens["ink"]) + `;
        --muted: ` + html.EscapeString(tokens["muted"]) + `;
        --line: ` + html.EscapeString(tokens["line"]) + `;
        --accent: ` + html.EscapeString(tokens["accent"]) + `;
      }
      * { box-sizing: border-box; }
      body { margin: 0; background: var(--bg); color: var(--ink); font-family: Inter, ui-sans-serif, system-ui, sans-serif; }
      main { min-height: 100vh; display: grid; gap: 24px; align-content: center; padding: 40px; }
      .shell { display: grid; gap: 24px; max-width: 1040px; }
      .hero { display: grid; gap: 16px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); padding: 32px; }
      .eyebrow { margin: 0; color: var(--accent); font-size: 12px; font-weight: 900; text-transform: uppercase; }
      h1 { max-width: 14ch; margin: 0; font-size: clamp(36px, 7vw, 76px); line-height: 1; }
      p { max-width: 70ch; margin: 0; color: var(--muted); line-height: 1.6; }
      .sections { display: flex; flex-wrap: wrap; gap: 8px; }
      .sections span { border: 1px solid var(--line); border-radius: 999px; background: var(--bg); padding: 8px 12px; color: var(--muted); font-weight: 800; }
      .meta { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
      .meta article, .routes { border: 1px solid var(--line); border-radius: 8px; background: var(--surface); padding: 16px; }
      .meta span { display: block; color: var(--muted); font-size: 12px; font-weight: 900; text-transform: uppercase; }
      .meta strong { display: block; margin-top: 4px; overflow-wrap: anywhere; font-size: 24px; }
      .routes ul { display: grid; gap: 10px; margin: 12px 0 0; padding: 0; list-style: none; }
      .routes li { display: grid; grid-template-columns: 120px minmax(0, 1fr); gap: 12px; border-top: 1px solid var(--line); padding-top: 10px; }
      code { color: var(--accent); overflow-wrap: anywhere; }
      @media (max-width: 720px) { main { padding: 20px; } .meta, .routes li { grid-template-columns: 1fr; } }
    </style>
  </head>
  <body>
    <main>
      <div class="shell">
        <section class="hero">
          <p class="eyebrow">` + html.EscapeString(blueprint.Template.Label) + `</p>
          <h1>` + html.EscapeString(blueprint.Preview.Title) + `</h1>
          <p>` + html.EscapeString(blueprint.Preview.Subtitle) + `</p>
          <div class="sections">` + strings.Join(sections, "") + `</div>
        </section>
        <section class="meta">
          <article><span>Project</span><strong>` + html.EscapeString(blueprint.Name) + `</strong></article>
          <article><span>Stack</span><strong>` + html.EscapeString(blueprint.Stack.Frontend+"/"+blueprint.Stack.Backend) + `</strong></article>
          <article><span>Files</span><strong>` + fmt.Sprintf("%d", len(blueprint.Files)) + `</strong></article>
        </section>
        <section class="routes">
          <p class="eyebrow">Routes</p>
          <ul>` + strings.Join(routes, "") + `</ul>
        </section>
      </div>
    </main>
  </body>
</html>
`
}
