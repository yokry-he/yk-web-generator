package builder

import (
	"encoding/json"
	"fmt"
	"math"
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

func pagePosition(doc *Document, pageID string) (int, error) {
	for index := range doc.Pages {
		if doc.Pages[index].ID == pageID {
			return index, nil
		}
	}
	return -1, fmt.Errorf("builder page %s does not exist", pageID)
}

func normalizePageSortOrders(pages []Page) {
	for index := range pages {
		pages[index].SortOrder = index
	}
}

func hasNormalizedPageSortOrders(doc Document) bool {
	for index := range doc.Pages {
		if doc.Pages[index].SortOrder != index {
			return false
		}
	}
	return true
}

func clonePage(page Page) (Page, error) {
	root, err := cloneNodeTree(page.Root)
	if err != nil {
		return Page{}, err
	}
	page.Root = root
	return page, nil
}

func cloneEffects(effects []EffectConfig) ([]EffectConfig, error) {
	out := make([]EffectConfig, len(effects))
	for index, effect := range effects {
		options, err := cloneAnyMap(effect.Options)
		if err != nil {
			return nil, fmt.Errorf("UpdateEffects effects[%d]: %w", index, err)
		}
		out[index] = effect
		out[index].Options = options
	}
	return out, nil
}

func validateEffects(effects []EffectConfig) error {
	if effects == nil {
		return fmt.Errorf("UpdateEffects effects must be an array")
	}
	for index, effect := range effects {
		if effect.Intensity != "low" && effect.Intensity != "medium" && effect.Intensity != "high" {
			return fmt.Errorf("UpdateEffects effects[%d].intensity is invalid", index)
		}
		if effect.Options == nil {
			return fmt.Errorf("UpdateEffects effects[%d].options must be an object", index)
		}
		for key, option := range effect.Options {
			if number, ok := option.(json.Number); ok {
				value, err := number.Float64()
				if err != nil || math.IsNaN(value) || math.IsInf(value, 0) {
					return fmt.Errorf("UpdateEffects effects[%d].options.%s must be a finite scalar", index, key)
				}
				continue
			}
			if option == nil {
				return fmt.Errorf("UpdateEffects effects[%d].options.%s must be a finite scalar", index, key)
			}
			value := reflect.ValueOf(option)
			switch value.Kind() {
			case reflect.String, reflect.Bool, reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64, reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
			case reflect.Float32, reflect.Float64:
				float := value.Float()
				if math.IsNaN(float) || math.IsInf(float, 0) {
					return fmt.Errorf("UpdateEffects effects[%d].options.%s must be a finite scalar", index, key)
				}
			default:
				return fmt.Errorf("UpdateEffects effects[%d].options.%s must be a finite scalar", index, key)
			}
		}
	}
	return nil
}

func validateBooleanVisibility(value ResponsiveValue) error {
	if _, ok := value.Base.(bool); !ok {
		return fmt.Errorf("UpdateVisibility visibility.base must be a boolean")
	}
	if value.HasTablet() {
		if _, ok := value.Tablet.(bool); !ok {
			return fmt.Errorf("UpdateVisibility visibility.tablet must be a boolean")
		}
	}
	if value.HasDesktop() {
		if _, ok := value.Desktop.(bool); !ok {
			return fmt.Errorf("UpdateVisibility visibility.desktop must be a boolean")
		}
	}
	return nil
}

// ApplyCommand executes against an independently owned clone and validates both
// boundaries. Failure is atomic: neither the input nor command-owned maps are
// exposed. Ordinary operations return compact inverses. RestoreSnapshot is
// also a narrow fallback for page commands when legacy, non-normalized page
// sort orders must be restored losslessly after normalizing the result.
func ApplyCommand(input Document, r *Registry, c Command) (Document, Command, error) {
	if err := validInput(input, r, "input builder document"); err != nil {
		return Document{}, Command{}, err
	}
	doc, err := cloneDocument(input)
	if err != nil {
		return Document{}, Command{}, err
	}
	var inv Command
	pageSortOrdersWereNormalized := hasNormalizedPageSortOrders(input)
	switch c.Type {
	case CommandSaveProjectComponent:
		if err := saveProjectComponent(&doc, c); err != nil {
			return Document{}, Command{}, err
		}
		old, err := CloneDocument(input)
		if err != nil {
			return Document{}, Command{}, err
		}
		inv = Command{Type: CommandRestoreSnapshot, Document: &old}
	case CommandAddPage:
		if c.Page == nil {
			return Document{}, Command{}, fmt.Errorf("AddPage requires page")
		}
		if err = insertionIndex(c.Page.SortOrder, len(doc.Pages)); err != nil {
			return Document{}, Command{}, err
		}
		page, cloneErr := clonePage(*c.Page)
		if cloneErr != nil {
			return Document{}, Command{}, cloneErr
		}
		doc.Pages = append(doc.Pages, Page{})
		copy(doc.Pages[page.SortOrder+1:], doc.Pages[page.SortOrder:])
		doc.Pages[page.SortOrder] = page
		normalizePageSortOrders(doc.Pages)
		inv = Command{Type: CommandRemovePage, PageID: page.ID}
	case CommandUpdatePage:
		if c.PagePatch == nil || c.PagePatch.Title == nil && c.PagePatch.RoutePath == nil && c.PagePatch.SEO == nil {
			return Document{}, Command{}, fmt.Errorf("UpdatePage patch requires at least one field")
		}
		index, findErr := pagePosition(&doc, c.PageID)
		if findErr != nil {
			return Document{}, Command{}, findErr
		}
		page := &doc.Pages[index]
		if page.RoutePath == "/" && c.PagePatch.RoutePath != nil && *c.PagePatch.RoutePath != "/" {
			return Document{}, Command{}, fmt.Errorf("cannot move the home page away from route /")
		}
		if page.RoutePath != "/" && c.PagePatch.RoutePath != nil && *c.PagePatch.RoutePath == "/" {
			return Document{}, Command{}, fmt.Errorf("cannot replace the existing home page route")
		}
		oldTitle, oldRoute, oldSEO := page.Title, page.RoutePath, page.SEO
		inv = Command{Type: CommandUpdatePage, PageID: c.PageID, PagePatch: &PagePatch{Title: &oldTitle, RoutePath: &oldRoute, SEO: &oldSEO}}
		if c.PagePatch.Title != nil {
			page.Title = *c.PagePatch.Title
		}
		if c.PagePatch.RoutePath != nil {
			page.RoutePath = *c.PagePatch.RoutePath
		}
		if c.PagePatch.SEO != nil {
			page.SEO = *c.PagePatch.SEO
		}
		normalizePageSortOrders(doc.Pages)
	case CommandMovePage:
		from, findErr := pagePosition(&doc, c.PageID)
		if findErr != nil {
			return Document{}, Command{}, findErr
		}
		if c.Index < 0 || c.Index > maxSafeInteger || c.Index >= len(doc.Pages) {
			return Document{}, Command{}, fmt.Errorf("index %d is outside the page range 0..%d", c.Index, len(doc.Pages)-1)
		}
		page := doc.Pages[from]
		doc.Pages = append(doc.Pages[:from], doc.Pages[from+1:]...)
		doc.Pages = append(doc.Pages, Page{})
		copy(doc.Pages[c.Index+1:], doc.Pages[c.Index:])
		doc.Pages[c.Index] = page
		normalizePageSortOrders(doc.Pages)
		inv = Command{Type: CommandMovePage, PageID: c.PageID, Index: from}
	case CommandRemovePage:
		index, findErr := pagePosition(&doc, c.PageID)
		if findErr != nil {
			return Document{}, Command{}, findErr
		}
		if doc.Pages[index].RoutePath == "/" {
			return Document{}, Command{}, fmt.Errorf("cannot remove the home page")
		}
		if len(doc.Pages) == 1 {
			return Document{}, Command{}, fmt.Errorf("cannot remove the last page")
		}
		page, cloneErr := clonePage(doc.Pages[index])
		if cloneErr != nil {
			return Document{}, Command{}, cloneErr
		}
		page.SortOrder = index
		doc.Pages = append(doc.Pages[:index], doc.Pages[index+1:]...)
		normalizePageSortOrders(doc.Pages)
		inv = Command{Type: CommandAddPage, Page: &page}
	case CommandUpdateVisibility:
		if c.Visibility == nil {
			return Document{}, Command{}, fmt.Errorf("UpdateVisibility requires visibility")
		}
		if err = validateBooleanVisibility(*c.Visibility); err != nil {
			return Document{}, Command{}, err
		}
		l, ok := locate(&doc, c.NodeID)
		if !ok {
			return Document{}, Command{}, fmt.Errorf("builder node %s does not exist", c.NodeID)
		}
		old, cloneErr := cloneResponsiveValue(l.node.Visibility)
		if cloneErr != nil {
			return Document{}, Command{}, cloneErr
		}
		next, cloneErr := cloneResponsiveValue(*c.Visibility)
		if cloneErr != nil {
			return Document{}, Command{}, cloneErr
		}
		l.node.Visibility = next
		inv = Command{Type: CommandUpdateVisibility, NodeID: c.NodeID, Visibility: &old}
	case CommandUpdateEffects:
		if err = validateEffects(c.Effects); err != nil {
			return Document{}, Command{}, err
		}
		l, ok := locate(&doc, c.NodeID)
		if !ok {
			return Document{}, Command{}, fmt.Errorf("builder node %s does not exist", c.NodeID)
		}
		old, cloneErr := cloneEffects(l.node.Effects)
		if cloneErr != nil {
			return Document{}, Command{}, cloneErr
		}
		next, cloneErr := cloneEffects(c.Effects)
		if cloneErr != nil {
			return Document{}, Command{}, cloneErr
		}
		l.node.Effects = next
		inv = Command{Type: CommandUpdateEffects, NodeID: c.NodeID, Effects: old}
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
		if c.Clear && c.Value != nil {
			return Document{}, Command{}, fmt.Errorf("UpdateResponsiveValue clear and value are mutually exclusive")
		}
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
		if c.Clear {
			if e = v.Clear(c.Breakpoint); e != nil {
				return Document{}, Command{}, e
			}
			if exists {
				l.node.Responsive[c.Property] = v
			}
		} else {
			cv, cloneErr := cloneJSONValue(c.Value)
			if cloneErr != nil {
				return Document{}, Command{}, cloneErr
			}
			if e = v.Set(c.Breakpoint, cv); e != nil {
				return Document{}, Command{}, e
			}
			if l.node.Responsive == nil {
				l.node.Responsive = map[string]ResponsiveValue{}
			}
			l.node.Responsive[c.Property] = v
		}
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
	if !pageSortOrdersWereNormalized && (c.Type == CommandAddPage || c.Type == CommandUpdatePage || c.Type == CommandMovePage || c.Type == CommandRemovePage) {
		snapshot, cloneErr := cloneDocument(input)
		if cloneErr != nil {
			return Document{}, Command{}, cloneErr
		}
		inv = Command{Type: CommandRestoreSnapshot, Document: &snapshot}
	}
	if err := validInput(doc, r, "command result"); err != nil {
		return Document{}, Command{}, err
	}
	return doc, inv, nil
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
