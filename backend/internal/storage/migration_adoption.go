package storage

import "strings"

// schemaAdoptionVersionAllowed 是 deliberate allowlist，不从 migration 编号或 SQL
// 形状推断权限。002、003、005 至 012 已审计为纯 schema DDL；004 含 UPDATE backfill，不能只凭
// information_schema 证明其数据后置条件。
func schemaAdoptionVersionAllowed(version string) bool {
	switch version {
	case "002", "003", "005", "006", "007", "008", "009", "010", "011", "012":
		return true
	default:
		return false
	}
}

// schemaAdoptionSQLIsDDLOnly 是 allowlist 之外的独立 fail-closed 门禁。scanner
// quote-aware 地切分 statement，只接受当前已审计迁移采用的 CREATE TABLE 显式定义，
// 以及 nullable ADD COLUMN、ADD KEY/UNIQUE KEY、ADD CHECK。其他 ALTER/CREATE 变体、
// 注释和引号内分号全部拒绝；未来扩展必须先增加可验证的 schema/data 后置条件。
func schemaAdoptionSQLIsDDLOnly(upSQL string) bool {
	statements, ok := scanSchemaAdoptionStatements(upSQL)
	if !ok || len(statements) == 0 {
		return false
	}
	for _, statement := range statements {
		if !schemaAdoptionCreateTableDefinition(statement) && !schemaAdoptionAlterTableAddOnly(statement) {
			return false
		}
	}
	return true
}

type schemaAdoptionToken struct {
	word   string
	symbol byte
	depth  int
}

func scanSchemaAdoptionStatements(sql string) ([][]schemaAdoptionToken, bool) {
	statements := make([][]schemaAdoptionToken, 0)
	tokens := make([]schemaAdoptionToken, 0)
	depth := 0
	flush := func() {
		if len(tokens) > 0 {
			statements = append(statements, tokens)
			tokens = nil
		}
	}
	for offset := 0; offset < len(sql); {
		ch := sql[offset]
		if isMigrationSQLWhitespace(ch) {
			offset++
			continue
		}
		if ch == '#' || (ch == '-' && offset+1 < len(sql) && sql[offset+1] == '-') || (ch == '/' && offset+1 < len(sql) && sql[offset+1] == '*') {
			return nil, false
		}
		switch ch {
		case ';':
			if depth != 0 {
				return nil, false
			}
			flush()
			offset++
			continue
		case '\'', '`':
			next, ok := scanSchemaAdoptionQuoted(sql, offset, ch)
			if !ok {
				return nil, false
			}
			offset = next
			continue
		case '"':
			// ANSI_QUOTES changes double-quote meaning; adoption does not guess sql_mode.
			return nil, false
		case '(':
			tokens = append(tokens, schemaAdoptionToken{symbol: ch, depth: depth})
			depth++
			offset++
			continue
		case ')':
			if depth == 0 {
				return nil, false
			}
			depth--
			tokens = append(tokens, schemaAdoptionToken{symbol: ch, depth: depth})
			offset++
			continue
		case ',':
			tokens = append(tokens, schemaAdoptionToken{symbol: ch, depth: depth})
			offset++
			continue
		}
		if isMigrationSQLIdentifierStart(ch) {
			start := offset
			offset++
			for offset < len(sql) && isMigrationSQLIdentifierPart(sql[offset]) {
				offset++
			}
			tokens = append(tokens, schemaAdoptionToken{word: strings.ToLower(sql[start:offset]), depth: depth})
			continue
		}
		// Punctuation and numeric literals cannot establish statement safety; the
		// surrounding keyword classification remains authoritative.
		offset++
	}
	if depth != 0 {
		return nil, false
	}
	flush()
	return statements, true
}

func schemaAdoptionCreateTableDefinition(tokens []schemaAdoptionToken) bool {
	if len(tokens) < 9 || !schemaAdoptionWordsEqual(tokens, "create", "table", "if", "not", "exists") || tokens[5].depth != 0 || tokens[5].word == "" || tokens[6].symbol != '(' || tokens[6].depth != 0 {
		return false
	}
	closing := -1
	for index := 7; index < len(tokens); index++ {
		if tokens[index].symbol == ')' && tokens[index].depth == 0 {
			closing = index
			break
		}
	}
	if closing <= 7 {
		return false
	}
	for _, token := range tokens[closing+1:] {
		if token.symbol != 0 {
			return false
		}
	}
	suffix := schemaAdoptionTopLevelWords(tokens[closing+1:])
	return len(suffix) == 0 || schemaAdoptionStringsEqual(suffix, "engine", "innodb", "default", "charset", "utf8mb4", "collate", "utf8mb4_0900_ai_ci", "comment")
}

func schemaAdoptionAlterTableAddOnly(tokens []schemaAdoptionToken) bool {
	if len(tokens) < 7 || !schemaAdoptionWordsEqual(tokens, "alter", "table") || tokens[2].depth != 0 || tokens[2].word == "" {
		return false
	}
	clauses := schemaAdoptionSplitTopLevelClauses(tokens[3:])
	if len(clauses) == 0 {
		return false
	}
	for _, clause := range clauses {
		words := schemaAdoptionTopLevelWords(clause)
		switch {
		case len(words) == 8 && words[0] == "add" && words[1] == "column" && words[2] != "" && words[3] != "" && words[4] == "null" && words[5] == "comment" && words[6] == "after" && words[7] != "":
		case len(words) == 3 && words[0] == "add" && words[1] == "key" && words[2] != "" && schemaAdoptionHasTopLevelParentheses(clause):
		case len(words) == 4 && words[0] == "add" && words[1] == "unique" && words[2] == "key" && words[3] != "" && schemaAdoptionHasTopLevelParentheses(clause):
		case len(words) == 4 && words[0] == "add" && words[1] == "constraint" && words[2] != "" && words[3] == "check" && schemaAdoptionHasTopLevelParentheses(clause):
		default:
			return false
		}
	}
	return true
}

func schemaAdoptionWordsEqual(tokens []schemaAdoptionToken, words ...string) bool {
	if len(tokens) < len(words) {
		return false
	}
	for index, word := range words {
		if tokens[index].depth != 0 || tokens[index].word != word {
			return false
		}
	}
	return true
}

func schemaAdoptionStringsEqual(got []string, want ...string) bool {
	if len(got) != len(want) {
		return false
	}
	for index := range want {
		if got[index] != want[index] {
			return false
		}
	}
	return true
}

func schemaAdoptionTopLevelWords(tokens []schemaAdoptionToken) []string {
	words := make([]string, 0, len(tokens))
	for _, token := range tokens {
		if token.depth == 0 && token.word != "" {
			words = append(words, token.word)
		}
	}
	return words
}

func schemaAdoptionSplitTopLevelClauses(tokens []schemaAdoptionToken) [][]schemaAdoptionToken {
	clauses := make([][]schemaAdoptionToken, 0)
	start := 0
	for index, token := range tokens {
		if token.symbol != ',' || token.depth != 0 {
			continue
		}
		if index == start {
			return nil
		}
		clauses = append(clauses, tokens[start:index])
		start = index + 1
	}
	if start >= len(tokens) {
		return nil
	}
	return append(clauses, tokens[start:])
}

func schemaAdoptionHasTopLevelParentheses(tokens []schemaAdoptionToken) bool {
	for _, token := range tokens {
		if token.symbol == '(' && token.depth == 0 {
			return true
		}
	}
	return false
}

func scanSchemaAdoptionQuoted(sql string, start int, delimiter byte) (int, bool) {
	for offset := start + 1; offset < len(sql); offset++ {
		if sql[offset] == ';' {
			return 0, false
		}
		if delimiter == '\'' && sql[offset] == '\\' {
			if offset+1 >= len(sql) || sql[offset+1] == ';' {
				return 0, false
			}
			offset++
			continue
		}
		if sql[offset] != delimiter {
			continue
		}
		if offset+1 < len(sql) && sql[offset+1] == delimiter {
			offset++
			continue
		}
		return offset + 1, true
	}
	return 0, false
}
