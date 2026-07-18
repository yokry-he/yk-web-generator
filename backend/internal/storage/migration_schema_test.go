package storage

import (
	"context"
	"database/sql/driver"
	"errors"
	"strings"
	"testing"

	"yk-web-generator/backend/internal/generator"
)

func TestVerifyMigrationSchemaRejectsRequiredObjectMismatch(t *testing.T) {
	tables := generator.BuilderPersistenceMigration().Tables
	for _, test := range []struct {
		name string
		edit func([]dbStep)
	}{
		{"missing_primary_key", func(steps []dbStep) {
			steps[3].rows = removeRows(steps[3].rows, func(row []driver.Value) bool { return row[1] == "PRIMARY" })
		}},
		{"wrong_index_order_and_unique", func(steps []dbStep) {
			for _, row := range steps[3].rows {
				if row[1] != "PRIMARY" {
					row[2], row[3] = int64(1), int64(9)
					break
				}
			}
		}},
		{"generated_expression_storage", func(steps []dbStep) {
			for _, row := range steps[2].rows {
				if row[6] != "" && row[6] != nil {
					row[5], row[6] = "VIRTUAL GENERATED", "wrong_expression"
					break
				}
			}
		}},
		{"column_default", func(steps []dbStep) { steps[2].rows[0][4] = "unexpected_default" }},
		{"unexpected_extra", func(steps []dbStep) { steps[2].rows[0][5] = "auto_increment" }},
		{"foreign_key_action", func(steps []dbStep) {
			if len(steps[4].rows) > 0 {
				steps[4].rows[0][7] = "SET NULL"
			}
		}},
		{"foreign_key_column_order", func(steps []dbStep) {
			for i := 0; i+1 < len(steps[4].rows); i++ {
				if steps[4].rows[i][0] == steps[4].rows[i+1][0] {
					steps[4].rows[i][2], steps[4].rows[i+1][2] = steps[4].rows[i+1][2], steps[4].rows[i][2]
					break
				}
			}
		}},
		{"missing_check", func(steps []dbStep) {
			if len(steps[5].rows) > 0 {
				steps[5].rows = steps[5].rows[1:]
			}
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			steps := schemaVerificationSteps(tables)
			test.edit(steps)
			fake := &scriptedDB{steps: steps}
			err := verifyMigrationSchema(context.Background(), fake, "002", tables)
			if !errors.Is(err, ErrMigrationSchemaMismatch) {
				t.Fatalf("expected migration_schema_mismatch, got %v", err)
			}
			fake.assertDone(t)
		})
	}
}

func TestVerifyMigrationSchemaAllowsCustomerExtensionsAndScopesQueries(t *testing.T) {
	tables := assetSchemaTables()
	steps := schemaVerificationSteps(tables)
	steps[1].rows = append(steps[1].rows, []driver.Value{"customer_table", "InnoDB", "utf8mb4_0900_ai_ci", "BASE TABLE", "Customer extension."})
	steps[2].rows = append(steps[2].rows, []driver.Value{tables[0].Name, "customer_column", "varchar(32)", "YES", nil, "", "", "latin1", "latin1_swedish_ci", int64(999), "Customer extension."})
	steps[3].rows = append(steps[3].rows, []driver.Value{tables[0].Name, "customer_index", int64(1), int64(1), "customer_column", nil, nil, "A", "BTREE", "YES"})
	fake := &scriptedDB{steps: steps}
	if err := verifyMigrationSchema(context.Background(), fake, "001", tables); err != nil {
		t.Fatalf("extensions should be accepted: %v", err)
	}
	fake.assertDone(t)
	for _, call := range fake.calls {
		if call.kind == "query" && strings.Contains(call.query, "information_schema") {
			wantArgs := len(tables) + 1
			if strings.Contains(call.query, "table_constraints") {
				wantArgs++
				if len(call.args) > 1 && call.args[1] != "yk_test" {
					t.Fatalf("check query table schema mismatch: %v", call.args)
				}
			}
			if len(call.args) != wantArgs || call.args[0] != "yk_test" {
				t.Fatalf("query not scoped to current schema and required tables: %q args=%v", call.query, call.args)
			}
			if !strings.Contains(call.query, "table_name IN ("+strings.TrimSuffix(strings.Repeat("?,", len(tables)), ",")+")") {
				t.Fatalf("query lacks required-table IN filter: %s", call.query)
			}
		}
	}
}

func TestVerifyMigrationSchemaNormalizesMySQLGeneratedExpressionRendering(t *testing.T) {
	tables := generator.BuilderPersistenceMigration().Tables
	steps := schemaVerificationSteps(tables)
	changed := false
	for _, row := range steps[2].rows {
		if row[6] == "COALESCE(page_id, '')" {
			row[6] = "coalesce(`page_id`,_utf8mb4'')"
			changed = true
			break
		}
	}
	if !changed {
		t.Fatal("generated expression fixture missing")
	}
	fake := &scriptedDB{steps: steps}
	if err := verifyMigrationSchema(context.Background(), fake, "002", tables); err != nil {
		t.Fatalf("equivalent MySQL rendering rejected: %v", err)
	}
	fake.assertDone(t)
}

func TestVerifyMigrationSchemaUsesMySQLImplicitForeignKeyIndexContract(t *testing.T) {
	tables := generator.AuthenticationMigration().Tables
	steps := schemaVerificationSteps(tables)
	found := false
	for _, row := range steps[3].rows {
		if row[0] == "yk_auth_brand_configs" && row[1] == "fk_auth_brand_configs_creator" {
			found = true
			break
		}
	}
	if !found {
		t.Fatal("real MySQL implicit FK index fixture missing")
	}

	t.Run("canonical_mysql_rendering", func(t *testing.T) {
		fake := &scriptedDB{steps: schemaVerificationSteps(tables)}
		if err := verifyMigrationSchema(context.Background(), fake, "005", tables); err != nil {
			t.Fatalf("canonical MySQL implicit FK index rejected: %v", err)
		}
		fake.assertDone(t)
	})

	t.Run("missing_implicit_fk_index", func(t *testing.T) {
		missing := schemaVerificationSteps(tables)
		missing[3].rows = removeRows(missing[3].rows, func(row []driver.Value) bool {
			return row[0] == "yk_auth_brand_configs" && row[1] == "fk_auth_brand_configs_creator"
		})
		fake := &scriptedDB{steps: missing}
		err := verifyMigrationSchema(context.Background(), fake, "005", tables)
		if !errors.Is(err, ErrMigrationSchemaMismatch) || !strings.Contains(err.Error(), "index fk_auth_brand_configs_creator") {
			t.Fatalf("missing implicit FK index error=%v", err)
		}
		fake.assertDone(t)
	})
}

func TestGeneratedExpressionTokenComparisonSafelyNormalizesMySQLRendering(t *testing.T) {
	for _, test := range []struct {
		name, metadata, mysql string
		equal                 bool
		wantError             bool
	}{
		{name: "outer_parentheses", metadata: "schema_version > 0", mysql: "(`schema_version` > 0)", equal: true},
		{name: "in_values", metadata: "status in ('draft','archived')", mysql: "(`status` in (_utf8mb4'draft',_utf8mb4'archived'))", equal: true},
		{name: "string_right_parenthesis", metadata: "coalesce(label, ')')", mysql: "((coalesce(`label`, _utf8mb4')')))", equal: true},
		{
			name:     "mysql_case_when_condition_parentheses",
			metadata: "CASE WHEN status = 'published' THEN 1 ELSE NULL END",
			mysql:    "((case when (`status` = _utf8mb4'published') then 1 else NULL end))",
			equal:    true,
		},
		{
			name:     "multiple_when_conditions",
			metadata: "CASE WHEN status = 'draft' THEN 1 WHEN status = 'published' THEN 2 ELSE 0 END",
			mysql:    "case when (`status` = _utf8mb4'draft') then 1 when ((`status` = _utf8mb4'published')) then 2 else 0 end",
			equal:    true,
		},
		{
			name:     "deeply_nested_condition_parentheses",
			metadata: "CASE WHEN score > 0 THEN 1 ELSE 0 END",
			mysql:    "case when (((`score` > 0))) then 1 else 0 end",
			equal:    true,
		},
		{
			name:     "parenthesized_or_condition",
			metadata: "CASE WHEN a OR b THEN 1 ELSE 0 END",
			mysql:    "case when (`a` or `b`) then 1 else 0 end",
			equal:    true,
		},
		{
			name:     "and_or_grouping_differs",
			metadata: "CASE WHEN a OR (b AND c) THEN 1 ELSE 0 END",
			mysql:    "case when (`a` or `b`) and `c` then 1 else 0 end",
			equal:    false,
		},
		{
			name:     "string_parentheses_are_data",
			metadata: "CASE WHEN label = '(draft)' THEN 1 ELSE 0 END",
			mysql:    "case when (`label` = _utf8mb4'(draft)') then 1 else 0 end",
			equal:    true,
		},
		{name: "non_case_parentheses_remain_significant", metadata: "(a)+(b)", mysql: "a+(b)", equal: false},
		{name: "string_content_differs", metadata: "coalesce(a, '(x)')", mysql: "coalesce(a, 'x')", equal: false},
		{
			name:      "simple_case_is_unsupported",
			metadata:  "CASE status WHEN 'published' THEN 1 ELSE 0 END",
			mysql:     "CASE status WHEN 'published' THEN 1 ELSE 0 END",
			wantError: true,
		},
		{
			name:      "malformed_searched_case_fails_closed",
			metadata:  "CASE WHEN status = 'published' 1 ELSE 0 END",
			mysql:     "CASE WHEN status = 'published' 1 ELSE 0 END",
			wantError: true,
		},
		{
			name:      "nested_control_keyword_fails_closed",
			metadata:  "CASE WHEN (a THEN b) THEN 1 ELSE 0 END",
			mysql:     "CASE WHEN (a THEN b) THEN 1 ELSE 0 END",
			wantError: true,
		},
		{
			name:     "quoted_control_identifier_is_data",
			metadata: "CASE WHEN `then` = 1 THEN 1 ELSE 0 END",
			mysql:    "case when (`then` = 1) then 1 else 0 end",
			equal:    true,
		},
		{
			name:     "control_keyword_string_is_data",
			metadata: "CASE WHEN label = 'THEN' THEN 1 ELSE 0 END",
			mysql:    "case when (`label` = _utf8mb4'THEN') then 1 else 0 end",
			equal:    true,
		},
		{
			name:      "comment_payload_is_rejected",
			metadata:  "CASE WHEN status = 'published' THEN 1 ELSE 0 END /* injected */",
			mysql:     "CASE WHEN status = 'published' THEN 1 ELSE 0 END /* injected */",
			wantError: true,
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			got, err := generatedExpressionsEqual(test.metadata, test.mysql)
			if test.wantError {
				if err == nil {
					t.Fatalf("metadata=%q mysql=%q unexpectedly accepted with equal=%v", test.metadata, test.mysql, got)
				}
				return
			}
			if err != nil {
				t.Fatalf("compare generated expressions: %v", err)
			}
			if got != test.equal {
				t.Fatalf("metadata=%q mysql=%q equal=%v want=%v", test.metadata, test.mysql, got, test.equal)
			}
		})
	}
}

func TestVerifyMigrationSchemaHandlesExtraFunctionalIndexAndRejectsRequiredIndexSemantics(t *testing.T) {
	tables := assetSchemaTables()
	t.Run("extra_functional_index", func(t *testing.T) {
		steps := schemaVerificationSteps(tables)
		steps[3].rows = append(steps[3].rows, []driver.Value{tables[0].Name, "customer_functional", int64(1), int64(1), nil, "lower(`email`)", nil, nil, "BTREE", "YES"})
		fake := &scriptedDB{steps: steps}
		if err := verifyMigrationSchema(context.Background(), fake, "001", tables); err != nil {
			t.Fatalf("extra functional index rejected: %v", err)
		}
		fake.assertDone(t)
	})
	for _, test := range []struct {
		name string
		edit func([]driver.Value)
	}{
		{"prefix", func(row []driver.Value) { row[6] = int64(8) }},
		{"descending", func(row []driver.Value) { row[7] = "D" }},
		{"hash", func(row []driver.Value) { row[8] = "HASH" }},
		{"invisible", func(row []driver.Value) { row[9] = "NO" }},
		{"functional", func(row []driver.Value) { row[4], row[5] = nil, "lower(`email`)" }},
	} {
		t.Run(test.name, func(t *testing.T) {
			steps := schemaVerificationSteps(tables)
			var row []driver.Value
			for _, candidate := range steps[3].rows {
				if candidate[1] == "idx_yk_users_email" {
					row = candidate
					break
				}
			}
			if row == nil {
				t.Fatal("required index fixture missing")
			}
			test.edit(row)
			fake := &scriptedDB{steps: steps}
			err := verifyMigrationSchema(context.Background(), fake, "001", tables)
			if !errors.Is(err, ErrMigrationSchemaMismatch) {
				t.Fatalf("expected mismatch, got %v", err)
			}
			fake.assertDone(t)
		})
	}
}

func TestVerifyMigrationSchemaRejectsCrossSchemaForeignKeyAndNotEnforcedCheck(t *testing.T) {
	tables := generator.BuilderPersistenceMigration().Tables
	t.Run("cross_schema_fk", func(t *testing.T) {
		steps := schemaVerificationSteps(tables)
		steps[4].rows[0][4] = "other_schema"
		fake := &scriptedDB{steps: steps}
		err := verifyMigrationSchema(context.Background(), fake, "002", tables)
		if !errors.Is(err, ErrMigrationSchemaMismatch) {
			t.Fatalf("expected mismatch, got %v", err)
		}
		fake.assertDone(t)
	})
	t.Run("not_enforced_check", func(t *testing.T) {
		steps := schemaVerificationSteps(tables)
		steps[5].rows[0][3] = "NO"
		fake := &scriptedDB{steps: steps}
		err := verifyMigrationSchema(context.Background(), fake, "002", tables)
		if !errors.Is(err, ErrMigrationSchemaMismatch) {
			t.Fatalf("expected mismatch, got %v", err)
		}
		fake.assertDone(t)
	})
}

func TestVerifyMigrationSchemaNormalizesInnoDBReferentialActions(t *testing.T) {
	for _, test := range []struct {
		name       string
		wantErr    bool
		rewriteFK  func(*generator.SchemaForeignKey)
		actualRule string
	}{
		{name: "omitted_matches_no_action", actualRule: "NO ACTION"},
		{name: "omitted_matches_restrict", actualRule: "RESTRICT"},
		{name: "omitted_rejects_cascade", actualRule: "CASCADE", wantErr: true},
		{name: "explicit_cascade_exact", actualRule: "CASCADE", rewriteFK: func(fk *generator.SchemaForeignKey) { fk.OnUpdate = "CASCADE" }},
		{name: "explicit_cascade_rejects_default", actualRule: "NO ACTION", rewriteFK: func(fk *generator.SchemaForeignKey) { fk.OnUpdate = "CASCADE" }, wantErr: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			tables := generator.BuilderPersistenceMigration().Tables
			var targetTable *generator.SchemaTable
			for index := range tables {
				if len(tables[index].ForeignKeys) > 0 {
					targetTable = &tables[index]
					break
				}
			}
			if targetTable == nil {
				t.Fatal("foreign-key fixture missing")
			}
			if test.rewriteFK != nil {
				test.rewriteFK(&targetTable.ForeignKeys[0])
			}
			steps := schemaVerificationSteps(tables)
			constraint := targetTable.ForeignKeys[0].Name
			for _, row := range steps[4].rows {
				if row[0] == constraint {
					row[8] = test.actualRule
				}
			}
			fake := &scriptedDB{steps: steps}
			err := verifyMigrationSchema(t.Context(), fake, "002", tables)
			if test.wantErr {
				if !errors.Is(err, ErrMigrationSchemaMismatch) {
					t.Fatalf("expected migration schema mismatch, got %v", err)
				}
			} else if err != nil {
				t.Fatalf("equivalent referential action rejected: %v", err)
			}
			fake.assertDone(t)
		})
	}
}

func TestVerifyMigrationSchemaValidatesRequiredColumnCharsetAndCollation(t *testing.T) {
	for _, test := range []struct {
		name    string
		mutate  func(*[][]driver.Value, string)
		wantErr bool
	}{
		{name: "canonical"},
		{name: "wrong_character_collation", wantErr: true, mutate: func(rows *[][]driver.Value, table string) {
			setColumnMetadata(*rows, table, "email", "utf8mb4", "utf8mb4_bin")
		}},
		{name: "wrong_character_set", wantErr: true, mutate: func(rows *[][]driver.Value, table string) {
			setColumnMetadata(*rows, table, "email", "latin1", "latin1_swedish_ci")
		}},
		{name: "non_character_has_collation", wantErr: true, mutate: func(rows *[][]driver.Value, table string) {
			setColumnMetadata(*rows, table, "created_at", "utf8mb4", "utf8mb4_0900_ai_ci")
		}},
		{name: "extra_column_is_ignored", mutate: func(rows *[][]driver.Value, table string) {
			*rows = append(*rows, []driver.Value{table, "customer_text", "varchar(20)", "YES", nil, "", "", "latin1", "latin1_swedish_ci", int64(999), "Customer extension."})
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			tables := assetSchemaTables()
			steps := schemaVerificationSteps(tables)
			if test.mutate != nil {
				test.mutate(&steps[2].rows, tables[0].Name)
			}
			fake := &scriptedDB{steps: steps}
			err := verifyMigrationSchema(t.Context(), fake, "001", tables)
			if test.wantErr {
				if !errors.Is(err, ErrMigrationSchemaMismatch) {
					t.Fatalf("expected migration schema mismatch, got %v", err)
				}
			} else if err != nil {
				t.Fatalf("canonical column metadata rejected: %v", err)
			}
		})
	}
}

func setColumnMetadata(rows [][]driver.Value, table, column string, charset, collation driver.Value) {
	for _, row := range rows {
		if row[0] == table && row[1] == column {
			row[7], row[8] = charset, collation
			return
		}
	}
}

func TestVerifyMigrationSchemaGeneratedExpressionComparisonIsQuoteAwareAndFailClosed(t *testing.T) {
	for _, test := range []struct {
		name, expected, actual string
		wantErr                bool
	}{
		{name: "mysql_rendering", expected: "COALESCE(owner_id, 'official')", actual: "coalesce(`owner_id`,_utf8mb4'official')"},
		{name: "literal_case_differs", expected: "COALESCE(owner_id, 'official')", actual: "coalesce(`owner_id`,_utf8mb4'OFFICIAL')", wantErr: true},
		{name: "literal_special_text", expected: "COALESCE(owner_id, '`_utf8mb4')", actual: "coalesce(`owner_id`,_utf8mb4'`_utf8mb4')"},
		{name: "escaped_quote", expected: "COALESCE(owner_id, 'owner''s')", actual: "coalesce(`owner_id`,_utf8mb4'owner\\'s')"},
		{name: "unsupported_token", expected: "COALESCE(owner_id, 'official') @", actual: "COALESCE(owner_id, 'official') @", wantErr: true},
		{name: "unterminated_string", expected: "COALESCE(owner_id, 'official)", actual: "COALESCE(owner_id, 'official)", wantErr: true},
		{name: "trailing_tokens", expected: "COALESCE(owner_id, 'official')", actual: "COALESCE(owner_id, 'official') garbage", wantErr: true},
		{name: "trailing_invalid", expected: "COALESCE(owner_id, 'official');", actual: "COALESCE(owner_id, 'official');", wantErr: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			tables := generator.BuilderPersistenceMigration().Tables
			var table *generator.SchemaTable
			for index := range tables {
				for columnIndex := range tables[index].Columns {
					if tables[index].Columns[columnIndex].GeneratedSQL != "" {
						table = &tables[index]
						tables[index].Columns[columnIndex].GeneratedSQL = test.expected
						break
					}
				}
				if table != nil {
					break
				}
			}
			steps := schemaVerificationSteps(tables)
			for _, row := range steps[2].rows {
				if row[0] == table.Name && row[6] == test.expected {
					row[6] = test.actual
				}
			}
			fake := &scriptedDB{steps: steps}
			err := verifyMigrationSchema(t.Context(), fake, "002", tables)
			if test.wantErr {
				if !errors.Is(err, ErrMigrationSchemaMismatch) {
					t.Fatalf("expected migration schema mismatch, got %v", err)
				}
			} else if err != nil {
				t.Fatalf("equivalent generated expression rejected: %v", err)
			}
		})
	}
}

func schemaVerificationSteps(tables []generator.SchemaTable) []dbStep {
	names := make([]driver.Value, 0, len(tables)+1)
	names = append(names, "yk_test")
	for _, table := range tables {
		names = append(names, table.Name)
	}
	checkArgs := append([]driver.Value{"yk_test"}, names...)
	tableRows, columnRows, indexRows := [][]driver.Value{}, [][]driver.Value{}, [][]driver.Value{}
	fkRows, checkRows := [][]driver.Value{}, [][]driver.Value{}
	for _, table := range tables {
		tableRows = append(tableRows, []driver.Value{table.Name, "InnoDB", "utf8mb4_0900_ai_ci", "BASE TABLE", table.TableComment})
		for columnIndex, column := range table.Columns {
			var defaultValue driver.Value
			if column.DefaultSQL != "" {
				defaultValue = column.DefaultSQL
			}
			extra := ""
			if column.GeneratedSQL != "" {
				extra = column.GeneratedStorage + " GENERATED"
			}
			var characterSet, collation driver.Value
			if isCharacterColumnSQLType(column.SQLType) {
				characterSet, collation = table.CharacterSet, table.Collation
				if characterSet == "" {
					characterSet = generator.DefaultSchemaCharacterSet
				}
				if collation == "" {
					collation = generator.DefaultSchemaCollation
				}
			}
			columnRows = append(columnRows, []driver.Value{table.Name, column.Name, strings.ToLower(column.SQLType), yesNo(column.Nullable), defaultValue, extra, column.GeneratedSQL, characterSet, collation, int64(columnIndex + 1), column.Comment})
		}
		indexRows = append(indexRows, []driver.Value{table.Name, "PRIMARY", int64(0), int64(1), "id", nil, nil, "A", "BTREE", "YES"})
		for _, index := range table.Indexes {
			nonUnique := int64(1)
			if index.Unique {
				nonUnique = 0
			}
			for i, column := range index.Columns {
				indexRows = append(indexRows, []driver.Value{table.Name, index.Name, nonUnique, int64(i + 1), column, nil, nil, "A", "BTREE", "YES"})
			}
		}
		for _, foreignKey := range table.ForeignKeys {
			if schemaForeignKeyHasSupportingIndex(table, foreignKey) {
				continue
			}
			for sequence, column := range foreignKey.Columns {
				indexRows = append(indexRows, []driver.Value{table.Name, foreignKey.Name, int64(1), int64(sequence + 1), column, nil, nil, "A", "BTREE", "YES"})
			}
		}
		for _, fk := range table.ForeignKeys {
			deleteRule, updateRule := fk.OnDelete, fk.OnUpdate
			if deleteRule == "" {
				deleteRule = "NO ACTION"
			}
			if updateRule == "" {
				updateRule = "NO ACTION"
			}
			for i, column := range fk.Columns {
				fkRows = append(fkRows, []driver.Value{fk.Name, table.Name, column, int64(i + 1), "yk_test", fk.ReferenceTable, fk.ReferenceColumns[i], strings.ToUpper(deleteRule), strings.ToUpper(updateRule)})
			}
		}
		for _, check := range table.Checks {
			checkRows = append(checkRows, []driver.Value{check.Name, table.Name, "(" + check.Expression + ")", "YES"})
		}
	}
	return []dbStep{
		queryRowStep("SELECT DATABASE()", nil, []string{"database"}, [][]driver.Value{{"yk_test"}}),
		queryStep("FROM information_schema.tables", names, nil, tableRows),
		queryStep("FROM information_schema.columns", names, nil, columnRows),
		queryStep("FROM information_schema.statistics", names, nil, indexRows),
		queryStep("FROM information_schema.key_column_usage", names, nil, fkRows),
		queryStep("FROM information_schema.table_constraints", checkArgs, nil, checkRows),
	}
}

func removeRows(rows [][]driver.Value, remove func([]driver.Value) bool) [][]driver.Value {
	result := rows[:0]
	for _, row := range rows {
		if !remove(row) {
			result = append(result, row)
		}
	}
	return result
}
