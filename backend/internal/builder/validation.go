package builder

import (
	"fmt"
	"sort"
	"strings"
)

// ValidationError is stable API data. Code is machine-readable; Path uses the
// same property/index notation as the Vue editor so a server error can focus
// the exact control. Message is diagnostic text, not control flow.
type ValidationError struct {
	Code    string `json:"code"`
	Path    string `json:"path"`
	Message string `json:"message"`
}
type pathRef struct {
	parent  *pathRef
	segment string
}

func pathString(p *pathRef, suffix string) string {
	parts := []string{}
	for ; p != nil; p = p.parent {
		parts = append(parts, p.segment)
	}
	for i, j := 0, len(parts)-1; i < j; i, j = i+1, j-1 {
		parts[i], parts[j] = parts[j], parts[i]
	}
	return strings.Join(parts, "") + suffix
}
func addErr(out *[]ValidationError, code, path, msg string) {
	*out = append(*out, ValidationError{code, path, msg})
}

type validationFrame struct {
	node     *Node
	path     *pathRef
	parent   *ComponentDescriptor
	slot     *SlotDescriptor
	slotName string
	exit     bool
}

// ValidateDocument performs an iterative, deterministic traversal. Path nodes
// reference their parent, so a valid 6000-level tree is O(nodes), not O(depth²);
// complete strings are allocated only for reported errors.
func ValidateDocument(doc Document, registry *Registry) []ValidationError {
	errs := []ValidationError{}
	if registry == nil {
		addErr(&errs, "registry_invalid", "", "Component registry is required.")
		return errs
	}
	if doc.SchemaVersion != BuilderSchemaVersion {
		addErr(&errs, "schema_version_unsupported", "schemaVersion", fmt.Sprintf("Schema version %d is unsupported; expected %d.", doc.SchemaVersion, BuilderSchemaVersion))
	}
	if doc.Revision < 0 || doc.Revision > maxSafeInteger {
		addErr(&errs, "revision_invalid", "revision", "Revision must be a non-negative integer.")
	}
	if strings.TrimSpace(doc.ID) == "" {
		addErr(&errs, "document_id_invalid", "id", "Document ID must be a non-empty string.")
	}
	if strings.TrimSpace(doc.ProjectID) == "" {
		addErr(&errs, "project_id_invalid", "projectId", "Project ID must be a non-empty string.")
	}
	if strings.TrimSpace(doc.TemplatePackageID) == "" {
		addErr(&errs, "template_package_id_invalid", "templatePackageId", "Template package ID must be a non-empty string.")
	}
	seenBreakpoints := map[BreakpointID]bool{}
	for i, b := range doc.GlobalSettings.Breakpoints {
		path := fmt.Sprintf("globalSettings.breakpoints[%d]", i)
		if b.ID != BreakpointMobile && b.ID != BreakpointTablet && b.ID != BreakpointDesktop {
			addErr(&errs, "breakpoint_id_invalid", path+".id", "Breakpoint ID must be mobile, tablet, or desktop.")
		} else if seenBreakpoints[b.ID] {
			addErr(&errs, "breakpoint_id_duplicate", path+".id", "Breakpoint IDs must be unique.")
		}
		seenBreakpoints[b.ID] = true
		if b.MinWidth < 0 || b.MinWidth > maxSafeInteger {
			addErr(&errs, "breakpoint_min_width_invalid", path+".minWidth", "Breakpoint minWidth must be a non-negative safe integer.")
		}
	}
	pageIDs, pageKeys, routes, nodeIDs := map[string]bool{}, map[string]bool{}, map[string]bool{}, map[string]bool{}
	home := 0
	active := map[*Node]bool{}
	known := map[string]bool{}
	for _, d := range registry.List() {
		known[d.Type] = true
	}
	duplicate := func(v string, seen map[string]bool, code, path, label string) {
		if strings.TrimSpace(v) == "" {
			addErr(&errs, strings.TrimSuffix(code, "_duplicate")+"_invalid", path, label+" must be a non-empty string.")
			return
		}
		if seen[v] {
			addErr(&errs, code, path, fmt.Sprintf("%s %s must be unique.", label, v))
		}
		seen[v] = true
	}
	for pi := range doc.Pages {
		p := &doc.Pages[pi]
		base := fmt.Sprintf("pages[%d]", pi)
		duplicate(p.ID, pageIDs, "page_id_duplicate", base+".id", "Page ID")
		duplicate(p.Key, pageKeys, "page_key_duplicate", base+".key", "Page key")
		duplicate(p.RoutePath, routes, "page_route_duplicate", base+".routePath", "Page route")
		if !strings.HasPrefix(p.RoutePath, "/") {
			addErr(&errs, "page_route_invalid", base+".routePath", "Page route must start with a slash.")
		}
		if p.RoutePath == "/" {
			if home > 0 {
				addErr(&errs, "home_page_duplicate", base+".routePath", "Only one home page with route / is allowed.")
			}
			home++
		}
		if p.Root == nil {
			addErr(&errs, "page_root_invalid", base+".root", "Page root must be a builder node.")
			continue
		}
		if p.Root.Kind != NodePageRoot {
			addErr(&errs, "page_root_kind_invalid", base+".root.kind", "Every page root must use the page-root node kind.")
		}
		stack := []validationFrame{{node: p.Root, path: &pathRef{segment: base + ".root"}}}
		for len(stack) > 0 {
			f := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			if f.exit {
				delete(active, f.node)
				continue
			}
			if f.node == nil {
				addErr(&errs, "node_invalid", pathString(f.path, ""), "Builder node must be an object.")
				continue
			}
			n := f.node
			if active[n] {
				addErr(&errs, "node_cycle_detected", pathString(f.path, ""), "Builder nodes cannot contain reference cycles.")
				continue
			}
			active[n] = true
			stack = append(stack, validationFrame{node: n, exit: true})
			if strings.TrimSpace(n.ID) == "" {
				addErr(&errs, "node_id_invalid", pathString(f.path, ".id"), "Node ID must be a non-empty string.")
			} else if nodeIDs[n.ID] {
				addErr(&errs, "node_id_duplicate", pathString(f.path, ".id"), fmt.Sprintf("Node ID %s must be unique.", n.ID))
			} else {
				nodeIDs[n.ID] = true
			}
			componentTypeValid := strings.TrimSpace(n.ComponentType) != ""
			componentVersionValid := n.ComponentVersion > 0 && n.ComponentVersion <= maxSafeInteger
			if !componentTypeValid {
				addErr(&errs, "component_type_invalid", pathString(f.path, ".componentType"), "Component type must be a non-empty string.")
			}
			if !validKind(n.Kind) {
				addErr(&errs, "node_kind_invalid", pathString(f.path, ".kind"), "Node kind must be a supported builder node kind.")
			}
			if !componentVersionValid {
				addErr(&errs, "component_version_invalid", pathString(f.path, ".componentVersion"), "Component version must be a positive integer.")
			}
			var desc ComponentDescriptor
			hasDesc := false
			if componentTypeValid && !known[n.ComponentType] {
				addErr(&errs, "component_unknown", pathString(f.path, ".componentType"), fmt.Sprintf("Component type %s is not registered.", n.ComponentType))
			} else if componentTypeValid && componentVersionValid {
				desc, hasDesc = registry.Get(n.ComponentType, n.ComponentVersion)
				if !hasDesc {
					addErr(&errs, "component_version_unsupported", pathString(f.path, ".componentVersion"), fmt.Sprintf("Component %s@%d is not registered.", n.ComponentType, n.ComponentVersion))
				} else if validKind(n.Kind) && n.Kind != desc.NodeKind {
					addErr(&errs, "node_kind_mismatch", pathString(f.path, ".kind"), fmt.Sprintf("Component %s@%d requires node kind %s.", n.ComponentType, n.ComponentVersion, desc.NodeKind))
				}
			}
			if hasDesc && f.parent != nil && f.slot != nil && (!contains(desc.AllowedParents, f.parent.Type) || !contains(f.slot.Accepts, n.ComponentType) || !registry.CanPlace(n.ComponentType, f.parent.Type, f.slotName)) {
				addErr(&errs, "placement_invalid", pathString(f.path, ""), fmt.Sprintf("Component %s cannot be placed in %s.%s.", n.ComponentType, f.parent.Type, f.slotName))
			}
			if n.Children == nil {
				addErr(&errs, "node_children_invalid", pathString(f.path, ".children"), "Node children must be an object of named slot arrays.")
			}
			if hasDesc {
				names := sortedSlotNames(desc.Slots)
				for _, name := range names {
					s := desc.Slots[name]
					count := len(n.Children[name])
					sp := pathString(f.path, ".children."+name)
					if count < s.Min {
						addErr(&errs, "slot_min_violation", sp, fmt.Sprintf("Slot %s requires at least %d child nodes; received %d.", name, s.Min, count))
					}
					if s.Max != nil && count > *s.Max {
						addErr(&errs, "slot_max_violation", sp, fmt.Sprintf("Slot %s allows at most %d child nodes; received %d.", name, *s.Max, count))
					}
				}
			}
			names := make([]string, 0, len(n.Children))
			for name := range n.Children {
				names = append(names, name)
			}
			sort.Strings(names)
			for si := len(names) - 1; si >= 0; si-- {
				name := names[si]
				children := n.Children[name]
				var sd *SlotDescriptor
				if hasDesc {
					s, ok := desc.Slots[name]
					if !ok {
						addErr(&errs, "slot_unknown", pathString(f.path, ".children."+name), fmt.Sprintf("Slot %s is not declared by %s@%d.", name, desc.Type, desc.Version))
					} else {
						copy := s
						sd = &copy
					}
				}
				for ci := len(children) - 1; ci >= 0; ci-- {
					cp := &pathRef{parent: f.path, segment: fmt.Sprintf(".children.%s[%d]", name, ci)}
					var dp *ComponentDescriptor
					if hasDesc {
						copy := desc
						dp = &copy
					}
					stack = append(stack, validationFrame{node: children[ci], path: cp, parent: dp, slot: sd, slotName: name})
				}
			}
		}
	}
	if home == 0 {
		addErr(&errs, "home_page_required", "pages", "Exactly one home page with route / is required.")
	}
	return errs
}
func sortedSlotNames(m map[string]SlotDescriptor) []string {
	a := make([]string, 0, len(m))
	for k := range m {
		a = append(a, k)
	}
	sort.Strings(a)
	return a
}
