package studioproject

import "errors"

const maxStyleThemes = 8

type styleTheme struct {
	Name   string `json:"name"`
	Values []struct {
		TokenID string `json:"tokenId"`
		Value   any    `json:"value"`
	} `json:"values"`
}

// 主题只保存值，不复制类型。未知或已删除的令牌不可通过主题绕过样式白名单。
func validTokenValue(kind string, value any) bool {
	switch kind {
	case "spacing":
		kind = "padding"
	case "margin":
		kind = "marginTop"
	case "color", "radius", "fontSize", "fontFamily", "weight", "lineHeight":
	default:
		return false
	}
	return validStyleValue(kind, value)
}

func (c *designCheck) validateStyleThemes(themes []styleTheme) error {
	names := make(map[string]bool, len(themes))
	for _, theme := range themes {
		name := trimDesignText(theme.Name)
		if !validRequiredText(theme.Name, 32) || names[name] {
			return errors.New("主题名称无效或重复。")
		}
		names[name] = true
		if len(theme.Values) == 0 || len(theme.Values) > len(c.tokens) {
			return errors.New("主题令牌数量无效。")
		}
		seen := make(map[string]bool, len(theme.Values))
		for _, item := range theme.Values {
			if seen[item.TokenID] || !validTokenValue(c.tokens[item.TokenID], item.Value) {
				return errors.New("主题令牌缺失、重复或值无效。")
			}
			seen[item.TokenID] = true
		}
	}
	return nil
}
