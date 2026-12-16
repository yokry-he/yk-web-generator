package builder

import (
	"fmt"
	"sort"
	"strings"
	"unicode/utf16"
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

type validationFrameKind uint8

const (
	validationFrameNode validationFrameKind = iota
	validationFrameExit
	validationFrameSlot
)

type validationFrame struct {
	kind       validationFrameKind
	node       *Node
	path       *pathRef
	parent     *ComponentDescriptor
	slot       *SlotDescriptor
	slotName   string
	descriptor *ComponentDescriptor
	children   []*Node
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
	if strings.TrimSpace(doc.TemplatePackageVersion) == "" {
		addErr(&errs, "template_package_version_required", "templatePackageVersion", "Template package version is required.")
	}
	pageIDs, pageKeys, routes, nodeIDs := map[string]bool{}, map[string]bool{}, map[string]bool{}, map[string]bool{}
	home := 0

	known := map[string]bool{}
	for _, d := range registry.List() {
		known[d.Type] = true
	}
	project := validateProjectDefinitions(doc.ProjectComponents, registry, known, &errs)
	duplicate := func(v string, seen map[string]bool, code, path, label string) {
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
		if p.Key == ProductManagementPageKey && p.RoutePath != ProductManagementRoute {
			addErr(&errs, "management_route_invalid", base+".routePath", "商品管理页必须使用 /manage/products。")
		}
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
		validateNodeTree(p.Root, base+".root", registry, known, nodeIDs, project, p.RoutePath == ProductManagementRoute, &errs)
	}
	if len(project.businessQueries) > maxBusinessQueries {
		addErr(&errs, "business_queries_limit", "pages", "Too many distinct business queries.")
	}
	if project.instances > 0 {
		invalid := len(nodeIDs)+project.addedNodes > MaxCloneNodes || project.expandedBytes > maxExpandedProjectBytes
		for id := range nodeIDs {
			if strings.HasPrefix(id, `["`) {
				invalid = true
				break
			}
		}
		if invalid {
			addErr(&errs, "project_expansion_invalid", "pages", "Instance projection exceeds document limits or has conflicting IDs.")
		}
	}
	if home == 0 {
		addErr(&errs, "home_page_required", "pages", "Exactly one home page with route / is required.")
	}
	return errs
}
func validateNodeTree(root *Node, base string, registry *Registry, known, nodeIDs map[string]bool, project *projectValidation, allowManagement bool, errs *[]ValidationError) {
	active := map[*Node]bool{}
	stack := []validationFrame{{node: root, path: &pathRef{segment: base}}}
	for len(stack) > 0 {
		f := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		if f.kind == validationFrameExit {
			delete(active, f.node)
			continue
		}
		if f.kind == validationFrameSlot {
			var slotDescriptor *SlotDescriptor
			if f.descriptor != nil {
				if slot, ok := f.descriptor.Slots[f.slotName]; ok {
					copy := slot
					slotDescriptor = &copy
				} else {
					addErr(errs, "slot_unknown", pathString(f.path, ""), fmt.Sprintf("Slot %s is not declared by %s@%d.", f.slotName, f.descriptor.Type, f.descriptor.Version))
				}
			}
			for ci := len(f.children) - 1; ci >= 0; ci-- {
				childPath := &pathRef{parent: f.path, segment: fmt.Sprintf("[%d]", ci)}
				var parent *ComponentDescriptor
				if f.descriptor != nil && slotDescriptor != nil {
					copy := *f.descriptor
					parent = &copy
				}
				stack = append(stack, validationFrame{node: f.children[ci], path: childPath, parent: parent, slot: slotDescriptor, slotName: f.slotName})
			}
			continue
		}
		if f.node == nil {
			addErr(errs, "node_invalid", pathString(f.path, ""), "Builder node must be an object.")
			continue
		}
		n := f.node
		if !allowManagement && IsProductManagementComponent(n.ComponentType) {
			addErr(errs, "management_placement_invalid", pathString(f.path, ".componentType"), "商品管理组件仅可放入商品管理页。")
		}
		componentTypeValid := strings.TrimSpace(n.ComponentType) != ""
		componentVersionValid := n.ComponentVersion > 0 && n.ComponentVersion <= maxSafeInteger
		var desc ComponentDescriptor
		hasDesc := false
		if componentTypeValid && componentVersionValid {
			desc, hasDesc = registry.Get(n.ComponentType, n.ComponentVersion)
		}
		if hasDesc && f.parent != nil && f.slot != nil && (!contains(desc.AllowedParents, f.parent.Type) || !contains(f.slot.Accepts, n.ComponentType) || !registry.CanPlace(n.ComponentType, f.parent.Type, f.slotName)) {
			addErr(errs, "placement_invalid", pathString(f.path, ""), fmt.Sprintf("Component %s cannot be placed in %s.%s.", n.ComponentType, f.parent.Type, f.slotName))
		}
		if project != nil && n.ComponentType == projectInstanceType {
			project.validateInstance(n, f, registry, errs)
		}
		if active[n] {
			addErr(errs, "node_cycle_detected", pathString(f.path, ""), "Builder nodes cannot contain reference cycles.")
			continue
		}
		active[n] = true
		stack = append(stack, validationFrame{node: n, kind: validationFrameExit})
		if strings.TrimSpace(n.ID) == "" {
			addErr(errs, "node_id_invalid", pathString(f.path, ".id"), "Node ID must be a non-empty string.")
		} else if nodeIDs[n.ID] {
			addErr(errs, "node_id_duplicate", pathString(f.path, ".id"), fmt.Sprintf("Node ID %s must be unique.", n.ID))
		} else {
			nodeIDs[n.ID] = true
		}
		if !componentTypeValid {
			addErr(errs, "component_type_invalid", pathString(f.path, ".componentType"), "Component type must be a non-empty string.")
		}
		if !validKind(n.Kind) {
			addErr(errs, "node_kind_invalid", pathString(f.path, ".kind"), "Node kind must be a supported builder node kind.")
		}
		if !componentVersionValid {
			addErr(errs, "component_version_invalid", pathString(f.path, ".componentVersion"), "Component version must be a positive safe integer.")
		}
		if componentTypeValid && !known[n.ComponentType] {
			addErr(errs, "component_unknown", pathString(f.path, ".componentType"), fmt.Sprintf("Component type %s is not registered.", n.ComponentType))
		} else if componentTypeValid && componentVersionValid {
			if !hasDesc {
				addErr(errs, "component_version_unsupported", pathString(f.path, ".componentVersion"), fmt.Sprintf("Component %s@%d is not registered.", n.ComponentType, n.ComponentVersion))
			} else if validKind(n.Kind) && n.Kind != desc.NodeKind {
				addErr(errs, "node_kind_mismatch", pathString(f.path, ".kind"), fmt.Sprintf("Component %s@%d requires node kind %s.", n.ComponentType, n.ComponentVersion, desc.NodeKind))
			}
		}
		if hasDesc {
			propertyNames := make([]string, 0, len(n.Props))
			for property := range n.Props {
				propertyNames = append(propertyNames, property)
			}
			sort.Slice(propertyNames, func(i, j int) bool { return canonicalSlotLess(propertyNames[i], propertyNames[j]) })
			for _, property := range propertyNames {
				schema, ok := desc.PropertySchemas[property]
				propertyPath := pathString(f.path, ".props."+property)
				if !ok {
					addErr(errs, "component_property_unknown", propertyPath, fmt.Sprintf("Property %s is not declared by %s@%d.", property, desc.Type, desc.Version))
				} else if !propertyValueMatches(schema, n.Props[property], registry) {
					addErr(errs, "component_property_invalid", propertyPath, fmt.Sprintf("Property %s is invalid for %s@%d.", property, desc.Type, desc.Version))
				}
			}
			schemaNames := make([]string, 0, len(desc.PropertySchemas))
			for property := range desc.PropertySchemas {
				schemaNames = append(schemaNames, property)
			}
			sort.Slice(schemaNames, func(i, j int) bool { return canonicalSlotLess(schemaNames[i], schemaNames[j]) })
			for _, property := range schemaNames {
				schema := desc.PropertySchemas[property]
				if schema.Kind == PropertyText && schema.Required {
					if _, ok := n.Props[property]; !ok {
						addErr(errs, "component_property_required", pathString(f.path, ".props."+property), fmt.Sprintf("Property %s is required by %s@%d.", property, desc.Type, desc.Version))
					}
				}
			}

			enabledEffects := map[string]bool{}
			for index, effect := range n.Effects {
				effectPath := pathString(f.path, fmt.Sprintf(".effects[%d].id", index))
				if _, ok := registry.GetEffect(effect.ID); !ok {
					addErr(errs, "effect_unknown", effectPath, fmt.Sprintf("Effect %s is not registered.", effect.ID))
				} else if !contains(desc.AllowedEffects, effect.ID) {
					addErr(errs, "effect_unsupported", effectPath, fmt.Sprintf("Effect %s is not supported by %s@%d.", effect.ID, desc.Type, desc.Version))
				}
				if effect.Enabled {
					enabledEffects[effect.ID] = true
				}
			}
			effectIDs := make([]string, 0, len(enabledEffects))
			for effectID := range enabledEffects {
				effectIDs = append(effectIDs, effectID)
			}
			sort.Strings(effectIDs)
			reported := map[string]bool{}
			for _, effectID := range effectIDs {
				effect, ok := registry.GetEffect(effectID)
				if !ok {
					continue
				}
				for _, conflict := range effect.Conflicts {
					if !enabledEffects[conflict] {
						continue
					}
					left, right := effectID, conflict
					if right < left {
						left, right = right, left
					}
					pair := left + "\x00" + right
					if reported[pair] {
						continue
					}
					reported[pair] = true
					addErr(errs, "effect_conflict", pathString(f.path, ".effects"), fmt.Sprintf("Effects %s and %s cannot be enabled together.", effectID, conflict))
				}
			}
		}
		if n.Children == nil {
			addErr(errs, "node_children_invalid", pathString(f.path, ".children"), "Node children must be an object of named slot arrays.")
		}
		if hasDesc {
			names := sortedSlotNames(desc.Slots)
			for _, name := range names {
				s := desc.Slots[name]
				count := len(n.Children[name])
				sp := pathString(f.path, ".children."+name)
				if count < s.Min {
					addErr(errs, "slot_min_violation", sp, fmt.Sprintf("Slot %s requires at least %d child nodes; received %d.", name, s.Min, count))
				}
				if s.Max != nil && count > *s.Max {
					addErr(errs, "slot_max_violation", sp, fmt.Sprintf("Slot %s allows at most %d child nodes; received %d.", name, *s.Max, count))
				}
			}
		}
		names := sortedNodeSlotNames(n.Children)
		for si := len(names) - 1; si >= 0; si-- {
			name := names[si]
			slotPath := &pathRef{parent: f.path, segment: ".children." + name}
			var descriptor *ComponentDescriptor
			if hasDesc {
				copy := desc
				descriptor = &copy
			}
			stack = append(stack, validationFrame{kind: validationFrameSlot, path: slotPath, descriptor: descriptor, slotName: name, children: n.Children[name]})
		}
	}
}
func sortedSlotNames(m map[string]SlotDescriptor) []string {
	a := make([]string, 0, len(m))
	for k := range m {
		a = append(a, k)
	}
	sort.Slice(a, func(i, j int) bool { return canonicalSlotLess(a[i], a[j]) })
	return a
}
func sortedNodeSlotNames(m map[string][]*Node) []string {
	a := make([]string, 0, len(m))
	for k := range m {
		a = append(a, k)
	}
	sort.Slice(a, func(i, j int) bool { return canonicalSlotLess(a[i], a[j]) })
	return a
}
func canonicalSlotLess(left, right string) bool {
	l, r := utf16.Encode([]rune(left)), utf16.Encode([]rune(right))
	for i := 0; i < len(l) && i < len(r); i++ {
		if l[i] != r[i] {
			return l[i] < r[i]
		}
	}
	return len(l) < len(r)
}
