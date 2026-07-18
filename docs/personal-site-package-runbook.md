# Personal Site Package 运行与验收手册

本文记录 Phase 3B `personal-site@1.0.0` 包的启用、官方模板同步、自动化验收、浏览器门禁和回滚方式。包包含 3 个身份预设、6 个官方模板、8 个真实路由、20 个业务组件、8 个主题、10 个效果和 8 个受控 SVG 资产。

## 启用与数据流

前端默认 `TemplatePackageProvider` 始终且只注册一次 `personal-site`。development 环境可额外显式启用 `test-package`，但不能覆盖正式包。编辑器按文档 `templatePackageId` 解析包；未知包继续 fail closed。Templates 页仍以 Builder API 的官方/个人记录为准；只有 ID、package、kind/status/owner、slug、name、description 和 current version 全部匹配 canonical 清单的官方记录，才会补充 cover、受众、页面预览、默认预设、推荐主题、组件以及 package/template version。个人模板、伪造同 ID 记录与旧生成器目录不会被替换或受信任增强。

Themes 和 Presets 页在既有目录之前增量展示 8 个个人站点主题与 3 个身份预设。访客主题选择使用 `yk.personal-site.theme` 保存显式选择，恢复顺序为显式选择、follow-system、项目默认、安全默认 `editorial-minimal`。follow-system 期间 runtime 监听 `prefers-color-scheme` 的 `change`；切换到显式主题或 dispose 时移除监听。浏览器拒绝 storage 读写时，当前会话仍可切换主题。主题 runtime 只写自身 `data-theme` 和 `--personal-*` token，并在 dispose 时恢复原值。

Builder 画布以 host navigation 模式承接包组件的站内链接：合法站内 route 会阻止工作台自身 router 导航，并映射到文档页面选择；访客宿主可选择 native 模式，或在 host 模式中把同一 `navigate` 协议交给自身 router。非安全协议会在通用渲染边界被阻止，外链新窗口仍须同时声明 `noopener noreferrer`。

组件 descriptor 的默认资产只能使用 `assets.json` 中的 canonical `/personal-site/v1/assets/*` URL，或受控 `urn:yk-web-generator:asset:*` / `urn:yk-web-generator:personal-site-placeholder:*` 标识。`npm run build`、`npm run assets:verify` 会扫描 descriptor 字面量并拒绝旧路径、未知 package URL 与非法 URN，因此默认值不能绕过 package asset manifest。

编辑器画布始终以文档 `defaultThemeId` 为权威，不读取访客偏好；访客主题选择器是 opt-in 协议，当前编辑器不会启用，后续生成输出或访客宿主必须在自身 visitor preview 边界显式传入 `visitorThemeSwitcher`。Assets 面板列出全部可信 package assets，并区分当前文档引用；用户上传仍属于后续资产里程碑。History 面板操作当前编辑会话的本地 command undo/redo，服务器版本继续从顶部和移动端“版本”入口管理。

后端不会在服务启动时自动同步官方模板。先显式迁移/验证 004，再由运维人员运行：

```bash
go run ./backend/cmd/migrate up --to 004
go run ./backend/cmd/migrate verify --to 004
go run ./backend/cmd/template-sync status
go run ./backend/cmd/template-sync apply --package personal-site --dry-run
go run ./backend/cmd/template-sync apply --package personal-site
```

同步使用固定 owner `system_personal_site` 写入不可变 package assets，并逐模板事务创建版本；它不会更新 personal template、删除版本或修复身份漂移。

## 自动化验收证据

2026-07-18 本地 Step 4 结果：

- 新增 package matrix/accessibility：2 个文件、56 个测试通过。48 个 canonical template×theme cell 均从后端 canonical JSON 装载完整 8 路由 node tree，经真实 `BuilderCanvas`、package registry/runtime 和 memory router 挂载；逐 cell 断言 validation/render errors、routes、缺失 token、全部 node ID、theme application，以及 package 声明的最小宽度/overflow contract。happy-dom 不具备布局引擎，真实 `scrollWidth` 仍归下方 OPEN 浏览器门禁，不能用该 contract 断言替代。
- 其余 package 测试覆盖完整 pages/presets/themes/effects/assets/output/migrations 协议、provider 唯一注册和深层独立快照、per-require runtime factory 隔离、clone 输入独立性、完整可信元数据门禁、主题持久化与存储异常、opt-in visitor 选择器的组件级键盘事件、长内容焦点、effect mount/change/unmount cleanup、reduced-motion/WebGL static fallback 和重复 mount/dispose 稳定性。真实生成/访客宿主尚未接入该 opt-in，浏览器键盘门禁因此仍保持 OPEN。
- 前端 MoveNode、Inspector 与 asset-kind 重点回归：Move/Inspector 3 个文件、123 个测试通过，asset-kind 3 个文件、107 个测试通过；全量 `npm test` 为 35 个文件、982 个测试通过。Inspector 实际挂载覆盖 20/20 descriptors、23 个 structured controls、20 个 binding controls 与 31 个 effect controls。
- 前端 production build 通过；`BuilderEditorView` 186.23 kB（gzip 51.43 kB），`BuilderDragProvider` 93.52 kB（gzip 31.40 kB），Three.js 为独立 `three.module` chunk 734.33 kB（gzip 189.46 kB）。构建后的 WebGL manifest gate 确认四个效果可达且非 WebGL 入口不静态包含 Three.js。
- Go 全仓测试、全仓 race、`go vet ./...` 全部通过。
- standalone `templates/personal-homepage-vue/source` build 通过：57 modules，入口 JS 98.45 kB（gzip 40.07 kB），CSS 22.50 kB（gzip 5.32 kB）。

基线警告：npm 会提示用户级 `electron_mirror`/`electron_builder_binaries_mirror` 配置将在下一主版本失效；Vite 构建仍打印现有第三方依赖的 `use client`/PURE 注释和部分主应用 chunk 大于 500 kB 的提示。它们未使构建失败，且 Three.js 仍保持隔离。

## 隔离 MySQL 同步证据

Step 5 使用新建的 MySQL 8.4.9 tmpfs 容器、独立数据库和 loopback 端口；未访问或清理其他容器。004 up/verify 成功，并验证 003-only 数据库无法通过服务启动门禁。第一次 apply 创建 6 个官方模板与各自 v1，并得到 8 个 package assets；第二次 apply 对以下 6 个 ID 全部报告 `unchanged`：

```text
official-template-01-technical-vanguard
official-template-02-open-source-builder
official-template-03-indie-creator
official-template-04-digital-atelier
official-template-05-design-engineer-portfolio
official-template-06-creative-archive
```

本轮完整 storage 集成在 4.466 秒内通过：包含 004/003/002/001 往返、有效 schema-v1 personal document 读取迁移至 schema-v2、unknown package/version fail closed、官方模板真实内容推进至 v2 并由 API 报告 current，以及个人模板克隆、并发、事务与回滚合同。随后 CLI dry-run 报告 6 created，apply 报告 6 created，status 报告 6 unchanged。验收结束后删除该专用容器并确认不存在；tmpfs 没有 volume mount，也没有保留 env 文件或凭据。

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
4. 模板未显示时检查 004 验收、平台会话、`builder.read` 和 sync 输出；显示但无法克隆时检查 `builder.edit`、current version、package version 与幂等回执。
5. WebGL 失败必须落到 static fallback；若 Three.js 出现在非 WebGL entry graph，先检查新的静态 import，再运行 `npm --prefix frontend run build` 的 manifest gate。
