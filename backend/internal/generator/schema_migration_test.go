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
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "Stable child identifier."},
			{Name: "parent_id", SQLType: "VARCHAR(64)", Comment: "Owning parent identifier."},
			{Name: "slug", SQLType: "VARCHAR(190)", Comment: "Slug unique within the parent."},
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
	}

	sql, err := RenderCreateTable(table)
	if err != nil {
		t.Fatalf("render explicit table: %v", err)
	}
	if !strings.Contains(sql, "UNIQUE KEY uq_child_parent_slug (parent_id, slug)") {
		t.Fatalf("expected composite unique index in SQL, got:\n%s", sql)
	}
	if !strings.Contains(sql, "CONSTRAINT fk_child_parent FOREIGN KEY (parent_id) REFERENCES parent (id) ON DELETE CASCADE") {
		t.Fatalf("expected cascading foreign key in SQL, got:\n%s", sql)
	}
}
