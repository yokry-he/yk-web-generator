package main

import (
	"archive/zip"
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"yk-web-generator/backend/internal/generator"
)

func TestSourceProjectReopensAfterRestartAndDownloadsSavedFiles(t *testing.T) {
	previousDir, previousHistory := sourceArchiveDir, generationRecords
	restore := resetProjectsForTest()
	t.Cleanup(func() {
		restore()
		sourceArchiveDir, generationRecords = previousDir, previousHistory
	})
	dir := t.TempDir()
	if err := openSourceArchive(dir); err != nil {
		t.Fatal(err)
	}
	project := generator.Blueprint{
		ID: "portfolio", Name: "Portfolio",
		Files:    []generator.FilePlan{{Path: "index.html", Content: "<h1>Saved portfolio</h1>"}},
		Delivery: generator.DeliveryPlan{ZipName: "portfolio.zip"},
	}
	if err := recordSourceProject(project, "generate", "generated"); err != nil {
		t.Fatal(err)
	}
	oldTime := projectRecords[0].CreatedAt
	if err := recordSourceProject(project, "download", "packaged"); err != nil {
		t.Fatal(err)
	}
	// A failed write must leave the previous snapshot and history available.
	sourceArchiveDir = filepath.Join(dir, "missing")
	modified := project
	modified.Name = "Unwritten change"
	if err := recordSourceProject(modified, "generate", "generated"); err == nil || projectRecords[0].Name != project.Name || len(generationRecords) != 2 {
		t.Fatalf("failed snapshot changed state, err=%v", err)
	}
	if err := openSourceArchive(dir); err != nil {
		t.Fatal(err)
	}
	if len(projectRecords) != 1 || !projectRecords[0].CreatedAt.Equal(oldTime) || projectRecords[0].Status != "packaged" ||
		len(generationRecords) != 2 || generationRecords[0].ProjectID != project.ID {
		t.Fatalf("project or history failed to round trip: %#v %#v", projectRecords, generationRecords)
	}
	req := httptest.NewRequest(http.MethodGet, "/api/projects/portfolio/package", nil)
	req.SetPathValue("id", project.ID)
	res := httptest.NewRecorder()
	handleSavedProjectPackage(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("download status %d", res.Code)
	}
	reader, err := zip.NewReader(bytes.NewReader(res.Body.Bytes()), int64(res.Body.Len()))
	if err != nil {
		t.Fatal(err)
	}
	file, err := reader.Open("portfolio/index.html")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	data, err := io.ReadAll(file)
	if err != nil || string(data) != project.Files[0].Content {
		t.Fatalf("downloaded data %q, err=%v", data, err)
	}

	project.Quality = []generator.QualityCheck{{Status: "fail"}}
	if err := recordSourceProject(project, "generate", "generated"); err != nil {
		t.Fatal(err)
	}
	denied := httptest.NewRecorder()
	handleSavedProjectPackage(denied, req)
	if denied.Code != http.StatusConflict {
		t.Fatalf("failed quality check returned %d", denied.Code)
	}
}
