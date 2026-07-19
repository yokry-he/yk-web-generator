package worker

import (
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"yk-web-generator/backend/internal/generator"
)

func TestGoStaticRuntimeServesFilesOverRealListener(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<h1>go-static</h1>"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, "assets"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "assets", "app.css"), []byte("body{margin:0}"), 0o644); err != nil {
		t.Fatal(err)
	}
	logPath := filepath.Join(t.TempDir(), "runtime.log")

	runtime := GoStaticRuntime{}
	process, err := runtime.Start(context.Background(), dir, logPath)
	if err != nil {
		t.Fatalf("Start returned error: %v", err)
	}
	if process.Port <= 0 || !strings.Contains(process.URL, ":"+itoa(process.Port)) {
		t.Fatalf("expected bound port in URL, got %+v", process)
	}
	if process.Runtime != "go-static" {
		t.Fatalf("expected go-static runtime name, got %q", process.Runtime)
	}

	client := &http.Client{Timeout: 3 * time.Second}
	response, err := client.Get(process.URL + "/index.html")
	if err != nil {
		t.Fatalf("GET index.html failed: %v", err)
	}
	body, _ := io.ReadAll(response.Body)
	_ = response.Body.Close()
	if response.StatusCode != http.StatusOK || !strings.Contains(string(body), "go-static") {
		t.Fatalf("expected served index.html, got %d %q", response.StatusCode, string(body))
	}

	assetResponse, err := client.Get(process.URL + "/assets/app.css")
	if err != nil {
		t.Fatalf("GET asset failed: %v", err)
	}
	assetBody, _ := io.ReadAll(assetResponse.Body)
	_ = assetResponse.Body.Close()
	if !strings.Contains(string(assetBody), "margin:0") {
		t.Fatalf("expected served asset, got %q", string(assetBody))
	}

	if err := runtime.Stop(context.Background(), process); err != nil {
		t.Fatalf("Stop returned error: %v", err)
	}
	if _, err := client.Get(process.URL + "/index.html"); err == nil {
		t.Fatal("expected listener to be closed after Stop")
	}
	// Stop 需要幂等，优雅关停会调用第二次。
	if err := runtime.Stop(context.Background(), process); err != nil {
		t.Fatalf("second Stop returned error: %v", err)
	}
}

func TestGoStaticRuntimeSatisfiesBothWorkerInterfaces(t *testing.T) {
	var _ PreviewRuntime = GoStaticRuntime{}
	var _ DeploymentRuntime = GoStaticRuntime{}
}

func TestNewRunIDIsUniqueUnderFrozenClock(t *testing.T) {
	ids := map[string]bool{}
	pattern := regexp.MustCompile(`^my-app-[0-9]+-[0-9a-f]{6}$`)
	for index := 0; index < 2000; index++ {
		id := newRunID("my-app")
		if !pattern.MatchString(id) {
			t.Fatalf("unexpected run id shape: %q", id)
		}
		if ids[id] {
			t.Fatalf("duplicate run id: %q", id)
		}
		ids[id] = true
	}
}

func TestPreviewAndDeploymentShareActiveSlotLimit(t *testing.T) {
	limiter := NewActiveSlotLimiter(1)
	preview := NewPreviewWorker(PreviewConfig{
		RootDir: t.TempDir(),
		TTL:     time.Hour,
		Runtime: &recordingRuntime{},
		Limiter: limiter,
	})
	deployment := NewDeploymentWorker(DeploymentConfig{
		RootDir: t.TempDir(),
		Runtime: &recordingDeploymentRuntime{},
		Limiter: limiter,
	})
	blueprint, err := generator.Generate(generator.ProjectRequest{Name: "limited-app", Template: "tool-site"})
	if err != nil {
		t.Fatalf("Generate returned error: %v", err)
	}

	session, err := preview.StartPreview(context.Background(), blueprint)
	if err != nil {
		t.Fatalf("StartPreview returned error: %v", err)
	}
	if _, err := deployment.Run(context.Background(), "local-static", blueprint); !errors.Is(err, ErrActiveLimitReached) {
		t.Fatalf("expected active limit error, got %v", err)
	}

	if _, err := preview.StopPreview(context.Background(), session.ID); err != nil {
		t.Fatalf("StopPreview returned error: %v", err)
	}
	if _, err := deployment.Run(context.Background(), "local-static", blueprint); err != nil {
		t.Fatalf("expected slot release after stop, got %v", err)
	}
	if limiter.Active() != 1 {
		t.Fatalf("expected one active slot, got %d", limiter.Active())
	}
}

func TestPreviewWorkerRejectsWhenLimiterIsSaturated(t *testing.T) {
	limiter := NewActiveSlotLimiter(1)
	preview := NewPreviewWorker(PreviewConfig{
		RootDir: t.TempDir(),
		TTL:     time.Hour,
		Runtime: &recordingRuntime{},
		Limiter: limiter,
	})
	blueprint, err := generator.Generate(generator.ProjectRequest{Name: "busy-app", Template: "tool-site"})
	if err != nil {
		t.Fatalf("Generate returned error: %v", err)
	}
	if _, err := preview.StartPreview(context.Background(), blueprint); err != nil {
		t.Fatalf("first preview should start: %v", err)
	}
	if _, err := preview.StartPreview(context.Background(), blueprint); !errors.Is(err, ErrActiveLimitReached) {
		t.Fatalf("expected active limit error, got %v", err)
	}
}

func TestPreviewWorkerStopAllReleasesSlots(t *testing.T) {
	limiter := NewActiveSlotLimiter(2)
	preview := NewPreviewWorker(PreviewConfig{
		RootDir: t.TempDir(),
		TTL:     time.Hour,
		Runtime: &recordingRuntime{},
		Limiter: limiter,
	})
	blueprint, err := generator.Generate(generator.ProjectRequest{Name: "bulk-app", Template: "tool-site"})
	if err != nil {
		t.Fatalf("Generate returned error: %v", err)
	}
	if _, err := preview.StartPreview(context.Background(), blueprint); err != nil {
		t.Fatalf("first preview: %v", err)
	}
	if _, err := preview.StartPreview(context.Background(), blueprint); err != nil {
		t.Fatalf("second preview: %v", err)
	}
	if stopped := preview.StopAll(context.Background()); stopped != 2 {
		t.Fatalf("expected two stopped sessions, got %d", stopped)
	}
	if limiter.Active() != 0 {
		t.Fatalf("expected all slots released, got %d", limiter.Active())
	}
}

func TestLogsAreCappedToTail(t *testing.T) {
	root := t.TempDir()
	preview := NewPreviewWorker(PreviewConfig{
		RootDir: root,
		TTL:     time.Hour,
		Runtime: &recordingRuntime{},
	})
	blueprint, err := generator.Generate(generator.ProjectRequest{Name: "loggy-app", Template: "tool-site"})
	if err != nil {
		t.Fatalf("Generate returned error: %v", err)
	}
	session, err := preview.StartPreview(context.Background(), blueprint)
	if err != nil {
		t.Fatalf("StartPreview returned error: %v", err)
	}

	headMarker := "HEAD-MARKER-" + strings.Repeat("h", 32) + "\n"
	tailMarker := "TAIL-MARKER-" + strings.Repeat("t", 32) + "\n"
	var builder strings.Builder
	builder.WriteString(headMarker)
	for builder.Len() < maxJobLogBytes+32*1024 {
		builder.WriteString("filler line " + strings.Repeat("x", 64) + "\n")
	}
	builder.WriteString(tailMarker)
	if err := os.WriteFile(session.LogPath, []byte(builder.String()), 0o644); err != nil {
		t.Fatal(err)
	}

	logs, err := preview.Logs(session.ID)
	if err != nil {
		t.Fatalf("Logs returned error: %v", err)
	}
	if int64(len(logs)) > maxJobLogBytes {
		t.Fatalf("expected logs capped at %d bytes, got %d", maxJobLogBytes, len(logs))
	}
	if strings.Contains(logs, "HEAD-MARKER") {
		t.Fatal("expected head of log to be truncated")
	}
	if !strings.Contains(logs, "TAIL-MARKER") {
		t.Fatal("expected tail of log to be preserved")
	}
}

func TestPurgeWorkspaceDirRemovesLeftovers(t *testing.T) {
	root := t.TempDir()
	for _, name := range []string{"session-a", "session-b"} {
		dir := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Join(dir, "nested"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "worker.log"), []byte("stale"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(root, ".DS_Store"), []byte("junk"), 0o644); err != nil {
		t.Fatal(err)
	}

	if err := PurgeWorkspaceDir(root); err != nil {
		t.Fatalf("PurgeWorkspaceDir returned error: %v", err)
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("expected empty workspace, got %d entries", len(entries))
	}
	if err := PurgeWorkspaceDir(filepath.Join(root, "missing")); err != nil {
		t.Fatalf("expected missing workspace to be tolerated, got %v", err)
	}
}

func TestMaxActiveFromEnv(t *testing.T) {
	if got := maxActiveFromEnv("3"); got != 3 {
		t.Fatalf("expected env override 3, got %d", got)
	}
	for _, value := range []string{"", "0", "-2", "abc"} {
		if got := maxActiveFromEnv(value); got != 10 {
			t.Fatalf("expected default 10 for %q, got %d", value, got)
		}
	}
}

func itoa(value int) string {
	return strconv.Itoa(value)
}
