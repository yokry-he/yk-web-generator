package builderapp

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"yk-web-generator/backend/internal/builder"
)

func TestCreateVersionStoresCurrentValidatedSnapshot(t *testing.T) {
	fixture := newVersionFixture(t, 4)
	audit := &recordingAuditSink{}
	fixture.service.audit = audit
	result, err := fixture.service.CreateVersion(t.Context(), NewActor("owner-1", nil), fixture.documentID, CreateVersionRequest{BaseRevision: 4, Label: "Release 1", Description: "complete snapshot"})
	if err != nil {
		t.Fatal(err)
	}
	assertAuditEvent(t, audit, 1, "builder.version.created", "bver_create")
	if result.ID != "bver_create" || result.VersionNumber != 1 || result.SourceRevision != 4 || result.SchemaVersion != builder.BuilderSchemaVersion || result.Label != "Release 1" || result.Description != "complete snapshot" || result.CreatedBy != "owner-1" || !json.Valid(result.DocumentJSON) {
		t.Fatalf("created version = %#v", result)
	}
	digest := sha256.Sum256(result.DocumentJSON)
	if result.ContentSHA256 != hex.EncodeToString(digest[:]) || fixture.transactions.createCalls != 1 || !reflect.DeepEqual(fixture.transactions.lockOrder, []string{"project", "document"}) {
		t.Fatalf("version persistence: digest=%s calls=%d locks=%v", result.ContentSHA256, fixture.transactions.createCalls, fixture.transactions.lockOrder)
	}
	var snapshot builder.Document
	if err := json.Unmarshal(result.DocumentJSON, &snapshot); err != nil || snapshot.Revision != 4 || snapshot.ID != fixture.documentID || len(snapshot.Pages) == 0 {
		t.Fatalf("snapshot = %#v err=%v", snapshot, err)
	}
}

func TestCreateVersionReturnsExistingVersionForSameChecksum(t *testing.T) {
	fixture := newVersionFixture(t, 4)
	first, err := fixture.service.CreateVersion(t.Context(), NewActor("owner-1", nil), fixture.documentID, CreateVersionRequest{BaseRevision: 4})
	if err != nil {
		t.Fatal(err)
	}
	second, err := fixture.service.CreateVersion(t.Context(), NewActor("owner-1", nil), fixture.documentID, CreateVersionRequest{BaseRevision: 4, Label: "ignored duplicate metadata"})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(first, second) || fixture.transactions.createCalls != 1 || len(fixture.ids.prefixes) != 1 {
		t.Fatalf("duplicate version: first=%#v second=%#v creates=%d ids=%v", first, second, fixture.transactions.createCalls, fixture.ids.prefixes)
	}
}

func TestCreateVersionFindsDuplicateChecksumBeyondFirstHundredVersions(t *testing.T) {
	fixture := newVersionFixture(t, 4)
	fixture.transactions.rejectVersionScan = true
	current := fixture.transactions.state.document.Document
	fixture.transactions.state.versions = append(fixture.transactions.state.versions, versionForTest(t, "bver_old_duplicate", 1, current, "owner-1", fixture.clock.Now()))
	for number := uint64(2); number <= 121; number++ {
		document := current
		document.DataSources = map[string]any{"marker": number}
		fixture.transactions.state.versions = append(fixture.transactions.state.versions, versionForTest(t, fmt.Sprintf("bver_history_%03d", number), number, document, "owner-1", fixture.clock.Now().Add(time.Duration(number)*time.Second)))
	}
	result, err := fixture.service.CreateVersion(t.Context(), NewActor("owner-1", nil), fixture.documentID, CreateVersionRequest{BaseRevision: 4})
	if err != nil || result.ID != "bver_old_duplicate" || fixture.transactions.createCalls != 0 || len(fixture.ids.prefixes) != 0 || fixture.transactions.latestCalls != 1 || fixture.transactions.checksumCalls != 1 || fixture.transactions.versionScans != 0 {
		t.Fatalf("old duplicate lookup: result=%#v err=%v creates=%d ids=%v", result, err, fixture.transactions.createCalls, fixture.ids.prefixes)
	}
}

func TestCreateVersionRejectsUnsafeNextVersionAndStaleBase(t *testing.T) {
	fixture := newVersionFixture(t, 4)
	document := fixture.transactions.state.document.Document
	document.DataSources = map[string]any{"different": true}
	fixture.transactions.state.versions = []StoredVersion{versionForTest(t, "bver_max", MaxJavaScriptSafeInteger, document, "owner-1", fixture.clock.Now())}
	if _, err := fixture.service.CreateVersion(t.Context(), NewActor("owner-1", nil), fixture.documentID, CreateVersionRequest{BaseRevision: 4}); !errors.Is(err, ErrRevisionOutOfRange) || fixture.transactions.createCalls != 0 {
		t.Fatalf("unsafe next version error=%v creates=%d", err, fixture.transactions.createCalls)
	}
	fixture = newVersionFixture(t, 4)
	audit := &recordingAuditSink{}
	fixture.service.audit = audit
	if _, err := fixture.service.CreateVersion(t.Context(), NewActor("owner-1", nil), fixture.documentID, CreateVersionRequest{BaseRevision: 3}); !errors.Is(err, ErrDocumentConflict) || fixture.transactions.createCalls != 0 {
		t.Fatalf("stale create error=%v creates=%d", err, fixture.transactions.createCalls)
	}
	assertAuditEvent(t, audit, 1, "builder.conflict", fixture.documentID)
}

func TestCreateVersionRejectsMalformedIndexedLatestSummary(t *testing.T) {
	fixture := newVersionFixture(t, 4)
	latest := versionForTest(t, "bver_latest", 1, fixture.transactions.state.document.Document, "owner-1", fixture.clock.Now()).VersionSummary
	latest.ContentSHA256 = strings.ToUpper(latest.ContentSHA256)
	fixture.transactions.latestOverride = &latest
	_, err := fixture.service.CreateVersion(t.Context(), NewActor("owner-1", nil), fixture.documentID, CreateVersionRequest{BaseRevision: 4})
	if !errors.Is(err, ErrValidation) || fixture.transactions.checksumCalls != 0 || fixture.transactions.createCalls != 0 {
		t.Fatalf("malformed indexed latest accepted: err=%v checksumCalls=%d creates=%d", err, fixture.transactions.checksumCalls, fixture.transactions.createCalls)
	}
}

func TestRestoreCreatesProtectionSnapshotBeforeNewDraftRevision(t *testing.T) {
	fixture := newVersionFixture(t, 6)
	audit := &recordingAuditSink{}
	fixture.service.audit = audit
	targetDocument := fixture.transactions.state.document.Document
	targetDocument.Revision = 2
	targetDocument.Pages[0].Root.Children["default"][0].Children["default"][0].Children["default"][0].Props["heading"] = "historical"
	target := versionForTest(t, "bver_target", 1, targetDocument, "owner-1", fixture.clock.Now().Add(-time.Hour))
	fixture.transactions.state.versions = []StoredVersion{target}
	originalTarget := append(json.RawMessage(nil), target.DocumentJSON...)

	result, err := fixture.service.RestoreVersion(t.Context(), NewActor("owner-1", nil), fixture.documentID, target.ID, RestoreVersionRequest{BaseRevision: 6})
	if err != nil {
		t.Fatal(err)
	}
	assertAuditEvent(t, audit, 1, "builder.version.restored", fixture.documentID)
	if result.Revision != 7 || result.Document.Revision != 7 || result.PageRevisions["home-page"] != 5 || fixture.transactions.createCalls != 1 || fixture.transactions.saveCalls != 1 {
		t.Fatalf("restore result=%#v creates=%d saves=%d", result, fixture.transactions.createCalls, fixture.transactions.saveCalls)
	}
	if got := result.Document.Pages[0].Root.Children["default"][0].Children["default"][0].Children["default"][0].Props["heading"]; got != "historical" {
		t.Fatalf("restored heading = %v", got)
	}
	protection := fixture.transactions.state.versions[1]
	if protection.SourceRevision != 6 || protection.VersionNumber != 2 || !strings.HasPrefix(protection.ID, "bver_") {
		t.Fatalf("protection version = %#v", protection)
	}
	if !reflect.DeepEqual(originalTarget, fixture.transactions.state.versions[0].DocumentJSON) || fixture.transactions.lockOrder[0] != "project" || fixture.transactions.lockOrder[1] != "document" {
		t.Fatalf("target mutated or lock order wrong: locks=%v", fixture.transactions.lockOrder)
	}
}

func TestRestoreNeverUpdatesHistoricalVersionJSON(t *testing.T) {
	fixture := newVersionFixture(t, 6)
	targetDocument := fixture.transactions.state.document.Document
	targetDocument.Revision = 2
	target := versionForTest(t, "bver_target", 1, targetDocument, "owner-1", fixture.clock.Now())
	fixture.transactions.state.versions = []StoredVersion{target}
	before := target.Clone()
	if _, err := fixture.service.RestoreVersion(t.Context(), NewActor("owner-1", nil), fixture.documentID, target.ID, RestoreVersionRequest{BaseRevision: 6}); err != nil {
		t.Fatal(err)
	}
	after := fixture.transactions.state.versions[0]
	if !reflect.DeepEqual(before, after) {
		t.Fatalf("historical target changed: before=%#v after=%#v", before, after)
	}
	returned, err := fixture.service.GetVersion(t.Context(), NewActor("owner-1", nil), fixture.documentID, target.ID)
	if err != nil {
		t.Fatal(err)
	}
	returned.DocumentJSON[0] = '['
	again, err := fixture.service.GetVersion(t.Context(), NewActor("owner-1", nil), fixture.documentID, target.ID)
	if err != nil || again.DocumentJSON[0] != '{' {
		t.Fatalf("version read aliases storage: first=%q again=%q err=%v", returned.DocumentJSON[:1], again.DocumentJSON[:1], err)
	}
}

func TestRestoreRequiresCurrentGlobalRevision(t *testing.T) {
	fixture := newVersionFixture(t, 6)
	target := versionForTest(t, "bver_target", 1, fixture.transactions.state.document.Document, "owner-1", fixture.clock.Now())
	fixture.transactions.state.versions = []StoredVersion{target}
	_, err := fixture.service.RestoreVersion(t.Context(), NewActor("owner-1", nil), fixture.documentID, target.ID, RestoreVersionRequest{BaseRevision: 5})
	if !errors.Is(err, ErrDocumentConflict) || fixture.transactions.createCalls != 0 || fixture.transactions.saveCalls != 0 || len(fixture.transactions.state.versions) != 1 {
		t.Fatalf("stale restore: err=%v creates=%d saves=%d versions=%d", err, fixture.transactions.createCalls, fixture.transactions.saveCalls, len(fixture.transactions.state.versions))
	}
}

func TestRestoreReconcilesRestoredNewAndDeletedPageRevisions(t *testing.T) {
	fixture := newVersionFixture(t, 6)
	current := fixture.transactions.state.document
	deleted := clonePageWithIdentity(t, current.Document.Pages[0], "deleted")
	current.Document.Pages = append(current.Document.Pages, deleted)
	current.PageRevisions[deleted.ID] = 9
	fixture.transactions.state.document = current
	targetDocument := current.Document
	targetDocument.Revision = 2
	targetDocument.Pages = []builder.Page{targetDocument.Pages[0], clonePageWithIdentity(t, targetDocument.Pages[0], "new")}
	target := versionForTest(t, "bver_target", 1, targetDocument, "owner-1", fixture.clock.Now())
	fixture.transactions.state.versions = []StoredVersion{target}
	result, err := fixture.service.RestoreVersion(t.Context(), NewActor("owner-1", nil), fixture.documentID, target.ID, RestoreVersionRequest{BaseRevision: 6})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(result.PageRevisions, map[string]uint64{"home-page": 5, "new-page": 0}) || fixture.transactions.lastSave.Pages != PageWriteReplaceAll || !fixture.transactions.lastSave.Global || fixture.transactions.lastSave.AssetReferences != nil {
		t.Fatalf("restored page revisions/save set: revisions=%v save=%#v", result.PageRevisions, fixture.transactions.lastSave)
	}
}

func TestRestoreRollsBackProtectionWhenTargetValidationFails(t *testing.T) {
	fixture := newVersionFixture(t, 6)
	targetDocument := fixture.transactions.state.document.Document
	targetDocument.Revision = 2
	targetDocument.Pages[0].Root.ComponentType = "unknown.component"
	target := versionForTest(t, "bver_invalid", 1, targetDocument, "owner-1", fixture.clock.Now())
	fixture.transactions.state.versions = []StoredVersion{target}
	beforeDocument, _ := fixture.transactions.state.document.Clone()
	_, err := fixture.service.RestoreVersion(t.Context(), NewActor("owner-1", nil), fixture.documentID, target.ID, RestoreVersionRequest{BaseRevision: 6})
	if !errors.Is(err, ErrValidation) || fixture.transactions.saveCalls != 0 || len(fixture.transactions.state.versions) != 1 || !reflect.DeepEqual(beforeDocument, fixture.transactions.state.document) {
		t.Fatalf("invalid restore did not roll back: err=%v saves=%d versions=%d", err, fixture.transactions.saveCalls, len(fixture.transactions.state.versions))
	}
}

func TestRestoreRejectsTargetIdentityHashAndSchemaBeforeProtection(t *testing.T) {
	for name, mutate := range map[string]func(*StoredVersion){
		"body identity": func(version *StoredVersion) {
			var document builder.Document
			_ = json.Unmarshal(version.DocumentJSON, &document)
			document.ID = "bdoc_other"
			version.DocumentJSON, _ = json.Marshal(document)
			digest := sha256.Sum256(version.DocumentJSON)
			version.ContentSHA256 = hex.EncodeToString(digest[:])
		},
		"checksum":      func(version *StoredVersion) { version.ContentSHA256 = strings.Repeat("0", 64) },
		"schema mirror": func(version *StoredVersion) { version.SchemaVersion++ },
	} {
		t.Run(name, func(t *testing.T) {
			fixture := newVersionFixture(t, 6)
			document := fixture.transactions.state.document.Document
			document.Revision = 2
			target := versionForTest(t, "bver_corrupt", 1, document, "owner-1", fixture.clock.Now())
			mutate(&target)
			fixture.transactions.state.versions = []StoredVersion{target}
			_, err := fixture.service.RestoreVersion(t.Context(), NewActor("owner-1", nil), fixture.documentID, target.ID, RestoreVersionRequest{BaseRevision: 6})
			if !errors.Is(err, ErrValidation) || fixture.transactions.createCalls != 0 || fixture.transactions.saveCalls != 0 || len(fixture.transactions.state.versions) != 1 {
				t.Fatalf("corrupt target reached protection/save: err=%v creates=%d saves=%d", err, fixture.transactions.createCalls, fixture.transactions.saveCalls)
			}
		})
	}
}

func TestVersionOperationsRejectArchivedDocument(t *testing.T) {
	fixture := newVersionFixture(t, 4)
	fixture.transactions.state.document.Status = DocumentArchived
	target := versionForTest(t, "bver_archived", 1, fixture.transactions.state.document.Document, "owner-1", fixture.clock.Now())
	fixture.transactions.state.versions = []StoredVersion{target}
	if _, err := fixture.service.CreateVersion(t.Context(), NewActor("owner-1", nil), fixture.documentID, CreateVersionRequest{BaseRevision: 4}); !errors.Is(err, ErrValidation) {
		t.Fatalf("archived create error = %v", err)
	}
	if _, err := fixture.service.RestoreVersion(t.Context(), NewActor("owner-1", nil), fixture.documentID, target.ID, RestoreVersionRequest{BaseRevision: 4}); !errors.Is(err, ErrValidation) {
		t.Fatalf("archived restore error = %v", err)
	}
	if fixture.transactions.createCalls != 0 || fixture.transactions.saveCalls != 0 {
		t.Fatalf("archived document mutated history/draft: creates=%d saves=%d", fixture.transactions.createCalls, fixture.transactions.saveCalls)
	}
}

func TestCreateVersionValidatesLabelDescriptionAndRevisionBounds(t *testing.T) {
	for name, test := range map[string]struct {
		mutate func(*CreateVersionRequest)
		want   error
	}{
		"label too long":       {mutate: func(r *CreateVersionRequest) { r.Label = strings.Repeat("界", 191) }, want: ErrInvalidArgument},
		"description too long": {mutate: func(r *CreateVersionRequest) { r.Description = strings.Repeat("x", maxVersionDescriptionBytes+1) }, want: ErrInvalidArgument},
		"revision unsafe":      {mutate: func(r *CreateVersionRequest) { r.BaseRevision = MaxJavaScriptSafeInteger + 1 }, want: ErrInvalidArgument},
	} {
		t.Run(name, func(t *testing.T) {
			fixture := newVersionFixture(t, 4)
			request := CreateVersionRequest{BaseRevision: 4}
			test.mutate(&request)
			if _, err := fixture.service.CreateVersion(t.Context(), NewActor("owner-1", nil), fixture.documentID, request); !errors.Is(err, test.want) || fixture.transactions.withinCalls != 0 {
				t.Fatalf("invalid metadata entered transaction: err=%v tx=%d", err, fixture.transactions.withinCalls)
			}
		})
	}
	fixture := newVersionFixture(t, 4)
	if _, err := fixture.service.CreateVersion(t.Context(), NewActor("owner-1", nil), fixture.documentID, CreateVersionRequest{BaseRevision: 4, Label: strings.Repeat("界", 190), Description: strings.Repeat("d", maxVersionDescriptionBytes)}); err != nil {
		t.Fatalf("maximum version metadata rejected: %v", err)
	}
}

func TestVersionListOmitsDocumentJSONAndUsesStableCursor(t *testing.T) {
	fixture := newVersionFixture(t, 4)
	for number := uint64(1); number <= 25; number++ {
		document := fixture.transactions.state.document.Document
		document.Revision = int(number)
		fixture.transactions.state.versions = append(fixture.transactions.state.versions, versionForTest(t, fmt.Sprintf("bver_%02d", number), number, document, "owner-1", fixture.clock.Now().Add(time.Duration(number)*time.Second)))
	}
	first, err := fixture.service.ListVersions(t.Context(), NewActor("owner-1", nil), fixture.documentID, PageRequest{})
	if err != nil || len(first.Versions) != 20 || first.Versions[0].VersionNumber != 25 || first.Versions[19].VersionNumber != 6 || first.NextCursor == "" {
		t.Fatalf("first version page=%#v err=%v", first, err)
	}
	second, err := fixture.service.ListVersions(t.Context(), NewActor("owner-1", nil), fixture.documentID, PageRequest{Limit: 20, Cursor: first.NextCursor})
	if err != nil || len(second.Versions) != 5 || second.Versions[0].VersionNumber != 5 || second.NextCursor != "" {
		t.Fatalf("second version page=%#v err=%v", second, err)
	}
	if _, err := fixture.service.ListVersions(t.Context(), NewActor("owner-1", nil), fixture.documentID, PageRequest{Limit: 101}); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("oversized page accepted: %v", err)
	}
}

func TestVersionListRejectsMalformedSummaryBeforeCursor(t *testing.T) {
	base := versionForTest(t, "bver_summary", 1, newVersionFixture(t, 1).transactions.state.document.Document, "owner-1", time.Date(2026, time.July, 15, 8, 0, 0, 0, time.UTC)).VersionSummary
	tests := map[string]func(*VersionSummary){
		"id":             func(summary *VersionSummary) { summary.ID = "invalid id" },
		"document":       func(summary *VersionSummary) { summary.DocumentID = "bdoc_other" },
		"version zero":   func(summary *VersionSummary) { summary.VersionNumber = 0 },
		"source unsafe":  func(summary *VersionSummary) { summary.SourceRevision = MaxJavaScriptSafeInteger + 1 },
		"schema zero":    func(summary *VersionSummary) { summary.SchemaVersion = 0 },
		"uppercase hash": func(summary *VersionSummary) { summary.ContentSHA256 = strings.ToUpper(summary.ContentSHA256) },
		"label too long": func(summary *VersionSummary) { summary.Label = strings.Repeat("界", maxVersionLabelRunes+1) },
		"description utf8": func(summary *VersionSummary) {
			summary.Description = string([]byte{0xff})
		},
		"zero timestamp": func(summary *VersionSummary) { summary.CreatedAt = time.Time{} },
		"timestamp before mysql range": func(summary *VersionSummary) {
			summary.CreatedAt = time.Date(999, time.January, 1, 0, 0, 0, 0, time.UTC)
		},
		"timestamp submicrosecond": func(summary *VersionSummary) {
			summary.CreatedAt = summary.CreatedAt.Add(time.Nanosecond)
		},
		"non utc timestamp": func(summary *VersionSummary) {
			summary.CreatedAt = summary.CreatedAt.In(time.FixedZone("offset", 3600))
		},
	}
	for name, corrupt := range tests {
		t.Run(name, func(t *testing.T) {
			fixture := newVersionFixture(t, 1)
			summary := base
			summary.DocumentID = fixture.documentID
			corrupt(&summary)
			fixture.transactions.summaryOverride = []VersionSummary{summary}
			page, err := fixture.service.ListVersions(t.Context(), NewActor("owner-1", nil), fixture.documentID, PageRequest{Limit: 1})
			if !errors.Is(err, ErrValidation) || len(page.Versions) != 0 || page.NextCursor != "" {
				t.Fatalf("malformed summary accepted: page=%#v err=%v", page, err)
			}
		})
	}
}

func TestVersionAuthorizationIsNonLeakingAndAdminCanRead(t *testing.T) {
	fixture := newVersionFixture(t, 4)
	version := versionForTest(t, "bver_private", 1, fixture.transactions.state.document.Document, "owner-1", fixture.clock.Now())
	fixture.transactions.state.versions = []StoredVersion{version}
	for name, action := range map[string]func(Actor) error{
		"create": func(actor Actor) error {
			_, err := fixture.service.CreateVersion(t.Context(), actor, fixture.documentID, CreateVersionRequest{BaseRevision: 4})
			return err
		},
		"list": func(actor Actor) error {
			_, err := fixture.service.ListVersions(t.Context(), actor, fixture.documentID, PageRequest{})
			return err
		},
		"get": func(actor Actor) error {
			_, err := fixture.service.GetVersion(t.Context(), actor, fixture.documentID, version.ID)
			return err
		},
		"restore": func(actor Actor) error {
			_, err := fixture.service.RestoreVersion(t.Context(), actor, fixture.documentID, version.ID, RestoreVersionRequest{BaseRevision: 4})
			return err
		},
	} {
		t.Run(name, func(t *testing.T) {
			beforeReads, beforeTx := fixture.transactions.versionReads, fixture.transactions.withinCalls
			if err := action(NewActor("attacker", nil)); !errors.Is(err, ErrNotFound) || fixture.transactions.versionReads != beforeReads || fixture.transactions.withinCalls != beforeTx {
				t.Fatalf("unauthorized action leaked: err=%v reads=%d tx=%d", err, fixture.transactions.versionReads-beforeReads, fixture.transactions.withinCalls-beforeTx)
			}
		})
	}
	if _, err := fixture.service.GetVersion(t.Context(), NewActor("admin", []string{adminPermission}), fixture.documentID, version.ID); err != nil {
		t.Fatalf("admin read rejected: %v", err)
	}
}

type versionFixture struct {
	service      *Service
	transactions *versionTransactionsFake
	ids          *recordingIDGenerator
	clock        clockAt
	documentID   string
}

func newVersionFixture(t *testing.T, revision uint64) *versionFixture {
	t.Helper()
	document := builder.FixtureDocument()
	document.ID, document.ProjectID, document.Revision = "bdoc_versions", "project_versions", int(revision)
	document.Pages[0].ID = "home-page"
	stored := storedDocumentForTest(document, revision, "owner-1")
	stored.PageRevisions["home-page"] = 4
	state := versionState{project: StoredProject{ID: document.ProjectID, CreatedBy: "owner-1"}, document: stored}
	transactions := newVersionTransactionsFake(state)
	ids := &recordingIDGenerator{values: []string{"bver_create", "bver_protection", "bver_more"}}
	clock := clockAt{value: time.Date(2026, 7, 15, 12, 0, 0, 0, time.UTC)}
	service, err := NewService(transactions, clock, ids, registryProviderFake{}, auditSinkFake{}, DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	return &versionFixture{service: service, transactions: transactions, ids: ids, clock: clock, documentID: document.ID}
}

func versionForTest(t *testing.T, id string, number uint64, document builder.Document, actor string, createdAt time.Time) StoredVersion {
	t.Helper()
	payload, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	digest := sha256.Sum256(payload)
	return StoredVersion{VersionSummary: VersionSummary{ID: id, DocumentID: document.ID, VersionNumber: number, SourceRevision: uint64(document.Revision), SchemaVersion: document.SchemaVersion, ContentSHA256: hex.EncodeToString(digest[:]), CreatedBy: actor, CreatedAt: createdAt.UTC()}, DocumentJSON: payload}
}

func clonePageWithIdentity(t *testing.T, page builder.Page, suffix string) builder.Page {
	t.Helper()
	payload, err := json.Marshal(page)
	if err != nil {
		t.Fatal(err)
	}
	var cloned builder.Page
	if err := json.Unmarshal(payload, &cloned); err != nil {
		t.Fatal(err)
	}
	cloned.ID, cloned.Key, cloned.Title, cloned.RoutePath = suffix+"-page", suffix, suffix, "/"+suffix
	cloned.SortOrder = page.SortOrder + 1
	var rename func(*builder.Node)
	rename = func(node *builder.Node) {
		if node == nil {
			return
		}
		node.ID = suffix + "-" + node.ID
		for _, children := range node.Children {
			for _, child := range children {
				rename(child)
			}
		}
	}
	rename(cloned.Root)
	return cloned
}

type versionState struct {
	project     StoredProject
	document    StoredDocument
	versions    []StoredVersion
	publication Publication
}

func (state versionState) clone() (versionState, error) {
	document, err := state.document.Clone()
	if err != nil {
		return versionState{}, err
	}
	versions := make([]StoredVersion, len(state.versions))
	for index := range state.versions {
		versions[index] = state.versions[index].Clone()
	}
	return versionState{project: state.project.Clone(), document: document, versions: versions, publication: state.publication}, nil
}

type versionTransactionsFake struct {
	mu                  sync.Mutex
	state               versionState
	read                *versionReadFake
	withinCalls         int
	createCalls         int
	saveCalls           int
	publicationWrites   int
	publicationWriteErr error
	versionReads        int
	versionScans        int
	latestCalls         int
	checksumCalls       int
	rejectVersionScan   bool
	summaryOverride     []VersionSummary
	latestOverride      *VersionSummary
	lockOrder           []string
	lastSave            SaveSet
}

func newVersionTransactionsFake(state versionState) *versionTransactionsFake {
	transactions := &versionTransactionsFake{state: state}
	transactions.read = &versionReadFake{transactions: transactions}
	return transactions
}

func (transactions *versionTransactionsFake) WithinTransaction(ctx context.Context, callback func(Store) error) error {
	transactions.mu.Lock()
	defer transactions.mu.Unlock()
	transactions.withinCalls++
	staged, err := transactions.state.clone()
	if err != nil {
		return err
	}
	store := &versionStoreFake{transactions: transactions, state: &staged}
	if err := callback(store); err != nil {
		return err
	}
	transactions.state = staged
	transactions.lockOrder = append([]string(nil), store.lockOrder...)
	return nil
}

func (transactions *versionTransactionsFake) ReadStore() ReadStore { return transactions.read }

type versionStoreFake struct {
	storeFake
	transactions *versionTransactionsFake
	state        *versionState
	lockOrder    []string
}

func (store *versionStoreFake) GetProject(_ context.Context, id string, lock LockMode) (StoredProject, error) {
	if id != store.state.project.ID {
		return StoredProject{}, ErrNotFound
	}
	if lock == LockUpdate {
		store.lockOrder = append(store.lockOrder, "project")
	}
	return store.state.project.Clone(), nil
}

func (store *versionStoreFake) GetDocument(_ context.Context, id string, lock LockMode) (StoredDocument, error) {
	if id != store.state.document.Document.ID {
		return StoredDocument{}, ErrNotFound
	}
	if lock == LockUpdate {
		store.lockOrder = append(store.lockOrder, "document")
	}
	return store.state.document.Clone()
}

func (store *versionStoreFake) CreateVersion(_ context.Context, version StoredVersion) error {
	store.transactions.createCalls++
	store.state.versions = append(store.state.versions, version.Clone())
	return nil
}

func (store *versionStoreFake) SaveDocument(_ context.Context, document StoredDocument, save SaveSet) error {
	store.transactions.saveCalls++
	owned, err := document.Clone()
	if err != nil {
		return err
	}
	store.state.document = owned
	store.transactions.lastSave = save.Clone()
	return nil
}

func (store *versionStoreFake) ListVersions(_ context.Context, documentID string, page PageRequest) ([]VersionSummary, error) {
	store.transactions.versionReads++
	store.transactions.versionScans++
	if store.transactions.rejectVersionScan {
		return nil, errors.New("version history scan is forbidden")
	}
	return versionSummariesForTest(store.state.versions, documentID, page)
}

func (store *versionStoreFake) GetLatestVersionSummary(_ context.Context, documentID string) (VersionSummary, error) {
	store.transactions.latestCalls++
	if store.transactions.latestOverride != nil {
		return *store.transactions.latestOverride, nil
	}
	summaries, err := versionSummariesForTest(store.state.versions, documentID, PageRequest{Limit: 1})
	if err != nil || len(summaries) == 0 {
		return VersionSummary{}, ErrNotFound
	}
	return summaries[0], nil
}

func (store *versionStoreFake) GetVersionByChecksum(_ context.Context, documentID, checksum string) (StoredVersion, error) {
	store.transactions.checksumCalls++
	for _, version := range store.state.versions {
		if version.DocumentID == documentID && version.ContentSHA256 == checksum {
			return version.Clone(), nil
		}
	}
	return StoredVersion{}, ErrNotFound
}

func (store *versionStoreFake) GetVersion(_ context.Context, documentID, id string) (StoredVersion, error) {
	store.transactions.versionReads++
	for _, version := range store.state.versions {
		if version.DocumentID == documentID && version.ID == id {
			return version.Clone(), nil
		}
	}
	return StoredVersion{}, ErrNotFound
}

type versionReadFake struct {
	readStoreFake
	transactions *versionTransactionsFake
}

func (read *versionReadFake) GetDocumentProject(_ context.Context, id string) (DocumentProjectAccess, error) {
	read.transactions.mu.Lock()
	defer read.transactions.mu.Unlock()
	state := read.transactions.state
	if id != state.document.Document.ID {
		return DocumentProjectAccess{}, ErrNotFound
	}
	return DocumentProjectAccess{DocumentID: id, ProjectID: state.project.ID, ProjectCreatedBy: state.project.CreatedBy}, nil
}

func (read *versionReadFake) ListVersions(_ context.Context, documentID string, page PageRequest) ([]VersionSummary, error) {
	read.transactions.mu.Lock()
	defer read.transactions.mu.Unlock()
	read.transactions.versionReads++
	if read.transactions.summaryOverride != nil {
		return append([]VersionSummary(nil), read.transactions.summaryOverride...), nil
	}
	return versionSummariesForTest(read.transactions.state.versions, documentID, page)
}

func (read *versionReadFake) GetVersion(_ context.Context, documentID, id string) (StoredVersion, error) {
	read.transactions.mu.Lock()
	defer read.transactions.mu.Unlock()
	read.transactions.versionReads++
	for _, version := range read.transactions.state.versions {
		if version.DocumentID == documentID && version.ID == id {
			return version.Clone(), nil
		}
	}
	return StoredVersion{}, ErrNotFound
}

func versionSummariesForTest(versions []StoredVersion, documentID string, page PageRequest) ([]VersionSummary, error) {
	filtered := make([]StoredVersion, 0, len(versions))
	for _, version := range versions {
		if version.DocumentID == documentID {
			filtered = append(filtered, version)
		}
	}
	sort.Slice(filtered, func(i, j int) bool { return filtered[i].VersionNumber > filtered[j].VersionNumber })
	if page.Cursor != "" {
		decoded, err := base64.RawURLEncoding.DecodeString(page.Cursor)
		if err != nil {
			return nil, ErrInvalidArgument
		}
		parts := strings.Split(string(decoded), ":")
		if len(parts) != 2 {
			return nil, ErrInvalidArgument
		}
		number, err := strconv.ParseUint(parts[0], 10, 64)
		if err != nil {
			return nil, ErrInvalidArgument
		}
		start := 0
		for start < len(filtered) && filtered[start].VersionNumber >= number {
			start++
		}
		filtered = filtered[start:]
	}
	if len(filtered) > page.Limit {
		filtered = filtered[:page.Limit]
	}
	result := make([]VersionSummary, len(filtered))
	for index := range filtered {
		result[index] = filtered[index].VersionSummary
	}
	return result, nil
}
