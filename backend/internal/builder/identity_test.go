package builder

import (
	"strings"
	"testing"
)

func TestRemapDocumentStructuralIdentitiesRejectsEverySourceAndGeneratedCollision(t *testing.T) {
	document := FixtureDocument()
	oldPageID := document.Pages[0].ID
	oldNodeID := document.Pages[0].Root.ID
	tests := []struct {
		name       string
		documentID string
		projectID  string
		generate   func(StructuralIdentityKind, string) (string, error)
	}{
		{name: "source document", documentID: document.ID, projectID: "project_new", generate: uniqueStructuralIDs()},
		{name: "source project", documentID: "bdoc_new", projectID: document.ProjectID, generate: uniqueStructuralIDs()},
		{name: "new document equals project", documentID: "same_new", projectID: "same_new", generate: uniqueStructuralIDs()},
		{name: "generated page equals source page", documentID: "bdoc_new", projectID: "project_new", generate: func(kind StructuralIdentityKind, _ string) (string, error) {
			if kind == StructuralPageIdentity {
				return oldPageID, nil
			}
			return "bnode_new", nil
		}},
		{name: "generated node equals source node", documentID: "bdoc_new", projectID: "project_new", generate: func(kind StructuralIdentityKind, _ string) (string, error) {
			if kind == StructuralPageIdentity {
				return "bpage_new", nil
			}
			return oldNodeID, nil
		}},
		{name: "generated page node collide", documentID: "bdoc_new", projectID: "project_new", generate: func(StructuralIdentityKind, string) (string, error) {
			return "shared_new", nil
		}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			_, _, err := RemapDocumentStructuralIdentities(document, test.documentID, test.projectID, test.generate)
			if err == nil || !strings.Contains(err.Error(), "identity") {
				t.Fatalf("collision error=%v", err)
			}
		})
	}
}

func uniqueStructuralIDs() func(StructuralIdentityKind, string) (string, error) {
	next := 0
	return func(kind StructuralIdentityKind, _ string) (string, error) {
		next++
		return string(kind) + "_new_" + string(rune('a'+next)), nil
	}
}
