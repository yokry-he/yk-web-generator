package generator

import (
	"fmt"
	"regexp"
	"strings"
)

var schemaIdentifierPattern = regexp.MustCompile(`^[a-z][a-z0-9_]*$`)

// SchemaColumn 是迁移生成器使用的显式列定义。
//
// SQLType 只描述数据库类型本身（例如 VARCHAR(64) 或 JSON）；可空性、默认值、
// 生成列表达式和注释分别保存，避免后续迁移通过解析展示字符串来推断列行为。
// DefaultSQL 与 GeneratedSQL 是受版本控制的 schema 元数据，不得由 API 请求值填充。
type SchemaColumn struct {
	Name         string `json:"name"`
	SQLType      string `json:"sqlType"`
	Nullable     bool   `json:"nullable"`
	DefaultSQL   string `json:"defaultSql,omitempty"`
	GeneratedSQL string `json:"generatedSql,omitempty"`
	Comment      string `json:"comment"`
}

// SchemaIndex 描述普通索引或唯一索引。Columns 的顺序具有业务含义，渲染时保持不变。
type SchemaIndex struct {
	Name    string   `json:"name"`
	Columns []string `json:"columns"`
	Unique  bool     `json:"unique"`
}

// SchemaForeignKey 描述跨表引用及其更新、删除策略。
// Columns 与 ReferenceColumns 按位置一一对应，支持后续迁移声明复合外键。
type SchemaForeignKey struct {
	Name             string   `json:"name"`
	Columns          []string `json:"columns"`
	ReferenceTable   string   `json:"referenceTable"`
	ReferenceColumns []string `json:"referenceColumns"`
	OnDelete         string   `json:"onDelete,omitempty"`
	OnUpdate         string   `json:"onUpdate,omitempty"`
}

// SchemaCheck 描述具名检查约束。Expression 是受版本控制的 SQL 表达式，不能接收运行时请求值。
type SchemaCheck struct {
	Name       string `json:"name"`
	Expression string `json:"expression"`
}

// SchemaTable 是用于生成确定性 CREATE TABLE 语句的完整表定义。
//
// 各切片均按声明顺序输出，确保迁移 SQL 在不同运行和环境中保持稳定。当前基线表统一
// 使用 id 作为主键，因此主键无需重复存储在旧 API 元数据与显式元数据中。
type SchemaTable struct {
	Name         string             `json:"name"`
	Purpose      string             `json:"purpose"`
	TableComment string             `json:"tableComment"`
	Columns      []SchemaColumn     `json:"columns"`
	Indexes      []SchemaIndex      `json:"indexes"`
	ForeignKeys  []SchemaForeignKey `json:"foreignKeys"`
	Checks       []SchemaCheck      `json:"checks"`
}

// RenderCreateTable 校验显式表定义并按列、主键、索引、外键、检查约束的固定顺序
// 生成 MySQL 8 CREATE TABLE 语句。
//
// 渲染器只接受 schema 代码中声明的元数据。注释会作为字符串字面量安全转义；其余 SQL
// 片段用于表达数据库类型、默认值和约束，调用方不得把 HTTP 请求或其他运行时输入写入其中。
func RenderCreateTable(table SchemaTable) (string, error) {
	if err := validateSchemaTable(table); err != nil {
		return "", err
	}

	definitions := make([]string, 0, len(table.Columns)+1+len(table.Indexes)+len(table.ForeignKeys)+len(table.Checks))
	for _, column := range table.Columns {
		definition := "  " + column.Name + " " + column.SQLType
		if column.GeneratedSQL != "" {
			definition += " GENERATED ALWAYS AS (" + column.GeneratedSQL + ")"
		} else if column.Nullable {
			definition += " NULL"
		} else {
			definition += " NOT NULL"
		}
		if column.DefaultSQL != "" {
			definition += " DEFAULT " + column.DefaultSQL
		}
		definition += " COMMENT '" + escapeSQLComment(column.Comment) + "'"
		definitions = append(definitions, definition)
	}

	definitions = append(definitions, "  PRIMARY KEY (id)")
	for _, index := range table.Indexes {
		prefix := "  KEY "
		if index.Unique {
			prefix = "  UNIQUE KEY "
		}
		definitions = append(definitions, prefix+index.Name+" ("+strings.Join(index.Columns, ", ")+")")
	}
	for _, foreignKey := range table.ForeignKeys {
		definition := "  CONSTRAINT " + foreignKey.Name + " FOREIGN KEY (" + strings.Join(foreignKey.Columns, ", ") + ") REFERENCES " + foreignKey.ReferenceTable + " (" + strings.Join(foreignKey.ReferenceColumns, ", ") + ")"
		if foreignKey.OnDelete != "" {
			definition += " ON DELETE " + strings.ToUpper(foreignKey.OnDelete)
		}
		if foreignKey.OnUpdate != "" {
			definition += " ON UPDATE " + strings.ToUpper(foreignKey.OnUpdate)
		}
		definitions = append(definitions, definition)
	}
	for _, check := range table.Checks {
		definitions = append(definitions, "  CONSTRAINT "+check.Name+" CHECK ("+check.Expression+")")
	}

	return "CREATE TABLE IF NOT EXISTS " + table.Name + " (\n" + strings.Join(definitions, ",\n") + "\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='" + escapeSQLComment(table.TableComment) + "';", nil
}

// validateSchemaTable 在 SQL 拼接前验证所有可作为标识符或引用关系的数据。
// 这样静态 schema 写错时会在测试或启动迁移前立即失败，而不是生成部分有效的 DDL。
func validateSchemaTable(table SchemaTable) error {
	if err := validateSchemaIdentifier("table", table.Name); err != nil {
		return err
	}
	if len(table.Columns) == 0 {
		return fmt.Errorf("schema table %q must define at least one column", table.Name)
	}

	columnNames := make(map[string]struct{}, len(table.Columns))
	for _, column := range table.Columns {
		if err := validateSchemaIdentifier("column", column.Name); err != nil {
			return fmt.Errorf("table %q: %w", table.Name, err)
		}
		if _, exists := columnNames[column.Name]; exists {
			return fmt.Errorf("table %q defines duplicate column %q", table.Name, column.Name)
		}
		if strings.TrimSpace(column.SQLType) == "" {
			return fmt.Errorf("table %q column %q must define sqlType", table.Name, column.Name)
		}
		if column.DefaultSQL != "" && column.GeneratedSQL != "" {
			return fmt.Errorf("table %q column %q cannot define both defaultSql and generatedSql", table.Name, column.Name)
		}
		columnNames[column.Name] = struct{}{}
	}
	if _, exists := columnNames["id"]; !exists {
		return fmt.Errorf("schema table %q must define the conventional id primary key", table.Name)
	}

	for _, index := range table.Indexes {
		if err := validateSchemaIdentifier("index", index.Name); err != nil {
			return fmt.Errorf("table %q: %w", table.Name, err)
		}
		if len(index.Columns) == 0 {
			return fmt.Errorf("table %q index %q must reference at least one column", table.Name, index.Name)
		}
		for _, column := range index.Columns {
			if err := validateLocalColumn(table.Name, "index "+index.Name, column, columnNames); err != nil {
				return err
			}
		}
	}

	for _, foreignKey := range table.ForeignKeys {
		if err := validateSchemaIdentifier("foreign key", foreignKey.Name); err != nil {
			return fmt.Errorf("table %q: %w", table.Name, err)
		}
		if err := validateSchemaIdentifier("referenced table", foreignKey.ReferenceTable); err != nil {
			return fmt.Errorf("table %q foreign key %q: %w", table.Name, foreignKey.Name, err)
		}
		if len(foreignKey.Columns) == 0 || len(foreignKey.Columns) != len(foreignKey.ReferenceColumns) {
			return fmt.Errorf("table %q foreign key %q must define equal non-zero local and referenced column counts", table.Name, foreignKey.Name)
		}
		for index, column := range foreignKey.Columns {
			if err := validateLocalColumn(table.Name, "foreign key "+foreignKey.Name, column, columnNames); err != nil {
				return err
			}
			if err := validateSchemaIdentifier("referenced column", foreignKey.ReferenceColumns[index]); err != nil {
				return fmt.Errorf("table %q foreign key %q: %w", table.Name, foreignKey.Name, err)
			}
		}
		if err := validateReferentialAction("ON DELETE", foreignKey.OnDelete); err != nil {
			return fmt.Errorf("table %q foreign key %q: %w", table.Name, foreignKey.Name, err)
		}
		if err := validateReferentialAction("ON UPDATE", foreignKey.OnUpdate); err != nil {
			return fmt.Errorf("table %q foreign key %q: %w", table.Name, foreignKey.Name, err)
		}
	}

	for _, check := range table.Checks {
		if err := validateSchemaIdentifier("check", check.Name); err != nil {
			return fmt.Errorf("table %q: %w", table.Name, err)
		}
		if strings.TrimSpace(check.Expression) == "" {
			return fmt.Errorf("table %q check %q must define an expression", table.Name, check.Name)
		}
	}
	return nil
}

func validateSchemaIdentifier(kind string, identifier string) error {
	if !schemaIdentifierPattern.MatchString(identifier) {
		return fmt.Errorf("%s identifier %q must match %s", kind, identifier, schemaIdentifierPattern.String())
	}
	return nil
}

func validateLocalColumn(tableName string, owner string, column string, columns map[string]struct{}) error {
	if err := validateSchemaIdentifier("column", column); err != nil {
		return fmt.Errorf("table %q %s: %w", tableName, owner, err)
	}
	if _, exists := columns[column]; !exists {
		return fmt.Errorf("table %q %s references unknown column %q", tableName, owner, column)
	}
	return nil
}

func validateReferentialAction(clause string, action string) error {
	if action == "" {
		return nil
	}
	switch strings.ToUpper(action) {
	case "RESTRICT", "CASCADE", "SET NULL", "NO ACTION":
		return nil
	default:
		return fmt.Errorf("%s action %q is not supported", clause, action)
	}
}
