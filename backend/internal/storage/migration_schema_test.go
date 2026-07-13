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
				steps[4].rows[0][6] = "SET NULL"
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
	steps[1].rows = append(steps[1].rows, []driver.Value{"customer_table", "InnoDB", "utf8mb4_0900_ai_ci"})
	steps[2].rows = append(steps[2].rows, []driver.Value{tables[0].Name, "customer_column", "varchar(32)", "YES", nil, "", ""})
	steps[3].rows = append(steps[3].rows, []driver.Value{tables[0].Name, "customer_index", int64(1), int64(1), "customer_column"})
	fake := &scriptedDB{steps: steps}
	if err := verifyMigrationSchema(context.Background(), fake, "001", tables); err != nil {
		t.Fatalf("extensions should be accepted: %v", err)
	}
	fake.assertDone(t)
	for _, call := range fake.calls {
		if call.kind == "query" && strings.Contains(call.query, "information_schema") {
			if len(call.args) != len(tables)+1 || call.args[0] != "yk_test" {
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

func schemaVerificationSteps(tables []generator.SchemaTable) []dbStep {
	names := make([]driver.Value, 0, len(tables)+1)
	names = append(names, "yk_test")
	for _, table := range tables {
		names = append(names, table.Name)
	}
	tableRows, columnRows, indexRows := [][]driver.Value{}, [][]driver.Value{}, [][]driver.Value{}
	fkRows, checkRows := [][]driver.Value{}, [][]driver.Value{}
	for _, table := range tables {
		tableRows = append(tableRows, []driver.Value{table.Name, "InnoDB", "utf8mb4_0900_ai_ci"})
		for _, column := range table.Columns {
			var defaultValue driver.Value
			if column.DefaultSQL != "" {
				defaultValue = column.DefaultSQL
			}
			extra := ""
			if column.GeneratedSQL != "" {
				extra = column.GeneratedStorage + " GENERATED"
			}
			columnRows = append(columnRows, []driver.Value{table.Name, column.Name, strings.ToLower(column.SQLType), yesNo(column.Nullable), defaultValue, extra, column.GeneratedSQL})
		}
		indexRows = append(indexRows, []driver.Value{table.Name, "PRIMARY", int64(0), int64(1), "id"})
		for _, index := range table.Indexes {
			nonUnique := int64(1)
			if index.Unique {
				nonUnique = 0
			}
			for i, column := range index.Columns {
				indexRows = append(indexRows, []driver.Value{table.Name, index.Name, nonUnique, int64(i + 1), column})
			}
		}
		for _, fk := range table.ForeignKeys {
			deleteRule, updateRule := fk.OnDelete, fk.OnUpdate
			if deleteRule == "" {
				deleteRule = "RESTRICT"
			}
			if updateRule == "" {
				updateRule = "RESTRICT"
			}
			for i, column := range fk.Columns {
				fkRows = append(fkRows, []driver.Value{fk.Name, table.Name, column, int64(i + 1), fk.ReferenceTable, fk.ReferenceColumns[i], strings.ToUpper(deleteRule), strings.ToUpper(updateRule)})
			}
		}
		for _, check := range table.Checks {
			checkRows = append(checkRows, []driver.Value{check.Name, table.Name, check.Expression})
		}
	}
	return []dbStep{
		queryRowStep("SELECT DATABASE()", nil, []string{"database"}, [][]driver.Value{{"yk_test"}}),
		queryStep("FROM information_schema.tables", names, nil, tableRows),
		queryStep("FROM information_schema.columns", names, nil, columnRows),
		queryStep("FROM information_schema.statistics", names, nil, indexRows),
		queryStep("FROM information_schema.key_column_usage", names, nil, fkRows),
		queryStep("FROM information_schema.table_constraints", names, nil, checkRows),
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
