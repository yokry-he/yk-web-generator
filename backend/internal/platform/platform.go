// Package platform 封装私有化部署平台的账号、角色、权限、会话和审计领域逻辑。
//
// 当前实现仍是内存版服务，用于本地开发和控制台雏形验证；它刻意保留了清晰的领域边界，
// 后续切换到 MySQL 持久化时，HTTP 层只需要替换服务内部的存储实现，而不需要重写路由契约。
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

// LoginRequest 是登录接口的请求体。
//
// Email 会统一做 trim 和小写归一化，避免同一账号因为大小写产生多份身份。
// Password 仅在登录校验过程中使用，不应写入日志、审计详情或 API 响应。
type LoginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

// Permission 表示一个稳定的后端授权点。
//
// Code 是系统真正依赖的权限编码，例如 templates.read 或 deployments.run。
// Label 和 Description 面向管理界面展示，Scope 用于把权限按业务域分组。
type Permission struct {
	ID          string `json:"id"`
	Code        string `json:"code"`
	Label       string `json:"label"`
	Description string `json:"description"`
	Scope       string `json:"scope"`
}

// Role 是一组权限编码的集合。
//
// 角色负责把“人”和“权限点”解耦：用户只绑定一个角色，接口授权只检查权限码。
// 这样后续增加自定义角色时，不需要改变业务路由里的权限声明。
type Role struct {
	ID              string   `json:"id"`
	Name            string   `json:"name"`
	Label           string   `json:"label"`
	Description     string   `json:"description"`
	PermissionCodes []string `json:"permissionCodes"`
}

// User 是平台控制台账号，不代表生成出来的客户项目账号。
//
// 平台账号只用于访问 YK Web Generator 的私有化管理界面；生成项目如果启用登录/RBAC，
// 应拥有独立的用户表和会话体系，避免客户应用身份与平台操作员身份混用。
type User struct {
	ID          string     `json:"id"`
	Email       string     `json:"email"`
	DisplayName string     `json:"displayName"`
	RoleID      string     `json:"roleId"`
	Status      string     `json:"status"`
	LastLoginAt *time.Time `json:"lastLoginAt,omitempty"`
	CreatedAt   time.Time  `json:"createdAt"`
}

// Session 是一次平台登录后的服务端会话快照。
//
// 当前内存实现会把 Token 返回给前端；正式方案中应改为服务端保存 token hash，
// 浏览器只持有 HttpOnly Cookie，避免把会话 secret 暴露给 localStorage 或业务脚本。
type Session struct {
	Token       string       `json:"token"`
	User        User         `json:"user"`
	Role        Role         `json:"role"`
	Permissions []Permission `json:"permissions"`
	ExpiresAt   time.Time    `json:"expiresAt"`
}

// AuditEvent 记录安全和治理相关操作。
//
// 审计事件使用 action/resource/outcome 三段式表达，便于后续按用户、资源类型、
// 操作结果或时间范围检索，也便于私有化部署客户做合规留痕。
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

// Service 聚合平台身份域的状态和操作。
//
// 所有 map 都由同一把互斥锁保护，保证本地开发时并发请求不会读写冲突。
// 这个类型同时承担“领域服务”和“内存仓储”的角色；生产化时建议拆出 UserRepository、
// RoleRepository、SessionRepository 和 AuditRepository。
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

// ConfigFromEnv 从环境变量创建平台配置。
//
// 这里不直接读取 os.Getenv，而是接收函数参数，方便测试注入固定值。
func ConfigFromEnv(getenv func(string) string) Config {
	return normalizeConfig(Config{
		AdminEmail:    getenv("PLATFORM_ADMIN_EMAIL"),
		AdminName:     getenv("PLATFORM_ADMIN_NAME"),
		AdminPassword: getenv("PLATFORM_ADMIN_PASSWORD"),
	})
}

// NewService 创建平台服务，并写入一个 bootstrap 管理员。
//
// bootstrap 管理员来自环境变量，主要用于首次进入私有化部署控制台。默认密码只适合本地开发，
// 私有化演示或生产部署必须设置 PLATFORM_ADMIN_PASSWORD。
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

// DefaultPermissions 返回内置权限点目录。
//
// 权限码是后端授权契约的一部分，新增或改名都应谨慎；前端只使用它们做可见性优化，
// 不能把前端隐藏当成真正的安全边界。
func DefaultPermissions() []Permission {
	return []Permission{
		{ID: "perm-templates-read", Code: "templates.read", Label: "Read templates", Description: "View template families, templates, versions, and quality checks.", Scope: "templates"},
		{ID: "perm-templates-write", Code: "templates.write", Label: "Write templates", Description: "Create or update template assets and versions.", Scope: "templates"},
		{ID: "perm-templates-publish", Code: "templates.publish", Label: "Publish templates", Description: "Release templates after quality gates pass.", Scope: "templates"},
		{ID: "perm-industry-packs-manage", Code: "industry_packs.manage", Label: "Manage industry packs", Description: "Maintain industry defaults, variables, and sections.", Scope: "templates"},
		{ID: "perm-themes-manage", Code: "themes.manage", Label: "Manage themes", Description: "Maintain design token themes.", Scope: "themes"},
		{ID: "perm-theme-read", Code: "theme.read", Label: "Read themes", Description: "List and view built-in, public, and owned design token themes.", Scope: "themes"},
		{ID: "perm-theme-write", Code: "theme.write", Label: "Write themes", Description: "Create, clone, update, and delete owned design token themes.", Scope: "themes"},
		{ID: "perm-presets-manage", Code: "presets.manage", Label: "Manage presets", Description: "Maintain feature presets and compatibility rules.", Scope: "presets"},
		{ID: "perm-projects-generate", Code: "projects.generate", Label: "Generate projects", Description: "Generate, package, and write project blueprints.", Scope: "projects"},
		{ID: "perm-projects-preview", Code: "projects.preview", Label: "Preview projects", Description: "Start and inspect preview sessions.", Scope: "projects"},
		{ID: "perm-deployments-run", Code: "deployments.run", Label: "Run deployments", Description: "Deploy generated projects to approved targets.", Scope: "deployments"},
		{ID: "perm-deploy-targets-manage", Code: "deploy_targets.manage", Label: "Manage deploy targets", Description: "Create and update local or SSH deployment targets.", Scope: "deployments"},
		{ID: "perm-users-manage", Code: "users.manage", Label: "Manage users", Description: "Manage platform accounts and roles.", Scope: "settings"},
		{ID: "perm-roles-manage", Code: "roles.manage", Label: "Manage roles", Description: "Manage role permission assignments.", Scope: "settings"},
		{ID: "perm-settings-manage", Code: "settings.manage", Label: "Manage settings", Description: "Change private deployment settings.", Scope: "settings"},
		{ID: "perm-audit-read", Code: "audit.read", Label: "Read audit events", Description: "View security and governance audit events.", Scope: "audit"},
		{ID: "perm-builder-read", Code: "builder.read", Label: "Read Builder documents", Description: "View Builder documents, versions, and templates allowed for the current account.", Scope: "builder"},
		{ID: "perm-builder-edit", Code: "builder.edit", Label: "Edit Builder documents", Description: "Create and edit Builder documents, versions, and personal templates.", Scope: "builder"},
		{ID: "perm-builder-templates-manage", Code: "builder.templates.manage", Label: "Manage Builder templates", Description: "Manage official Builder template lifecycle operations.", Scope: "builder"},
	}
}

// DefaultRoles 返回内置角色。
//
// platform-admin 拥有全部权限；其他角色按常见工作分工收敛权限，减少私有化客户
// 初次启用权限管理时的配置成本。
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
			PermissionCodes: []string{"templates.read", "templates.write", "templates.publish", "industry_packs.manage", "themes.manage", "theme.read", "presets.manage", "projects.generate", "audit.read", "builder.read", "builder.edit", "builder.templates.manage"},
		},
		{
			ID:              "deployment-operator",
			Name:            "Deployment Operator",
			Label:           "Deployment Operator",
			Description:     "Runs previews and deployments against approved local or SSH targets.",
			PermissionCodes: []string{"templates.read", "theme.read", "projects.generate", "projects.preview", "deployments.run", "deploy_targets.manage", "audit.read", "builder.read"},
		},
		{
			ID:              "generator-operator",
			Name:            "Generator Operator",
			Label:           "Generator Operator",
			Description:     "Generates and packages projects from published templates.",
			PermissionCodes: []string{"templates.read", "theme.read", "projects.generate", "builder.read", "builder.edit"},
		},
		{
			ID:              "basic-creator",
			Name:            "Basic Creator",
			Label:           "Basic Creator",
			Description:     "Creates and edits owned projects and personal templates without administrative access.",
			PermissionCodes: []string{"templates.read", "theme.read", "theme.write", "projects.generate", "builder.read", "builder.edit"},
		},
	}
}

// Login 校验账号密码并创建会话。
//
// 失败时写入 auth.login 审计事件，但返回统一的 ErrInvalidCredentials，
// 避免通过错误信息泄露邮箱是否存在或账号是否被禁用。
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

// Authenticate 根据会话令牌恢复当前登录态。
//
// 过期会话会被立即删除，调用方只关心“是否有效”，不需要知道失败细节。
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

// Logout 注销会话并写入审计。
//
// 即使令牌不存在也不会返回错误给 HTTP 层，登出接口保持幂等更利于前端清理本地状态。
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

// RecordAudit 由 HTTP handler 在业务动作完成后调用。
//
// actor 来自已认证会话，detail 只放非敏感上下文，例如模板 ID、部署目标、错误摘要。
func (service *Service) RecordAudit(actor User, action string, resourceType string, resourceID string, outcome string, detail map[string]string) AuditEvent {
	service.mu.Lock()
	defer service.mu.Unlock()

	return service.recordAuditLocked(actor.ID, actor.Email, action, resourceType, resourceID, outcome, detail)
}

// RecordActorAudit records an already authenticated application actor when the
// caller intentionally does not retain a platform User value. It accepts no
// token or request object, keeping session secrets outside the audit boundary.
func (service *Service) RecordActorAudit(actorID string, action string, resourceType string, resourceID string, outcome string, detail map[string]string) AuditEvent {
	return service.RecordActorAuditAt(actorID, action, resourceType, resourceID, outcome, detail, service.clock())
}

// RecordActorAuditAt preserves the occurrence time supplied by an application
// boundary instead of replacing it with adapter ingestion time.
func (service *Service) RecordActorAuditAt(actorID string, action string, resourceType string, resourceID string, outcome string, detail map[string]string, occurredAt time.Time) AuditEvent {
	service.mu.Lock()
	defer service.mu.Unlock()

	return service.recordAuditAtLocked(actorID, "", action, resourceType, resourceID, outcome, detail, occurredAt)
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

// HasPermission 在会话快照内检查权限码。
//
// 这里做线性扫描足够支撑当前内置权限数量；如果未来权限点明显增多，可以在 Session 中
// 增加 map 索引，但对外契约仍然保持权限码检查。
func (session Session) HasPermission(code string) bool {
	for _, permission := range session.Permissions {
		if permission.Code == code {
			return true
		}
	}
	return false
}

// permissionsForRoleLocked 根据角色 ID 解析完整权限对象。
//
// 调用方必须已经持有 service.mu；函数名中的 Locked 用来提醒维护者不要在这里再次加锁。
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

// recordAuditLocked 写入一条审计事件，并把最近事件放在切片头部。
//
// 内存版只保留最近 200 条，避免本地开发长时间运行时无限增长；持久化版本应写入 MySQL，
// 并通过 API 分页查询。
func (service *Service) recordAuditLocked(actorID string, actorEmail string, action string, resourceType string, resourceID string, outcome string, detail map[string]string) AuditEvent {
	return service.recordAuditAtLocked(actorID, actorEmail, action, resourceType, resourceID, outcome, detail, service.clock())
}

func (service *Service) recordAuditAtLocked(actorID string, actorEmail string, action string, resourceType string, resourceID string, outcome string, detail map[string]string, occurredAt time.Time) AuditEvent {
	if occurredAt.IsZero() {
		occurredAt = service.clock()
	}
	occurredAt = occurredAt.UTC()
	service.auditSequence++
	event := AuditEvent{
		ID:           "audit-" + occurredAt.Format("20060102150405") + "-" + strconv.Itoa(service.auditSequence),
		ActorID:      actorID,
		ActorEmail:   actorEmail,
		Action:       action,
		ResourceType: resourceType,
		ResourceID:   resourceID,
		Outcome:      outcome,
		Detail:       copyStringMap(detail),
		CreatedAt:    occurredAt,
	}
	service.auditEvents = append([]AuditEvent{event}, service.auditEvents...)
	if len(service.auditEvents) > 200 {
		service.auditEvents = service.auditEvents[:200]
	}
	return event
}

// normalizeConfig 统一配置默认值。
//
// 默认管理员账号让本地开发可以开箱即用；正式私有化部署必须通过环境变量覆盖密码。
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

// normalizeEmail 把邮箱归一化为小写且去掉首尾空白。
func normalizeEmail(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

// sameSecret 使用常量时间比较，避免简单的早停比较暴露密码前缀匹配信息。
//
// 当前版本仍是明文配置密码对比；正式版本应先读取 password_hash，再用 Argon2id 或 bcrypt 校验。
func sameSecret(input string, expected string) bool {
	return subtle.ConstantTimeCompare([]byte(input), []byte(expected)) == 1
}

// randomToken 生成 32 字节随机会话令牌并编码成十六进制字符串。
func randomToken() (string, error) {
	bytes := make([]byte, 32)
	if _, err := rand.Read(bytes); err != nil {
		return "", err
	}
	return hex.EncodeToString(bytes), nil
}

// orDefault 返回去空白后的值；值为空时使用默认值。
func orDefault(value string, fallback string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return fallback
	}
	return value
}

// copyStringMap 复制审计详情，防止调用方后续修改 map 影响已记录的审计事件。
func copyStringMap(value map[string]string) map[string]string {
	result := map[string]string{}
	for key, item := range value {
		result[key] = item
	}
	return result
}
