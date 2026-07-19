# Theme Studio · P0 实现方案

> 状态：待评审（确认后动工）· 2026-07-20
> 前置设计：主题编辑器设计讨论（2026-07-19）
> 决策默认值（已按推荐采纳）：
> 1. dark 变体**可选**——无显式 dark 值时由生成侧算法派生；
> 2. token 命名**无前缀**（沿用 v1），本文件即契约冻结点；
> 3. 编辑器只做"生成项目的皮肤"，不做布局/组件编辑；
> 4. P0 先做持久化 + API + 生成接入，编辑器 UX 从简。

## 1. Token Schema v2（公开契约，冻结）

存 DB `tokens` 列、API 传输、编辑器内部模型共用同一份 JSON：

```jsonc
{
  "schema": "theme/v2",
  "color": {
    "primary":  { "500": "#2563eb", "600": "#1d4ed8" },        // 锚点 + 可选逐格覆盖
    "neutral":  { },                                            // 空 = 算法派生
    "semantic": { "success": "#16a34a", "warning": "#d97706",
                  "danger": "#b42318", "info": "#0284c7" }
  },
  "semantic": {
    "light": { "bg": "…", "surface": "…", "ink": "…", "muted": "…",
               "line": "…", "accent": "…", "accent2": "…",
               "focus": "…", "danger": "…", "radius": "…",
               "shadow": "…", "fontBody": "…" },               // v1 全 12 键，语义不变
    "dark":  { /* 可选，同构；缺省时生成侧算法派生 */ }
  },
  "typography": { "fontBody": "…", "fontDisplay": "…", "scaleRatio": 1.25 },
  "space":   { "unit": 4 },
  "radius":  { "sm": "6px", "md": "8px", "lg": "12px", "pill": "999px" },
  "elevation": { "1": "…", "2": "…", "3": "…" },
  "motion":  { "durationFast": "120ms", "durationBase": "180ms",
               "easing": "cubic-bezier(.2,.6,.2,1)" }
}
```

**v1 兼容红线**：写生成产物前先把 v2「拍平」为 v1 键 + 增量键
（`--font-display`、`--space-1…12`、`--radius-{sm,lg,pill}`、`--elevation-{1,2,3}`、
`--motion-{fast,base}`、`--primary-950` 等）。老模板只消费 v1 键，产物 byte 级不变（快照测试卡死）。

CSS 输出扩展（`themeCSSContent`）：首主题 `:root`、其余 `.theme-<id>` 不变；
dark 变体输出 `[data-theme="dark"]` / `.theme-<id>-dark` 块。

## 2. 数据库 · 迁移 006

新模块 `backend/internal/generator/theme_schema.go`（仿 `auth_schema.go` 的
`MigrationDefinition`），注册进 `storage/migrations.go`。

```sql
CREATE TABLE themes (
  id            VARCHAR(64)  PRIMARY KEY,
  owner_id      VARCHAR(64)  NOT NULL,               -- 'system' = 平台内置
  name          VARCHAR(120) NOT NULL,
  description   VARCHAR(512) NOT NULL DEFAULT '',
  mode          VARCHAR(16)  NOT NULL DEFAULT 'light',   -- light | dark | dual
  visibility    VARCHAR(16)  NOT NULL DEFAULT 'private', -- private | public
  type          VARCHAR(16)  NOT NULL DEFAULT 'custom',  -- built-in | custom
  tags          JSON         NOT NULL,
  tokens        JSON         NOT NULL,                   -- theme/v2 文档
  component_libraries JSON   NOT NULL,
  seed_color    VARCHAR(16)  NOT NULL DEFAULT '',
  version       INT          NOT NULL DEFAULT 1,
  parent_id     VARCHAR(64)  NOT NULL DEFAULT '',        -- 克隆来源
  created_at    TIMESTAMP(6) NOT NULL,
  updated_at    TIMESTAMP(6) NOT NULL,
  KEY ix_themes_owner (owner_id),
  KEY ix_themes_visibility (visibility)
);
CREATE TABLE theme_versions (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  theme_id VARCHAR(64) NOT NULL,
  version INT NOT NULL,
  tokens JSON NOT NULL,
  created_by VARCHAR(64) NOT NULL,
  created_at TIMESTAMP(6) NOT NULL,
  UNIQUE KEY uq_theme_version (theme_id, version)
);
```

Seed：mist/sage/sky/rose/sand 以 `type=built-in, visibility=public, owner_id='system'`
入库（token 取自现 `themeCatalog()`）；`themeCatalog()` P0 保留作离线回退，后续退役。

## 3. 存储层

`backend/internal/storage/themes_mysql.go`：`ThemeStore` 接口
（List/Get/Create/Update/Delete/ListVersions/AppendVersion），组织方式仿
`auth_mysql.go` / `builder_mysql_documents.go`；Update 走 `version` 乐观锁。

## 4. API（`cmd/server/main.go` 注册，沿用现有 HandleFunc + CSRF + RBAC）

```
GET    /api/themes                 ?scope=all|mine|builtin（默认 all = public + 本人）
POST   /api/themes                 新建/克隆（body.parentId 记录来源）
GET    /api/themes/{id}            详情
PATCH  /api/themes/{id}            更新（If-Match 或 body.version 乐观锁，成功自动写 theme_versions）
DELETE /api/themes/{id}            仅 custom 且本人
GET    /api/themes/{id}/export?target=css|ts|naive-ui|element-plus|arco-vue|tdesign-vue|ant-design-vue
GET    /api/themes/{id}/versions   版本列表（P0 只读，不做回滚）
```

- 校验：手写 theme/v2 validator（后端零三方依赖风格）+ WCAG 对比度门槛
  （复用 `generator/color.go` 的派生与对比度函数）；
- 权限：新权限码 `theme.read`（全员）、`theme.write`（本人资源）；built-in 只读；
  RBAC seed 同步更新；
- 变更类请求走现有 `X-CSRF-Token`。

## 5. 生成链路接入

- **解析点在 builderapp（API 边界）**：把 `ProjectRequest.ThemeIDs` 里的 DB id
  解析为完整 `ThemeOption`（tokens 已拍平 v1），再传入 generator——
  generator 保持纯函数不碰 DB；`CustomThemes` 内联路径保留兼容；
- `selectThemes` 增加"已解析主题"入参；缺 id 回退逻辑不变；
- writer 扩展：`themeCSSContent` 增量键 + dark 块；`themeTSContent` 增加 `variants` 字段；
- manifest 增加 `themeContract: "v2"`；v1 模板只收老键；两个磁盘模板
  （official-site-vue-go / personal-homepage-vue）P0 升级 v2，增量键可选消费。

## 6. 前端

- 路由：复用现有 `/themes`（ThemesView 改 API 数据源）；新增 standalone
  `/themes/:id/edit`（ThemeEditorView，仿 `/themes/preview` 注册方式）；
- 数据源：`workspace/themes.ts` 的 `customThemes`（localStorage）→ `/api/themes`；
  **一次性迁移**：检测 localStorage 存量 → POST 后端（按 name+tokens hash 去重）→ 清除；
- ThemeEditorView（最小版）：左 token 编辑（颜色组完整，其余组简表）／
  中组件画廊预览（复用 `VueComponentThemePreview`）／右导出预览 + 保存；
  入口：从预设克隆、种子色生成（复用 `colorTheme.ts` 算法）；
- 生成表单：`catalogThemes` = GET /api/themes（内置 + 我的），`ThemeIDs` 传 DB id。

## 7. 任务切片（3 个 PR）

| 切片 | 内容 | 验收 |
|---|---|---|
| P0-1 后端地基 | 迁移 006 + seed + ThemeStore + API + 校验 + RBAC | 集成测试绿（MySQL 测试库）；curl 全链路 CRUD |
| P0-2 生成接入 | builderapp 解析 + writer 扩展 + dark 派生 + 模板契约 v2 | v1 模板产物 byte 级不变；v2 模板产物含增量键 + dark 块 |
| P0-3 前端 | ThemesView 接 API + localStorage 迁移 + 最小编辑器 + 生成联调 | vitest 绿；克隆 sky → 改 accent → 生成产物含新 accent |

## 8. 风险与对策

- **v1 兼容**：生成快照测试锁死老模板产物；
- **localStorage 迁移幂等**：name + tokens hash 去重，失败保留本地数据不清除；
- **内置主题退役节奏**：P0 双读（DB 优先，代码 catalog 回退），P1 再删 `themeCatalog()`；
- **权限码漂移**：seed 幂等（参照 seed-admin 的 ensure 模式）。
