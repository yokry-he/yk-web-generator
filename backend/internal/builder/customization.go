package builder

// TemplateCustomizationRequest is the package-neutral clone customization input.
// Packages own the meaning and allowlists of preset and theme identifiers.
type TemplateCustomizationRequest struct {
	PresetID string
	ThemeID  string
}

// TemplateCustomizationStrategy applies one package-owned, deterministic clone
// customization. The application layer revalidates its result before storage.
type TemplateCustomizationStrategy interface {
	CustomizeClone(Document, TemplateCustomizationRequest) (Document, error)
}
