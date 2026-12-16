package generator

import (
	"bytes"
	"encoding/json"
	"fmt"
	"html"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// ThemeInjection 声明磁盘模板接受主题注入的目标路径。生成时按所选主题
// 写出 tokens CSS 与主题元数据 TS，未声明的模板不注入任何主题代码。
type ThemeInjection struct {
	TokensPath string `json:"tokensPath"`
	TSPath     string `json:"tsPath"`
}

// TemplateManifest 是 templates/<id>/manifest.json 的服务端视图。
// requiredVariables/optionalVariables 是当前的声明形式；legacy 的
// variables 字段在读取时归一为 requiredVariables。
// themeContract 缺省按 v1 处理（只注入老键，产物 byte 级不变）；
// 声明 "v2" 后，携带 theme/v2 数据的主题会注入增量键与 dark 变体块。
type TemplateManifest struct {
	EntryFiles        []string        `json:"entryFiles"`
	Frontend          string          `json:"frontend"`
	Backend           string          `json:"backend"`
	WebRoot           string          `json:"webRoot"`
	Routes            []Route         `json:"routes"`
	SupportedPresets  []string        `json:"supportedPresets"`
	ID                string          `json:"id"`
	Type              string          `json:"type"`
	Name              string          `json:"name"`
	Version           string          `json:"version"`
	EntryDir          string          `json:"entryDir"`
	RequiredVariables []string        `json:"requiredVariables"`
	OptionalVariables []string        `json:"optionalVariables"`
	Variables         []string        `json:"variables"`
	ThemeInjection    *ThemeInjection `json:"themeInjection"`
	ThemeContract     string          `json:"themeContract"`
}

// TemplateSource 描述一个已解析的磁盘模板：manifest 所在根目录和
// 实际参与生成的 source/ 源码树。
type TemplateSource struct {
	ID          string
	RootDir     string
	SourceDir   string
	Manifest    TemplateManifest
	HasManifest bool
}

// templatesDirResolver 返回模板根目录，测试可以替换它来注入 fixture。
// 默认顺序：TEMPLATES_DIR 环境变量、cwd 下 templates/（服务从仓库根启动）、
// ../templates/（服务从 backend/ 目录启动），最后退回 cwd 相对 templates。
var templatesDirResolver = defaultTemplatesDir

func defaultTemplatesDir() string {
	if value := strings.TrimSpace(os.Getenv("TEMPLATES_DIR")); value != "" {
		return value
	}
	dir, err := os.Getwd()
	for err == nil {
		if _, err := os.Stat(filepath.Join(dir, "go.mod")); err == nil {
			return filepath.Join(dir, "templates")
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			break
		}
		dir = parent
	}
	return "templates"
}

// resolveTemplateSource 为目录模板 ID 定位磁盘源码树。命中顺序：
//  1. 目录模板在 templateCatalog 中显式声明的 SourceDir；
//  2. templates/<templateId>/source 直接同名匹配；
//  3. 遍历 templates/ 下 manifest.json，按 manifest id/type 匹配。
func resolveTemplateSource(templateID string) (TemplateSource, bool) {
	templateID = strings.TrimSpace(templateID)
	if templateID == "" {
		return TemplateSource{}, false
	}
	root := templatesDirResolver()
	candidates := []string{templateID}
	if dir := strings.TrimSpace(selectTemplate(templateID).SourceDir); dir != "" && dir != templateID {
		candidates = append([]string{dir}, candidates...)
	}
	for _, candidate := range candidates {
		if source, ok := templateSourceAt(root, candidate); ok {
			return source, true
		}
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return TemplateSource{}, false
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		source, ok := templateSourceAt(root, entry.Name())
		if !ok || !source.HasManifest {
			continue
		}
		if source.Manifest.ID == templateID || source.Manifest.Type == templateID {
			return source, true
		}
	}
	return TemplateSource{}, false
}

func templateSourceAt(root, id string) (TemplateSource, bool) {
	if id == "" || id == "." || strings.ContainsAny(id, `/\`) {
		return TemplateSource{}, false
	}
	dir := filepath.Join(root, id)
	manifest, hasManifest := readTemplateManifest(filepath.Join(dir, "manifest.json"))
	entryDir := strings.TrimSpace(manifest.EntryDir)
	if entryDir == "" {
		entryDir = "source"
	}
	if !isSafeRelativePath(entryDir) {
		return TemplateSource{}, false
	}
	sourceDir := filepath.Join(dir, filepath.FromSlash(entryDir))
	info, err := os.Stat(sourceDir)
	if err != nil || !info.IsDir() {
		return TemplateSource{}, false
	}
	return TemplateSource{
		ID:          id,
		RootDir:     dir,
		SourceDir:   sourceDir,
		Manifest:    manifest,
		HasManifest: hasManifest,
	}, true
}

func readTemplateManifest(path string) (TemplateManifest, bool) {
	payload, err := os.ReadFile(path)
	if err != nil {
		return TemplateManifest{}, false
	}
	var manifest TemplateManifest
	if err := json.Unmarshal(payload, &manifest); err != nil {
		return TemplateManifest{}, false
	}
	if len(manifest.RequiredVariables) == 0 && len(manifest.Variables) > 0 {
		manifest.RequiredVariables = manifest.Variables
	}
	return manifest, true
}

// TemplateSourceManifest 返回磁盘模板的 manifest，供扫描接口按声明的
// required/optional 变量做覆盖比对。
func TemplateSourceManifest(templateID string) (TemplateManifest, bool) {
	source, ok := resolveTemplateSource(templateID)
	if !ok || !source.HasManifest {
		return TemplateManifest{}, false
	}
	return source.Manifest, true
}

// templateSkippedDirs 是不进入生成产物的目录名。
var templateSkippedDirs = map[string]bool{
	"node_modules": true, "release": true, "coverage": true, "test-results": true, ".vite": true,
	"dist": true,
	".git": true,
}

// templateTextExtensions 按扩展名直接判定为文本的文件类型；其余文件
// 通过内容嗅探（前 512 字节含 NUL 则视为二进制）区分。
var templateTextExtensions = map[string]bool{
	".vue":           true,
	".ts":            true,
	".tsx":           true,
	".js":            true,
	".jsx":           true,
	".mjs":           true,
	".cjs":           true,
	".json":          true,
	".md":            true,
	".markdown":      true,
	".html":          true,
	".htm":           true,
	".css":           true,
	".scss":          true,
	".less":          true,
	".go":            true,
	".py":            true,
	".java":          true,
	".yaml":          true,
	".yml":           true,
	".toml":          true,
	".xml":           true,
	".svg":           true,
	".txt":           true,
	".sh":            true,
	".sql":           true,
	".mod":           true,
	".sum":           true,
	".env":           true,
	".gitignore":     true,
	".gitattributes": true,
	".editorconfig":  true,
}

func isTemplateTextFile(name string, payload []byte) bool {
	if templateTextExtensions[strings.ToLower(filepath.Ext(name))] {
		return true
	}
	if templateTextExtensions[strings.ToLower(name)] {
		return true
	}
	sample := payload
	if len(sample) > 512 {
		sample = sample[:512]
	}
	return !bytes.ContainsRune(sample, 0)
}

// filesFromTemplateSource 遍历磁盘模板源码树：文本文件执行 $M{} 宏替换
// （缺变量保持严格报错并指出文件与变量），二进制文件原样保留字节；
// node_modules、dist、.git、.DS_Store 与 *.log 不进入产物。
// manifest 声明 themeInjection 时按所选主题写出 tokens/元数据文件。
func filesFromTemplateSource(source TemplateSource, values map[string]string, themes []ThemeOption) ([]FilePlan, error) {
	files := []FilePlan{}
	err := filepath.WalkDir(source.SourceDir, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() {
			if templateSkippedDirs[entry.Name()] || filepath.ToSlash(path) == filepath.ToSlash(filepath.Join(source.SourceDir, "backend", "generated")) {
				return fs.SkipDir
			}
			return nil
		}
		name := entry.Name()
		if skipSourceEntry(name) || entry.Type()&fs.ModeSymlink != 0 {
			return nil
		}
		rel, err := filepath.Rel(source.SourceDir, path)
		if err != nil {
			return err
		}
		relSlash := filepath.ToSlash(rel)
		payload, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		plan := FilePlan{Path: relSlash, Purpose: templateSourceFilePurpose(relSlash)}
		if isTemplateTextFile(name, payload) {
			rendered, err := renderSourceFile(relSlash, string(payload), values, themes)
			if err != nil {
				return fmt.Errorf("template %s file %s: %w", source.ID, relSlash, err)
			}
			plan.Content = rendered
		} else {
			// Go string 可以原样持有任意字节，zip 与写盘路径都不会做文本变换。
			plan.Content = string(payload)
		}
		files = append(files, plan)
		return nil
	})
	if err != nil {
		return nil, err
	}

	injection := source.Manifest.ThemeInjection
	if injection == nil {
		return files, nil
	}
	// 主题注入按 manifest 的 themeContract 决定输出契约：v1 模板只收老键
	// （产物与历史逐字节一致），v2 模板为 theme/v2 主题追加增量键与 dark 块。
	contract := source.Manifest.ThemeContract
	if path := strings.TrimSpace(injection.TokensPath); path != "" {
		if !isSafeRelativePath(path) {
			return nil, fmt.Errorf("template %s theme injection tokens path %q must stay inside the template", source.ID, path)
		}
		files = upsertFilePlan(files, FilePlan{
			Path:    filepath.ToSlash(filepath.Clean(path)),
			Purpose: "Selected theme CSS tokens injected into the template.",
			Content: themeCSSContentForContract(themes, contract),
		})
	}
	if path := strings.TrimSpace(injection.TSPath); path != "" {
		if !isSafeRelativePath(path) {
			return nil, fmt.Errorf("template %s theme injection ts path %q must stay inside the template", source.ID, path)
		}
		files = upsertFilePlan(files, FilePlan{
			Path:    filepath.ToSlash(filepath.Clean(path)),
			Purpose: "Selected theme metadata injected into the template.",
			Content: themeTSContentForContract(themes, contract),
		})
	}
	return files, nil
}

// Public settings are data even when a name contains markup, quotes or newlines.
func renderSourceFile(path, content string, values map[string]string, themes []ThemeOption) (string, error) {
	if strings.HasSuffix(path, "public/site-settings.js") {
		const prefix = "window.siteSettings = "
		var settings struct {
			Values map[string]string   `json:"values"`
			Themes []map[string]string `json:"themes"`
		}
		raw := strings.TrimSuffix(strings.TrimSpace(strings.TrimPrefix(content, prefix)), ";")
		if err := json.Unmarshal([]byte(raw), &settings); err != nil {
			return "", err
		}
		for key, token := range settings.Values {
			value, err := RenderTemplate(token, values)
			if err != nil {
				return "", err
			}
			settings.Values[key] = value
		}
		for _, theme := range themes {
			settings.Themes = append(settings.Themes, map[string]string{"id": theme.ID, "label": theme.Label})
		}
		encoded, err := json.MarshalIndent(settings, "", "  ")
		return prefix + string(encoded) + ";\n", err
	}
	if filepath.Ext(path) == ".html" {
		escaped := make(map[string]string, len(values))
		for key, value := range values {
			escaped[key] = html.EscapeString(value)
		}
		return RenderTemplate(content, escaped)
	}
	return RenderTemplate(content, values)
}

func skipSourceEntry(name string) bool {
	return name == ".DS_Store" || name == ".env" || (strings.HasPrefix(name, ".env.") && name != ".env.example") || strings.HasSuffix(name, ".tsbuildinfo") || strings.HasSuffix(name, ".log")
}

func upsertFilePlan(files []FilePlan, plan FilePlan) []FilePlan {
	for index := range files {
		if files[index].Path == plan.Path {
			files[index] = plan
			return files
		}
	}
	return append(files, plan)
}

func isSafeRelativePath(path string) bool {
	if path == "" || filepath.IsAbs(path) || strings.Contains(path, "\x00") {
		return false
	}
	clean := filepath.Clean(filepath.FromSlash(path))
	if clean == "." || clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) {
		return false
	}
	return true
}

func templateSourceFilePurpose(relSlash string) string {
	name := filepath.Base(relSlash)
	switch strings.ToLower(filepath.Ext(name)) {
	case ".vue":
		return "Vue single-file component from the template source."
	case ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs":
		return "Frontend module from the template source."
	case ".go":
		return "Go source file from the template."
	case ".py":
		return "Python source file from the template."
	case ".java":
		return "Java source file from the template."
	case ".css", ".scss", ".less":
		return "Stylesheet from the template source."
	case ".html", ".htm":
		return "HTML entry from the template source."
	case ".json":
		if name == "package.json" {
			return "Package manifest from the template source."
		}
		return "JSON file from the template source."
	case ".md", ".markdown":
		return "Documentation from the template source."
	case ".svg":
		return "Vector asset from the template source."
	case ".yaml", ".yml", ".toml", ".xml":
		return "Configuration from the template source."
	default:
		return "File from the template source."
	}
}

// TemplateScanReport 是 /api/templates/scan 的统一响应：content 模式扫描
// 请求体片段，directory 模式扫描 templates/<id>/source 下的真实文件。
type TemplateScanReport struct {
	Source            string   `json:"source"`
	Syntax            string   `json:"syntax"`
	Variables         []string `json:"variables"`
	RequiredVariables []string `json:"requiredVariables"`
	OptionalVariables []string `json:"optionalVariables"`
	MissingVariables  []string `json:"missingVariables"`
	ExtraVariables    []string `json:"extraVariables"`
	Coverage          int      `json:"coverage"`
	ScannedFiles      int      `json:"scannedFiles,omitempty"`
}

// ScanTemplateDirectory 扫描磁盘模板源码树里的全部 $M{} 宏，并与 manifest
// 声明的 required/optional 变量比对。extra 表示源码里出现但 manifest
// 未声明（既不在 required 也不在 optional）的宏。
func ScanTemplateDirectory(templateID string) (TemplateScanReport, bool) {
	source, ok := resolveTemplateSource(templateID)
	if !ok {
		return TemplateScanReport{}, false
	}
	seen := map[string]bool{}
	scannedFiles := 0
	_ = filepath.WalkDir(source.SourceDir, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() {
			if templateSkippedDirs[entry.Name()] || filepath.ToSlash(path) == filepath.ToSlash(filepath.Join(source.SourceDir, "backend", "generated")) {
				return fs.SkipDir
			}
			return nil
		}
		name := entry.Name()
		if skipSourceEntry(name) || entry.Type()&fs.ModeSymlink != 0 {
			return nil
		}
		payload, err := os.ReadFile(path)
		if err != nil {
			return nil
		}
		if !isTemplateTextFile(name, payload) {
			return nil
		}
		scannedFiles++
		for _, key := range ScanTemplateVariables(string(payload)) {
			seen[key] = true
		}
		return nil
	})

	variables := make([]string, 0, len(seen))
	for key := range seen {
		variables = append(variables, key)
	}
	sort.Strings(variables)

	required := append([]string{}, source.Manifest.RequiredVariables...)
	optional := append([]string{}, source.Manifest.OptionalVariables...)
	declared := setFromStrings(append(append([]string{}, required...), optional...))
	missing := []string{}
	for _, key := range required {
		if !seen[key] {
			missing = append(missing, key)
		}
	}
	sort.Strings(missing)
	extra := []string{}
	for _, key := range variables {
		if !declared[key] {
			extra = append(extra, key)
		}
	}
	coverage := 100
	if len(required) > 0 {
		coverage = ((len(required) - len(missing)) * 100) / len(required)
	}
	return TemplateScanReport{
		Source:            "directory",
		Syntax:            MacroSyntax,
		Variables:         variables,
		RequiredVariables: required,
		OptionalVariables: optional,
		MissingVariables:  missing,
		ExtraVariables:    extra,
		Coverage:          coverage,
		ScannedFiles:      scannedFiles,
	}, true
}
