# Personal Site Package 运行与验收手册

本文记录 Phase 3B `personal-site@1.0.0` 包的启用、官方模板同步、自动化验收、浏览器门禁和回滚方式。包包含 3 个身份预设、6 个官方模板、8 个真实路由、20 个业务组件、8 个主题、10 个效果和 8 个受控 SVG 资产。

## 启用与数据流

前端默认 `TemplatePackageProvider` 始终且只注册一次 `personal-site`。development 环境可额外显式启用 `test-package`，但不能覆盖正式包。编辑器按文档 `templatePackageId` 解析包；未知包继续 fail closed。Templates 页仍以 Builder API 的官方/个人记录为准，只给 ID 命中 canonical 清单的官方记录补充 cover、页面、推荐主题和组件信息；个人模板与旧生成器目录不会被替换。

Themes 和 Presets 页在既有目录之前增量展示 8 个个人站点主题与 3 个身份预设。访客主题选择使用 `yk.personal-site.theme` 保存显式选择，恢复顺序为显式选择、follow-system、项目默认、安全默认 `editorial-minimal`。主题 runtime 只写自身 `data-theme` 和 `--personal-*` token，并在 dispose 时恢复原值。

后端不会在服务启动时自动同步官方模板。先显式迁移/验证 003，再由运维人员运行：

```bash
go run ./backend/cmd/migrate up --to 003
go run ./backend/cmd/migrate verify --to 003
go run ./backend/cmd/template-sync status
go run ./backend/cmd/template-sync apply --package personal-site --dry-run
go run ./backend/cmd/template-sync apply --package personal-site
```

同步使用固定 owner `system_personal_site` 写入不可变 package assets，并逐模板事务创建版本；它不会更新 personal template、删除版本或修复身份漂移。

## 自动化验收证据

2026-07-18 本地 Step 4 结果：

- 新增 package matrix/accessibility：2 个文件、54 个测试通过，其中 48 个 canonical template×theme SSR 单元覆盖完整路由、registry、组件异步加载、静态 fallback 和 token 完整性；其余覆盖 provider 唯一注册/独立所有权、catalog 基数、clone 输入独立性、主题持久化、长内容键盘焦点、reduced-motion/WebGL static fallback 和 20 次 mount/dispose 稳定性。
- 前端 focused：5 个文件、187 个测试通过；全量 `npm test` 为 32 个文件、886 个测试通过。
- 前端 production build 通过；`BuilderEditorView` 153.99 kB（gzip 42.82 kB），`BuilderDragProvider` 93.52 kB（gzip 31.40 kB），Three.js 为独立 `three.module` chunk 734.33 kB（gzip 189.46 kB）。构建后的 WebGL manifest gate 确认四个效果可达且非 WebGL 入口不静态包含 Three.js。
- Go 全仓、指定 7 个 package 的 race、`go vet ./...` 全部通过。
- standalone `templates/personal-homepage-vue/source` build 通过：57 modules，入口 JS 98.45 kB（gzip 40.07 kB），CSS 22.50 kB（gzip 5.32 kB）。

基线警告：npm 会提示用户级 `electron_mirror`/`electron_builder_binaries_mirror` 配置将在下一主版本失效；Vite 构建仍打印现有第三方依赖的 `use client`/PURE 注释和部分主应用 chunk 大于 500 kB 的提示。它们未使构建失败，且 Three.js 仍保持隔离。

## 隔离 MySQL 同步证据

Step 5 使用新建的 MySQL 8.4 tmpfs 容器、独立数据库和 loopback 端口；未访问或清理其他容器。003 up/verify 成功。第一次 apply 创建 6 个官方模板与各自 v1，并得到 8 个 package assets；第二次 apply 对以下 6 个 ID 全部报告 `unchanged`：

```text
official-template-01-technical-vanguard
official-template-02-open-source-builder
official-template-03-indie-creator
official-template-04-digital-atelier
official-template-05-design-engineer-portfolio
official-template-06-creative-archive
```

二次同步前后脱敏行签名一致：assets `8 / 78cedc3c...a38f`，templates `6 / 9dd68dac...f98`，versions `6 / ae6c410b...4dfc`。验收结束后只删除专用 `yk-phase3b-task10-mysql`，并确认容器不存在；没有保留 env 文件、凭据、volume 或服务。

## 浏览器门禁（未关闭）

当前 Codex in-app browser 的 localhost URL policy 阻止本任务对运行中的 `127.0.0.1` 应用执行实机自动化，因此以下门禁仍为 **OPEN**，不得把 SSR/组件测试视为实机通过：

- 6 个模板在 1440×900、900×1024、390×844 的 144 个 viewport cells；
- 真实路由跳转、8 主题切换/刷新持久化、reduced motion、WebGL 不支持/上下文丢失；
- 键盘焦点顺序、console、横向溢出、长内容、重复切页后的 canvas/listener/resource 稳定性。

人工验收时从 `/templates` 克隆官方模板，分别选择“创建并编辑”和“直接使用”，确认两者只执行一次 clone。进入 `/builder/:documentId` 后逐页、逐主题检查；DevTools 禁用 WebGL 或触发 context loss，内容与静态 poster/grid 必须仍可用。每个 viewport 记录 console、`scrollWidth <= clientWidth`、canvas/listener 数量以及切换前后稳定值。

## 回滚与排障

1. 前端紧急停用仍使用 `VITE_BUILDER_EDITOR_ENABLED=false`；旧生成器与非 personal catalog 不受影响。
2. 停止持久化流量使用 `BUILDER_PERSISTENCE_ENABLED=false`。不要删除模板、版本、个人文档或 package assets。
3. 回滚前端包注册时，已有 `personal-site` 文档会 fail closed；恢复相同包版本即可重新打开。
4. 模板未显示时检查 003、平台会话、`builder.read` 和 sync 输出；显示但无法克隆时检查 `builder.edit`、current version 和幂等回执。
5. WebGL 失败必须落到 static fallback；若 Three.js 出现在非 WebGL entry graph，先检查新的静态 import，再运行 `npm --prefix frontend run build` 的 manifest gate。
