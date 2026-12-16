package builder

import (
	"encoding"
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"runtime"
	"sort"
	"strings"
)

// Clone budgets are deliberately well above the supported 6,000-level node
// fixture while still bounding work performed on untrusted persisted values.
// The preflight phase spends every budget and checks identities before the
// clone phase allocates output containers.
const (
	MaxCloneNodes         = 10_000
	MaxCloneDynamicValues = 100_000
	MaxCloneDynamicDepth  = 256
)

type cloneMapIdentity struct {
	kind    reflect.Kind
	pointer uintptr
}

type cloneSliceRange struct {
	start uintptr
	end   uintptr
	path  *clonePath
	hold  reflect.Value
}

type clonePath struct {
	parent  *clonePath
	segment string
}

func rootClonePath(name string) *clonePath { return &clonePath{segment: name} }

func (path *clonePath) child(segment string) *clonePath {
	return &clonePath{parent: path, segment: segment}
}

func (path *clonePath) field(name string) *clonePath { return path.child("." + name) }
func (path *clonePath) index(index int) *clonePath {
	return path.child(fmt.Sprintf("[%d]", index))
}
func (path *clonePath) key(key string) *clonePath {
	return path.child(fmt.Sprintf("[%q]", key))
}

func (path *clonePath) String() string {
	if path == nil {
		return ""
	}
	segments := make([]string, 0, 8)
	for current := path; current != nil; current = current.parent {
		segments = append(segments, current.segment)
	}
	var result strings.Builder
	for index := len(segments) - 1; index >= 0; index-- {
		result.WriteString(segments[index])
	}
	return result.String()
}

type clonePreflight struct {
	nodes         map[*Node]*clonePath
	maps          map[cloneMapIdentity]*clonePath
	activeMaps    map[cloneMapIdentity]bool
	slices        []cloneSliceRange
	exactSlices   map[[2]uintptr]*clonePath
	nodeCount     int
	dynamicValues int
}

func newClonePreflight() *clonePreflight {
	return &clonePreflight{
		nodes:       make(map[*Node]*clonePath),
		maps:        make(map[cloneMapIdentity]*clonePath),
		activeMaps:  make(map[cloneMapIdentity]bool),
		exactSlices: make(map[[2]uintptr]*clonePath),
	}
}

// CloneDocument returns an independently owned, type-preserving clone. Node,
// map and overlapping slice identities may occur only once in the aggregate;
// cycles and aliasing therefore fail closed instead of becoming shared output.
func CloneDocument(input Document) (Document, error) {
	state := newClonePreflight()
	defer func() { runtime.KeepAlive(state) }()
	if err := state.document(input, rootClonePath("document")); err != nil {
		return Document{}, err
	}
	if err := state.finalizeSlices(); err != nil {
		return Document{}, err
	}
	return cloneDocumentAllocated(input)
}

// CloneCommands clones a command batch as one ownership operation. A shared
// mutable value across commands or across fields in one command is rejected.
func CloneCommands(input []Command) ([]Command, error) {
	if input == nil {
		return nil, nil
	}
	state := newClonePreflight()
	defer func() { runtime.KeepAlive(state) }()
	path := rootClonePath("commands")
	if err := state.consumeValues(len(input), path); err != nil {
		return nil, err
	}
	if err := state.claimSlice(reflect.ValueOf(input), path); err != nil {
		return nil, err
	}
	for index := range input {
		if err := state.command(input[index], path.index(index)); err != nil {
			return nil, err
		}
	}
	if err := state.finalizeSlices(); err != nil {
		return nil, err
	}
	out := make([]Command, len(input))
	for index := range input {
		command, err := cloneCommandAllocated(input[index])
		if err != nil {
			return nil, err
		}
		out[index] = command
	}
	return out, nil
}

func (state *clonePreflight) document(input Document, path *clonePath) error {
	for _, item := range []struct {
		value any
		path  *clonePath
	}{{input.AssetIDs, path.field("assetIds")}, {input.GlobalSettings.Breakpoints, path.field("globalSettings").field("breakpoints")}, {input.Pages, path.field("pages")}} {
		if err := state.consumeValues(reflect.ValueOf(item.value).Len(), item.path); err != nil {
			return err
		}
		if err := state.claimSlice(reflect.ValueOf(item.value), item.path); err != nil {
			return err
		}
	}
	if err := state.dynamic(reflect.ValueOf(input.DataSources), path.field("dataSources"), 0); err != nil {
		return err
	}
	definitionsPath := path.field("projectComponents")
	if err := state.consumeValues(len(input.ProjectComponents), definitionsPath); err != nil {
		return err
	}
	if err := state.claimMap(reflect.ValueOf(input.ProjectComponents), definitionsPath); err != nil {
		return err
	}
	for key, definition := range input.ProjectComponents {
		if err := state.projectComponent(definition, definitionsPath.key(key)); err != nil {
			return err
		}
	}
	stack := make([]nodePreflightVisit, 0, len(input.Pages))
	for index := range input.Pages {
		stack = append(stack, nodePreflightVisit{node: input.Pages[index].Root, path: path.field("pages").index(index).field("root")})
	}
	return state.walkNodes(stack)
}

type nodePreflightVisit struct {
	node *Node
	path *clonePath
}

func (state *clonePreflight) walkNodes(stack []nodePreflightVisit) error {
	for len(stack) > 0 {
		entry := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		if entry.node == nil {
			continue
		}
		if first, exists := state.nodes[entry.node]; exists {
			return fmt.Errorf("clone builder node at %s: identity already seen at %s", entry.path, first)
		}
		state.nodeCount++
		if state.nodeCount > MaxCloneNodes {
			return fmt.Errorf("clone builder nodes exceed node budget %d", MaxCloneNodes)
		}
		state.nodes[entry.node] = entry.path
		if err := state.nodeDynamic(entry.node, entry.path); err != nil {
			return err
		}
		for slot, children := range entry.node.Children {
			for index := len(children) - 1; index >= 0; index-- {
				stack = append(stack, nodePreflightVisit{
					node: children[index],
					path: entry.path.field("children").key(slot).index(index),
				})
			}
		}
	}
	return nil
}

func (state *clonePreflight) nodeTree(node *Node, path *clonePath) error {
	return state.walkNodes([]nodePreflightVisit{{node: node, path: path}})
}

func (state *clonePreflight) nodeDynamic(node *Node, path *clonePath) error {
	for _, item := range []struct {
		value any
		path  *clonePath
	}{{node.Styles, path.field("styles")}, {node.Responsive, path.field("responsive")}, {node.Bindings, path.field("bindings")}, {node.Children, path.field("children")}} {
		if err := state.consumeValues(reflect.ValueOf(item.value).Len(), item.path); err != nil {
			return err
		}
		if err := state.claimMap(reflect.ValueOf(item.value), item.path); err != nil {
			return err
		}
	}
	if err := state.consumeValues(len(node.Effects), path.field("effects")); err != nil {
		return err
	}
	if err := state.claimSlice(reflect.ValueOf(node.Effects), path.field("effects")); err != nil {
		return err
	}
	for slot, children := range node.Children {
		childrenPath := path.field("children").key(slot)
		if err := state.consumeValues(len(children), childrenPath); err != nil {
			return err
		}
		if err := state.claimSlice(reflect.ValueOf(children), childrenPath); err != nil {
			return err
		}
	}
	values := []struct {
		value any
		path  *clonePath
	}{
		{node.Props, path.field("props")},
		{node.Visibility.Base, path.field("visibility").field("base")},
	}
	for key, responsive := range node.Styles {
		values = appendResponsiveValues(values, responsive, path.field("styles").key(key))
	}
	for key, responsive := range node.Responsive {
		values = appendResponsiveValues(values, responsive, path.field("responsive").key(key))
	}
	if node.Visibility.HasTablet() {
		values = append(values, struct {
			value any
			path  *clonePath
		}{node.Visibility.Tablet, path.field("visibility").field("tablet")})
	}
	if node.Visibility.HasDesktop() {
		values = append(values, struct {
			value any
			path  *clonePath
		}{node.Visibility.Desktop, path.field("visibility").field("desktop")})
	}
	for index := range node.Effects {
		values = append(values, struct {
			value any
			path  *clonePath
		}{node.Effects[index].Options, path.field("effects").index(index).field("options")})
	}
	for _, item := range values {
		if err := state.dynamic(reflect.ValueOf(item.value), item.path, 0); err != nil {
			return err
		}
	}
	return nil
}

func appendResponsiveValues(values []struct {
	value any
	path  *clonePath
}, responsive ResponsiveValue, path *clonePath) []struct {
	value any
	path  *clonePath
} {
	values = append(values, struct {
		value any
		path  *clonePath
	}{responsive.Base, path.field("base")})
	if responsive.HasTablet() {
		values = append(values, struct {
			value any
			path  *clonePath
		}{responsive.Tablet, path.field("tablet")})
	}
	if responsive.HasDesktop() {
		values = append(values, struct {
			value any
			path  *clonePath
		}{responsive.Desktop, path.field("desktop")})
	}
	return values
}

func (state *clonePreflight) command(input Command, path *clonePath) error {
	if input.Definition != nil {
		if err := state.projectComponent(*input.Definition, path.field("definition")); err != nil {
			return err
		}
	}
	if err := state.consumeValues(len(input.NewIDs), path.field("newIds")); err != nil {
		return err
	}
	if err := state.claimMap(reflect.ValueOf(input.NewIDs), path.field("newIds")); err != nil {
		return err
	}
	for _, item := range []struct {
		value any
		path  *clonePath
	}{{input.NodeIDs, path.field("nodeIds")}, {input.RemoveKeys, path.field("removeKeys")}} {
		if err := state.consumeValues(reflect.ValueOf(item.value).Len(), item.path); err != nil {
			return err
		}
		if err := state.claimSlice(reflect.ValueOf(item.value), item.path); err != nil {
			return err
		}
	}
	if err := state.nodeTree(input.Node, path.field("node")); err != nil {
		return err
	}
	if err := state.nodeTree(input.Wrapper, path.field("wrapper")); err != nil {
		return err
	}
	if input.Page != nil {
		if err := state.nodeTree(input.Page.Root, path.field("page").field("root")); err != nil {
			return err
		}
	}
	if input.Visibility != nil {
		values := appendResponsiveValues(nil, *input.Visibility, path.field("visibility"))
		for _, item := range values {
			if err := state.dynamic(reflect.ValueOf(item.value), item.path, 0); err != nil {
				return err
			}
		}
	}
	if err := state.consumeValues(len(input.Effects), path.field("effects")); err != nil {
		return err
	}
	if err := state.claimSlice(reflect.ValueOf(input.Effects), path.field("effects")); err != nil {
		return err
	}
	for index := range input.Effects {
		if err := state.dynamic(reflect.ValueOf(input.Effects[index].Options), path.field("effects").index(index).field("options"), 0); err != nil {
			return err
		}
	}
	if input.Document != nil {
		if err := state.document(*input.Document, path.field("document")); err != nil {
			return err
		}
	}
	for _, item := range []struct {
		value any
		path  *clonePath
	}{{input.Patch, path.field("patch")}, {input.Props, path.field("props")}, {input.Value, path.field("value")}} {
		if err := state.dynamic(reflect.ValueOf(item.value), item.path, 0); err != nil {
			return err
		}
	}
	return nil
}

func (state *clonePreflight) dynamic(value reflect.Value, path *clonePath, depth int) error {
	if !value.IsValid() {
		return nil
	}
	if depth > MaxCloneDynamicDepth {
		return fmt.Errorf("clone dynamic value at %s exceeds depth budget %d", path, MaxCloneDynamicDepth)
	}
	if value.Kind() == reflect.Interface {
		if value.IsNil() {
			return nil
		}
		return state.dynamic(value.Elem(), path, depth)
	}
	if value.Type() != reflect.TypeOf(json.Number("")) && implementsCustomMarshaler(value.Type()) {
		return fmt.Errorf("clone dynamic value at %s has unsupported custom marshaler type %s", path, value.Type())
	}
	// A typed nil map or slice without custom behavior owns no dynamic value and
	// no backing identity. Excluding it keeps budgets tied to real input data.
	if (value.Kind() == reflect.Map || value.Kind() == reflect.Slice) && value.IsNil() {
		return nil
	}
	state.dynamicValues++
	if state.dynamicValues > MaxCloneDynamicValues {
		return fmt.Errorf("clone dynamic value at %s exceeds value budget %d", path, MaxCloneDynamicValues)
	}
	switch value.Kind() {
	case reflect.String:
		if value.Type() == reflect.TypeOf(json.Number("")) {
			if _, err := json.Marshal(value.Interface()); err != nil {
				return fmt.Errorf("clone dynamic value at %s has invalid json.Number: %w", path, err)
			}
		}
		return nil
	case reflect.Bool, reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
		reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		return nil
	case reflect.Float32, reflect.Float64:
		float := value.Float()
		if math.IsNaN(float) || math.IsInf(float, 0) {
			return fmt.Errorf("clone dynamic value at %s contains a non-finite number", path)
		}
		return nil
	case reflect.Map:
		if value.Type().Key().Kind() != reflect.String {
			return fmt.Errorf("clone dynamic value at %s has unsupported map key %s", path, value.Type().Key())
		}
		identity := cloneMapIdentity{kind: reflect.Map, pointer: value.Pointer()}
		if state.activeMaps[identity] {
			return fmt.Errorf("clone dynamic value at %s contains a reference cycle", path)
		}
		if err := state.claimMap(value, path); err != nil {
			return err
		}
		state.activeMaps[identity] = true
		defer delete(state.activeMaps, identity)
		iterator := value.MapRange()
		for iterator.Next() {
			entryPath := path.key(iterator.Key().String())
			if err := state.dynamic(iterator.Value(), entryPath, depth+1); err != nil {
				return err
			}
		}
		return nil
	case reflect.Slice:
		if err := state.claimSlice(value, path); err != nil {
			return err
		}
		for index := 0; index < value.Len(); index++ {
			if err := state.dynamic(value.Index(index), path.index(index), depth+1); err != nil {
				return err
			}
		}
		return nil
	case reflect.Array:
		for index := 0; index < value.Len(); index++ {
			if err := state.dynamic(value.Index(index), path.index(index), depth+1); err != nil {
				return err
			}
		}
		return nil
	default:
		return fmt.Errorf("clone dynamic value at %s has unsupported type %s", path, value.Type())
	}
}

func implementsCustomMarshaler(valueType reflect.Type) bool {
	jsonMarshaler := reflect.TypeOf((*json.Marshaler)(nil)).Elem()
	textMarshaler := reflect.TypeOf((*encoding.TextMarshaler)(nil)).Elem()
	if valueType.Implements(jsonMarshaler) || valueType.Implements(textMarshaler) {
		return true
	}
	return valueType.Kind() != reflect.Pointer &&
		(reflect.PointerTo(valueType).Implements(jsonMarshaler) || reflect.PointerTo(valueType).Implements(textMarshaler))
}

func (state *clonePreflight) consumeValues(count int, path *clonePath) error {
	if count < 0 || state.dynamicValues > MaxCloneDynamicValues-count {
		return fmt.Errorf("clone value at %s exceeds value budget %d", path, MaxCloneDynamicValues)
	}
	state.dynamicValues += count
	return nil
}

func (state *clonePreflight) claimMap(value reflect.Value, path *clonePath) error {
	if !value.IsValid() || value.Kind() != reflect.Map || value.IsNil() {
		return nil
	}
	identity := cloneMapIdentity{kind: reflect.Map, pointer: value.Pointer()}
	if first, exists := state.maps[identity]; exists {
		return fmt.Errorf("clone map at %s shares identity with %s", path, first)
	}
	state.maps[identity] = path
	return nil
}

func (state *clonePreflight) claimSlice(value reflect.Value, path *clonePath) error {
	if !value.IsValid() || value.Kind() != reflect.Slice || value.IsNil() {
		return nil
	}
	elementSize := value.Type().Elem().Size()
	if value.Cap() == 0 || elementSize == 0 {
		return nil
	}
	start := value.Pointer()
	if start == 0 || uintptr(value.Cap()) > ^uintptr(0)/elementSize {
		return fmt.Errorf("clone dynamic slice at %s has an invalid backing range", path)
	}
	end := start + uintptr(value.Cap())*elementSize
	if end < start {
		return fmt.Errorf("clone dynamic slice at %s has an invalid backing range", path)
	}
	identity := [2]uintptr{start, end}
	if first, exists := state.exactSlices[identity]; exists {
		return fmt.Errorf("clone dynamic slice at %s has exact backing range identity already seen at %s", path, first)
	}
	state.exactSlices[identity] = path
	state.slices = append(state.slices, cloneSliceRange{start: start, end: end, path: path, hold: value})
	return nil
}

func (state *clonePreflight) finalizeSlices() error {
	sort.Slice(state.slices, func(left, right int) bool {
		if state.slices[left].start != state.slices[right].start {
			return state.slices[left].start < state.slices[right].start
		}
		return state.slices[left].end < state.slices[right].end
	})
	if len(state.slices) == 0 {
		return nil
	}
	maximum := state.slices[0]
	for _, current := range state.slices[1:] {
		if current.start < maximum.end {
			return fmt.Errorf("clone dynamic slice at %s has backing range overlap with %s", current.path, maximum.path)
		}
		if current.end > maximum.end {
			maximum = current
		}
	}
	return nil
}

func cloneDocument(in Document) (Document, error) { return CloneDocument(in) }

func cloneDocumentAllocated(in Document) (Document, error) {
	out := in
	out.AssetIDs = cloneSlice(in.AssetIDs)
	out.GlobalSettings.Breakpoints = cloneSlice(in.GlobalSettings.Breakpoints)
	dataSources, err := cloneReflectAllocated(reflect.ValueOf(in.DataSources))
	if err != nil {
		return Document{}, err
	}
	if dataSources == nil {
		out.DataSources = nil
	} else {
		out.DataSources = dataSources.(map[string]any)
	}
	if in.ProjectComponents != nil {
		out.ProjectComponents = make(ProjectComponents, len(in.ProjectComponents))
		for id, definition := range in.ProjectComponents {
			copy, err := cloneProjectComponentAllocated(definition)
			if err != nil {
				return Document{}, err
			}
			out.ProjectComponents[id] = copy
		}
	}
	out.Pages = cloneSlice(in.Pages)
	for index := range out.Pages {
		out.Pages[index].Root, err = cloneNodeTreeAllocated(in.Pages[index].Root)
		if err != nil {
			return Document{}, err
		}
	}
	return out, nil
}

func cloneNodeTree(root *Node) (*Node, error) {
	state := newClonePreflight()
	defer func() { runtime.KeepAlive(state) }()
	if err := state.nodeTree(root, rootClonePath("node")); err != nil {
		return nil, err
	}
	if err := state.finalizeSlices(); err != nil {
		return nil, err
	}
	return cloneNodeTreeAllocated(root)
}

func cloneNodeTreeAllocated(root *Node) (*Node, error) {
	if root == nil {
		return nil, nil
	}
	copies := map[*Node]*Node{root: {}}
	pending := []*Node{root}
	for len(pending) > 0 {
		source := pending[len(pending)-1]
		pending = pending[:len(pending)-1]
		target := copies[source]
		*target = *source
		var err error
		target.Props, err = cloneAnyMapAllocated(source.Props)
		if err != nil {
			return nil, err
		}
		target.Styles, err = cloneResponsiveMapAllocated(source.Styles)
		if err != nil {
			return nil, err
		}
		target.Responsive, err = cloneResponsiveMapAllocated(source.Responsive)
		if err != nil {
			return nil, err
		}
		target.Visibility, err = cloneResponsiveValueAllocated(source.Visibility)
		if err != nil {
			return nil, err
		}
		target.Effects = cloneSlice(source.Effects)
		for index := range target.Effects {
			target.Effects[index].Options, err = cloneAnyMapAllocated(source.Effects[index].Options)
			if err != nil {
				return nil, err
			}
		}
		if source.Bindings == nil {
			target.Bindings = nil
		} else {
			target.Bindings = make(map[string]DataBinding, len(source.Bindings))
			for key, value := range source.Bindings {
				target.Bindings[key] = value
			}
		}
		if source.Children == nil {
			target.Children = nil
		} else {
			target.Children = make(map[string][]*Node, len(source.Children))
			for slot, children := range source.Children {
				childrenCopy := make([]*Node, len(children))
				if children == nil {
					childrenCopy = nil
				}
				for index, child := range children {
					if child == nil {
						continue
					}
					copy := &Node{}
					copies[child] = copy
					childrenCopy[index] = copy
					pending = append(pending, child)
				}
				target.Children[slot] = childrenCopy
			}
		}
	}
	return copies[root], nil
}

func cloneCommandAllocated(in Command) (Command, error) {
	out := in
	var err error
	if in.Definition != nil {
		copy, err := cloneProjectComponentAllocated(*in.Definition)
		if err != nil {
			return Command{}, err
		}
		out.Definition = &copy
	}
	out.Node, err = cloneNodeTreeAllocated(in.Node)
	if err != nil {
		return Command{}, err
	}
	out.Wrapper, err = cloneNodeTreeAllocated(in.Wrapper)
	if err != nil {
		return Command{}, err
	}
	if in.Page != nil {
		page := *in.Page
		page.Root, err = cloneNodeTreeAllocated(in.Page.Root)
		if err != nil {
			return Command{}, err
		}
		out.Page = &page
	}
	if in.PagePatch != nil {
		patch := *in.PagePatch
		if in.PagePatch.Title != nil {
			title := *in.PagePatch.Title
			patch.Title = &title
		}
		if in.PagePatch.RoutePath != nil {
			routePath := *in.PagePatch.RoutePath
			patch.RoutePath = &routePath
		}
		if in.PagePatch.SEO != nil {
			seo := *in.PagePatch.SEO
			patch.SEO = &seo
		}
		out.PagePatch = &patch
	}
	if in.Visibility != nil {
		visibility, cloneErr := cloneResponsiveValueAllocated(*in.Visibility)
		if cloneErr != nil {
			return Command{}, cloneErr
		}
		out.Visibility = &visibility
	}
	if in.Effects != nil {
		out.Effects = make([]EffectConfig, len(in.Effects))
		for index := range in.Effects {
			out.Effects[index] = in.Effects[index]
			out.Effects[index].Options, err = cloneAnyMapAllocated(in.Effects[index].Options)
			if err != nil {
				return Command{}, err
			}
		}
	}
	if in.Document != nil {
		document, cloneErr := cloneDocumentAllocated(*in.Document)
		if cloneErr != nil {
			return Command{}, cloneErr
		}
		out.Document = &document
	}
	if in.Binding != nil {
		binding := *in.Binding
		out.Binding = &binding
	}
	out.NewIDs = cloneStringMap(in.NewIDs)
	out.NodeIDs = cloneSlice(in.NodeIDs)
	out.RemoveKeys = cloneSlice(in.RemoveKeys)
	out.Patch, err = cloneAnyMapAllocated(in.Patch)
	if err != nil {
		return Command{}, err
	}
	out.Props, err = cloneAnyMapAllocated(in.Props)
	if err != nil {
		return Command{}, err
	}
	out.Value, err = cloneReflectAllocated(reflect.ValueOf(in.Value))
	if err != nil {
		return Command{}, err
	}
	return out, nil
}

func cloneResponsiveMapAllocated(in map[string]ResponsiveValue) (map[string]ResponsiveValue, error) {
	if in == nil {
		return nil, nil
	}
	out := make(map[string]ResponsiveValue, len(in))
	for key, value := range in {
		copy, err := cloneResponsiveValueAllocated(value)
		if err != nil {
			return nil, err
		}
		out[key] = copy
	}
	return out, nil
}

func cloneResponsiveValue(in ResponsiveValue) (ResponsiveValue, error) {
	state := newClonePreflight()
	defer func() { runtime.KeepAlive(state) }()
	for _, value := range []any{in.Base, in.Tablet, in.Desktop} {
		if err := state.dynamic(reflect.ValueOf(value), rootClonePath("responsive value"), 0); err != nil {
			return ResponsiveValue{}, err
		}
	}
	if err := state.finalizeSlices(); err != nil {
		return ResponsiveValue{}, err
	}
	return cloneResponsiveValueAllocated(in)
}

func cloneResponsiveValueAllocated(in ResponsiveValue) (ResponsiveValue, error) {
	out := in
	var err error
	out.Base, err = cloneReflectAllocated(reflect.ValueOf(in.Base))
	if err != nil {
		return ResponsiveValue{}, err
	}
	if in.HasTablet() {
		out.Tablet, err = cloneReflectAllocated(reflect.ValueOf(in.Tablet))
		if err != nil {
			return ResponsiveValue{}, err
		}
	}
	if in.HasDesktop() {
		out.Desktop, err = cloneReflectAllocated(reflect.ValueOf(in.Desktop))
		if err != nil {
			return ResponsiveValue{}, err
		}
	}
	return out, nil
}

func cloneAnyMap(in map[string]any) (map[string]any, error) {
	if in == nil {
		return nil, nil
	}
	value, err := cloneJSONValue(in)
	if err != nil {
		return nil, err
	}
	return value.(map[string]any), nil
}

func cloneAnyMapAllocated(in map[string]any) (map[string]any, error) {
	if in == nil {
		return nil, nil
	}
	value, err := cloneReflectAllocated(reflect.ValueOf(in))
	if err != nil {
		return nil, err
	}
	return value.(map[string]any), nil
}

func cloneJSONValue(value any) (any, error) {
	state := newClonePreflight()
	defer func() { runtime.KeepAlive(state) }()
	if err := state.dynamic(reflect.ValueOf(value), rootClonePath("value"), 0); err != nil {
		return nil, err
	}
	if err := state.finalizeSlices(); err != nil {
		return nil, err
	}
	return cloneReflectAllocated(reflect.ValueOf(value))
}

func cloneReflectAllocated(value reflect.Value) (any, error) {
	if !value.IsValid() {
		return nil, nil
	}
	if value.Kind() == reflect.Interface {
		if value.IsNil() {
			return nil, nil
		}
		return cloneReflectAllocated(value.Elem())
	}
	switch value.Kind() {
	case reflect.String, reflect.Bool, reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
		reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Float32, reflect.Float64:
		return value.Interface(), nil
	case reflect.Map:
		if value.IsNil() {
			return reflect.Zero(value.Type()).Interface(), nil
		}
		out := reflect.MakeMapWithSize(value.Type(), value.Len())
		iterator := value.MapRange()
		for iterator.Next() {
			copy, err := cloneReflectAllocated(iterator.Value())
			if err != nil {
				return nil, err
			}
			converted, err := cloneAssignableValue(copy, value.Type().Elem())
			if err != nil {
				return nil, err
			}
			out.SetMapIndex(iterator.Key(), converted)
		}
		return out.Interface(), nil
	case reflect.Slice:
		if value.IsNil() {
			return reflect.Zero(value.Type()).Interface(), nil
		}
		out := reflect.MakeSlice(value.Type(), value.Len(), value.Len())
		for index := 0; index < value.Len(); index++ {
			copy, err := cloneReflectAllocated(value.Index(index))
			if err != nil {
				return nil, err
			}
			converted, err := cloneAssignableValue(copy, value.Type().Elem())
			if err != nil {
				return nil, err
			}
			out.Index(index).Set(converted)
		}
		return out.Interface(), nil
	case reflect.Array:
		out := reflect.New(value.Type()).Elem()
		for index := 0; index < value.Len(); index++ {
			copy, err := cloneReflectAllocated(value.Index(index))
			if err != nil {
				return nil, err
			}
			converted, err := cloneAssignableValue(copy, value.Type().Elem())
			if err != nil {
				return nil, err
			}
			out.Index(index).Set(converted)
		}
		return out.Interface(), nil
	default:
		return nil, fmt.Errorf("unsupported clone type %s", value.Type())
	}
}

func cloneAssignableValue(value any, target reflect.Type) (reflect.Value, error) {
	if value == nil {
		switch target.Kind() {
		case reflect.Interface, reflect.Map, reflect.Slice:
			return reflect.Zero(target), nil
		default:
			return reflect.Value{}, fmt.Errorf("nil cloned value is not assignable to %s", target)
		}
	}
	source := reflect.ValueOf(value)
	if source.Type().AssignableTo(target) {
		if target.Kind() == reflect.Interface && source.Type() != target {
			boxed := reflect.New(target).Elem()
			boxed.Set(source)
			return boxed, nil
		}
		return source, nil
	}
	if target.Kind() == reflect.Interface && source.Type().Implements(target) {
		boxed := reflect.New(target).Elem()
		boxed.Set(source)
		return boxed, nil
	}
	return reflect.Value{}, fmt.Errorf("cloned value %s is not assignable to %s", source.Type(), target)
}

func cloneSlice[T any](input []T) []T {
	if input == nil {
		return nil
	}
	out := make([]T, len(input))
	copy(out, input)
	return out
}

func cloneStringMap(input map[string]string) map[string]string {
	if input == nil {
		return nil
	}
	out := make(map[string]string, len(input))
	for key, value := range input {
		out[key] = value
	}
	return out
}
