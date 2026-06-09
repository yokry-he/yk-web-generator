package platform

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

var (
	ErrInvalidCredentials = errors.New("invalid credentials")
	ErrUnauthorized       = errors.New("unauthorized")
	ErrPermissionDenied   = errors.New("permission denied")
)

type Config struct {
	AdminEmail    string
	AdminName     string
	AdminPassword string
	SessionTTL    time.Duration
}

type LoginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type Permission struct {
	ID          string `json:"id"`
	Code        string `json:"code"`
	Label       string `json:"label"`
	Description string `json:"description"`
	Scope       string `json:"scope"`
}

type Role struct {
	ID              string   `json:"id"`
	Name            string   `json:"name"`
	Label           string   `json:"label"`
	Description     string   `json:"description"`
	PermissionCodes []string `json:"permissionCodes"`
}

type User struct {
	ID          string     `json:"id"`
	Email       string     `json:"email"`
	DisplayName string     `json:"displayName"`
	RoleID      string     `json:"roleId"`
	Status      string     `json:"status"`
	LastLoginAt *time.Time `json:"lastLoginAt,omitempty"`
	CreatedAt   time.Time  `json:"createdAt"`
}

type Session struct {
	Token       string       `json:"token"`
	User        User         `json:"user"`
	Role        Role         `json:"role"`
	Permissions []Permission `json:"permissions"`
	ExpiresAt   time.Time    `json:"expiresAt"`
}

type AuditEvent struct {
	ID           string            `json:"id"`
	ActorID      string            `json:"actorId"`
	ActorEmail   string            `json:"actorEmail"`
	Action       string            `json:"action"`
	ResourceType string            `json:"resourceType"`
	ResourceID   string            `json:"resourceId"`
	Outcome      string            `json:"outcome"`
	Detail       map[string]string `json:"detail"`
	CreatedAt    time.Time         `json:"createdAt"`
}

type Service struct {
	mu             sync.Mutex
	config         Config
	users          map[string]User
	roles          map[string]Role
	permissions    map[string]Permission
	sessions       map[string]Session
	auditEvents    []AuditEvent
	clock          func() time.Time
	tokenGenerator func() (string, error)
	auditSequence  int
}

func ConfigFromEnv(getenv func(string) string) Config {
	return normalizeConfig(Config{
		AdminEmail:    getenv("PLATFORM_ADMIN_EMAIL"),
		AdminName:     getenv("PLATFORM_ADMIN_NAME"),
		AdminPassword: getenv("PLATFORM_ADMIN_PASSWORD"),
	})
}

func NewService(config Config) *Service {
	config = normalizeConfig(config)
	now := time.Now().UTC()
	admin := User{
		ID:          "usr-admin",
		Email:       normalizeEmail(config.AdminEmail),
		DisplayName: config.AdminName,
		RoleID:      "platform-admin",
		Status:      "active",
		CreatedAt:   now,
	}

	roles := map[string]Role{}
	for _, role := range DefaultRoles() {
		roles[role.ID] = role
	}
	permissions := map[string]Permission{}
	for _, permission := range DefaultPermissions() {
		permissions[permission.Code] = permission
	}

	return &Service{
		config:         config,
		users:          map[string]User{admin.Email: admin},
		roles:          roles,
		permissions:    permissions,
		sessions:       map[string]Session{},
		auditEvents:    []AuditEvent{},
		clock:          func() time.Time { return time.Now().UTC() },
		tokenGenerator: randomToken,
	}
}

func DefaultPermissions() []Permission {
	return []Permission{
		{ID: "perm-templates-read", Code: "templates.read", Label: "Read templates", Description: "View template families, templates, versions, and quality checks.", Scope: "templates"},
		{ID: "perm-templates-write", Code: "templates.write", Label: "Write templates", Description: "Create or update template assets and versions.", Scope: "templates"},
		{ID: "perm-templates-publish", Code: "templates.publish", Label: "Publish templates", Description: "Release templates after quality gates pass.", Scope: "templates"},
		{ID: "perm-industry-packs-manage", Code: "industry_packs.manage", Label: "Manage industry packs", Description: "Maintain industry defaults, variables, and sections.", Scope: "templates"},
		{ID: "perm-themes-manage", Code: "themes.manage", Label: "Manage themes", Description: "Maintain design token themes.", Scope: "themes"},
		{ID: "perm-presets-manage", Code: "presets.manage", Label: "Manage presets", Description: "Maintain feature presets and compatibility rules.", Scope: "presets"},
		{ID: "perm-projects-generate", Code: "projects.generate", Label: "Generate projects", Description: "Generate, package, and write project blueprints.", Scope: "projects"},
		{ID: "perm-projects-preview", Code: "projects.preview", Label: "Preview projects", Description: "Start and inspect preview sessions.", Scope: "projects"},
		{ID: "perm-deployments-run", Code: "deployments.run", Label: "Run deployments", Description: "Deploy generated projects to approved targets.", Scope: "deployments"},
		{ID: "perm-deploy-targets-manage", Code: "deploy_targets.manage", Label: "Manage deploy targets", Description: "Create and update local or SSH deployment targets.", Scope: "deployments"},
		{ID: "perm-users-manage", Code: "users.manage", Label: "Manage users", Description: "Manage platform accounts and roles.", Scope: "settings"},
		{ID: "perm-roles-manage", Code: "roles.manage", Label: "Manage roles", Description: "Manage role permission assignments.", Scope: "settings"},
		{ID: "perm-settings-manage", Code: "settings.manage", Label: "Manage settings", Description: "Change private deployment settings.", Scope: "settings"},
		{ID: "perm-audit-read", Code: "audit.read", Label: "Read audit events", Description: "View security and governance audit events.", Scope: "audit"},
	}
}

func DefaultRoles() []Role {
	permissions := DefaultPermissions()
	allCodes := make([]string, 0, len(permissions))
	for _, permission := range permissions {
		allCodes = append(allCodes, permission.Code)
	}

	return []Role{
		{
			ID:              "platform-admin",
			Name:            "Platform Administrator",
			Label:           "Platform Administrator",
			Description:     "Full control of platform accounts, templates, generation, deployment, and settings.",
			PermissionCodes: allCodes,
		},
		{
			ID:              "template-manager",
			Name:            "Template Manager",
			Label:           "Template Manager",
			Description:     "Maintains template assets, industry packs, presets, and themes.",
			PermissionCodes: []string{"templates.read", "templates.write", "templates.publish", "industry_packs.manage", "themes.manage", "presets.manage", "projects.generate", "audit.read"},
		},
		{
			ID:              "deployment-operator",
			Name:            "Deployment Operator",
			Label:           "Deployment Operator",
			Description:     "Runs previews and deployments against approved local or SSH targets.",
			PermissionCodes: []string{"templates.read", "projects.generate", "projects.preview", "deployments.run", "deploy_targets.manage", "audit.read"},
		},
		{
			ID:              "generator-operator",
			Name:            "Generator Operator",
			Label:           "Generator Operator",
			Description:     "Generates and packages projects from published templates.",
			PermissionCodes: []string{"templates.read", "projects.generate"},
		},
	}
}

func (service *Service) Login(req LoginRequest) (Session, error) {
	service.mu.Lock()
	defer service.mu.Unlock()

	email := normalizeEmail(req.Email)
	user, ok := service.users[email]
	if !ok || user.Status != "active" || !sameSecret(req.Password, service.config.AdminPassword) {
		service.recordAuditLocked("", email, "auth.login", "session", "-", "failure", map[string]string{
			"reason": "invalid_credentials",
		})
		return Session{}, ErrInvalidCredentials
	}

	token, err := service.tokenGenerator()
	if err != nil {
		return Session{}, err
	}

	now := service.clock()
	user.LastLoginAt = &now
	service.users[email] = user
	session := Session{
		Token:       token,
		User:        user,
		Role:        service.roles[user.RoleID],
		Permissions: service.permissionsForRoleLocked(user.RoleID),
		ExpiresAt:   now.Add(service.config.SessionTTL),
	}
	service.sessions[token] = session
	service.recordAuditLocked(user.ID, user.Email, "auth.login", "session", token, "success", map[string]string{
		"role": user.RoleID,
	})
	return session, nil
}

func (service *Service) Authenticate(token string) (Session, bool) {
	service.mu.Lock()
	defer service.mu.Unlock()

	token = strings.TrimSpace(token)
	if token == "" {
		return Session{}, false
	}
	session, ok := service.sessions[token]
	if !ok {
		return Session{}, false
	}
	if service.clock().After(session.ExpiresAt) {
		delete(service.sessions, token)
		return Session{}, false
	}
	return session, true
}

func (service *Service) Logout(token string) bool {
	service.mu.Lock()
	defer service.mu.Unlock()

	session, ok := service.sessions[token]
	if !ok {
		return false
	}
	delete(service.sessions, token)
	service.recordAuditLocked(session.User.ID, session.User.Email, "auth.logout", "session", token, "success", map[string]string{
		"role": session.User.RoleID,
	})
	return true
}

func (service *Service) RecordAudit(actor User, action string, resourceType string, resourceID string, outcome string, detail map[string]string) AuditEvent {
	service.mu.Lock()
	defer service.mu.Unlock()

	return service.recordAuditLocked(actor.ID, actor.Email, action, resourceType, resourceID, outcome, detail)
}

func (service *Service) Users() []User {
	service.mu.Lock()
	defer service.mu.Unlock()

	users := make([]User, 0, len(service.users))
	for _, user := range service.users {
		users = append(users, user)
	}
	sort.Slice(users, func(left, right int) bool {
		return users[left].Email < users[right].Email
	})
	return users
}

func (service *Service) Roles() []Role {
	service.mu.Lock()
	defer service.mu.Unlock()

	roles := make([]Role, 0, len(service.roles))
	for _, role := range service.roles {
		roles = append(roles, role)
	}
	sort.Slice(roles, func(left, right int) bool {
		return roles[left].ID < roles[right].ID
	})
	return roles
}

func (service *Service) Permissions() []Permission {
	service.mu.Lock()
	defer service.mu.Unlock()

	permissions := make([]Permission, 0, len(service.permissions))
	for _, permission := range service.permissions {
		permissions = append(permissions, permission)
	}
	sort.Slice(permissions, func(left, right int) bool {
		return permissions[left].Code < permissions[right].Code
	})
	return permissions
}

func (service *Service) AuditEvents() []AuditEvent {
	service.mu.Lock()
	defer service.mu.Unlock()

	events := append([]AuditEvent(nil), service.auditEvents...)
	return events
}

func (session Session) HasPermission(code string) bool {
	for _, permission := range session.Permissions {
		if permission.Code == code {
			return true
		}
	}
	return false
}

func (service *Service) permissionsForRoleLocked(roleID string) []Permission {
	role, ok := service.roles[roleID]
	if !ok {
		return []Permission{}
	}
	permissions := make([]Permission, 0, len(role.PermissionCodes))
	for _, code := range role.PermissionCodes {
		if permission, ok := service.permissions[code]; ok {
			permissions = append(permissions, permission)
		}
	}
	return permissions
}

func (service *Service) recordAuditLocked(actorID string, actorEmail string, action string, resourceType string, resourceID string, outcome string, detail map[string]string) AuditEvent {
	service.auditSequence++
	event := AuditEvent{
		ID:           "audit-" + service.clock().Format("20060102150405") + "-" + strconv.Itoa(service.auditSequence),
		ActorID:      actorID,
		ActorEmail:   actorEmail,
		Action:       action,
		ResourceType: resourceType,
		ResourceID:   resourceID,
		Outcome:      outcome,
		Detail:       copyStringMap(detail),
		CreatedAt:    service.clock(),
	}
	service.auditEvents = append([]AuditEvent{event}, service.auditEvents...)
	if len(service.auditEvents) > 200 {
		service.auditEvents = service.auditEvents[:200]
	}
	return event
}

func normalizeConfig(config Config) Config {
	config.AdminEmail = normalizeEmail(orDefault(config.AdminEmail, "admin@example.local"))
	config.AdminName = strings.TrimSpace(orDefault(config.AdminName, "Platform Admin"))
	if config.AdminPassword == "" {
		config.AdminPassword = "admin123"
	}
	if config.SessionTTL <= 0 {
		config.SessionTTL = 12 * time.Hour
	}
	return config
}

func normalizeEmail(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

func sameSecret(input string, expected string) bool {
	return subtle.ConstantTimeCompare([]byte(input), []byte(expected)) == 1
}

func randomToken() (string, error) {
	bytes := make([]byte, 32)
	if _, err := rand.Read(bytes); err != nil {
		return "", err
	}
	return hex.EncodeToString(bytes), nil
}

func orDefault(value string, fallback string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return fallback
	}
	return value
}

func copyStringMap(value map[string]string) map[string]string {
	result := map[string]string{}
	for key, item := range value {
		result[key] = item
	}
	return result
}
