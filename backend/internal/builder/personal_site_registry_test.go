package builder

import "testing"

func TestPersonalSiteRegistryReturnsIndependentProductionRegistries(t *testing.T) {
	first := PersonalSiteRegistry()
	second := PersonalSiteRegistry()
	if first == second || len(first.List()) == 0 || len(first.List()) != len(second.List()) {
		t.Fatalf("production registries are not independent: first=%p second=%p", first, second)
	}
	if err := first.Register(ComponentDescriptor{Type: "test.extra", Version: 1, NodeKind: NodeComponent, AllowedParents: []string{}, Slots: map[string]SlotDescriptor{}, DefaultProps: map[string]any{}}); err != nil {
		t.Fatal(err)
	}
	if _, ok := second.Get("test.extra", 1); ok {
		t.Fatal("production registry instances share mutable descriptors")
	}
	if len(FixtureRegistry().List()) != len(second.List()) {
		t.Fatal("fixture registry no longer aliases the production personal-site contract")
	}
}
