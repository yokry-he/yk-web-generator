package builder

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"sort"
	"strings"
	"unicode/utf16"
)

const maxSafeInteger = 9007199254740991

// SlotDescriptor constrains cardinality and exact component types accepted by
// one named child slot. A nil Max means unbounded, while zero is a real limit.
type SlotDescriptor struct {
	Accepts []string `json:"accepts"`
	Min     int      `json:"min"`
	Max     *int     `json:"max,omitempty"`
}

type PropertyKind string

const (
	PropertyText    PropertyKind = "text"
	PropertyNumber  PropertyKind = "number"
	PropertyBoolean PropertyKind = "boolean"
	PropertyEnum    PropertyKind = "enum"
	PropertyAsset   PropertyKind = "asset"
	PropertyObject  PropertyKind = "object"
	PropertyList    PropertyKind = "list"
)

const maxPropertySchemaDepth = 8
const maxPropertyObjectFields = 100
const maxPropertyListItems = 1000

type AssetDescriptor struct {
	ID   string `json:"id"`
	Path string `json:"path"`
	Kind string `json:"kind"`
}

// inlineImage recognizes bounded JPEGs embedded in editable image fields.
func inlineImage(value string) bool {
	const prefix = "data:image/jpeg;base64,"
	const maxBytes = 48 * 1024
	data, ok := strings.CutPrefix(value, prefix)
	if !ok || len(data) > base64.StdEncoding.EncodedLen(maxBytes) || !strings.HasPrefix(data, "/9j/") || strings.ContainsAny(data, "\r\n") {
		return false
	}
	raw, err := base64.StdEncoding.DecodeString(data)
	return err == nil && len(raw) >= 5 && raw[len(raw)-2] == 0xff && raw[len(raw)-1] == 0xd9
}

func canonicalAssetKind(kind string) (string, bool) {
	switch kind {
	case "svg", "image/svg+xml", "image":
		return "image", true
	case "video", "model", "hdr":
		return kind, true
	default:
		return "", false
	}
}

func assetKindCompatible(schemaKinds []string, descriptorKind string) bool {
	canonical, ok := canonicalAssetKind(descriptorKind)
	if !ok {
		return false
	}
	for _, kind := range schemaKinds {
		if candidate, valid := canonicalAssetKind(kind); valid && candidate == canonical {
			return true
		}
	}
	return false
}

// PropertySchema is the persistence-safe union used by both package registries
// and server document validation. Only the fields belonging to Kind are valid.
type PropertySchema struct {
	Kind      PropertyKind
	Required  bool
	MaxLength int
	Min       float64
	Max       float64
	Values    []string
	Kinds     []string
	Fields    map[string]PropertySchema
	MaxItems  int
	Item      *PropertySchema
}

func (s PropertySchema) MarshalJSON() ([]byte, error) {
	switch s.Kind {
	case PropertyText:
		return json.Marshal(struct {
			Kind      PropertyKind `json:"kind"`
			Required  bool         `json:"required"`
			MaxLength int          `json:"maxLength"`
		}{s.Kind, s.Required, s.MaxLength})
	case PropertyNumber:
		return json.Marshal(struct {
			Kind PropertyKind `json:"kind"`
			Min  float64      `json:"min"`
			Max  float64      `json:"max"`
		}{s.Kind, s.Min, s.Max})
	case PropertyBoolean:
		return json.Marshal(struct {
			Kind PropertyKind `json:"kind"`
		}{s.Kind})
	case PropertyEnum:
		return json.Marshal(struct {
			Kind   PropertyKind `json:"kind"`
			Values []string     `json:"values"`
		}{s.Kind, s.Values})
	case PropertyAsset:
		return json.Marshal(struct {
			Kind  PropertyKind `json:"kind"`
			Kinds []string     `json:"kinds"`
		}{s.Kind, s.Kinds})
	case PropertyObject:
		return json.Marshal(struct {
			Kind   PropertyKind              `json:"kind"`
			Fields map[string]PropertySchema `json:"fields"`
		}{s.Kind, s.Fields})
	case PropertyList:
		return json.Marshal(struct {
			Kind     PropertyKind    `json:"kind"`
			MaxItems int             `json:"maxItems"`
			Item     *PropertySchema `json:"item"`
		}{s.Kind, s.MaxItems, s.Item})
	default:
		return nil, fmt.Errorf("invalid property schema kind %q", s.Kind)
	}
}

func (s *PropertySchema) UnmarshalJSON(data []byte) error {
	next, err := unmarshalPropertySchema(data, 0)
	if err != nil {
		return err
	}
	*s = next
	return nil
}

func unmarshalPropertySchema(data []byte, depth int) (PropertySchema, error) {
	if depth > maxPropertySchemaDepth {
		return PropertySchema{}, fmt.Errorf("maximum property schema depth exceeded")
	}
	var discriminator struct {
		Kind PropertyKind `json:"kind"`
	}
	if err := unmarshalJSONUseNumber(data, &discriminator); err != nil {
		return PropertySchema{}, err
	}
	var next PropertySchema
	switch discriminator.Kind {
	case PropertyText:
		if err := requireJSONFields(data, "text property schema", "kind", "required", "maxLength"); err != nil {
			return PropertySchema{}, err
		}
		var wire struct {
			Kind      PropertyKind `json:"kind"`
			Required  bool         `json:"required"`
			MaxLength int          `json:"maxLength"`
		}
		if err := unmarshalJSONUseNumber(data, &wire); err != nil {
			return PropertySchema{}, err
		}
		next = PropertySchema{Kind: wire.Kind, Required: wire.Required, MaxLength: wire.MaxLength}
	case PropertyNumber:
		if err := requireJSONFields(data, "number property schema", "kind", "min", "max"); err != nil {
			return PropertySchema{}, err
		}
		var wire struct {
			Kind PropertyKind `json:"kind"`
			Min  float64      `json:"min"`
			Max  float64      `json:"max"`
		}
		if err := unmarshalJSONUseNumber(data, &wire); err != nil {
			return PropertySchema{}, err
		}
		next = PropertySchema{Kind: wire.Kind, Min: wire.Min, Max: wire.Max}
	case PropertyBoolean:
		if err := requireJSONFields(data, "boolean property schema", "kind"); err != nil {
			return PropertySchema{}, err
		}
		next.Kind = discriminator.Kind
	case PropertyEnum:
		if err := requireJSONFields(data, "enum property schema", "kind", "values"); err != nil {
			return PropertySchema{}, err
		}
		var wire struct {
			Kind   PropertyKind `json:"kind"`
			Values []string     `json:"values"`
		}
		if err := unmarshalJSONUseNumber(data, &wire); err != nil {
			return PropertySchema{}, err
		}
		next = PropertySchema{Kind: wire.Kind, Values: wire.Values}
	case PropertyAsset:
		if err := requireJSONFields(data, "asset property schema", "kind", "kinds"); err != nil {
			return PropertySchema{}, err
		}
		var wire struct {
			Kind  PropertyKind `json:"kind"`
			Kinds []string     `json:"kinds"`
		}
		if err := unmarshalJSONUseNumber(data, &wire); err != nil {
			return PropertySchema{}, err
		}
		next = PropertySchema{Kind: wire.Kind, Kinds: wire.Kinds}
	case PropertyObject:
		if err := requireJSONFields(data, "object property schema", "kind", "fields"); err != nil {
			return PropertySchema{}, err
		}
		var wire struct {
			Kind   PropertyKind               `json:"kind"`
			Fields map[string]json.RawMessage `json:"fields"`
		}
		if err := unmarshalJSONUseNumber(data, &wire); err != nil {
			return PropertySchema{}, err
		}
		if wire.Fields == nil {
			return PropertySchema{}, fmt.Errorf("object property schema fields must be an object")
		}
		next = PropertySchema{Kind: wire.Kind, Fields: make(map[string]PropertySchema, len(wire.Fields))}
		for name, raw := range wire.Fields {
			if string(raw) == "null" {
				return PropertySchema{}, fmt.Errorf("object property schema field %q cannot be null", name)
			}
			field, err := unmarshalPropertySchema(raw, depth+1)
			if err != nil {
				return PropertySchema{}, fmt.Errorf("object property schema field %q: %w", name, err)
			}
			next.Fields[name] = field
		}
	case PropertyList:
		if err := requireJSONFields(data, "list property schema", "kind", "maxItems", "item"); err != nil {
			return PropertySchema{}, err
		}
		var wire struct {
			Kind     PropertyKind    `json:"kind"`
			MaxItems int             `json:"maxItems"`
			Item     json.RawMessage `json:"item"`
		}
		if err := unmarshalJSONUseNumber(data, &wire); err != nil {
			return PropertySchema{}, err
		}
		if len(wire.Item) == 0 || string(wire.Item) == "null" {
			return PropertySchema{}, fmt.Errorf("list property schema item is required")
		}
		item, err := unmarshalPropertySchema(wire.Item, depth+1)
		if err != nil {
			return PropertySchema{}, fmt.Errorf("list property schema item: %w", err)
		}
		next = PropertySchema{Kind: wire.Kind, MaxItems: wire.MaxItems, Item: &item}
	default:
		return PropertySchema{}, fmt.Errorf("invalid property schema kind %q", discriminator.Kind)
	}
	return next, nil
}

type AccessibilityDescriptor struct {
	Label            string `json:"label"`
	RequiresAltText  bool   `json:"requiresAltText"`
	KeyboardOperable bool   `json:"keyboardOperable"`
}

func (a *AccessibilityDescriptor) UnmarshalJSON(data []byte) error {
	if err := requireJSONFields(data, "component accessibility", "label", "requiresAltText", "keyboardOperable"); err != nil {
		return err
	}
	type alias AccessibilityDescriptor
	var next alias
	if err := unmarshalJSONUseNumber(data, &next); err != nil {
		return err
	}
	*a = AccessibilityDescriptor(next)
	return nil
}

type ComponentEffectDescriptor struct {
	ID        string   `json:"id"`
	Conflicts []string `json:"conflicts"`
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
	if err := unmarshalJSONUseNumber(data, &next); err != nil {
		return err
	}
	*s = SlotDescriptor(next)
	return nil
}

// ComponentDescriptor is one exact version of a component contract. Version is
// part of registry identity; lookup never falls back to another version.
type ComponentDescriptor struct {
	Type            string                    `json:"type"`
	Version         int                       `json:"version"`
	NodeKind        NodeKind                  `json:"nodeKind"`
	AllowedParents  []string                  `json:"allowedParents"`
	Slots           map[string]SlotDescriptor `json:"slots"`
	DefaultProps    map[string]any            `json:"defaultProps"`
	PropertySchemas map[string]PropertySchema `json:"propertySchemas"`
	AllowedEffects  []string                  `json:"allowedEffects"`
	Accessibility   AccessibilityDescriptor   `json:"accessibility"`
	PerformanceTier int                       `json:"performanceTier"`
}

func (d *ComponentDescriptor) UnmarshalJSON(data []byte) error {
	if err := requireJSONFields(data, "component descriptor", "type", "version", "nodeKind", "allowedParents", "slots", "defaultProps", "propertySchemas", "allowedEffects", "accessibility", "performanceTier"); err != nil {
		return err
	}
	if err := rejectNullArrayElements(data, "component descriptor", "allowedParents"); err != nil {
		return err
	}
	if err := rejectNullArrayElements(data, "component descriptor", "allowedEffects"); err != nil {
		return err
	}
	type alias ComponentDescriptor
	var next alias
	if err := unmarshalJSONUseNumber(data, &next); err != nil {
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
	descriptors  map[registryKey]ComponentDescriptor
	order        []registryKey
	effects      map[string]ComponentEffectDescriptor
	assetsByID   map[string]AssetDescriptor
	assetsByPath map[string]AssetDescriptor
}

func NewRegistry() *Registry {
	return &Registry{descriptors: map[registryKey]ComponentDescriptor{}, effects: map[string]ComponentEffectDescriptor{}, assetsByID: map[string]AssetDescriptor{}, assetsByPath: map[string]AssetDescriptor{}}
}

func (r *Registry) RegisterAsset(asset AssetDescriptor) error {
	if r == nil {
		return fmt.Errorf("registry is nil")
	}
	if strings.TrimSpace(asset.ID) == "" || strings.TrimSpace(asset.Path) == "" || strings.TrimSpace(asset.Kind) == "" {
		return fmt.Errorf("invalid asset descriptor")
	}
	canonicalKind, ok := canonicalAssetKind(asset.Kind)
	if !ok {
		return fmt.Errorf("invalid asset descriptor kind %s", asset.Kind)
	}
	asset.Kind = canonicalKind
	if r.assetsByID == nil {
		r.assetsByID = map[string]AssetDescriptor{}
	}
	if r.assetsByPath == nil {
		r.assetsByPath = map[string]AssetDescriptor{}
	}
	if _, exists := r.assetsByID[asset.ID]; exists {
		return fmt.Errorf("duplicate asset descriptor ID %s", asset.ID)
	}
	if _, exists := r.assetsByPath[asset.Path]; exists {
		return fmt.Errorf("duplicate asset descriptor path %s", asset.Path)
	}
	if _, exists := r.assetsByPath[asset.ID]; exists {
		return fmt.Errorf("asset descriptor ID %s conflicts with an existing path", asset.ID)
	}
	if _, exists := r.assetsByID[asset.Path]; exists {
		return fmt.Errorf("asset descriptor path %s conflicts with an existing ID", asset.Path)
	}
	r.assetsByID[asset.ID] = asset
	r.assetsByPath[asset.Path] = asset
	return nil
}

func (r *Registry) ResolveAsset(value string) (AssetDescriptor, bool) {
	if r == nil {
		return AssetDescriptor{}, false
	}
	if asset, ok := r.assetsByID[value]; ok {
		return asset, true
	}
	asset, ok := r.assetsByPath[value]
	return asset, ok
}

func (r *Registry) AssetValueMatches(schema PropertySchema, value any) bool {
	return propertyValueMatches(schema, value, r)
}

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
	if d.AllowedParents == nil || d.Slots == nil || d.DefaultProps == nil || d.PropertySchemas == nil || d.AllowedEffects == nil {
		return fmt.Errorf("descriptor %s@%d has nil contract fields", d.Type, d.Version)
	}
	if err := validatePropertySchemas(d); err != nil {
		return err
	}
	if strings.TrimSpace(d.Accessibility.Label) == "" || d.PerformanceTier < 1 || d.PerformanceTier > 3 {
		return fmt.Errorf("descriptor %s@%d has invalid accessibility or performance metadata", d.Type, d.Version)
	}
	if duplicateOrBlank(d.AllowedEffects) {
		return fmt.Errorf("descriptor %s@%d has invalid allowed effects", d.Type, d.Version)
	}
	if duplicateOrBlank(d.AllowedParents) {
		return fmt.Errorf("descriptor %s has invalid parents", d.Type)
	}
	for name, s := range d.Slots {
		if strings.TrimSpace(name) == "" || s.Accepts == nil || s.Min < 0 || s.Min > maxSafeInteger || (s.Max != nil && (*s.Max < s.Min || *s.Max > maxSafeInteger)) {
			return fmt.Errorf("invalid slot %q for %s@%d", name, d.Type, d.Version)
		}
		if duplicateOrBlank(s.Accepts) {
			return fmt.Errorf("slot %s has invalid accepted types", name)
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

func (r *Registry) RegisterEffect(effect ComponentEffectDescriptor) error {
	if r == nil {
		return fmt.Errorf("registry is nil")
	}
	if r.effects == nil {
		r.effects = map[string]ComponentEffectDescriptor{}
	}
	if strings.TrimSpace(effect.ID) == "" || effect.Conflicts == nil || duplicateOrBlank(effect.Conflicts) || contains(effect.Conflicts, effect.ID) {
		return fmt.Errorf("invalid component effect descriptor")
	}
	if _, exists := r.effects[effect.ID]; exists {
		return fmt.Errorf("duplicate component effect descriptor: %s", effect.ID)
	}
	effect.Conflicts = append([]string{}, effect.Conflicts...)
	r.effects[effect.ID] = effect
	return nil
}

func (r *Registry) GetEffect(id string) (ComponentEffectDescriptor, bool) {
	if r == nil {
		return ComponentEffectDescriptor{}, false
	}
	effect, ok := r.effects[id]
	if !ok {
		return ComponentEffectDescriptor{}, false
	}
	effect.Conflicts = append([]string{}, effect.Conflicts...)
	return effect, true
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
	effectIDs := make([]string, 0, len(r.effects))
	for effectID := range r.effects {
		effectIDs = append(effectIDs, effectID)
	}
	sort.Strings(effectIDs)
	for _, effectID := range effectIDs {
		effect := r.effects[effectID]
		for _, conflict := range effect.Conflicts {
			if _, ok := r.effects[conflict]; !ok {
				return fmt.Errorf("effect %s references unknown conflict %s", effect.ID, conflict)
			}
		}
	}
	for _, key := range r.order {
		d := r.descriptors[key]
		for _, effectID := range d.AllowedEffects {
			if _, ok := r.effects[effectID]; !ok {
				return fmt.Errorf("component %s@%d allows unknown effect %s", d.Type, d.Version, effectID)
			}
		}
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
func duplicateOrBlank(values []string) bool {
	seen := map[string]bool{}
	for _, value := range values {
		if strings.TrimSpace(value) == "" || seen[value] {
			return true
		}
		seen[value] = true
	}
	return false
}

func validatePropertySchemas(d ComponentDescriptor) error {
	for property, schema := range d.PropertySchemas {
		if strings.TrimSpace(property) == "" {
			return fmt.Errorf("descriptor %s has empty property name", d.Type)
		}
		if err := validatePropertySchema(schema, property, d.Type, 0); err != nil {
			return err
		}
	}
	for property, value := range d.DefaultProps {
		schema, ok := d.PropertySchemas[property]
		if !ok {
			return fmt.Errorf("default property %s is not declared by %s@%d", property, d.Type, d.Version)
		}
		if !propertyValueMatches(schema, value, nil) {
			return fmt.Errorf("default property %s is invalid for %s@%d", property, d.Type, d.Version)
		}
	}
	for property, schema := range d.PropertySchemas {
		if schema.Kind == PropertyText && schema.Required {
			if _, ok := d.DefaultProps[property]; !ok {
				return fmt.Errorf("required property %s has no default for %s@%d", property, d.Type, d.Version)
			}
		}
	}
	return nil
}

func validatePropertySchema(schema PropertySchema, property, component string, depth int) error {
	if depth > maxPropertySchemaDepth {
		return fmt.Errorf("property schema %s for %s exceeds maximum depth", property, component)
	}
	assetKinds := map[string]bool{"image": true, "video": true, "svg": true, "model": true, "hdr": true}
	switch schema.Kind {
	case PropertyText:
		if schema.MaxLength <= 0 || schema.MaxLength > maxSafeInteger {
			return fmt.Errorf("invalid text property schema %s for %s", property, component)
		}
	case PropertyNumber:
		if math.IsNaN(schema.Min) || math.IsInf(schema.Min, 0) || math.IsNaN(schema.Max) || math.IsInf(schema.Max, 0) || schema.Min > schema.Max {
			return fmt.Errorf("invalid number property schema %s for %s", property, component)
		}
	case PropertyBoolean:
	case PropertyEnum:
		if len(schema.Values) == 0 || duplicateOrBlank(schema.Values) {
			return fmt.Errorf("invalid enum property schema %s for %s", property, component)
		}
	case PropertyAsset:
		if len(schema.Kinds) == 0 || duplicateOrBlank(schema.Kinds) {
			return fmt.Errorf("invalid asset property schema %s for %s", property, component)
		}
		for _, kind := range schema.Kinds {
			if !assetKinds[kind] {
				return fmt.Errorf("invalid asset kind %s for %s", kind, property)
			}
		}
	case PropertyObject:
		if len(schema.Fields) == 0 || len(schema.Fields) > maxPropertyObjectFields {
			return fmt.Errorf("invalid object property schema %s for %s", property, component)
		}
		for field, fieldSchema := range schema.Fields {
			if strings.TrimSpace(field) == "" {
				return fmt.Errorf("invalid object field name in %s for %s", property, component)
			}
			if err := validatePropertySchema(fieldSchema, property+"."+field, component, depth+1); err != nil {
				return err
			}
		}
	case PropertyList:
		if schema.MaxItems <= 0 || schema.MaxItems > maxPropertyListItems || schema.Item == nil {
			return fmt.Errorf("invalid list property schema %s for %s", property, component)
		}
		if err := validatePropertySchema(*schema.Item, property+"[]", component, depth+1); err != nil {
			return err
		}
	default:
		return fmt.Errorf("invalid property schema kind %s for %s", schema.Kind, property)
	}
	return nil
}

func propertyValueMatches(schema PropertySchema, value any, registries ...*Registry) bool {
	var assets *Registry
	if len(registries) > 0 {
		assets = registries[0]
	}

	type propertyValueTask struct {
		schema PropertySchema
		value  any
	}
	work := []propertyValueTask{{schema: schema, value: value}}
	for len(work) > 0 {
		current := work[len(work)-1]
		work = work[:len(work)-1]
		switch current.schema.Kind {
		case PropertyText:
			text, ok := current.value.(string)
			if !ok || len(utf16.Encode([]rune(text))) > current.schema.MaxLength || (current.schema.Required && !hasECMAScriptNonWhitespace(text)) {
				return false
			}
		case PropertyNumber:
			number, ok := finiteNumber(current.value)
			if !ok || number < current.schema.Min || number > current.schema.Max {
				return false
			}
		case PropertyBoolean:
			if _, ok := current.value.(bool); !ok {
				return false
			}
		case PropertyEnum:
			text, ok := current.value.(string)
			if !ok || !contains(current.schema.Values, text) {
				return false
			}
		case PropertyAsset:
			text, ok := current.value.(string)
			if !ok || !hasECMAScriptNonWhitespace(text) {
				return false
			}
			if assets != nil {
				if contains(current.schema.Kinds, "image") && inlineImage(text) {
					break
				}
				descriptor, found := assets.ResolveAsset(text)
				if !found || !assetKindCompatible(current.schema.Kinds, descriptor.Kind) {
					return false
				}
			}
		case PropertyObject:
			object, ok := current.value.(map[string]any)
			if !ok {
				return false
			}
			for field, fieldValue := range object {
				fieldSchema, exists := current.schema.Fields[field]
				if !exists {
					return false
				}
				work = append(work, propertyValueTask{schema: fieldSchema, value: fieldValue})
			}
			for field, fieldSchema := range current.schema.Fields {
				if fieldSchema.Kind == PropertyText && fieldSchema.Required {
					if _, exists := object[field]; !exists {
						return false
					}
				}
			}
		case PropertyList:
			items, ok := current.value.([]any)
			if !ok || len(items) > current.schema.MaxItems || current.schema.Item == nil {
				return false
			}
			for _, item := range items {
				work = append(work, propertyValueTask{schema: *current.schema.Item, value: item})
			}
		default:
			return false
		}
	}
	return true
}

// hasECMAScriptNonWhitespace implements the fixed ECMAScript WhiteSpace and
// LineTerminator code-point set. Go's Unicode TrimSpace intentionally differs
// for U+0085 and U+FEFF, so it cannot define this cross-language contract.
func hasECMAScriptNonWhitespace(value string) bool {
	for _, codePoint := range value {
		switch {
		case codePoint >= 0x0009 && codePoint <= 0x000D:
			continue
		case codePoint == 0x0020, codePoint == 0x00A0, codePoint == 0x1680:
			continue
		case codePoint >= 0x2000 && codePoint <= 0x200A:
			continue
		case codePoint == 0x2028, codePoint == 0x2029, codePoint == 0x202F,
			codePoint == 0x205F, codePoint == 0x3000, codePoint == 0xFEFF:
			continue
		default:
			return true
		}
	}
	return false
}

func finiteNumber(value any) (float64, bool) {
	if number, ok := value.(json.Number); ok {
		parsed, err := number.Float64()
		return parsed, err == nil && !math.IsNaN(parsed) && !math.IsInf(parsed, 0)
	}
	reflected := reflect.ValueOf(value)
	if !reflected.IsValid() {
		return 0, false
	}
	var number float64
	switch reflected.Kind() {
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		number = float64(reflected.Int())
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		number = float64(reflected.Uint())
	case reflect.Float32, reflect.Float64:
		number = reflected.Float()
	default:
		return 0, false
	}
	return number, !math.IsNaN(number) && !math.IsInf(number, 0)
}
func cloneDescriptor(d ComponentDescriptor) (ComponentDescriptor, error) {
	p, err := cloneAnyMap(d.DefaultProps)
	if err != nil {
		return ComponentDescriptor{}, err
	}
	d.DefaultProps = p
	sourceSchemas := d.PropertySchemas
	d.PropertySchemas = make(map[string]PropertySchema, len(sourceSchemas))
	for name, schema := range sourceSchemas {
		d.PropertySchemas[name] = clonePropertySchema(schema)
	}
	d.AllowedEffects = append([]string{}, d.AllowedEffects...)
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

func clonePropertySchema(schema PropertySchema) PropertySchema {
	schema.Values = append([]string(nil), schema.Values...)
	schema.Kinds = append([]string(nil), schema.Kinds...)
	if schema.Fields != nil {
		fields := make(map[string]PropertySchema, len(schema.Fields))
		for name, field := range schema.Fields {
			fields[name] = clonePropertySchema(field)
		}
		schema.Fields = fields
	}
	if schema.Item != nil {
		item := clonePropertySchema(*schema.Item)
		schema.Item = &item
	}
	return schema
}
