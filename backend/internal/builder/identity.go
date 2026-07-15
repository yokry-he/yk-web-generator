package builder

import (
	"fmt"
	"sort"
)

type StructuralIdentityKind string

const (
	StructuralPageIdentity StructuralIdentityKind = "page"
	StructuralNodeIdentity StructuralIdentityKind = "node"
)

type StructuralIdentityMap struct {
	PageIDs map[string]string
	NodeIDs map[string]string
}

// RemapDocumentStructuralIdentities clones a typed document and replaces only
// document, project, page, and node identities. Dynamic props, data sources,
// bindings, media IDs, and other arbitrary strings are deliberately untouched.
func RemapDocumentStructuralIdentities(input Document, documentID, projectID string, generate func(StructuralIdentityKind, string) (string, error)) (Document, StructuralIdentityMap, error) {
	if documentID == "" || projectID == "" || generate == nil {
		return Document{}, StructuralIdentityMap{}, fmt.Errorf("structural identity remap arguments are invalid")
	}
	owned, err := CloneDocument(input)
	if err != nil {
		return Document{}, StructuralIdentityMap{}, err
	}
	if owned.ID == "" || owned.ProjectID == "" || owned.ID == owned.ProjectID {
		return Document{}, StructuralIdentityMap{}, fmt.Errorf("builder document or project identity is missing or duplicated")
	}
	oldIDs := map[string]bool{owned.ID: true, owned.ProjectID: true}
	var collectNode func(*Node) error
	collectNode = func(node *Node) error {
		if node == nil || node.ID == "" || oldIDs[node.ID] {
			return fmt.Errorf("builder structural node identity is missing or duplicated")
		}
		oldIDs[node.ID] = true
		for _, children := range node.Children {
			for _, child := range children {
				if err := collectNode(child); err != nil {
					return err
				}
			}
		}
		return nil
	}
	for index := range owned.Pages {
		page := &owned.Pages[index]
		if page.ID == "" || oldIDs[page.ID] {
			return Document{}, StructuralIdentityMap{}, fmt.Errorf("builder structural page identity is missing or duplicated")
		}
		oldIDs[page.ID] = true
		if err := collectNode(page.Root); err != nil {
			return Document{}, StructuralIdentityMap{}, err
		}
	}
	if documentID == projectID || oldIDs[documentID] || oldIDs[projectID] {
		return Document{}, StructuralIdentityMap{}, fmt.Errorf("generated builder document or project identity collides with a source structural identity")
	}
	result := StructuralIdentityMap{PageIDs: make(map[string]string, len(owned.Pages)), NodeIDs: map[string]string{}}
	newSeen := map[string]bool{documentID: true, projectID: true}
	var remapNode func(*Node) error
	remapNode = func(node *Node) error {
		old := node.ID
		next, err := generate(StructuralNodeIdentity, old)
		if err != nil {
			return err
		}
		if next == "" || oldIDs[next] || newSeen[next] {
			return fmt.Errorf("generated builder structural identity is missing or duplicated")
		}
		newSeen[next], result.NodeIDs[old], node.ID = true, next, next
		slots := make([]string, 0, len(node.Children))
		for slot := range node.Children {
			slots = append(slots, slot)
		}
		sort.Strings(slots)
		for _, slot := range slots {
			for _, child := range node.Children[slot] {
				if err := remapNode(child); err != nil {
					return err
				}
			}
		}
		return nil
	}
	for index := range owned.Pages {
		page := &owned.Pages[index]
		old := page.ID
		next, err := generate(StructuralPageIdentity, old)
		if err != nil {
			return Document{}, StructuralIdentityMap{}, err
		}
		if next == "" || oldIDs[next] || newSeen[next] {
			return Document{}, StructuralIdentityMap{}, fmt.Errorf("generated builder structural identity is missing or duplicated")
		}
		newSeen[next], result.PageIDs[old], page.ID = true, next, next
		if err := remapNode(page.Root); err != nil {
			return Document{}, StructuralIdentityMap{}, err
		}
	}
	owned.ID, owned.ProjectID = documentID, projectID
	return owned, result, nil
}
