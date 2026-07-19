package platform

import (
	"reflect"
	"testing"
	"time"
)

func TestDefaultCatalogProvidesCommercialPermissions(t *testing.T) {
	permissions := DefaultPermissions()
	roles := DefaultRoles()

	for _, code := range []string{
		"templates.write",
		"projects.generate",
		"deployments.run",
		"settings.manage",
		"audit.read",
	} {
		if !hasPermission(permissions, code) {
			t.Fatalf("expected permission %q", code)
		}
	}

	admin := findRole(roles, "platform-admin")
	if admin.ID == "" {
		t.Fatal("expected platform-admin role")
	}
	if len(admin.PermissionCodes) != len(permissions) {
		t.Fatalf("expected admin to include all permissions, got %+v", admin.PermissionCodes)
	}
}

func TestDefaultCatalogAssignsStableBuilderPermissionsToExistingRoles(t *testing.T) {
	permissions := DefaultPermissions()
	for _, expected := range []Permission{
		{ID: "perm-builder-read", Code: "builder.read"},
		{ID: "perm-builder-edit", Code: "builder.edit"},
		{ID: "perm-builder-templates-manage", Code: "builder.templates.manage"},
	} {
		found := false
		for _, permission := range permissions {
			if permission.ID == expected.ID && permission.Code == expected.Code {
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("missing stable Builder permission %+v", expected)
		}
	}

	roles := DefaultRoles()
	for _, test := range []struct {
		roleID string
		want   []string
		deny   []string
	}{
		{roleID: "platform-admin", want: []string{"builder.read", "builder.edit", "builder.templates.manage"}},
		{roleID: "template-manager", want: []string{"builder.read", "builder.edit", "builder.templates.manage"}},
		{roleID: "generator-operator", want: []string{"builder.read", "builder.edit"}, deny: []string{"builder.templates.manage"}},
		{roleID: "deployment-operator", want: []string{"builder.read"}, deny: []string{"builder.edit", "builder.templates.manage"}},
	} {
		role := findRole(roles, test.roleID)
		if role.ID == "" {
			t.Fatalf("existing role %q was removed", test.roleID)
		}
		for _, code := range test.want {
			if !containsCode(role.PermissionCodes, code) {
				t.Fatalf("role %q missing %q: %v", role.ID, code, role.PermissionCodes)
			}
		}
		for _, code := range test.deny {
			if containsCode(role.PermissionCodes, code) {
				t.Fatalf("role %q unexpectedly has %q: %v", role.ID, code, role.PermissionCodes)
			}
		}
	}
}

func TestDefaultCatalogProvidesBasicCreatorWithoutAdministrativePermissions(t *testing.T) {
	role := findRole(DefaultRoles(), "basic-creator")
	if role.ID == "" {
		t.Fatal("expected stable basic-creator role")
	}
	want := []string{"templates.read", "theme.read", "theme.write", "projects.generate", "builder.read", "builder.edit"}
	if !reflect.DeepEqual(role.PermissionCodes, want) {
		t.Fatalf("basic-creator permissions=%v want=%v", role.PermissionCodes, want)
	}
	for _, denied := range []string{
		"templates.write", "templates.publish", "builder.templates.manage",
		"users.manage", "roles.manage", "settings.manage", "audit.read",
		"deployments.run", "deploy_targets.manage",
	} {
		if containsCode(role.PermissionCodes, denied) {
			t.Errorf("basic-creator unexpectedly includes administrative permission %q", denied)
		}
	}
}

func TestLoginCreatesSessionAndAuditEvent(t *testing.T) {
	service := NewService(Config{
		AdminEmail:    "owner@example.com",
		AdminName:     "Owner",
		AdminPassword: "secret",
		SessionTTL:    time.Hour,
	})

	session, err := service.Login(LoginRequest{
		Email:    "owner@example.com",
		Password: "secret",
	})
	if err != nil {
		t.Fatalf("Login returned error: %v", err)
	}
	if session.Token == "" {
		t.Fatal("expected session token")
	}
	if session.User.Email != "owner@example.com" || session.Role.ID != "platform-admin" {
		t.Fatalf("unexpected session identity: %+v", session)
	}
	if !session.HasPermission("settings.manage") {
		t.Fatalf("expected admin session permission, got %+v", session.Permissions)
	}

	events := service.AuditEvents()
	if len(events) != 1 {
		t.Fatalf("expected one audit event, got %d", len(events))
	}
	if events[0].Action != "auth.login" || events[0].Outcome != "success" {
		t.Fatalf("unexpected login audit event: %+v", events[0])
	}
}

func TestInvalidLoginRecordsAuditFailure(t *testing.T) {
	service := NewService(Config{
		AdminEmail:    "owner@example.com",
		AdminPassword: "secret",
		SessionTTL:    time.Hour,
	})

	_, err := service.Login(LoginRequest{
		Email:    "owner@example.com",
		Password: "wrong",
	})
	if err == nil {
		t.Fatal("expected invalid credentials error")
	}

	events := service.AuditEvents()
	if len(events) != 1 {
		t.Fatalf("expected one audit event, got %d", len(events))
	}
	if events[0].Action != "auth.login" || events[0].Outcome != "failure" {
		t.Fatalf("unexpected failure audit event: %+v", events[0])
	}
}

func TestRecordActorAuditStoresBuilderActorWithoutSessionSecret(t *testing.T) {
	service := NewService(Config{})
	detail := map[string]string{"revision": "3"}
	event := service.RecordActorAudit("usr-external", "builder.document.updated", "builder", "bdoc_1", "success", detail)
	detail["revision"] = "changed"
	if event.ActorID != "usr-external" || event.ActorEmail != "" || event.Detail["revision"] != "3" {
		t.Fatalf("unexpected actor audit event: %+v", event)
	}
	events := service.AuditEvents()
	if len(events) != 1 || events[0].ResourceID != "bdoc_1" || events[0].Detail["revision"] != "3" {
		t.Fatalf("stored actor audit event is invalid: %+v", events)
	}
}

func TestAuthenticateRejectsExpiredSession(t *testing.T) {
	service := NewService(Config{
		AdminEmail:    "owner@example.com",
		AdminPassword: "secret",
		SessionTTL:    time.Nanosecond,
	})

	session, err := service.Login(LoginRequest{
		Email:    "owner@example.com",
		Password: "secret",
	})
	if err != nil {
		t.Fatalf("Login returned error: %v", err)
	}
	time.Sleep(time.Millisecond)

	if _, ok := service.Authenticate(session.Token); ok {
		t.Fatal("expected expired session to be rejected")
	}
}

func hasPermission(permissions []Permission, code string) bool {
	for _, permission := range permissions {
		if permission.Code == code {
			return true
		}
	}
	return false
}

func findRole(roles []Role, id string) Role {
	for _, role := range roles {
		if role.ID == id {
			return role
		}
	}
	return Role{}
}

func containsCode(codes []string, code string) bool {
	for _, candidate := range codes {
		if candidate == code {
			return true
		}
	}
	return false
}
