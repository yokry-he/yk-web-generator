package storage

import (
	"encoding/json"
	"testing"
	"time"

	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapp"
)

// 通过真实事务执行捕获、重开草稿和版本读取，覆盖全局 JSON 列与页面行的独立写入。
func TestMySQLProjectComponentSurvivesReloadAndVersion(t *testing.T) {
	db := builderIntegrationDB(t)
	limits := builderapp.DefaultLimits()
	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, limits)
	stored := createIntegrationDocument(t, transactions, "project_component")
	ids := &integrationIDGenerator{values: []string{"brec_capture", "brec_capture_token", "bver_pinned", "brec_edit", "brec_edit_token"}}
	openService := func() *builderapp.Service {
		t.Helper()
		s, err := builderapp.NewService(NewMySQLTransactions(db, fixtureRegistryProvider{}, limits), integrationClock{stored.CreatedAt.Add(time.Second)}, ids, fixtureRegistryProvider{}, integrationAuditSink{}, limits)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	service := openService()
	actor := builderapp.NewActor("user_test", []string{"builder.read", "builder.edit"})
	source := stored.Document.Pages[0].Root.Children["default"][0].Children["default"][0].Children["default"][0]
	definition := builder.ProjectComponent{Name: "原始组件", Root: source, Fields: []builder.ProjectField{{Key: "title", Label: "标题", NodeID: source.ID, Property: "heading"}}}
	batch := builderapp.CommandBatch{DocumentID: stored.Document.ID, BaseRevision: 0, IdempotencyKey: "capture", Commands: []builder.Command{{Type: builder.CommandSaveProjectComponent, DefinitionID: "shared", Definition: &definition, SourceNodeID: source.ID}}}
	if _, err := service.ApplyCommandBatch(t.Context(), actor, batch); err != nil {
		t.Fatal(err)
	}
	service = openService()
	reopened, err := service.GetDocument(t.Context(), actor, stored.Document.ID)
	if err != nil {
		t.Fatal(err)
	}
	instance := reopened.Document.Pages[0].Root.Children["default"][0].Children["default"][0].Children["default"][0]
	if reopened.Document.ProjectComponents["shared"].Name != "原始组件" || instance.ComponentType != "project.instance" || reopened.PageRevisions[stored.Document.Pages[0].ID] != 1 {
		t.Fatal("重开后捕获的定义或实例不一致")
	}
	version, err := service.CreateVersion(t.Context(), actor, stored.Document.ID, builderapp.CreateVersionRequest{BaseRevision: 1, Label: "线上用版本"})
	if err != nil {
		t.Fatal(err)
	}
	definition.Name = "新草稿"
	batch.Commands[0].SourceNodeID = ""
	batch.BaseRevision = 1
	batch.IdempotencyKey = "edit"
	if _, err := service.ApplyCommandBatch(t.Context(), actor, batch); err != nil {
		t.Fatal(err)
	}
	pinned, err := openService().GetVersion(t.Context(), actor, stored.Document.ID, version.ID)
	if err != nil {
		t.Fatal(err)
	}
	var snapshot builder.Document
	if err := json.Unmarshal(pinned.DocumentJSON, &snapshot); err != nil {
		t.Fatal(err)
	}
	if snapshot.ProjectComponents["shared"].Name != "原始组件" {
		t.Fatal("定义更新覆盖了旧版本")
	}
}
