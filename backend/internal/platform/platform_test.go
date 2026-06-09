package platform

import (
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
