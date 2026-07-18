package authn

import (
	"context"
	"time"
)

// ApplicationActor is the single authenticated identity made available to
// application HTTP handlers. It deliberately contains neither the session
// cookie nor the CSRF secret.
type ApplicationActor struct {
	UserID      string       `json:"-"`
	SessionID   string       `json:"-"`
	Role        RoleSnapshot `json:"-"`
	permissions map[string]struct{}
}

// NewApplicationActor is a trusted backend constructor for values already
// validated by authentication repositories. HTTP input must never call it.
func NewApplicationActor(userID, sessionID string, role RoleSnapshot, permissions []PermissionSnapshot) ApplicationActor {
	actor := ApplicationActor{UserID: userID, SessionID: sessionID, Role: role, permissions: make(map[string]struct{}, len(permissions))}
	for _, permission := range permissions {
		if permission.Code != "" {
			actor.permissions[permission.Code] = struct{}{}
		}
	}
	return actor
}

func (actor ApplicationActor) HasPermission(permission string) bool {
	_, ok := actor.permissions[permission]
	return ok
}

func (actor ApplicationActor) PermissionCodes() []string {
	result := make([]string, 0, len(actor.permissions))
	for permission := range actor.permissions {
		result = append(result, permission)
	}
	return result
}

func (actor ApplicationActor) clone() ApplicationActor {
	permissions := make([]PermissionSnapshot, 0, len(actor.permissions))
	for code := range actor.permissions {
		permissions = append(permissions, PermissionSnapshot{Code: code})
	}
	return NewApplicationActor(actor.UserID, actor.SessionID, actor.Role, permissions)
}

type applicationActorContextKey struct{}

// ContextWithApplicationActor is a trusted backend boundary. Only verified
// middleware may call it; no HTTP header, query or body value maps to this key.
func ContextWithApplicationActor(ctx context.Context, actor ApplicationActor) context.Context {
	return context.WithValue(ctx, applicationActorContextKey{}, actor.clone())
}

func ApplicationActorFromContext(ctx context.Context) (ApplicationActor, bool) {
	actor, ok := ctx.Value(applicationActorContextKey{}).(ApplicationActor)
	if !ok || actor.UserID == "" || actor.SessionID == "" {
		return ApplicationActor{}, false
	}
	return actor.clone(), true
}

type AuthorizedApplicationRequest struct {
	Actor     ApplicationActor `json:"-"`
	ExpiresAt time.Time        `json:"-"`
}
