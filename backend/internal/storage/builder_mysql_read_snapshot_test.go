package storage

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapp"
)

var snapshotDriverSequence atomic.Uint64

func TestMySQLBuilderReadStoreGetDocumentUsesOneConsistentSnapshot(t *testing.T) {
	now := time.Date(2026, 7, 15, 12, 0, 0, 0, time.UTC)
	beforeDocument := builder.FixtureDocument()
	before := builderapp.StoredDocument{Document: beforeDocument, Revision: 0, Status: builderapp.DocumentDraft, PageRevisions: map[string]uint64{beforeDocument.Pages[0].ID: 0}, CreatedBy: "reader", UpdatedBy: "reader", CreatedAt: now, UpdatedAt: now}
	after, err := before.Clone()
	if err != nil {
		t.Fatal(err)
	}
	after.Revision, after.Document.Revision = 1, 1
	after.PageRevisions[after.Document.Pages[0].ID] = 1
	after.Document.Pages[0].Root.Responsive["snapshotMarker"] = builder.ResponsiveValue{Base: "after"}
	encodedBefore, err := encodeStoredDocument(before, builderapp.DefaultLimits(), fixtureRegistryProvider{})
	if err != nil {
		t.Fatal(err)
	}
	encodedAfter, err := encodeStoredDocument(after, builderapp.DefaultLimits(), fixtureRegistryProvider{})
	if err != nil {
		t.Fatal(err)
	}

	state := &snapshotDriverState{versions: []encodedStoredDocument{encodedBefore, encodedAfter}, documentRead: make(chan struct{}), releasePages: make(chan struct{})}
	driverName := fmt.Sprintf("builder-snapshot-%d", snapshotDriverSequence.Add(1))
	sql.Register(driverName, snapshotTestDriver{state: state})
	db, err := sql.Open(driverName, "")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(2)
	t.Cleanup(func() { _ = db.Close() })

	transactions := NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits())
	type outcome struct {
		document builderapp.StoredDocument
		err      error
	}
	result := make(chan outcome, 1)
	go func() {
		document, readErr := transactions.ReadStore().GetDocument(t.Context(), before.Document.ID)
		result <- outcome{document: document, err: readErr}
	}()

	select {
	case <-state.documentRead:
	case <-time.After(time.Second):
		t.Fatal("document row was not read")
	}
	state.setGeneration(1)
	close(state.releasePages)
	got := <-result
	if got.err != nil {
		t.Fatal(got.err)
	}
	if _, hasMarker := got.document.Document.Pages[0].Root.Responsive["snapshotMarker"]; got.document.Revision != 0 || got.document.PageRevisions[before.Document.Pages[0].ID] != 0 || hasMarker {
		t.Fatalf("read tore across commits: revision=%d pageRevision=%d marker=%v", got.document.Revision, got.document.PageRevisions[before.Document.Pages[0].ID], got.document.Document.Pages[0].Root.Responsive["snapshotMarker"])
	}
	if got := strings.Join(state.snapshotEvents(), ","); got != "begin-read-only-repeatable-read,document-query,page-query,commit" {
		t.Fatalf("snapshot lifecycle=%s", got)
	}
}

func TestMySQLBuilderReadStoreGetDocumentMapsNullPackageVersionToValidation(t *testing.T) {
	now := time.Date(2026, 7, 15, 12, 0, 0, 0, time.UTC)
	document := builder.FixtureDocument()
	stored := builderapp.StoredDocument{Document: document, Status: builderapp.DocumentDraft, PageRevisions: map[string]uint64{document.Pages[0].ID: 0}, CreatedAt: now, UpdatedAt: now}
	encoded, err := encodeStoredDocument(stored, builderapp.DefaultLimits(), fixtureRegistryProvider{})
	if err != nil {
		t.Fatal(err)
	}
	state := &snapshotDriverState{versions: []encodedStoredDocument{encoded}, nullDocumentPackageVersion: true, documentRead: make(chan struct{}), releasePages: make(chan struct{})}
	driverName := fmt.Sprintf("builder-null-package-version-%d", snapshotDriverSequence.Add(1))
	sql.Register(driverName, snapshotTestDriver{state: state})
	db, err := sql.Open(driverName, "")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })

	_, err = NewMySQLTransactions(db, fixtureRegistryProvider{}, builderapp.DefaultLimits()).ReadStore().GetDocument(t.Context(), document.ID)
	if !errors.Is(err, builderapp.ErrValidation) || errors.Is(err, builderapp.ErrPersistenceUnavailable) {
		t.Fatalf("NULL package version error=%v, want a stable validation error only", err)
	}
	if strings.Contains(err.Error(), "converting NULL to string") {
		t.Fatalf("NULL package version leaked a database Scan error: %v", err)
	}
}

type snapshotDriverState struct {
	mu                         sync.Mutex
	versions                   []encodedStoredDocument
	generation                 int
	events                     []string
	documentRead               chan struct{}
	releasePages               chan struct{}
	documentOnce               sync.Once
	nullDocumentPackageVersion bool
}

func (state *snapshotDriverState) record(event string) {
	state.mu.Lock()
	defer state.mu.Unlock()
	state.events = append(state.events, event)
}

func (state *snapshotDriverState) snapshotEvents() []string {
	state.mu.Lock()
	defer state.mu.Unlock()
	return append([]string(nil), state.events...)
}

func (state *snapshotDriverState) setGeneration(generation int) {
	state.mu.Lock()
	defer state.mu.Unlock()
	state.generation = generation
}

func (state *snapshotDriverState) currentGeneration() int {
	state.mu.Lock()
	defer state.mu.Unlock()
	return state.generation
}

type snapshotTestDriver struct{ state *snapshotDriverState }

func (testDriver snapshotTestDriver) Open(string) (driver.Conn, error) {
	return &snapshotTestConnection{state: testDriver.state, snapshot: -1}, nil
}

type snapshotTestConnection struct {
	state    *snapshotDriverState
	snapshot int
}

func (connection *snapshotTestConnection) Prepare(string) (driver.Stmt, error) {
	return nil, errors.New("prepare is not supported")
}
func (connection *snapshotTestConnection) Close() error { return nil }
func (connection *snapshotTestConnection) Begin() (driver.Tx, error) {
	return nil, errors.New("BeginTx is required")
}
func (connection *snapshotTestConnection) BeginTx(_ context.Context, options driver.TxOptions) (driver.Tx, error) {
	if !options.ReadOnly || sql.IsolationLevel(options.Isolation) != sql.LevelRepeatableRead {
		return nil, fmt.Errorf("unexpected transaction options: %+v", options)
	}
	connection.snapshot = connection.state.currentGeneration()
	connection.state.record("begin-read-only-repeatable-read")
	return snapshotTestTransaction{connection: connection}, nil
}
func (connection *snapshotTestConnection) QueryContext(ctx context.Context, query string, _ []driver.NamedValue) (driver.Rows, error) {
	generation := connection.snapshot
	if generation < 0 {
		generation = connection.state.currentGeneration()
	}
	encoded := connection.state.versions[generation]
	if strings.Contains(query, "FROM yk_builder_documents") {
		connection.state.record("document-query")
		values := documentDriverValues(encoded.document)
		if connection.state.nullDocumentPackageVersion {
			values[3] = nil
		}
		return &snapshotRows{values: [][]driver.Value{values}, afterNext: func() {
			connection.state.documentOnce.Do(func() { close(connection.state.documentRead) })
		}}, nil
	}
	if strings.Contains(query, "FROM yk_builder_pages") {
		connection.state.record("page-query")
		select {
		case <-connection.state.releasePages:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
		if connection.snapshot < 0 {
			encoded = connection.state.versions[connection.state.currentGeneration()]
		}
		values := make([][]driver.Value, len(encoded.pages))
		for index := range encoded.pages {
			values[index] = pageDriverValues(encoded.pages[index])
		}
		return &snapshotRows{values: values}, nil
	}
	return nil, fmt.Errorf("unexpected query: %s", query)
}

type snapshotTestTransaction struct{ connection *snapshotTestConnection }

func (transaction snapshotTestTransaction) Commit() error {
	transaction.connection.state.record("commit")
	transaction.connection.snapshot = -1
	return nil
}
func (transaction snapshotTestTransaction) Rollback() error {
	transaction.connection.state.record("rollback")
	transaction.connection.snapshot = -1
	return nil
}

type snapshotRows struct {
	values    [][]driver.Value
	index     int
	afterNext func()
}

func (rows *snapshotRows) Columns() []string { return make([]string, len(rows.values[0])) }
func (rows *snapshotRows) Close() error      { return nil }
func (rows *snapshotRows) Next(destination []driver.Value) error {
	if rows.index >= len(rows.values) {
		return io.EOF
	}
	copy(destination, rows.values[rows.index])
	rows.index++
	if rows.afterNext != nil {
		rows.afterNext()
		rows.afterNext = nil
	}
	return nil
}

func documentDriverValues(row builderDocumentRow) []driver.Value {
	return []driver.Value{row.id, row.projectID, row.templatePackageID, row.templatePackageVersion, nil, nil, int64(row.schemaVersion), int64(row.revision), string(row.status), row.defaultThemeID, row.globalSettingsJSON, row.dataSourcesJSON, row.assetIDsJSON, row.createdBy, row.updatedBy, row.createdAt, row.updatedAt}
}

func pageDriverValues(row builderPageRow) []driver.Value {
	return []driver.Value{row.id, row.documentID, row.pageKey, row.routePath, row.title, int64(row.sortOrder), int64(row.pageRevision), row.pageJSON, row.createdAt, row.updatedAt}
}

var _ driver.Driver = snapshotTestDriver{}
var _ driver.Conn = (*snapshotTestConnection)(nil)
var _ driver.ConnBeginTx = (*snapshotTestConnection)(nil)
var _ driver.QueryerContext = (*snapshotTestConnection)(nil)
