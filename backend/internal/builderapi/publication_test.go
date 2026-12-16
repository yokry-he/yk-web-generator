package builderapi

import (
	"errors"
	"net/http"
	"reflect"
	"testing"

	"yk-web-generator/backend/internal/builderapp"
)

const publicationPath = "/api/builder/documents/bdoc_api/publication"

func TestPublicationRouteRequiresReadOrEditPermission(t *testing.T) {
	service := newFakeService()
	for _, tc := range []struct {
		method     string
		permission string
		status     int
	}{
		{http.MethodGet, readPermission, http.StatusOK},
		{http.MethodGet, "", http.StatusForbidden},
		{http.MethodPut, readPermission, http.StatusForbidden},
	} {
		response := perform(newTestHandler(t, service, tc.permission), tc.method, publicationPath, "", authorizedHeaders())
		if response.Code != tc.status {
			t.Fatalf("%s %q: status %d body %s", tc.method, tc.permission, response.Code, response.Body.String())
		}
		if tc.status == http.StatusOK && response.Body.String() != `{"publication":null}` {
			t.Fatalf("unpublished response %s", response.Body.String())
		}
	}
	assertError(t, perform(newTestHandler(t, service, editPermission), http.MethodPut, publicationPath, "", nil), http.StatusUnauthorized, "unauthorized")
}

func TestPublicationRouteRejectsIncompletePrecondition(t *testing.T) {
	service := newFakeService()
	for _, body := range []string{`{"versionId":"v1"}`, `{"versionId":"v1","expectedVersionId":null}`, `{"versionId":"v1","expectedVersionId":"../bad"}`, `{"versionId":"","expectedVersionId":""}`} {
		response := perform(newTestHandler(t, service, editPermission), http.MethodPut, publicationPath, body, authorizedHeaders())
		if response.Code != http.StatusBadRequest || len(service.calls) != 0 {
			t.Fatalf("body %s: status=%d service calls=%v", body, response.Code, service.calls)
		}
	}
}

func TestPublicationRouteReturnsVersionAndRelaysConflict(t *testing.T) {
	service := newFakeService()
	handler := newTestHandler(t, service, readPermission, editPermission)
	for _, expected := range []string{"", "older"} {
		response := perform(handler, http.MethodPut, publicationPath, `{"versionId":"v2","expectedVersionId":"`+expected+`"}`, authorizedHeaders())
		if response.Code != http.StatusOK || response.Body.String() != `{"publication":{"versionId":"v2","versionNumber":2}}` || !reflect.DeepEqual(service.publicationInput, []string{"bdoc_api", "v2", expected}) {
			t.Fatalf("status=%d body=%s input=%v", response.Code, response.Body.String(), service.publicationInput)
		}
	}
	service.publication = &builderapp.Publication{VersionID: "v2", VersionNumber: 2}
	response := perform(handler, http.MethodGet, publicationPath, "", authorizedHeaders())
	if response.Code != http.StatusOK || response.Body.String() != `{"publication":{"versionId":"v2","versionNumber":2}}` {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
	service.errByCall["publishVersion"] = builderapp.ErrPublicationConflict
	assertError(t, perform(handler, http.MethodPut, publicationPath, `{"versionId":"v1","expectedVersionId":""}`, authorizedHeaders()), http.StatusConflict, "publication_conflict")
}

func TestPublishWaitsForVisitorRuntime(t *testing.T) {
	service := newFakeService()
	handler := newTestHandler(t, service, editPermission).(*Handler)
	handler.preparePublication = func() error { return errors.New("runtime missing") }
	response := perform(handler, http.MethodPut, publicationPath, `{"versionId":"v1","expectedVersionId":""}`, authorizedHeaders())
	assertError(t, response, http.StatusServiceUnavailable, "visitor_runtime_unavailable")
	if len(service.calls) != 0 {
		t.Fatal("运行时缺失时仍然修改了发布指针")
	}
}
