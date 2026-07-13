package storage

import (
	"errors"
	"strings"
	"testing"

	"yk-web-generator/backend/internal/generator"
)

func TestVerifyMigrationSchemaAcceptsSemanticallyEquivalentCheckExpressions(t *testing.T) {
	for _, test := range []struct {
		name     string
		expected string
		actual   string
	}{
		{
			name:     "mysql_parenthesizes_boolean_tree",
			expected: "(kind = 'official' AND owner_id IS NULL) OR (kind = 'personal' AND owner_id IS NOT NULL)",
			actual:   "(((`kind` = _utf8mb4'official') and (`owner_id` is null)) or ((`kind` = _utf8mb4'personal') and (`owner_id` is not null)))",
		},
		{name: "in", expected: "status IN ('draft', 'archived')", actual: "((`status` in (_utf8mb4'draft',_utf8mb4'archived')))"},
		{name: "mysql_84_information_schema_escaped_literals", expected: "status IN ('draft', 'archived')", actual: "((`status` in (_latin1\\'draft\\',_latin1\\'archived\\')))"},
		{name: "greater_than", expected: "schema_version > 0", actual: "((`schema_version` > 0))"},
		{name: "greater_than_or_equal", expected: "byte_size >= 0", actual: "(`byte_size` >= 0)"},
		{name: "less_than", expected: "retry_count < 3", actual: "(`retry_count` < 03.0)"},
		{name: "less_than_or_equal", expected: "retry_count <= 3", actual: "(`retry_count` <= 3)"},
		{name: "not_equal_alias", expected: "status <> 'draft'", actual: "(`status` != _utf8mb4'draft')"},
		{
			name:     "literal_content_is_opaque",
			expected: "label = 'A AND (_utf8mb4)'",
			actual:   "(`label` = _utf8mb4'A AND (_utf8mb4)')",
		},
		{
			name:     "doubled_quote_escape",
			expected: "label = 'owner''s AND (x)'",
			actual:   "(`label` = _utf8mb4'owner''s AND (x)')",
		},
		{
			name:     "backslash_quote_escape",
			expected: `label = 'owner\'s'`,
			actual:   "(`label` = _utf8mb4'owner\\'s')",
		},
		{name: "backtick_identifier", expected: "Owner_ID IS NULL", actual: "(`owner_id` is null)"},
	} {
		t.Run(test.name, func(t *testing.T) {
			if err := verifyCheckExpression(t, test.expected, test.actual); err != nil {
				t.Fatalf("equivalent CHECK rejected: %v", err)
			}
		})
	}
}

func TestCheckExpressionLimitsFailClosed(t *testing.T) {
	for _, test := range []struct {
		name       string
		expression string
	}{
		{name: "bytes", expression: "label = '" + strings.Repeat("x", 16*1024) + "'"},
		{name: "tokens", expression: strings.Repeat("a OR ", 1025) + "a"},
		{name: "nesting", expression: strings.Repeat("(", 65) + "a" + strings.Repeat(")", 65)},
	} {
		t.Run(test.name, func(t *testing.T) {
			if _, err := canonicalCheckExpression(test.expression); err == nil {
				t.Fatal("expected stable CHECK complexity error")
			}
		})
	}
}

func TestCheckExpressionLongLegalBooleanChain(t *testing.T) {
	expression := strings.Repeat("a OR ", 300) + "a"
	if _, err := canonicalCheckExpression(expression); err != nil {
		t.Fatalf("bounded legal boolean chain rejected: %v", err)
	}
}

func TestVerifyMigrationSchemaRejectsDifferentOrInvalidCheckExpressions(t *testing.T) {
	for _, test := range []struct {
		name     string
		expected string
		actual   string
		detail   string
	}{
		{name: "and_or_precedence", expected: "(a OR b) AND c", actual: "a OR (b AND c)", detail: "required CHECK expression differs"},
		{name: "literal_value", expected: "kind = 'official'", actual: "kind = 'personal'", detail: "required CHECK expression differs"},
		{name: "literal_case", expected: "kind = 'official'", actual: "kind = 'OFFICIAL'", detail: "required CHECK expression differs"},
		{name: "charset_text_inside_literal", expected: "label = 'A AND (_utf8mb4)'", actual: "label = 'A AND ()'", detail: "required CHECK expression differs"},
		{name: "is_null", expected: "owner_id IS NULL", actual: "owner_id IS NOT NULL", detail: "required CHECK expression differs"},
		{name: "trailing_tokens", expected: "schema_version > 0", actual: "schema_version > 0 garbage", detail: "invalid inspected CHECK expression"},
		{name: "unsupported_function", expected: "owner_id > 0", actual: "coalesce(owner_id, 0) > 0", detail: "invalid inspected CHECK expression"},
		{name: "unterminated_string", expected: "kind = 'official'", actual: "kind = 'official", detail: "invalid inspected CHECK expression"},
	} {
		t.Run(test.name, func(t *testing.T) {
			err := verifyCheckExpression(t, test.expected, test.actual)
			if !errors.Is(err, ErrMigrationSchemaMismatch) {
				t.Fatalf("expected schema mismatch, got %v", err)
			}
			if !strings.Contains(err.Error(), "check chk_test_expression") {
				t.Fatalf("mismatch lacks constraint context: %v", err)
			}
			if !strings.Contains(err.Error(), test.detail) {
				t.Fatalf("mismatch lacks stable detail %q: %v", test.detail, err)
			}
		})
	}
}

func verifyCheckExpression(t *testing.T, expected, actual string) error {
	t.Helper()
	tables := assetSchemaTables()
	if len(tables) == 0 {
		t.Fatal("asset schema fixture is empty")
	}
	tables[0].Checks = []generator.SchemaCheck{{Name: "chk_test_expression", Expression: expected}}
	steps := schemaVerificationSteps(tables)
	if len(steps[5].rows) != 1 {
		t.Fatalf("expected one CHECK fixture row, got %d", len(steps[5].rows))
	}
	steps[5].rows[0][2] = actual
	fake := &scriptedDB{steps: steps}
	err := verifyMigrationSchema(t.Context(), fake, "test", tables)
	fake.assertDone(t)
	return err
}
