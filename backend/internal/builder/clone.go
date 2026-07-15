package builder

import (
	"encoding/json"
	"fmt"
	"math"
	"reflect"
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
	path  string
}

type clonePreflight struct {
	nodes         map[*Node]string
	maps          map[cloneMapIdentity]string
	activeMaps    map[cloneMapIdentity]bool
	slices        []cloneSliceRange
	activeSlices  map[[2]uintptr]bool
	nodeCount     int
	dynamicValues int
}

func newClonePreflight() *clonePreflight {
	return &clonePreflight{
		nodes:        make(map[*Node]string),
		maps:         make(map[cloneMapIdentity]string),
		activeMaps:   make(map[cloneMapIdentity]bool),
		activeSlices: make(map[[2]uintptr]bool),
	}
}

// CloneDocument returns an independently owned, type-preserving clone. Node,
// map and overlapping slice identities may occur only once in the aggregate;
// cycles and aliasing therefore fail closed instead of becoming shared output.
func CloneDocument(input Document) (Document, error) {
	state := newClonePreflight()
	if err := state.document(input, "document"); err != nil {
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
	if err := state.consumeValues(len(input), "commands"); err != nil {
		return nil, err
	}
	if err := state.claimSlice(reflect.ValueOf(input), "commands"); err != nil {
		return nil, err
	}
	for index := range input {
		if err := state.command(input[index], fmt.Sprintf("commands[%d]", index)); err != nil {
			return nil, err
		}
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

func (state *clonePreflight) document(input Document, path string) error {
	for _, item := range []struct {
		value any
		path  string
	}{{input.AssetIDs, path + ".assetIds"}, {input.GlobalSettings.Breakpoints, path + ".globalSettings.breakpoints"}, {input.Pages, path + ".pages"}} {
		if err := state.consumeValues(reflect.ValueOf(item.value).Len(), item.path); err != nil {
			return err
		}
		if err := state.claimSlice(reflect.ValueOf(item.value), item.path); err != nil {
			return err
		}
	}
	if err := state.dynamic(reflect.ValueOf(input.DataSources), path+".dataSources", 0); err != nil {
		return err
	}
	stack := make([]struct {
		node *Node
		path string
	}, 0, len(input.Pages))
	for index := range input.Pages {
		stack = append(stack, struct {
			node *Node
			path string
		}{input.Pages[index].Root, fmt.Sprintf("%s.pages[%d].root", path, index)})
	}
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
			return fmt.Errorf("clone builder document exceeds node budget %d", MaxCloneNodes)
		}
		state.nodes[entry.node] = entry.path
		if err := state.nodeDynamic(entry.node, entry.path); err != nil {
			return err
		}
		for _, children := range entry.node.Children {
			for index := len(children) - 1; index >= 0; index-- {
				// Keep traversal paths constant-size for valid deep trees. Root-field
				// paths still identify aggregate aliases without O(depth^2) strings.
				stack = append(stack, struct {
					node *Node
					path string
				}{children[index], entry.path})
			}
		}
	}
	return nil
}

func (state *clonePreflight) nodeTree(node *Node, path string) error {
	return state.document(Document{Pages: []Page{{Root: node}}}, path)
}

func (state *clonePreflight) nodeDynamic(node *Node, path string) error {
	for _, item := range []struct {
		value any
		path  string
	}{{node.Styles, path + ".styles"}, {node.Responsive, path + ".responsive"}, {node.Bindings, path + ".bindings"}, {node.Children, path + ".children"}} {
		if err := state.consumeValues(reflect.ValueOf(item.value).Len(), item.path); err != nil {
			return err
		}
		if err := state.claimMap(reflect.ValueOf(item.value), item.path); err != nil {
			return err
		}
	}
	if err := state.consumeValues(len(node.Effects), path+".effects"); err != nil {
		return err
	}
	if err := state.claimSlice(reflect.ValueOf(node.Effects), path+".effects"); err != nil {
		return err
	}
	for slot, children := range node.Children {
		if err := state.consumeValues(len(children), fmt.Sprintf("%s.children[%q]", path, slot)); err != nil {
			return err
		}
		if err := state.claimSlice(reflect.ValueOf(children), fmt.Sprintf("%s.children[%q]", path, slot)); err != nil {
			return err
		}
	}
	values := []struct {
		value any
		path  string
	}{
		{node.Props, path + ".props"},
		{node.Visibility.Base, path + ".visibility.base"},
	}
	for key, responsive := range node.Styles {
		values = appendResponsiveValues(values, responsive, fmt.Sprintf("%s.styles[%q]", path, key))
	}
	for key, responsive := range node.Responsive {
		values = appendResponsiveValues(values, responsive, fmt.Sprintf("%s.responsive[%q]", path, key))
	}
	if node.Visibility.HasTablet() {
		values = append(values, struct {
			value any
			path  string
		}{node.Visibility.Tablet, path + ".visibility.tablet"})
	}
	if node.Visibility.HasDesktop() {
		values = append(values, struct {
			value any
			path  string
		}{node.Visibility.Desktop, path + ".visibility.desktop"})
	}
	for index := range node.Effects {
		values = append(values, struct {
			value any
			path  string
		}{node.Effects[index].Options, fmt.Sprintf("%s.effects[%d].options", path, index)})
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
	path  string
}, responsive ResponsiveValue, path string) []struct {
	value any
	path  string
} {
	values = append(values, struct {
		value any
		path  string
	}{responsive.Base, path + ".base"})
	if responsive.HasTablet() {
		values = append(values, struct {
			value any
			path  string
		}{responsive.Tablet, path + ".tablet"})
	}
	if responsive.HasDesktop() {
		values = append(values, struct {
			value any
			path  string
		}{responsive.Desktop, path + ".desktop"})
	}
	return values
}

func (state *clonePreflight) command(input Command, path string) error {
	if err := state.consumeValues(len(input.NewIDs), path+".newIds"); err != nil {
		return err
	}
	if err := state.claimMap(reflect.ValueOf(input.NewIDs), path+".newIds"); err != nil {
		return err
	}
	for _, item := range []struct {
		value any
		path  string
	}{{input.NodeIDs, path + ".nodeIds"}, {input.RemoveKeys, path + ".removeKeys"}} {
		if err := state.consumeValues(reflect.ValueOf(item.value).Len(), item.path); err != nil {
			return err
		}
		if err := state.claimSlice(reflect.ValueOf(item.value), item.path); err != nil {
			return err
		}
	}
	if err := state.nodeTree(input.Node, path+".node"); err != nil {
		return err
	}
	if err := state.nodeTree(input.Wrapper, path+".wrapper"); err != nil {
		return err
	}
	if input.Document != nil {
		if err := state.document(*input.Document, path+".document"); err != nil {
			return err
		}
	}
	for _, item := range []struct {
		value any
		path  string
	}{{input.Patch, path + ".patch"}, {input.Props, path + ".props"}, {input.Value, path + ".value"}} {
		if err := state.dynamic(reflect.ValueOf(item.value), item.path, 0); err != nil {
			return err
		}
	}
	return nil
}

func (state *clonePreflight) dynamic(value reflect.Value, path string, depth int) error {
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
		if value.IsNil() {
			return nil
		}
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
			entryPath := fmt.Sprintf("%s[%q]", path, iterator.Key().String())
			if err := state.dynamic(iterator.Value(), entryPath, depth+1); err != nil {
				return err
			}
		}
		return nil
	case reflect.Slice:
		if value.IsNil() {
			return nil
		}
		rangeIdentity := sliceRangeIdentity(value)
		if state.activeSlices[rangeIdentity] {
			return fmt.Errorf("clone dynamic value at %s contains a reference cycle", path)
		}
		if err := state.claimSlice(value, path); err != nil {
			return err
		}
		if rangeIdentity != [2]uintptr{} {
			state.activeSlices[rangeIdentity] = true
			defer delete(state.activeSlices, rangeIdentity)
		}
		for index := 0; index < value.Len(); index++ {
			if err := state.dynamic(value.Index(index), fmt.Sprintf("%s[%d]", path, index), depth+1); err != nil {
				return err
			}
		}
		return nil
	case reflect.Array:
		for index := 0; index < value.Len(); index++ {
			if err := state.dynamic(value.Index(index), fmt.Sprintf("%s[%d]", path, index), depth+1); err != nil {
				return err
			}
		}
		return nil
	default:
		return fmt.Errorf("clone dynamic value at %s has unsupported type %s", path, value.Type())
	}
}

func (state *clonePreflight) consumeValues(count int, path string) error {
	if count < 0 || state.dynamicValues > MaxCloneDynamicValues-count {
		return fmt.Errorf("clone value at %s exceeds value budget %d", path, MaxCloneDynamicValues)
	}
	state.dynamicValues += count
	return nil
}

func (state *clonePreflight) claimMap(value reflect.Value, path string) error {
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

func (state *clonePreflight) claimSlice(value reflect.Value, path string) error {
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
	for _, existing := range state.slices {
		if start < existing.end && existing.start < end {
			return fmt.Errorf("clone dynamic slice at %s has backing range overlap with %s", path, existing.path)
		}
	}
	state.slices = append(state.slices, cloneSliceRange{start: start, end: end, path: path})
	return nil
}

func sliceRangeIdentity(value reflect.Value) [2]uintptr {
	elementSize := value.Type().Elem().Size()
	if value.Cap() == 0 || elementSize == 0 {
		return [2]uintptr{}
	}
	start := value.Pointer()
	if start == 0 || uintptr(value.Cap()) > ^uintptr(0)/elementSize {
		return [2]uintptr{}
	}
	return [2]uintptr{start, start + uintptr(value.Cap())*elementSize}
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
	if err := state.nodeTree(root, "node"); err != nil {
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
	out.Node, err = cloneNodeTreeAllocated(in.Node)
	if err != nil {
		return Command{}, err
	}
	out.Wrapper, err = cloneNodeTreeAllocated(in.Wrapper)
	if err != nil {
		return Command{}, err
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
	for _, value := range []any{in.Base, in.Tablet, in.Desktop} {
		if err := state.dynamic(reflect.ValueOf(value), "responsive value", 0); err != nil {
			return ResponsiveValue{}, err
		}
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
	if err := state.dynamic(reflect.ValueOf(value), "value", 0); err != nil {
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
