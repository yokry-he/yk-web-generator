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

func TestPreviewWorkerCreatesWorkspaceAndLogs(t *testing.T) {
	root := t.TempDir()
	preview := NewPreviewWorker(PreviewConfig{
		RootDir: root,
		BaseURL: "http://localhost:8090",
		TTL:     time.Hour,
		Runtime: &recordingRuntime{},
	})
	blueprint, err := generator.Generate(generator.ProjectRequest{
		Name:     "preview-app",
		Template: "tool-site",
	})
	if err != nil {
		t.Fatalf("Generate returned error: %v", err)
	}

	session, err := preview.StartPreview(context.Background(), blueprint)
	if err != nil {
		t.Fatalf("StartPreview returned error: %v", err)
	}

	if session.ID == "" || session.ProjectID != blueprint.ID {
		t.Fatalf("unexpected preview session: %+v", session)
	}
	if session.Status != "running" || session.URL == "" {
		t.Fatalf("expected running session with URL, got %+v", session)
	}
	if session.PID != 4242 || session.Port != 49152 || session.Runtime != "test-runtime" {
		t.Fatalf("expected runtime process details, got %+v", session)
	}
	if session.ExpiresAt.Sub(session.CreatedAt) != time.Hour {
		t.Fatalf("expected ttl to set expiresAt, got %+v", session)
	}

	if _, err := os.Stat(filepath.Join(session.WorkspaceDir, "source", "README.md")); err != nil {
		t.Fatalf("expected source README in preview workspace: %v", err)
	}
	html, err := os.ReadFile(filepath.Join(session.WorkspaceDir, "preview", "index.html"))
	if err != nil {
		t.Fatalf("expected preview html: %v", err)
	}
	if !strings.Contains(string(html), blueprint.Preview.Title) {
		t.Fatalf("expected preview title in html, got %s", string(html))
	}
	logs, err := preview.Logs(session.ID)
	if err != nil {
		t.Fatalf("Logs returned error: %v", err)
	}
	if !strings.Contains(logs, "preview session started") {
		t.Fatalf("expected preview log content, got %q", logs)
	}
}

func TestPreviewWorkerCleansExpiredSessions(t *testing.T) {
	root := t.TempDir()
	preview := NewPreviewWorker(PreviewConfig{
		RootDir: root,
		BaseURL: "http://localhost:8090",
		TTL:     time.Nanosecond,
		Runtime: &recordingRuntime{},
	})
	blueprint, err := generator.Generate(generator.ProjectRequest{Template: "tool-site", Name: "expired-preview"})
	if err != nil {
		t.Fatalf("Generate returned error: %v", err)
	}

	session, err := preview.StartPreview(context.Background(), blueprint)
	if err != nil {
		t.Fatalf("StartPreview returned error: %v", err)
	}
	time.Sleep(time.Millisecond)

	removed := preview.CleanupExpired(context.Background())
	if removed != 1 {
		t.Fatalf("expected one removed session, got %d", removed)
	}
	if _, ok := preview.Session(session.ID); ok {
		t.Fatalf("expected expired session to be removed")
	}
	if _, err := os.Stat(session.WorkspaceDir); !os.IsNotExist(err) {
		t.Fatalf("expected workspace directory removed, got %v", err)
	}
}

func TestPreviewWorkerStopsRuntimeProcess(t *testing.T) {
	root := t.TempDir()
	runtime := &recordingRuntime{}
	preview := NewPreviewWorker(PreviewConfig{
		RootDir: root,
		BaseURL: "http://localhost:8090",
		TTL:     time.Hour,
		Runtime: runtime,
	})
	blueprint, err := generator.Generate(generator.ProjectRequest{Template: "tool-site", Name: "stoppable-preview"})
	if err != nil {
		t.Fatalf("Generate returned error: %v", err)
	}
	session, err := preview.StartPreview(context.Background(), blueprint)
	if err != nil {
		t.Fatalf("StartPreview returned error: %v", err)
	}

	stopped, err := preview.StopPreview(context.Background(), session.ID)
	if err != nil {
		t.Fatalf("StopPreview returned error: %v", err)
	}
	if stopped.Status != "stopped" {
		t.Fatalf("expected stopped status, got %+v", stopped)
	}
	if runtime.stopCount != 1 {
		t.Fatalf("expected runtime stop, got %d", runtime.stopCount)
	}
	logs, err := preview.Logs(session.ID)
	if err != nil {
		t.Fatalf("Logs returned error: %v", err)
	}
	if !strings.Contains(logs, "preview runtime stopped") {
		t.Fatalf("expected stop log, got %q", logs)
	}
}

type recordingRuntime struct {
	stopCount int
}

func (runtime *recordingRuntime) Start(_ context.Context, _ string, _ string) (RuntimeProcess, error) {
	return RuntimeProcess{
		Runtime: "test-runtime",
		PID:     4242,
		Port:    49152,
		URL:     "http://127.0.0.1:49152",
		Command: []string{"test-preview"},
	}, nil
}

func (runtime *recordingRuntime) Stop(_ context.Context, _ RuntimeProcess) error {
	runtime.stopCount++
	return nil
}
