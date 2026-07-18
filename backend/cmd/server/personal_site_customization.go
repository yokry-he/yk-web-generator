package main

import (
	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapp"
	"yk-web-generator/backend/internal/personalsite"
)

// Keep package policy in personalsite while exposing it through the production
// provider already shared by the service and persistence adapters.
func (personalSiteRegistryProvider) CustomizationFor(packageID, packageVersion string) (builder.TemplateCustomizationStrategy, error) {
	return personalsite.NewCustomizationProvider().CustomizationFor(packageID, packageVersion)
}

var _ builderapp.TemplateCustomizationProvider = personalSiteRegistryProvider{}
