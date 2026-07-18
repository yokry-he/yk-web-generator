package storage

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/go-sql-driver/mysql"
	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapp"
)

func TestReceiptPageOwnershipQueryDoesNotTakeWriteLock(t *testing.T) {
	if strings.Contains(strings.ToUpper(receiptPageOwnershipQuery), "FOR UPDATE") {
		t.Fatalf("transaction A page ownership query reverses document-page lock order: %s", receiptPageOwnershipQuery)
	}
}

func TestReceiptStateValidationRejectsMalformedCombinations(t *testing.T) {
	now := time.Date(2026, 7, 15, 1, 0, 0, 0, time.UTC)
	lease := now.Add(time.Minute)
	completed := now.Add(time.Second)
	revision := uint64(1)
	pageRevision := uint64(2)
	validProcessing := builderapp.CommandReceipt{Status: builderapp.ReceiptProcessing, ProcessingToken: strings.Repeat("a", 64), ProcessingExpiresAt: &lease, RequestJSON: json.RawMessage(`{}`)}
	validCompleted := builderapp.CommandReceipt{Status: builderapp.ReceiptCompleted, ResultRevision: &revision, CompletedAt: &completed, RequestJSON: json.RawMessage(`{}`), ResponseOutcome: builderapp.ResponseSucceeded, ResponseJSON: json.RawMessage(`{"ok":true}`)}
	validPageCompleted := cloneReceiptWith(validCompleted, func(r *builderapp.CommandReceipt) {
		r.PageID, r.BasePageRevision, r.ResultPageRevision = "page_1", &revision, &pageRevision
	})
	validFailed := builderapp.CommandReceipt{Status: builderapp.ReceiptFailed, CompletedAt: &completed, RequestJSON: json.RawMessage(`{}`), ResponseOutcome: builderapp.ResponseRejected, ResponseErrorCode: "validation_failed", ResponseJSON: json.RawMessage(`{"error":true}`)}
	for name, receipt := range map[string]builderapp.CommandReceipt{
		"processing": validProcessing, "completed global": validCompleted, "completed page": validPageCompleted, "failed": validFailed,
		"failed page without base": cloneReceiptWith(validFailed, func(r *builderapp.CommandReceipt) { r.PageID = "page_1" }),
		"failed global with base":  cloneReceiptWith(validFailed, func(r *builderapp.CommandReceipt) { r.BasePageRevision = &revision }),
	} {
		if err := validateReceiptState(receipt); err != nil {
			t.Fatalf("valid %s receipt rejected: %v", name, err)
		}
	}
	cases := map[string]builderapp.CommandReceipt{
		"short processing token":     cloneReceiptWith(validProcessing, func(r *builderapp.CommandReceipt) { r.ProcessingToken = "short" }),
		"processing response":        cloneReceiptWith(validProcessing, func(r *builderapp.CommandReceipt) { r.ResponseJSON = json.RawMessage(`{}`) }),
		"processing completed at":    cloneReceiptWith(validProcessing, func(r *builderapp.CommandReceipt) { r.CompletedAt = &completed }),
		"processing result":          cloneReceiptWith(validProcessing, func(r *builderapp.CommandReceipt) { r.ResultRevision = &revision }),
		"terminal token":             cloneReceiptWith(validCompleted, func(r *builderapp.CommandReceipt) { r.ProcessingToken = strings.Repeat("a", 64) }),
		"terminal lease":             cloneReceiptWith(validCompleted, func(r *builderapp.CommandReceipt) { r.ProcessingExpiresAt = &lease }),
		"terminal missing response":  cloneReceiptWith(validCompleted, func(r *builderapp.CommandReceipt) { r.ResponseJSON = nil }),
		"completed rejected outcome": cloneReceiptWith(validCompleted, func(r *builderapp.CommandReceipt) { r.ResponseOutcome = builderapp.ResponseRejected }),
		"completed missing revision": cloneReceiptWith(validCompleted, func(r *builderapp.CommandReceipt) { r.ResultRevision = nil }),
		"completed error code":       cloneReceiptWith(validCompleted, func(r *builderapp.CommandReceipt) { r.ResponseErrorCode = "unexpected" }),
		"completed page missing page result": cloneReceiptWith(validPageCompleted, func(r *builderapp.CommandReceipt) {
			r.ResultPageRevision = nil
		}),
		"completed global with page result": cloneReceiptWith(validCompleted, func(r *builderapp.CommandReceipt) {
			r.ResultPageRevision = &pageRevision
		}),
		"completed page missing base page revision": cloneReceiptWith(validPageCompleted, func(r *builderapp.CommandReceipt) { r.BasePageRevision = nil }),
		"completed global with base page revision":  cloneReceiptWith(validCompleted, func(r *builderapp.CommandReceipt) { r.BasePageRevision = &pageRevision }),
		"failed succeeded outcome":                  cloneReceiptWith(validFailed, func(r *builderapp.CommandReceipt) { r.ResponseOutcome = builderapp.ResponseSucceeded }),
		"failed empty error code":                   cloneReceiptWith(validFailed, func(r *builderapp.CommandReceipt) { r.ResponseErrorCode = "" }),
		"failed result revision":                    cloneReceiptWith(validFailed, func(r *builderapp.CommandReceipt) { r.ResultRevision = &revision }),
		"failed page result revision":               cloneReceiptWith(validFailed, func(r *builderapp.CommandReceipt) { r.ResultPageRevision = &pageRevision }),
		"failed etag":                               cloneReceiptWith(validFailed, func(r *builderapp.CommandReceipt) { r.ResponseETag = "builder-doc-r1" }),
		"terminal malformed response":               cloneReceiptWith(validFailed, func(r *builderapp.CommandReceipt) { r.ResponseJSON = json.RawMessage(`{} {}`) }),
	}
	for name, receipt := range cases {
		t.Run(name, func(t *testing.T) {
			if err := validateReceiptState(receipt); !errors.Is(err, builderapp.ErrValidation) {
				t.Fatalf("expected validation error, got %v", err)
			}
		})
	}
}

func TestReceiptCompletionInputEnforcesTerminalScopeInvariants(t *testing.T) {
	now := time.Date(2026, 7, 15, 1, 0, 0, 0, time.UTC)
	revision, pageRevision := uint64(1), uint64(2)
	token := strings.Repeat("a", 64)
	validPage := builderapp.CommandReceipt{Status: builderapp.ReceiptCompleted, ProcessingToken: token, ResultRevision: &revision, PageID: "page_1", BasePageRevision: &revision, ResultPageRevision: &pageRevision, CompletedAt: &now, ResponseOutcome: builderapp.ResponseSucceeded, ResponseJSON: json.RawMessage(`{"ok":true}`)}
	validGlobal := cloneReceiptWith(validPage, func(r *builderapp.CommandReceipt) { r.PageID, r.BasePageRevision, r.ResultPageRevision = "", nil, nil })
	validFailed := builderapp.CommandReceipt{Status: builderapp.ReceiptFailed, ProcessingToken: token, CompletedAt: &now, ResponseOutcome: builderapp.ResponseRejected, ResponseErrorCode: "validation_failed", ResponseJSON: json.RawMessage(`{"error":true}`)}
	for name, receipt := range map[string]builderapp.CommandReceipt{"page": validPage, "global": validGlobal, "failed": validFailed} {
		if err := validateReceiptCompletionInput(receipt); err != nil {
			t.Fatalf("valid completion %s rejected: %v", name, err)
		}
	}
	for name, receipt := range map[string]builderapp.CommandReceipt{
		"failed page without base": cloneReceiptWith(validFailed, func(r *builderapp.CommandReceipt) { r.PageID = "page_1" }),
		"failed global with base":  cloneReceiptWith(validFailed, func(r *builderapp.CommandReceipt) { r.BasePageRevision = &revision }),
	} {
		if err := validateReceiptCompletionInput(receipt); err != nil {
			t.Fatalf("valid invalid-claim completion %s rejected: %v", name, err)
		}
	}
	invalid := []builderapp.CommandReceipt{
		cloneReceiptWith(validPage, func(r *builderapp.CommandReceipt) { r.ResultPageRevision = nil }),
		cloneReceiptWith(validGlobal, func(r *builderapp.CommandReceipt) { r.ResultPageRevision = &pageRevision }),
		cloneReceiptWith(validPage, func(r *builderapp.CommandReceipt) { r.BasePageRevision = nil }),
		cloneReceiptWith(validGlobal, func(r *builderapp.CommandReceipt) { r.BasePageRevision = &pageRevision }),
		cloneReceiptWith(validFailed, func(r *builderapp.CommandReceipt) { r.ResultRevision = &revision }),
		cloneReceiptWith(validFailed, func(r *builderapp.CommandReceipt) { r.ResultPageRevision = &pageRevision }),
		cloneReceiptWith(validFailed, func(r *builderapp.CommandReceipt) { r.ResponseETag = "unexpected" }),
	}
	for index, receipt := range invalid {
		if err := validateReceiptCompletionInput(receipt); !errors.Is(err, builderapp.ErrValidation) {
			t.Fatalf("invalid completion %d accepted: %v", index, err)
		}
	}
}

func TestReceiptResponseEnvelopeUsesLogicalInnerLimitAndSafeOuterBound(t *testing.T) {
	limit := 64
	bodyAtLimit := json.RawMessage(`"` + strings.Repeat("a", limit-2) + `"`)
	receipt := builderapp.CommandReceipt{ResponseOutcome: builderapp.ResponseSucceeded, ResponseJSON: bodyAtLimit, ResponseETag: "builder-doc-r1"}
	envelope, err := marshalReceiptResponseEnvelope(receipt, limit)
	if err != nil {
		t.Fatalf("logical body at limit rejected: %v", err)
	}
	if len(envelope) <= limit {
		t.Fatalf("test did not exercise base64 expansion: inner=%d outer=%d", len(bodyAtLimit), len(envelope))
	}
	receipt.ResponseJSON = json.RawMessage(`"` + strings.Repeat("b", limit-1) + `"`)
	if _, err := marshalReceiptResponseEnvelope(receipt, limit); !errors.Is(err, builderapp.ErrLimitExceeded) {
		t.Fatalf("oversized logical response accepted: %v", err)
	}
	receipt.ResponseJSON = json.RawMessage(`{"ok":true}`)
	receipt.ResponseETag = strings.Repeat("e", receiptResponseEnvelopeOverhead+256)
	if _, err := marshalReceiptResponseEnvelope(receipt, limit); !errors.Is(err, builderapp.ErrLimitExceeded) {
		t.Fatalf("malicious outer envelope accepted: %v", err)
	}
}

func TestReceiptResponseEnvelopeLimitRejectsIntegerOverflow(t *testing.T) {
	maxInt := int(^uint(0) >> 1)
	maxLogical := ((maxInt - receiptResponseEnvelopeOverhead) / 4) * 3
	limit, err := receiptResponseEnvelopeLimit(maxLogical)
	if err != nil || limit < maxLogical || limit > maxInt {
		t.Fatalf("largest safe logical limit rejected: logical=%d outer=%d err=%v", maxLogical, limit, err)
	}
	for _, logical := range []int{maxLogical + 1, maxInt} {
		if _, err := receiptResponseEnvelopeLimit(logical); !errors.Is(err, builderapp.ErrLimitExceeded) {
			t.Fatalf("overflowing logical limit %d accepted: %v", logical, err)
		}
		receipt := builderapp.CommandReceipt{ResponseOutcome: builderapp.ResponseSucceeded, ResponseJSON: json.RawMessage(`{}`)}
		if _, err := marshalReceiptResponseEnvelope(receipt, logical); !errors.Is(err, builderapp.ErrLimitExceeded) {
			t.Fatalf("marshal accepted overflowing logical limit %d: %v", logical, err)
		}
	}
}

func TestMySQLTransactionsRejectReceiptLimitOverflowBeforeCallbackOrSQL(t *testing.T) {
	limits := builderapp.DefaultLimits()
	limits.MaxSnapshotJSONBytes = int(^uint(0) >> 1)
	transactions := NewMySQLTransactions(nil, fixtureRegistryProvider{}, limits)
	called := false
	err := transactions.WithinTransaction(t.Context(), func(builderapp.Store) error {
		called = true
		return nil
	})
	if !errors.Is(err, builderapp.ErrLimitExceeded) || called {
		t.Fatalf("overflowing receipt limit reached transaction callback: called=%v err=%v", called, err)
	}
}

func TestPersistentRecordIdentityAndVersionBounds(t *testing.T) {
	validID := "record_1-ok"
	for _, id := range []string{"", "bad/id", strings.Repeat("a", 65)} {
		if err := validatePersistentVersionIdentity(id, validID, 1); !errors.Is(err, builderapp.ErrValidation) {
			t.Fatalf("invalid master id %q accepted: %v", id, err)
		}
		if err := validatePersistentVersionIdentity(validID, id, 1); !errors.Is(err, builderapp.ErrValidation) {
			t.Fatalf("invalid version id %q accepted: %v", id, err)
		}
	}
	for _, number := range []uint64{0, builderapp.MaxJavaScriptSafeInteger + 1} {
		if err := validatePersistentVersionIdentity(validID, "version_1", number); !errors.Is(err, builderapp.ErrValidation) {
			t.Fatalf("invalid version number %d accepted: %v", number, err)
		}
	}
	if err := validatePersistentVersionIdentity(validID, "version_1", builderapp.MaxJavaScriptSafeInteger); err != nil {
		t.Fatalf("safe upper bound rejected: %v", err)
	}
}

func TestGetTemplateVersionRejectsExplicitNumberBeforeSQL(t *testing.T) {
	store := &mySQLBuilderStore{limits: builderapp.DefaultLimits(), registry: fixtureRegistryProvider{}}
	for _, number := range []uint64{0, builderapp.MaxJavaScriptSafeInteger + 1} {
		if _, err := store.GetTemplateVersion(t.Context(), "template_1", &number); !errors.Is(err, builderapp.ErrInvalidArgument) {
			t.Fatalf("invalid explicit template version %d reached SQL: %v", number, err)
		}
	}
}

func TestTemplateLockErrorsClassifyRetryableMySQLConflicts(t *testing.T) {
	for _, code := range []uint16{1205, 1213} {
		err := mapTemplateLockError(&mysql.MySQLError{Number: code, Message: "retryable"})
		if !errors.Is(err, builderapp.ErrRepositoryConflict) || errors.Is(err, builderapp.ErrPersistenceUnavailable) {
			t.Fatalf("mysql %d classification=%v", code, err)
		}
	}
}

func TestVersionWritesRejectIdentityBoundsBeforeSQL(t *testing.T) {
	store := &mySQLBuilderStore{transactional: true, limits: builderapp.DefaultLimits(), registry: fixtureRegistryProvider{}}
	invalidVersion := builderapp.StoredVersion{VersionSummary: builderapp.VersionSummary{ID: "bad/id", DocumentID: "document_1", VersionNumber: 1}}
	if err := store.CreateVersion(t.Context(), invalidVersion); !errors.Is(err, builderapp.ErrValidation) {
		t.Fatalf("invalid stored version reached SQL: %v", err)
	}
	current := builderapp.MaxJavaScriptSafeInteger + 1
	summary := builderapp.TemplateSummary{ID: "template_1", TemplatePackageID: "personal-site", TemplatePackageVersion: "1.0.0", Kind: builderapp.TemplateOfficial, Name: "Template", Slug: "stable", Status: builderapp.TemplateDraft, CurrentVersionNumber: &current}
	invalidTemplateVersion := builderapp.StoredTemplateVersion{Template: summary, ID: "version_1", TemplateID: summary.ID, TemplatePackageVersion: "1.0.0", VersionNumber: current}
	if err := store.CreateTemplateVersion(t.Context(), builderapp.StoredTemplate{TemplateSummary: summary}, invalidTemplateVersion); !errors.Is(err, builderapp.ErrValidation) {
		t.Fatalf("unsafe template version reached SQL: %v", err)
	}
}

func TestVersionTextPersistenceBounds(t *testing.T) {
	for name, test := range map[string]struct {
		label       string
		description string
	}{
		"label too long":       {label: strings.Repeat("界", 191)},
		"description too long": {description: strings.Repeat("d", 65536)},
		"invalid label utf8":   {label: string([]byte{0xff})},
	} {
		if err := validatePersistentVersionText(test.label, test.description); !errors.Is(err, builderapp.ErrValidation) {
			t.Fatalf("invalid version text %s accepted: %v", name, err)
		}
	}
	if err := validatePersistentVersionText(strings.Repeat("界", 190), strings.Repeat("d", 65535)); err != nil {
		t.Fatalf("maximum version text rejected: %v", err)
	}
}

func TestTemplateSnapshotLimitIsRejectedBeforeSQL(t *testing.T) {
	document := builder.FixtureDocument()
	payload, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	limits := builderapp.DefaultLimits()
	limits.MaxSnapshotJSONBytes = len(payload) - 1
	store := &mySQLBuilderStore{transactional: true, limits: limits, registry: fixtureRegistryProvider{}}
	now := time.Date(2026, 7, 15, 1, 0, 0, 0, time.UTC)
	current := uint64(1)
	summary := builderapp.TemplateSummary{ID: "template_limit", TemplatePackageID: "personal-site", TemplatePackageVersion: "1.0.0", Kind: builderapp.TemplateOfficial, Name: "Template", Slug: "template-limit", Status: builderapp.TemplateDraft, CurrentVersionNumber: &current, CreatedAt: now, UpdatedAt: now}
	version := builderapp.StoredTemplateVersion{Template: summary, ID: "template_version_limit", TemplateID: summary.ID, TemplatePackageVersion: "1.0.0", VersionNumber: 1, SchemaVersion: document.SchemaVersion, DocumentJSON: payload, ContentSHA256: snapshotDigest(payload), CreatedAt: now}
	if err := store.CreateTemplateVersion(t.Context(), builderapp.StoredTemplate{TemplateSummary: summary}, version); !errors.Is(err, builderapp.ErrLimitExceeded) {
		t.Fatalf("oversized template snapshot reached SQL: %v", err)
	}
}

func cloneReceiptWith(receipt builderapp.CommandReceipt, mutate func(*builderapp.CommandReceipt)) builderapp.CommandReceipt {
	copy := receipt.Clone()
	mutate(&copy)
	return copy
}

func TestReceiptDuplicateClassifierRequiresBusinessUniqueConstraint(t *testing.T) {
	business := &mysql.MySQLError{Number: 1062, Message: "Duplicate entry 'doc-key' for key 'yk_builder_command_receipts.uq_builder_receipts_document_key'"}
	primary := &mysql.MySQLError{Number: 1062, Message: "Duplicate entry 'id' for key 'yk_builder_command_receipts.PRIMARY'"}
	if !isReceiptBusinessKeyDuplicate(business) {
		t.Fatal("business unique duplicate was not classified")
	}
	if isReceiptBusinessKeyDuplicate(primary) || isReceiptBusinessKeyDuplicate(errors.New("duplicate")) {
		t.Fatal("primary or generic duplicate entered idempotency flow")
	}
}

func TestRepositoryCursorsFailClosed(t *testing.T) {
	invalidVersion := []string{
		strings.Repeat("a", 513),
		base64.RawURLEncoding.EncodeToString([]byte("0:id")),
		base64.RawURLEncoding.EncodeToString([]byte("9007199254740992:id")),
		base64.RawURLEncoding.EncodeToString([]byte("1:")),
		base64.RawURLEncoding.EncodeToString([]byte("1:" + strings.Repeat("a", 65))),
		base64.RawURLEncoding.EncodeToString([]byte("1:bad/id")),
		base64.RawURLEncoding.EncodeToString([]byte("1:id:trailing")),
	}
	for _, cursor := range invalidVersion {
		if _, _, err := decodeVersionCursor(cursor); !errors.Is(err, builderapp.ErrInvalidArgument) {
			t.Fatalf("invalid version cursor accepted: %q err=%v", cursor, err)
		}
	}
	invalidTemplate := []string{
		strings.Repeat("a", 513),
		base64.RawURLEncoding.EncodeToString([]byte("9223372036854775807:id")),
		base64.RawURLEncoding.EncodeToString([]byte("0:id:tail")),
		base64.RawURLEncoding.EncodeToString([]byte("0:")),
		base64.RawURLEncoding.EncodeToString([]byte("0:bad id")),
	}
	for _, cursor := range invalidTemplate {
		if _, _, err := decodeTemplateCursor(cursor); !errors.Is(err, builderapp.ErrInvalidArgument) {
			t.Fatalf("invalid template cursor accepted: %q err=%v", cursor, err)
		}
	}
}

func TestSnapshotMirrorAndHashValidation(t *testing.T) {
	document := builder.FixtureDocument()
	document.Revision = 4
	payload, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(payload)
	digest := hex.EncodeToString(sum[:])
	store := &mySQLBuilderStore{registry: fixtureRegistryProvider{}, limits: builderapp.DefaultLimits()}
	version := builderapp.StoredVersion{VersionSummary: builderapp.VersionSummary{ID: "version_1", DocumentID: document.ID, VersionNumber: 1, SourceRevision: 4, SchemaVersion: document.SchemaVersion, ContentSHA256: digest}, DocumentJSON: payload}
	if _, err := store.validateVersionSnapshot(version); err != nil {
		t.Fatalf("valid version rejected: %v", err)
	}
	for name, mutate := range map[string]func(*builderapp.StoredVersion){
		"document id": func(v *builderapp.StoredVersion) { v.DocumentID = "other" },
		"schema":      func(v *builderapp.StoredVersion) { v.SchemaVersion++ },
		"revision":    func(v *builderapp.StoredVersion) { v.SourceRevision++ },
		"uppercase":   func(v *builderapp.StoredVersion) { v.ContentSHA256 = strings.ToUpper(v.ContentSHA256) },
		"digest":      func(v *builderapp.StoredVersion) { v.ContentSHA256 = strings.Repeat("0", 64) },
	} {
		t.Run(name, func(t *testing.T) {
			copy := version.Clone()
			mutate(&copy)
			if _, err := store.validateVersionSnapshot(copy); !errors.Is(err, builderapp.ErrValidation) {
				t.Fatalf("expected validation error, got %v", err)
			}
		})
	}
}

func TestTemplateImmutableIdentityValidation(t *testing.T) {
	now := time.Date(2026, 7, 15, 1, 0, 0, 123456000, time.UTC)
	existing := builderapp.TemplateSummary{ID: "tpl_1", TemplatePackageID: "personal-site", TemplatePackageVersion: "1.0.0", Kind: builderapp.TemplateOfficial, Name: "Old", Slug: "stable", Status: builderapp.TemplateDraft, CreatedAt: now, UpdatedAt: now}
	allowed := existing
	allowed.Name, allowed.Description, allowed.Status = "New", "changed", builderapp.TemplatePublished
	if err := validateTemplateImmutableIdentity(existing, allowed); err != nil {
		t.Fatalf("mutable fields rejected: %v", err)
	}
	for name, mutate := range map[string]func(*builderapp.TemplateSummary){
		"package":         func(v *builderapp.TemplateSummary) { v.TemplatePackageID = "other" },
		"package version": func(v *builderapp.TemplateSummary) { v.TemplatePackageVersion = "2.0.0" },
		"owner":           func(v *builderapp.TemplateSummary) { v.OwnerID = "user" },
		"kind":            func(v *builderapp.TemplateSummary) { v.Kind = builderapp.TemplatePersonal },
		"slug":            func(v *builderapp.TemplateSummary) { v.Slug = "other" },
		"created":         func(v *builderapp.TemplateSummary) { v.CreatedAt = v.CreatedAt.Add(time.Microsecond) },
	} {
		t.Run(name, func(t *testing.T) {
			copy := allowed
			mutate(&copy)
			if err := validateTemplateImmutableIdentity(existing, copy); !errors.Is(err, builderapp.ErrTemplateImmutable) {
				t.Fatalf("expected immutable error, got %v", err)
			}
		})
	}
}

func TestCreationReceiptDurationMicrosRequiresPositiveBoundedWholeMicroseconds(t *testing.T) {
	const maximum = 365 * 24 * time.Hour
	for _, value := range []time.Duration{-time.Microsecond, 0, time.Nanosecond, 999 * time.Nanosecond, maximum + time.Microsecond} {
		if _, err := creationReceiptDurationMicros(value); !errors.Is(err, builderapp.ErrInvalidArgument) {
			t.Fatalf("duration %s error=%v", value, err)
		}
	}
	for _, test := range []struct {
		value time.Duration
		want  int64
	}{{time.Microsecond, 1}, {2 * time.Minute, 120_000_000}, {maximum, maximum.Microseconds()}} {
		got, err := creationReceiptDurationMicros(test.value)
		if err != nil || got != test.want {
			t.Fatalf("duration %s micros=%d err=%v want=%d", test.value, got, err, test.want)
		}
	}
}

func TestCreationResponseReadLimitUsesCheckedBoundedFormattingAllowance(t *testing.T) {
	if got, err := creationResponseReadLimit(1); err != nil || got != 1026 {
		t.Fatalf("minimum logical read limit=%d err=%v", got, err)
	}
	maxInt := int(^uint(0) >> 1)
	if _, err := creationResponseReadLimit((maxInt-1024)/2 + 1); !errors.Is(err, builderapp.ErrInvalidArgument) {
		t.Fatalf("overflowing creation response read limit error=%v", err)
	}
}

func TestReceiptCleanupUsesDBNowStableOrderAndDoublyExpiredProcessingPredicate(t *testing.T) {
	creation := strings.ToUpper(creationReceiptCleanupSQL)
	command := strings.ToUpper(commandReceiptCleanupSQL)
	for name, query := range map[string]string{"creation": creation, "command": command} {
		for _, required := range []string{"UTC_TIMESTAMP(6)", "ORDER BY EXPIRES_AT,ID", "LIMIT ?", "STATUS IN ('COMPLETED','FAILED')", "STATUS='PROCESSING'", "PROCESSING_EXPIRES_AT<=UTC_TIMESTAMP(6)", "EXPIRES_AT<=UTC_TIMESTAMP(6)"} {
			if !strings.Contains(query, required) {
				t.Fatalf("%s cleanup lacks %q: %s", name, required, query)
			}
		}
		if strings.Contains(query, "<?") || strings.Contains(query, "<=?") {
			t.Fatalf("%s cleanup accepts application time: %s", name, query)
		}
	}
}

func TestReceiptCleanupDeletesCreationFirstThenUsesRemainingCommandBudget(t *testing.T) {
	executor := &receiptCleanupExecutor{results: []int64{2, 3}}
	store := mySQLBuilderStore{exec: executor, limits: builderapp.DefaultLimits(), transactional: true}
	deleted, err := store.DeleteExpiredReceipts(t.Context(), 7)
	if err != nil || deleted != 5 {
		t.Fatalf("deleted=%d err=%v", deleted, err)
	}
	if len(executor.queries) != 2 || executor.queries[0] != creationReceiptCleanupSQL || executor.queries[1] != commandReceiptCleanupSQL || len(executor.args[0]) != 1 || executor.args[0][0] != 7 || len(executor.args[1]) != 1 || executor.args[1][0] != 5 {
		t.Fatalf("cleanup calls queries=%q args=%v", executor.queries, executor.args)
	}
}

func TestReceiptCleanupReturnsErrorAfterCreationDeleteSoTransactionCanRollback(t *testing.T) {
	executor := &receiptCleanupExecutor{results: []int64{1}, errors: map[int]error{1: errors.New("command delete failed")}}
	store := mySQLBuilderStore{exec: executor, limits: builderapp.DefaultLimits(), transactional: true}
	if deleted, err := store.DeleteExpiredReceipts(t.Context(), 4); deleted != 0 || !errors.Is(err, builderapp.ErrPersistenceUnavailable) {
		t.Fatalf("deleted=%d err=%v", deleted, err)
	}
	if len(executor.queries) != 2 || executor.queries[0] != creationReceiptCleanupSQL || executor.queries[1] != commandReceiptCleanupSQL {
		t.Fatalf("cleanup order=%q", executor.queries)
	}
}

func TestCompleteCreationReceiptEnforcesInclusiveIndependentResponseBudgetBeforeSQL(t *testing.T) {
	payload := json.RawMessage(`{"error":{"code":"not_found"}}`)
	completedAt := time.Now().UTC()
	receipt := builderapp.CreationReceipt{
		CreationReceiptReservation: builderapp.CreationReceiptReservation{ID: "bcrec_budget", ActorID: "user_test", OperationScope: "template_clone", IdempotencyKey: "budget", RequestFingerprint: strings.Repeat("a", 64), ProcessingToken: strings.Repeat("b", 64), Retention: time.Hour},
		Status:                     builderapp.ReceiptFailed, ResponseJSON: payload, ErrorCode: "not_found", CompletedAt: &completedAt,
	}
	exactExecutor := &receiptCleanupExecutor{results: []int64{1}}
	exactLimits := builderapp.DefaultLimits()
	exactLimits.MaxCreationResponseJSONBytes = len(payload)
	if err := (&mySQLBuilderStore{exec: exactExecutor, limits: exactLimits, transactional: true}).CompleteCreationReceipt(t.Context(), receipt); err != nil || len(exactExecutor.queries) != 1 {
		t.Fatalf("equal-budget completion queries=%d err=%v", len(exactExecutor.queries), err)
	}
	aboveExecutor := &receiptCleanupExecutor{}
	aboveLimits := exactLimits
	aboveLimits.MaxCreationResponseJSONBytes--
	if err := (&mySQLBuilderStore{exec: aboveExecutor, limits: aboveLimits, transactional: true}).CompleteCreationReceipt(t.Context(), receipt); !errors.Is(err, builderapp.ErrLimitExceeded) || len(aboveExecutor.queries) != 0 {
		t.Fatalf("oversized completion reached SQL queries=%d err=%v", len(aboveExecutor.queries), err)
	}
}

type receiptCleanupExecutor struct {
	queries []string
	args    [][]any
	results []int64
	errors  map[int]error
}

func (executor *receiptCleanupExecutor) ExecContext(_ context.Context, query string, args ...any) (sql.Result, error) {
	index := len(executor.queries)
	executor.queries = append(executor.queries, query)
	executor.args = append(executor.args, append([]any(nil), args...))
	if err := executor.errors[index]; err != nil {
		return nil, err
	}
	return receiptCleanupResult(executor.results[index]), nil
}

func (*receiptCleanupExecutor) QueryContext(context.Context, string, ...any) (*sql.Rows, error) {
	return nil, errors.New("unexpected query")
}

func (*receiptCleanupExecutor) QueryRowContext(context.Context, string, ...any) *sql.Row {
	return nil
}

type receiptCleanupResult int64

func (receiptCleanupResult) LastInsertId() (int64, error)        { return 0, nil }
func (result receiptCleanupResult) RowsAffected() (int64, error) { return int64(result), nil }
