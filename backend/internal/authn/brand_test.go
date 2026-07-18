package authn

import (
	"encoding/json"
	"math"
	"reflect"
	"strings"
	"testing"
)

var _ func(*BrandConfig, BrandConfig, BrandConfig) BrandConfig = ResolveEffectiveBrand

func TestValidateBrandConfigAcceptsSafeCompleteConfig(t *testing.T) {
	t.Parallel()

	config, assets := validBrandFixture()
	beforeConfig := cloneBrandFixture(config)
	beforeAssets := cloneAssetFixture(assets)

	if err := ValidateBrandConfig(config, assets); err != nil {
		t.Fatalf("ValidateBrandConfig() error = %v", err)
	}
	if !reflect.DeepEqual(config, beforeConfig) {
		t.Fatal("ValidateBrandConfig mutated config input")
	}
	if !reflect.DeepEqual(assets, beforeAssets) {
		t.Fatal("ValidateBrandConfig mutated asset catalog input")
	}
}

func TestValidateBrandConfigUsesExplicitAssetCatalog(t *testing.T) {
	t.Parallel()

	config, assets := validBrandFixture()
	config.AssetCatalog = map[string]BrandAsset{}
	if err := ValidateBrandConfig(config, assets); err != nil {
		t.Fatalf("explicit valid catalog must remain authoritative: %v", err)
	}

	unsafeAssets := cloneAssetFixture(assets)
	background := unsafeAssets["brand-bg-upload"]
	background.Safe = false
	unsafeAssets[background.ID] = background
	if err := ValidateBrandConfig(config, unsafeAssets); err == nil {
		t.Fatal("explicit unsafe catalog must not be replaced by runtime catalog")
	}
}

func TestBrandConfigDoesNotSerializeRuntimeAssetCatalog(t *testing.T) {
	t.Parallel()

	config, _ := validBrandFixture()
	config.AssetCatalog["runtime-only-descriptor"] = BrandAsset{ID: "runtime-only-descriptor"}
	encoded, err := json.Marshal(config)
	if err != nil {
		t.Fatalf("marshal BrandConfig: %v", err)
	}
	if strings.Contains(string(encoded), "runtime-only-descriptor") || strings.Contains(string(encoded), "assetCatalog") {
		t.Fatalf("BrandConfig serialized runtime asset catalog: %s", encoded)
	}
}

func TestValidateBrandConfigRejectsInvalidEnums(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name   string
		mutate func(*BrandConfig, map[string]BrandAsset)
	}{
		{name: "form side", mutate: func(config *BrandConfig, _ map[string]BrandAsset) { config.FormSide = "center" }},
		{name: "mobile strategy", mutate: func(config *BrandConfig, _ map[string]BrandAsset) { config.MobileImageStrategy = "full" }},
		{name: "surface mode", mutate: func(config *BrandConfig, _ map[string]BrandAsset) { config.Theme.SurfaceMode = "auto" }},
		{name: "asset source", mutate: func(_ *BrandConfig, assets map[string]BrandAsset) {
			asset := assets["brand-bg-upload"]
			asset.Source = "remote"
			assets[asset.ID] = asset
		}},
		{name: "asset kind", mutate: func(_ *BrandConfig, assets map[string]BrandAsset) {
			asset := assets["brand-bg-upload"]
			asset.Kind = "video"
			assets[asset.ID] = asset
		}},
		{name: "asset visibility", mutate: func(_ *BrandConfig, assets map[string]BrandAsset) {
			asset := assets["brand-bg-upload"]
			asset.Visibility = "shared"
			assets[asset.ID] = asset
		}},
	}
	for _, test := range tests {
		test := test
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			config, assets := validBrandFixture()
			test.mutate(&config, assets)
			if err := ValidateBrandConfig(config, assets); err == nil {
				t.Fatal("ValidateBrandConfig accepted an invalid enum")
			}
		})
	}
}

func TestValidateBrandConfigRejectsInvalidTextAndColors(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name   string
		mutate func(*BrandConfig)
	}{
		{name: "missing product name", mutate: func(config *BrandConfig) { config.ProductName = "" }},
		{name: "untrimmed title", mutate: func(config *BrandConfig) { config.Title = " Welcome " }},
		{name: "control in subtitle", mutate: func(config *BrandConfig) { config.Subtitle = "hello\nworld" }},
		{name: "overlong copyright", mutate: func(config *BrandConfig) { config.Copyright = strings.Repeat("界", 161) }},
		{name: "missing logo alt", mutate: func(config *BrandConfig) { config.LogoAlt = "" }},
		{name: "CSS URL", mutate: func(config *BrandConfig) { config.Overlay.Color = "url(https://evil.example)" }},
		{name: "CSS injection", mutate: func(config *BrandConfig) { config.Theme.AccentColor = "#fff;position:fixed" }},
		{name: "arbitrary CSS variable", mutate: func(config *BrandConfig) { config.Theme.FocusColor = "var(--attacker-value)" }},
		{name: "unknown semantic token", mutate: func(config *BrandConfig) { config.Theme.FocusColor = "token:not-in-catalog" }},
		{name: "named CSS color", mutate: func(config *BrandConfig) { config.Theme.TextColor = "red" }},
	}
	for _, test := range tests {
		test := test
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			config, assets := validBrandFixture()
			test.mutate(&config)
			if err := ValidateBrandConfig(config, assets); err == nil {
				t.Fatal("ValidateBrandConfig accepted invalid text or color")
			}
		})
	}
}

func TestValidateBrandConfigAcceptsClosedSemanticTokenTheme(t *testing.T) {
	t.Parallel()

	config, assets := validBrandFixture()
	config.Theme = BrandTheme{
		SurfaceMode:  BrandSurfaceModeLight,
		AccentColor:  "token:accent-primary",
		FocusColor:   "token:focus-ring",
		SurfaceColor: "token:surface-light",
		TextColor:    "token:text-primary",
	}
	if err := ValidateBrandConfig(config, assets); err != nil {
		t.Fatalf("closed semantic-token theme rejected: %v", err)
	}
}

func TestValidateBrandConfigRejectsInsufficientThemeContrast(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name   string
		mutate func(*BrandConfig)
	}{
		{name: "text below 4.5", mutate: func(config *BrandConfig) { config.Theme.TextColor = "#777777" }},
		{name: "focus below 3", mutate: func(config *BrandConfig) { config.Theme.FocusColor = "#aaaaaa" }},
		{name: "accent below 3", mutate: func(config *BrandConfig) { config.Theme.AccentColor = "#aaaaaa" }},
		{name: "invisible text", mutate: func(config *BrandConfig) { config.Theme.TextColor = config.Theme.SurfaceColor }},
		{name: "translucent surface", mutate: func(config *BrandConfig) { config.Theme.SurfaceColor = "#ffffff80" }},
	}
	for _, test := range tests {
		test := test
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			config, assets := validBrandFixture()
			test.mutate(&config)
			if err := ValidateBrandConfig(config, assets); err == nil {
				t.Fatal("ValidateBrandConfig accepted an inaccessible theme")
			}
		})
	}
}

func TestValidateBrandConfigRejectsInvalidNumericRanges(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name   string
		mutate func(*BrandConfig)
	}{
		{name: "focal X below range", mutate: func(config *BrandConfig) { config.FocalPoint.X = -0.01 }},
		{name: "focal Y above range", mutate: func(config *BrandConfig) { config.FocalPoint.Y = 100.01 }},
		{name: "focal NaN", mutate: func(config *BrandConfig) { config.FocalPoint.X = math.NaN() }},
		{name: "overlay opacity below range", mutate: func(config *BrandConfig) { config.Overlay.Opacity = -0.01 }},
		{name: "overlay opacity above range", mutate: func(config *BrandConfig) { config.Overlay.Opacity = 1.01 }},
		{name: "overlay blur above range", mutate: func(config *BrandConfig) { config.Overlay.BlurPX = 24.01 }},
		{name: "visual split below range", mutate: func(config *BrandConfig) { config.DesktopVisualWidthPercent = 34.99 }},
		{name: "form width above range", mutate: func(config *BrandConfig) { config.FormMaxWidthPX = 721 }},
	}
	for _, test := range tests {
		test := test
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			config, assets := validBrandFixture()
			test.mutate(&config)
			if err := ValidateBrandConfig(config, assets); err == nil {
				t.Fatal("ValidateBrandConfig accepted an out-of-range number")
			}
		})
	}
}

func TestValidateBrandConfigRejectsUnsafeAssetReferences(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name   string
		mutate func(*BrandConfig, map[string]BrandAsset)
	}{
		{name: "unknown slot", mutate: func(config *BrandConfig, _ map[string]BrandAsset) { config.Assets["hero"] = "brand-bg-upload" }},
		{name: "unknown asset", mutate: func(config *BrandConfig, _ map[string]BrandAsset) {
			config.Assets[BrandAssetSlotBackground] = "missing"
		}},
		{name: "malformed reference ID", mutate: func(config *BrandConfig, _ map[string]BrandAsset) {
			config.Assets[BrandAssetSlotBackground] = "../secret"
		}},
		{name: "catalog key mismatch", mutate: func(_ *BrandConfig, assets map[string]BrandAsset) {
			asset := assets["brand-bg-upload"]
			asset.ID = "different-id"
			assets["brand-bg-upload"] = asset
		}},
		{name: "wrong slot kind", mutate: func(config *BrandConfig, _ map[string]BrandAsset) {
			config.Assets[BrandAssetSlotLogo] = "brand-bg-upload"
		}},
		{name: "private upload", mutate: func(_ *BrandConfig, assets map[string]BrandAsset) {
			asset := assets["brand-bg-upload"]
			asset.Visibility = BrandAssetVisibilityPrivate
			assets[asset.ID] = asset
		}},
		{name: "unapproved upload", mutate: func(_ *BrandConfig, assets map[string]BrandAsset) {
			asset := assets["brand-bg-upload"]
			asset.Approved = false
			assets[asset.ID] = asset
		}},
		{name: "wrong purpose", mutate: func(_ *BrandConfig, assets map[string]BrandAsset) {
			asset := assets["brand-bg-upload"]
			asset.Purpose = "project_asset"
			assets[asset.ID] = asset
		}},
		{name: "unsafe upload", mutate: func(_ *BrandConfig, assets map[string]BrandAsset) {
			asset := assets["brand-bg-upload"]
			asset.Safe = false
			assets[asset.ID] = asset
		}},
		{name: "unsafe built-in", mutate: func(_ *BrandConfig, assets map[string]BrandAsset) {
			asset := assets["login-logo"]
			asset.Safe = false
			assets[asset.ID] = asset
		}},
	}
	for _, test := range tests {
		test := test
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			config, assets := validBrandFixture()
			test.mutate(&config, assets)
			if err := ValidateBrandConfig(config, assets); err == nil {
				t.Fatal("ValidateBrandConfig accepted an unsafe asset reference")
			}
		})
	}
}

func TestResolveEffectiveBrandUsesWholeValidCandidatePrecedence(t *testing.T) {
	t.Parallel()

	published, assets := validBrandFixture()
	published.Title = "Published"
	env := cloneBrandFixture(published)
	env.Title = "Environment"
	builtIn := cloneBrandFixture(published)
	builtIn.Title = "Built in"
	for name, candidate := range map[string]BrandConfig{"published": published, "environment": env, "built-in": builtIn} {
		if err := ValidateBrandConfig(candidate, assets); err != nil {
			t.Fatalf("%s fixture must be validated before resolution: %v", name, err)
		}
	}

	if got := ResolveEffectiveBrand(&published, env, builtIn); got.Title != "Published" {
		t.Fatalf("published precedence title = %q", got.Title)
	}

	invalidPublished := cloneBrandFixture(published)
	invalidPublished.Title = " invalid "
	if got := ResolveEffectiveBrand(&invalidPublished, env, builtIn); got.Title != "Environment" {
		t.Fatalf("invalid published fallback title = %q", got.Title)
	}

	invalidEnv := cloneBrandFixture(env)
	invalidEnv.FormSide = "center"
	if got := ResolveEffectiveBrand(&invalidPublished, invalidEnv, builtIn); got.Title != "Built in" {
		t.Fatalf("invalid environment fallback title = %q", got.Title)
	}
}

func TestResolveEffectiveBrandRejectsInvalidPublishedAssetCandidate(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name   string
		mutate func(*BrandConfig)
	}{
		{name: "unknown", mutate: func(config *BrandConfig) { config.Assets[BrandAssetSlotBackground] = "missing" }},
		{name: "private", mutate: func(config *BrandConfig) {
			asset := config.AssetCatalog["brand-bg-upload"]
			asset.Visibility = BrandAssetVisibilityPrivate
			config.AssetCatalog[asset.ID] = asset
		}},
		{name: "wrong kind", mutate: func(config *BrandConfig) {
			asset := config.AssetCatalog["brand-bg-upload"]
			asset.Kind = BrandAssetKindLogo
			config.AssetCatalog[asset.ID] = asset
		}},
		{name: "unapproved", mutate: func(config *BrandConfig) {
			asset := config.AssetCatalog["brand-bg-upload"]
			asset.Approved = false
			config.AssetCatalog[asset.ID] = asset
		}},
		{name: "unsafe", mutate: func(config *BrandConfig) {
			asset := config.AssetCatalog["brand-bg-upload"]
			asset.Safe = false
			config.AssetCatalog[asset.ID] = asset
		}},
		{name: "missing catalog", mutate: func(config *BrandConfig) { config.AssetCatalog = nil }},
	}

	for _, test := range tests {
		test := test
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			published, _ := validBrandFixture()
			published.Title = "Published"
			test.mutate(&published)
			env, _ := validBrandFixture()
			env.Title = "Environment"
			env.ProductName = "Environment Product"
			builtIn, _ := validBrandFixture()
			builtIn.Title = "Built in"

			got := ResolveEffectiveBrand(&published, env, builtIn)
			if !reflect.DeepEqual(got, env) {
				t.Fatalf("invalid published asset candidate resolved to %#v, want whole environment candidate %#v", got, env)
			}
		})
	}
}

func TestResolveEffectiveBrandRejectsInvalidEnvironmentAssetCandidate(t *testing.T) {
	t.Parallel()

	invalidPublished := BrandConfig{}
	env, _ := validBrandFixture()
	env.Title = "Environment"
	asset := env.AssetCatalog["brand-bg-upload"]
	asset.Safe = false
	env.AssetCatalog[asset.ID] = asset
	builtIn, _ := validBrandFixture()
	builtIn.Title = "Built in"

	if got := ResolveEffectiveBrand(&invalidPublished, env, builtIn); !reflect.DeepEqual(got, builtIn) {
		t.Fatalf("invalid environment asset candidate did not fall back as a whole: %#v", got)
	}
}

func TestResolveEffectiveBrandFallsBackToOwnedSafeDefault(t *testing.T) {
	t.Parallel()

	invalid := BrandConfig{}
	got := ResolveEffectiveBrand(&invalid, invalid, invalid)
	if err := ValidateBrandConfig(got, nil); err != nil {
		t.Fatalf("hard-coded safe default is invalid: %v", err)
	}
	if got.ProductName == "" || got.Title == "" {
		t.Fatal("hard-coded safe default must remain usable without assets")
	}

	got.Assets[BrandAssetSlotLogo] = "caller-mutation"
	got.AssetCatalog["caller-mutation"] = BrandAsset{ID: "caller-mutation"}
	again := ResolveEffectiveBrand(&invalid, invalid, invalid)
	if _, exists := again.Assets[BrandAssetSlotLogo]; exists {
		t.Fatal("safe default map escaped package ownership")
	}
	if _, exists := again.AssetCatalog["caller-mutation"]; exists {
		t.Fatal("safe default runtime catalog escaped package ownership")
	}
}

func TestResolveEffectiveBrandDoesNotMutateOrAliasInputs(t *testing.T) {
	t.Parallel()

	published, _ := validBrandFixture()
	env := cloneBrandFixture(published)
	builtIn := cloneBrandFixture(published)
	beforePublished := cloneBrandFixture(published)
	beforeEnv := cloneBrandFixture(env)
	beforeBuiltIn := cloneBrandFixture(builtIn)

	got := ResolveEffectiveBrand(&published, env, builtIn)
	got.Assets[BrandAssetSlotLogo] = "caller-mutation"
	asset := got.AssetCatalog["login-logo"]
	asset.Safe = false
	got.AssetCatalog[asset.ID] = asset

	if !reflect.DeepEqual(published, beforePublished) || !reflect.DeepEqual(env, beforeEnv) || !reflect.DeepEqual(builtIn, beforeBuiltIn) {
		t.Fatal("ResolveEffectiveBrand mutated an input candidate")
	}
	if published.Assets[BrandAssetSlotLogo] == "caller-mutation" {
		t.Fatal("ResolveEffectiveBrand returned an aliased assets map")
	}
	if !published.AssetCatalog["login-logo"].Safe {
		t.Fatal("ResolveEffectiveBrand returned an aliased runtime asset catalog")
	}
}

func validBrandFixture() (BrandConfig, map[string]BrandAsset) {
	assets := map[string]BrandAsset{
		"login-logo": {
			ID:         "login-logo",
			Source:     BrandAssetSourceBuiltIn,
			Kind:       BrandAssetKindLogo,
			Visibility: BrandAssetVisibilityPublic,
			Purpose:    BrandAssetPurposeAuthBrand,
			Safe:       true,
		},
		"brand-bg-upload": {
			ID:         "brand-bg-upload",
			Source:     BrandAssetSourceUpload,
			Kind:       BrandAssetKindBackground,
			Visibility: BrandAssetVisibilityPublic,
			Purpose:    BrandAssetPurposeAuthBrand,
			Approved:   true,
			Safe:       true,
		},
	}
	return BrandConfig{
		ProductName:               "YK Web Generator",
		Title:                     "Welcome back",
		Subtitle:                  "Build and publish your next site.",
		Copyright:                 "© 2026 YK Web Generator",
		LogoAlt:                   "YK Web Generator",
		Assets:                    map[BrandAssetSlot]string{BrandAssetSlotLogo: "login-logo", BrandAssetSlotBackground: "brand-bg-upload"},
		AssetCatalog:              cloneAssetFixture(assets),
		FormSide:                  BrandFormSideRight,
		DesktopVisualWidthPercent: 56,
		FormMaxWidthPX:            440,
		FocalPoint:                BrandFocalPoint{X: 48, Y: 52},
		Overlay:                   BrandOverlay{Color: "#10233dcc", Opacity: 0.32, BlurPX: 4},
		MobileImageStrategy:       BrandMobileImageStrategyBanner,
		Theme: BrandTheme{
			SurfaceMode:  BrandSurfaceModeLight,
			AccentColor:  "#2563eb",
			FocusColor:   "token:focus-ring",
			SurfaceColor: "#ffffff",
			TextColor:    "#172033",
		},
	}, assets
}

func cloneBrandFixture(config BrandConfig) BrandConfig {
	clone := config
	clone.Assets = make(map[BrandAssetSlot]string, len(config.Assets))
	for slot, assetID := range config.Assets {
		clone.Assets[slot] = assetID
	}
	clone.AssetCatalog = cloneAssetFixture(config.AssetCatalog)
	return clone
}

func cloneAssetFixture(assets map[string]BrandAsset) map[string]BrandAsset {
	clone := make(map[string]BrandAsset, len(assets))
	for id, asset := range assets {
		clone[id] = asset
	}
	return clone
}
