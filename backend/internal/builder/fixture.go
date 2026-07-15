package builder

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
)

// canonicalDocumentV1 is the single cross-language fixture used by both the
// Go domain and the Vue builder. Embedding makes FixtureDocument usable from
// any process working directory without introducing a runtime filesystem read.
//
//go:embed testdata/document-v1.json
var canonicalDocumentV1 []byte

func node(id string, kind NodeKind, typ string, props map[string]any, children map[string][]*Node, label string) *Node {
	return &Node{ID: id, Kind: kind, ComponentType: typ, ComponentVersion: 1, Props: props, Styles: map[string]ResponsiveValue{}, Responsive: map[string]ResponsiveValue{}, Effects: []EffectConfig{}, Bindings: map[string]DataBinding{}, Visibility: ResponsiveValue{Base: true}, Editor: EditorMetadata{Label: label}, Children: children}
}

// FixtureDocument decodes a fresh deterministic v1 document from the canonical
// shared JSON. Every call owns all maps, slices and node pointers it returns.
// An invalid embedded fixture is a build-time programming error, so it panics
// immediately rather than allowing tests or examples to proceed inconsistently.
func FixtureDocument() Document {
	document, err := decodeFixtureDocument(canonicalDocumentV1)
	if err != nil {
		panic(err)
	}
	return document
}

// decodeFixtureDocument keeps the embedded canonical asset and contract tests
// on the same strict single-value decoder. Custom model unmarshalers enforce
// exact structural keys at every nested boundary.
func decodeFixtureDocument(data []byte) (Document, error) {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	decoder.DisallowUnknownFields()

	var document Document
	if err := decoder.Decode(&document); err != nil {
		return Document{}, fmt.Errorf("decode canonical builder v1 fixture: %w", err)
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		if err == nil {
			return Document{}, fmt.Errorf("canonical builder v1 fixture has a trailing JSON value")
		}
		return Document{}, fmt.Errorf("canonical builder v1 fixture has trailing data: %w", err)
	}
	return document, nil
}

// FixtureRegistry returns a fresh registry matching FixtureDocument.
func FixtureRegistry() *Registry {
	r := NewRegistry()
	max1 := 1
	max0 := 0
	ds := []ComponentDescriptor{
		{"layout.page-root", 1, NodePageRoot, []string{}, map[string]SlotDescriptor{"default": {[]string{"layout.section"}, 1, &max1}}, map[string]any{}},
		{"layout.section", 1, NodeSection, []string{"layout.page-root"}, map[string]SlotDescriptor{"default": {[]string{"layout.container", "layout.grid", "layout.stack", "layout.slot"}, 1, nil}}, map[string]any{}},
		{"layout.container", 1, NodeContainer, []string{"layout.section", "layout.grid", "layout.stack"}, map[string]SlotDescriptor{"default": {[]string{"layout.grid", "layout.stack", "layout.slot", "content.hero"}, 0, nil}}, map[string]any{}},
		{"layout.grid", 1, NodeGrid, []string{"layout.section", "layout.container", "layout.stack"}, map[string]SlotDescriptor{"default": {[]string{"layout.container", "layout.stack", "layout.slot"}, 0, nil}}, map[string]any{}},
		{"layout.stack", 1, NodeStack, []string{"layout.section", "layout.container", "layout.grid"}, map[string]SlotDescriptor{"default": {[]string{"layout.container", "layout.grid", "layout.slot", "content.hero"}, 0, nil}}, map[string]any{}},
		{"layout.slot", 1, NodeSlot, []string{"layout.section", "layout.container", "layout.grid", "layout.stack"}, map[string]SlotDescriptor{"default": {[]string{"content.hero"}, 0, nil}}, map[string]any{}},
		{"content.hero", 1, NodeComponent, []string{"layout.container", "layout.stack", "layout.slot"}, map[string]SlotDescriptor{"default": {[]string{}, 0, &max0}}, map[string]any{"eyebrow": "Personal site", "heading": "Build a memorable personal presence"}}}
	for _, d := range ds {
		if err := r.Register(d); err != nil {
			panic(err)
		}
	}
	if err := r.ValidateConfiguration(); err != nil {
		panic(err)
	}
	return r
}
