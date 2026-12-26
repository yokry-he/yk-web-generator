package studioproject

import (
	"slices"
	"strings"
)

// 旧文档可省略整个对象；对象内只有 languageSwitch 的零值合法，须区分 false 和缺项。
type presentation struct {
	Layout         string  `json:"layout"`
	Motion         string  `json:"motion"`
	Speed          int     `json:"speed"`
	Easing         string  `json:"easing"`
	Locale         string  `json:"locale"`
	LanguageSwitch *bool   `json:"languageSwitch"`
	BrandText      *string `json:"brandText"`
	FooterText     *string `json:"footerText"`
	Groups         []struct {
		ID    string `json:"id"`
		Label string `json:"label"`
	} `json:"groups"`
	Translations []struct {
		ID     string `json:"id"`
		Locale string `json:"locale"`
		Source string `json:"source"`
		Text   string `json:"text"`
	} `json:"translations"`
}

func (p presentation) valid() bool {
	if (p.BrandText != nil && !validRequiredText(*p.BrandText, 64)) ||
		(p.FooterText != nil && !validRequiredText(*p.FooterText, 180)) ||
		(p.Groups != nil && len(p.Groups) == 0) || (p.Translations != nil && len(p.Translations) == 0) {
		return false
	}
	// 编辑历史可能保留已删除页面和已变更的原文；展示和导出按当前页面、图层及原文精确匹配。
	groups := make(map[string]bool)
	for _, group := range p.Groups {
		if trimDesignText(group.ID) == "" || groups[group.ID] || !validRequiredText(group.Label, 24) {
			return false
		}
		groups[group.ID] = true
	}
	seen := make(map[[2]string]bool)
	for _, row := range p.Translations {
		key := [2]string{row.ID, row.Locale}
		if trimDesignText(row.ID) == "" || seen[key] || (row.Locale != "en" && row.Locale != "zh-TW") ||
			!validRequiredText(row.Source, 4000) || !validRequiredText(row.Text, 4000) || strings.Contains(row.Text, "{{") {
			return false
		}
		seen[key] = true
	}
	return slices.Contains([]string{"original", "classic", "top", "mixed", "double", "floating", "focus"}, p.Layout) &&
		slices.Contains([]string{"inherit", "off", "calm", "flow", "lively"}, p.Motion) &&
		p.Speed >= 50 && p.Speed <= 200 &&
		slices.Contains([]string{"standard", "out", "spring"}, p.Easing) &&
		slices.Contains([]string{"zh-CN", "zh-TW", "en"}, p.Locale) &&
		p.LanguageSwitch != nil
}
