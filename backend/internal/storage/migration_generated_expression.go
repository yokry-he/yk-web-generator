package storage

import "fmt"

// generatedExpressionsEqual 比较安全词法 token，不尝试把函数表达式扩展成通用 SQL AST。
// 标识符/函数名在 lexer 中规范为小写，字符串内容保持原字节语义；最外层完整括号可忽略。
func generatedExpressionsEqual(required, inspected string) (bool, error) {
	want, err := tokenizeMigrationSQLExpression(required)
	if err != nil {
		return false, fmt.Errorf("invalid required generated expression: %w", err)
	}
	got, err := tokenizeMigrationSQLExpression(inspected)
	if err != nil {
		return false, fmt.Errorf("invalid inspected generated expression: %w", err)
	}
	want = stripMigrationSQLOuterParentheses(want)
	got = stripMigrationSQLOuterParentheses(got)
	if len(want) != len(got) {
		return false, nil
	}
	for index := range want {
		if want[index].kind != got[index].kind || want[index].value != got[index].value {
			return false, nil
		}
	}
	return true, nil
}

func stripMigrationSQLOuterParentheses(tokens []migrationSQLToken) []migrationSQLToken {
	body := tokens
	if len(body) > 0 && body[len(body)-1].kind == migrationSQLTokenEOF {
		body = body[:len(body)-1]
	}
	for len(body) >= 2 && body[0].kind == migrationSQLTokenLeftParen && body[len(body)-1].kind == migrationSQLTokenRightParen {
		depth := 0
		wrapsWhole := true
		for index, token := range body {
			switch token.kind {
			case migrationSQLTokenLeftParen:
				depth++
			case migrationSQLTokenRightParen:
				depth--
				if depth == 0 && index != len(body)-1 {
					wrapsWhole = false
				}
			}
		}
		if !wrapsWhole {
			break
		}
		body = body[1 : len(body)-1]
	}
	return body
}
