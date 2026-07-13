package storage

import (
	"fmt"
	"strings"
)

const (
	maxMigrationSQLExpressionBytes  = 16 * 1024
	maxMigrationSQLExpressionTokens = 2048
	maxMigrationSQLNestingDepth     = 64
)

type migrationSQLTokenKind uint8

const (
	migrationSQLTokenEOF migrationSQLTokenKind = iota
	migrationSQLTokenWord
	migrationSQLTokenNumber
	migrationSQLTokenString
	migrationSQLTokenLeftParen
	migrationSQLTokenRightParen
	migrationSQLTokenComma
	migrationSQLTokenOperator
)

type migrationSQLToken struct {
	kind             migrationSQLTokenKind
	value            string
	offset           int
	quotedIdentifier bool
}

// tokenizeMigrationSQLExpression 是迁移 schema 校验共享的有限词法层。它只识别当前
// 受版本控制 CHECK 与 generated expression 需要的 token，并在进入 parser/comparator
// 前限制输入大小、token 数和括号深度。未知字符和不平衡括号一律失败，不做字符串回退。
func tokenizeMigrationSQLExpression(expression string) ([]migrationSQLToken, error) {
	if len(expression) > maxMigrationSQLExpressionBytes {
		return nil, fmt.Errorf("expression exceeds %d-byte limit", maxMigrationSQLExpressionBytes)
	}
	tokens := make([]migrationSQLToken, 0, 16)
	nesting := 0
	appendToken := func(token migrationSQLToken) error {
		if len(tokens) >= maxMigrationSQLExpressionTokens {
			return fmt.Errorf("expression exceeds %d-token limit", maxMigrationSQLExpressionTokens)
		}
		tokens = append(tokens, token)
		return nil
	}
	for offset := 0; offset < len(expression); {
		if isMigrationSQLWhitespace(expression[offset]) {
			offset++
			continue
		}
		start := offset
		var token migrationSQLToken
		switch expression[offset] {
		case '(':
			nesting++
			if nesting > maxMigrationSQLNestingDepth {
				return nil, fmt.Errorf("expression exceeds %d-level nesting limit at offset %d", maxMigrationSQLNestingDepth, offset)
			}
			token = migrationSQLToken{kind: migrationSQLTokenLeftParen, value: "(", offset: offset}
			offset++
		case ')':
			nesting--
			if nesting < 0 {
				return nil, fmt.Errorf("unexpected ')' at offset %d", offset)
			}
			token = migrationSQLToken{kind: migrationSQLTokenRightParen, value: ")", offset: offset}
			offset++
		case ',':
			token = migrationSQLToken{kind: migrationSQLTokenComma, value: ",", offset: offset}
			offset++
		case '=':
			token = migrationSQLToken{kind: migrationSQLTokenOperator, value: "=", offset: offset}
			offset++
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
			token = migrationSQLToken{kind: migrationSQLTokenOperator, value: operator, offset: start}
		case '+', '-', '*', '/', '%':
			token = migrationSQLToken{kind: migrationSQLTokenOperator, value: expression[offset : offset+1], offset: offset}
			offset++
		case '\'':
			value, next, err := scanMigrationSQLString(expression, offset)
			if err != nil {
				return nil, err
			}
			token = migrationSQLToken{kind: migrationSQLTokenString, value: value, offset: offset}
			offset = next
		case '`':
			value, next, err := scanMigrationSQLIdentifier(expression, offset)
			if err != nil {
				return nil, err
			}
			token = migrationSQLToken{kind: migrationSQLTokenWord, value: strings.ToLower(value), offset: offset, quotedIdentifier: true}
			offset = next
		default:
			if isMigrationSQLDigit(expression[offset]) {
				offset++
				for offset < len(expression) && isMigrationSQLDigit(expression[offset]) {
					offset++
				}
				if offset < len(expression) && expression[offset] == '.' {
					offset++
					if offset >= len(expression) || !isMigrationSQLDigit(expression[offset]) {
						return nil, fmt.Errorf("numeric literal requires digits after decimal point at offset %d", start)
					}
					for offset < len(expression) && isMigrationSQLDigit(expression[offset]) {
						offset++
					}
				}
				token = migrationSQLToken{kind: migrationSQLTokenNumber, value: normalizeMigrationSQLNumber(expression[start:offset]), offset: start}
			} else if isMigrationSQLIdentifierStart(expression[offset]) {
				offset++
				for offset < len(expression) && isMigrationSQLIdentifierPart(expression[offset]) {
					offset++
				}
				word := expression[start:offset]
				if isMigrationSQLCharsetIntroducer(word) && offset < len(expression) && expression[offset] == '\'' {
					value, next, err := scanMigrationSQLString(expression, offset)
					if err != nil {
						return nil, err
					}
					token = migrationSQLToken{kind: migrationSQLTokenString, value: value, offset: start}
					offset = next
				} else if isMigrationSQLCharsetIntroducer(word) && offset+1 < len(expression) && expression[offset] == '\\' && expression[offset+1] == '\'' {
					// MySQL 8.4 CHECK_CLAUSE 会以 _latin1\'text\' 形式展示字符
					// literal；这里仅在 introducer 紧邻该 delimiter 时把它解码为 string token。
					value, next, err := scanMigrationSQLMetadataString(expression, offset)
					if err != nil {
						return nil, err
					}
					token = migrationSQLToken{kind: migrationSQLTokenString, value: value, offset: start}
					offset = next
				} else {
					token = migrationSQLToken{kind: migrationSQLTokenWord, value: strings.ToLower(word), offset: start}
				}
			} else {
				return nil, fmt.Errorf("unexpected character %q at offset %d", expression[offset], offset)
			}
		}
		if err := appendToken(token); err != nil {
			return nil, err
		}
	}
	if nesting != 0 {
		return nil, fmt.Errorf("unterminated parenthesized expression")
	}
	tokens = append(tokens, migrationSQLToken{kind: migrationSQLTokenEOF, offset: len(expression)})
	return tokens, nil
}

func scanMigrationSQLMetadataString(expression string, start int) (string, int, error) {
	var value strings.Builder
	for offset := start + 2; offset < len(expression); offset++ {
		if expression[offset] == '\\' && offset+1 < len(expression) && expression[offset+1] == '\'' {
			if offset+3 < len(expression) && expression[offset+2] == '\\' && expression[offset+3] == '\'' {
				value.WriteByte('\'')
				offset += 3
				continue
			}
			return value.String(), offset + 2, nil
		}
		value.WriteByte(expression[offset])
	}
	return "", 0, fmt.Errorf("unterminated information_schema string literal at offset %d", start)
}

func scanMigrationSQLString(expression string, start int) (string, int, error) {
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

func scanMigrationSQLIdentifier(expression string, start int) (string, int, error) {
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

func normalizeMigrationSQLNumber(value string) string {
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

func isMigrationSQLWhitespace(ch byte) bool {
	return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\f' || ch == '\v'
}
func isMigrationSQLDigit(ch byte) bool { return ch >= '0' && ch <= '9' }
func isMigrationSQLIdentifierStart(ch byte) bool {
	return ch == '_' || ch >= 'a' && ch <= 'z' || ch >= 'A' && ch <= 'Z'
}
func isMigrationSQLIdentifierPart(ch byte) bool {
	return isMigrationSQLIdentifierStart(ch) || isMigrationSQLDigit(ch) || ch == '$'
}

func isMigrationSQLCharsetIntroducer(word string) bool {
	if len(word) < 2 || word[0] != '_' {
		return false
	}
	for index := 1; index < len(word); index++ {
		if !isMigrationSQLDigit(word[index]) && !(word[index] >= 'a' && word[index] <= 'z') && !(word[index] >= 'A' && word[index] <= 'Z') {
			return false
		}
	}
	return true
}
