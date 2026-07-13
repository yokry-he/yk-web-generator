package generator

import (
	"strings"
	"testing"
)

func TestAssetTablePreservesLegacyFieldsAndExplicitDefinitions(t *testing.T) {
	tables := AssetSchema().Tables
	if len(tables) == 0 {
		t.Fatal("expected the asset schema to contain at least one table")
	}

	table := tables[0]
	if len(table.Columns) == 0 {
		t.Fatal("expected legacy columns to remain populated")
	}
	if len(table.Indexes) == 0 {
		t.Fatal("expected legacy indexes to remain populated")
	}
	if len(table.ColumnDefinitions) == 0 {
		t.Fatal("expected explicit column definitions to be populated")
	}
	if table.ColumnDefinitions[0].Name != "id" {
		t.Fatalf("expected the first explicit column to be id, got %q", table.ColumnDefinitions[0].Name)
	}
}

func TestExplicitTableRendersCompositeUniqueAndForeignKey(t *testing.T) {
	table := SchemaTable{
		Name:         "child",
		Purpose:      "Store children belonging to a parent.",
		TableComment: "Child records.",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", DefaultSQL: "'child-1'", Comment: "Stable child identifier."},
			{Name: "parent_id", SQLType: "VARCHAR(64)", Nullable: true, Comment: "Owning parent identifier."},
			{Name: "slug", SQLType: "VARCHAR(190)", DefaultSQL: "'draft'", Comment: "Slug unique within the parent."},
			{Name: "normalized_slug", SQLType: "VARCHAR(190)", GeneratedSQL: "LOWER(slug)", GeneratedStorage: "STORED", Comment: "Normalized slug."},
		},
		Indexes: []SchemaIndex{
			{Name: "uq_child_parent_slug", Columns: []string{"parent_id", "slug"}, Unique: true},
		},
		ForeignKeys: []SchemaForeignKey{
			{
				Name:             "fk_child_parent",
				Columns:          []string{"parent_id"},
				ReferenceTable:   "parent",
				ReferenceColumns: []string{"id"},
				OnDelete:         "CASCADE",
			},
		},
		Checks: []SchemaCheck{
			{Name: "chk_child_slug", Expression: "slug <> ''"},
		},
	}

	sql, err := RenderCreateTable(table)
	if err != nil {
		t.Fatalf("render explicit table: %v", err)
	}
	wantFragments := []string{
		"id VARCHAR(64) NOT NULL DEFAULT 'child-1' COMMENT 'Stable child identifier.'",
		"parent_id VARCHAR(64) NULL COMMENT 'Owning parent identifier.'",
		"slug VARCHAR(190) NOT NULL DEFAULT 'draft' COMMENT 'Slug unique within the parent.'",
		"normalized_slug VARCHAR(190) GENERATED ALWAYS AS (LOWER(slug)) STORED NOT NULL COMMENT 'Normalized slug.'",
		"PRIMARY KEY (id)",
		"UNIQUE KEY uq_child_parent_slug (parent_id, slug)",
		"CONSTRAINT fk_child_parent FOREIGN KEY (parent_id) REFERENCES parent (id) ON DELETE CASCADE",
		"CONSTRAINT chk_child_slug CHECK (slug <> '')",
	}
	lastPosition := -1
	for _, fragment := range wantFragments {
		position := strings.Index(sql, fragment)
		if position < 0 {
			t.Fatalf("expected %q in SQL, got:\n%s", fragment, sql)
		}
		if position <= lastPosition {
			t.Fatalf("expected %q after the preceding definition, got:\n%s", fragment, sql)
		}
		lastPosition = position
	}
}

func TestRenderCreateTableRejectsInvalidDefinitions(t *testing.T) {
	tests := []struct {
		name       string
		mutate     func(*SchemaTable)
		wantErrors []string
	}{
		{
			name: "invalid identifier",
			mutate: func(table *SchemaTable) {
				table.Name = "Invalid-Table"
			},
			wantErrors: []string{"table identifier", "Invalid-Table"},
		},
		{
			name: "identifier longer than mysql limit",
			mutate: func(table *SchemaTable) {
				table.Name = strings.Repeat("a", 65)
			},
			wantErrors: []string{"table identifier", "64 bytes"},
		},
		{
			name: "empty columns",
			mutate: func(table *SchemaTable) {
				table.Columns = nil
			},
			wantErrors: []string{`schema table "child"`, "at least one column"},
		},
		{
			name: "missing id",
			mutate: func(table *SchemaTable) {
				table.Columns = table.Columns[1:]
			},
			wantErrors: []string{`schema table "child"`, "id primary key"},
		},
		{
			name: "duplicate column",
			mutate: func(table *SchemaTable) {
				table.Columns = append(table.Columns, table.Columns[0])
			},
			wantErrors: []string{`table "child"`, `duplicate column "id"`},
		},
		{
			name: "empty sql type",
			mutate: func(table *SchemaTable) {
				table.Columns[1].SQLType = "  "
			},
			wantErrors: []string{`table "child" column "parent_id"`, "sqlType"},
		},
		{
			name: "default and generated conflict",
			mutate: func(table *SchemaTable) {
				table.Columns[2].DefaultSQL = "'draft'"
				table.Columns[2].GeneratedSQL = "LOWER(slug)"
			},
			wantErrors: []string{`table "child" column "slug"`, "defaultSql", "generatedSql"},
		},
		{
			name: "invalid generated storage",
			mutate: func(table *SchemaTable) {
				table.Columns[2].GeneratedSQL = "LOWER(slug)"
				table.Columns[2].GeneratedStorage = "PERSISTED"
			},
			wantErrors: []string{`table "child" column "slug"`, "generatedStorage", "PERSISTED"},
		},
		{
			name: "storage without generated expression",
			mutate: func(table *SchemaTable) {
				table.Columns[2].GeneratedStorage = "STORED"
			},
			wantErrors: []string{`table "child" column "slug"`, "generatedStorage", "generatedSql"},
		},
		{
			name: "empty index",
			mutate: func(table *SchemaTable) {
				table.Indexes = []SchemaIndex{{Name: "idx_child_slug"}}
			},
			wantErrors: []string{`table "child" index "idx_child_slug"`, "at least one column"},
		},
		{
			name: "unknown index column",
			mutate: func(table *SchemaTable) {
				table.Indexes = []SchemaIndex{{Name: "idx_child_missing", Columns: []string{"missing"}}}
			},
			wantErrors: []string{`table "child" index idx_child_missing`, `unknown column "missing"`},
		},
		{
			name: "duplicate index name",
			mutate: func(table *SchemaTable) {
				table.Indexes = []SchemaIndex{
					{Name: "idx_child_slug", Columns: []string{"slug"}},
					{Name: "idx_child_slug", Columns: []string{"parent_id"}},
				}
			},
			wantErrors: []string{`table "child"`, `duplicate index "idx_child_slug"`},
		},
		{
			name: "foreign key column count mismatch",
			mutate: func(table *SchemaTable) {
				table.ForeignKeys = []SchemaForeignKey{{Name: "fk_child_parent", Columns: []string{"parent_id"}, ReferenceTable: "parent", ReferenceColumns: []string{"id", "tenant_id"}}}
			},
			wantErrors: []string{`table "child" foreign key "fk_child_parent"`, "equal non-zero"},
		},
		{
			name: "unknown foreign key column",
			mutate: func(table *SchemaTable) {
				table.ForeignKeys = []SchemaForeignKey{{Name: "fk_child_parent", Columns: []string{"missing"}, ReferenceTable: "parent", ReferenceColumns: []string{"id"}}}
			},
			wantErrors: []string{`table "child" foreign key fk_child_parent`, `unknown column "missing"`},
		},
		{
			name: "invalid foreign key action",
			mutate: func(table *SchemaTable) {
				table.ForeignKeys = []SchemaForeignKey{{Name: "fk_child_parent", Columns: []string{"parent_id"}, ReferenceTable: "parent", ReferenceColumns: []string{"id"}, OnDelete: "ERASE"}}
			},
			wantErrors: []string{`table "child" foreign key "fk_child_parent"`, "ON DELETE", "ERASE"},
		},
		{
			name: "set null requires nullable local columns",
			mutate: func(table *SchemaTable) {
				table.Columns[1].Nullable = false
				table.ForeignKeys = []SchemaForeignKey{{Name: "fk_child_parent", Columns: []string{"parent_id"}, ReferenceTable: "parent", ReferenceColumns: []string{"id"}, OnUpdate: "SET NULL"}}
			},
			wantErrors: []string{`table "child" foreign key "fk_child_parent"`, "SET NULL", `column "parent_id"`, "nullable"},
		},
		{
			name: "duplicate foreign key name",
			mutate: func(table *SchemaTable) {
				foreignKey := SchemaForeignKey{Name: "fk_child_parent", Columns: []string{"parent_id"}, ReferenceTable: "parent", ReferenceColumns: []string{"id"}}
				table.ForeignKeys = []SchemaForeignKey{foreignKey, foreignKey}
			},
			wantErrors: []string{`table "child"`, `duplicate foreign key "fk_child_parent"`},
		},
		{
			name: "empty check expression",
			mutate: func(table *SchemaTable) {
				table.Checks = []SchemaCheck{{Name: "chk_child_slug", Expression: "  "}}
			},
			wantErrors: []string{`table "child" check "chk_child_slug"`, "expression"},
		},
		{
			name: "duplicate check name",
			mutate: func(table *SchemaTable) {
				check := SchemaCheck{Name: "chk_child_slug", Expression: "slug <> ''"}
				table.Checks = []SchemaCheck{check, check}
			},
			wantErrors: []string{`table "child"`, `duplicate check "chk_child_slug"`},
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			table := validExplicitSchemaTable()
			test.mutate(&table)

			_, err := RenderCreateTable(table)
			if err == nil {
				t.Fatalf("expected invalid schema to be rejected: %+v", table)
			}
			for _, fragment := range test.wantErrors {
				if !strings.Contains(err.Error(), fragment) {
					t.Fatalf("expected error %q to contain %q", err, fragment)
				}
			}
		})
	}
}

func validExplicitSchemaTable() SchemaTable {
	return SchemaTable{
		Name:         "child",
		Purpose:      "Store children belonging to a parent.",
		TableComment: "Child records.",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "Stable child identifier."},
			{Name: "parent_id", SQLType: "VARCHAR(64)", Nullable: true, Comment: "Owning parent identifier."},
			{Name: "slug", SQLType: "VARCHAR(190)", Comment: "Child slug."},
		},
	}
}
