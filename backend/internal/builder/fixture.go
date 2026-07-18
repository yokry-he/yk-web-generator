package builder

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
)

// canonicalDocumentFixture is the current schema-v2 cross-language fixture used
// by both the Go domain and Vue builder. Its historical filename remains stable
// for existing imports. Embedding makes FixtureDocument usable from
// any process working directory without introducing a runtime filesystem read.
//
//go:embed testdata/document-v1.json
var canonicalDocumentFixture []byte

func node(id string, kind NodeKind, typ string, props map[string]any, children map[string][]*Node, label string) *Node {
	return &Node{ID: id, Kind: kind, ComponentType: typ, ComponentVersion: 1, Props: props, Styles: map[string]ResponsiveValue{}, Responsive: map[string]ResponsiveValue{}, Effects: []EffectConfig{}, Bindings: map[string]DataBinding{}, Visibility: ResponsiveValue{Base: true}, Editor: EditorMetadata{Label: label}, Children: children}
}

// FixtureDocument decodes a fresh deterministic current-schema document from the canonical
// shared JSON. Every call owns all maps, slices and node pointers it returns.
// An invalid embedded fixture is a build-time programming error, so it panics
// immediately rather than allowing tests or examples to proceed inconsistently.
func FixtureDocument() Document {
	document, err := decodeFixtureDocument(canonicalDocumentFixture)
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
	return PersonalSiteRegistry()
}
