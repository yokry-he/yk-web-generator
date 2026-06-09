package generator

import (
	"fmt"
	"regexp"
	"sort"
)

const MacroSyntax = "$M{namespace.key}"

var macroPattern = regexp.MustCompile(`\$M\{([a-zA-Z0-9_.-]+)\}`)

func ScanTemplateVariables(content string) []string {
	matches := macroPattern.FindAllStringSubmatch(content, -1)
	seen := map[string]bool{}
	keys := []string{}
	for _, match := range matches {
		if len(match) < 2 || seen[match[1]] {
			continue
		}
		seen[match[1]] = true
		keys = append(keys, match[1])
	}
	sort.Strings(keys)
	return keys
}

func RenderTemplate(content string, values map[string]string) (string, error) {
	var missing []string
	rendered := macroPattern.ReplaceAllStringFunc(content, func(token string) string {
		match := macroPattern.FindStringSubmatch(token)
		if len(match) < 2 {
			return token
		}
		value, ok := values[match[1]]
		if !ok {
			missing = append(missing, match[1])
			return token
		}
		return value
	})
	if len(missing) > 0 {
		sort.Strings(missing)
		return "", fmt.Errorf("missing template variables: %v", missing)
	}
	return rendered, nil
}
