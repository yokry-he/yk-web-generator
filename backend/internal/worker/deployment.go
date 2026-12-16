package worker

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"yk-web-generator/backend/internal/generator"
)

type DeploymentConfig struct {
	RootDir    string
	BindHost   string
	PythonPath string
	Runtime    DeploymentRuntime
	// Limiter 限制活跃预览与部署的合计进程数；nil 时使用进程级共享上限。
	Limiter *ActiveSlotLimiter
}

type DeployTarget struct {
	ID          string            `json:"id"`
	Name        string            `json:"name"`
	Type        string            `json:"type"`
	Status      string            `json:"status"`
	Description string            `json:"description"`
	Host        string            `json:"host"`
	Port        int               `json:"port"`
	URL         string            `json:"url"`
	Settings    map[string]string `json:"settings"`
	CreatedAt   time.Time         `json:"createdAt"`
	UpdatedAt   time.Time         `json:"updatedAt"`
}

type DeploymentRun struct {
	ID           string    `json:"id"`
	ProjectID    string    `json:"projectId"`
	TargetID     string    `json:"targetId"`
	TargetName   string    `json:"targetName"`
	TargetType   string    `json:"targetType"`
	Status       string    `json:"status"`
	Runtime      string    `json:"runtime"`
	URL          string    `json:"url"`
	PID          int       `json:"pid"`
	Port         int       `json:"port"`
	Command      []string  `json:"command"`
	WorkspaceDir string    `json:"workspaceDir"`
	LogPath      string    `json:"logPath"`
	ArtifactPath string    `json:"artifactPath"`
	FileCount    int       `json:"fileCount"`
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

type DeploymentRuntime interface {
	Start(ctx context.Context, artifactDir string, logPath string) (RuntimeProcess, error)
	Stop(ctx context.Context, process RuntimeProcess) error
}

type DeploymentWorker struct {
	mu        sync.Mutex
	config    DeploymentConfig
	runtime   DeploymentRuntime
	limiter   *ActiveSlotLimiter
	targets   map[string]DeployTarget
	runs      map[string]DeploymentRun
	processes map[string]RuntimeProcess
	clock     func() time.Time
}

func NewDeploymentWorker(config DeploymentConfig) *DeploymentWorker {
	config.RootDir = strings.TrimSpace(config.RootDir)
	if config.RootDir == "" {
		config.RootDir = "deployment-runs"
	}
	config.BindHost = strings.TrimSpace(config.BindHost)
	if config.BindHost == "" {
		config.BindHost = "127.0.0.1"
	}
	config.PythonPath = strings.TrimSpace(config.PythonPath)
	if config.PythonPath == "" {
		config.PythonPath = "python3"
	}
	runtime := config.Runtime
	if runtime == nil {
		runtime = GoStaticRuntime{
			BindHost: config.BindHost,
			Name:     "go-static-deployment",
		}
	}
	limiter := config.Limiter
	if limiter == nil {
		limiter = defaultActiveSlotLimiter()
	}
	now := time.Now().UTC()
	targets := map[string]DeployTarget{}
	for _, target := range defaultDeployTargets(config.BindHost, now) {
		targets[target.ID] = target
	}
	return &DeploymentWorker{
		config:    config,
		runtime:   runtime,
		limiter:   limiter,
		targets:   targets,
		runs:      map[string]DeploymentRun{},
		processes: map[string]RuntimeProcess{},
		clock:     func() time.Time { return time.Now().UTC() },
	}
}

func (worker *DeploymentWorker) ListTargets() []DeployTarget {
	worker.mu.Lock()
	defer worker.mu.Unlock()

	targets := make([]DeployTarget, 0, len(worker.targets))
	for _, target := range worker.targets {
		targets = append(targets, cloneDeployTarget(target))
	}
	sort.Slice(targets, func(left, right int) bool {
		return deployTargetRank(targets[left].ID) < deployTargetRank(targets[right].ID)
	})
	return targets
}

func (worker *DeploymentWorker) ListRuns() []DeploymentRun {
	worker.mu.Lock()
	defer worker.mu.Unlock()

	runs := make([]DeploymentRun, 0, len(worker.runs))
	for _, run := range worker.runs {
		runs = append(runs, cloneDeploymentRun(run))
	}
	sort.Slice(runs, func(left, right int) bool {
		return runs[left].CreatedAt.After(runs[right].CreatedAt)
	})
	return runs
}

func (worker *DeploymentWorker) Run(ctx context.Context, targetID string, blueprint generator.Blueprint) (DeploymentRun, error) {
	if strings.TrimSpace(blueprint.ID) == "" {
		return DeploymentRun{}, errors.New("blueprint id is required")
	}

	worker.mu.Lock()
	target, ok := worker.targets[strings.TrimSpace(targetID)]
	worker.mu.Unlock()
	if !ok {
		return DeploymentRun{}, errors.New("deploy target was not found")
	}
	if target.Status != "active" || target.Type != "local-static" {
		return DeploymentRun{}, fmt.Errorf("deploy target %s is not executable yet", target.Type)
	}

	// 活跃预览与部署共享同一个并发上限，超限直接失败而不是排队起进程。
	if err := worker.limiter.Acquire(); err != nil {
		return DeploymentRun{}, err
	}
	releaseSlot := true
	defer func() {
		if releaseSlot {
			worker.limiter.Release()
		}
	}()

	now := worker.clock()
	runID := newRunID(blueprint.ID)
	workspaceDir := filepath.Join(worker.config.RootDir, runID)
	sourceDir := filepath.Join(workspaceDir, "source")
	artifactDir := filepath.Join(workspaceDir, "artifact")
	logPath := filepath.Join(workspaceDir, "deployment.log")

	defer func() {
		if releaseSlot {
			_ = os.RemoveAll(workspaceDir)
		}
	}()
	if err := os.MkdirAll(sourceDir, 0o755); err != nil {
		return DeploymentRun{}, err
	}
	if err := os.MkdirAll(artifactDir, 0o755); err != nil {
		return DeploymentRun{}, err
	}
	for _, file := range blueprint.Files {
		if err := writePreviewFile(sourceDir, file.Path, fileContent(file)); err != nil {
			return DeploymentRun{}, err
		}
	}
	if err := writeSiteArtifact(artifactDir, blueprint); err != nil {
		return DeploymentRun{}, err
	}
	logs := fmt.Sprintf("deployment run started\nproject=%s\ntarget=%s\nfiles=%d\nworkspace=%s\ncreatedAt=%s\n", blueprint.ID, target.ID, len(blueprint.Files), workspaceDir, now.Format(time.RFC3339))
	if err := os.WriteFile(logPath, []byte(logs), 0o644); err != nil {
		return DeploymentRun{}, err
	}

	process, err := worker.runtime.Start(context.Background(), artifactDir, logPath)
	if err != nil {
		appendLog(logPath, "deployment runtime failed: "+err.Error()+"\n")
		return DeploymentRun{}, err
	}

	run := DeploymentRun{
		ID:           runID,
		ProjectID:    blueprint.ID,
		TargetID:     target.ID,
		TargetName:   target.Name,
		TargetType:   target.Type,
		Status:       "running",
		Runtime:      process.Runtime,
		URL:          process.URL,
		PID:          process.PID,
		Port:         process.Port,
		Command:      append([]string(nil), process.Command...),
		WorkspaceDir: workspaceDir,
		LogPath:      logPath,
		ArtifactPath: artifactDir,
		FileCount:    len(blueprint.Files),
		CreatedAt:    now,
		UpdatedAt:    now,
	}

	worker.mu.Lock()
	worker.runs[run.ID] = run
	worker.processes[run.ID] = process
	worker.mu.Unlock()
	releaseSlot = false
	return run, nil
}

func (worker *DeploymentWorker) Stop(ctx context.Context, id string) (DeploymentRun, error) {
	worker.mu.Lock()
	run, ok := worker.runs[strings.TrimSpace(id)]
	if !ok {
		worker.mu.Unlock()
		return DeploymentRun{}, errors.New("deployment run was not found")
	}
	process, hasProcess := worker.processes[run.ID]
	worker.mu.Unlock()

	if hasProcess {
		if err := worker.runtime.Stop(ctx, process); err != nil {
			appendLog(run.LogPath, "deployment runtime stop failed: "+err.Error()+"\n")
			return DeploymentRun{}, err
		}
		appendLog(run.LogPath, "deployment runtime stopped\n")
	}

	worker.mu.Lock()
	defer worker.mu.Unlock()
	run.Status = "stopped"
	run.UpdatedAt = worker.clock()
	worker.runs[run.ID] = run
	delete(worker.processes, run.ID)
	if hasProcess {
		worker.limiter.Release()
	}
	return cloneDeploymentRun(run), nil
}

func (worker *DeploymentWorker) Logs(id string) (string, error) {
	worker.mu.Lock()
	run, ok := worker.runs[strings.TrimSpace(id)]
	worker.mu.Unlock()
	if !ok {
		return "", errors.New("deployment run was not found")
	}
	return readLogTail(run.LogPath, maxJobLogBytes)
}

// StopAll 停止全部活跃部署，用于主进程优雅关停。
func (worker *DeploymentWorker) StopAll(ctx context.Context) int {
	worker.mu.Lock()
	ids := make([]string, 0, len(worker.processes))
	for id := range worker.processes {
		ids = append(ids, id)
	}
	worker.mu.Unlock()

	stopped := 0
	for _, id := range ids {
		if _, err := worker.Stop(ctx, id); err == nil {
			stopped++
		}
	}
	return stopped
}

// PurgeWorkspace 清空部署工作区根目录下的历史残留目录。
func (worker *DeploymentWorker) PurgeWorkspace() error {
	return PurgeWorkspaceDir(worker.config.RootDir)
}

type StaticDeploymentRuntime struct {
	BindHost   string
	PythonPath string
}

func (runtime StaticDeploymentRuntime) Start(ctx context.Context, artifactDir string, logPath string) (RuntimeProcess, error) {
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

	command := []string{pythonPath, "-m", "http.server", strconv.Itoa(port), "--bind", host, "--directory", artifactDir}
	logFile, err := os.OpenFile(logPath, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return RuntimeProcess{}, err
	}
	appendLog(logPath, "starting local static deployment runtime\ncommand="+strings.Join(command, " ")+"\n")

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
			_, _ = logFile.WriteString("deployment runtime exited: " + err.Error() + "\n")
		} else {
			_, _ = logFile.WriteString("deployment runtime exited\n")
		}
		_ = logFile.Close()
		done <- err
	}()

	return RuntimeProcess{
		Runtime: "local-static",
		PID:     cmd.Process.Pid,
		Port:    port,
		URL:     "http://" + host + ":" + strconv.Itoa(port),
		Command: command,
		process: cmd.Process,
		done:    done,
	}, nil
}

func (runtime StaticDeploymentRuntime) Stop(ctx context.Context, process RuntimeProcess) error {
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
		return errors.New("deployment runtime did not stop within timeout")
	}
}

func defaultDeployTargets(host string, now time.Time) []DeployTarget {
	return []DeployTarget{
		{
			ID:          "local-static",
			Name:        "Local static deployment",
			Type:        "local-static",
			Status:      "active",
			Description: "Serves generated artifacts from a local Go static file server for private deployment validation.",
			Host:        host,
			Settings: map[string]string{
				"runtime": "go-static",
			},
			CreatedAt: now,
			UpdatedAt: now,
		},
		{
			ID:          "local-docker",
			Name:        "Local Docker Compose",
			Type:        "local-docker",
			Status:      "planned",
			Description: "Reserved for local Docker or Compose deployment after build strategy selection.",
			Host:        "localhost",
			Settings: map[string]string{
				"mode": "compose",
			},
			CreatedAt: now,
			UpdatedAt: now,
		},
		{
			ID:          "ssh-customer",
			Name:        "Customer SSH server",
			Type:        "ssh",
			Status:      "planned",
			Description: "Reserved for SSH upload and remote start against customer-owned servers.",
			Host:        "customer-server",
			Settings: map[string]string{
				"credential": "required",
			},
			CreatedAt: now,
			UpdatedAt: now,
		},
	}
}

func cloneDeployTarget(target DeployTarget) DeployTarget {
	target.Settings = cloneStringMap(target.Settings)
	return target
}

func cloneDeploymentRun(run DeploymentRun) DeploymentRun {
	run.Command = append([]string(nil), run.Command...)
	return run
}

func cloneStringMap(values map[string]string) map[string]string {
	if values == nil {
		return map[string]string{}
	}
	clone := make(map[string]string, len(values))
	for key, value := range values {
		clone[key] = value
	}
	return clone
}

func deployTargetRank(id string) int {
	switch id {
	case "local-static":
		return 0
	case "local-docker":
		return 1
	case "ssh-customer":
		return 2
	default:
		return 100
	}
}
