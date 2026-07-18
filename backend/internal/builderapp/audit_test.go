package builderapp

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"

	"yk-web-generator/backend/internal/builder"
)

type recordingAuditSink struct {
	events []AuditEvent
	err    error
}

func (sink *recordingAuditSink) Record(_ context.Context, event AuditEvent) error {
	sink.events = append(sink.events, event.Clone())
	return sink.err
}

func assertAuditEvent(t *testing.T, sink *recordingAuditSink, count int, action, target string) {
	t.Helper()
	if len(sink.events) != count {
		t.Fatalf("audit count=%d want=%d events=%#v", len(sink.events), count, sink.events)
	}
	event := sink.events[count-1]
	if event.Action != action || event.TargetID != target || event.ActorID == "" || event.OccurredAt.IsZero() {
		t.Fatalf("audit event=%#v", event)
	}
	wantOutcome := AuditOutcomeSuccess
	if action == "builder.conflict" {
		wantOutcome = AuditOutcomeRejected
	}
	if event.Outcome != wantOutcome {
		t.Fatalf("audit outcome=%q want=%q event=%#v", event.Outcome, wantOutcome, event)
	}
	for key, value := range event.Metadata {
		joined := strings.ToLower(key + "=" + value)
		if strings.Contains(joined, "token") || strings.Contains(joined, "password") || strings.Contains(joined, "authorization") || strings.Contains(joined, "command") || strings.EqualFold(key, "idempotencyKey") {
			t.Fatalf("audit metadata contains sensitive request material: %q", joined)
		}
	}
}

func TestAuditDeliveryFailureIsObservableWithoutReversingCommittedMutation(t *testing.T) {
	transactions := newServiceTransactionsFake()
	transactions.store.projects["project-audit"] = StoredProject{ID: "project-audit", CreatedBy: "actor-audit"}
	service := mustService(t, transactions, &recordingIDGenerator{values: []string{"bdoc_audit"}}, DefaultLimits())
	auditFailure := errors.New("audit backend unavailable")
	sink := &recordingAuditSink{err: auditFailure}
	service.audit = sink
	var logs bytes.Buffer
	originalLogger := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(originalLogger) })
	document := fixtureDocumentForAudit()
	result, err := service.CreateDocument(t.Context(), NewActor("actor-audit", nil), CreateDocumentRequest{ProjectID: "project-audit", TemplatePackageID: "personal-site", TemplatePackageVersion: testTemplatePackageVersion, InitialDocument: &document})
	if err != nil || result.Document.ID != "bdoc_audit" {
		t.Fatalf("audit failure reversed committed result=%#v err=%v", result, err)
	}
	if _, committed := transactions.store.documents["bdoc_audit"]; !committed {
		t.Fatal("test requires the mutation to be committed before required audit failure")
	}
	logText := logs.String()
	if !strings.Contains(logText, "builder audit delivery failed") || !strings.Contains(logText, "builder.document.created") || !strings.Contains(logText, "bdoc_audit") || !strings.Contains(logText, "audit_sink_unavailable") {
		t.Fatalf("missing sanitized audit failure log: %q", logText)
	}
	if strings.Contains(logText, auditFailure.Error()) {
		t.Fatalf("audit failure log exposed sink details: %q", logText)
	}
}

func TestCommandRevisionConflictsEmitStableNonSensitiveAudit(t *testing.T) {
	for _, test := range []struct {
		name   string
		mutate func(*CommandBatch)
		is     error
	}{
		{name: "document", mutate: func(batch *CommandBatch) {
			batch.PageID, batch.BasePageRevision = "", nil
			batch.BaseRevision = 0
			batch.Commands = []builder.Command{{Type: builder.CommandApplyTheme, ThemeID: "personal-dark"}}
		}, is: ErrDocumentConflict},
		{name: "page", mutate: func(batch *CommandBatch) { revision := uint64(0); batch.BasePageRevision = &revision }, is: ErrPageConflict},
	} {
		t.Run(test.name, func(t *testing.T) {
			fixture := newIdempotencyFixture(t)
			sink := &recordingAuditSink{}
			fixture.service.audit = sink
			batch := fixture.batch("conflict-audit")
			test.mutate(&batch)
			_, err := fixture.apply(t, batch)
			if !errors.Is(err, test.is) {
				t.Fatalf("conflict error=%v", err)
			}
			assertAuditEvent(t, sink, 1, "builder.conflict", fixture.documentID)
			if sink.events[0].Metadata["errorCode"] != Code(test.is) {
				t.Fatalf("conflict metadata=%v", sink.events[0].Metadata)
			}
		})
	}
}

func fixtureDocumentForAudit() builder.Document {
	return builder.FixtureDocument()
}
