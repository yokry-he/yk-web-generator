package storage

import "strings"

// schemaAdoptionVersionAllowed 是 deliberate allowlist，不从 migration 编号或 SQL
// 形状推断权限。002/003/005 已审计为纯 schema DDL；004 含 UPDATE backfill，不能只凭
// information_schema 证明其数据后置条件。
func schemaAdoptionVersionAllowed(version string) bool {
	switch version {
	case "002", "003", "005":
		return true
	default:
		return false
	}
}

// schemaAdoptionSQLIsDDLOnly 是 allowlist 之外的独立 fail-closed 门禁。scanner
// quote-aware 地切分 statement，只接受 CREATE TABLE / ALTER TABLE，并拒绝注释、
// SELECT/DML/管理语句以及引号内分号。后续 migration 若需要 seed 或 backfill，必须
// 关闭 schema-only adoption，或增加可验证的数据后置条件，不能只勾一个 flag。
func schemaAdoptionSQLIsDDLOnly(upSQL string) bool {
	statements, ok := scanSchemaAdoptionStatements(upSQL)
	if !ok || len(statements) == 0 {
		return false
	}
	for _, words := range statements {
		if len(words) < 2 || (words[0] != "create" && words[0] != "alter") || words[1] != "table" {
			return false
		}
		for _, word := range words {
			if schemaAdoptionEmbeddedSideEffectKeyword(word) {
				return false
			}
		}
	}
	return true
}

func scanSchemaAdoptionStatements(sql string) ([][]string, bool) {
	statements := make([][]string, 0)
	words := make([]string, 0)
	flush := func() {
		if len(words) > 0 {
			statements = append(statements, words)
			words = nil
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
		}
		if isMigrationSQLIdentifierStart(ch) {
			start := offset
			offset++
			for offset < len(sql) && isMigrationSQLIdentifierPart(sql[offset]) {
				offset++
			}
			words = append(words, strings.ToLower(sql[start:offset]))
			continue
		}
		// Punctuation and numeric literals cannot establish statement safety; the
		// surrounding keyword classification remains authoritative.
		offset++
	}
	flush()
	return statements, true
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

func schemaAdoptionEmbeddedSideEffectKeyword(word string) bool {
	switch word {
	case "select", "import", "discard", "exchange":
		return true
	default:
		return false
	}
}
