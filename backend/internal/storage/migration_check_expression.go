package storage

import (
	"fmt"
	"strconv"
	"strings"
)

// CHECK parser 只在共享 lexer 之上实现当前 SchemaCheck 的受控布尔语法，不接受函数、
// 算术或尾随 token。解析失败由 migration_schema.go 转为包含 constraint 的 mismatch。

type checkExpressionNode struct {
	kind     string
	value    string
	children []*checkExpressionNode
}

func checkExpressionsEqual(required, inspected string) (bool, error) {
	want, err := canonicalCheckExpression(required)
	if err != nil {
		return false, fmt.Errorf("invalid required CHECK expression: %w", err)
	}
	got, err := canonicalCheckExpression(inspected)
	if err != nil {
		return false, fmt.Errorf("invalid inspected CHECK expression: %w", err)
	}
	return want == got, nil
}

func canonicalCheckExpression(expression string) (string, error) {
	tokens, err := tokenizeMigrationSQLExpression(expression)
	if err != nil {
		return "", err
	}
	parser := checkExpressionParser{tokens: tokens}
	node, err := parser.parseExpression()
	if err != nil {
		return "", err
	}
	if token := parser.current(); token.kind != migrationSQLTokenEOF {
		return "", fmt.Errorf("unexpected trailing token %q at offset %d", token.value, token.offset)
	}
	var canonical strings.Builder
	node.writeCanonical(&canonical)
	return canonical.String(), nil
}

type checkExpressionParser struct {
	tokens []migrationSQLToken
	index  int
}

func (parser *checkExpressionParser) parseExpression() (*checkExpressionNode, error) {
	return parser.parseOr()
}

func (parser *checkExpressionParser) parseOr() (*checkExpressionNode, error) {
	left, err := parser.parseAnd()
	if err != nil {
		return nil, err
	}
	for parser.matchWord("or") {
		right, err := parser.parseAnd()
		if err != nil {
			return nil, err
		}
		left = mergeCheckBoolean("or", left, right)
	}
	return left, nil
}

func (parser *checkExpressionParser) parseAnd() (*checkExpressionNode, error) {
	left, err := parser.parsePredicate()
	if err != nil {
		return nil, err
	}
	for parser.matchWord("and") {
		right, err := parser.parsePredicate()
		if err != nil {
			return nil, err
		}
		left = mergeCheckBoolean("and", left, right)
	}
	return left, nil
}

func (parser *checkExpressionParser) parsePredicate() (*checkExpressionNode, error) {
	left, err := parser.parsePrimary()
	if err != nil {
		return nil, err
	}
	if token := parser.current(); token.kind == migrationSQLTokenOperator && isCheckComparison(token.value) {
		parser.index++
		right, err := parser.parseScalar()
		if err != nil {
			return nil, err
		}
		return &checkExpressionNode{kind: "comparison", value: token.value, children: []*checkExpressionNode{left, right}}, nil
	}
	if parser.matchWord("in") {
		if _, err := parser.consume(migrationSQLTokenLeftParen, "expected '(' after IN"); err != nil {
			return nil, err
		}
		values := []*checkExpressionNode{left}
		value, err := parser.parseScalar()
		if err != nil {
			return nil, err
		}
		values = append(values, value)
		for parser.match(migrationSQLTokenComma) {
			value, err = parser.parseScalar()
			if err != nil {
				return nil, err
			}
			values = append(values, value)
		}
		if _, err := parser.consume(migrationSQLTokenRightParen, "expected ')' after IN values"); err != nil {
			return nil, err
		}
		return &checkExpressionNode{kind: "in", children: values}, nil
	}
	if parser.matchWord("is") {
		kind := "is_null"
		if parser.matchWord("not") {
			kind = "is_not_null"
		}
		if !parser.matchWord("null") {
			token := parser.current()
			return nil, fmt.Errorf("expected NULL after IS or IS NOT at offset %d, got %q", token.offset, token.value)
		}
		return &checkExpressionNode{kind: kind, children: []*checkExpressionNode{left}}, nil
	}
	return left, nil
}

func (parser *checkExpressionParser) parsePrimary() (*checkExpressionNode, error) {
	if parser.match(migrationSQLTokenLeftParen) {
		node, err := parser.parseExpression()
		if err != nil {
			return nil, err
		}
		if _, err := parser.consume(migrationSQLTokenRightParen, "expected ')' to close expression"); err != nil {
			return nil, err
		}
		return node, nil
	}
	return parser.parseScalar()
}

func (parser *checkExpressionParser) parseScalar() (*checkExpressionNode, error) {
	token := parser.current()
	switch token.kind {
	case migrationSQLTokenWord:
		if !token.quotedIdentifier && isCheckKeyword(token.value) {
			break
		}
		parser.index++
		return &checkExpressionNode{kind: "identifier", value: token.value}, nil
	case migrationSQLTokenNumber:
		parser.index++
		return &checkExpressionNode{kind: "number", value: token.value}, nil
	case migrationSQLTokenString:
		parser.index++
		return &checkExpressionNode{kind: "string", value: token.value}, nil
	}
	return nil, fmt.Errorf("expected identifier or literal at offset %d, got %q", token.offset, token.value)
}

func (parser *checkExpressionParser) current() migrationSQLToken {
	if parser.index >= len(parser.tokens) {
		return migrationSQLToken{kind: migrationSQLTokenEOF}
	}
	return parser.tokens[parser.index]
}
func (parser *checkExpressionParser) match(kind migrationSQLTokenKind) bool {
	if parser.current().kind != kind {
		return false
	}
	parser.index++
	return true
}
func (parser *checkExpressionParser) matchWord(word string) bool {
	token := parser.current()
	if token.kind != migrationSQLTokenWord || token.quotedIdentifier || token.value != word {
		return false
	}
	parser.index++
	return true
}
func (parser *checkExpressionParser) consume(kind migrationSQLTokenKind, message string) (migrationSQLToken, error) {
	token := parser.current()
	if token.kind != kind {
		return migrationSQLToken{}, fmt.Errorf("%s at offset %d, got %q", message, token.offset, token.value)
	}
	parser.index++
	return token, nil
}

// mergeCheckBoolean 复用已建立的同类节点并原地追加，避免长 AND/OR 链每次复制累计 children。
func mergeCheckBoolean(kind string, left, right *checkExpressionNode) *checkExpressionNode {
	if left.kind != kind {
		left = &checkExpressionNode{kind: kind, children: []*checkExpressionNode{left}}
	}
	if right.kind == kind {
		left.children = append(left.children, right.children...)
	} else {
		left.children = append(left.children, right)
	}
	return left
}

func (node *checkExpressionNode) writeCanonical(result *strings.Builder) {
	result.WriteString(node.kind)
	if node.value != "" {
		result.WriteByte(':')
		result.WriteString(strconv.Quote(node.value))
	}
	if len(node.children) == 0 {
		return
	}
	result.WriteByte('(')
	for index, child := range node.children {
		if index > 0 {
			result.WriteByte(',')
		}
		child.writeCanonical(result)
	}
	result.WriteByte(')')
}

func isCheckComparison(operator string) bool {
	switch operator {
	case "=", "<>", ">", ">=", "<", "<=":
		return true
	default:
		return false
	}
}

func isCheckKeyword(word string) bool {
	switch word {
	case "and", "or", "in", "is", "not", "null":
		return true
	default:
		return false
	}
}
