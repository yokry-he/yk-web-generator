# YK Web Generator

用于前端项目生成的全栈 Web 工作台。当前版本采用 Go 后端和 Vue 3 前端，面向“选择模板、配置预设、替换变量、预览并导出可运行项目”的工作流。

## Tech Stack

- Backend: Go 1.26, standard library HTTP server
- Frontend: Vue 3, TypeScript, Vite, VueUse
- Design: task-first IA, centralized CSS tokens, WCAG 2.1 AA-oriented semantics

## Project Structure

```text
backend/       Go API server and project generation logic
frontend/      Vue app
docs/ia/       Information architecture notes
templates/     Template project sources and package manifests
```

## Template Project Workspace

The first real template-source project is available at:

```text
templates/official-site-vue-go/
```

It contains a draft `manifest.json`, a standalone Vue official-site frontend, a minimal Go health API, and development notes. This project is intended to be polished first, then extracted into an importable official-site template zip.

## Commercial Workspace Capabilities

- Template library: built-in project types for official sites, personal homepages, admin systems, tool sites, and playful sites.
- Template families and industry packs: commercial template governance now groups generation by template prototype, industry kit, feature presets, and theme tokens.
- Industry-aware generation: requests can include `industryPack`; compatible industry packs inject default variables, preview sections, and recommended presets.
- Template governance: templates expose version, owner, source, license, risk level, compatible stacks, required variables, optional variables, file manifests, and governance checks.
- Template variable governance: templates declare required variables, and `/api/templates/scan` can auto-detect `$M{...}` macros from template snippets.
- Preset library: reusable feature presets such as theme switching, i18n, responsive navigation, auth shell, data tables, and analytics cards.
- Theme library: built-in light monochrome themes plus custom theme creation in the UI. Custom themes can be generated from one or more seed colors and can target multiple component libraries in the same frontend stack.
- Component theme adapters: templates can declare `defaultComponentLibraries` and `supportedComponentLibraries`. Generated projects receive universal CSS tokens plus component-library adapter files for every selected library that matches the generated frontend stack.
- Runtime theme switcher: generated Vue and React apps import `generatedThemes`, render a theme selector, update the root `theme-*` class, and persist the selected theme in `localStorage`.
- Generation quality checks: macro rendering, variable coverage, selected theme count, and generated file count are returned with every blueprint.
- Delivery modes: download a generated zip or write the project into a workspace-relative local directory.
- Platform access: private deployments include a bootstrap platform administrator, in-memory sessions, role/permission catalogs, and audit events.
- Project library: generated blueprints are saved in the platform workspace and can be reopened through project, blueprint, and artifact APIs.
- Preview worker: saved projects can create temporary preview sessions with a source workspace, generated preview HTML, and job logs.
- Audit trail: recent generation/export records are available from `/api/generations`; platform security and governance events are available from `/api/audit-events` after login.

## Template Macro Syntax

模板变量统一使用 `$M{namespace.key}` 语法，避免和 Vue `{{ value }}`、React JSX `{value}`、JavaScript `${value}` 冲突。

Examples:

```text
$M{brand.name}
$M{brand.headline}
$M{brand.primaryCta}
$M{theme.color.primary}
$M{preset.i18n.enabled}
```

The backend scanner only treats `$M{...}` as generator macros. Vue syntax such as `{{ title }}` remains untouched.

`POST /api/templates/scan` accepts an optional `templateId` and returns detected variables, required variables, missing variables, extra variables, and a percentage coverage score.

## Run

```bash
# API
cd backend
go run ./cmd/server

# Frontend
cd frontend
npm install
npm run dev
```

The frontend dev server proxies `/api` to `http://localhost:8090`.

### Backend + MySQL for Local Development

如果只想启动后端，并在启动前自动拉起数据库，可以使用下面两个脚本：

```bash
# 推荐：通过统一 API 启动入口选择数据库模式
./scripts/start-api.sh --mysql=local
./scripts/start-api.sh --mysql=docker

# 也可以直接使用专用脚本
# 使用本机已安装的 MySQL，再启动本机 Go 后端
./scripts/dev-backend-local-mysql.sh

# 使用 Docker Compose 中的 MySQL，再启动本机 Go 后端
./scripts/dev-backend-docker-mysql.sh
```

两个脚本都会默认使用 `MYSQL_HOST=127.0.0.1`、`MYSQL_PORT=3306`、`MYSQL_DATABASE=yk_web_generator`、`MYSQL_USER=yk_admin`、`MYSQL_PASSWORD=change-me`。脚本会先检测 MySQL 是否已经运行；已运行且可连接时不会重复启动 MySQL，只会继续启动 `go run ./backend/cmd/server`。首次使用本机 MySQL 时，如默认账号无法连接，脚本会尝试用 `MYSQL_ROOT_USER` / `MYSQL_ROOT_PASSWORD` 创建开发库和账号。

## API

- `GET /api/health`
- `POST /api/auth/login`
- `GET /api/auth/me`
- `POST /api/auth/logout`
- `GET /api/users`
- `GET /api/roles`
- `GET /api/audit-events`
- `GET /api/stacks`
- `GET /api/projects`
- `GET /api/projects/{id}/blueprint`
- `GET /api/projects/{id}/artifacts`
- `POST /api/projects/{id}/preview`
- `POST /api/projects/{id}/deployments`
- `GET /api/preview-sessions/{id}/preview`
- `POST /api/preview-sessions/{id}/stop`
- `GET /api/deploy-targets`
- `GET /api/deployment-runs`
- `POST /api/deployment-runs/{id}/stop`
- `GET /api/jobs/{id}/logs`
- `GET /api/template-families`
- `GET /api/templates`
- `GET /api/templates/{id}/versions`
- `GET /api/industry-packs`
- `GET /api/private-deployment/schema`
- `POST /api/private-deployment/migrate`
- `GET /api/generations`
- `POST /api/templates/scan`
- `POST /api/projects/generate`
- `POST /api/projects/package`
- `POST /api/projects/write`

Example generation request:

```json
{
  "name": "customer-portal",
  "description": "B2B customer self-service portal",
  "frontend": "vue",
  "backend": "go",
  "features": ["auth", "dashboard", "api-client"],
  "designMode": "operational",
  "template": "admin-system",
  "industryPack": "manufacturing",
  "presets": ["theme-switch", "i18n", "data-table"],
  "themeIds": ["sky", "sage"],
  "customThemes": [
    {
      "id": "custom-brand",
      "label": "Custom Brand",
      "mode": "light",
      "type": "custom",
      "seedColor": "#2563eb",
      "frontendStack": "vue",
      "componentLibrary": "naive-ui",
      "componentLibraries": ["naive-ui", "element-plus"],
      "tokens": {
        "bg": "#f8fbff",
        "surface": "#ffffff",
        "ink": "#111827",
        "muted": "#64748b",
        "line": "#dbe3ef",
        "accent": "#2563eb",
        "accent2": "#1d4ed8"
      },
      "tags": ["custom", "generated", "soft", "vue", "naive-ui", "element-plus"]
    }
  ],
  "variables": {
    "brand.name": "Acme Admin",
    "brand.headline": "Operate with clarity",
    "brand.tagline": "A generated admin shell.",
    "brand.primaryCta": "Open dashboard",
    "brand.contactEmail": "hello@example.com"
  }
}
```

## Private Deployment Data Model

The first MySQL 8.x migration for private deployments is available at:

```text
deployments/mysql/001_private_asset_model.sql
```

It defines the prefixed platform tables for users, roles, permissions, template families, templates, template versions, industry packs, presets, themes, projects, generation runs, preview sessions, deployment targets, deployment runs, and audit events. All physical table names use the `yk_` prefix, for example `yk_users`, `yk_templates`, `yk_projects`, and `yk_audit_events`.

Private deployment examples are available under:

```text
deployments/private.env.example
deployments/docker-compose.private.yml
deployments/server.Dockerfile
```

To initialize a private MySQL database, copy `deployments/private.env.example` to `deployments/private.env`, set the MySQL and `PLATFORM_ADMIN_PASSWORD` values, temporarily set `ALLOW_PRIVATE_DB_MIGRATION=true`, start the stack, then call:

```bash
curl -X POST http://localhost:8090/api/private-deployment/migrate
```

Set `ALLOW_PRIVATE_DB_MIGRATION=false` again after migration.

The local bootstrap platform account defaults to `admin@example.local` / `admin123` if the platform admin environment variables are not set. Change these values before using a private deployment beyond local development.

Preview workspaces default to `previews/` and expire after 30 minutes. The first runtime starts a local static preview process with `python3 -m http.server`, then records port, PID, command, URL, and logs. Override with `PREVIEW_WORKSPACE_DIR`, `PREVIEW_BASE_URL`, `PREVIEW_TTL_MINUTES`, `PREVIEW_BIND_HOST`, and `PREVIEW_PYTHON_PATH` in private deployments.

Deployment runs default to `deployment-runs/`. The first executable target is `local-static`, which serves generated artifacts from a local static process and records port, PID, command, artifact path, URL, and logs. `local-docker` and `ssh-customer` are listed as planned targets so compatibility and UI flows are visible before wiring Docker/SSH commands. Override with `DEPLOYMENT_WORKSPACE_DIR`, `DEPLOYMENT_BIND_HOST`, and `DEPLOYMENT_PYTHON_PATH`.
