package storage

import (
	"fmt"
	"strconv"
	"strings"
)

// CHECK 表达式解析器刻意只覆盖 generator.SchemaCheck 当前允许使用的受控语法。
// 它不是通用 SQL parser：遇到函数调用、算术或尾随 token 时会返回错误，由迁移
// 验收层转成包含约束名的 schema mismatch，避免退回字符串比较造成假相等。

type checkTokenKind uint8

const (
	checkTokenEOF checkTokenKind = iota
	checkTokenIdentifier
	checkTokenNumber
	checkTokenString
	checkTokenLeftParen
	checkTokenRightParen
	checkTokenComma
	checkTokenComparison
	checkTokenAnd
	checkTokenOr
	checkTokenIn
	checkTokenIs
	checkTokenNot
	checkTokenNull
)

type checkToken struct {
	kind   checkTokenKind
	value  string
	offset int
}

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
	tokens, err := tokenizeCheckExpression(expression)
	if err != nil {
		return "", err
	}
	parser := checkExpressionParser{tokens: tokens}
	node, err := parser.parseExpression()
	if err != nil {
		return "", err
	}
	if token := parser.current(); token.kind != checkTokenEOF {
		return "", fmt.Errorf("unexpected trailing token %q at offset %d", token.value, token.offset)
	}
	return node.canonical(), nil
}

func tokenizeCheckExpression(expression string) ([]checkToken, error) {
	tokens := make([]checkToken, 0, 16)
	for offset := 0; offset < len(expression); {
		if isCheckWhitespace(expression[offset]) {
			offset++
			continue
		}
		start := offset
		switch expression[offset] {
		case '(':
			tokens = append(tokens, checkToken{kind: checkTokenLeftParen, value: "(", offset: offset})
			offset++
			continue
		case ')':
			tokens = append(tokens, checkToken{kind: checkTokenRightParen, value: ")", offset: offset})
			offset++
			continue
		case ',':
			tokens = append(tokens, checkToken{kind: checkTokenComma, value: ",", offset: offset})
			offset++
			continue
		case '=':
			tokens = append(tokens, checkToken{kind: checkTokenComparison, value: "=", offset: offset})
			offset++
			continue
		case '>', '<', '!':
			operator := expression[offset : offset+1]
			offset++
			if offset < len(expression) && expression[offset] == '=' {
				operator += "="
				offset++
			} else if operator == "<" && offset < len(expression) && expression[offset] == '>' {
				operator = "<>"
				offset++
			}
			if operator == "!" {
				return nil, fmt.Errorf("unexpected character '!' at offset %d", start)
			}
			if operator == "!=" {
				operator = "<>"
			}
			tokens = append(tokens, checkToken{kind: checkTokenComparison, value: operator, offset: start})
			continue
		case '\'':
			value, next, err := scanCheckString(expression, offset)
			if err != nil {
				return nil, err
			}
			tokens = append(tokens, checkToken{kind: checkTokenString, value: value, offset: offset})
			offset = next
			continue
		case '`':
			value, next, err := scanCheckIdentifier(expression, offset)
			if err != nil {
				return nil, err
			}
			tokens = append(tokens, checkToken{kind: checkTokenIdentifier, value: strings.ToLower(value), offset: offset})
			offset = next
			continue
		}
		if isCheckDigit(expression[offset]) {
			offset++
			for offset < len(expression) && isCheckDigit(expression[offset]) {
				offset++
			}
			if offset < len(expression) && expression[offset] == '.' {
				offset++
				if offset >= len(expression) || !isCheckDigit(expression[offset]) {
					return nil, fmt.Errorf("numeric literal requires digits after decimal point at offset %d", start)
				}
				for offset < len(expression) && isCheckDigit(expression[offset]) {
					offset++
				}
			}
			tokens = append(tokens, checkToken{kind: checkTokenNumber, value: normalizeCheckNumber(expression[start:offset]), offset: start})
			continue
		}
		if isCheckIdentifierStart(expression[offset]) {
			offset++
			for offset < len(expression) && isCheckIdentifierPart(expression[offset]) {
				offset++
			}
			word := expression[start:offset]
			if strings.EqualFold(word, "_utf8mb4") && offset < len(expression) && expression[offset] == '\'' {
				value, next, err := scanCheckString(expression, offset)
				if err != nil {
					return nil, err
				}
				tokens = append(tokens, checkToken{kind: checkTokenString, value: value, offset: start})
				offset = next
				continue
			}
			kind := checkKeywordKind(word)
			value := strings.ToLower(word)
			tokens = append(tokens, checkToken{kind: kind, value: value, offset: start})
			continue
		}
		return nil, fmt.Errorf("unexpected character %q at offset %d", expression[offset], offset)
	}
	return append(tokens, checkToken{kind: checkTokenEOF, offset: len(expression)}), nil
}

func scanCheckString(expression string, start int) (string, int, error) {
	var value strings.Builder
	for offset := start + 1; offset < len(expression); offset++ {
		ch := expression[offset]
		if ch == '\\' {
			if offset+1 >= len(expression) {
				return "", 0, fmt.Errorf("unterminated escape in string literal at offset %d", start)
			}
			offset++
			value.WriteByte(decodeMySQLStringEscape(expression[offset]))
			continue
		}
		if ch == '\'' {
			if offset+1 < len(expression) && expression[offset+1] == '\'' {
				value.WriteByte('\'')
				offset++
				continue
			}
			return value.String(), offset + 1, nil
		}
		value.WriteByte(ch)
	}
	return "", 0, fmt.Errorf("unterminated string literal at offset %d", start)
}

func decodeMySQLStringEscape(ch byte) byte {
	switch ch {
	case '0':
		return 0
	case 'b':
		return '\b'
	case 'n':
		return '\n'
	case 'r':
		return '\r'
	case 't':
		return '\t'
	case 'Z':
		return 26
	default:
		return ch
	}
}

func scanCheckIdentifier(expression string, start int) (string, int, error) {
	var value strings.Builder
	for offset := start + 1; offset < len(expression); offset++ {
		if expression[offset] != '`' {
			value.WriteByte(expression[offset])
			continue
		}
		if offset+1 < len(expression) && expression[offset+1] == '`' {
			value.WriteByte('`')
			offset++
			continue
		}
		if value.Len() == 0 {
			return "", 0, fmt.Errorf("empty quoted identifier at offset %d", start)
		}
		return value.String(), offset + 1, nil
	}
	return "", 0, fmt.Errorf("unterminated quoted identifier at offset %d", start)
}

func checkKeywordKind(word string) checkTokenKind {
	switch strings.ToUpper(word) {
	case "AND":
		return checkTokenAnd
	case "OR":
		return checkTokenOr
	case "IN":
		return checkTokenIn
	case "IS":
		return checkTokenIs
	case "NOT":
		return checkTokenNot
	case "NULL":
		return checkTokenNull
	default:
		return checkTokenIdentifier
	}
}

type checkExpressionParser struct {
	tokens []checkToken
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
	for parser.match(checkTokenOr) {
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
	for parser.match(checkTokenAnd) {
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
	if token := parser.current(); token.kind == checkTokenComparison {
		parser.index++
		right, err := parser.parseScalar()
		if err != nil {
			return nil, err
		}
		return &checkExpressionNode{kind: "comparison", value: token.value, children: []*checkExpressionNode{left, right}}, nil
	}
	if parser.match(checkTokenIn) {
		if _, err := parser.consume(checkTokenLeftParen, "expected '(' after IN"); err != nil {
			return nil, err
		}
		values := []*checkExpressionNode{left}
		value, err := parser.parseScalar()
		if err != nil {
			return nil, err
		}
		values = append(values, value)
		for parser.match(checkTokenComma) {
			value, err = parser.parseScalar()
			if err != nil {
				return nil, err
			}
			values = append(values, value)
		}
		if _, err := parser.consume(checkTokenRightParen, "expected ')' after IN values"); err != nil {
			return nil, err
		}
		return &checkExpressionNode{kind: "in", children: values}, nil
	}
	if parser.match(checkTokenIs) {
		kind := "is_null"
		if parser.match(checkTokenNot) {
			kind = "is_not_null"
		}
		if _, err := parser.consume(checkTokenNull, "expected NULL after IS or IS NOT"); err != nil {
			return nil, err
		}
		return &checkExpressionNode{kind: kind, children: []*checkExpressionNode{left}}, nil
	}
	return left, nil
}

func (parser *checkExpressionParser) parsePrimary() (*checkExpressionNode, error) {
	if parser.match(checkTokenLeftParen) {
		node, err := parser.parseExpression()
		if err != nil {
			return nil, err
		}
		if _, err := parser.consume(checkTokenRightParen, "expected ')' to close expression"); err != nil {
			return nil, err
		}
		return node, nil
	}
	return parser.parseScalar()
}

func (parser *checkExpressionParser) parseScalar() (*checkExpressionNode, error) {
	token := parser.current()
	switch token.kind {
	case checkTokenIdentifier:
		parser.index++
		return &checkExpressionNode{kind: "identifier", value: token.value}, nil
	case checkTokenNumber:
		parser.index++
		return &checkExpressionNode{kind: "number", value: token.value}, nil
	case checkTokenString:
		parser.index++
		return &checkExpressionNode{kind: "string", value: token.value}, nil
	default:
		return nil, fmt.Errorf("expected identifier or literal at offset %d, got %q", token.offset, token.value)
	}
}

func (parser *checkExpressionParser) current() checkToken {
	if parser.index >= len(parser.tokens) {
		return checkToken{kind: checkTokenEOF}
	}
	return parser.tokens[parser.index]
}

func (parser *checkExpressionParser) match(kind checkTokenKind) bool {
	if parser.current().kind != kind {
		return false
	}
	parser.index++
	return true
}

func (parser *checkExpressionParser) consume(kind checkTokenKind, message string) (checkToken, error) {
	token := parser.current()
	if token.kind != kind {
		return checkToken{}, fmt.Errorf("%s at offset %d, got %q", message, token.offset, token.value)
	}
	parser.index++
	return token, nil
}

func mergeCheckBoolean(kind string, left, right *checkExpressionNode) *checkExpressionNode {
	children := make([]*checkExpressionNode, 0, 4)
	if left.kind == kind {
		children = append(children, left.children...)
	} else {
		children = append(children, left)
	}
	if right.kind == kind {
		children = append(children, right.children...)
	} else {
		children = append(children, right)
	}
	return &checkExpressionNode{kind: kind, children: children}
}

func (node *checkExpressionNode) canonical() string {
	var result strings.Builder
	result.WriteString(node.kind)
	if node.value != "" {
		result.WriteByte(':')
		result.WriteString(strconv.Quote(node.value))
	}
	if len(node.children) > 0 {
		result.WriteByte('(')
		for index, child := range node.children {
			if index > 0 {
				result.WriteByte(',')
			}
			result.WriteString(child.canonical())
		}
		result.WriteByte(')')
	}
	return result.String()
}

func normalizeCheckNumber(value string) string {
	parts := strings.SplitN(value, ".", 2)
	integer := strings.TrimLeft(parts[0], "0")
	if integer == "" {
		integer = "0"
	}
	if len(parts) == 1 {
		return integer
	}
	fraction := strings.TrimRight(parts[1], "0")
	if fraction == "" {
		return integer
	}
	return integer + "." + fraction
}

func isCheckWhitespace(ch byte) bool {
	return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\f' || ch == '\v'
}

func isCheckDigit(ch byte) bool { return ch >= '0' && ch <= '9' }

func isCheckIdentifierStart(ch byte) bool {
	return ch == '_' || ch >= 'a' && ch <= 'z' || ch >= 'A' && ch <= 'Z'
}

func isCheckIdentifierPart(ch byte) bool {
	return isCheckIdentifierStart(ch) || isCheckDigit(ch) || ch == '$'
}
