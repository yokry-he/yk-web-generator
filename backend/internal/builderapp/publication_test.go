package builderapp

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"testing"

	"yk-web-generator/backend/internal/builder"
)

func (state *versionState) getPublication(id string) (Publication, error) {
	if id != state.document.Document.ID || state.publication == (Publication{}) {
		return Publication{}, ErrNotFound
	}
	return state.publication, nil
}

func (read *versionReadFake) GetPublication(_ context.Context, id string) (Publication, error) {
	read.transactions.mu.Lock()
	defer read.transactions.mu.Unlock()
	return read.transactions.state.getPublication(id)
}

func (store *versionStoreFake) GetPublication(_ context.Context, id string) (Publication, error) {
	return store.state.getPublication(id)
}

func (store *versionStoreFake) SetPublication(_ context.Context, id string, version VersionSummary) error {
	if id != version.DocumentID || id != store.state.document.Document.ID || !reflect.DeepEqual(store.lockOrder, []string{"project", "document"}) {
		return ErrInvalidArgument
	}
	store.transactions.publicationWrites++
	store.state.publication = Publication{VersionID: version.ID, VersionNumber: version.VersionNumber}
	return store.transactions.publicationWriteErr
}

func publicationOwner() Actor {
	return NewActor("owner-1", []string{"builder.read", "builder.edit"})
}

func newPublicationFixture(t *testing.T) (*versionFixture, StoredVersion, StoredVersion) {
	t.Helper()
	fixture := newVersionFixture(t, 7)
	snapshot := fixture.transactions.state.document.Document
	snapshot.Revision = 2
	first := versionForTest(t, "bver_first", 1, snapshot, "owner-1", fixture.clock.Now())
	snapshot.Revision = 4
	second := versionForTest(t, "bver_second", 2, snapshot, "owner-1", fixture.clock.Now())
	fixture.transactions.state.versions = []StoredVersion{first, second}
	return fixture, first, second
}

func TestPublicationSelectsOnlyExplicitVersionAndSupportsRollback(t *testing.T) {
	fixture, first, second := newPublicationFixture(t)
	actor := publicationOwner()
	audit := &recordingAuditSink{}
	fixture.service.audit = audit
	before, err := fixture.transactions.state.document.Clone()
	if err != nil {
		t.Fatal(err)
	}
	public := func() (builder.Document, error) {
		return fixture.service.GetPublishedDocument(t.Context(), fixture.documentID)
	}
	if status, err := fixture.service.GetPublication(t.Context(), actor, fixture.documentID); err != nil || status != nil {
		t.Fatalf("未发布状态: %v %v", status, err)
	}
	if _, err := public(); !errors.Is(err, ErrNotFound) || fixture.transactions.versionReads != 0 {
		t.Fatalf("未发布时不应读取快照: %v reads=%d", err, fixture.transactions.versionReads)
	}
	publish := func(version StoredVersion, expected string) {
		t.Helper()
		result, err := fixture.service.PublishVersion(t.Context(), actor, fixture.documentID, version.ID, expected)
		if err != nil || result != (Publication{VersionID: version.ID, VersionNumber: version.VersionNumber}) {
			t.Fatalf("发布 %s: %+v %v", version.ID, result, err)
		}
		got, err := public()
		raw, marshalErr := json.Marshal(got)
		if err != nil || marshalErr != nil || !bytes.Equal(raw, version.DocumentJSON) {
			t.Fatalf("访客快照 %v %v", got.ID, err)
		}
		status, err := fixture.service.GetPublication(t.Context(), actor, fixture.documentID)
		if err != nil || status == nil || *status != result {
			t.Fatalf("管理状态: %v %v", status, err)
		}
	}
	publish(first, "")
	publish(first, "")
	if fixture.transactions.publicationWrites != 1 {
		t.Fatalf("重试重复更新 %d 次", fixture.transactions.publicationWrites)
	}
	assertAuditEvent(t, audit, 1, auditVersionPublished, fixture.documentID)
	if metadata := audit.events[0].Metadata; len(metadata) != 2 || metadata["versionId"] != first.ID || metadata["versionNumber"] != "1" {
		t.Fatalf("发布审计元数据=%v", metadata)
	}
	if _, err := fixture.service.PublishVersion(t.Context(), actor, fixture.documentID, second.ID, ""); !errors.Is(err, ErrPublicationConflict) {
		t.Fatalf("旧状态更新应冲突: %v", err)
	}
	assertAuditEvent(t, audit, 2, auditConflict, fixture.documentID)
	publish(second, first.ID)
	publish(first, second.ID)
	if !reflect.DeepEqual(fixture.transactions.state.document, before) || fixture.transactions.saveCalls != 0 || fixture.transactions.createCalls != 0 || !reflect.DeepEqual(fixture.transactions.state.versions, []StoredVersion{first, second}) {
		t.Fatal("发布改变了草稿或版本历史")
	}
}

func TestPublicationRejectsConcurrentStaleWriters(t *testing.T) {
	fixture, first, second := newPublicationFixture(t)
	start := make(chan struct{})
	results := make(chan error, 2)
	for _, version := range []StoredVersion{first, second} {
		go func(id string) {
			<-start
			_, err := fixture.service.PublishVersion(t.Context(), publicationOwner(), fixture.documentID, id, "")
			results <- err
		}(version.ID)
	}
	close(start)
	var wins, conflicts int
	for range 2 {
		switch err := <-results; {
		case err == nil:
			wins++
		case errors.Is(err, ErrPublicationConflict):
			conflicts++
		default:
			t.Fatal(err)
		}
	}
	if wins != 1 || conflicts != 1 || fixture.transactions.publicationWrites != 1 {
		t.Fatalf("wins=%d conflicts=%d writes=%d", wins, conflicts, fixture.transactions.publicationWrites)
	}
}

func TestPublicationEnforcesOwnershipPermissionsAndVersionScope(t *testing.T) {
	fixture, first, _ := newPublicationFixture(t)
	for _, tc := range []struct {
		name                  string
		actor                 Actor
		documentID, versionID string
		want                  error
	}{
		{"缺少编辑权限", NewActor("owner-1", []string{"builder.read"}), fixture.documentID, first.ID, ErrForbidden},
		{"他人项目", NewActor("another", []string{"builder.edit"}), fixture.documentID, first.ID, ErrNotFound},
		{"他人或缺失版本", publicationOwner(), fixture.documentID, "bver_foreign", ErrNotFound},
		{"未知文档", publicationOwner(), "bdoc_missing", first.ID, ErrNotFound},
		{"非法版本 ID", publicationOwner(), fixture.documentID, "bad/ID", ErrInvalidArgument},
	} {
		if _, err := fixture.service.PublishVersion(t.Context(), tc.actor, tc.documentID, tc.versionID, ""); !errors.Is(err, tc.want) {
			t.Fatalf("%s: %v", tc.name, err)
		}
	}
	if fixture.transactions.publicationWrites != 0 {
		t.Fatal("失败请求写入了发布指针")
	}
	if _, err := fixture.service.GetPublication(t.Context(), NewActor("another", []string{"builder.read"}), fixture.documentID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("他人可读取管理状态: %v", err)
	}
	admin := NewActor("governor", []string{"builder.edit", adminPermission})
	if _, err := fixture.service.PublishVersion(t.Context(), admin, fixture.documentID, first.ID, ""); err != nil {
		t.Fatalf("治理管理员发布: %v", err)
	}
}

func TestPublicationRequiresSupportedValidatedImmutableSnapshot(t *testing.T) {
	for _, tc := range []struct {
		name   string
		mutate func(*builder.Document)
		want   error
	}{
		{"其他包", func(d *builder.Document) { d.TemplatePackageID = "other" }, ErrTemplatePackageUnsupported},
		{"其他包版本", func(d *builder.Document) { d.TemplatePackageVersion = "2.0.0" }, ErrTemplatePackageUnsupported},
		{"旧 schema", func(d *builder.Document) { d.SchemaVersion = 1 }, ErrValidation},
		{"无有效首页", func(d *builder.Document) { d.Pages = []builder.Page{} }, ErrValidation},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fixture, _, _ := newPublicationFixture(t)
			snapshot := fixture.transactions.state.document.Document
			tc.mutate(&snapshot)
			v := versionForTest(t, "bver_bad", 3, snapshot, "owner-1", fixture.clock.Now())
			fixture.transactions.state.versions = []StoredVersion{v}
			if _, err := fixture.service.PublishVersion(t.Context(), publicationOwner(), fixture.documentID, v.ID, ""); !errors.Is(err, tc.want) {
				t.Fatalf("发布错误 %v", err)
			}
			fixture.transactions.state.publication = Publication{VersionID: v.ID, VersionNumber: v.VersionNumber}
			if _, err := fixture.service.GetPublishedDocument(t.Context(), fixture.documentID); !errors.Is(err, tc.want) {
				t.Fatalf("访客错误 %v", err)
			}
		})
	}
	fixture, first, _ := newPublicationFixture(t)
	fixture.transactions.state.versions[0].ContentSHA256 = fixture.transactions.state.versions[1].ContentSHA256
	if _, err := fixture.service.PublishVersion(t.Context(), publicationOwner(), fixture.documentID, first.ID, ""); !errors.Is(err, ErrValidation) {
		t.Fatalf("校验和不匹配 %v", err)
	}
	fixture.transactions.state.publication = Publication{VersionID: first.ID, VersionNumber: first.VersionNumber}
	if _, err := fixture.service.GetPublishedDocument(t.Context(), fixture.documentID); !errors.Is(err, ErrValidation) {
		t.Fatalf("访客返回了校验和不匹配的快照: %v", err)
	}
}

func TestPublicationFailedTransactionKeepsPriorVersionAndAudit(t *testing.T) {
	fixture, first, second := newPublicationFixture(t)
	initial := Publication{VersionID: first.ID, VersionNumber: first.VersionNumber}
	fixture.transactions.state.publication = initial
	fixture.transactions.publicationWriteErr = ErrPersistenceUnavailable
	audit := &recordingAuditSink{}
	fixture.service.audit = audit
	if _, err := fixture.service.PublishVersion(t.Context(), publicationOwner(), fixture.documentID, second.ID, first.ID); !errors.Is(err, ErrPersistenceUnavailable) {
		t.Fatalf("持久化错误 %v", err)
	}
	if fixture.transactions.state.publication != initial || len(audit.events) != 0 {
		t.Fatal("失败事务改变线上版本或发出成功审计")
	}
}

func TestPublicQueryContractChecksMappedColumnsBeforePublishing(t *testing.T) {
	doc := builder.FixtureDocument()
	section := doc.Pages[0].Root.Children["default"][0]
	group := section.Children["default"][0]
	hero := group.Children["default"][0]
	def := builder.ProjectComponent{Name: "商品", Root: group, Fields: []builder.ProjectField{{Key: "price", Label: "价格", NodeID: hero.ID, Property: "heading"}}}
	doc, _, err := builder.ApplyCommand(doc, builder.PersonalSiteRegistry(), builder.Command{Type: builder.CommandSaveProjectComponent, DefinitionID: "card", SourceNodeID: group.ID, Definition: &def})
	if err != nil {
		t.Fatal(err)
	}
	doc.Pages[0].Root.Children["default"][0].Children["default"][0].Props["repeat"] = `{"queryId":"query_products","fields":{"price":{"column":"cents","format":"cnyCents"}}}`
	service := &Service{}
	if err := service.checkPublicationQueries(t.Context(), doc); err == nil {
		t.Fatal("缺少授权的查询不应发布")
	}
	service.SetPublicationQueryColumns(func(_ context.Context, id, query string) ([]string, error) {
		if id != doc.ID || query != "query_products" {
			t.Fatal("项目或查询范围不匹配")
		}
		return []string{"name"}, nil
	})
	if err := service.checkPublicationQueries(t.Context(), doc); err == nil {
		t.Fatal("映射到未公开的列不应发布")
	}
	service.SetPublicationQueryColumns(func(context.Context, string, string) ([]string, error) { return []string{"cents"}, nil })
	if err := service.checkPublicationQueries(t.Context(), doc); err != nil {
		t.Fatal(err)
	}
}
