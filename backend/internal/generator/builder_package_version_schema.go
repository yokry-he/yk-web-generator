package generator

import "fmt"

const (
	builderPackageVersionMigrationVersion  = "004"
	builderPackageVersionMigrationName     = "builder_package_versions"
	builderPackageVersionMigrationUpPath   = "deployments/mysql/004_builder_package_versions.up.sql"
	builderPackageVersionMigrationDownPath = "deployments/mysql/004_builder_package_versions.down.sql"
)

// BuilderPackageVersionMigration pins every Builder aggregate and template
// snapshot to an exact package runtime. Known personal-site rows are backfilled
// to the only legacy runtime that could have created them. Unknown packages are
// deliberately left NULL: guessing their version would make an unsupported
// document look editable instead of failing closed.
func BuilderPackageVersionMigration() MigrationDefinition {
	tables := builderPackageVersionTables()
	if err := validateSchemaCollection(tables); err != nil {
		panic(fmt.Sprintf("validate builder package version migration %s: %v", builderPackageVersionMigrationVersion, err))
	}
	upSQL := `ALTER TABLE yk_builder_documents ADD COLUMN template_package_version VARCHAR(64) NULL COMMENT '创建文档时精确锁定的模板包语义版本；personal-site 历史行回填 1.0.0，未知旧包保持 NULL 并由应用拒绝编辑。' AFTER template_package_id;

ALTER TABLE yk_builder_templates ADD COLUMN template_package_version VARCHAR(64) NULL COMMENT '模板目录精确锁定的模板包语义版本；同一模板的不可变版本必须保持一致，未知旧包保持 NULL。' AFTER template_package_id;

ALTER TABLE yk_builder_template_versions ADD COLUMN template_package_version VARCHAR(64) NULL COMMENT '不可变模板快照创建时使用的精确模板包语义版本；用于恢复时选择匹配运行时并拒绝错误解释。' AFTER template_id;

UPDATE yk_builder_documents SET template_package_version = '1.0.0' WHERE template_package_id = 'personal-site' AND template_package_version IS NULL;

UPDATE yk_builder_templates SET template_package_version = '1.0.0' WHERE template_package_id = 'personal-site' AND template_package_version IS NULL;

UPDATE yk_builder_template_versions v JOIN yk_builder_templates t ON t.id = v.template_id SET v.template_package_version = '1.0.0' WHERE t.template_package_id = 'personal-site' AND v.template_package_version IS NULL;
`
	downSQL := `ALTER TABLE yk_builder_template_versions DROP COLUMN template_package_version;

ALTER TABLE yk_builder_templates DROP COLUMN template_package_version;

ALTER TABLE yk_builder_documents DROP COLUMN template_package_version;

DELETE FROM yk_schema_migrations WHERE version = '004';
`
	return MigrationDefinition{
		Version: builderPackageVersionMigrationVersion, Name: builderPackageVersionMigrationName,
		UpPath: builderPackageVersionMigrationUpPath, DownPath: builderPackageVersionMigrationDownPath,
		UpSQL: upSQL, DownSQL: downSQL, UpChecksum: migrationChecksum(upSQL), DownChecksum: migrationChecksum(downSQL),
		Tables: cloneSchemaTables(tables),
	}
}

func builderPackageVersionTables() []SchemaTable {
	all := BuilderPersistenceMigration().Tables
	result := make([]SchemaTable, 0, 3)
	for _, table := range all {
		var after string
		var comment string
		switch table.Name {
		case "yk_builder_documents":
			after = "template_package_id"
			comment = "创建文档时精确锁定的模板包语义版本；personal-site 历史行回填 1.0.0，未知旧包保持 NULL 并由应用拒绝编辑。"
		case "yk_builder_templates":
			after = "template_package_id"
			comment = "模板目录精确锁定的模板包语义版本；同一模板的不可变版本必须保持一致，未知旧包保持 NULL。"
		case "yk_builder_template_versions":
			after = "template_id"
			comment = "不可变模板快照创建时使用的精确模板包语义版本；用于恢复时选择匹配运行时并拒绝错误解释。"
		default:
			continue
		}
		column := SchemaColumn{Name: "template_package_version", SQLType: "VARCHAR(64)", Nullable: true, Comment: comment}
		columns := make([]SchemaColumn, 0, len(table.Columns)+1)
		for _, existing := range table.Columns {
			columns = append(columns, existing)
			if existing.Name == after {
				columns = append(columns, column)
			}
		}
		table.Columns = columns
		result = append(result, table)
	}
	return result
}
