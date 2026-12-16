package builderapp

import (
	"context"
	"errors"
	"reflect"
	"testing"
)

type externalCodedError struct{}

func (externalCodedError) Error() string { return "external" }
func (externalCodedError) Code() string  { return "not_found" }

func TestCodeRejectsExternalCodedErrors(t *testing.T) {
	if got := Code(externalCodedError{}); got != "internal_error" {
		t.Fatalf("Code(external coded error) = %q", got)
	}
	if got := Code(errors.Join(errors.New("context"), externalCodedError{})); got != "internal_error" {
		t.Fatalf("Code(wrapped external coded error) = %q", got)
	}
}

type readStoreFake struct{}

func (readStoreFake) GetProject(context.Context, string) (StoredProject, error) {
	return StoredProject{}, nil
}
func (readStoreFake) GetDocument(context.Context, string) (StoredDocument, error) {
	return StoredDocument{}, nil
}
func (readStoreFake) GetDocumentProject(context.Context, string) (DocumentProjectAccess, error) {
	return DocumentProjectAccess{}, nil
}
func (readStoreFake) ListVersions(context.Context, string, PageRequest) ([]VersionSummary, error) {
	return nil, nil
}
func (readStoreFake) GetVersion(context.Context, string, string) (StoredVersion, error) {
	return StoredVersion{}, nil
}
func (readStoreFake) GetPublication(context.Context, string) (Publication, error) {
	return Publication{}, ErrNotFound
}
func (readStoreFake) ListTemplates(context.Context, TemplateFilter) ([]TemplateSummary, error) {
	return nil, nil
}
func (readStoreFake) GetTemplateVersion(context.Context, string, *uint64) (StoredTemplateVersion, error) {
	return StoredTemplateVersion{}, nil
}

var _ ReadStore = readStoreFake{}

func TestReadStoreMethodSetContainsOnlyPureReads(t *testing.T) {
	typeOfReadStore := reflect.TypeOf((*ReadStore)(nil)).Elem()
	want := []string{"GetDocument", "GetDocumentProject", "GetProject", "GetPublication", "GetTemplateVersion", "GetVersion", "ListSiteProjects", "ListTemplates", "ListVersions"}
	got := make([]string, typeOfReadStore.NumMethod())
	for index := range got {
		got[index] = typeOfReadStore.Method(index).Name
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("ReadStore methods = %v, want pure reads %v", got, want)
	}
	for _, forbidden := range []string{"CreateProject", "CreateDocument", "SaveDocument", "ReserveReceipt", "LockReceipt", "CompleteReceipt", "CreateVersion", "SetPublication", "CreateTemplateVersion", "DeleteExpiredReceipts"} {
		if _, exists := typeOfReadStore.MethodByName(forbidden); exists {
			t.Fatalf("ReadStore exposes mutating/locking method %s", forbidden)
		}
	}
}

func TestApplicationEnumsValidateOnlyDeclaredValues(t *testing.T) {
	tests := []struct {
		name    string
		valid   []interface{ Valid() bool }
		invalid interface{ Valid() bool }
	}{
		{"document status", []interface{ Valid() bool }{DocumentDraft, DocumentArchived}, DocumentStatus("unknown")},
		{"template kind", []interface{ Valid() bool }{TemplateOfficial, TemplatePersonal}, TemplateKind("unknown")},
		{"template status", []interface{ Valid() bool }{TemplateDraft, TemplatePublished, TemplateArchived}, TemplateStatus("unknown")},
		{"receipt status", []interface{ Valid() bool }{ReceiptProcessing, ReceiptCompleted, ReceiptFailed}, ReceiptStatus("unknown")},
		{"response outcome", []interface{ Valid() bool }{ResponseSucceeded, ResponseRejected, ResponseFailed}, ResponseOutcome("unknown")},
		{"reservation disposition", []interface{ Valid() bool }{ReceiptReserved, ReceiptReplay, ReceiptBusy}, ReceiptReservationDisposition("unknown")},
		{"page write mode", []interface{ Valid() bool }{PageWriteNone, PageWriteChanged, PageWriteReplaceAll}, PageWriteMode(99)},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			for _, value := range test.valid {
				if !value.Valid() {
					t.Fatalf("declared value is invalid: %v", value)
				}
			}
			if test.invalid.Valid() {
				t.Fatalf("unknown value is valid: %v", test.invalid)
			}
		})
	}
}

func (readStoreFake) ListSiteProjects(context.Context, string, PageRequest) ([]SiteProject, error) {
	return nil, ErrInvalidArgument
}
