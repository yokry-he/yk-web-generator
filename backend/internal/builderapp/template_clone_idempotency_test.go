package builderapp

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"testing"
	"time"

	"yk-web-generator/backend/internal/builder"
)

func TestCloneTemplateExactReplay(t *testing.T) {
	transactions, service, request := templateCloneIdempotencyFixture(t)
	first, err := service.CloneTemplate(t.Context(), NewActor("actor_clone", nil), request)
	if err != nil {
		t.Fatal(err)
	}
	second, err := service.CloneTemplate(t.Context(), NewActor("actor_clone", nil), request)
	if err != nil {
		t.Fatal(err)
	}
	if first.Project.ID != second.Project.ID || first.Document.Document.ID != second.Document.Document.ID {
		t.Fatalf("replay identities differ: first=%s/%s second=%s/%s", first.Project.ID, first.Document.Document.ID, second.Project.ID, second.Document.Document.ID)
	}
	if len(transactions.store.projects) != 1 || len(transactions.store.documents) != 1 {
		t.Fatalf("exact replay created projects=%d documents=%d", len(transactions.store.projects), len(transactions.store.documents))
	}
}

func TestCloneTemplateRejectsChangedPayloadForSameKey(t *testing.T) {
	_, service, request := templateCloneIdempotencyFixture(t)
	if _, err := service.CloneTemplate(t.Context(), NewActor("actor_clone", nil), request); err != nil {
		t.Fatal(err)
	}
	request.ProjectName = "changed"
	request.RequestFingerprint, _ = cloneTemplateFingerprint(request)
	if _, err := service.CloneTemplate(t.Context(), NewActor("actor_clone", nil), request); !errors.Is(err, ErrIdempotencyKeyReused) {
		t.Fatalf("changed payload error=%v", err)
	}
}

func TestCloneTemplateTerminalizesOnlyStableFailuresAndReplaysExactResponse(t *testing.T) {
	for _, candidate := range []error{ErrNotFound, ErrValidation, ErrLimitExceeded, ErrTemplatePackageUnsupported, ErrRevisionOutOfRange} {
		t.Run(Code(candidate), func(t *testing.T) {
			transactions, service, request := templateCloneIdempotencyFixture(t)
			service.ids = &prefixSequenceIDGenerator{counts: map[string]int{}}
			request.RequestID = "req-stable-original"
			request.RequestFingerprint, _ = cloneTemplateFingerprint(request)
			key := serviceTemplateKey(request.TemplateID, *request.TemplateVersion)
			switch candidate {
			case ErrNotFound, ErrRevisionOutOfRange:
				transactions.read.templateErrors[key] = candidate
			case ErrValidation:
				corrupt := transactions.read.templates[key]
				var document builder.Document
				if err := json.Unmarshal(corrupt.DocumentJSON, &document); err != nil {
					t.Fatal(err)
				}
				document.Pages[0].Root.ComponentType = "unknown-component"
				corrupt.DocumentJSON, _ = json.Marshal(document)
				corrupt.ContentSHA256 = snapshotSHAForTest(corrupt.DocumentJSON)
				transactions.read.templates[key], transactions.store.templateVersions[key] = corrupt, corrupt
			case ErrLimitExceeded:
				service.limits.MaxPages = 0
			case ErrTemplatePackageUnsupported:
				unsupported := transactions.read.templates[key]
				var document builder.Document
				if err := json.Unmarshal(unsupported.DocumentJSON, &document); err != nil {
					t.Fatal(err)
				}
				document.TemplatePackageID = "unknown-package"
				unsupported.Template.TemplatePackageID = document.TemplatePackageID
				unsupported.DocumentJSON, _ = json.Marshal(document)
				unsupported.ContentSHA256 = snapshotSHAForTest(unsupported.DocumentJSON)
				transactions.read.templates[key], transactions.store.templateVersions[key] = unsupported, unsupported
			}

			first, firstErr := service.CloneTemplate(t.Context(), NewActor("actor_clone", nil), request)
			if !errors.Is(firstErr, candidate) {
				t.Fatalf("first error=%v want=%v", firstErr, candidate)
			}
			receipt := transactions.store.creationReceipts[creationReceiptTestKey("actor_clone", templateCloneOperationScope, request.IdempotencyKey)]
			if receipt.Status != ReceiptFailed || receipt.ErrorCode != Code(candidate) || receipt.CompletedAt == nil || receipt.ProcessingToken != "" || !bytes.Equal(first.Response.JSON, receipt.ResponseJSON) {
				t.Fatalf("failed receipt/result mismatch: result=%#v receipt=%#v", first, receipt)
			}
			var envelope struct {
				Error struct {
					Code, Message, RequestID string
				} `json:"error"`
			}
			if err := json.Unmarshal(first.Response.JSON, &envelope); err != nil || envelope.Error.Code != Code(candidate) || envelope.Error.Message != candidate.Error() || envelope.Error.RequestID != request.RequestID || first.Response.Outcome != ResponseRejected || first.Response.ETag != "" {
				t.Fatalf("canonical failure=%s response=%#v err=%v", first.Response.JSON, first.Response, err)
			}

			request.RequestID = "req-retry-must-not-replace-original"
			replay, replayErr := service.CloneTemplate(t.Context(), NewActor("actor_clone", nil), request)
			if !errors.Is(replayErr, candidate) || !replay.Replay || !bytes.Equal(replay.Response.JSON, first.Response.JSON) || replay.Response.ETag != "" {
				t.Fatalf("replay=%#v err=%v first=%s", replay, replayErr, first.Response.JSON)
			}
		})
	}
}

type prefixSequenceIDGenerator struct{ counts map[string]int }

func (generator *prefixSequenceIDGenerator) NewID(prefix string) (string, error) {
	generator.counts[prefix]++
	return fmt.Sprintf("%ssequence_%d", prefix, generator.counts[prefix]), nil
}

func TestCloneTemplateDoesNotTerminalizeUnknownOrPersistenceFailure(t *testing.T) {
	for _, candidate := range []error{ErrPersistenceUnavailable, errors.New("commit outcome unknown")} {
		t.Run(Code(candidate), func(t *testing.T) {
			transactions, service, request := templateCloneIdempotencyFixture(t)
			request.RequestID = "req-nonterminal"
			request.RequestFingerprint, _ = cloneTemplateFingerprint(request)
			transactions.read.templateErrors[serviceTemplateKey(request.TemplateID, *request.TemplateVersion)] = candidate
			if _, err := service.CloneTemplate(t.Context(), NewActor("actor_clone", nil), request); err == nil {
				t.Fatal("expected clone failure")
			}
			receipt := transactions.store.creationReceipts[creationReceiptTestKey("actor_clone", templateCloneOperationScope, request.IdempotencyKey)]
			if receipt.Status != ReceiptProcessing || receipt.CompletedAt != nil || len(receipt.ResponseJSON) != 0 {
				t.Fatalf("nonterminal failure was persisted: %#v", receipt)
			}
		})
	}
}

func TestCloneTemplateStableFailureCannotOverwriteTakenLease(t *testing.T) {
	transactions, service, request := templateCloneIdempotencyFixture(t)
	request.RequestID = "req-token-lost"
	request.RequestFingerprint, _ = cloneTemplateFingerprint(request)
	transactions.read.templateErrors[serviceTemplateKey(request.TemplateID, *request.TemplateVersion)] = ErrNotFound
	transactions.store.completeCreationErr = ErrProcessingTokenLost
	if _, err := service.CloneTemplate(t.Context(), NewActor("actor_clone", nil), request); !errors.Is(err, ErrProcessingTokenLost) {
		t.Fatalf("completion fencing error=%v", err)
	}
	receipt := transactions.store.creationReceipts[creationReceiptTestKey("actor_clone", templateCloneOperationScope, request.IdempotencyKey)]
	if receipt.Status != ReceiptProcessing || receipt.CompletedAt != nil || len(receipt.ResponseJSON) != 0 {
		t.Fatalf("taken receipt was overwritten: %#v", receipt)
	}
}

func TestCloneTemplateStableFailureWithoutTransportRequestIDUsesSafeFallback(t *testing.T) {
	transactions, service, request := templateCloneIdempotencyFixture(t)
	service.ids = &prefixSequenceIDGenerator{counts: map[string]int{}}
	key := serviceTemplateKey(request.TemplateID, *request.TemplateVersion)
	transactions.read.templateErrors[key] = ErrNotFound
	first, err := service.CloneTemplate(t.Context(), NewActor("actor_clone", nil), request)
	if !errors.Is(err, ErrNotFound) || !bytes.Contains(first.Response.JSON, []byte(`"requestId":"request-id-unavailable"`)) {
		t.Fatalf("fallback stable failure=%#v err=%v", first, err)
	}
	replay, err := service.CloneTemplate(t.Context(), NewActor("actor_clone", nil), request)
	if !errors.Is(err, ErrNotFound) || !replay.Replay || !bytes.Equal(replay.Response.JSON, first.Response.JSON) {
		t.Fatalf("fallback replay=%#v err=%v", replay, err)
	}
}

func TestCanonicalCloneResponsesEnforceIndependentInclusiveBudget(t *testing.T) {
	transactions, service, request := templateCloneIdempotencyFixture(t)
	result, err := service.CloneTemplate(t.Context(), NewActor("actor_clone", nil), request)
	if err != nil {
		t.Fatal(err)
	}
	project, document := result.Project, result.Document
	for name, build := range map[string]func(int) (ResponseRecord, error){
		"success": func(limit int) (ResponseRecord, error) { return canonicalCloneResponse(project, document, limit) },
		"failure": func(limit int) (ResponseRecord, error) {
			return canonicalCloneFailureResponse(ErrNotFound, "req-budget", limit)
		},
	} {
		t.Run(name, func(t *testing.T) {
			unbounded, err := build(DefaultLimits().MaxCreationResponseJSONBytes)
			if err != nil {
				t.Fatal(err)
			}
			if exact, err := build(len(unbounded.JSON)); err != nil || !bytes.Equal(exact.JSON, unbounded.JSON) {
				t.Fatalf("equal budget response=%q err=%v", exact.JSON, err)
			}
			if _, err := build(len(unbounded.JSON) - 1); !errors.Is(err, ErrLimitExceeded) {
				t.Fatalf("above-budget response error=%v", err)
			}
		})
	}
	_ = transactions
}

func TestCloneTemplateMinimumBudgetTerminalizesOversizedSuccessAsExactLimitFailure(t *testing.T) {
	transactions, service, request := templateCloneIdempotencyFixture(t)
	minimum, err := MinimumCreationResponseJSONBytes()
	if err != nil {
		t.Fatal(err)
	}
	service.limits.MaxCreationResponseJSONBytes = minimum
	request.RequestID = "req-budget-reject"
	request.RequestFingerprint, _ = cloneTemplateFingerprint(request)
	projectsBefore := len(transactions.store.projects)
	first, err := service.CloneTemplate(t.Context(), NewActor("actor_clone", nil), request)
	if !errors.Is(err, ErrLimitExceeded) || first.Response.Outcome != ResponseRejected || first.Response.ErrorCode != Code(ErrLimitExceeded) || len(first.Response.JSON) > minimum {
		t.Fatalf("oversized clone error=%v", err)
	}
	if transactions.store.createCalls != 0 || len(transactions.store.projects) != projectsBefore {
		t.Fatalf("oversized response reached writes: documents=%d projects=%d", transactions.store.createCalls, len(transactions.store.projects)-projectsBefore)
	}
	receipt := transactions.store.creationReceipts[creationReceiptTestKey("actor_clone", templateCloneOperationScope, request.IdempotencyKey)]
	if receipt.Status != ReceiptFailed || receipt.ErrorCode != Code(ErrLimitExceeded) || !bytes.Equal(receipt.ResponseJSON, first.Response.JSON) {
		t.Fatalf("oversized success did not terminalize: %#v", receipt)
	}
	replay, replayErr := service.CloneTemplate(t.Context(), NewActor("actor_clone", nil), request)
	if !errors.Is(replayErr, ErrLimitExceeded) || !replay.Replay || !bytes.Equal(replay.Response.JSON, first.Response.JSON) {
		t.Fatalf("limit failure replay=%#v err=%v", replay, replayErr)
	}
}

func TestCloneTemplateMaximumLegalResponseReplaysExactBytes(t *testing.T) {
	_, measuringService, measuringRequest := templateCloneIdempotencyFixture(t)
	measured, err := measuringService.CloneTemplate(t.Context(), NewActor("actor_clone", nil), measuringRequest)
	if err != nil {
		t.Fatal(err)
	}
	_, service, request := templateCloneIdempotencyFixture(t)
	service.limits.MaxCreationResponseJSONBytes = len(measured.Response.JSON)
	first, err := service.CloneTemplate(t.Context(), NewActor("actor_clone", nil), request)
	if err != nil || len(first.Response.JSON) != service.limits.MaxCreationResponseJSONBytes {
		t.Fatalf("maximum legal response bytes=%d limit=%d err=%v", len(first.Response.JSON), service.limits.MaxCreationResponseJSONBytes, err)
	}
	replay, err := service.CloneTemplate(t.Context(), NewActor("actor_clone", nil), request)
	if err != nil || !replay.Replay || !bytes.Equal(replay.Response.JSON, first.Response.JSON) {
		t.Fatalf("maximum legal replay=%#v err=%v", replay, err)
	}
}

func templateCloneIdempotencyFixture(t *testing.T) (*serviceTransactionsFake, *Service, CloneTemplateRequest) {
	t.Helper()
	transactions := newServiceTransactionsFake()
	document := builder.FixtureDocument()
	payload, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 7, 17, 0, 0, 0, 0, time.UTC)
	version := uint64(1)
	template := TemplateSummary{ID: "btpl_idempotent", TemplatePackageID: document.TemplatePackageID, TemplatePackageVersion: document.TemplatePackageVersion, Kind: TemplateOfficial, Name: "Idempotent", Slug: "idempotent", Status: TemplatePublished, CurrentVersionNumber: &version, CreatedAt: now, UpdatedAt: now}
	storedVersion := StoredTemplateVersion{Template: template, ID: "btplv_idempotent", TemplateID: template.ID, TemplatePackageVersion: document.TemplatePackageVersion, VersionNumber: version, SchemaVersion: document.SchemaVersion, DocumentJSON: payload, ContentSHA256: snapshotSHAForTest(payload), CreatedAt: now}
	transactions.read.templates[serviceTemplateKey(template.ID, version)] = storedVersion
	transactions.store.templateVersions[serviceTemplateKey(template.ID, version)] = storedVersion
	request := CloneTemplateRequest{
		TemplateID: "btpl_idempotent", TemplateVersion: &version,
		ProjectName: "Clone", ProjectDescription: "exact",
		StackJSON: json.RawMessage(`{"runtime":"vue"}`), FeaturesJSON: json.RawMessage(`{}`), VariablesJSON: json.RawMessage(`{}`), ProjectStatus: "draft",
		IdempotencyKey: "clone-key-1",
	}
	request.RequestFingerprint, _ = cloneTemplateFingerprint(request)
	ids := &recordingIDGenerator{values: []string{"bcrec_one", "bcrec_token", "project_clone", "bdoc_clone", "bpage_clone", "bnode_clone_1", "bnode_clone_2", "bnode_clone_3", "bnode_clone_4", "bcrec_replay", "bcrec_replay_token"}}
	service := mustService(t, transactions, ids, DefaultLimits())
	return transactions, service, request
}
