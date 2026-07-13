package storage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"yk-web-generator/backend/internal/generator"
)

var ErrMigrationSchemaMismatch = errors.New("migration_schema_mismatch")

type inspectedColumn struct {
	sqlType, nullable, defaultSQL, extra, generatedSQL string
	defaultValid                                       bool
}
type inspectedIndex struct {
	unique  bool
	columns []string
}
type inspectedForeignKey struct {
	columns, referenceColumns          []string
	referenceTable, onDelete, onUpdate string
}
type inspectedTable struct {
	engine, collation string
	columns           map[string]inspectedColumn
	indexes           map[string]inspectedIndex
	foreignKeys       map[string]inspectedForeignKey
	checks            map[string]string
}

// verifyMigrationSchema 使用与 DDL 同源的 generator.SchemaTable contract 验收真实 MySQL 结构。
// 详细注释不影响运行行为；engine/collation、列语义及所有 required 约束则必须精确匹配。
// 客户额外表、列和索引被有意忽略，避免迁移器破坏私有化扩展。
func verifyMigrationSchema(ctx context.Context, conn migrationConnection, version string, required []generator.SchemaTable) error {
	actual, err := inspectMigrationSchema(ctx, conn, required)
	if err != nil {
		return err
	}
	return compareMigrationSchema(version, required, actual)
}

func compareMigrationSchema(version string, required []generator.SchemaTable, actual map[string]*inspectedTable) error {
	for _, table := range required {
		got, ok := actual[table.Name]
		if !ok {
			return schemaMismatch(version, table.Name, "table", "required table is missing")
		}
		if !strings.EqualFold(got.engine, "InnoDB") {
			return schemaMismatch(version, table.Name, "engine", "got "+got.engine+", want InnoDB")
		}
		if !strings.EqualFold(got.collation, "utf8mb4_0900_ai_ci") {
			return schemaMismatch(version, table.Name, "collation", "got "+got.collation+", want utf8mb4_0900_ai_ci")
		}
		for _, column := range table.Columns {
			actualColumn, exists := got.columns[column.Name]
			if !exists {
				return schemaMismatch(version, table.Name, "column "+column.Name, "required column is missing")
			}
			wantNullable := "NO"
			if column.Nullable {
				wantNullable = "YES"
			}
			if normalizeType(actualColumn.sqlType) != normalizeType(column.SQLType) || strings.ToUpper(actualColumn.nullable) != wantNullable {
				return schemaMismatch(version, table.Name, "column "+column.Name, fmt.Sprintf("got type=%s nullable=%s, want type=%s nullable=%s", actualColumn.sqlType, actualColumn.nullable, column.SQLType, wantNullable))
			}
			if normalizeDefault(actualColumn.defaultSQL, actualColumn.defaultValid) != normalizeDefault(column.DefaultSQL, column.DefaultSQL != "") {
				return schemaMismatch(version, table.Name, "column "+column.Name+" default", "default expression differs")
			}
			if normalizeExpression(actualColumn.generatedSQL) != normalizeExpression(column.GeneratedSQL) {
				return schemaMismatch(version, table.Name, "column "+column.Name+" generated expression", "expression differs")
			}
			if column.GeneratedSQL == "" {
				if strings.TrimSpace(actualColumn.extra) != "" {
					return schemaMismatch(version, table.Name, "column "+column.Name, "unexpected EXTRA attribute: "+actualColumn.extra)
				}
			} else if !strings.Contains(strings.ToUpper(actualColumn.extra), strings.ToUpper(column.GeneratedStorage)) || !strings.Contains(strings.ToUpper(actualColumn.extra), "GENERATED") {
				return schemaMismatch(version, table.Name, "column "+column.Name+" generated storage", "storage differs")
			}
		}
		if err := compareIndexes(version, table, got.indexes); err != nil {
			return err
		}
		if err := compareForeignKeys(version, table, got.foreignKeys); err != nil {
			return err
		}
		for _, check := range table.Checks {
			clause, exists := got.checks[check.Name]
			if !exists || normalizeExpression(clause) != normalizeExpression(check.Expression) {
				return schemaMismatch(version, table.Name, "check "+check.Name, "required check is missing or differs")
			}
		}
	}
	return nil
}

func assetSchemaTables() []generator.SchemaTable {
	schema := generator.AssetSchema()
	tables := make([]generator.SchemaTable, len(schema.Tables))
	for i, table := range schema.Tables {
		tables[i] = generator.SchemaTable{
			Name: table.Name, Purpose: table.Purpose, TableComment: table.TableComment,
			Columns:     append([]generator.SchemaColumn(nil), table.ColumnDefinitions...),
			Indexes:     append([]generator.SchemaIndex(nil), table.IndexDefinitions...),
			ForeignKeys: append([]generator.SchemaForeignKey(nil), table.ForeignKeys...), Checks: append([]generator.SchemaCheck(nil), table.Checks...),
		}
	}
	return tables
}

func inspectMigrationSchema(ctx context.Context, conn migrationConnection, required []generator.SchemaTable) (map[string]*inspectedTable, error) {
	var database string
	if err := conn.QueryRowContext(ctx, "SELECT DATABASE()").Scan(&database); err != nil {
		return nil, fmt.Errorf("read current database for schema verification: %w", err)
	}
	if strings.TrimSpace(database) == "" {
		return nil, fmt.Errorf("%w: current database is empty", ErrMigrationSchemaMismatch)
	}
	args, placeholders := requiredTableArgs(database, required)
	actual := map[string]*inspectedTable{}
	rows, err := conn.QueryContext(ctx, "SELECT table_name, engine, table_collation FROM information_schema.tables WHERE table_schema = ? AND table_name IN ("+placeholders+") ORDER BY table_name", args...)
	if err != nil {
		return nil, fmt.Errorf("inspect migration tables: %w", err)
	}
	for rows.Next() {
		var name, engine, collation string
		if err := rows.Scan(&name, &engine, &collation); err != nil {
			rows.Close()
			return nil, err
		}
		actual[name] = &inspectedTable{engine: engine, collation: collation, columns: map[string]inspectedColumn{}, indexes: map[string]inspectedIndex{}, foreignKeys: map[string]inspectedForeignKey{}, checks: map[string]string{}}
	}
	if err := closeRows(rows); err != nil {
		return nil, err
	}

	rows, err = conn.QueryContext(ctx, "SELECT table_name, column_name, column_type, is_nullable, column_default, extra, generation_expression FROM information_schema.columns WHERE table_schema = ? AND table_name IN ("+placeholders+") ORDER BY table_name, ordinal_position", args...)
	if err != nil {
		return nil, fmt.Errorf("inspect migration columns: %w", err)
	}
	for rows.Next() {
		var table, name, typ, nullable, extra, generated string
		var def sql.NullString
		if err := rows.Scan(&table, &name, &typ, &nullable, &def, &extra, &generated); err != nil {
			rows.Close()
			return nil, err
		}
		if target := actual[table]; target != nil {
			target.columns[name] = inspectedColumn{typ, nullable, def.String, extra, generated, def.Valid}
		}
	}
	if err := closeRows(rows); err != nil {
		return nil, err
	}

	rows, err = conn.QueryContext(ctx, "SELECT table_name, index_name, non_unique, seq_in_index, column_name FROM information_schema.statistics WHERE table_schema = ? AND table_name IN ("+placeholders+") ORDER BY table_name, index_name, seq_in_index", args...)
	if err != nil {
		return nil, fmt.Errorf("inspect migration indexes: %w", err)
	}
	for rows.Next() {
		var table, name, column string
		var nonUnique, sequence int64
		if err := rows.Scan(&table, &name, &nonUnique, &sequence, &column); err != nil {
			rows.Close()
			return nil, err
		}
		if target := actual[table]; target != nil {
			index := target.indexes[name]
			index.unique = nonUnique == 0
			for len(index.columns) < int(sequence) {
				index.columns = append(index.columns, "")
			}
			index.columns[sequence-1] = column
			target.indexes[name] = index
		}
	}
	if err := closeRows(rows); err != nil {
		return nil, err
	}

	rows, err = conn.QueryContext(ctx, "SELECT k.constraint_name, k.table_name, k.column_name, k.ordinal_position, k.referenced_table_name, k.referenced_column_name, r.delete_rule, r.update_rule FROM information_schema.key_column_usage k JOIN information_schema.referential_constraints r ON r.constraint_schema=k.constraint_schema AND r.constraint_name=k.constraint_name WHERE k.table_schema = ? AND k.table_name IN ("+placeholders+") AND k.referenced_table_name IS NOT NULL ORDER BY k.table_name,k.constraint_name,k.ordinal_position", args...)
	if err != nil {
		return nil, fmt.Errorf("inspect migration foreign keys: %w", err)
	}
	for rows.Next() {
		var name, table, column, parent, parentColumn, onDelete, onUpdate string
		var sequence int64
		if err := rows.Scan(&name, &table, &column, &sequence, &parent, &parentColumn, &onDelete, &onUpdate); err != nil {
			rows.Close()
			return nil, err
		}
		if target := actual[table]; target != nil {
			fk := target.foreignKeys[name]
			fk.referenceTable, fk.onDelete, fk.onUpdate = parent, onDelete, onUpdate
			for len(fk.columns) < int(sequence) {
				fk.columns = append(fk.columns, "")
				fk.referenceColumns = append(fk.referenceColumns, "")
			}
			fk.columns[sequence-1], fk.referenceColumns[sequence-1] = column, parentColumn
			target.foreignKeys[name] = fk
		}
	}
	if err := closeRows(rows); err != nil {
		return nil, err
	}

	rows, err = conn.QueryContext(ctx, "SELECT tc.constraint_name, tc.table_name, cc.check_clause FROM information_schema.table_constraints tc JOIN information_schema.check_constraints cc ON cc.constraint_schema=tc.constraint_schema AND cc.constraint_name=tc.constraint_name WHERE tc.table_schema = ? AND tc.table_name IN ("+placeholders+") AND tc.constraint_type='CHECK' ORDER BY tc.table_name,tc.constraint_name", args...)
	if err != nil {
		return nil, fmt.Errorf("inspect migration checks: %w", err)
	}
	for rows.Next() {
		var name, table, clause string
		if err := rows.Scan(&name, &table, &clause); err != nil {
			rows.Close()
			return nil, err
		}
		if target := actual[table]; target != nil {
			target.checks[name] = clause
		}
	}
	if err := closeRows(rows); err != nil {
		return nil, err
	}
	return actual, nil
}

func closeRows(rows migrationRows) error {
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	return rows.Close()
}
func requiredTableArgs(database string, tables []generator.SchemaTable) ([]any, string) {
	args := make([]any, 0, len(tables)+1)
	args = append(args, database)
	marks := make([]string, len(tables))
	for i, t := range tables {
		args = append(args, t.Name)
		marks[i] = "?"
	}
	return args, strings.Join(marks, ",")
}
func schemaMismatch(version, table, object, detail string) error {
	return fmt.Errorf("migration %s table %s %s: %w: %s", version, table, object, ErrMigrationSchemaMismatch, detail)
}
func normalizeType(value string) string {
	return strings.ToLower(strings.Join(strings.Fields(value), " "))
}
func normalizeDefault(value string, valid bool) string {
	if !valid {
		return "<null>"
	}
	value = strings.TrimSpace(value)
	value = strings.Trim(value, "'")
	return strings.ToLower(value)
}
func normalizeExpression(value string) string {
	value = strings.ToLower(value)
	value = strings.ReplaceAll(value, "`", "")
	// MySQL information_schema 会给字符串字面量补字符集 introducer；它不改变当前
	// utf8mb4 schema 下的表达式语义，因此比较前去除该展示差异。
	value = strings.ReplaceAll(value, "_utf8mb4", "")
	return strings.Join(strings.Fields(value), "")
}
func compareIndexes(version string, table generator.SchemaTable, actual map[string]inspectedIndex) error {
	required := append([]generator.SchemaIndex{{Name: "PRIMARY", Columns: []string{"id"}, Unique: true}}, table.Indexes...)
	for _, index := range required {
		got, ok := actual[index.Name]
		if !ok || got.unique != index.Unique || !equalStrings(got.columns, index.Columns) {
			return schemaMismatch(version, table.Name, "index "+index.Name, "required columns/order/uniqueness differ")
		}
	}
	return nil
}
func compareForeignKeys(version string, table generator.SchemaTable, actual map[string]inspectedForeignKey) error {
	for _, fk := range table.ForeignKeys {
		got, ok := actual[fk.Name]
		if !ok || got.referenceTable != fk.ReferenceTable || !equalStrings(got.columns, fk.Columns) || !equalStrings(got.referenceColumns, fk.ReferenceColumns) || !strings.EqualFold(got.onDelete, referentialDefault(fk.OnDelete)) || !strings.EqualFold(got.onUpdate, referentialDefault(fk.OnUpdate)) {
			return schemaMismatch(version, table.Name, "foreign key "+fk.Name, "required columns/reference/actions differ")
		}
	}
	return nil
}
func referentialDefault(value string) string {
	if value == "" {
		return "RESTRICT"
	}
	return strings.ToUpper(value)
}
func equalStrings(left, right []string) bool {
	if len(left) != len(right) {
		return false
	}
	for i := range left {
		if left[i] != right[i] {
			return false
		}
	}
	return true
}
