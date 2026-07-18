package generator

import (
	"fmt"
	"regexp"
	"strings"
)

var schemaIdentifierPattern = regexp.MustCompile(`^[a-z][a-z0-9_]*$`)

const (
	// DefaultSchemaCharacterSet 与 DefaultSchemaCollation 是受版本控制表 contract 的
	// MySQL 8 默认文本编码。字段级验收从 SchemaTable 读取它们，避免 storage 维护第三份规则。
	DefaultSchemaCharacterSet = "utf8mb4"
	DefaultSchemaCollation    = "utf8mb4_0900_ai_ci"
)

// SchemaColumn 是迁移生成器使用的显式列定义。
//
// SQLType 只描述数据库类型本身（例如 VARCHAR(64) 或 JSON）；可空性、默认值、
// 生成列表达式、生成列存储方式和注释分别保存，避免后续迁移通过解析展示字符串来推断行为。
// SQLType、DefaultSQL、GeneratedSQL、GeneratedStorage 都处于 SQL 信任边界内：它们只允许
// 来自版本控制内的静态 Schema 定义，绝不能由 API 参数、表单值或其他运行时请求数据填充。
type SchemaColumn struct {
	Name             string `json:"name"`
	SQLType          string `json:"sqlType"`
	Nullable         bool   `json:"nullable"`
	DefaultSQL       string `json:"defaultSql,omitempty"`
	GeneratedSQL     string `json:"generatedSql,omitempty"`
	GeneratedStorage string `json:"generatedStorage,omitempty"`
	Comment          string `json:"comment"`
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

// SchemaCheck 描述具名检查约束。Expression 与列上的 SQL 片段共享信任边界：只允许
// 版本控制内的静态 Schema 表达式，绝不能拼入 API 参数或其他运行时请求值。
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
	CharacterSet string             `json:"characterSet"`
	Collation    string             `json:"collation"`
	Columns      []SchemaColumn     `json:"columns"`
	Indexes      []SchemaIndex      `json:"indexes"`
	ForeignKeys  []SchemaForeignKey `json:"foreignKeys"`
	Checks       []SchemaCheck      `json:"checks"`
}

// SchemaTablePrimaryIndex 返回 SchemaTable 渲染器与校验器共同采用的主键约定。
// SchemaTable 尚未把主键作为可变元数据暴露：所有受管表必须定义 id，并统一渲染
// PRIMARY(id)。其他包需要判断索引覆盖时必须读取本函数，不能另行硬编码该约定。
func SchemaTablePrimaryIndex() SchemaIndex {
	return SchemaIndex{Name: "PRIMARY", Columns: []string{"id"}, Unique: true}
}

// EffectiveSchemaTableTextDefaults 返回渲染与 information_schema 验收共同使用的表级
// charset/collation。空字段仅为旧测试或调用方保留兼容默认；正式迁移 metadata 会显式填充。
func EffectiveSchemaTableTextDefaults(table SchemaTable) (string, string) {
	characterSet, collation := table.CharacterSet, table.Collation
	if characterSet == "" {
		characterSet = DefaultSchemaCharacterSet
	}
	if collation == "" {
		collation = DefaultSchemaCollation
	}
	return characterSet, collation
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
			if column.GeneratedStorage != "" {
				definition += " " + column.GeneratedStorage
			}
		}
		// MySQL 生成列语法要求 VIRTUAL/STORED 位于 NULL/NOT NULL 之前；普通列也沿用
		// 同一显式可空性输出，避免数据库默认值掩盖 schema 意图。
		if column.Nullable {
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

	primary := SchemaTablePrimaryIndex()
	definitions = append(definitions, "  PRIMARY KEY ("+strings.Join(primary.Columns, ", ")+")")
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

	characterSet, collation := EffectiveSchemaTableTextDefaults(table)
	return "CREATE TABLE IF NOT EXISTS " + table.Name + " (\n" + strings.Join(definitions, ",\n") + "\n) ENGINE=InnoDB DEFAULT CHARSET=" + characterSet + " COLLATE=" + collation + " COMMENT='" + escapeSQLComment(table.TableComment) + "';", nil
}

// validateSchemaTable 在 SQL 拼接前验证所有可作为标识符或引用关系的数据。
// 这样静态 schema 写错时会在测试或启动迁移前立即失败，而不是生成部分有效的 DDL。
func validateSchemaTable(table SchemaTable) error {
	if err := validateSchemaIdentifier("table", table.Name); err != nil {
		return err
	}
	characterSet, collation := EffectiveSchemaTableTextDefaults(table)
	if !schemaIdentifierPattern.MatchString(characterSet) || !schemaIdentifierPattern.MatchString(collation) {
		return fmt.Errorf("schema table %q has invalid characterSet %q or collation %q", table.Name, characterSet, collation)
	}
	if len(table.Columns) == 0 {
		return fmt.Errorf("schema table %q must define at least one column", table.Name)
	}

	columnDefinitions := make(map[string]SchemaColumn, len(table.Columns))
	for _, column := range table.Columns {
		if err := validateSchemaIdentifier("column", column.Name); err != nil {
			return fmt.Errorf("table %q: %w", table.Name, err)
		}
		if _, exists := columnDefinitions[column.Name]; exists {
			return fmt.Errorf("table %q defines duplicate column %q", table.Name, column.Name)
		}
		if strings.TrimSpace(column.SQLType) == "" {
			return fmt.Errorf("table %q column %q must define sqlType", table.Name, column.Name)
		}
		if column.DefaultSQL != "" && column.GeneratedSQL != "" {
			return fmt.Errorf("table %q column %q cannot define both defaultSql and generatedSql", table.Name, column.Name)
		}
		switch column.GeneratedStorage {
		case "", "VIRTUAL", "STORED":
		default:
			return fmt.Errorf("table %q column %q generatedStorage %q must be VIRTUAL or STORED", table.Name, column.Name, column.GeneratedStorage)
		}
		if column.GeneratedStorage != "" && column.GeneratedSQL == "" {
			return fmt.Errorf("table %q column %q cannot define generatedStorage without generatedSql", table.Name, column.Name)
		}
		columnDefinitions[column.Name] = column
	}
	primary := SchemaTablePrimaryIndex()
	for _, column := range primary.Columns {
		if _, exists := columnDefinitions[column]; !exists {
			return fmt.Errorf("schema table %q must define the conventional %s primary key", table.Name, strings.Join(primary.Columns, ", "))
		}
	}

	indexNames := make(map[string]struct{}, len(table.Indexes))
	for _, index := range table.Indexes {
		if err := validateSchemaIdentifier("index", index.Name); err != nil {
			return fmt.Errorf("table %q: %w", table.Name, err)
		}
		if _, exists := indexNames[index.Name]; exists {
			return fmt.Errorf("table %q defines duplicate index %q", table.Name, index.Name)
		}
		indexNames[index.Name] = struct{}{}
		if len(index.Columns) == 0 {
			return fmt.Errorf("table %q index %q must reference at least one column", table.Name, index.Name)
		}
		for _, column := range index.Columns {
			if err := validateLocalColumn(table.Name, "index "+index.Name, column, columnDefinitions); err != nil {
				return err
			}
		}
	}

	foreignKeyNames := make(map[string]struct{}, len(table.ForeignKeys))
	for _, foreignKey := range table.ForeignKeys {
		if err := validateSchemaIdentifier("foreign key", foreignKey.Name); err != nil {
			return fmt.Errorf("table %q: %w", table.Name, err)
		}
		if err := validateSchemaIdentifier("referenced table", foreignKey.ReferenceTable); err != nil {
			return fmt.Errorf("table %q foreign key %q: %w", table.Name, foreignKey.Name, err)
		}
		if _, exists := foreignKeyNames[foreignKey.Name]; exists {
			return fmt.Errorf("table %q defines duplicate foreign key %q", table.Name, foreignKey.Name)
		}
		foreignKeyNames[foreignKey.Name] = struct{}{}
		if len(foreignKey.Columns) == 0 || len(foreignKey.Columns) != len(foreignKey.ReferenceColumns) {
			return fmt.Errorf("table %q foreign key %q must define equal non-zero local and referenced column counts", table.Name, foreignKey.Name)
		}
		for index, column := range foreignKey.Columns {
			if err := validateLocalColumn(table.Name, "foreign key "+foreignKey.Name, column, columnDefinitions); err != nil {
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
		for _, action := range []struct {
			clause string
			value  string
		}{
			{clause: "ON DELETE", value: foreignKey.OnDelete},
			{clause: "ON UPDATE", value: foreignKey.OnUpdate},
		} {
			if strings.EqualFold(action.value, "SET NULL") {
				for _, columnName := range foreignKey.Columns {
					if !columnDefinitions[columnName].Nullable {
						return fmt.Errorf("table %q foreign key %q uses %s SET NULL but local column %q is not nullable", table.Name, foreignKey.Name, action.clause, columnName)
					}
				}
			}
		}
	}

	checkNames := make(map[string]struct{}, len(table.Checks))
	for _, check := range table.Checks {
		if err := validateSchemaIdentifier("check", check.Name); err != nil {
			return fmt.Errorf("table %q: %w", table.Name, err)
		}
		if strings.TrimSpace(check.Expression) == "" {
			return fmt.Errorf("table %q check %q must define an expression", table.Name, check.Name)
		}
		if _, exists := checkNames[check.Name]; exists {
			return fmt.Errorf("table %q defines duplicate check %q", table.Name, check.Name)
		}
		checkNames[check.Name] = struct{}{}
	}
	return nil
}

func validateSchemaIdentifier(kind string, identifier string) error {
	if !schemaIdentifierPattern.MatchString(identifier) {
		return fmt.Errorf("%s identifier %q must match %s", kind, identifier, schemaIdentifierPattern.String())
	}
	// MySQL 的标识符上限按字节计算而不是按 Unicode 字符数计算。虽然当前命名规则仅
	// 接受 ASCII，这里仍直接使用 len，明确锁定数据库真实限制并防止未来放宽正则后回归。
	if len(identifier) > 64 {
		return fmt.Errorf("%s identifier %q exceeds the MySQL limit of 64 bytes", kind, identifier)
	}
	return nil
}

func validateLocalColumn(tableName string, owner string, column string, columns map[string]SchemaColumn) error {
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
