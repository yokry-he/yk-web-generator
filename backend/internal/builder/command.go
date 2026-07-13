package builder

import (
	"fmt"
	"reflect"
	"strings"
)

type nodeLocation struct {
	node, parent *Node
	slot         string
	index, page  int
}

func locate(doc *Document, id string) (nodeLocation, bool) {
	for pi := range doc.Pages {
		root := doc.Pages[pi].Root
		stack := []nodeLocation{{node: root, page: pi, index: -1}}
		for len(stack) > 0 {
			l := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			if l.node == nil {
				continue
			}
			if l.node.ID == id {
				return l, true
			}
			for slot, cs := range l.node.Children {
				for i := len(cs) - 1; i >= 0; i-- {
					stack = append(stack, nodeLocation{node: cs[i], parent: l.node, slot: slot, index: i, page: pi})
				}
			}
		}
	}
	return nodeLocation{}, false
}
func validInput(doc Document, r *Registry, label string) error {
	if es := ValidateDocument(doc, r); len(es) > 0 {
		return fmt.Errorf("%s is invalid (%s at %s): %s", label, es[0].Code, es[0].Path, es[0].Message)
	}
	return nil
}
func insertionIndex(i, n int) error {
	if i < 0 || i > maxSafeInteger || i > n {
		return fmt.Errorf("index %d is outside the insertion range 0..%d", i, n)
	}
	return nil
}
func removeAt(l nodeLocation) error {
	if l.parent == nil {
		return fmt.Errorf("cannot remove a page root node")
	}
	cs := l.parent.Children[l.slot]
	l.parent.Children[l.slot] = append(cs[:l.index], cs[l.index+1:]...)
	return nil
}
func insertAt(doc *Document, parentID, slot string, index int, n *Node) error {
	p, ok := locate(doc, parentID)
	if !ok {
		return fmt.Errorf("builder node %s does not exist", parentID)
	}
	cs, ok := p.node.Children[slot]
	if !ok {
		return fmt.Errorf("slot %s.%s does not exist", p.node.ComponentType, slot)
	}
	if err := insertionIndex(index, len(cs)); err != nil {
		return err
	}
	cs = append(cs, nil)
	copy(cs[index+1:], cs[index:])
	cs[index] = n
	p.node.Children[slot] = cs
	return nil
}
func collectIDs(root *Node) []string {
	out := []string{}
	stack := []*Node{root}
	for len(stack) > 0 {
		n := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		out = append(out, n.ID)
		for _, cs := range n.Children {
			for i := len(cs) - 1; i >= 0; i-- {
				stack = append(stack, cs[i])
			}
		}
	}
	return out
}

// ApplyCommand executes against an independently owned clone and validates both
// boundaries. Failure is atomic: neither the input nor command-owned maps are
// exposed. Ordinary operations return compact inverses; only RestoreSnapshot
// intentionally carries a complete document.
func ApplyCommand(input Document, r *Registry, c Command) (Document, Command, error) {
	if err := validInput(input, r, "input builder document"); err != nil {
		return Document{}, Command{}, err
	}
	doc, err := cloneDocument(input)
	if err != nil {
		return Document{}, Command{}, err
	}
	var inv Command
	switch c.Type {
	case CommandInsertNode:
		if c.Node == nil {
			return Document{}, Command{}, fmt.Errorf("InsertNode requires node")
		}
		n, err := cloneNodeTree(c.Node)
		if err != nil {
			return Document{}, Command{}, err
		}
		if err = insertAt(&doc, c.ParentID, c.Slot, c.Index, n); err != nil {
			return Document{}, Command{}, err
		}
		inv = Command{Type: CommandRemoveNode, NodeID: n.ID}
	case CommandRemoveNode:
		l, ok := locate(&doc, c.NodeID)
		if !ok {
			return Document{}, Command{}, fmt.Errorf("builder node %s does not exist", c.NodeID)
		}
		if l.parent == nil {
			return Document{}, Command{}, fmt.Errorf("cannot remove a page root node")
		}
		saved, err := cloneNodeTree(l.node)
		if err != nil {
			return Document{}, Command{}, err
		}
		inv = Command{Type: CommandInsertNode, ParentID: l.parent.ID, Slot: l.slot, Index: l.index, Node: saved}
		if err = removeAt(l); err != nil {
			return Document{}, Command{}, err
		}
	case CommandMoveNode:
		l, ok := locate(&doc, c.NodeID)
		if !ok {
			return Document{}, Command{}, fmt.Errorf("builder node %s does not exist", c.NodeID)
		}
		if l.parent == nil {
			return Document{}, Command{}, fmt.Errorf("cannot move a page root node")
		}
		origParent, origSlot, origIndex := l.parent.ID, l.slot, l.index
		n := l.node
		if err = removeAt(l); err != nil {
			return Document{}, Command{}, err
		}
		if err = insertAt(&doc, c.ParentID, c.Slot, c.Index, n); err != nil {
			return Document{}, Command{}, err
		}
		inv = Command{Type: CommandMoveNode, NodeID: c.NodeID, ParentID: origParent, Slot: origSlot, Index: origIndex}
	case CommandDuplicateNode:
		l, ok := locate(&doc, c.NodeID)
		if !ok {
			return Document{}, Command{}, fmt.Errorf("builder node %s does not exist", c.NodeID)
		}
		if l.parent == nil {
			return Document{}, Command{}, fmt.Errorf("cannot duplicate a page root node")
		}
		ids := collectIDs(l.node)
		if len(c.NewIDs) != len(ids) {
			return Document{}, Command{}, fmt.Errorf("DuplicateNode newIds must map every source subtree ID exactly once")
		}
		targets := map[string]bool{}
		for _, id := range ids {
			v, ok := c.NewIDs[id]
			if !ok || strings.TrimSpace(v) == "" || targets[v] {
				return Document{}, Command{}, fmt.Errorf("DuplicateNode newIds must map every source subtree ID exactly once with unique non-empty values")
			}
			if _, exists := locate(&doc, v); exists {
				return Document{}, Command{}, fmt.Errorf("DuplicateNode newIds conflict with an existing document node")
			}
			targets[v] = true
		}
		dup, err := cloneNodeTree(l.node)
		if err != nil {
			return Document{}, Command{}, err
		}
		stack := []*Node{dup}
		for len(stack) > 0 {
			n := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			n.ID = c.NewIDs[n.ID]
			for _, cs := range n.Children {
				stack = append(stack, cs...)
			}
		}
		if err = insertAt(&doc, l.parent.ID, l.slot, l.index+1, dup); err != nil {
			return Document{}, Command{}, err
		}
		inv = Command{Type: CommandRemoveNode, NodeID: dup.ID}
	case CommandWrapNodes:
		if len(c.NodeIDs) == 0 {
			return Document{}, Command{}, fmt.Errorf("WrapNodes requires one or more unique node IDs")
		}
		seen := map[string]bool{}
		for _, id := range c.NodeIDs {
			if seen[id] {
				return Document{}, Command{}, fmt.Errorf("WrapNodes requires one or more unique node IDs")
			}
			seen[id] = true
		}
		p, ok := locate(&doc, c.ParentID)
		if !ok {
			return Document{}, Command{}, fmt.Errorf("builder node %s does not exist", c.ParentID)
		}
		siblings, ok := p.node.Children[c.Slot]
		if !ok {
			return Document{}, Command{}, fmt.Errorf("slot %s.%s does not exist", p.node.ComponentType, c.Slot)
		}
		start := -1
		for i, n := range siblings {
			if n.ID == c.NodeIDs[0] {
				start = i
				break
			}
		}
		if start < 0 || start+len(c.NodeIDs) > len(siblings) {
			return Document{}, Command{}, fmt.Errorf("WrapNodes nodes must be contiguous siblings in the requested order")
		}
		for i, id := range c.NodeIDs {
			if siblings[start+i].ID != id {
				return Document{}, Command{}, fmt.Errorf("WrapNodes nodes must be contiguous siblings in the requested order")
			}
		}
		remaining := append([]*Node{}, siblings[:start]...)
		remaining = append(remaining, siblings[start+len(c.NodeIDs):]...)
		if err = insertionIndex(c.Index, len(remaining)); err != nil {
			return Document{}, Command{}, err
		}
		if c.Wrapper == nil {
			return Document{}, Command{}, fmt.Errorf("WrapNodes requires wrapper")
		}
		w, err := cloneNodeTree(c.Wrapper)
		if err != nil {
			return Document{}, Command{}, err
		}
		def, ok := w.Children["default"]
		if !ok || len(def) > 0 {
			return Document{}, Command{}, fmt.Errorf("WrapNodes wrapper must provide an empty default slot and no existing children")
		}
		for _, cs := range w.Children {
			if len(cs) > 0 {
				return Document{}, Command{}, fmt.Errorf("WrapNodes wrapper must provide an empty default slot and no existing children")
			}
		}
		w.Children["default"] = append([]*Node(nil), siblings[start:start+len(c.NodeIDs)]...)
		remaining = append(remaining, nil)
		copy(remaining[c.Index+1:], remaining[c.Index:])
		remaining[c.Index] = w
		p.node.Children[c.Slot] = remaining
		inv = Command{Type: CommandUnwrapNodes, WrapperID: w.ID, ParentID: c.ParentID, Slot: c.Slot, WrapperIndex: c.Index, StartIndex: start, NodeIDs: append([]string(nil), c.NodeIDs...), WrapperComponentType: w.ComponentType, WrapperComponentVersion: w.ComponentVersion}
	case CommandUnwrapNodes:
		p, ok := locate(&doc, c.ParentID)
		if !ok {
			return Document{}, Command{}, fmt.Errorf("builder node %s does not exist", c.ParentID)
		}
		siblings, ok := p.node.Children[c.Slot]
		if !ok || c.WrapperIndex < 0 || c.WrapperIndex >= len(siblings) {
			return Document{}, Command{}, fmt.Errorf("UnwrapNodes wrapper is not at the expected position")
		}
		w := siblings[c.WrapperIndex]
		if w.ID != c.WrapperID || w.ComponentType != c.WrapperComponentType || w.ComponentVersion != c.WrapperComponentVersion {
			return Document{}, Command{}, fmt.Errorf("UnwrapNodes wrapper identity does not match the expected position and type")
		}
		wrapped, ok := w.Children["default"]
		if !ok || len(wrapped) != len(c.NodeIDs) {
			return Document{}, Command{}, fmt.Errorf("UnwrapNodes wrapped children no longer match the original nodes")
		}
		for i, n := range wrapped {
			if n.ID != c.NodeIDs[i] {
				return Document{}, Command{}, fmt.Errorf("UnwrapNodes wrapped children no longer match the original nodes")
			}
		}
		remaining := append([]*Node{}, siblings[:c.WrapperIndex]...)
		remaining = append(remaining, siblings[c.WrapperIndex+1:]...)
		if err = insertionIndex(c.StartIndex, len(remaining)); err != nil {
			return Document{}, Command{}, err
		}
		tail := append([]*Node{}, remaining[c.StartIndex:]...)
		remaining = append(remaining[:c.StartIndex], wrapped...)
		remaining = append(remaining, tail...)
		p.node.Children[c.Slot] = remaining
		template, err := cloneNodeTree(w)
		if err != nil {
			return Document{}, Command{}, err
		}
		template.Children["default"] = []*Node{}
		inv = Command{Type: CommandWrapNodes, NodeIDs: append([]string(nil), c.NodeIDs...), ParentID: c.ParentID, Slot: c.Slot, Index: c.WrapperIndex, Wrapper: template}
	case CommandUpdateProps, CommandRestoreProps:
		l, ok := locate(&doc, c.NodeID)
		if !ok {
			return Document{}, Command{}, fmt.Errorf("builder node %s does not exist", c.NodeID)
		}
		old, err := cloneAnyMap(l.node.Props)
		if err != nil {
			return Document{}, Command{}, err
		}
		inv = Command{Type: CommandRestoreProps, NodeID: c.NodeID, Props: old}
		if c.Type == CommandRestoreProps {
			l.node.Props, err = cloneAnyMap(c.Props)
		} else {
			if l.node.Props == nil {
				l.node.Props = map[string]any{}
			}
			for k, v := range c.Patch {
				cv, e := cloneJSONValue(v)
				if e != nil {
					return Document{}, Command{}, e
				}
				l.node.Props[k] = cv
			}
			seen := map[string]struct{}{}
			for _, key := range c.RemoveKeys {
				if key == "" {
					return Document{}, Command{}, fmt.Errorf("UpdateProps removeKeys must contain non-empty strings")
				}
				if _, ok := seen[key]; ok {
					return Document{}, Command{}, fmt.Errorf("UpdateProps removeKeys must be unique")
				}
				seen[key] = struct{}{}
				if _, ok := c.Patch[key]; ok {
					return Document{}, Command{}, fmt.Errorf("UpdateProps patch and removeKeys must not overlap")
				}
				delete(l.node.Props, key)
			}
		}
		if err != nil {
			return Document{}, Command{}, err
		}
	case CommandUpdateResponsiveValue:
		l, ok := locate(&doc, c.NodeID)
		if !ok {
			return Document{}, Command{}, fmt.Errorf("builder node %s does not exist", c.NodeID)
		}
		old, exists := l.node.Responsive[c.Property]
		oldOwned, e := cloneResponsiveValue(old)
		if e != nil {
			return Document{}, Command{}, e
		}
		inv = Command{Type: CommandRestoreResponsiveProperty, NodeID: c.NodeID, Property: c.Property, Existed: exists, Value: oldOwned, containerWasNil: l.node.Responsive == nil}
		v := old
		cv, e := cloneJSONValue(c.Value)
		if e != nil {
			return Document{}, Command{}, e
		}
		if e = v.Set(c.Breakpoint, cv); e != nil {
			return Document{}, Command{}, e
		}
		if l.node.Responsive == nil {
			l.node.Responsive = map[string]ResponsiveValue{}
		}
		l.node.Responsive[c.Property] = v
	case CommandRestoreResponsiveProperty:
		l, ok := locate(&doc, c.NodeID)
		if !ok {
			return Document{}, Command{}, fmt.Errorf("builder node %s does not exist", c.NodeID)
		}
		old, exists := l.node.Responsive[c.Property]
		oldOwned, e := cloneResponsiveValue(old)
		if e != nil {
			return Document{}, Command{}, e
		}
		inv = Command{Type: CommandRestoreResponsiveProperty, NodeID: c.NodeID, Property: c.Property, Existed: exists, Value: oldOwned, containerWasNil: l.node.Responsive == nil}
		if !c.Existed {
			delete(l.node.Responsive, c.Property)
			if c.containerWasNil {
				l.node.Responsive = nil
			}
		} else {
			v, e := responsiveValueFromAny(c.Value)
			if e != nil {
				return Document{}, Command{}, e
			}
			v, e = cloneResponsiveValue(v)
			if e != nil {
				return Document{}, Command{}, e
			}
			if l.node.Responsive == nil {
				l.node.Responsive = map[string]ResponsiveValue{}
			}
			l.node.Responsive[c.Property] = v
		}
	case CommandBindDataSource:
		l, ok := locate(&doc, c.NodeID)
		if !ok {
			return Document{}, Command{}, fmt.Errorf("builder node %s does not exist", c.NodeID)
		}
		old, exists := l.node.Bindings[c.Property]
		inv = Command{Type: CommandRestoreBindingProperty, NodeID: c.NodeID, Property: c.Property, Existed: exists, Value: old, containerWasNil: l.node.Bindings == nil}
		if c.Binding == nil {
			delete(l.node.Bindings, c.Property)
		} else {
			if l.node.Bindings == nil {
				l.node.Bindings = map[string]DataBinding{}
			}
			l.node.Bindings[c.Property] = *c.Binding
		}
	case CommandRestoreBindingProperty:
		l, ok := locate(&doc, c.NodeID)
		if !ok {
			return Document{}, Command{}, fmt.Errorf("builder node %s does not exist", c.NodeID)
		}
		old, exists := l.node.Bindings[c.Property]
		inv = Command{Type: CommandRestoreBindingProperty, NodeID: c.NodeID, Property: c.Property, Existed: exists, Value: old, containerWasNil: l.node.Bindings == nil}
		if !c.Existed {
			delete(l.node.Bindings, c.Property)
			if c.containerWasNil {
				l.node.Bindings = nil
			}
		} else {
			v, e := dataBindingFromAny(c.Value)
			if e != nil {
				return Document{}, Command{}, e
			}
			if l.node.Bindings == nil {
				l.node.Bindings = map[string]DataBinding{}
			}
			l.node.Bindings[c.Property] = v
		}
	case CommandApplyTheme:
		if strings.TrimSpace(c.ThemeID) == "" {
			return Document{}, Command{}, fmt.Errorf("theme ID must be a non-empty string")
		}
		inv = Command{Type: CommandApplyTheme, ThemeID: doc.GlobalSettings.DefaultThemeID}
		doc.GlobalSettings.DefaultThemeID = c.ThemeID
	case CommandRestoreSnapshot:
		if c.Document == nil {
			return Document{}, Command{}, fmt.Errorf("RestoreSnapshot requires document")
		}
		snapshot, err := cloneDocument(*c.Document)
		if err != nil {
			return Document{}, Command{}, err
		}
		old, err := cloneDocument(input)
		if err != nil {
			return Document{}, Command{}, err
		}
		doc = snapshot
		inv = Command{Type: CommandRestoreSnapshot, Document: &old}
	default:
		return Document{}, Command{}, fmt.Errorf("unsupported builder command %q", c.Type)
	}
	if err := validInput(doc, r, "command result"); err != nil {
		return Document{}, Command{}, err
	}
	return doc, inv, nil
}

func cloneDocument(in Document) (Document, error) {
	out := in
	out.AssetIDs = make([]string, len(in.AssetIDs))
	copy(out.AssetIDs, in.AssetIDs)
	out.GlobalSettings.Breakpoints = make([]BreakpointDefinition, len(in.GlobalSettings.Breakpoints))
	copy(out.GlobalSettings.Breakpoints, in.GlobalSettings.Breakpoints)
	var err error
	out.DataSources, err = cloneAnyMap(in.DataSources)
	if err != nil {
		return Document{}, err
	}
	out.Pages = make([]Page, len(in.Pages))
	copy(out.Pages, in.Pages)
	for i := range out.Pages {
		out.Pages[i].Root, err = cloneNodeTree(in.Pages[i].Root)
		if err != nil {
			return Document{}, err
		}
	}
	return out, nil
}
func cloneNodeTree(root *Node) (*Node, error) {
	if root == nil {
		return nil, nil
	}
	copies := map[*Node]*Node{root: {}}
	pending := []*Node{root}
	for len(pending) > 0 {
		s := pending[len(pending)-1]
		pending = pending[:len(pending)-1]
		d := copies[s]
		*d = *s
		var err error
		d.Props, err = cloneAnyMap(s.Props)
		if err != nil {
			return nil, err
		}
		d.Styles, err = cloneResponsiveMap(s.Styles)
		if err != nil {
			return nil, err
		}
		d.Responsive, err = cloneResponsiveMap(s.Responsive)
		if err != nil {
			return nil, err
		}
		d.Visibility, err = cloneResponsiveValue(s.Visibility)
		if err != nil {
			return nil, err
		}
		d.Effects = make([]EffectConfig, len(s.Effects))
		copy(d.Effects, s.Effects)
		for i := range d.Effects {
			d.Effects[i].Options, err = cloneAnyMap(s.Effects[i].Options)
			if err != nil {
				return nil, err
			}
		}
		if s.Bindings == nil {
			d.Bindings = nil
		} else {
			d.Bindings = map[string]DataBinding{}
			for k, v := range s.Bindings {
				d.Bindings[k] = v
			}
		}
		d.Children = map[string][]*Node{}
		for slot, cs := range s.Children {
			next := make([]*Node, len(cs))
			for i, ch := range cs {
				if ch == nil {
					continue
				}
				cc, ok := copies[ch]
				if ok {
					return nil, fmt.Errorf("builder node tree contains a cycle or shared node reference")
				} else {
					cc = &Node{}
					copies[ch] = cc
					pending = append(pending, ch)
				}
				next[i] = cc
			}
			d.Children[slot] = next
		}
	}
	return copies[root], nil
}
func cloneResponsiveMap(in map[string]ResponsiveValue) (map[string]ResponsiveValue, error) {
	if in == nil {
		return nil, nil
	}
	out := map[string]ResponsiveValue{}
	for k, v := range in {
		copy, err := cloneResponsiveValue(v)
		if err != nil {
			return nil, err
		}
		out[k] = copy
	}
	return out, nil
}
func cloneResponsiveValue(v ResponsiveValue) (ResponsiveValue, error) {
	var err error
	v.Base, err = cloneJSONValue(v.Base)
	if err != nil {
		return ResponsiveValue{}, err
	}
	if v.HasTablet() {
		v.Tablet, err = cloneJSONValue(v.Tablet)
		if err != nil {
			return ResponsiveValue{}, err
		}
	}
	if v.HasDesktop() {
		v.Desktop, err = cloneJSONValue(v.Desktop)
		if err != nil {
			return ResponsiveValue{}, err
		}
	}
	return v, nil
}
func cloneAnyMap(in map[string]any) (map[string]any, error) {
	if in == nil {
		return nil, nil
	}
	v, err := cloneJSONValue(in)
	if err != nil {
		return nil, err
	}
	return v.(map[string]any), nil
}
func cloneJSONValue(v any) (any, error) { return cloneReflect(reflect.ValueOf(v), map[visit]bool{}) }

type visit struct {
	typ reflect.Type
	ptr uintptr
}

func cloneReflect(v reflect.Value, active map[visit]bool) (any, error) {
	if !v.IsValid() {
		return nil, nil
	}
	switch v.Kind() {
	case reflect.Interface:
		if v.IsNil() {
			return nil, nil
		}
		return cloneReflect(v.Elem(), active)
	case reflect.String, reflect.Bool:
		return v.Interface(), nil
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		return v.Interface(), nil
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		return v.Interface(), nil
	case reflect.Float32, reflect.Float64:
		return v.Interface(), nil
	case reflect.Map:
		if v.IsNil() {
			return reflect.Zero(v.Type()).Interface(), nil
		}
		k := visit{v.Type(), v.Pointer()}
		if active[k] {
			return nil, fmt.Errorf("JSON-compatible value contains a reference cycle")
		}
		active[k] = true
		defer delete(active, k)
		if v.Type().Key().Kind() != reflect.String {
			return nil, fmt.Errorf("unsupported map key type %s", v.Type().Key())
		}
		out := reflect.MakeMapWithSize(v.Type(), v.Len())
		it := v.MapRange()
		for it.Next() {
			c, e := cloneReflect(it.Value(), active)
			if e != nil {
				return nil, e
			}
			cv, e := cloneAssignableValue(c, v.Type().Elem())
			if e != nil {
				return nil, e
			}
			out.SetMapIndex(it.Key(), cv)
		}
		return out.Interface(), nil
	case reflect.Slice:
		if v.IsNil() {
			return reflect.Zero(v.Type()).Interface(), nil
		}
		k := visit{v.Type(), v.Pointer()}
		if active[k] {
			return nil, fmt.Errorf("JSON-compatible value contains a reference cycle")
		}
		active[k] = true
		defer delete(active, k)
		out := reflect.MakeSlice(v.Type(), v.Len(), v.Len())
		for i := 0; i < v.Len(); i++ {
			c, e := cloneReflect(v.Index(i), active)
			if e != nil {
				return nil, e
			}
			cv, e := cloneAssignableValue(c, v.Type().Elem())
			if e != nil {
				return nil, e
			}
			out.Index(i).Set(cv)
		}
		return out.Interface(), nil
	case reflect.Array:
		out := reflect.New(v.Type()).Elem()
		for i := 0; i < v.Len(); i++ {
			c, e := cloneReflect(v.Index(i), active)
			if e != nil {
				return nil, e
			}
			cv, e := cloneAssignableValue(c, v.Type().Elem())
			if e != nil {
				return nil, e
			}
			out.Index(i).Set(cv)
		}
		return out.Interface(), nil
	case reflect.Ptr:
		return nil, fmt.Errorf("unsupported JSON-compatible pointer value %s", v.Type())
	default:
		return nil, fmt.Errorf("unsupported JSON-compatible value type %s", v.Type())
	}
}

func cloneAssignableValue(value any, target reflect.Type) (reflect.Value, error) {
	if value == nil {
		switch target.Kind() {
		case reflect.Interface, reflect.Map, reflect.Slice, reflect.Ptr, reflect.Func, reflect.Chan:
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
	if source.Type().ConvertibleTo(target) {
		return source.Convert(target), nil
	}
	return reflect.Value{}, fmt.Errorf("cloned value %s is not assignable or convertible to %s", source.Type(), target)
}

func responsiveValueFromAny(raw any) (ResponsiveValue, error) {
	if v, ok := raw.(ResponsiveValue); ok {
		return cloneResponsiveValue(v)
	}
	m, ok := raw.(map[string]any)
	if !ok {
		return ResponsiveValue{}, fmt.Errorf("RestoreResponsiveProperty requires ResponsiveValue")
	}
	base, ok := m["base"]
	if !ok {
		return ResponsiveValue{}, fmt.Errorf("RestoreResponsiveProperty value requires base")
	}
	base, err := cloneJSONValue(base)
	if err != nil {
		return ResponsiveValue{}, err
	}
	v := ResponsiveValue{Base: base}
	if x, ok := m["tablet"]; ok {
		x, err = cloneJSONValue(x)
		if err != nil {
			return ResponsiveValue{}, err
		}
		_ = v.Set(BreakpointTablet, x)
	}
	if x, ok := m["desktop"]; ok {
		x, err = cloneJSONValue(x)
		if err != nil {
			return ResponsiveValue{}, err
		}
		_ = v.Set(BreakpointDesktop, x)
	}
	return v, nil
}
func dataBindingFromAny(raw any) (DataBinding, error) {
	if v, ok := raw.(DataBinding); ok {
		return v, nil
	}
	m, ok := raw.(map[string]any)
	if !ok {
		return DataBinding{}, fmt.Errorf("RestoreBindingProperty requires DataBinding")
	}
	source, sok := m["sourceId"].(string)
	path, pok := m["path"].(string)
	if !sok || !pok {
		return DataBinding{}, fmt.Errorf("RestoreBindingProperty requires string sourceId and path")
	}
	return DataBinding{SourceID: source, Path: path}, nil
}
