# Unified Authentication and Login Branding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build mandatory platform authentication with password, email/SMS OTP, Google/GitHub OAuth, secure cookie sessions, a standalone branded login page, and administrator-managed login assets.

**Architecture:** The Go service is the only authentication authority and stores identities, one-time challenges, sessions, and versioned branding in MySQL. The Vue application restores one safe session snapshot before routing and treats every non-whitelisted route as protected. Authentication providers and media processing live behind narrow interfaces so development adapters and production services can be selected through environment configuration.

**Tech Stack:** Go 1.26 standard-library HTTP server, MySQL 8, Vue 3.5 Composition API, TypeScript 5.9, Vue Router 5, Naive UI, VueUse, motion-v, Vitest, ImageGen artwork.

---

## File map

- `backend/internal/authn/`: authentication domain values, policies, ports and use cases.
- `backend/internal/storage/auth_*.go`: MySQL repositories and transaction boundaries.
- `backend/internal/generator/auth_schema.go`: migration 005 canonical schema contract.
- `backend/cmd/server/auth_*.go`: HTTP handlers, cookie/CSRF middleware and provider configuration.
- `frontend/src/features/auth/`: credentialed API client, session state, route guard and login UI.
- `frontend/src/features/auth-brand/`: effective brand parser and administrator editor.
- `frontend/public/auth-brand/v1/`: optimized, hashed built-in artwork and manifest.
- `docs/authentication-runbook.md`: deployment, provider, rollback and acceptance guide.

## Dependency gate

Before installing production dependencies, verify maintenance, license and compatible versions, explain alternatives, and obtain user approval. Recommended candidates are official Go modules: `golang.org/x/crypto/argon2` for password hashing, `golang.org/x/oauth2` for authorization-code exchange, and `golang.org/x/image/webp` for actual WebP decoding. Migration and dependency-free policy work can proceed before this gate.

### Task 1: Migration 005 and Basic Creator catalog

**Files:**
- Create: `backend/internal/generator/auth_schema.go`
- Create: `backend/internal/generator/auth_schema_test.go`
- Create: `deployments/mysql/005_authentication_and_login_branding.up.sql`
- Create: `deployments/mysql/005_authentication_and_login_branding.down.sql`
- Modify: `backend/internal/storage/migrations.go`
- Modify: `backend/internal/storage/migrations_test.go`
- Modify: `backend/cmd/migrate/main.go`
- Modify: `backend/cmd/migrate/main_test.go`
- Modify: `backend/cmd/server/main.go`
- Modify: `backend/internal/platform/platform.go`
- Modify: `backend/internal/platform/platform_test.go`
- Modify: `backend/internal/storage/mysql.go`
- Modify: `backend/internal/storage/mysql_test.go`

- [ ] **Step 1: Write failing catalog tests.** Assert versions `001..005`, server/CLI target `005`, copied SQL/checksum equality, and `basic-creator` permissions exactly include `templates.read`, `projects.generate`, `builder.read`, `builder.edit` while excluding administrative permissions.

```go
func TestAuthenticationMigrationIsLatest(t *testing.T) {
    migrations := DefaultMigrations()
    if got := migrations[len(migrations)-1].Version; got != "005" {
        t.Fatalf("latest migration=%s, want 005", got)
    }
}
```

- [ ] **Step 2: Verify RED.** Run `go test ./backend/internal/generator ./backend/internal/storage ./backend/internal/platform ./backend/cmd/migrate ./backend/cmd/server`; expect failure because 005 and `basic-creator` are absent.
- [ ] **Step 3: Implement canonical migration 005.** Extend users/sessions/media metadata; create `yk_auth_identities`, `yk_auth_challenges`, `yk_auth_brand_configs` and brand asset references; add comments, unique/index/check/FK contracts; make down remove only 005 structures then ledger row 005.

```go
func AuthenticationMigration() MigrationDefinition {
    return MigrationDefinition{
        Version: "005", Name: "authentication_and_login_branding",
        UpPath: "deployments/mysql/005_authentication_and_login_branding.up.sql",
        DownPath: "deployments/mysql/005_authentication_and_login_branding.down.sql",
        UpSQL: authenticationMigrationUpSQL,
        DownSQL: authenticationMigrationDownSQL,
        UpChecksum: migrationChecksum(authenticationMigrationUpSQL),
        DownChecksum: migrationChecksum(authenticationMigrationDownSQL),
        Tables: authenticationSchemaTables(),
    }
}
```

- [ ] **Step 4: Register migration, target and idempotent role seed.** Use `ON DUPLICATE KEY UPDATE`; do not mutate unrelated customer roles.
- [ ] **Step 5: Verify GREEN.** Re-run the focused Go command; expect PASS.
- [ ] **Step 6: Verify real MySQL.** Run `migrate up --to 005`, `verify --to 005`, destructive-confirmed down to 004, then up to 005; expect each command to exit 0 and checksums to match.
- [ ] **Step 7: Commit.** `git commit -m "feat(auth): add persistent authentication schema"`.

### Task 2: Dependency-free authentication policies

**Files:**
- Create: `backend/internal/authn/model.go`
- Create: `backend/internal/authn/ports.go`
- Create: `backend/internal/authn/redirect.go`
- Create: `backend/internal/authn/redirect_test.go`
- Create: `backend/internal/authn/brand.go`
- Create: `backend/internal/authn/brand_test.go`

- [ ] **Step 1: Write failing tests.** Accept internal path/query/UTF-8 redirects; reject absolute, scheme-relative, backslash, control-character and login-loop targets. Assert effective branding precedence `published > env > built-in` and fallback on invalid assets.
- [ ] **Step 2: Verify RED.** Run `go test ./backend/internal/authn`; expect missing package/functions.
- [ ] **Step 3: Define exact ports and stable errors.** Include repository transactions, password hasher, clock, crypto IDs/tokens, email/SMS sender and OAuth provider; never expose raw session/challenge secrets in public structs.

```go
func SafeRedirect(raw, fallback string) (string, bool)
func ResolveEffectiveBrand(published *BrandConfig, env, builtIn BrandConfig) BrandConfig
func ValidateBrandConfig(config BrandConfig, assets map[string]BrandAsset) error
```

- [ ] **Step 4: Implement pure policies and verify GREEN.** Run `go test ./backend/internal/authn`; expect PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat(auth): define authentication domain contracts"`.

### Task 3: Persistent password and cookie sessions

**Dependency gate:** approve `golang.org/x/crypto/argon2` first.

**Files:**
- Create: `backend/internal/authn/password.go`, `password_test.go`, `service.go`, `service_test.go`
- Create: `backend/internal/storage/auth_mysql.go`, `auth_mysql_test.go`, `auth_mysql_integration_test.go`
- Create: `backend/cmd/server/auth_http.go`, `auth_http_test.go`
- Modify: `backend/cmd/server/main.go`

- [ ] **Step 1: Write RED tests.** Cover versioned Argon2id hash/verify/rehash, generic invalid credentials, token-hash-only persistence, idle/absolute expiry, rotation/revocation, CSRF and secret-free JSON.
- [ ] **Step 2: Verify RED.** Run `go test ./backend/internal/authn ./backend/internal/storage ./backend/cmd/server`.
- [ ] **Step 3: Implement password/service/repository.** Reject malformed or unreasonable Argon2 parameters before allocation; use row locks for rotation/revocation; hash raw session and CSRF secrets before repository calls.
- [ ] **Step 4: Add endpoints.** Implement config, password, compatibility login, session/me and logout; set `HttpOnly`, `SameSite=Lax`, `Path=/`, plus `Secure` outside explicit loopback development.

```go
mux.HandleFunc("GET /api/auth/config", authHTTP.Config)
mux.HandleFunc("POST /api/auth/password", authHTTP.Password)
mux.HandleFunc("GET /api/auth/session", authHTTP.Session)
mux.HandleFunc("POST /api/auth/logout", authHTTP.Logout)
```

- [ ] **Step 5: Verify.** Run focused Go tests and race tests; integration tests may skip only when the documented MySQL test environment is absent.
- [ ] **Step 6: Commit.** `git commit -m "feat(auth): persist secure cookie sessions"`.

### Task 4: Protect backend routes by default

**Files:**
- Create: `backend/cmd/server/auth_middleware.go`, `auth_middleware_test.go`
- Modify: `backend/cmd/server/main.go`, `main_test.go`
- Modify: Builder auth fixtures that assume Bearer-only sessions

- [ ] **Step 1: Write RED table tests** classifying only health, auth bootstrap operations, OAuth callback and published brand assets as public; all business routes must return 401 without a cookie.
- [ ] **Step 2: Implement exact method/pattern matching and request-context sessions.** Never use substring prefix matching.

```go
type publicEndpoint struct { Method, Pattern string }
func requireApplicationSession(next http.Handler, public []publicEndpoint) http.Handler
```

- [ ] **Step 3: Replace Bearer-only Builder, audit and permission extraction with the request-context actor.** Keep Bearer only at a dedicated temporary exchange endpoint.
- [ ] **Step 4: Run `go test ./backend/cmd/server ./backend/internal/builderapi ./backend/internal/builderapp`; expect PASS.**
- [ ] **Step 5: Commit.** `git commit -m "feat(auth): protect application APIs by default"`.

### Task 5: Vue session source and route whitelist

**Files:**
- Create: `frontend/src/features/auth/{types,api,session,redirect,routes}.ts` and matching tests
- Modify: `frontend/src/router/index.ts`, `frontend/src/main.ts`, `frontend/src/App.vue`
- Modify: `frontend/src/composables/useApi.ts`, `frontend/src/features/workspace/useWorkspace.ts`, `frontend/src/types.ts`

- [ ] **Step 1: Write RED tests** for one deduplicated restore, `credentials: 'include'`, CSRF mutation headers, 401 clearing, whitelist routing, safe return and no protected component mount during restore.
- [ ] **Step 2: Implement one in-memory state source.** Remove `yk-platform-token` and runtime Bearer header construction.

```ts
export type AuthStatus = 'unknown' | 'restoring' | 'anonymous' | 'authenticated'
export interface AuthSessionState {
  status: AuthStatus
  session: PublicSession | null
  csrfToken: string
}
```

- [ ] **Step 3: Install default-protected guard.** Initial whitelist contains only named route `login`; authenticated login-page visitors return safely or go to `/`.
- [ ] **Step 4: Remove embedded Settings login form.** Workspace consumes session and permission state for administration/logout only.
- [ ] **Step 5: Run `npm --prefix frontend test` and `npm --prefix frontend run build`; expect PASS and no auth token in localStorage.**
- [ ] **Step 6: Commit.** `git commit -m "feat(auth): guard Vue routes with cookie sessions"`.

### Task 6: Standalone login and ImageGen backgrounds

**Files:**
- Create: `frontend/src/features/auth/views/LoginView.vue`, test and scoped components
- Create: `frontend/src/features/auth/styles/login.css`
- Create: `frontend/public/auth-brand/v1/manifest.json` and optimized derivatives
- Modify: router and three locale files

- [ ] **Step 1: Write RED component tests** for password submit, visibility toggle, loading/error, safe redirect, disabled OAuth, semantic tabs, no app shell, image failure and mobile content order.
- [ ] **Step 2: Optimize all three sources** as `login-studio`, `login-canvas`, `login-botanical`; strip metadata, create responsive variants, record SHA-256/MIME/dimensions/size, and never reference temporary design directories at runtime.
- [ ] **Step 3: Implement with Naive UI and restrained `motion-v`.** Respect reduced motion and retain a CSS gradient fallback.
- [ ] **Step 4: Run focused/full frontend tests and build, then inspect 1440×900, 1024×768, 768×1024 and 390×844.**
- [ ] **Step 5: Commit.** `git commit -m "feat(auth): add branded standalone login page"`.

### Task 7: Email/SMS OTP and secure development inbox

**Files:**
- Create: `backend/internal/authn/challenge.go`, tests, email/SMS provider adapters
- Modify: auth HTTP/provider config, Vue OTP form/API/types/tests and environment example

- [ ] **Step 1: Write RED tests** for generic response, target/IP/device limits, five-minute expiry, attempt exhaustion, atomic single consumption, concurrent replay, provider failure and production code non-disclosure.
- [ ] **Step 2: Implement challenge hashing and provider selection.** Dev inbox requires an explicit flag and loopback/admin access.
- [ ] **Step 3: Add request/verify endpoints and idempotent Basic Creator auto-registration.**
- [ ] **Step 4: Complete email/SMS tabs, countdown, accessible status and first-login notice.**
- [ ] **Step 5: Run Go/Vue tests and commit.** `git commit -m "feat(auth): add email and SMS verification login"`.

### Task 8: Password recovery

**Files:**
- Modify: challenge/service/auth HTTP and tests
- Create: `frontend/src/features/auth/components/PasswordResetDialog.vue` and test

- [ ] **Step 1: Write RED tests** proving login challenges cannot reset passwords, reset credentials are short-lived/one-use, updates revoke other sessions and account existence stays hidden.
- [ ] **Step 2: Implement request/verify/confirm endpoints and three-stage accessible UI.** Do not persist reset codes or passwords client-side.
- [ ] **Step 3: Run focused tests/build and commit.** `git commit -m "feat(auth): add secure password recovery"`.

### Task 9: Google and GitHub OAuth

**Dependency gate:** approve `golang.org/x/oauth2` first.

**Files:**
- Create: OAuth provider adapter and tests
- Modify: auth service/HTTP/config, Vue OAuth buttons/session/error tests, environment example

- [ ] **Step 1: Write RED tests** for state/PKCE, exact callback, expiry/replay, verified-email linking, GitHub primary verified email, conflict, disabled provider and safe redirect.
- [ ] **Step 2: Implement provider adapters and start/callback endpoints.** Client secrets remain environment-only; callback finishes with a clean internal redirect.
- [ ] **Step 3: Drive button enabled state from public config and retain explanatory disabled state.**
- [ ] **Step 4: Run automated tests and a manual real-provider staging gate; commit.** `git commit -m "feat(auth): add Google and GitHub login"`.

### Task 10: Branding assets and versioned APIs

**Dependency gate:** approve the WebP decoder first.

**Files:**
- Create/modify: brand/media domain, MySQL repository, HTTP handlers and tests

- [ ] **Step 1: Write RED tests** for MIME spoofing, actual decode, pixel/size limits, SVG script/event/external resource/foreignObject rejection, metadata removal, hash dedupe, private-asset isolation, immutable publish and rollback.
- [ ] **Step 2: Implement safe inspection/derivatives and the draft/upload/publish/rollback/reset endpoints requiring `settings.manage`.**
- [ ] **Step 3: Expose only published safe config and hashed immutable asset URLs publicly, with gradient fallback.**
- [ ] **Step 4: Run unit/integration/race tests and commit.** `git commit -m "feat(auth): manage login branding assets"`.

### Task 11: Administrator branding UI

**Files:**
- Create: `frontend/src/features/auth-brand/` types, API, parser, editor and tests
- Modify: Settings view, workspace permissions and locales

- [ ] **Step 1: Write RED tests** for permission gating, built-ins, upload, focal point, mobile strategy, form side, draft preview, publish, rollback, reset and failed asset fallback.
- [ ] **Step 2: Implement with existing Naive UI controls and explicit business classes.** Reuse the same effective-brand renderer as `/login` preview.
- [ ] **Step 3: Run component tests/build and inspect desktop/mobile Settings layouts.**
- [ ] **Step 4: Commit.** `git commit -m "feat(auth): add login branding administration"`.

### Task 12: Compatibility removal and final acceptance

**Files:**
- Modify: temporary Bearer compatibility, README, environment examples, scripts and `frontend/agent.md`
- Create: `docs/authentication-runbook.md`

- [ ] **Step 1: Add a source assertion** that frontend runtime has no localStorage auth token and backend accepts Bearer only at the documented temporary exchange endpoint.
- [ ] **Step 2: Remove compatibility after the configured window and document migration/rollback/provider/cookie/CSRF/brand/emergency-disable operations.**
- [ ] **Step 3: Run the full suite.**

```bash
go test -count=1 ./...
go test -race ./backend/internal/authn ./backend/internal/storage ./backend/cmd/server ./backend/internal/builderapi
go vet ./...
npm --prefix frontend test
npm --prefix frontend run build
npm --prefix templates/personal-homepage-vue/source run build
git diff --check
```

- [ ] **Step 4: Complete browser acceptance** for login modes/states, return, logout, expiry, reset, brand publishing and four viewport sizes.
- [ ] **Step 5: Verify migration 005 on real MySQL and record external provider gates that require credentials.**
- [ ] **Step 6: Commit.** `git commit -m "docs(auth): document authentication operations"`.

## Self-review mapping

- Mandatory login/whitelist: Tasks 4–6.
- Password/recovery: Tasks 3, 6, 8.
- Email/SMS and auto-registration: Task 7.
- Google/GitHub configured/disabled states: Tasks 6, 9.
- Cookie/CSRF/redirect/session safety: Tasks 2–5.
- Basic Creator and ownership permissions: Tasks 1, 3, 4, 7.
- Three ImageGen backgrounds: Task 6.
- Upload/preview/publish/rollback: Tasks 1, 2, 10, 11.
- Migration, rollback, accessibility, responsive and operational verification: Tasks 1, 6, 10–12.

No production provider becomes enabled merely because its button exists. Email, SMS, Google and GitHub each remain disabled until validated environment configuration is present.
