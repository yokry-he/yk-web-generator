// Package builder implements the server-side, JSON-compatible domain contract
// shared with the Vue visual builder.
package builder

import (
	"encoding/json"
	"fmt"
)

const BuilderSchemaVersion = 1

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
	if err := requireJSONFields(data, "id", "minWidth"); err != nil {
		return err
	}
	type alias BreakpointDefinition
	var next alias
	if err := json.Unmarshal(data, &next); err != nil {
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
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	b, ok := raw["base"]
	if !ok {
		return fmt.Errorf("responsive value requires base")
	}
	next := ResponsiveValue{}
	if err := json.Unmarshal(b, &next.Base); err != nil {
		return err
	}
	if b, ok = raw["tablet"]; ok {
		next.tabletPresent = true
		if err := json.Unmarshal(b, &next.Tablet); err != nil {
			return err
		}
	}
	if b, ok = raw["desktop"]; ok {
		next.desktopPresent = true
		if err := json.Unmarshal(b, &next.Desktop); err != nil {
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

// EffectConfig selects a trusted visual effect. Options are data validated by
// that effect's schema; arbitrary JavaScript is never persisted in a node.
type EffectConfig struct {
	ID        string         `json:"id"`
	Enabled   bool           `json:"enabled"`
	Intensity string         `json:"intensity"`
	Options   map[string]any `json:"options"`
}

func (e *EffectConfig) UnmarshalJSON(data []byte) error {
	if err := requireJSONFields(data, "id", "enabled", "intensity", "options"); err != nil {
		return err
	}
	type alias EffectConfig
	var next alias
	if err := json.Unmarshal(data, &next); err != nil {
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
	if err := requireJSONFields(data, "locked"); err != nil {
		return err
	}
	type alias EditorMetadata
	var next alias
	if err := json.Unmarshal(data, &next); err != nil {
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
	if err := requireJSONFields(data, "id", "kind", "componentType", "componentVersion", "props", "styles", "responsive", "effects", "bindings", "visibility", "editor", "children"); err != nil {
		return err
	}
	type alias Node
	var next alias
	if err := json.Unmarshal(data, &next); err != nil {
		return err
	}
	*n = Node(next)
	return nil
}

type PageSEO struct {
	Title       string `json:"title"`
	Description string `json:"description"`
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
	if err := requireJSONFields(data, "id", "key", "title", "routePath", "sortOrder", "seo", "root"); err != nil {
		return err
	}
	type alias Page
	var next alias
	if err := json.Unmarshal(data, &next); err != nil {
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
type SEODefaults struct {
	TitleSuffix string `json:"titleSuffix"`
	Description string `json:"description"`
}
type GlobalSettings struct {
	DefaultThemeID string                 `json:"defaultThemeId"`
	Breakpoints    []BreakpointDefinition `json:"breakpoints"`
	Typography     Typography             `json:"typography"`
	SEODefaults    SEODefaults            `json:"seoDefaults"`
}

// Document.SchemaVersion describes persisted JSON shape and advances only by
// explicit migrations. Revision is instead the optimistic-concurrency counter
// for edits within the same schema version.
type Document struct {
	ID                string         `json:"id"`
	ProjectID         string         `json:"projectId"`
	TemplatePackageID string         `json:"templatePackageId"`
	SchemaVersion     int            `json:"schemaVersion"`
	Revision          int            `json:"revision"`
	GlobalSettings    GlobalSettings `json:"globalSettings"`
	DataSources       map[string]any `json:"dataSources"`
	AssetIDs          []string       `json:"assetIds"`
	Pages             []Page         `json:"pages"`
}

// UnmarshalJSON rejects absent revision/schema fields before zero values can
// hide the difference. Revision zero is valid for a new document, so presence
// cannot be inferred from its decoded numeric value.
func (d *Document) UnmarshalJSON(data []byte) error {
	if err := requireJSONFields(data, "id", "projectId", "templatePackageId", "schemaVersion", "revision", "globalSettings", "dataSources", "assetIds", "pages"); err != nil {
		return err
	}
	type documentAlias Document
	var decoded documentAlias
	if err := json.Unmarshal(data, &decoded); err != nil {
		return err
	}
	*d = Document(decoded)
	return nil
}

func requireJSONFields(data []byte, fields ...string) error {
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	if raw == nil {
		return fmt.Errorf("expected JSON object")
	}
	for _, field := range fields {
		if _, ok := raw[field]; !ok {
			return fmt.Errorf("required JSON field %s is missing", field)
		}
	}
	return nil
}

type CommandType string

const (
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

// Command is the tagged JSON union shared with TypeScript. Inverse-only fields
// are represented too, so undo data can cross a process boundary without a
// full snapshot. Binding=nil means remove the binding.
type Command struct {
	Type                    CommandType       `json:"type"`
	ParentID                string            `json:"parentId,omitempty"`
	Slot                    string            `json:"slot,omitempty"`
	Index                   int               `json:"index,omitempty"`
	Node                    *Node             `json:"node,omitempty"`
	NodeID                  string            `json:"nodeId,omitempty"`
	NewIDs                  map[string]string `json:"newIds,omitempty"`
	NodeIDs                 []string          `json:"nodeIds,omitempty"`
	Wrapper                 *Node             `json:"wrapper,omitempty"`
	Patch                   map[string]any    `json:"patch,omitempty"`
	Property                string            `json:"property,omitempty"`
	Breakpoint              BreakpointID      `json:"breakpoint,omitempty"`
	Value                   any               `json:"value,omitempty"`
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
}

func (c *Command) UnmarshalJSON(data []byte) error {
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	typeRaw, ok := raw["type"]
	if !ok {
		return fmt.Errorf("required JSON field type is missing")
	}
	var typ CommandType
	if err := json.Unmarshal(typeRaw, &typ); err != nil {
		return err
	}
	required := map[CommandType][]string{CommandInsertNode: {"parentId", "slot", "index", "node"}, CommandMoveNode: {"nodeId", "parentId", "slot", "index"}, CommandRemoveNode: {"nodeId"}, CommandDuplicateNode: {"nodeId", "newIds"}, CommandWrapNodes: {"nodeIds", "parentId", "slot", "index", "wrapper"}, CommandUpdateProps: {"nodeId", "patch"}, CommandUpdateResponsiveValue: {"nodeId", "property", "breakpoint", "value"}, CommandBindDataSource: {"nodeId", "property", "binding"}, CommandApplyTheme: {"themeId"}, CommandRestoreSnapshot: {"document"}, CommandRestoreProps: {"nodeId", "props"}, CommandRestoreResponsiveProperty: {"nodeId", "property", "existed"}, CommandRestoreBindingProperty: {"nodeId", "property", "existed"}, CommandUnwrapNodes: {"wrapperId", "parentId", "slot", "wrapperIndex", "startIndex", "nodeIds", "wrapperComponentType", "wrapperComponentVersion"}}
	fields, ok := required[typ]
	if !ok {
		return fmt.Errorf("unsupported builder command %q", typ)
	}
	for _, field := range fields {
		if _, ok := raw[field]; !ok {
			return fmt.Errorf("%s command requires JSON field %s", typ, field)
		}
	}
	if typ == CommandRestoreResponsiveProperty || typ == CommandRestoreBindingProperty {
		var existed bool
		if err := json.Unmarshal(raw["existed"], &existed); err != nil {
			return err
		}
		if existed {
			if _, ok := raw["value"]; !ok {
				return fmt.Errorf("%s command requires JSON field value when existed is true", typ)
			}
		}
	}
	type alias Command
	var next alias
	if err := json.Unmarshal(data, &next); err != nil {
		return err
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
	case CommandUpdateResponsiveValue:
		m["nodeId"], m["property"], m["breakpoint"], m["value"] = c.NodeID, c.Property, c.Breakpoint, c.Value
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
