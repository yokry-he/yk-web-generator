# Builder 编辑器运行与验收手册

本文面向个人站点 Builder Phase 3A 的本地开发、验收与回滚。编辑器是独立的懒加载路由，不改变既有项目生成、预览或部署流程。

## 启用条件

前端 `VITE_BUILDER_EDITOR_ENABLED` 仅在值为 `false` 时关闭 Builder；关闭后模板库不加载 Builder 目录，直接访问编辑器会返回 `/templates`。后端必须显式设置 `BUILDER_PERSISTENCE_ENABLED=true`，并在启动服务前完成 MySQL 迁移：

```bash
go run ./backend/cmd/migrate up --to 005
go run ./backend/cmd/migrate verify --to 005
go run ./backend/cmd/migrate status
```

服务端还需要可用的 MySQL 连接配置。用户必须持有有效的 HttpOnly Cookie 会话；Bearer 只允许在限时 `POST /api/auth/exchange` 中一次性换取 Cookie，不能访问 Builder。读取目录和文档需要 `builder.read`，克隆模板、编辑、保存、创建或恢复版本需要 `builder.edit`。模板包 ID 必须能由前端 `TemplatePackageProvider` 解析，否则编辑器安全地显示不可用状态，不渲染未知组件。

本地前端验收可显式设置 `VITE_BUILDER_ACCEPTANCE_PACKAGE_ENABLED=true`，让 development build 的默认 provider 注册确定性的 `test-package`。该开关必须同时满足 `import.meta.env.DEV`，因此 production build 即使误配同名变量也不会注册测试组件。该包只用于 Phase 3A 自动化和本地交互验收，不是 Phase 3B 的真实个人主页模板包。

## 路由与 API 前置条件

正常入口为 `/templates` 的“从模板开始”：选择官方或个人模板，提交项目名后调用 `POST /api/builder/templates/{templateId}/clone`，再导航到 `/builder/{documentId}`。编辑器路由按需加载 `BuilderEditorView.vue`。

Phase 3A 使用以下 Builder API：模板列表与克隆、文档读取、命令保存、版本列表/创建/恢复，以及保存个人模板。所有变更请求使用当前 ETag 和 revision；重复模板克隆使用稳定的 `Idempotency-Key`。所有 POST/PUT/PATCH/DELETE 还必须携带当前 `X-CSRF-Token` 并通过同源校验。后端未启用时，无 Cookie 返回 401；已有 Cookie 但认证持久化不可用返回 503，不影响健康检查。

## 设备验收矩阵

| 视口 | 预期能力 | 重点检查 |
| --- | --- | --- |
| 1440×900 | 完整工具栏、资源面板、画布、属性面板；拖拽与菜单/键盘移动 | 图层树语义、同级/嵌套移动、撤销重做、焦点返回 |
| 900×1024 | 抽屉式资源与属性面板；允许同级排序 | 抽屉关闭后焦点返回；拒绝嵌套移动；预览保持单列 |
| 390×844 | 预览和轻量内容编辑；不加载拖拽 provider | 无横向溢出；底部操作可达；移动端禁用 history |
| reduced motion | 内容与功能不变 | 编辑器装饰性过渡禁用，不以动画传递唯一信息 |

浏览器验收路径：`/templates -> 开始编辑 -> /builder/:documentId`。同时覆盖 offline/5xx（待保存命令保留、重试有上限）、409（只显示明确冲突选择且不覆盖服务端）以及控制台无未捕获错误。

## 保存、冲突与恢复

- `saved`：服务端已确认当前 revision/ETag；`saving`：正在提交当前批次；`retrying`：有界退避重试；`error`：保留本地命令，可手动重试或导出恢复副本。
- 409 冲突不会自动覆盖。用户只能重新载入服务端、导出本地恢复副本，或基于服务端最新 revision 创建不可变版本。
- 恢复 JSON 绑定 actor 与 document，限制为 24 小时和 256 KiB；导入前先验证 UTF-8 字节数、schema、身份、文档、时间和命令结构。导出文件不含 Bearer token。
- 保存为个人模板前先 flush autosave，使用与当前 revision 对应的不可变版本和当前 ETag。成功保存与导航到“我的模板”分开处理，导航失败可重试而不会重复创建模板。

## 键盘和辅助技术

- 工具栏按钮使用原生按钮语义；`Enter` 或 `Space` 可打开/关闭页面、组件、图层和属性面板。
- 图层树采用 roving tabindex。`↑/↓` 移动焦点，`Home/End` 到首尾，`←/→` 折叠/展开或进入父子节点，`Enter/Space` 选择。
- `Shift+F10` 或上下文菜单键打开节点菜单。菜单提供上移、下移、移入、移出、复制和删除；移动仍通过同一 `planDrop`/command 校验边界。
- 成功移动后，本地化的 polite live region 播报组件、父容器和位置，焦点返回稳定 node ID 对应的图层项；移入折叠容器时会展开祖先链。
- 删除先进入确认对话框；取消后焦点返回原节点，确认后焦点依次回退到下一同级、上一同级或父节点。锁定节点及不满足组件能力、slot min/max 或边界约束的菜单项保持禁用。
- 保存状态使用 `role=status` 和 `aria-live=polite`；冲突、恢复和版本工作流关闭后焦点返回触发按钮。

## 依赖隔离与性能边界

`@dnd-kit/vue` 只由 `BuilderDragProvider.vue` 隔离并动态加载；领域命令、视图和模板包不得依赖其事件类型。移动端、预览模式和加载失败时不挂载 provider，图层菜单和键盘命令仍可用。编辑器是单独的 Vite lazy chunk；模板包预览通过注册表解析，组件错误由节点边界清洗后展示。

图层渲染最多 500 项，页面复制最多 1,000 节点、64 层和 192 KiB。恢复副本最多 256 KiB。新增编辑器依赖前必须评估维护状态、许可、包体积和现有依赖重叠，本阶段没有新增生产依赖。

## 自动化验收证据

2026-07-17 本地自动化验收结果：

- accessibility/provider contract：2 个文件、69 个测试通过，覆盖工具面板 `Enter`/`Space`、图层移动边界、折叠展开与焦点、完整子树复制、删除确认，以及 zh-CN/en/ja 文案键一致性和代表性挂载。
- Go `go test -count=1 ./...`：9 个 package、868 个测试通过；race 目标 5 个 package、754 个测试通过；`go vet ./...` 无输出并以 0 退出。
- 前端 `npm test -- --maxWorkers=1`：20 个文件、603 个测试通过。
- 前端 production build：16,446 modules transformed，11.30s。独立编辑器 chunk `BuilderEditorView` 为 175.37 kB（gzip 48.30 kB），拖拽隔离 chunk `BuilderDragProvider` 为 93.52 kB（gzip 31.40 kB），编辑器 CSS 为 12.59 kB（gzip 2.70 kB）。
- 个人主页模板 production build：57 modules transformed，314ms；入口 JS 98.45 kB（gzip 40.07 kB），CSS 22.50 kB（gzip 5.32 kB）。
- `git diff --check`：通过，无空白错误。
- 自动化视口覆盖：组件测试覆盖 1440、900、390 px 的能力策略、抽屉/焦点和预览布局；本任务未向真实后端发送 API 请求，API 单元/组件测试使用受控 transport。

基线提示：npm 当前打印 `electron_mirror` 和 `electron_builder_binaries_mirror` 即将在下一主版本停止支持的用户级配置警告；Vitest 挂载异步预览时可能打印 Vue `<Suspense>` experimental 提示。前端构建继续包含现有第三方包的 `use client`/PURE 注释提示，以及主应用和组件预览 chunk 大于 500 kB 的 Vite 提示；独立 Builder chunks 均低于 500 kB。它们不是本次改动引入的编译错误。浏览器设备矩阵、真实 API 请求/响应状态、控制台和 reduced-motion 仍需主代理在运行中的前后端环境实机记录，本手册不伪造未执行证据。

## 回滚

1. 先设置 `VITE_BUILDER_EDITOR_ENABLED=false` 并重新构建前端，使模板目录与编辑器入口停止使用；旧生成器继续工作。
2. 如需停止持久化流量，设置 `BUILDER_PERSISTENCE_ENABLED=false` 并重启后端。不要在回滚应用时删除 Builder 数据。
3. 当前服务要求 004；003 包含创建回执，004 固定历史文档与模板版本的 package version。仅在已备份、确认没有新版本服务实例、并遵循 `docs/builder-persistence-runbook.md` 的破坏性回滚流程时才执行数据库 down。
4. 回滚后验证 `/api/health`、旧生成 API 和 `/templates`，并保留恢复副本供再次启用时人工处理。

## 故障排查

- **模板目录为不可用**：检查两个 feature flag、平台 token、actor、`builder.read` 权限和后端 503 日志。
- **模板可见但不能开始编辑**：检查 `builder.edit`、模板 scope/owner、版本号和 `Idempotency-Key`；不要通过重复改 key 绕过失败回执。
- **编辑器提示模板包不可用**：确认文档的 `templatePackageId` 已注册且版本一致。Phase 3A 默认 provider 为空时这是预期的 fail-closed 状态。本地需要 `test-package` 时同时确认当前是 development build 且显式设置了 `VITE_BUILDER_ACCEPTANCE_PACKAGE_ENABLED=true`；真实个人主页包由 Phase 3B 接入。
- **保存持续重试**：检查网络、5xx、ETag/revision；不要清除 localStorage，先导出恢复副本。409 必须进入冲突流程。
- **抽屉或控件样式异常**：先检查全局 CSS 污染、HMR/旧进程缓存和 Naive UI token；再在 1440、900、390 三档复现。
- **拖拽加载失败**：确认异步 chunk 可访问。用户仍可用图层菜单和键盘移动；不要把 dnd 事件对象传入领域层。
