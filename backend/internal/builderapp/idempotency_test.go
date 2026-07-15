package builderapp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"yk-web-generator/backend/internal/builder"
)

func TestFirstRequestReservesLeaseThenCompletesWithDocument(t *testing.T) {
	fixture := newIdempotencyFixture(t)
	result, err := fixture.apply(t, fixture.batch("first-key"))
	if err != nil {
		t.Fatal(err)
	}
	receipt := fixture.transactions.receipt(t)
	if fixture.transactions.withinCalls != 2 || fixture.transactions.reserveCalls != 1 || fixture.transactions.saveCalls != 1 || fixture.transactions.completeCalls != 1 {
		t.Fatalf("two-transaction flow calls: tx=%d reserve=%d save=%d complete=%d", fixture.transactions.withinCalls, fixture.transactions.reserveCalls, fixture.transactions.saveCalls, fixture.transactions.completeCalls)
	}
	if receipt.Status != ReceiptCompleted || receipt.ProcessingToken != "" || receipt.ResultRevision == nil || *receipt.ResultRevision != 2 || receipt.ExpiresAt.Sub(*receipt.CompletedAt) != 24*time.Hour {
		t.Fatalf("completed receipt = %#v", receipt)
	}
	if result.Revision != 2 || result.PageRevisions["home-page"] != 2 || result.Response.Outcome != ResponseSucceeded || result.Response.ETag != "builder-bdoc_idempotency-r2" || !json.Valid(result.Response.JSON) {
		t.Fatalf("command result = %#v", result)
	}
	if got := fixture.transactions.lockOrder(); !reflect.DeepEqual(got, []string{"receipt", "project", "document"}) {
		t.Fatalf("transaction B lock order = %v", got)
	}
}

func TestCompletedDuplicateReturnsStoredStatusHeadersAndBody(t *testing.T) {
	fixture := newIdempotencyFixture(t)
	first, err := fixture.apply(t, fixture.batch("replay-key"))
	if err != nil {
		t.Fatal(err)
	}
	documentLocks := fixture.transactions.documentLocks
	second, err := fixture.apply(t, fixture.batch("replay-key"))
	if err != nil {
		t.Fatal(err)
	}
	if !second.Replay || second.Response.Outcome != first.Response.Outcome || second.Response.ETag != first.Response.ETag || !reflect.DeepEqual(second.Response.JSON, first.Response.JSON) {
		t.Fatalf("replay mismatch: first=%#v second=%#v", first.Response, second.Response)
	}
	if fixture.transactions.documentLocks != documentLocks || fixture.transactions.saveCalls != 1 {
		t.Fatalf("completed replay locked/mutated document: locks=%d saves=%d", fixture.transactions.documentLocks, fixture.transactions.saveCalls)
	}
}

func TestSameKeyDifferentFingerprintReturnsIdempotencyReuse(t *testing.T) {
	fixture := newIdempotencyFixture(t)
	if _, err := fixture.apply(t, fixture.batch("reused-key")); err != nil {
		t.Fatal(err)
	}
	changed := fixture.batch("reused-key")
	changed.Commands[0].Patch = map[string]any{"heading": "different request"}
	receiptBefore := fixture.transactions.receipt(t)
	_, err := fixture.apply(t, changed)
	if !errors.Is(err, ErrIdempotencyReuse) {
		t.Fatalf("reuse error = %v", err)
	}
	if got := fixture.transactions.receipt(t); got.RequestFingerprint != receiptBefore.RequestFingerprint || got.Status != receiptBefore.Status || fixture.transactions.saveCalls != 1 {
		t.Fatalf("reused key changed original receipt: before=%#v after=%#v", receiptBefore, got)
	}
}

func TestConcurrentActiveLeaseReturnsRequestInProgress(t *testing.T) {
	fixture := newIdempotencyFixture(t)
	fixture.transactions.saveErr = ErrPersistenceUnavailable
	if _, err := fixture.apply(t, fixture.batch("busy-key")); !errors.Is(err, ErrPersistenceUnavailable) {
		t.Fatalf("first persistence error = %v", err)
	}
	documentLocks := fixture.transactions.documentLocks
	fixture.transactions.saveErr = nil
	_, err := fixture.apply(t, fixture.batch("busy-key"))
	if !errors.Is(err, ErrRequestInProgress) {
		t.Fatalf("active lease error = %v", err)
	}
	if fixture.transactions.documentLocks != documentLocks {
		t.Fatalf("active duplicate locked document: before=%d after=%d", documentLocks, fixture.transactions.documentLocks)
	}
}

func TestExpiredLeaseCanBeTakenOverBySameFingerprint(t *testing.T) {
	fixture := newIdempotencyFixture(t)
	fixture.transactions.saveErr = ErrPersistenceUnavailable
	if _, err := fixture.apply(t, fixture.batch("takeover-key")); !errors.Is(err, ErrPersistenceUnavailable) {
		t.Fatal(err)
	}
	old := fixture.transactions.receipt(t)
	fixture.clock.Advance(3 * time.Minute)
	fixture.transactions.saveErr = nil
	result, err := fixture.apply(t, fixture.batch("takeover-key"))
	if err != nil {
		t.Fatal(err)
	}
	current := fixture.transactions.receipt(t)
	if result.Revision != 2 || current.Status != ReceiptCompleted || current.CreatedAt != old.CreatedAt || current.RequestFingerprint != old.RequestFingerprint || fixture.transactions.takeoverCalls != 1 || fixture.transactions.lastReservedToken == old.ProcessingToken {
		t.Fatalf("takeover mismatch: old=%#v current=%#v takeovers=%d", old, current, fixture.transactions.takeoverCalls)
	}
}

func TestOldProcessingTokenCannotCompleteTakenOverReceipt(t *testing.T) {
	fixture := newIdempotencyFixture(t)
	fixture.transactions.saveErr = ErrPersistenceUnavailable
	if _, err := fixture.apply(t, fixture.batch("old-token-key")); !errors.Is(err, ErrPersistenceUnavailable) {
		t.Fatal(err)
	}
	old := fixture.transactions.receipt(t)
	fixture.clock.Advance(3 * time.Minute)
	fixture.transactions.saveErr = nil
	if _, err := fixture.apply(t, fixture.batch("old-token-key")); err != nil {
		t.Fatal(err)
	}
	revision := fixture.transactions.documentRevision()
	completedAt := fixture.clock.Now()
	resultRevision := revision + 1
	old.Status, old.ResponseOutcome, old.ResponseJSON, old.CompletedAt, old.ResultRevision = ReceiptCompleted, ResponseSucceeded, json.RawMessage(`{"old":true}`), &completedAt, &resultRevision
	err := fixture.transactions.WithinTransaction(t.Context(), func(store Store) error { return store.CompleteReceipt(t.Context(), old) })
	if !errors.Is(err, ErrProcessingTokenLost) || fixture.transactions.documentRevision() != revision || fixture.transactions.receipt(t).ResponseETag == "old" {
		t.Fatalf("old token changed state: err=%v revision=%d receipt=%#v", err, fixture.transactions.documentRevision(), fixture.transactions.receipt(t))
	}
}

func TestDomainFailureStoresReplayableFailedResponse(t *testing.T) {
	fixture := newIdempotencyFixture(t)
	batch := fixture.batch("failed-key")
	batch.Commands[0] = builder.Command{Type: builder.CommandUpdateResponsiveValue, NodeID: "hero-main", Property: "gap", Breakpoint: builder.BreakpointID("invalid"), Value: 1}
	first, firstErr := fixture.apply(t, batch)
	if !errors.Is(firstErr, ErrValidation) || first.Response.Outcome != ResponseRejected || first.Response.ErrorCode != "validation_failed" || !json.Valid(first.Response.JSON) {
		t.Fatalf("first domain failure: result=%#v err=%v", first, firstErr)
	}
	receipt := fixture.transactions.receipt(t)
	if receipt.Status != ReceiptFailed || receipt.ResponseErrorCode != "validation_failed" || fixture.transactions.saveCalls != 0 {
		t.Fatalf("failed receipt = %#v saves=%d", receipt, fixture.transactions.saveCalls)
	}
	documentLocks := fixture.transactions.documentLocks
	replay, replayErr := fixture.apply(t, batch)
	if !errors.Is(replayErr, ErrValidation) || !replay.Replay || replay.Response.ErrorCode != first.Response.ErrorCode || !reflect.DeepEqual(replay.Response.JSON, first.Response.JSON) || fixture.transactions.documentLocks != documentLocks {
		t.Fatalf("failed replay: result=%#v err=%v locks=%d", replay, replayErr, fixture.transactions.documentLocks)
	}
}

func TestPersistenceFailureLeavesProcessingLeaseForSafeTakeover(t *testing.T) {
	fixture := newIdempotencyFixture(t)
	fixture.transactions.saveErr = ErrPersistenceUnavailable
	_, err := fixture.apply(t, fixture.batch("persistence-key"))
	if !errors.Is(err, ErrPersistenceUnavailable) {
		t.Fatalf("persistence error = %v", err)
	}
	processing := fixture.transactions.receipt(t)
	if processing.Status != ReceiptProcessing || processing.ProcessingToken == "" || fixture.transactions.documentRevision() != 1 || fixture.transactions.completeCalls != 0 {
		t.Fatalf("rolled-back B state: receipt=%#v revision=%d completes=%d", processing, fixture.transactions.documentRevision(), fixture.transactions.completeCalls)
	}
	fixture.clock.Advance(3 * time.Minute)
	fixture.transactions.saveErr = nil
	if _, err := fixture.apply(t, fixture.batch("persistence-key")); err != nil {
		t.Fatalf("safe takeover: %v", err)
	}
	if fixture.transactions.documentRevision() != 2 || fixture.transactions.takeoverCalls != 1 {
		t.Fatalf("takeover state: revision=%d takeovers=%d", fixture.transactions.documentRevision(), fixture.transactions.takeoverCalls)
	}
}

func TestReceiptPageIDMustBelongToCommandDocument(t *testing.T) {
	fixture := newIdempotencyFixture(t)
	batch := fixture.batch("foreign-page-key")
	batch.PageID = "foreign-page"
	_, err := fixture.apply(t, batch)
	if !errors.Is(err, ErrValidation) || fixture.transactions.hasReceipt() || fixture.transactions.saveCalls != 0 {
		t.Fatalf("foreign receipt page: err=%v receipt=%v saves=%d", err, fixture.transactions.hasReceipt(), fixture.transactions.saveCalls)
	}
}

func TestDeletedPageDoesNotDeleteCompletedReceipt(t *testing.T) {
	fixture := newIdempotencyFixture(t)
	batch := fixture.batch("deleted-page-key")
	first, err := fixture.apply(t, batch)
	if err != nil {
		t.Fatal(err)
	}
	fixture.transactions.deletePages()
	documentLocks := fixture.transactions.documentLocks
	replay, err := fixture.apply(t, batch)
	if err != nil || !replay.Replay || !reflect.DeepEqual(replay.Response.JSON, first.Response.JSON) || fixture.transactions.receipt(t).PageID != "home-page" || fixture.transactions.documentLocks != documentLocks {
		t.Fatalf("deleted-page replay: result=%#v err=%v receipt=%#v", replay, err, fixture.transactions.receipt(t))
	}
}

func TestCommandFingerprintUsesCanonicalFieldsAndExcludesKey(t *testing.T) {
	basePage := uint64(3)
	batch := CommandBatch{DocumentID: "bdoc_fingerprint", BaseRevision: 8, PageID: "page-home", BasePageRevision: &basePage, ClientSessionID: "session", IdempotencyKey: "key-a", RequestFingerprint: strings.Repeat("f", 64), Commands: []builder.Command{{Type: builder.CommandUpdateProps, NodeID: "hero", Patch: map[string]any{"b": 2, "a": 1}}}}
	firstJSON, first, err := commandBatchFingerprint(batch)
	if err != nil {
		t.Fatal(err)
	}
	batch.IdempotencyKey, batch.RequestFingerprint = "key-b", strings.Repeat("0", 64)
	secondJSON, second, err := commandBatchFingerprint(batch)
	if err != nil {
		t.Fatal(err)
	}
	if first != second || !reflect.DeepEqual(firstJSON, secondJSON) || len(first) != 64 || !json.Valid(firstJSON) {
		t.Fatalf("unstable fingerprint: first=%s second=%s json=%s", first, second, firstJSON)
	}
}

func TestApplyCommandBatchRequiresStableIdempotencyKey(t *testing.T) {
	for name, key := range map[string]string{
		"missing":           "",
		"leading space":     " key",
		"trailing space":    "key ",
		"longer than limit": strings.Repeat("k", 191),
	} {
		t.Run(name, func(t *testing.T) {
			fixture := newIdempotencyFixture(t)
			_, err := fixture.apply(t, fixture.batch(key))
			if !errors.Is(err, ErrInvalidArgument) || fixture.transactions.withinCalls != 0 || fixture.transactions.hasReceipt() {
				t.Fatalf("invalid key entered idempotency flow: err=%v tx=%d receipt=%v", err, fixture.transactions.withinCalls, fixture.transactions.hasReceipt())
			}
		})
	}
}

type idempotencyFixture struct {
	service      *Service
	transactions *idempotencyTransactionsFake
	clock        *mutableClock
	documentID   string
}

func newIdempotencyFixture(t *testing.T) *idempotencyFixture {
	t.Helper()
	document := builder.FixtureDocument()
	document.ID, document.ProjectID, document.Revision = "bdoc_idempotency", "project-idempotency", 1
	document.Pages[0].ID = "home-page"
	stored := storedDocumentForTest(document, 1, "actor-1")
	stored.PageRevisions = map[string]uint64{"home-page": 1}
	transactions := newIdempotencyTransactionsFake(StoredProject{ID: document.ProjectID, CreatedBy: "actor-1"}, stored)
	clock := &mutableClock{value: time.Date(2026, 7, 15, 2, 0, 0, 0, time.UTC)}
	ids := &recordingIDGenerator{values: []string{"brec_first", "brec_token_a", "brec_takeover", "brec_token_b", "brec_more", "brec_token_c"}}
	service, err := NewService(transactions, clock, ids, registryProviderFake{}, auditSinkFake{}, DefaultLimits())
	if err != nil {
		t.Fatal(err)
	}
	return &idempotencyFixture{service: service, transactions: transactions, clock: clock, documentID: document.ID}
}

func (fixture *idempotencyFixture) batch(key string) CommandBatch {
	basePage := uint64(1)
	return CommandBatch{DocumentID: fixture.documentID, BaseRevision: 1, PageID: "home-page", BasePageRevision: &basePage, ClientSessionID: "session-1", IdempotencyKey: key, Commands: []builder.Command{{Type: builder.CommandUpdateProps, NodeID: "hero-main", Patch: map[string]any{"heading": "idempotent"}}}}
}

func (fixture *idempotencyFixture) apply(t *testing.T, batch CommandBatch) (CommandBatchResult, error) {
	t.Helper()
	return fixture.service.ApplyCommandBatch(t.Context(), NewActor("actor-1", nil), batch)
}

type mutableClock struct {
	mu    sync.Mutex
	value time.Time
}

func (clock *mutableClock) Now() time.Time {
	clock.mu.Lock()
	defer clock.mu.Unlock()
	return clock.value
}

func (clock *mutableClock) Advance(delta time.Duration) {
	clock.mu.Lock()
	defer clock.mu.Unlock()
	clock.value = clock.value.Add(delta)
}

type idempotencyState struct {
	project  StoredProject
	document StoredDocument
	receipt  *CommandReceipt
}

func (state idempotencyState) clone() (idempotencyState, error) {
	document, err := state.document.Clone()
	if err != nil {
		return idempotencyState{}, err
	}
	copy := idempotencyState{project: state.project.Clone(), document: document}
	if state.receipt != nil {
		receipt := state.receipt.Clone()
		copy.receipt = &receipt
	}
	return copy, nil
}

type idempotencyTransactionsFake struct {
	mu                sync.Mutex
	state             idempotencyState
	read              *idempotencyReadStoreFake
	withinCalls       int
	reserveCalls      int
	takeoverCalls     int
	completeCalls     int
	saveCalls         int
	documentLocks     int
	saveErr           error
	lastReservedToken string
	lastLockOrder     []string
}

func newIdempotencyTransactionsFake(project StoredProject, document StoredDocument) *idempotencyTransactionsFake {
	transactions := &idempotencyTransactionsFake{state: idempotencyState{project: project, document: document}}
	transactions.read = &idempotencyReadStoreFake{transactions: transactions}
	return transactions
}

func (transactions *idempotencyTransactionsFake) WithinTransaction(ctx context.Context, callback func(Store) error) error {
	transactions.mu.Lock()
	defer transactions.mu.Unlock()
	transactions.withinCalls++
	staged, err := transactions.state.clone()
	if err != nil {
		return err
	}
	store := &idempotencyStoreFake{transactions: transactions, state: &staged}
	if err := callback(store); err != nil {
		return err
	}
	transactions.state = staged
	transactions.lastLockOrder = append([]string(nil), store.lockOrder...)
	return nil
}

func (transactions *idempotencyTransactionsFake) ReadStore() ReadStore { return transactions.read }

func (transactions *idempotencyTransactionsFake) receipt(t *testing.T) CommandReceipt {
	t.Helper()
	transactions.mu.Lock()
	defer transactions.mu.Unlock()
	if transactions.state.receipt == nil {
		t.Fatal("receipt is missing")
	}
	return transactions.state.receipt.Clone()
}

func (transactions *idempotencyTransactionsFake) hasReceipt() bool {
	transactions.mu.Lock()
	defer transactions.mu.Unlock()
	return transactions.state.receipt != nil
}

func (transactions *idempotencyTransactionsFake) documentRevision() uint64 {
	transactions.mu.Lock()
	defer transactions.mu.Unlock()
	return transactions.state.document.Revision
}

func (transactions *idempotencyTransactionsFake) deletePages() {
	transactions.mu.Lock()
	defer transactions.mu.Unlock()
	transactions.state.document.Document.Pages = nil
	transactions.state.document.PageRevisions = map[string]uint64{}
}

func (transactions *idempotencyTransactionsFake) lockOrder() []string {
	transactions.mu.Lock()
	defer transactions.mu.Unlock()
	return append([]string(nil), transactions.lastLockOrder...)
}

type idempotencyReadStoreFake struct {
	readStoreFake
	transactions *idempotencyTransactionsFake
}

func (read *idempotencyReadStoreFake) GetDocumentProject(_ context.Context, id string) (DocumentProjectAccess, error) {
	read.transactions.mu.Lock()
	defer read.transactions.mu.Unlock()
	state := read.transactions.state
	if id != state.document.Document.ID {
		return DocumentProjectAccess{}, ErrNotFound
	}
	return DocumentProjectAccess{DocumentID: id, ProjectID: state.project.ID, ProjectCreatedBy: state.project.CreatedBy}, nil
}

type idempotencyStoreFake struct {
	storeFake
	transactions *idempotencyTransactionsFake
	state        *idempotencyState
	lockOrder    []string
}

func (store *idempotencyStoreFake) ReserveReceipt(_ context.Context, request ReceiptReservation) (ReceiptReservationResult, error) {
	store.transactions.reserveCalls++
	if store.state.receipt == nil {
		if request.PageID != "" {
			found := false
			for _, page := range store.state.document.Document.Pages {
				found = found || page.ID == request.PageID
			}
			if !found {
				return ReceiptReservationResult{}, fmt.Errorf("receipt page mismatch: %w", ErrValidation)
			}
		}
		receipt := receiptFromTestReservation(request)
		store.state.receipt = &receipt
		store.transactions.lastReservedToken = request.ProcessingToken
		return ReceiptReservationResult{Disposition: ReceiptReserved, Receipt: receipt.Clone()}, nil
	}
	existing := store.state.receipt.Clone()
	if existing.RequestFingerprint != request.RequestFingerprint {
		return ReceiptReservationResult{}, ErrIdempotencyReuse
	}
	if existing.Status == ReceiptCompleted || existing.Status == ReceiptFailed {
		return ReceiptReservationResult{Disposition: ReceiptReplay, Receipt: existing}, nil
	}
	if existing.ProcessingExpiresAt != nil && existing.ProcessingExpiresAt.After(request.CreatedAt) {
		return ReceiptReservationResult{Disposition: ReceiptBusy, Receipt: existing}, nil
	}
	store.transactions.takeoverCalls++
	existing.ProcessingToken = request.ProcessingToken
	expires := request.ProcessingExpiresAt
	existing.ProcessingExpiresAt = &expires
	existing.ExpiresAt = request.ExpiresAt
	store.state.receipt = &existing
	store.transactions.lastReservedToken = request.ProcessingToken
	return ReceiptReservationResult{Disposition: ReceiptReserved, Receipt: existing.Clone()}, nil
}

func (store *idempotencyStoreFake) LockReceipt(_ context.Context, documentID, key string) (CommandReceipt, error) {
	store.lockOrder = append(store.lockOrder, "receipt")
	if store.state.receipt == nil || store.state.receipt.DocumentID != documentID || store.state.receipt.IdempotencyKey != key {
		return CommandReceipt{}, ErrNotFound
	}
	return store.state.receipt.Clone(), nil
}

func (store *idempotencyStoreFake) GetProject(_ context.Context, id string, lock LockMode) (StoredProject, error) {
	store.lockOrder = append(store.lockOrder, "project")
	if lock != LockUpdate || id != store.state.project.ID {
		return StoredProject{}, ErrNotFound
	}
	return store.state.project.Clone(), nil
}

func (store *idempotencyStoreFake) GetDocument(_ context.Context, id string, lock LockMode) (StoredDocument, error) {
	store.lockOrder = append(store.lockOrder, "document")
	store.transactions.documentLocks++
	if lock != LockUpdate || id != store.state.document.Document.ID {
		return StoredDocument{}, ErrNotFound
	}
	return store.state.document.Clone()
}

func (store *idempotencyStoreFake) SaveDocument(_ context.Context, document StoredDocument, _ SaveSet) error {
	store.transactions.saveCalls++
	if store.transactions.saveErr != nil {
		return store.transactions.saveErr
	}
	owned, err := document.Clone()
	if err != nil {
		return err
	}
	store.state.document = owned
	return nil
}

func (store *idempotencyStoreFake) CompleteReceipt(_ context.Context, receipt CommandReceipt) error {
	if store.state.receipt == nil || store.state.receipt.ID != receipt.ID || store.state.receipt.Status != ReceiptProcessing || store.state.receipt.ProcessingToken != receipt.ProcessingToken {
		return ErrProcessingTokenLost
	}
	store.transactions.completeCalls++
	completed := receipt.Clone()
	completed.ProcessingToken, completed.ProcessingExpiresAt = "", nil
	store.state.receipt = &completed
	return nil
}

func receiptFromTestReservation(request ReceiptReservation) CommandReceipt {
	expires := request.ProcessingExpiresAt
	return CommandReceipt{ID: request.ID, DocumentID: request.DocumentID, IdempotencyKey: request.IdempotencyKey, RequestFingerprint: request.RequestFingerprint, Status: ReceiptProcessing, BaseRevision: request.BaseRevision, PageID: request.PageID, BasePageRevision: cloneUint64Pointer(request.BasePageRevision), ClientSessionID: request.ClientSessionID, ProcessingToken: request.ProcessingToken, ProcessingExpiresAt: &expires, RequestJSON: append(json.RawMessage(nil), request.RequestJSON...), ExpiresAt: request.ExpiresAt, CreatedAt: request.CreatedAt}
}
