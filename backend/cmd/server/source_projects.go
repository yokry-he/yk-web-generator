package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"yk-web-generator/backend/internal/generator"
)

type sourceSnapshot struct {
	Project   projectRecord       `json:"project"`
	Blueprint generator.Blueprint `json:"blueprint"`
	History   []generationRecord  `json:"history"`
}

var sourceArchiveDir string

func snapshotName(id string) string {
	hash := sha256.Sum256([]byte(id))
	return hex.EncodeToString(hash[:]) + ".json"
}

// Called before serving requests. Old projects without a snapshot existed only in memory.
func openSourceArchive(dir string) error {
	if dir == "" {
		dir = filepath.Join(".run", "source-projects")
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	files, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	var projects []projectRecord
	var history []generationRecord
	blueprints := make(map[string]generator.Blueprint)
	for _, file := range files {
		if !file.Type().IsRegular() || !strings.HasSuffix(file.Name(), ".json") {
			continue
		}
		data, err := os.ReadFile(filepath.Join(dir, file.Name()))
		if err != nil {
			return err
		}
		var saved sourceSnapshot
		if err := json.Unmarshal(data, &saved); err != nil {
			return fmt.Errorf("read %s: %w", file.Name(), err)
		}
		id := saved.Project.ID
		if id == "" || saved.Blueprint.ID != id || snapshotName(id) != file.Name() {
			return fmt.Errorf("invalid project snapshot %s", file.Name())
		}
		projects = append(projects, saved.Project)
		history = append(history, saved.History...)
		blueprints[id] = saved.Blueprint
	}
	sort.Slice(projects, func(i, j int) bool { return projects[i].UpdatedAt.After(projects[j].UpdatedAt) })
	sort.Slice(history, func(i, j int) bool { return history[i].CreatedAt.After(history[j].CreatedAt) })
	if len(history) > 25 {
		history = history[:25]
	}
	sourceArchiveDir, projectRecords, projectBlueprints, generationRecords = dir, projects, blueprints, history
	return nil
}

func writeSnapshot(dir string, snapshot sourceSnapshot) error {
	file, err := os.CreateTemp(dir, ".pending-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	err = json.NewEncoder(file).Encode(snapshot)
	if err == nil {
		err = file.Sync()
	}
	closeErr := file.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(file.Name(), filepath.Join(dir, snapshotName(snapshot.Project.ID)))
}

func recordSourceProject(blueprint generator.Blueprint, mode, status string) error {
	projectsMu.Lock()
	defer projectsMu.Unlock()
	recordsMu.Lock()
	defer recordsMu.Unlock()
	now := time.Now().UTC()
	record := projectRecord{
		ID:                blueprint.ID,
		Name:              blueprint.Name,
		Description:       blueprint.Summary,
		TemplateID:        blueprint.Template.ID,
		TemplateLabel:     blueprint.Template.Label,
		IndustryPackID:    projectIndustryPackID(blueprint),
		IndustryPackLabel: projectIndustryPackLabel(blueprint),
		Frontend:          blueprint.Stack.Frontend,
		Backend:           blueprint.Stack.Backend,
		Status:            status,
		FileCount:         len(blueprint.Files),
		Presets:           presetIDs(blueprint.Presets),
		Themes:            themeIDs(blueprint.Themes),
		CreatedAt:         now,
		UpdatedAt:         now,
	}
	listIndex := -1
	for index, existing := range projectRecords {
		if existing.ID == blueprint.ID {
			record.CreatedAt = existing.CreatedAt
			listIndex = index
			break
		}
	}
	run := generationRecord{
		ProjectID: blueprint.ID, ID: fmt.Sprintf("%s-%d", blueprint.ID, now.UnixNano()),
		Name: blueprint.Name, Template: blueprint.Template.Label, Mode: mode, Status: "completed", FileCount: len(blueprint.Files), CreatedAt: now,
	}
	if sourceArchiveDir != "" {
		history := []generationRecord{run}
		for _, entry := range generationRecords {
			if entry.ProjectID == blueprint.ID && len(history) < 25 {
				history = append(history, entry)
			}
		}
		if err := writeSnapshot(sourceArchiveDir, sourceSnapshot{record, blueprint, history}); err != nil {
			return err
		}
	}
	if listIndex >= 0 {
		projectRecords = append(projectRecords[:listIndex], projectRecords[listIndex+1:]...)
	}
	if projectBlueprints == nil {
		projectBlueprints = make(map[string]generator.Blueprint)
	}
	projectBlueprints[blueprint.ID] = blueprint
	projectRecords = append([]projectRecord{record}, projectRecords...)
	generationRecords = append([]generationRecord{run}, generationRecords...)
	if len(generationRecords) > 25 {
		generationRecords = generationRecords[:25]
	}
	return nil
}

// Export the exact saved files even when the generator currently has a different form open.
func handleSavedProjectPackage(w http.ResponseWriter, r *http.Request) {
	blueprint, ok := findProjectBlueprint(r.PathValue("id"))
	if !ok {
		writeError(w, http.StatusNotFound, "project_not_found", "Project was not found.")
		return
	}
	if len(failedQualityChecks(blueprint.Quality)) > 0 {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "quality_gate", "checks": blueprint.Quality})
		return
	}
	payload, err := zipBlueprint(blueprint)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "zip_failed", "Could not package this project.")
		return
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", `attachment; filename="`+blueprint.Delivery.ZipName+`"`)
	w.Write(payload)
}
