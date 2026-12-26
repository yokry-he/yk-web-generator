# Studio E：远程创作与设计主题

## P9.1–P9.4 账号版远程创作

仅在持久化账号版启动时读取 `YK_STUDIO_AI_ENABLED=1`、`YK_STUDIO_DEEPSEEK_API_KEY` 和可选的 `YK_STUDIO_AI_MODEL`。默认关闭，模型默认 `deepseek-flash`，另支持 `deepseek-v4-pro`。不要将密钥写入前端环境、配置样例或项目。配置和回退见[后端说明](../../backend/README.md#studio-远程创作可选p91)。

- 同源 Cookie 会话下，`GET /api/studio/ai` 要求 `builder.read`，返回 `{enabled,model?,models?}`，不测试密钥可用性。生成前确认外发内容和费用，`POST /api/studio/ai` 要求 `builder.edit`、合法来源和 CSRF，建议同时带 `X-Studio-Account`。
- 生成请求为 `{"prompt":"...","model":"deepseek-flash"}`，省略 `model` 时采用服务端默认值，非法型号拒绝。系统提示按任务约定返回 `changes`、`pages`、`styles` 或 `flows` 之一。禁止 HTML、代码和链接。输出不可信，客户端须按当前任务白名单、数量、变量和引用再次校验，不能直接执行。示例见[创作提案](P9-writing.md)。
- 后端固定访问 DeepSeek 官方 HTTPS Chat Completions，不跟随跳转、不透传浏览器凭据。使用[官方模型](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)、[JSON 模式](https://api-docs.deepseek.com/zh-cn/guides/json_mode/)和[流式协议](https://api-docs.deepseek.com/zh-cn/api/create-chat-completion/)。逐行读取 NDJSON 的 `delta`，只在收到 `done:true` 和 `usage:{input,output}` 后使用完整结果。断流、取消或 `error` 均丢弃暂存内容；首帧前非 2xx 读取平台 `{code,message}`。不自动重试。
- 每个进程滚动一分钟每账号 6 次、总计 60 次，不跨副本共享。请求体 64 KiB、提示词 32 KiB、接收 10 秒、生成 60 秒、8192 个输出令牌、正文 48000 字节。审计不存提示词、正文或密钥。移除开关并重启即可关闭，无数据迁移。

## 项目主题的保存与渲染

主项目的「项目主题」与「项目数据」里的令牌快照共用现有文档格式。无需迁移或额外服务。工作台按需加载，不依赖本机预览文件或外部接口。

1. `ThemeWorkbench.vue` 复用只读的 `ProposalPreview.vue`，对比原稿与临时设计。新建流程根据蓝图生成页面，仅在确认创建时写入新项目。已有项目由 `useDocument` 通过一次历史操作应用并保存，旧快照提交会被拒绝。
2. `workbenchPalette.ts` 计算实际颜色。`projectTheme.ts` 使用 11 个 `yk-theme-` 前缀的基础样式令牌和图层引用，按需增加 1 个字体令牌，按角色设置区块、文字、按钮、图片、表单和间距。切换主题复用同一组 ID。若超过 64 个令牌上限则不提交。原始字段和设备覆盖不改写；不重写照片及渐变背景。锁定、隐藏、复用源和关联实例不新增绑定；已有受保护图层引用的主题值发生变化时，需先处理相关绑定。共享的页面底色及继承样式仍可能改变这些图层周围的显示。
3. `designSystem.ts` 校验完整的基础颜色与圆角后向作品提供 CSS 变量。设计器、独立预览、交付工程的 `src/site.json` 和访客渲染器使用同一份设计。主题选择面板不打进访客端。
4. 可选的 `design.presentation` 保存布局、过渡、速度、缓动、默认语言和访客切换开关。前端和 Go 服务校验这六项以及可选的页眉、页脚、菜单分组与译文。恢复原有布局、原有动效、100%、标准、简体中文、关闭切换器且无可选内容后移除该字段。未设置时保持原有页面渲染。无需变更数据库结构；登录版先更新后端再更新前端。旧版本严格校验字段，降级前备份并恢复默认、保存相关项目，包含新字段的历史版本需用新版打开。
5. `PresentedPage.vue` 供工作台预览、设计器预览和访客站点共用。展示时识别并替换模板的普通页内导航，保留自定义动作及锁定内容，原始设计图层不变。访客语言仅在当前页面会话内切换，不写入存储。作品配置不会更改 Studio 的界面语言或布局。

交付回归：启动 5182 演示后在仓库根目录分别运行 `npm run test:studio:static -- --offline` 和 `npm run test:studio:static -- --offline --presentation`。前者检查原有导航，后者检查侧栏、移动抽屉、减少动态效果与语言切换；离线构建要求依赖缓存已就绪。

## P8.18 项目主题

1. 在「项目数据 → 样式令牌」中预览浅色或深色。没有令牌时可创建 11 个基础令牌，再在「图层绑定」选择字段；未绑定的直接样式不会自动替换。已有项目建议先「另存当前」保存原配色。
2. 切换单选项只预览。展开变更数量查看新旧值；影响数量按所有页面中实际保存的字段绑定统计，不重复展开实例，不扣除断点、变体或局部覆盖。浅深预设根据颜色令牌名称和主要绑定用途推断角色，不改变非颜色值。混合用途或底色未绑定时需人工检查对比度。
3. 「应用主题」一次提交并可一次撤销。自定义主题保存所有令牌当前值，支持确认覆盖或删除。名称 1–32 个字符，去空白后唯一，最多 8 套。按令牌 ID 匹配，改名仍有效，保存后新建的令牌在切回时保留。已绑定令牌须先解绑才能删除；删除同时清理各方案中的该值及空方案，可撤销。
4. 除文字、背景、边框、内距、间距、圆角和字号外，可绑定四侧外距（0–320 整数）、四角圆角（0–200）、内置字体、字重（400/500/600/700）和行高（1–3）。只用预设字体，不加载远端字体。个别系统缺字时由运行环境回退。

设计快照增加可选 `styleThemes: [{name, values: [{tokenId, value}]}]`；前后端拒绝未知字段、重复或悬空引用、类型错误和越界值。生效值仍在 `styleTokens`，画布、预览、交付共用原投影。交付使用已保存的项目快照，包含主题数据，不提供访客切换器。主题编辑模块仅随项目数据抽屉加载；已核对 `delivery/pack.ts` 包含运行时依赖，无需增加编辑模块。旧稿无需转换；先部署兼容校验端，回滚时保留兼容读取能力或使用变更前备份，旧严格校验器不能读取新字段与令牌类型。

## 本次验证

工作树根目录：

```sh
go test -count=1 -race ./backend/internal/studioai ./backend/cmd/server ./backend/internal/studioproject -run '^TestStudio(AI|Style|Theme)'
npm --prefix frontend test -- p1/designer/tokenPanel.test.ts p1/designer/designSystem.test.ts p1/designer/tokenThemes.test.ts p1/delivery/pack.test.ts --maxWorkers=2
frontend/node_modules/.bin/vue-tsc -p frontend/p1/tsconfig.json --noEmit
```

- 上述 Go 竞态测试、前端 4 文件 33 项和 P1 类型检查通过。HTTP 使用 httptest 与内存模拟传输，覆盖认证、权限、CSRF、限流、逐帧刷新、统计、取消、截断和安全错误。未读取真实密钥，未请求真实模型。
- 在现有 5182 的 `/p1/` 新建隔离浏览器上下文并拦截业务 API；验证创建基础令牌、回车另存、应用深色、恢复自定义值。1440、768、390、320 像素下页面和面板未发现横向溢出。撤销、重做和交付快照由单测验证，未运行完整交付构建或数据库验收。
- 组件库嵌入兼容性与旧宿主验证见[组件复用](Studio-D-notes.md)。
