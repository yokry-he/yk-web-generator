package authn

import (
	"fmt"
	"math"
	"strings"
	"unicode"
	"unicode/utf8"
)

type BrandAssetSource string

const (
	BrandAssetSourceBuiltIn BrandAssetSource = "built_in"
	BrandAssetSourceUpload  BrandAssetSource = "upload"
)

func (source BrandAssetSource) valid() bool {
	return source == BrandAssetSourceBuiltIn || source == BrandAssetSourceUpload
}

type BrandAssetKind string

const (
	BrandAssetKindLogo       BrandAssetKind = "logo"
	BrandAssetKindBackground BrandAssetKind = "background"
	BrandAssetKindFavicon    BrandAssetKind = "favicon"
)

func (kind BrandAssetKind) valid() bool {
	return kind == BrandAssetKindLogo || kind == BrandAssetKindBackground || kind == BrandAssetKindFavicon
}

type BrandAssetVisibility string

const (
	BrandAssetVisibilityPublic  BrandAssetVisibility = "public"
	BrandAssetVisibilityPrivate BrandAssetVisibility = "private"
)

func (visibility BrandAssetVisibility) valid() bool {
	return visibility == BrandAssetVisibilityPublic || visibility == BrandAssetVisibilityPrivate
}

type BrandAssetPurpose string

const BrandAssetPurposeAuthBrand BrandAssetPurpose = "auth_brand"

type BrandAssetSlot string

const (
	BrandAssetSlotLogo             BrandAssetSlot = "logo"
	BrandAssetSlotLogoDark         BrandAssetSlot = "logo_dark"
	BrandAssetSlotFavicon          BrandAssetSlot = "favicon"
	BrandAssetSlotBackground       BrandAssetSlot = "background"
	BrandAssetSlotBackgroundMobile BrandAssetSlot = "background_mobile"
)

func (slot BrandAssetSlot) expectedKind() (BrandAssetKind, bool) {
	switch slot {
	case BrandAssetSlotLogo, BrandAssetSlotLogoDark:
		return BrandAssetKindLogo, true
	case BrandAssetSlotFavicon:
		return BrandAssetKindFavicon, true
	case BrandAssetSlotBackground, BrandAssetSlotBackgroundMobile:
		return BrandAssetKindBackground, true
	default:
		return "", false
	}
}

type BrandFormSide string

const (
	BrandFormSideLeft  BrandFormSide = "left"
	BrandFormSideRight BrandFormSide = "right"
)

func (side BrandFormSide) valid() bool {
	return side == BrandFormSideLeft || side == BrandFormSideRight
}

type BrandMobileImageStrategy string

const (
	BrandMobileImageStrategyBanner BrandMobileImageStrategy = "banner"
	BrandMobileImageStrategyCrop   BrandMobileImageStrategy = "crop"
	BrandMobileImageStrategyHidden BrandMobileImageStrategy = "hidden"
)

func (strategy BrandMobileImageStrategy) valid() bool {
	switch strategy {
	case BrandMobileImageStrategyBanner, BrandMobileImageStrategyCrop, BrandMobileImageStrategyHidden:
		return true
	default:
		return false
	}
}

type BrandSurfaceMode string

const (
	BrandSurfaceModeLight BrandSurfaceMode = "light"
	BrandSurfaceModeDark  BrandSurfaceMode = "dark"
)

func (mode BrandSurfaceMode) valid() bool {
	return mode == BrandSurfaceModeLight || mode == BrandSurfaceModeDark
}

// BrandAsset is a public descriptor, not a storage record. It deliberately has
// no provider/object key. Uploaded references must be public, approved, safe,
// and scoped to auth_brand; built-ins are trusted only through their stable
// catalog descriptor and still require public/safe/auth_brand metadata.
type BrandAsset struct {
	ID         string               `json:"id"`
	Source     BrandAssetSource     `json:"source"`
	Kind       BrandAssetKind       `json:"kind"`
	Visibility BrandAssetVisibility `json:"visibility"`
	Purpose    BrandAssetPurpose    `json:"purpose"`
	Approved   bool                 `json:"approved"`
	Safe       bool                 `json:"safe"`
}

type BrandFocalPoint struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

type BrandOverlay struct {
	Color   string  `json:"color"`
	Opacity float64 `json:"opacity"`
	BlurPX  float64 `json:"blurPx"`
}

type BrandTheme struct {
	SurfaceMode  BrandSurfaceMode `json:"surfaceMode"`
	AccentColor  string           `json:"accentColor"`
	FocusColor   string           `json:"focusColor"`
	SurfaceColor string           `json:"surfaceColor"`
	TextColor    string           `json:"textColor"`
}

// BrandConfig is one complete login-brand candidate. Resolution never merges
// fields across candidates: a malformed published or environment candidate is
// discarded as a whole.
type BrandConfig struct {
	ProductName               string                    `json:"productName"`
	Title                     string                    `json:"title"`
	Subtitle                  string                    `json:"subtitle"`
	Copyright                 string                    `json:"copyright"`
	LogoAlt                   string                    `json:"logoAlt"`
	Assets                    map[BrandAssetSlot]string `json:"assets"`
	AssetCatalog              map[string]BrandAsset     `json:"-"`
	FormSide                  BrandFormSide             `json:"formSide"`
	DesktopVisualWidthPercent float64                   `json:"desktopVisualWidthPercent"`
	FormMaxWidthPX            uint16                    `json:"formMaxWidthPx"`
	FocalPoint                BrandFocalPoint           `json:"focalPoint"`
	Overlay                   BrandOverlay              `json:"overlay"`
	MobileImageStrategy       BrandMobileImageStrategy  `json:"mobileImageStrategy"`
	Theme                     BrandTheme                `json:"theme"`
}

// ValidateBrandConfig validates one self-contained candidate and its explicit
// public asset catalog without mutating either input.
func ValidateBrandConfig(config BrandConfig, assets map[string]BrandAsset) error {
	if err := validateBrandConfigStructure(config); err != nil {
		return err
	}
	return validateBrandAssetCatalog(config, assets)
}

func validateBrandConfigStructure(config BrandConfig) error {
	if err := validateBrandText("productName", config.ProductName, 1, 80); err != nil {
		return err
	}
	if err := validateBrandText("title", config.Title, 1, 120); err != nil {
		return err
	}
	if err := validateBrandText("subtitle", config.Subtitle, 0, 240); err != nil {
		return err
	}
	if err := validateBrandText("copyright", config.Copyright, 0, 160); err != nil {
		return err
	}
	logoMinimum := 0
	if config.Assets[BrandAssetSlotLogo] != "" || config.Assets[BrandAssetSlotLogoDark] != "" {
		logoMinimum = 1
	}
	if err := validateBrandText("logoAlt", config.LogoAlt, logoMinimum, 120); err != nil {
		return err
	}
	if !config.FormSide.valid() {
		return invalidBrand("formSide has an unsupported value")
	}
	if !config.MobileImageStrategy.valid() {
		return invalidBrand("mobileImageStrategy has an unsupported value")
	}
	if !config.Theme.SurfaceMode.valid() {
		return invalidBrand("surfaceMode has an unsupported value")
	}

	if !inFiniteRange(config.DesktopVisualWidthPercent, 35, 70) {
		return invalidBrand("desktopVisualWidthPercent must be between 35 and 70")
	}
	if config.FormMaxWidthPX < 280 || config.FormMaxWidthPX > 720 {
		return invalidBrand("formMaxWidthPx must be between 280 and 720")
	}
	if !inFiniteRange(config.FocalPoint.X, 0, 100) || !inFiniteRange(config.FocalPoint.Y, 0, 100) {
		return invalidBrand("focalPoint coordinates must be between 0 and 100")
	}
	if !inFiniteRange(config.Overlay.Opacity, 0, 1) {
		return invalidBrand("overlay opacity must be between 0 and 1")
	}
	if !inFiniteRange(config.Overlay.BlurPX, 0, 24) {
		return invalidBrand("overlay blur must be between 0 and 24 pixels")
	}

	if !validBrandOverlayColor(config.Overlay.Color) {
		return invalidBrand("overlay.color must be a hexadecimal color or known semantic token")
	}
	accent, accentOK := resolveBrandThemeColor(config.Theme.AccentColor)
	focus, focusOK := resolveBrandThemeColor(config.Theme.FocusColor)
	surface, surfaceOK := resolveBrandThemeColor(config.Theme.SurfaceColor)
	text, textOK := resolveBrandThemeColor(config.Theme.TextColor)
	if !accentOK || !focusOK || !surfaceOK || !textOK {
		return invalidBrand("theme colors must be opaque hexadecimal colors or known semantic tokens")
	}
	if contrastRatio(text, surface) < 4.5 {
		return invalidBrand("theme text and surface contrast must be at least 4.5")
	}
	if contrastRatio(focus, surface) < 3 {
		return invalidBrand("theme focus and surface contrast must be at least 3")
	}
	if contrastRatio(accent, surface) < 3 {
		return invalidBrand("theme accent and surface contrast must be at least 3")
	}

	for slot, assetID := range config.Assets {
		_, validSlot := slot.expectedKind()
		if !validSlot {
			return invalidBrand("asset reference uses an unsupported slot")
		}
		if !validBrandAssetID(assetID) {
			return invalidBrand("asset reference has a malformed ID")
		}
	}

	return nil
}

func validateBrandAssetCatalog(config BrandConfig, assets map[string]BrandAsset) error {
	for slot, assetID := range config.Assets {
		expectedKind, _ := slot.expectedKind()
		asset, exists := assets[assetID]
		if !exists {
			return invalidBrand("asset reference is unknown")
		}
		if asset.ID != assetID || !validBrandAssetID(asset.ID) {
			return invalidBrand("asset descriptor ID does not match its catalog key")
		}
		if !asset.Source.valid() || !asset.Kind.valid() || !asset.Visibility.valid() {
			return invalidBrand("asset descriptor has an unsupported enum value")
		}
		if asset.Kind != expectedKind {
			return invalidBrand("asset kind does not match its configured slot")
		}
		if asset.Visibility != BrandAssetVisibilityPublic || asset.Purpose != BrandAssetPurposeAuthBrand || !asset.Safe {
			return invalidBrand("asset is not a safe public authentication-brand asset")
		}
		if asset.Source == BrandAssetSourceUpload && !asset.Approved {
			return invalidBrand("uploaded asset is not approved")
		}
	}

	return nil
}

// ResolveEffectiveBrand returns the first whole valid candidate in published,
// environment, built-in order. Loaders must attach the exact runtime asset
// catalog used by ValidateBrandConfig before passing an asset-bearing candidate
// here. Missing or unsafe runtime descriptors invalidate the whole candidate;
// every return value owns both its references and runtime catalog.
func ResolveEffectiveBrand(published *BrandConfig, env, builtIn BrandConfig) BrandConfig {
	if published != nil && ValidateBrandConfig(*published, published.AssetCatalog) == nil {
		return cloneBrandConfig(*published)
	}
	if ValidateBrandConfig(env, env.AssetCatalog) == nil {
		return cloneBrandConfig(env)
	}
	if ValidateBrandConfig(builtIn, builtIn.AssetCatalog) == nil {
		return cloneBrandConfig(builtIn)
	}
	return safeDefaultBrandConfig()
}

func cloneBrandConfig(config BrandConfig) BrandConfig {
	clone := config
	clone.Assets = make(map[BrandAssetSlot]string, len(config.Assets))
	for slot, assetID := range config.Assets {
		clone.Assets[slot] = assetID
	}
	clone.AssetCatalog = make(map[string]BrandAsset, len(config.AssetCatalog))
	for assetID, asset := range config.AssetCatalog {
		clone.AssetCatalog[assetID] = asset
	}
	return clone
}

func safeDefaultBrandConfig() BrandConfig {
	return BrandConfig{
		ProductName:               "YK Web Generator",
		Title:                     "Welcome back",
		Subtitle:                  "Sign in to continue.",
		Copyright:                 "© YK Web Generator",
		Assets:                    make(map[BrandAssetSlot]string),
		AssetCatalog:              make(map[string]BrandAsset),
		FormSide:                  BrandFormSideRight,
		DesktopVisualWidthPercent: 56,
		FormMaxWidthPX:            440,
		FocalPoint:                BrandFocalPoint{X: 50, Y: 50},
		Overlay:                   BrandOverlay{Color: "#ffffff", Opacity: 0, BlurPX: 0},
		MobileImageStrategy:       BrandMobileImageStrategyHidden,
		Theme: BrandTheme{
			SurfaceMode:  BrandSurfaceModeLight,
			AccentColor:  "#2563eb",
			FocusColor:   "#2563eb",
			SurfaceColor: "#ffffff",
			TextColor:    "#172033",
		},
	}
}

func validateBrandText(name, value string, minimum, maximum int) error {
	if !utf8.ValidString(value) || strings.TrimSpace(value) != value {
		return invalidBrand(name + " must be valid UTF-8 without surrounding whitespace")
	}
	length := utf8.RuneCountInString(value)
	if length < minimum || length > maximum {
		return invalidBrand(fmt.Sprintf("%s must contain between %d and %d characters", name, minimum, maximum))
	}
	for _, current := range value {
		if unicode.IsControl(current) {
			return invalidBrand(name + " must not contain control characters")
		}
	}
	return nil
}

func inFiniteRange(value, minimum, maximum float64) bool {
	return !math.IsNaN(value) && !math.IsInf(value, 0) && value >= minimum && value <= maximum
}

type brandRGB struct {
	red   float64
	green float64
	blue  float64
}

func validBrandOverlayColor(value string) bool {
	if strings.HasPrefix(value, "token:") {
		_, ok := brandSemanticTokenHex(value)
		return ok
	}
	return validHexColor(value, true)
}

func resolveBrandThemeColor(value string) (brandRGB, bool) {
	if strings.HasPrefix(value, "token:") {
		resolved, ok := brandSemanticTokenHex(value)
		if !ok {
			return brandRGB{}, false
		}
		value = resolved
	}
	if !validHexColor(value, false) {
		return brandRGB{}, false
	}
	digits := value[1:]
	if len(digits) == 3 {
		return brandRGB{
			red:   float64(hexNibble(digits[0]) * 17),
			green: float64(hexNibble(digits[1]) * 17),
			blue:  float64(hexNibble(digits[2]) * 17),
		}, true
	}
	return brandRGB{
		red:   float64(hexNibble(digits[0])*16 + hexNibble(digits[1])),
		green: float64(hexNibble(digits[2])*16 + hexNibble(digits[3])),
		blue:  float64(hexNibble(digits[4])*16 + hexNibble(digits[5])),
	}, true
}

func brandSemanticTokenHex(value string) (string, bool) {
	switch value {
	case "token:accent-primary":
		return "#2563eb", true
	case "token:focus-ring":
		return "#1d4ed8", true
	case "token:surface-light":
		return "#ffffff", true
	case "token:text-primary":
		return "#172033", true
	case "token:surface-dark":
		return "#111827", true
	case "token:text-inverse":
		return "#f9fafb", true
	case "token:accent-light":
		return "#60a5fa", true
	case "token:focus-light":
		return "#93c5fd", true
	default:
		return "", false
	}
}

func validHexColor(value string, allowAlpha bool) bool {
	if !strings.HasPrefix(value, "#") {
		return false
	}
	digits := value[1:]
	validLength := len(digits) == 3 || len(digits) == 6
	if allowAlpha {
		validLength = validLength || len(digits) == 4 || len(digits) == 8
	}
	if !validLength {
		return false
	}
	for index := range digits {
		if !isHexColorDigit(digits[index]) {
			return false
		}
	}
	return true
}

func isHexColorDigit(value byte) bool {
	return (value >= '0' && value <= '9') || (value >= 'a' && value <= 'f') || (value >= 'A' && value <= 'F')
}

func hexNibble(value byte) byte {
	switch {
	case value >= '0' && value <= '9':
		return value - '0'
	case value >= 'a' && value <= 'f':
		return value - 'a' + 10
	default:
		return value - 'A' + 10
	}
}

func contrastRatio(first, second brandRGB) float64 {
	firstLuminance := relativeLuminance(first)
	secondLuminance := relativeLuminance(second)
	if firstLuminance < secondLuminance {
		firstLuminance, secondLuminance = secondLuminance, firstLuminance
	}
	return (firstLuminance + 0.05) / (secondLuminance + 0.05)
}

func relativeLuminance(color brandRGB) float64 {
	return 0.2126*linearSRGB(color.red) + 0.7152*linearSRGB(color.green) + 0.0722*linearSRGB(color.blue)
}

func linearSRGB(channel float64) float64 {
	channel /= 255
	if channel <= 0.04045 {
		return channel / 12.92
	}
	return math.Pow((channel+0.055)/1.055, 2.4)
}

func validBrandAssetID(value string) bool {
	if len(value) == 0 || len(value) > 64 || strings.TrimSpace(value) != value {
		return false
	}
	for index, current := range value {
		if (current >= 'a' && current <= 'z') || (current >= 'A' && current <= 'Z') || (current >= '0' && current <= '9') {
			continue
		}
		if index > 0 && (current == '-' || current == '_' || current == '.') {
			continue
		}
		return false
	}
	return true
}

func invalidBrand(detail string) error {
	return fmt.Errorf("%w: %s", ErrInvalidBrandConfig, detail)
}
