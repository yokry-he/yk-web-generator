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
	characterSet, collation                            string
	comment                                            string
	ordinal                                            int64
	defaultValid, characterSetValid, collationValid    bool
}
type inspectedIndexPart struct {
	columnName      string
	columnValid     bool
	expression      string
	expressionValid bool
	subPart         int64
	subPartValid    bool
	collation       string
	collationValid  bool
	indexType       string
	visible         string
}
type inspectedIndex struct {
	unique bool
	parts  []inspectedIndexPart
}
type inspectedForeignKey struct {
	columns, referenceColumns                           []string
	referenceSchema, referenceTable, onDelete, onUpdate string
}
type inspectedCheck struct{ expression, enforced string }
type inspectedTable struct {
	database, tableType, engine, collation, comment string
	columnOrder                                     []string
	columns                                         map[string]inspectedColumn
	indexes                                         map[string]inspectedIndex
	foreignKeys                                     map[string]inspectedForeignKey
	checks                                          map[string]inspectedCheck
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
		table.Indexes = requiredIndexesIncludingImplicitForeignKeys(table)
		got, ok := actual[table.Name]
		if !ok {
			return schemaMismatch(version, table.Name, "table", "required table is missing")
		}
		if !strings.EqualFold(got.engine, "InnoDB") {
			return schemaMismatch(version, table.Name, "engine", "got "+got.engine+", want InnoDB")
		}
		characterSet, collation := requiredTableTextDefaults(table)
		if !strings.EqualFold(got.collation, collation) {
			return schemaMismatch(version, table.Name, "collation", "got "+got.collation+", want "+collation)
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
			if err := compareColumnTextMetadata(version, table.Name, column, actualColumn, characterSet, collation); err != nil {
				return err
			}
			generatedEqual, generatedErr := generatedExpressionsEqual(column.GeneratedSQL, actualColumn.generatedSQL)
			if generatedErr != nil {
				return schemaMismatch(version, table.Name, "column "+column.Name+" generated expression", generatedErr.Error())
			}
			if !generatedEqual {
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
		if err := compareForeignKeys(version, table, got.database, got.foreignKeys); err != nil {
			return err
		}
		for _, check := range table.Checks {
			actualCheck, exists := got.checks[check.Name]
			if !exists || !strings.EqualFold(actualCheck.enforced, "YES") {
				return schemaMismatch(version, table.Name, "check "+check.Name, "required check is missing or differs")
			}
			equal, err := checkExpressionsEqual(check.Expression, actualCheck.expression)
			if err != nil {
				return schemaMismatch(version, table.Name, "check "+check.Name, err.Error())
			}
			if !equal {
				return schemaMismatch(version, table.Name, "check "+check.Name, "required CHECK expression differs")
			}
		}
	}
	return nil
}

// requiredIndexesIncludingImplicitForeignKeys models MySQL's automatic child
// index for a required FK whose columns are not already the leftmost prefix of
// PRIMARY/required indexes. MySQL names this generated index after the named
// constraint. Verification, adoption and exact recovery all consume this same
// augmented contract and still validate columns, visibility and BTREE semantics.
func requiredIndexesIncludingImplicitForeignKeys(table generator.SchemaTable) []generator.SchemaIndex {
	indexes := append([]generator.SchemaIndex(nil), table.Indexes...)
	for _, foreignKey := range table.ForeignKeys {
		if schemaForeignKeyHasSupportingIndex(table, foreignKey) {
			continue
		}
		indexes = append(indexes, generator.SchemaIndex{Name: foreignKey.Name, Columns: append([]string(nil), foreignKey.Columns...)})
	}
	return indexes
}

func schemaForeignKeyHasSupportingIndex(table generator.SchemaTable, foreignKey generator.SchemaForeignKey) bool {
	indexes := append([]generator.SchemaIndex{generator.SchemaTablePrimaryIndex()}, table.Indexes...)
	for _, index := range indexes {
		if len(index.Columns) < len(foreignKey.Columns) {
			continue
		}
		matches := true
		for position, column := range foreignKey.Columns {
			if index.Columns[position] != column {
				matches = false
				break
			}
		}
		if matches {
			return true
		}
	}
	return false
}

func assetSchemaTables() []generator.SchemaTable {
	schema := generator.AssetSchema()
	tables := make([]generator.SchemaTable, len(schema.Tables))
	for i, table := range schema.Tables {
		tables[i] = generator.SchemaTable{
			Name: table.Name, Purpose: table.Purpose, TableComment: table.TableComment,
			CharacterSet: table.CharacterSet, Collation: table.Collation,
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
	rows, err := conn.QueryContext(ctx, "SELECT table_name, engine, table_collation, table_type, table_comment FROM information_schema.tables WHERE table_schema = ? AND table_name IN ("+placeholders+") ORDER BY table_name", args...)
	if err != nil {
		return nil, fmt.Errorf("inspect migration tables: %w", err)
	}
	for rows.Next() {
		var name, engine, collation, tableType, comment string
		if err := rows.Scan(&name, &engine, &collation, &tableType, &comment); err != nil {
			rows.Close()
			return nil, err
		}
		actual[name] = &inspectedTable{database: database, tableType: tableType, engine: engine, collation: collation, comment: comment, columns: map[string]inspectedColumn{}, indexes: map[string]inspectedIndex{}, foreignKeys: map[string]inspectedForeignKey{}, checks: map[string]inspectedCheck{}}
	}
	if err := closeRows(rows); err != nil {
		return nil, err
	}

	rows, err = conn.QueryContext(ctx, "SELECT table_name, column_name, column_type, is_nullable, column_default, extra, generation_expression, character_set_name, collation_name, ordinal_position, column_comment FROM information_schema.columns WHERE table_schema = ? AND table_name IN ("+placeholders+") ORDER BY table_name, ordinal_position", args...)
	if err != nil {
		return nil, fmt.Errorf("inspect migration columns: %w", err)
	}
	for rows.Next() {
		var table, name, typ, nullable, extra, generated, comment string
		var ordinal int64
		var def, characterSet, collation sql.NullString
		if err := rows.Scan(&table, &name, &typ, &nullable, &def, &extra, &generated, &characterSet, &collation, &ordinal, &comment); err != nil {
			rows.Close()
			return nil, err
		}
		if target := actual[table]; target != nil {
			target.columnOrder = append(target.columnOrder, name)
			target.columns[name] = inspectedColumn{
				sqlType: typ, nullable: nullable, defaultSQL: def.String, extra: extra, generatedSQL: generated,
				characterSet: characterSet.String, collation: collation.String,
				comment: comment, ordinal: ordinal,
				defaultValid: def.Valid, characterSetValid: characterSet.Valid, collationValid: collation.Valid,
			}
		}
	}
	if err := closeRows(rows); err != nil {
		return nil, err
	}

	rows, err = conn.QueryContext(ctx, "SELECT table_name, index_name, non_unique, seq_in_index, column_name, expression, sub_part, collation, index_type, is_visible FROM information_schema.statistics WHERE table_schema = ? AND table_name IN ("+placeholders+") ORDER BY table_name, index_name, seq_in_index", args...)
	if err != nil {
		return nil, fmt.Errorf("inspect migration indexes: %w", err)
	}
	for rows.Next() {
		var table, name, indexType, visible string
		var column, expression, collation sql.NullString
		var subPart sql.NullInt64
		var nonUnique, sequence int64
		if err := rows.Scan(&table, &name, &nonUnique, &sequence, &column, &expression, &subPart, &collation, &indexType, &visible); err != nil {
			rows.Close()
			return nil, err
		}
		if target := actual[table]; target != nil {
			index := target.indexes[name]
			index.unique = nonUnique == 0
			for len(index.parts) < int(sequence) {
				index.parts = append(index.parts, inspectedIndexPart{})
			}
			index.parts[sequence-1] = inspectedIndexPart{column.String, column.Valid, expression.String, expression.Valid, subPart.Int64, subPart.Valid, collation.String, collation.Valid, indexType, visible}
			target.indexes[name] = index
		}
	}
	if err := closeRows(rows); err != nil {
		return nil, err
	}

	rows, err = conn.QueryContext(ctx, "SELECT k.constraint_name, k.table_name, k.column_name, k.ordinal_position, k.referenced_table_schema, k.referenced_table_name, k.referenced_column_name, r.delete_rule, r.update_rule FROM information_schema.key_column_usage k JOIN information_schema.referential_constraints r ON r.constraint_schema=k.constraint_schema AND r.constraint_name=k.constraint_name WHERE k.table_schema = ? AND k.table_name IN ("+placeholders+") AND k.referenced_table_name IS NOT NULL ORDER BY k.table_name,k.constraint_name,k.ordinal_position", args...)
	if err != nil {
		return nil, fmt.Errorf("inspect migration foreign keys: %w", err)
	}
	for rows.Next() {
		var name, table, column, parentSchema, parent, parentColumn, onDelete, onUpdate string
		var sequence int64
		if err := rows.Scan(&name, &table, &column, &sequence, &parentSchema, &parent, &parentColumn, &onDelete, &onUpdate); err != nil {
			rows.Close()
			return nil, err
		}
		if target := actual[table]; target != nil {
			fk := target.foreignKeys[name]
			fk.referenceSchema, fk.referenceTable, fk.onDelete, fk.onUpdate = parentSchema, parent, onDelete, onUpdate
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

	checkArgs := append([]any{database}, args...)
	rows, err = conn.QueryContext(ctx, "SELECT tc.constraint_name, tc.table_name, cc.check_clause, tc.enforced FROM information_schema.table_constraints tc JOIN information_schema.check_constraints cc ON cc.constraint_schema=tc.constraint_schema AND cc.constraint_name=tc.constraint_name WHERE tc.constraint_schema = ? AND tc.table_schema = ? AND tc.table_name IN ("+placeholders+") AND tc.constraint_type='CHECK' ORDER BY tc.table_name,tc.constraint_name", checkArgs...)
	if err != nil {
		return nil, fmt.Errorf("inspect migration checks: %w", err)
	}
	for rows.Next() {
		var name, table, clause, enforced string
		if err := rows.Scan(&name, &table, &clause, &enforced); err != nil {
			rows.Close()
			return nil, err
		}
		if target := actual[table]; target != nil {
			target.checks[name] = inspectedCheck{clause, enforced}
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

func requiredTableTextDefaults(table generator.SchemaTable) (string, string) {
	return generator.EffectiveSchemaTableTextDefaults(table)
}

// compareColumnTextMetadata 把字符列的编码规则绑定到 SchemaTable contract。MySQL 对
// JSON、数字、时间等非字符列返回 NULL；required 非字符列出现 charset/collation 同样
// 视为结构漂移。额外客户列不进入本函数，因此仍允许使用自己的编码策略。
func compareColumnTextMetadata(version, table string, required generator.SchemaColumn, actual inspectedColumn, characterSet, collation string) error {
	if isCharacterColumnSQLType(required.SQLType) {
		if !actual.characterSetValid || !actual.collationValid || !strings.EqualFold(actual.characterSet, characterSet) || !strings.EqualFold(actual.collation, collation) {
			return schemaMismatch(version, table, "column "+required.Name+" charset/collation", fmt.Sprintf("got charset=%q collation=%q, want charset=%q collation=%q", actual.characterSet, actual.collation, characterSet, collation))
		}
		return nil
	}
	if actual.characterSetValid || actual.collationValid {
		return schemaMismatch(version, table, "column "+required.Name+" charset/collation", "non-character required column must expose NULL character metadata")
	}
	return nil
}

func isCharacterColumnSQLType(sqlType string) bool {
	canonical := normalizeType(sqlType)
	if boundary := strings.IndexAny(canonical, "( "); boundary >= 0 {
		canonical = canonical[:boundary]
	}
	switch canonical {
	case "char", "varchar", "tinytext", "text", "mediumtext", "longtext":
		return true
	default:
		return false
	}
}

func compareIndexes(version string, table generator.SchemaTable, actual map[string]inspectedIndex) error {
	required := append([]generator.SchemaIndex{generator.SchemaTablePrimaryIndex()}, table.Indexes...)
	for _, index := range required {
		got, ok := actual[index.Name]
		if !ok || got.unique != index.Unique || len(got.parts) != len(index.Columns) {
			return schemaMismatch(version, table.Name, "index "+index.Name, "required columns/order/uniqueness differ")
		}
		for i, column := range index.Columns {
			part := got.parts[i]
			if !part.columnValid || part.columnName != column || part.expressionValid || part.subPartValid || !part.collationValid || !strings.EqualFold(part.collation, "A") || !strings.EqualFold(part.indexType, "BTREE") || !strings.EqualFold(part.visible, "YES") {
				return schemaMismatch(version, table.Name, "index "+index.Name, "required full-length ascending visible BTREE column semantics differ")
			}
		}
	}
	return nil
}
func compareForeignKeys(version string, table generator.SchemaTable, database string, actual map[string]inspectedForeignKey) error {
	for _, fk := range table.ForeignKeys {
		got, ok := actual[fk.Name]
		if !ok || got.referenceSchema != database || got.referenceTable != fk.ReferenceTable || !equalStrings(got.columns, fk.Columns) || !equalStrings(got.referenceColumns, fk.ReferenceColumns) || normalizeReferentialAction(got.onDelete) != normalizeReferentialAction(fk.OnDelete) || normalizeReferentialAction(got.onUpdate) != normalizeReferentialAction(fk.OnUpdate) {
			return schemaMismatch(version, table.Name, "foreign key "+fk.Name, "required columns/reference/actions differ")
		}
	}
	return nil
}

func normalizeReferentialAction(value string) string {
	action := strings.ToUpper(strings.TrimSpace(value))
	if action == "" || action == "RESTRICT" {
		return "NO ACTION"
	}
	return action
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
