package personalsite

import (
	"encoding/json"
	"fmt"
	"reflect"
	"sort"
	"testing"

	"yk-web-generator/backend/internal/builder"
)

func TestCustomizationPreservesSixCanonicalTemplatesOutsideExplicitAllowlist(t *testing.T) {
	catalog, err := LoadCatalog()
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.Templates) != 6 {
		t.Fatalf("templates=%d", len(catalog.Templates))
	}
	strategy := NewCustomizationStrategy()
	profile := presetProfiles["design-engineer"]
	for _, template := range catalog.Templates {
		t.Run(template.Slug, func(t *testing.T) {
			before, err := builder.CloneDocument(template.Document)
			if err != nil {
				t.Fatal(err)
			}
			actual, err := strategy.CustomizeClone(template.Document, builder.TemplateCustomizationRequest{PresetID: "design-engineer", ThemeID: "lavender-glass"})
			if err != nil {
				t.Fatal(err)
			}
			expectedChanges := map[string]any{}
			addExpectedChange(expectedChanges, "globalSettings.defaultThemeId", before.GlobalSettings.DefaultThemeID, "lavender-glass")
			identity, _ := before.DataSources["identity"].(map[string]any)
			addExpectedChange(expectedChanges, "dataSources.identity.role", identity["role"], profile.Role)
			addExpectedChange(expectedChanges, "dataSources.identity.headline", identity["headline"], profile.Headline)
			addExpectedChange(expectedChanges, "dataSources.identity.summary", identity["summary"], profile.Summary)
			for pageIndex, page := range before.Pages {
				collectAllowedNodeChanges(page.Root, fmt.Sprintf("pages[%d].root", pageIndex), profile, expectedChanges)
			}
			assertExactDocumentDiff(t, before, actual, expectedChanges)
			assertNonTargetSummariesPreserved(t, before, actual)
		})
	}
}

func collectAllowedNodeChanges(node *builder.Node, path string, profile presetProfile, changes map[string]any) {
	if node == nil {
		return
	}
	switch node.ComponentType {
	case "profile-summary":
		if current, ok := node.Props["role"]; ok {
			addExpectedChange(changes, path+".props.role", current, profile.Role)
		}
		if current, ok := node.Props["summary"]; ok {
			addExpectedChange(changes, path+".props.summary", current, profile.Summary)
		}
	case "editorial-hero", "split-hero", "scene-hero-3d", "content.hero":
		if current, ok := node.Props["heading"]; ok {
			addExpectedChange(changes, path+".props.heading", current, profile.Headline)
		}
		if current, ok := node.Props["summary"]; ok {
			addExpectedChange(changes, path+".props.summary", current, profile.Summary)
		}
	}
	for slot, children := range node.Children {
		for index, child := range children {
			collectAllowedNodeChanges(child, fmt.Sprintf("%s.children.%s[%d]", path, slot, index), profile, changes)
		}
	}
}

func addExpectedChange(changes map[string]any, path string, before, after any) {
	if !reflect.DeepEqual(before, after) {
		changes[path] = after
	}
}

func assertExactDocumentDiff(t *testing.T, before, after builder.Document, expected map[string]any) {
	t.Helper()
	var left, right any
	beforeJSON, _ := json.Marshal(before)
	afterJSON, _ := json.Marshal(after)
	if err := json.Unmarshal(beforeJSON, &left); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(afterJSON, &right); err != nil {
		t.Fatal(err)
	}
	actual := map[string]any{}
	collectJSONDiff("", left, right, actual)
	if !reflect.DeepEqual(actual, expected) {
		actualPaths, expectedPaths := sortedKeys(actual), sortedKeys(expected)
		t.Fatalf("customization diff escaped allowlist\nactual=%v\nexpected=%v", actualPaths, expectedPaths)
	}
}

func collectJSONDiff(path string, left, right any, output map[string]any) {
	if reflect.DeepEqual(left, right) {
		return
	}
	leftMap, leftOK := left.(map[string]any)
	rightMap, rightOK := right.(map[string]any)
	if leftOK && rightOK {
		keys := map[string]bool{}
		for key := range leftMap {
			keys[key] = true
		}
		for key := range rightMap {
			keys[key] = true
		}
		for key := range keys {
			collectJSONDiff(joinPath(path, key), leftMap[key], rightMap[key], output)
		}
		return
	}
	leftList, leftOK := left.([]any)
	rightList, rightOK := right.([]any)
	if leftOK && rightOK && len(leftList) == len(rightList) {
		for index := range leftList {
			collectJSONDiff(fmt.Sprintf("%s[%d]", path, index), leftList[index], rightList[index], output)
		}
		return
	}
	output[path] = right
}

func joinPath(parent, child string) string {
	if parent == "" {
		return child
	}
	return parent + "." + child
}

func sortedKeys(values map[string]any) []string {
	keys := make([]string, 0, len(values))
	for key := range values {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func assertNonTargetSummariesPreserved(t *testing.T, before, after builder.Document) {
	t.Helper()
	beforeByID, afterByID := map[string]*builder.Node{}, map[string]*builder.Node{}
	collect := func(target map[string]*builder.Node, root *builder.Node) {
		pending := []*builder.Node{root}
		for len(pending) > 0 {
			node := pending[len(pending)-1]
			pending = pending[:len(pending)-1]
			target[node.ID] = node
			for _, children := range node.Children {
				pending = append(pending, children...)
			}
		}
	}
	for index := range before.Pages {
		collect(beforeByID, before.Pages[index].Root)
		collect(afterByID, after.Pages[index].Root)
	}
	for id, oldNode := range beforeByID {
		if oldNode.ComponentType == "profile-summary" || oldNode.ComponentType == "editorial-hero" || oldNode.ComponentType == "split-hero" || oldNode.ComponentType == "scene-hero-3d" || oldNode.ComponentType == "content.hero" {
			continue
		}
		if summary, ok := oldNode.Props["summary"]; ok && !reflect.DeepEqual(afterByID[id].Props["summary"], summary) {
			t.Fatalf("non-target %s summary changed", oldNode.ComponentType)
		}
	}
}
