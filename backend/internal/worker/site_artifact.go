package worker

import (
	"fmt"
	"html"
	"os"
	"path/filepath"
	"strings"

	"yk-web-generator/backend/internal/generator"
)

// Executable code comes from the versioned release build. Each saved blueprint
// supplies its own settings and theme, without running user input on the host.
func writeSiteArtifact(dest string, bp generator.Blueprint) error {
	t := bp.Template
	if t.SourceStack == nil {
		return os.WriteFile(filepath.Join(dest, "index.html"), []byte(renderPreviewHTML(bp)), 0644)
	}
	if !filepath.IsLocal(t.SourceDir) || !filepath.IsLocal(t.Version) || strings.ContainsAny(t.SourceDir+t.Version, "/\\") {
		return fmt.Errorf("invalid template runtime")
	}
	root := os.Getenv("SITE_RUNTIMES_DIR")
	if root == "" {
		root = ".cache/site-runtimes"
	}
	runtimeDir := filepath.Join(root, t.SourceDir, t.Version)
	if err := os.CopyFS(dest, os.DirFS(runtimeDir)); err != nil {
		return fmt.Errorf("template runtime %s@%s unavailable; run npm run build:sites: %w", t.ID, t.Version, err)
	}
	index := filepath.Join(dest, "index.html")
	raw, err := os.ReadFile(index)
	if err != nil {
		return err
	}
	values := map[string]string{}
	for _, v := range bp.Variables {
		values[v.Key] = html.EscapeString(v.Value)
	}
	themeLink := ""
	for _, f := range bp.Files {
		switch f.Path {
		case filepath.ToSlash(filepath.Join(t.WebRoot, "public/site-settings.js")):
			if err := writePreviewFile(dest, "site-settings.js", f.Content); err != nil {
				return err
			}
		case filepath.ToSlash(filepath.Join(t.WebRoot, "src/theme/generated-tokens.css")):
			if err := writePreviewFile(dest, "site-theme.css", f.Content); err != nil {
				return err
			}
			themeLink = `<link rel="stylesheet" href="/site-theme.css">`
		}
	}
	renderEntry := func(path string, entry []byte) error {
		page, err := generator.RenderTemplate(string(entry), values)
		if err != nil {
			return err
		}
		return writePreviewFile(dest, path, strings.Replace(page, "</head>", themeLink+"</head>", 1))
	}
	if err := renderEntry("index.html", raw); err != nil {
		return err
	}
	for _, r := range t.SourceRoutes {
		path := strings.Trim(r.Path, "/")
		if path == "" || strings.Contains(path, ":") {
			continue
		}
		if !filepath.IsLocal(path) {
			return fmt.Errorf("invalid site route")
		}
		routeEntry := filepath.Join(path, "index.html")
		content, readErr := os.ReadFile(filepath.Join(runtimeDir, routeEntry))
		if os.IsNotExist(readErr) {
			content = raw
		} else if readErr != nil {
			return readErr
		}
		if err := renderEntry(routeEntry, content); err != nil {
			return err
		}
	}
	return nil
}
