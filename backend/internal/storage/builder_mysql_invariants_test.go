package storage

import (
	"crypto/sha256"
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
	validProcessing := builderapp.CommandReceipt{Status: builderapp.ReceiptProcessing, ProcessingToken: strings.Repeat("a", 64), ProcessingExpiresAt: &lease, RequestJSON: json.RawMessage(`{}`)}
	validCompleted := builderapp.CommandReceipt{Status: builderapp.ReceiptCompleted, ResultRevision: &revision, CompletedAt: &completed, RequestJSON: json.RawMessage(`{}`), ResponseOutcome: builderapp.ResponseSucceeded, ResponseJSON: json.RawMessage(`{"ok":true}`)}
	validFailed := builderapp.CommandReceipt{Status: builderapp.ReceiptFailed, CompletedAt: &completed, RequestJSON: json.RawMessage(`{}`), ResponseOutcome: builderapp.ResponseRejected, ResponseErrorCode: "validation_failed", ResponseJSON: json.RawMessage(`{"error":true}`)}
	for name, receipt := range map[string]builderapp.CommandReceipt{
		"processing": validProcessing, "completed": validCompleted, "failed": validFailed,
	} {
		if err := validateReceiptState(receipt); err != nil {
			t.Fatalf("valid %s receipt rejected: %v", name, err)
		}
	}
	cases := map[string]builderapp.CommandReceipt{
		"short processing token":      cloneReceiptWith(validProcessing, func(r *builderapp.CommandReceipt) { r.ProcessingToken = "short" }),
		"processing response":         cloneReceiptWith(validProcessing, func(r *builderapp.CommandReceipt) { r.ResponseJSON = json.RawMessage(`{}`) }),
		"processing completed at":     cloneReceiptWith(validProcessing, func(r *builderapp.CommandReceipt) { r.CompletedAt = &completed }),
		"processing result":           cloneReceiptWith(validProcessing, func(r *builderapp.CommandReceipt) { r.ResultRevision = &revision }),
		"terminal token":              cloneReceiptWith(validCompleted, func(r *builderapp.CommandReceipt) { r.ProcessingToken = strings.Repeat("a", 64) }),
		"terminal lease":              cloneReceiptWith(validCompleted, func(r *builderapp.CommandReceipt) { r.ProcessingExpiresAt = &lease }),
		"terminal missing response":   cloneReceiptWith(validCompleted, func(r *builderapp.CommandReceipt) { r.ResponseJSON = nil }),
		"completed rejected outcome":  cloneReceiptWith(validCompleted, func(r *builderapp.CommandReceipt) { r.ResponseOutcome = builderapp.ResponseRejected }),
		"completed missing revision":  cloneReceiptWith(validCompleted, func(r *builderapp.CommandReceipt) { r.ResultRevision = nil }),
		"completed error code":        cloneReceiptWith(validCompleted, func(r *builderapp.CommandReceipt) { r.ResponseErrorCode = "unexpected" }),
		"failed succeeded outcome":    cloneReceiptWith(validFailed, func(r *builderapp.CommandReceipt) { r.ResponseOutcome = builderapp.ResponseSucceeded }),
		"failed empty error code":     cloneReceiptWith(validFailed, func(r *builderapp.CommandReceipt) { r.ResponseErrorCode = "" }),
		"terminal malformed response": cloneReceiptWith(validFailed, func(r *builderapp.CommandReceipt) { r.ResponseJSON = json.RawMessage(`{} {}`) }),
	}
	for name, receipt := range cases {
		t.Run(name, func(t *testing.T) {
			if err := validateReceiptState(receipt); !errors.Is(err, builderapp.ErrValidation) {
				t.Fatalf("expected validation error, got %v", err)
			}
		})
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

func TestVersionWritesRejectIdentityBoundsBeforeSQL(t *testing.T) {
	store := &mySQLBuilderStore{transactional: true, limits: builderapp.DefaultLimits(), registry: fixtureRegistryProvider{}}
	invalidVersion := builderapp.StoredVersion{VersionSummary: builderapp.VersionSummary{ID: "bad/id", DocumentID: "document_1", VersionNumber: 1}}
	if err := store.CreateVersion(t.Context(), invalidVersion); !errors.Is(err, builderapp.ErrValidation) {
		t.Fatalf("invalid stored version reached SQL: %v", err)
	}
	current := builderapp.MaxJavaScriptSafeInteger + 1
	summary := builderapp.TemplateSummary{ID: "template_1", TemplatePackageID: "personal-site", Kind: builderapp.TemplateOfficial, Name: "Template", Slug: "stable", Status: builderapp.TemplateDraft, CurrentVersionNumber: &current}
	invalidTemplateVersion := builderapp.StoredTemplateVersion{Template: summary, ID: "version_1", TemplateID: summary.ID, VersionNumber: current}
	if err := store.CreateTemplateVersion(t.Context(), builderapp.StoredTemplate{TemplateSummary: summary}, invalidTemplateVersion); !errors.Is(err, builderapp.ErrValidation) {
		t.Fatalf("unsafe template version reached SQL: %v", err)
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
	summary := builderapp.TemplateSummary{ID: "template_limit", TemplatePackageID: "personal-site", Kind: builderapp.TemplateOfficial, Name: "Template", Slug: "template-limit", Status: builderapp.TemplateDraft, CurrentVersionNumber: &current, CreatedAt: now, UpdatedAt: now}
	version := builderapp.StoredTemplateVersion{Template: summary, ID: "template_version_limit", TemplateID: summary.ID, VersionNumber: 1, SchemaVersion: document.SchemaVersion, DocumentJSON: payload, ContentSHA256: snapshotDigest(payload), CreatedAt: now}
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
	existing := builderapp.TemplateSummary{ID: "tpl_1", TemplatePackageID: "personal-site", Kind: builderapp.TemplateOfficial, Name: "Old", Slug: "stable", Status: builderapp.TemplateDraft, CreatedAt: now, UpdatedAt: now}
	allowed := existing
	allowed.Name, allowed.Description, allowed.Status = "New", "changed", builderapp.TemplatePublished
	if err := validateTemplateImmutableIdentity(existing, allowed); err != nil {
		t.Fatalf("mutable fields rejected: %v", err)
	}
	for name, mutate := range map[string]func(*builderapp.TemplateSummary){
		"package": func(v *builderapp.TemplateSummary) { v.TemplatePackageID = "other" },
		"owner":   func(v *builderapp.TemplateSummary) { v.OwnerID = "user" },
		"kind":    func(v *builderapp.TemplateSummary) { v.Kind = builderapp.TemplatePersonal },
		"slug":    func(v *builderapp.TemplateSummary) { v.Slug = "other" },
		"created": func(v *builderapp.TemplateSummary) { v.CreatedAt = v.CreatedAt.Add(time.Microsecond) },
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
