package worker

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"yk-web-generator/backend/internal/generator"
)

func TestDeploymentWorkerRunsLocalStaticDeployment(t *testing.T) {
	root := t.TempDir()
	deployment := NewDeploymentWorker(DeploymentConfig{
		RootDir: root,
		Runtime: &recordingDeploymentRuntime{},
	})
	deployment.clock = func() time.Time { return time.Date(2026, 6, 9, 16, 30, 0, 0, time.UTC) }

	targets := deployment.ListTargets()
	if len(targets) != 3 {
		t.Fatalf("expected default deploy targets, got %+v", targets)
	}
	if targets[0].ID == "" || targets[0].Settings["runtime"] == "" {
		t.Fatalf("expected target metadata, got %+v", targets[0])
	}

	blueprint, err := generator.Generate(generator.ProjectRequest{
		Name:     "deploy-app",
		Template: "tool-site",
		Frontend: "vue",
		Backend:  "go",
	})
	if err != nil {
		t.Fatalf("generate blueprint: %v", err)
	}

	run, err := deployment.Run(context.Background(), "local-static", blueprint)
	if err != nil {
		t.Fatalf("run deployment: %v", err)
	}
	if run.Status != "running" || run.Runtime != "test-deployment" || run.Port != 49200 || run.PID != 5252 {
		t.Fatalf("unexpected deployment run: %+v", run)
	}
	if run.URL != "http://127.0.0.1:49200" || run.ArtifactPath == "" {
		t.Fatalf("expected deployment endpoint and artifact path, got %+v", run)
	}
	if _, err := os.Stat(filepath.Join(run.ArtifactPath, "index.html")); err != nil {
		t.Fatalf("expected deployment artifact html: %v", err)
	}

	logs, err := deployment.Logs(run.ID)
	if err != nil {
		t.Fatalf("deployment logs: %v", err)
	}
	if !strings.Contains(logs, "deployment run started") {
		t.Fatalf("expected deployment log content, got %q", logs)
	}
}

func TestDeploymentWorkerStopsDeploymentRuntime(t *testing.T) {
	root := t.TempDir()
	runtime := &recordingDeploymentRuntime{}
	deployment := NewDeploymentWorker(DeploymentConfig{
		RootDir: root,
		Runtime: runtime,
	})

	blueprint, err := generator.Generate(generator.ProjectRequest{Template: "tool-site", Name: "stop-deploy"})
	if err != nil {
		t.Fatalf("generate blueprint: %v", err)
	}
	run, err := deployment.Run(context.Background(), "local-static", blueprint)
	if err != nil {
		t.Fatalf("run deployment: %v", err)
	}

	stopped, err := deployment.Stop(context.Background(), run.ID)
	if err != nil {
		t.Fatalf("stop deployment: %v", err)
	}
	if stopped.Status != "stopped" {
		t.Fatalf("expected stopped deployment, got %+v", stopped)
	}
	if runtime.stopCount != 1 {
		t.Fatalf("expected runtime stop, got %d", runtime.stopCount)
	}
	logs, err := deployment.Logs(run.ID)
	if err != nil {
		t.Fatalf("deployment logs: %v", err)
	}
	if !strings.Contains(logs, "deployment runtime stopped") {
		t.Fatalf("expected stop log, got %q", logs)
	}
}

func TestDeploymentWorkerRejectsPlannedTargets(t *testing.T) {
	deployment := NewDeploymentWorker(DeploymentConfig{
		RootDir: t.TempDir(),
		Runtime: &recordingDeploymentRuntime{},
	})
	blueprint, err := generator.Generate(generator.ProjectRequest{Template: "tool-site", Name: "future-deploy"})
	if err != nil {
		t.Fatalf("generate blueprint: %v", err)
	}
	if _, err := deployment.Run(context.Background(), "ssh-customer", blueprint); err == nil {
		t.Fatal("expected planned target rejection")
	}
}

type recordingDeploymentRuntime struct {
	stopCount int
}

func (runtime *recordingDeploymentRuntime) Start(_ context.Context, _ string, _ string) (RuntimeProcess, error) {
	return RuntimeProcess{
		Runtime: "test-deployment",
		PID:     5252,
		Port:    49200,
		URL:     "http://127.0.0.1:49200",
		Command: []string{"test-deployment"},
	}, nil
}

func (runtime *recordingDeploymentRuntime) Stop(_ context.Context, _ RuntimeProcess) error {
	runtime.stopCount++
	return nil
}
