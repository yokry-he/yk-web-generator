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
	want, err = normalizeGeneratedSearchedCASE(want)
	if err != nil {
		return false, fmt.Errorf("invalid required generated expression: %w", err)
	}
	got, err = normalizeGeneratedSearchedCASE(got)
	if err != nil {
		return false, fmt.Errorf("invalid inspected generated expression: %w", err)
	}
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

// normalizeGeneratedSearchedCASE 只处理 MySQL information_schema 对 searched
// CASE 的稳定渲染差异：MySQL 会给整个 WHEN condition 增加括号。这里要求 CASE
// 占据完整表达式并验证 WHEN/THEN/ELSE/END 骨架，只剥离完整包住 condition 的
// 括号；condition 内部以及 THEN/ELSE result 的分组保持不变。
func normalizeGeneratedSearchedCASE(tokens []migrationSQLToken) ([]migrationSQLToken, error) {
	caseIndex := -1
	for index, token := range tokens {
		if generatedExpressionKeyword(token, "case") {
			caseIndex = index
			break
		}
	}
	if caseIndex == -1 {
		return tokens, nil
	}
	if caseIndex != 0 {
		return nil, fmt.Errorf("CASE is only supported as the complete generated expression")
	}
	for index := 0; index+1 < len(tokens); index++ {
		if tokens[index].kind != migrationSQLTokenOperator || tokens[index+1].kind != migrationSQLTokenOperator {
			continue
		}
		pair := tokens[index].value + tokens[index+1].value
		if pair == "/*" || pair == "*/" || pair == "--" {
			return nil, fmt.Errorf("SQL comments are not supported in generated CASE expressions")
		}
	}

	normalized := make([]migrationSQLToken, 0, len(tokens))
	normalized = append(normalized, tokens[0])
	index := 1
	seenWhen := false
	seenElse := false
	for {
		if index >= len(tokens) {
			return nil, fmt.Errorf("searched CASE is missing END")
		}
		if generatedExpressionKeyword(tokens[index], "when") {
			if seenElse {
				return nil, fmt.Errorf("WHEN cannot follow ELSE in searched CASE")
			}
			seenWhen = true
			normalized = append(normalized, tokens[index])
			conditionStart := index + 1
			thenIndex, err := findGeneratedCASEBoundary(tokens, conditionStart, "then")
			if err != nil {
				return nil, err
			}
			if thenIndex == conditionStart {
				return nil, fmt.Errorf("searched CASE WHEN condition is empty")
			}
			condition := stripMigrationSQLOuterParentheses(tokens[conditionStart:thenIndex])
			normalized = append(normalized, condition...)
			normalized = append(normalized, tokens[thenIndex])

			resultStart := thenIndex + 1
			boundary, err := findGeneratedCASEResultBoundary(tokens, resultStart)
			if err != nil {
				return nil, err
			}
			if boundary == resultStart {
				return nil, fmt.Errorf("searched CASE THEN result is empty")
			}
			normalized = append(normalized, tokens[resultStart:boundary]...)
			index = boundary
			continue
		}
		if generatedExpressionKeyword(tokens[index], "else") {
			if !seenWhen || seenElse {
				return nil, fmt.Errorf("searched CASE contains an invalid ELSE")
			}
			seenElse = true
			normalized = append(normalized, tokens[index])
			resultStart := index + 1
			endIndex, err := findGeneratedCASEBoundary(tokens, resultStart, "end")
			if err != nil {
				return nil, err
			}
			if endIndex == resultStart {
				return nil, fmt.Errorf("searched CASE ELSE result is empty")
			}
			normalized = append(normalized, tokens[resultStart:endIndex]...)
			index = endIndex
		}
		if generatedExpressionKeyword(tokens[index], "end") {
			if !seenWhen {
				return nil, fmt.Errorf("searched CASE requires at least one WHEN")
			}
			if index != len(tokens)-1 {
				return nil, fmt.Errorf("unexpected tokens after searched CASE END")
			}
			normalized = append(normalized, tokens[index])
			return normalized, nil
		}
		return nil, fmt.Errorf("only searched CASE WHEN expressions are supported")
	}
}

func findGeneratedCASEBoundary(tokens []migrationSQLToken, start int, keyword string) (int, error) {
	depth := 0
	for index := start; index < len(tokens); index++ {
		token := tokens[index]
		switch token.kind {
		case migrationSQLTokenLeftParen:
			depth++
		case migrationSQLTokenRightParen:
			depth--
			if depth < 0 {
				return 0, fmt.Errorf("unexpected ')' in searched CASE")
			}
		case migrationSQLTokenWord:
			if token.quotedIdentifier {
				continue
			}
			if token.value == "case" {
				return 0, fmt.Errorf("nested CASE is not supported in generated expressions")
			}
			if depth == 0 && token.value == keyword {
				return index, nil
			}
			if generatedCASEControlKeyword(token.value) {
				return 0, fmt.Errorf("expected %s before %s in searched CASE", keyword, token.value)
			}
		}
	}
	return 0, fmt.Errorf("searched CASE is missing %s", keyword)
}

func findGeneratedCASEResultBoundary(tokens []migrationSQLToken, start int) (int, error) {
	depth := 0
	for index := start; index < len(tokens); index++ {
		token := tokens[index]
		switch token.kind {
		case migrationSQLTokenLeftParen:
			depth++
		case migrationSQLTokenRightParen:
			depth--
			if depth < 0 {
				return 0, fmt.Errorf("unexpected ')' in searched CASE")
			}
		case migrationSQLTokenWord:
			if token.quotedIdentifier {
				continue
			}
			if token.value == "case" {
				return 0, fmt.Errorf("nested CASE is not supported in generated expressions")
			}
			if depth == 0 && (token.value == "when" || token.value == "else" || token.value == "end") {
				return index, nil
			}
			if generatedCASEControlKeyword(token.value) {
				return 0, fmt.Errorf("unexpected %s in searched CASE result", token.value)
			}
		}
	}
	return 0, fmt.Errorf("searched CASE is missing END")
}

func generatedExpressionKeyword(token migrationSQLToken, keyword string) bool {
	return token.kind == migrationSQLTokenWord && !token.quotedIdentifier && token.value == keyword
}

func generatedCASEControlKeyword(keyword string) bool {
	switch keyword {
	case "when", "then", "else", "end":
		return true
	default:
		return false
	}
}
