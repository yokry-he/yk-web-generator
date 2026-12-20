# P9.1–P9.5：从提案到可编辑页面和交互

进入项目设计器，从画布工具栏或命令面板打开「AI 创作」。原「文案提案」入口直接打开改写任务。没有模型也能编辑、预览、生成交付包。

## 第一次试用

1. 打开[本机演示](http://localhost:5182/p1/)，进入设计器，选「AI 创作 → 新建页面 → 品牌官网 → 快速草拟 → 预览草案」。快速草拟是本地规则，不调用模型。
2. 在提案中勾选需要的页面和区块，在桌面与手机预览间切换。导航仅指向将采用的页面，重名会自动区分。决定保留现有入口、在当前页追加入口链接或将新页设为首页，不会删除已有页面。
3. 应用后可继续调整每个原生图层。「追加区块」在单选所在顶层之后插入，其他情况追加到当前页尾部。看板中的示例数据不是真实业务数据。
4. 整次应用只产生一条历史记录，可撤销、重做。预览、取消、失败均不写入项目。审阅期间原稿或选区变化时，重新打开提案；不强行覆盖。
5. 「改写文案」可逐条查看和选择，默认不采纳。跳过锁定、初始隐藏、共享源及其子树、实例、带局部格式的文案、超长文案、表单和数据集。

## 局部重设计和交互编排

- **局部重设计**：选中图层或容器，在「AI 创作」中调整范围和桌面、平板或手机断点。试用清新、暖调或鲜明配色，或在 DeepSeek 下用编号描述改动，如「L3 设为 32px」。在原稿与提案间切换，按图层核对差异再勾选。预览设备不会改变写入断点。每次最多 24 个可编辑图层，跳过锁定、隐藏、共享源和实例，保护令牌绑定及局部文字格式。
- **交互编排**：选中按钮、表单或其容器，指定触发器、目标和执行顺序。每次最多 12 个触发器，每个最多 8 步。支持按容器可见性判断，再执行显示、隐藏、切换、滚动、提示或站内跳转。跳转结束流程。检查诊断提示，逐步试演、重置再调整；试演不实际提交表单。替换旧行为或有风险提示的项目默认不勾选。
- **请求边界**：上述两种任务只提供本次可用的匿名编号、类型和必要的样式或状态信息，名称映射留在本机。用「插入对象编号」引用目标，不要填写真实链接、联系方式或表单数据。选区或原稿变化后重新生成。只应用审核通过的编辑器命令，取消预览不写入项目，可用一次撤销回退已应用的整批修改。

## 输入与隐私

- **参考范围**：新建和追加选「项目」时只取项目名、目标、页面名，选「页面 / 选区」最多取 12 处文案摘要，页面模式还含页面名。改写取所选范围内最多 12 条原文，项目模式用当前页原文并补充项目摘要。提示词含用户输入，请检查「查看请求」中的完整内容。不要输入密钥或个人敏感信息。
- **本机生成**：检查浏览器 [Prompt API](https://developer.chrome.com/docs/ai/prompt-api) 的中文能力，不主动下载模型，不自动改走远端。实际可用性取决于浏览器和设备。
- **DeepSeek**：仅[账号版](http://localhost:5183/studio/)提供。选择该选项时检查服务状态，须确认本次请求和可能费用后才会发送。请求变化要重新勾选。生成中可停止，完成后显示用量。超时、限流、断流或非法回复不采纳，不自动重试。取消不会退回服务商已经计算的用量。
- **手动导入**：可自行编写 JSON 或先复制请求再粘贴完整回复。复制会把请求写入系统剪贴板。提案、模型状态、密钥不会作为项目字段保留；只有应用后的内容进入保存和交付。

## DSH 交接

演示版和账号版的五种任务都支持手动往返 DeepSeek Harness（DSH）。不必在 Studio 配置密钥，也不会启动本机程序、自动读取剪贴板或调用模型接口。

1. 在「AI 创作」选择任务，填写要求，选择「DSH 交接」。检查展开的完整请求和参考资料，确认可以外发后点击「复制 DSH 请求」。剪贴板权限受限时可直接选中请求手动复制。
2. 在 DSH 新会话选择模型，粘贴并发送。建议使用空目录和不带工具的会话，避免附带其他文件。实际发送及费用由 DSH 和所选服务商处理。
3. 将完整回复粘回「DSH 回复 JSON」，点击「审阅提案」。在预览中确认变更后再应用。修改要求、切换来源或重新打开面板后，请重新复制请求，不要手改编号复用旧回复。

`handoff.ts` 仅接受含本次 `requestId` 和对象 `proposal` 的 JSON，也允许单个 json 代码块。上限为 48,000 个 UTF-16 码元（含围栏和空白），拒绝重复字段、过深嵌套和不匹配的编号。编号用于避免误用旧回复，不证明身份；提案仍须通过原任务的结构、范围和应用校验。普通「手动导入」直接使用下方示例格式，不加交接字段。切回原来源即可停用交接，不涉及项目格式或后端迁移。

## 可选的远端配置

仅本机登录沙箱（5183）会从仓库外的 `~/.config/yk-studio/deepseek.env` 读取以下三项。建议目录权限 700、文件权限 600。只在此私有文件中填入密钥，不要写进聊天、项目文件或前端环境。已有进程环境变量优先。更改后停止原沙箱，再从仓库根目录执行 `npm run dev:studio:sandbox`；一般后端部署直接注入私有环境变量并重启。

```dotenv
YK_STUDIO_AI_ENABLED=1
YK_STUDIO_AI_MODEL=deepseek-flash
YK_STUDIO_DEEPSEEK_API_KEY=
```

在「设计器 → AI 创作 → 选择任务 → DeepSeek → 模型」切换。页面、区块、文案、改版和交互都使用结构化文本输出，仅展示服务端开放的当前两款 `deepseek-flash` 和 `deepseek-v4-pro`，不重复展示历史别名。下拉框的版本标注来自官方模型表，并非锁定上游版本；调用仍使用稳定的 API 名称。初始采用后端默认值（未设置时为 Flash），各任务在本页内分别记住选择，刷新后恢复默认。切换型号会清空旧提案和发送确认，生成中可先停止再切换。参见[官方模型与价格](https://api-docs.deepseek.com/quick_start/pricing/)及[后端配置](../../backend/README.md#studio-远程创作可选p91)。未配置时默认关闭；关闭开关并重启即可回退，已应用的页面仍可编辑，无需数据库迁移。

同源 `GET /api/studio/ai` 返回启用状态，启用时附带默认型号和候选列表，不验证密钥或余额。经授权的 `POST` 接收 `prompt` 和可选的 `model`；未指定时使用后端默认值。旧版服务仅返回默认型号时，前端不发送新字段。响应按 NDJSON 分帧传输。[账号、权限、限流及失败约定](Studio-E-notes.md)由服务端统一处理。`CreationSource.vue` 管理来源与取消，`aiProvider.ts` 处理模型与流。完整提案由 `creationPlan.ts`、`writingReview.ts`、`redesign.ts` 或 `flowProposal.ts` 复核；`ProposalPreview.vue` 隔离预览，`flowDiagnostics.ts` 复用手动编排的诊断规则。

## 手动导入示例

新建 1–5 页，追加时只提交一页，每页 1–8 个区块。支持 `nav`、`hero`、`features`、`pricing`、`contact`、`booking`、`chart`、`table`、`faq`。图表数值用 1–7 位非负整数文本。禁止额外字段、HTML、脚本、外部链接和模板变量。

```json
{"pages":[{"name":"经营分析","blocks":[{"kind":"chart","title":"访问趋势","description":"示例数据","items":[{"label":"一月","value":"1200"},{"label":"二月","value":"1800"}]}]}]}
```

改写的编号对应本次请求的原文，不能越界或重复，每条 1–500 字，保留原有变量引用。

```json
{"changes":[{"key":"T1","text":"探索春季系列"}]}
```

局部样式和交互各自导入一个对象。编号以本次「查看请求」为准，样式字段必须在对应图层的 allowed 范围内。

```json
{"styles":[{"key":"L3","style":{"fontSize":32}}]}
```

```json
{"flows":[{"key":"T1","steps":[{"action":"show","target":"S2","condition":{"section":"S2","state":"hidden"}},{"action":"scroll","target":"S2"}]}]}
```

## 验证

```sh
npm --prefix frontend test -- p1/designer/writingReview.test.ts p1/designer/localWriting.test.ts p1/designer/creationPlan.test.ts p1/designer/aiProvider.test.ts
npm --prefix frontend test -- p1/designer/redesign.test.ts p1/designer/flowProposal.test.ts p1/designer/flowDiagnostics.test.ts p1/designer/proposalPreview.test.ts
npm --prefix frontend test -- scripts/studio-ai-env.test.mjs
npm --prefix frontend test -- p1/designer/handoff.test.ts p1/designer/creationSource.test.ts
go test -race ./backend/internal/studioai ./backend/cmd/server -run 'TestStudioAI'
node scripts/acceptance/studio-designer-next.mjs --writing
node scripts/acceptance/studio-designer-next.mjs --creation
node scripts/acceptance/studio-designer-next.mjs --revision
node scripts/acceptance/studio-designer-next.mjs --handoff
node scripts/acceptance/studio-designer-next.mjs --creation --sandbox
node scripts/acceptance/studio-designer-next.mjs --revision --sandbox
```

不带 `--sandbox` 的浏览器检查使用 5182 演示。最后两项在专用 5183 沙箱中创建验收项目并真实保存、刷新；DeepSeek 网络响应由测试拦截模拟，不验证真实模型质量，不消耗密钥额度。
