// Package builder implements the server-side, JSON-compatible domain contract
// shared with the Vue visual builder.
package builder

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sort"
)

// unmarshalJSONUseNumber applies one numeric policy to every dynamic builder
// value. json.Number retains the original decimal token instead of rounding it
// through float64 before validation, cloning, or persistence.
func unmarshalJSONUseNumber(data []byte, target any) error {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	if err := decoder.Decode(target); err != nil {
		return err
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		if err == nil {
			return fmt.Errorf("JSON contains a trailing value")
		}
		return err
	}
	return nil
}

// rejectDuplicateTopLevelJSONKeys prevents encoding/json's last-value-wins
// behavior from changing a discriminated command after an earlier field was
// inspected. Error text intentionally omits keys and values.
func rejectDuplicateTopLevelJSONKeys(data []byte) error {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	opening, err := decoder.Token()
	if err != nil {
		return fmt.Errorf("decode builder command object: %w", err)
	}
	if delimiter, ok := opening.(json.Delim); !ok || delimiter != '{' {
		return fmt.Errorf("builder command must be a JSON object")
	}
	seen := make(map[string]struct{})
	for decoder.More() {
		token, tokenErr := decoder.Token()
		if tokenErr != nil {
			return fmt.Errorf("decode builder command object: %w", tokenErr)
		}
		key, ok := token.(string)
		if !ok {
			return fmt.Errorf("builder command contains an invalid JSON field")
		}
		if _, exists := seen[key]; exists {
			return fmt.Errorf("builder command contains a duplicate JSON field")
		}
		seen[key] = struct{}{}
		var value json.RawMessage
		if err = decoder.Decode(&value); err != nil {
			return fmt.Errorf("decode builder command object: %w", err)
		}
	}
	if _, err = decoder.Token(); err != nil {
		return fmt.Errorf("decode builder command object: %w", err)
	}
	if _, err = decoder.Token(); !errors.Is(err, io.EOF) {
		if err == nil {
			return fmt.Errorf("builder command JSON contains trailing data")
		}
		return fmt.Errorf("decode builder command object: %w", err)
	}
	return nil
}

const BuilderSchemaVersion = 2

type NodeKind string

const (
	NodePageRoot  NodeKind = "page-root"
	NodeSection   NodeKind = "section"
	NodeContainer NodeKind = "container"
	NodeGrid      NodeKind = "grid"
	NodeStack     NodeKind = "stack"
	NodeSlot      NodeKind = "slot"
	NodeComponent NodeKind = "component"
)

type BreakpointID string

const (
	BreakpointMobile  BreakpointID = "mobile"
	BreakpointTablet  BreakpointID = "tablet"
	BreakpointDesktop BreakpointID = "desktop"
)

type BreakpointDefinition struct {
	ID       BreakpointID `json:"id"`
	MinWidth int          `json:"minWidth"`
}

func (b *BreakpointDefinition) UnmarshalJSON(data []byte) error {
	if err := requireJSONFields(data, "breakpoint", "id", "minWidth"); err != nil {
		return err
	}
	type alias BreakpointDefinition
	var next alias
	if err := unmarshalJSONUseNumber(data, &next); err != nil {
		return err
	}
	*b = BreakpointDefinition(next)
	return nil
}

// ResponsiveValue stores a required mobile/base value and optional wider
// overrides. Values remain schema-governed because each component descriptor
// decides the concrete value type.
type ResponsiveValue struct {
	Base           any `json:"-"`
	Tablet         any `json:"-"`
	Desktop        any `json:"-"`
	tabletPresent  bool
	desktopPresent bool
}

// Set assigns a breakpoint while preserving JSON property presence. Presence
// matters because an explicit null is a valid schema-governed value and must
// not collapse into an absent override during persistence or undo.
func (v *ResponsiveValue) Set(id BreakpointID, value any) error {
	switch id {
	case BreakpointMobile:
		v.Base = value
	case BreakpointTablet:
		v.Tablet = value
		v.tabletPresent = true
	case BreakpointDesktop:
		v.Desktop = value
		v.desktopPresent = true
	default:
		return fmt.Errorf("unsupported breakpoint %s", id)
	}
	return nil
}

// Clear removes a wider-screen override so resolution falls back through the
// mobile-first chain. The required mobile/base value cannot be cleared.
func (v *ResponsiveValue) Clear(id BreakpointID) error {
	switch id {
	case BreakpointTablet:
		v.Tablet = nil
		v.tabletPresent = false
	case BreakpointDesktop:
		v.Desktop = nil
		v.desktopPresent = false
	case BreakpointMobile:
		return fmt.Errorf("mobile breakpoint base cannot be cleared")
	default:
		return fmt.Errorf("unsupported breakpoint %s", id)
	}
	return nil
}
func (v ResponsiveValue) HasTablet() bool  { return v.tabletPresent || v.Tablet != nil }
func (v ResponsiveValue) HasDesktop() bool { return v.desktopPresent || v.Desktop != nil }
func (v ResponsiveValue) MarshalJSON() ([]byte, error) {
	m := map[string]any{"base": v.Base}
	if v.HasTablet() {
		m["tablet"] = v.Tablet
	}
	if v.HasDesktop() {
		m["desktop"] = v.Desktop
	}
	return json.Marshal(m)
}
func (v *ResponsiveValue) UnmarshalJSON(data []byte) error {
	if err := requireJSONFieldsAllowingNull(data, "responsive value", []string{"tablet", "desktop"}, []string{"base"}, "base"); err != nil {
		return err
	}
	var raw map[string]json.RawMessage
	if err := unmarshalJSONUseNumber(data, &raw); err != nil {
		return err
	}
	b, ok := raw["base"]
	if !ok {
		return fmt.Errorf("responsive value requires base")
	}
	next := ResponsiveValue{}
	if err := unmarshalJSONUseNumber(b, &next.Base); err != nil {
		return err
	}
	if b, ok = raw["tablet"]; ok {
		next.tabletPresent = true
		if err := unmarshalJSONUseNumber(b, &next.Tablet); err != nil {
			return err
		}
	}
	if b, ok = raw["desktop"]; ok {
		next.desktopPresent = true
		if err := unmarshalJSONUseNumber(b, &next.Desktop); err != nil {
			return err
		}
	}
	*v = next
	return nil
}

// DataBinding is a declarative lookup into a registered data source. Path is
// data, never executable code; adapters resolve and sanitize it at render time.
type DataBinding struct {
	SourceID string `json:"sourceId"`
	Path     string `json:"path"`
}

func (b *DataBinding) UnmarshalJSON(data []byte) error {
	if err := requireJSONFields(data, "data binding", "sourceId", "path"); err != nil {
		return err
	}
	type alias DataBinding
	var next alias
	if err := unmarshalJSONUseNumber(data, &next); err != nil {
		return err
	}
	*b = DataBinding(next)
	return nil
}

// EffectConfig selects a trusted visual effect. Options are data validated by
// that effect's schema; arbitrary JavaScript is never persisted in a node.
type EffectConfig struct {
	ID        string         `json:"id"`
	Enabled   bool           `json:"enabled"`
	Intensity string         `json:"intensity"`
	Options   map[string]any `json:"options"`
}

func (e *EffectConfig) UnmarshalJSON(data []byte) error {
	if err := requireJSONFields(data, "effect", "id", "enabled", "intensity", "options"); err != nil {
		return err
	}
	if err := validateEffectOptions(data); err != nil {
		return err
	}
	type alias EffectConfig
	var next alias
	if err := unmarshalJSONUseNumber(data, &next); err != nil {
		return err
	}
	*e = EffectConfig(next)
	return nil
}

type EditorMetadata struct {
	Locked bool   `json:"locked"`
	Label  string `json:"label,omitempty"`
}

func (e *EditorMetadata) UnmarshalJSON(data []byte) error {
	if err := requireJSONFieldsWithOptional(data, "editor metadata", []string{"label"}, "locked"); err != nil {
		return err
	}
	if err := rejectJSONNullFields(data, "editor metadata", "label"); err != nil {
		return err
	}
	type alias EditorMetadata
	var next alias
	if err := unmarshalJSONUseNumber(data, &next); err != nil {
		return err
	}
	*e = EditorMetadata(next)
	return nil
}

// Node ID is stable across revisions. Children is a record of named slots;
// placement is legal only when both the child and parent registry contracts
// allow the exact component type/version relationship.
type Node struct {
	ID               string                     `json:"id"`
	Kind             NodeKind                   `json:"kind"`
	ComponentType    string                     `json:"componentType"`
	ComponentVersion int                        `json:"componentVersion"`
	Props            map[string]any             `json:"props"`
	Styles           map[string]ResponsiveValue `json:"styles"`
	Responsive       map[string]ResponsiveValue `json:"responsive"`
	Effects          []EffectConfig             `json:"effects"`
	Bindings         map[string]DataBinding     `json:"bindings"`
	Visibility       ResponsiveValue            `json:"visibility"`
	Editor           EditorMetadata             `json:"editor"`
	Children         map[string][]*Node         `json:"children"`
}

func (n *Node) UnmarshalJSON(data []byte) error {
	if err := requireJSONFields(data, "builder node", "id", "kind", "componentType", "componentVersion", "props", "styles", "responsive", "effects", "bindings", "visibility", "editor", "children"); err != nil {
		return err
	}
	if err := rejectNullRecordValues(data, "builder node", "children"); err != nil {
		return err
	}
	type alias Node
	var next alias
	if err := unmarshalJSONUseNumber(data, &next); err != nil {
		return err
	}
	*n = Node(next)
	return nil
}

type PageSEO struct {
	Title       string `json:"title"`
	Description string `json:"description"`
}

func (s *PageSEO) UnmarshalJSON(data []byte) error {
	if err := requireJSONFields(data, "page SEO", "title", "description"); err != nil {
		return err
	}
	type alias PageSEO
	var next alias
	if err := unmarshalJSONUseNumber(data, &next); err != nil {
		return err
	}
	*s = PageSEO(next)
	return nil
}

type Page struct {
	ID        string  `json:"id"`
	Key       string  `json:"key"`
	Title     string  `json:"title"`
	RoutePath string  `json:"routePath"`
	SortOrder int     `json:"sortOrder"`
	SEO       PageSEO `json:"seo"`
	Root      *Node   `json:"root"`
}

func (p *Page) UnmarshalJSON(data []byte) error {
	if err := requireJSONFields(data, "page", "id", "key", "title", "routePath", "sortOrder", "seo", "root"); err != nil {
		return err
	}
	type alias Page
	var next alias
	if err := unmarshalJSONUseNumber(data, &next); err != nil {
		return err
	}
	*p = Page(next)
	return nil
}

type Typography struct {
	Display string `json:"display"`
	Body    string `json:"body"`
	Mono    string `json:"mono"`
}

func (t *Typography) UnmarshalJSON(data []byte) error {
	if err := requireJSONFields(data, "typography", "display", "body", "mono"); err != nil {
		return err
	}
	type alias Typography
	var next alias
	if err := unmarshalJSONUseNumber(data, &next); err != nil {
		return err
	}
	*t = Typography(next)
	return nil
}

type SEODefaults struct {
	TitleSuffix string `json:"titleSuffix"`
	Description string `json:"description"`
}

func (s *SEODefaults) UnmarshalJSON(data []byte) error {
	if err := requireJSONFields(data, "SEO defaults", "titleSuffix", "description"); err != nil {
		return err
	}
	type alias SEODefaults
	var next alias
	if err := unmarshalJSONUseNumber(data, &next); err != nil {
		return err
	}
	*s = SEODefaults(next)
	return nil
}

type GlobalSettings struct {
	DefaultThemeID string                 `json:"defaultThemeId"`
	Breakpoints    []BreakpointDefinition `json:"breakpoints"`
	Typography     Typography             `json:"typography"`
	SEODefaults    SEODefaults            `json:"seoDefaults"`
}

func (g *GlobalSettings) UnmarshalJSON(data []byte) error {
	if err := requireJSONFields(data, "global settings", "defaultThemeId", "breakpoints", "typography", "seoDefaults"); err != nil {
		return err
	}
	type alias GlobalSettings
	var next alias
	if err := unmarshalJSONUseNumber(data, &next); err != nil {
		return err
	}
	*g = GlobalSettings(next)
	return nil
}

// Document.SchemaVersion describes persisted JSON shape and advances only by
// explicit migrations. Revision is instead the optimistic-concurrency counter
// for edits within the same schema version.
type Document struct {
	// 仅 MaterializeBusinessLists 的访客副本设置此标志；JSON 和持久化文档不携带它。
	businessMaterialized   bool
	ID                     string            `json:"id"`
	ProjectID              string            `json:"projectId"`
	TemplatePackageID      string            `json:"templatePackageId"`
	TemplatePackageVersion string            `json:"templatePackageVersion"`
	SchemaVersion          int               `json:"schemaVersion"`
	Revision               int               `json:"revision"`
	GlobalSettings         GlobalSettings    `json:"globalSettings"`
	DataSources            map[string]any    `json:"dataSources"`
	AssetIDs               []string          `json:"assetIds"`
	Pages                  []Page            `json:"pages"`
	ProjectComponents      ProjectComponents `json:"projectComponents,omitempty"`
}

// UnmarshalJSON rejects absent revision/schema fields before zero values can
// hide the difference. Revision zero is valid for a new document, so presence
// cannot be inferred from its decoded numeric value.
func (d *Document) UnmarshalJSON(data []byte) error {
	if err := requireJSONFieldsWithOptional(data, "builder document", []string{"projectComponents"}, "id", "projectId", "templatePackageId", "templatePackageVersion", "schemaVersion", "revision", "globalSettings", "dataSources", "assetIds", "pages"); err != nil {
		return err
	}
	if err := rejectNullArrayElements(data, "builder document", "assetIds"); err != nil {
		return err
	}
	type documentAlias Document
	var decoded documentAlias
	if err := unmarshalJSONUseNumber(data, &decoded); err != nil {
		return err
	}
	*d = Document(decoded)
	return nil
}

func requireJSONFields(data []byte, context string, fields ...string) error {
	return requireJSONFieldsAllowingNull(data, context, nil, nil, fields...)
}

// requireJSONFieldsWithOptional validates an exact, case-sensitive structural
// object schema. Optional fields are allowed but, unlike required fields, their
// nullability is left to the model-specific validation that follows.
func requireJSONFieldsWithOptional(data []byte, context string, optional []string, fields ...string) error {
	return requireJSONFieldsAllowingNull(data, context, optional, nil, fields...)
}

// requireJSONFieldsAllowingNull is the shared strict boundary used by custom
// UnmarshalJSON methods. encoding/json's DisallowUnknownFields does not inspect
// inside a custom unmarshaler, so every structured model must enforce its own
// exact allowlist. Dynamic business records remain unrestricted because only
// their containing structural field is listed here.
func requireJSONFieldsAllowingNull(data []byte, context string, optional, nullableRequired []string, fields ...string) error {
	var raw map[string]json.RawMessage
	if err := unmarshalJSONUseNumber(data, &raw); err != nil {
		return fmt.Errorf("decode %s object: %w", context, err)
	}
	if raw == nil {
		return fmt.Errorf("%s must be a JSON object", context)
	}

	allowed := make(map[string]struct{}, len(fields)+len(optional))
	for _, field := range fields {
		allowed[field] = struct{}{}
	}
	for _, field := range optional {
		allowed[field] = struct{}{}
	}
	if err := rejectUnknownJSONFields(raw, context, allowed); err != nil {
		return err
	}

	nullable := make(map[string]struct{}, len(nullableRequired))
	for _, field := range nullableRequired {
		nullable[field] = struct{}{}
	}
	for _, field := range fields {
		value, ok := raw[field]
		if !ok {
			return fmt.Errorf("%s field %s is required", context, field)
		}
		_, permitsNull := nullable[field]
		if !permitsNull && bytes.Equal(bytes.TrimSpace(value), []byte("null")) {
			return fmt.Errorf("%s field %s cannot be null", context, field)
		}
	}
	return nil
}

func rejectUnknownJSONFields(raw map[string]json.RawMessage, context string, allowed map[string]struct{}) error {
	unknown := make([]string, 0)
	for field := range raw {
		if _, ok := allowed[field]; !ok {
			unknown = append(unknown, field)
		}
	}
	if len(unknown) == 0 {
		return nil
	}
	sort.Strings(unknown)
	return fmt.Errorf("%s field %s is unknown", context, unknown[0])
}

func rejectJSONNullFields(data []byte, context string, fields ...string) error {
	var raw map[string]json.RawMessage
	if err := unmarshalJSONUseNumber(data, &raw); err != nil {
		return err
	}
	for _, field := range fields {
		if value, ok := raw[field]; ok && bytes.Equal(bytes.TrimSpace(value), []byte("null")) {
			return fmt.Errorf("%s field %s cannot be null", context, field)
		}
	}
	return nil
}

func rejectNullArrayElements(data []byte, context, field string) error {
	var raw map[string]json.RawMessage
	if err := unmarshalJSONUseNumber(data, &raw); err != nil {
		return err
	}
	var values []json.RawMessage
	if err := unmarshalJSONUseNumber(raw[field], &values); err != nil {
		return fmt.Errorf("%s field %s must be an array: %w", context, field, err)
	}
	for i, value := range values {
		if bytes.Equal(bytes.TrimSpace(value), []byte("null")) {
			return fmt.Errorf("%s field %s[%d] cannot be null", context, field, i)
		}
	}
	return nil
}
func rejectNullRecordValues(data []byte, context, field string) error {
	var raw map[string]json.RawMessage
	if err := unmarshalJSONUseNumber(data, &raw); err != nil {
		return err
	}
	var values map[string]json.RawMessage
	if err := unmarshalJSONUseNumber(raw[field], &values); err != nil {
		return fmt.Errorf("%s field %s must be an object: %w", context, field, err)
	}
	for key, value := range values {
		if bytes.Equal(bytes.TrimSpace(value), []byte("null")) {
			return fmt.Errorf("%s field %s.%s cannot be null", context, field, key)
		}
	}
	return nil
}

func validateEffectOptions(data []byte) error {
	var outer map[string]json.RawMessage
	if err := unmarshalJSONUseNumber(data, &outer); err != nil {
		return err
	}
	var options map[string]json.RawMessage
	if err := unmarshalJSONUseNumber(outer["options"], &options); err != nil {
		return fmt.Errorf("effect field options must be an object: %w", err)
	}
	for key, value := range options {
		trimmed := bytes.TrimSpace(value)
		if len(trimmed) == 0 {
			return fmt.Errorf("effect field options.%s is invalid", key)
		}
		switch trimmed[0] {
		case '"', 't', 'f', '-', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9':
		default:
			return fmt.Errorf("effect field options.%s must be a string, number, or boolean", key)
		}
	}
	return nil
}

type CommandType string

const (
	CommandSaveProjectComponent      CommandType = "SaveProjectComponent"
	CommandAddPage                   CommandType = "AddPage"
	CommandUpdatePage                CommandType = "UpdatePage"
	CommandMovePage                  CommandType = "MovePage"
	CommandRemovePage                CommandType = "RemovePage"
	CommandUpdateVisibility          CommandType = "UpdateVisibility"
	CommandUpdateEffects             CommandType = "UpdateEffects"
	CommandInsertNode                CommandType = "InsertNode"
	CommandMoveNode                  CommandType = "MoveNode"
	CommandRemoveNode                CommandType = "RemoveNode"
	CommandDuplicateNode             CommandType = "DuplicateNode"
	CommandWrapNodes                 CommandType = "WrapNodes"
	CommandUpdateProps               CommandType = "UpdateProps"
	CommandUpdateResponsiveValue     CommandType = "UpdateResponsiveValue"
	CommandBindDataSource            CommandType = "BindDataSource"
	CommandApplyTheme                CommandType = "ApplyTheme"
	CommandRestoreSnapshot           CommandType = "RestoreSnapshot"
	CommandRestoreProps              CommandType = "RestoreProps"
	CommandRestoreResponsiveProperty CommandType = "RestoreResponsiveProperty"
	CommandRestoreBindingProperty    CommandType = "RestoreBindingProperty"
	CommandUnwrapNodes               CommandType = "UnwrapNodes"
)

// PagePatch is a presence-preserving full-field replacement patch. Pointers
// distinguish an omitted field from an explicitly supplied zero value.
type PagePatch struct {
	Title     *string  `json:"title,omitempty"`
	RoutePath *string  `json:"routePath,omitempty"`
	SEO       *PageSEO `json:"seo,omitempty"`
}

func (p *PagePatch) UnmarshalJSON(data []byte) error {
	var raw map[string]json.RawMessage
	if err := unmarshalJSONUseNumber(data, &raw); err != nil {
		return fmt.Errorf("UpdatePage patch must be an object: %w", err)
	}
	if raw == nil || len(raw) == 0 {
		return fmt.Errorf("UpdatePage patch requires at least one field")
	}
	allowed := map[string]struct{}{"title": {}, "routePath": {}, "seo": {}}
	if err := rejectUnknownJSONFields(raw, "UpdatePage patch", allowed); err != nil {
		return err
	}
	for key, value := range raw {
		if bytes.Equal(bytes.TrimSpace(value), []byte("null")) {
			return fmt.Errorf("UpdatePage patch field %s cannot be null", key)
		}
	}
	type alias PagePatch
	var next alias
	if err := unmarshalJSONUseNumber(data, &next); err != nil {
		return err
	}
	*p = PagePatch(next)
	return nil
}

// Command is the tagged JSON union shared with TypeScript. Inverse-only fields
// are represented too, so undo data can cross a process boundary without a
// full snapshot. Binding=nil means remove the binding.
type Command struct {
	Type                    CommandType       `json:"type"`
	DefinitionID            string            `json:"definitionId,omitempty"`
	Definition              *ProjectComponent `json:"definition,omitempty"`
	SourceNodeID            string            `json:"sourceNodeId,omitempty"`
	Page                    *Page             `json:"page,omitempty"`
	PageID                  string            `json:"pageId,omitempty"`
	PagePatch               *PagePatch        `json:"-"`
	Visibility              *ResponsiveValue  `json:"visibility,omitempty"`
	Effects                 []EffectConfig    `json:"effects,omitempty"`
	ParentID                string            `json:"parentId,omitempty"`
	Slot                    string            `json:"slot,omitempty"`
	Index                   int               `json:"index,omitempty"`
	Node                    *Node             `json:"node,omitempty"`
	NodeID                  string            `json:"nodeId,omitempty"`
	NewIDs                  map[string]string `json:"newIds,omitempty"`
	NodeIDs                 []string          `json:"nodeIds,omitempty"`
	Wrapper                 *Node             `json:"wrapper,omitempty"`
	Patch                   map[string]any    `json:"patch,omitempty"`
	RemoveKeys              []string          `json:"removeKeys,omitempty"`
	Property                string            `json:"property,omitempty"`
	Breakpoint              BreakpointID      `json:"breakpoint,omitempty"`
	Value                   any               `json:"value,omitempty"`
	Clear                   bool              `json:"clear,omitempty"`
	Binding                 *DataBinding      `json:"binding,omitempty"`
	ThemeID                 string            `json:"themeId,omitempty"`
	Document                *Document         `json:"document,omitempty"`
	Props                   map[string]any    `json:"props,omitempty"`
	Existed                 bool              `json:"existed,omitempty"`
	WrapperID               string            `json:"wrapperId,omitempty"`
	WrapperIndex            int               `json:"wrapperIndex,omitempty"`
	StartIndex              int               `json:"startIndex,omitempty"`
	WrapperComponentType    string            `json:"wrapperComponentType,omitempty"`
	WrapperComponentVersion int               `json:"wrapperComponentVersion,omitempty"`
	containerWasNil         bool
}

func (c *Command) UnmarshalJSON(data []byte) error {
	if err := rejectDuplicateTopLevelJSONKeys(data); err != nil {
		return err
	}
	var raw map[string]json.RawMessage
	if err := unmarshalJSONUseNumber(data, &raw); err != nil {
		return fmt.Errorf("decode builder command object: %w", err)
	}
	if raw == nil {
		return fmt.Errorf("builder command must be a JSON object")
	}
	typeRaw, ok := raw["type"]
	if !ok {
		return fmt.Errorf("required JSON field type is missing")
	}
	var typ CommandType
	if err := unmarshalJSONUseNumber(typeRaw, &typ); err != nil {
		return err
	}
	required := map[CommandType][]string{CommandSaveProjectComponent: {"definitionId", "definition"}, CommandAddPage: {"page"}, CommandUpdatePage: {"pageId", "patch"}, CommandMovePage: {"pageId", "index"}, CommandRemovePage: {"pageId"}, CommandUpdateVisibility: {"nodeId", "visibility"}, CommandUpdateEffects: {"nodeId", "effects"}, CommandInsertNode: {"parentId", "slot", "index", "node"}, CommandMoveNode: {"nodeId", "parentId", "slot", "index"}, CommandRemoveNode: {"nodeId"}, CommandDuplicateNode: {"nodeId", "newIds"}, CommandWrapNodes: {"nodeIds", "parentId", "slot", "index", "wrapper"}, CommandUpdateProps: {"nodeId", "patch"}, CommandUpdateResponsiveValue: {"nodeId", "property", "breakpoint"}, CommandBindDataSource: {"nodeId", "property", "binding"}, CommandApplyTheme: {"themeId"}, CommandRestoreSnapshot: {"document"}, CommandRestoreProps: {"nodeId", "props"}, CommandRestoreResponsiveProperty: {"nodeId", "property", "existed"}, CommandRestoreBindingProperty: {"nodeId", "property", "existed"}, CommandUnwrapNodes: {"wrapperId", "parentId", "slot", "wrapperIndex", "startIndex", "nodeIds", "wrapperComponentType", "wrapperComponentVersion"}}
	fields, ok := required[typ]
	if !ok {
		return fmt.Errorf("unsupported builder command %q", typ)
	}
	allowedFields := append([]string{"type"}, fields...)
	if typ == CommandSaveProjectComponent {
		allowedFields = append(allowedFields, "sourceNodeId")
		if source, ok := raw["sourceNodeId"]; ok {
			var id string
			if err := unmarshalJSONUseNumber(source, &id); err != nil || id == "" {
				return fmt.Errorf("sourceNodeId must be a non-empty string")
			}
		}
	}
	if typ == CommandUpdateProps {
		allowedFields = append(allowedFields, "removeKeys")
	}
	if typ == CommandUpdateResponsiveValue {
		allowedFields = append(allowedFields, "value", "clear")
	}
	if typ == CommandRestoreResponsiveProperty || typ == CommandRestoreBindingProperty {
		allowedFields = append(allowedFields, "value")
	}
	allowed := make(map[string]struct{}, len(allowedFields))
	for _, field := range allowedFields {
		allowed[field] = struct{}{}
	}
	if err := rejectUnknownJSONFields(raw, string(typ)+" command", allowed); err != nil {
		return err
	}
	for _, field := range fields {
		value, ok := raw[field]
		if !ok {
			return fmt.Errorf("%s command requires JSON field %s", typ, field)
		}
		nullable := typ == CommandBindDataSource && field == "binding"
		if !nullable && bytes.Equal(bytes.TrimSpace(value), []byte("null")) {
			return fmt.Errorf("%s command field %s cannot be null", typ, field)
		}
	}
	if typ == CommandUpdateResponsiveValue {
		valueRaw, hasValue := raw["value"]
		clearRaw, hasClear := raw["clear"]
		if hasValue == hasClear {
			return fmt.Errorf("UpdateResponsiveValue command requires exactly one of value or clear")
		}
		if hasClear {
			var clear bool
			if err := unmarshalJSONUseNumber(clearRaw, &clear); err != nil || !clear {
				return fmt.Errorf("UpdateResponsiveValue command field clear must be true")
			}
			var breakpoint BreakpointID
			if err := unmarshalJSONUseNumber(raw["breakpoint"], &breakpoint); err != nil {
				return err
			}
			if breakpoint == BreakpointMobile {
				return fmt.Errorf("UpdateResponsiveValue cannot clear the mobile base value")
			}
			if breakpoint != BreakpointTablet && breakpoint != BreakpointDesktop {
				return fmt.Errorf("UpdateResponsiveValue command breakpoint is invalid")
			}
		} else {
			_ = valueRaw // Explicit null is a valid override value.
		}
	}
	if typ == CommandDuplicateNode {
		if err := rejectNullRecordValues(data, "DuplicateNode command", "newIds"); err != nil {
			return err
		}
	}
	if typ == CommandUpdateProps {
		var patch map[string]json.RawMessage
		if err := unmarshalJSONUseNumber(raw["patch"], &patch); err != nil {
			return fmt.Errorf("UpdateProps command field patch must be an object: %w", err)
		}
		var removeKeys []string
		if value, ok := raw["removeKeys"]; ok {
			if bytes.Equal(bytes.TrimSpace(value), []byte("null")) {
				return fmt.Errorf("UpdateProps command field removeKeys cannot be null")
			}
			if err := unmarshalJSONUseNumber(value, &removeKeys); err != nil {
				return fmt.Errorf("UpdateProps command field removeKeys must be a string array: %w", err)
			}
		}
		seen := map[string]struct{}{}
		for _, key := range removeKeys {
			if key == "" {
				return fmt.Errorf("UpdateProps command removeKeys must contain non-empty strings")
			}
			if _, ok := seen[key]; ok {
				return fmt.Errorf("UpdateProps command removeKeys must be unique")
			}
			seen[key] = struct{}{}
			if _, ok := patch[key]; ok {
				return fmt.Errorf("UpdateProps command patch and removeKeys must not overlap")
			}
		}
	}
	if typ == CommandWrapNodes || typ == CommandUnwrapNodes {
		if err := rejectNullArrayElements(data, string(typ)+" command", "nodeIds"); err != nil {
			return err
		}
	}
	if typ == CommandUpdateVisibility {
		var visibility map[string]json.RawMessage
		if err := unmarshalJSONUseNumber(raw["visibility"], &visibility); err != nil || visibility == nil {
			return fmt.Errorf("UpdateVisibility command field visibility must be an object")
		}
		allowed := map[string]struct{}{"base": {}, "tablet": {}, "desktop": {}}
		if err := rejectUnknownJSONFields(visibility, "UpdateVisibility visibility", allowed); err != nil {
			return err
		}
		base, ok := visibility["base"]
		if !ok {
			return fmt.Errorf("UpdateVisibility visibility requires base")
		}
		for key, value := range visibility {
			var decoded bool
			if err := unmarshalJSONUseNumber(value, &decoded); err != nil {
				return fmt.Errorf("UpdateVisibility visibility.%s must be a boolean", key)
			}
		}
		_ = base
	}
	if typ == CommandRestoreResponsiveProperty || typ == CommandRestoreBindingProperty {
		var existed bool
		if err := unmarshalJSONUseNumber(raw["existed"], &existed); err != nil {
			return err
		}
		if existed {
			value, ok := raw["value"]
			if !ok {
				return fmt.Errorf("%s command requires JSON field value when existed is true", typ)
			}
			if bytes.Equal(bytes.TrimSpace(value), []byte("null")) {
				return fmt.Errorf("%s command field value cannot be null", typ)
			}
		} else if value, ok := raw["value"]; ok && bytes.Equal(bytes.TrimSpace(value), []byte("null")) {
			return fmt.Errorf("%s command field value cannot be null", typ)
		}
	}
	type alias Command
	var next alias
	if err := unmarshalJSONUseNumber(data, &next); err != nil {
		return err
	}
	if typ == CommandUpdatePage {
		var patch PagePatch
		if err := unmarshalJSONUseNumber(raw["patch"], &patch); err != nil {
			return err
		}
		next.Patch = nil
		next.PagePatch = &patch
	}
	if typ == CommandMovePage && (next.Index < 0 || next.Index > maxSafeInteger) {
		return fmt.Errorf("MovePage command field index must be a non-negative JavaScript-safe integer")
	}
	if typ == CommandUpdateEffects {
		if err := validateEffects(next.Effects); err != nil {
			return err
		}
	}
	*c = Command(next)
	return nil
}

// MarshalJSON emits the same discriminated-union shape as TypeScript. A
// hand-written switch is intentional: omitempty would incorrectly erase
// meaningful zero indexes, false Existed flags, explicit null responsive
// values, and BindDataSource's null removal operation.
func (c Command) MarshalJSON() ([]byte, error) {
	m := map[string]any{"type": c.Type}
	switch c.Type {
	case CommandSaveProjectComponent:
		m["definitionId"], m["definition"] = c.DefinitionID, c.Definition
		if c.SourceNodeID != "" {
			m["sourceNodeId"] = c.SourceNodeID
		}
	case CommandAddPage:
		m["page"] = c.Page
	case CommandUpdatePage:
		m["pageId"], m["patch"] = c.PageID, c.PagePatch
	case CommandMovePage:
		m["pageId"], m["index"] = c.PageID, c.Index
	case CommandRemovePage:
		m["pageId"] = c.PageID
	case CommandUpdateVisibility:
		m["nodeId"], m["visibility"] = c.NodeID, c.Visibility
	case CommandUpdateEffects:
		m["nodeId"], m["effects"] = c.NodeID, c.Effects
	case CommandInsertNode:
		m["parentId"], m["slot"], m["index"], m["node"] = c.ParentID, c.Slot, c.Index, c.Node
	case CommandMoveNode:
		m["nodeId"], m["parentId"], m["slot"], m["index"] = c.NodeID, c.ParentID, c.Slot, c.Index
	case CommandRemoveNode:
		m["nodeId"] = c.NodeID
	case CommandDuplicateNode:
		m["nodeId"], m["newIds"] = c.NodeID, c.NewIDs
	case CommandWrapNodes:
		m["nodeIds"], m["parentId"], m["slot"], m["index"], m["wrapper"] = c.NodeIDs, c.ParentID, c.Slot, c.Index, c.Wrapper
	case CommandUpdateProps:
		m["nodeId"], m["patch"] = c.NodeID, c.Patch
		if c.RemoveKeys != nil {
			m["removeKeys"] = c.RemoveKeys
		}
	case CommandUpdateResponsiveValue:
		m["nodeId"], m["property"], m["breakpoint"] = c.NodeID, c.Property, c.Breakpoint
		if c.Clear {
			m["clear"] = true
		} else {
			m["value"] = c.Value
		}
	case CommandBindDataSource:
		m["nodeId"], m["property"], m["binding"] = c.NodeID, c.Property, c.Binding
	case CommandApplyTheme:
		m["themeId"] = c.ThemeID
	case CommandRestoreSnapshot:
		m["document"] = c.Document
	case CommandRestoreProps:
		m["nodeId"], m["props"] = c.NodeID, c.Props
	case CommandRestoreResponsiveProperty:
		m["nodeId"], m["property"], m["existed"] = c.NodeID, c.Property, c.Existed
		if c.Existed {
			m["value"] = c.Value
		}
	case CommandRestoreBindingProperty:
		m["nodeId"], m["property"], m["existed"] = c.NodeID, c.Property, c.Existed
		if c.Existed {
			m["value"] = c.Value
		}
	case CommandUnwrapNodes:
		m["wrapperId"], m["parentId"], m["slot"], m["wrapperIndex"], m["startIndex"], m["nodeIds"], m["wrapperComponentType"], m["wrapperComponentVersion"] = c.WrapperID, c.ParentID, c.Slot, c.WrapperIndex, c.StartIndex, c.NodeIDs, c.WrapperComponentType, c.WrapperComponentVersion
	default:
		return nil, fmt.Errorf("unsupported builder command %q", c.Type)
	}
	return json.Marshal(m)
}
