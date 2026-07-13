package builder

import (
	"encoding/json"
	"fmt"
	"strings"
)

const maxSafeInteger = 9007199254740991

// SlotDescriptor constrains cardinality and exact component types accepted by
// one named child slot. A nil Max means unbounded, while zero is a real limit.
type SlotDescriptor struct {
	Accepts []string `json:"accepts"`
	Min     int      `json:"min"`
	Max     *int     `json:"max,omitempty"`
}

func (s *SlotDescriptor) UnmarshalJSON(data []byte) error {
	if err := requireJSONFieldsWithOptional(data, "component slot", []string{"max"}, "accepts", "min"); err != nil {
		return err
	}
	if err := rejectJSONNullFields(data, "component slot", "max"); err != nil {
		return err
	}
	if err := rejectNullArrayElements(data, "component slot", "accepts"); err != nil {
		return err
	}
	type alias SlotDescriptor
	var next alias
	if err := json.Unmarshal(data, &next); err != nil {
		return err
	}
	*s = SlotDescriptor(next)
	return nil
}

// ComponentDescriptor is one exact version of a component contract. Version is
// part of registry identity; lookup never falls back to another version.
type ComponentDescriptor struct {
	Type           string                    `json:"type"`
	Version        int                       `json:"version"`
	NodeKind       NodeKind                  `json:"nodeKind"`
	AllowedParents []string                  `json:"allowedParents"`
	Slots          map[string]SlotDescriptor `json:"slots"`
	DefaultProps   map[string]any            `json:"defaultProps"`
}

func (d *ComponentDescriptor) UnmarshalJSON(data []byte) error {
	if err := requireJSONFields(data, "component descriptor", "type", "version", "nodeKind", "allowedParents", "slots", "defaultProps"); err != nil {
		return err
	}
	if err := rejectNullArrayElements(data, "component descriptor", "allowedParents"); err != nil {
		return err
	}
	type alias ComponentDescriptor
	var next alias
	if err := json.Unmarshal(data, &next); err != nil {
		return err
	}
	*d = ComponentDescriptor(next)
	return nil
}

type registryKey struct {
	typ     string
	version int
}

// Registry owns cloned descriptors and enforces type/version uniqueness.
type Registry struct {
	descriptors map[registryKey]ComponentDescriptor
	order       []registryKey
}

func NewRegistry() *Registry { return &Registry{descriptors: map[registryKey]ComponentDescriptor{}} }

func validKind(k NodeKind) bool {
	switch k {
	case NodePageRoot, NodeSection, NodeContainer, NodeGrid, NodeStack, NodeSlot, NodeComponent:
		return true
	}
	return false
}

// Register validates and clones a descriptor so later caller mutation cannot
// alter placement or default-property behavior.
func (r *Registry) Register(d ComponentDescriptor) error {
	if r == nil {
		return fmt.Errorf("registry is nil")
	}
	if r.descriptors == nil {
		r.descriptors = map[registryKey]ComponentDescriptor{}
	}
	if strings.TrimSpace(d.Type) == "" || d.Version <= 0 || d.Version > maxSafeInteger || !validKind(d.NodeKind) {
		return fmt.Errorf("invalid component descriptor %q@%d", d.Type, d.Version)
	}
	if d.AllowedParents == nil || d.Slots == nil || d.DefaultProps == nil {
		return fmt.Errorf("descriptor %s@%d has nil contract fields", d.Type, d.Version)
	}
	for _, p := range d.AllowedParents {
		if strings.TrimSpace(p) == "" {
			return fmt.Errorf("descriptor %s has empty parent", d.Type)
		}
	}
	for name, s := range d.Slots {
		if strings.TrimSpace(name) == "" || s.Accepts == nil || s.Min < 0 || s.Min > maxSafeInteger || (s.Max != nil && (*s.Max < s.Min || *s.Max > maxSafeInteger)) {
			return fmt.Errorf("invalid slot %q for %s@%d", name, d.Type, d.Version)
		}
		for _, a := range s.Accepts {
			if strings.TrimSpace(a) == "" {
				return fmt.Errorf("slot %s has empty accepted type", name)
			}
		}
	}
	k := registryKey{d.Type, d.Version}
	if _, ok := r.descriptors[k]; ok {
		return fmt.Errorf("duplicate component descriptor: %s@%d", d.Type, d.Version)
	}
	c, err := cloneDescriptor(d)
	if err != nil {
		return err
	}
	r.descriptors[k] = c
	r.order = append(r.order, k)
	return nil
}
func (r *Registry) Get(typ string, version int) (ComponentDescriptor, bool) {
	if r == nil || strings.TrimSpace(typ) == "" || version <= 0 || version > maxSafeInteger {
		return ComponentDescriptor{}, false
	}
	d, ok := r.descriptors[registryKey{typ, version}]
	if !ok {
		return ComponentDescriptor{}, false
	}
	c, e := cloneDescriptor(d)
	return c, e == nil
}
func (r *Registry) List() []ComponentDescriptor {
	if r == nil {
		return nil
	}
	out := make([]ComponentDescriptor, 0, len(r.order))
	for _, k := range r.order {
		c, e := cloneDescriptor(r.descriptors[k])
		if e == nil {
			out = append(out, c)
		}
	}
	return out
}
func (r *Registry) CanPlace(child, parent, slot string) bool {
	if r == nil {
		return false
	}
	for _, d := range r.descriptors {
		if d.Type != child || !contains(d.AllowedParents, parent) {
			continue
		}
		for _, p := range r.descriptors {
			s, ok := p.Slots[slot]
			if p.Type == parent && ok && contains(s.Accepts, child) {
				return true
			}
		}
	}
	return false
}

// ValidateConfiguration resolves forward references after a registration
// batch. Configuration faults are programmer errors returned as Go errors,
// unlike user-document faults returned by ValidateDocument.
func (r *Registry) ValidateConfiguration() error {
	if r == nil {
		return fmt.Errorf("registry is nil")
	}
	types := map[string]bool{}
	for _, key := range r.order {
		d := r.descriptors[key]
		types[d.Type] = true
	}
	for _, key := range r.order {
		d := r.descriptors[key]
		for _, p := range d.AllowedParents {
			if !types[p] {
				return fmt.Errorf("component %s@%d references unknown parent type %s", d.Type, d.Version, p)
			}
		}
		for _, n := range sortedSlotNames(d.Slots) {
			s := d.Slots[n]
			for _, a := range s.Accepts {
				if !types[a] {
					return fmt.Errorf("component %s@%d slot %s accepts unknown type %s", d.Type, d.Version, n, a)
				}
			}
		}
	}
	return nil
}
func contains(xs []string, v string) bool {
	for _, x := range xs {
		if x == v {
			return true
		}
	}
	return false
}
func cloneDescriptor(d ComponentDescriptor) (ComponentDescriptor, error) {
	p, err := cloneAnyMap(d.DefaultProps)
	if err != nil {
		return ComponentDescriptor{}, err
	}
	d.DefaultProps = p
	parents := make([]string, len(d.AllowedParents))
	copy(parents, d.AllowedParents)
	d.AllowedParents = parents
	slots := map[string]SlotDescriptor{}
	for n, s := range d.Slots {
		s.Accepts = make([]string, len(s.Accepts))
		copy(s.Accepts, d.Slots[n].Accepts)
		if s.Max != nil {
			v := *s.Max
			s.Max = &v
		}
		slots[n] = s
	}
	d.Slots = slots
	return d, nil
}
