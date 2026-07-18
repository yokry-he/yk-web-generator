package storage

import (
	"context"
	"fmt"
	"sort"
	"strings"

	"yk-web-generator/backend/internal/generator"
)

type MigrationRecoveryObjectState string

const (
	MigrationRecoveryObjectMissing MigrationRecoveryObjectState = "missing"
	MigrationRecoveryObjectOwned   MigrationRecoveryObjectState = "owned"
)

// MigrationRecoveryObject is a read-only decision for one version-owned schema
// object. Recovery scripts must validate the complete plan before executing DDL.
type MigrationRecoveryObject struct {
	Version string
	Kind    string
	Table   string
	Name    string
	State   MigrationRecoveryObjectState
}

// RecoveryPlan validates every present 005/004 object under the migration lock.
// It emits no partial plan: any same-name noncanonical object fails closed.
func (r *MigrationRunner) RecoveryPlan(ctx context.Context) (states []MigrationRecoveryObject, err error) {
	catalog, err := r.validCatalog()
	if err != nil {
		return nil, err
	}
	err = r.withLock(ctx, func(conn migrationConnection) error {
		applied, loadErr := loadAppliedLedger(ctx, conn)
		if loadErr != nil {
			return loadErr
		}
		if validateErr := validateAppliedChecksums(catalog, applied, true); validateErr != nil {
			return validateErr
		}
		var planErr error
		states, planErr = recoverySchemaPlan(ctx, conn, catalog)
		return planErr
	})
	return states, err
}

func recoverySchemaPlan(ctx context.Context, conn migrationConnection, catalog []Migration) ([]MigrationRecoveryObject, error) {
	required, err := recoveryInspectionTables(catalog)
	if err != nil {
		return nil, err
	}
	actual, err := inspectMigrationSchema(ctx, conn, required)
	if err != nil {
		return nil, err
	}
	states := make([]MigrationRecoveryObject, 0, 43)
	for _, version := range []string{"005", "004"} {
		migration, ok := migrationByVersion(catalog, version)
		if !ok {
			return nil, fmt.Errorf("%w: recovery requires migration %s", ErrInvalidMigrationCatalog, version)
		}
		versionStates, stateErr := migrationRecoveryObjectStates(catalog, migration, actual)
		if stateErr != nil {
			return nil, stateErr
		}
		states = append(states, versionStates...)
	}
	return states, nil
}

// migrationRecoveryObjectStates 对单个 migration 自上一版本新增的 owned
// table/column/index/FK/CHECK 做同一套精确指纹判断。RecoveryPlan 与 Up 的
// partial-adoption preflight 必须共享这里，避免两条恢复路径接受不同 schema。
func migrationRecoveryObjectStates(catalog []Migration, migration Migration, actual map[string]*inspectedTable) ([]MigrationRecoveryObject, error) {
	states := make([]MigrationRecoveryObject, 0)
	for _, table := range migration.schemaTables {
		previous, existed := previousTableDefinition(catalog, migration.Version, table.Name)
		if !existed {
			state, err := recoveryExactTableState(migration.Version, table, actual)
			if err != nil {
				return nil, err
			}
			states = append(states, MigrationRecoveryObject{Version: migration.Version, Kind: "table", Table: table.Name, Name: table.Name, State: state})
			continue
		}
		for _, column := range addedSchemaColumns(previous.Columns, table.Columns) {
			state, err := recoveryColumnState(migration.Version, table, column, actual)
			if err != nil {
				return nil, err
			}
			states = append(states, MigrationRecoveryObject{Version: migration.Version, Kind: "column", Table: table.Name, Name: column.Name, State: state})
		}
		for _, index := range addedSchemaIndexes(previous.Indexes, table.Indexes) {
			state, err := recoveryIndexState(migration.Version, table, index, actual)
			if err != nil {
				return nil, err
			}
			states = append(states, MigrationRecoveryObject{Version: migration.Version, Kind: "index", Table: table.Name, Name: index.Name, State: state})
		}
		for _, foreignKey := range addedSchemaForeignKeys(previous.ForeignKeys, table.ForeignKeys) {
			state, err := recoveryForeignKeyState(migration.Version, table, foreignKey, actual)
			if err != nil {
				return nil, err
			}
			states = append(states, MigrationRecoveryObject{Version: migration.Version, Kind: "foreign_key", Table: table.Name, Name: foreignKey.Name, State: state})
		}
		for _, check := range addedSchemaChecks(previous.Checks, table.Checks) {
			state, err := recoveryCheckState(migration.Version, table, check, actual)
			if err != nil {
				return nil, err
			}
			states = append(states, MigrationRecoveryObject{Version: migration.Version, Kind: "check", Table: table.Name, Name: check.Name, State: state})
		}
	}
	return states, nil
}

func recoveryInspectionTables(catalog []Migration) ([]generator.SchemaTable, error) {
	byName := map[string]generator.SchemaTable{}
	for _, version := range []string{"005", "004"} {
		migration, ok := migrationByVersion(catalog, version)
		if !ok {
			return nil, fmt.Errorf("%w: recovery requires migration %s", ErrInvalidMigrationCatalog, version)
		}
		for _, table := range migration.schemaTables {
			if _, exists := byName[table.Name]; !exists {
				byName[table.Name] = table
			}
		}
	}
	names := make([]string, 0, len(byName))
	for name := range byName {
		names = append(names, name)
	}
	sort.Strings(names)
	tables := make([]generator.SchemaTable, 0, len(names))
	for _, name := range names {
		tables = append(tables, byName[name])
	}
	return tables, nil
}

func migrationByVersion(catalog []Migration, version string) (Migration, bool) {
	for _, migration := range catalog {
		if migration.Version == version {
			return migration, true
		}
	}
	return Migration{}, false
}

func previousTableDefinition(catalog []Migration, beforeVersion, tableName string) (generator.SchemaTable, bool) {
	for migrationIndex := len(catalog) - 1; migrationIndex >= 0; migrationIndex-- {
		migration := catalog[migrationIndex]
		if migration.Version >= beforeVersion {
			continue
		}
		for _, table := range migration.schemaTables {
			if table.Name == tableName {
				return table, true
			}
		}
	}
	return generator.SchemaTable{}, false
}

func recoveryExactTableState(version string, required generator.SchemaTable, actual map[string]*inspectedTable) (MigrationRecoveryObjectState, error) {
	got := actual[required.Name]
	if got == nil {
		return MigrationRecoveryObjectMissing, nil
	}
	if !strings.EqualFold(got.tableType, "BASE TABLE") || !strings.EqualFold(got.engine, "InnoDB") || got.comment != required.TableComment {
		return "", schemaMismatch(version, required.Name, "table", "type, engine, or table comment differs")
	}
	characterSet, collation := requiredTableTextDefaults(required)
	if !strings.EqualFold(got.collation, collation) || !strings.EqualFold(characterSetFromCollation(got.collation), characterSet) {
		return "", schemaMismatch(version, required.Name, "table charset/collation", "required text defaults differ")
	}
	if len(got.columnOrder) != len(required.Columns) {
		return "", schemaMismatch(version, required.Name, "columns", "exact column set differs")
	}
	for index, column := range required.Columns {
		if got.columnOrder[index] != column.Name {
			return "", schemaMismatch(version, required.Name, "columns", "exact column order differs")
		}
		if got.columns[column.Name].ordinal != int64(index+1) {
			return "", schemaMismatch(version, required.Name, "column "+column.Name+" ordinal", "ordinal position differs")
		}
	}
	requiredWithImplicitIndexes := required
	requiredWithImplicitIndexes.Indexes = requiredIndexesIncludingImplicitForeignKeys(required)
	if len(got.indexes) != len(requiredWithImplicitIndexes.Indexes)+1 || len(got.foreignKeys) != len(required.ForeignKeys) || len(got.checks) != len(required.Checks) {
		return "", schemaMismatch(version, required.Name, "constraints", "exact index, foreign key, or CHECK set differs")
	}
	if err := compareMigrationSchema(version, []generator.SchemaTable{requiredWithImplicitIndexes}, actual); err != nil {
		return "", err
	}
	for _, column := range required.Columns {
		if got.columns[column.Name].comment != column.Comment {
			return "", schemaMismatch(version, required.Name, "column "+column.Name+" comment", "column comment differs")
		}
	}
	return MigrationRecoveryObjectOwned, nil
}

func recoveryColumnState(version string, table generator.SchemaTable, required generator.SchemaColumn, actual map[string]*inspectedTable) (MigrationRecoveryObjectState, error) {
	gotTable := actual[table.Name]
	if gotTable == nil {
		return MigrationRecoveryObjectMissing, nil
	}
	got, exists := gotTable.columns[required.Name]
	if !exists {
		return MigrationRecoveryObjectMissing, nil
	}
	wantOrdinal := int64(0)
	for index, column := range table.Columns {
		if column.Name == required.Name {
			wantOrdinal = int64(index + 1)
			break
		}
	}
	wantNullable := "NO"
	if required.Nullable {
		wantNullable = "YES"
	}
	if normalizeType(got.sqlType) != normalizeType(required.SQLType) || !strings.EqualFold(got.nullable, wantNullable) || got.ordinal != wantOrdinal || got.comment != required.Comment {
		return "", schemaMismatch(version, table.Name, "column "+required.Name, "type, nullability, ordinal, or comment differs")
	}
	if normalizeDefault(got.defaultSQL, got.defaultValid) != normalizeDefault(required.DefaultSQL, required.DefaultSQL != "") {
		return "", schemaMismatch(version, table.Name, "column "+required.Name+" default", "default expression differs")
	}
	characterSet, collation := requiredTableTextDefaults(table)
	if err := compareColumnTextMetadata(version, table.Name, required, got, characterSet, collation); err != nil {
		return "", err
	}
	equal, generatedErr := generatedExpressionsEqual(required.GeneratedSQL, got.generatedSQL)
	if generatedErr != nil || !equal {
		return "", schemaMismatch(version, table.Name, "column "+required.Name+" generated expression", "expression differs")
	}
	if required.GeneratedSQL == "" {
		if strings.TrimSpace(got.extra) != "" {
			return "", schemaMismatch(version, table.Name, "column "+required.Name, "unexpected EXTRA attribute")
		}
	} else if !strings.Contains(strings.ToUpper(got.extra), strings.ToUpper(required.GeneratedStorage)) || !strings.Contains(strings.ToUpper(got.extra), "GENERATED") {
		return "", schemaMismatch(version, table.Name, "column "+required.Name, "generated storage differs")
	}
	return MigrationRecoveryObjectOwned, nil
}

func recoveryIndexState(version string, table generator.SchemaTable, required generator.SchemaIndex, actual map[string]*inspectedTable) (MigrationRecoveryObjectState, error) {
	gotTable := actual[table.Name]
	if gotTable == nil {
		return MigrationRecoveryObjectMissing, nil
	}
	got, exists := gotTable.indexes[required.Name]
	if !exists {
		return MigrationRecoveryObjectMissing, nil
	}
	if got.unique != required.Unique || len(got.parts) != len(required.Columns) {
		return "", schemaMismatch(version, table.Name, "index "+required.Name, "columns/order/uniqueness differ")
	}
	for index, column := range required.Columns {
		part := got.parts[index]
		if !part.columnValid || part.columnName != column || part.expressionValid || part.subPartValid || !part.collationValid || !strings.EqualFold(part.collation, "A") || !strings.EqualFold(part.indexType, "BTREE") || !strings.EqualFold(part.visible, "YES") {
			return "", schemaMismatch(version, table.Name, "index "+required.Name, "full index part metadata differs")
		}
	}
	return MigrationRecoveryObjectOwned, nil
}

func recoveryForeignKeyState(version string, table generator.SchemaTable, required generator.SchemaForeignKey, actual map[string]*inspectedTable) (MigrationRecoveryObjectState, error) {
	gotTable := actual[table.Name]
	if gotTable == nil {
		return MigrationRecoveryObjectMissing, nil
	}
	got, exists := gotTable.foreignKeys[required.Name]
	if !exists {
		return MigrationRecoveryObjectMissing, nil
	}
	if got.referenceSchema != gotTable.database || got.referenceTable != required.ReferenceTable || !equalStrings(got.columns, required.Columns) || !equalStrings(got.referenceColumns, required.ReferenceColumns) || normalizeReferentialAction(got.onDelete) != normalizeReferentialAction(required.OnDelete) || normalizeReferentialAction(got.onUpdate) != normalizeReferentialAction(required.OnUpdate) {
		return "", schemaMismatch(version, table.Name, "foreign key "+required.Name, "columns/reference/actions differ")
	}
	return MigrationRecoveryObjectOwned, nil
}

func recoveryCheckState(version string, table generator.SchemaTable, required generator.SchemaCheck, actual map[string]*inspectedTable) (MigrationRecoveryObjectState, error) {
	gotTable := actual[table.Name]
	if gotTable == nil {
		return MigrationRecoveryObjectMissing, nil
	}
	got, exists := gotTable.checks[required.Name]
	if !exists {
		return MigrationRecoveryObjectMissing, nil
	}
	if !strings.EqualFold(got.enforced, "YES") {
		return "", schemaMismatch(version, table.Name, "check "+required.Name, "CHECK is not enforced")
	}
	equal, err := checkExpressionsEqual(required.Expression, got.expression)
	if err != nil || !equal {
		return "", schemaMismatch(version, table.Name, "check "+required.Name, "normalized CHECK expression differs")
	}
	return MigrationRecoveryObjectOwned, nil
}

func characterSetFromCollation(collation string) string {
	if index := strings.IndexByte(collation, '_'); index >= 0 {
		return collation[:index]
	}
	return collation
}

func addedSchemaColumns(previous, current []generator.SchemaColumn) []generator.SchemaColumn {
	seen := map[string]struct{}{}
	for _, object := range previous {
		seen[object.Name] = struct{}{}
	}
	var added []generator.SchemaColumn
	for _, object := range current {
		if _, ok := seen[object.Name]; !ok {
			added = append(added, object)
		}
	}
	return added
}
func addedSchemaIndexes(previous, current []generator.SchemaIndex) []generator.SchemaIndex {
	seen := map[string]struct{}{}
	for _, object := range previous {
		seen[object.Name] = struct{}{}
	}
	var added []generator.SchemaIndex
	for _, object := range current {
		if _, ok := seen[object.Name]; !ok {
			added = append(added, object)
		}
	}
	return added
}
func addedSchemaForeignKeys(previous, current []generator.SchemaForeignKey) []generator.SchemaForeignKey {
	seen := map[string]struct{}{}
	for _, object := range previous {
		seen[object.Name] = struct{}{}
	}
	var added []generator.SchemaForeignKey
	for _, object := range current {
		if _, ok := seen[object.Name]; !ok {
			added = append(added, object)
		}
	}
	return added
}
func addedSchemaChecks(previous, current []generator.SchemaCheck) []generator.SchemaCheck {
	seen := map[string]struct{}{}
	for _, object := range previous {
		seen[object.Name] = struct{}{}
	}
	var added []generator.SchemaCheck
	for _, object := range current {
		if _, ok := seen[object.Name]; !ok {
			added = append(added, object)
		}
	}
	return added
}
