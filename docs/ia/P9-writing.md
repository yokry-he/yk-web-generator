# P9.1–P9.14：从需求、蓝图到可编辑页面和交互

进入项目设计器，从画布工具栏或命令面板打开「AI 创作」。原「文案提案」入口直接打开改写任务。没有模型也能编辑、预览、生成交付包。

新增入口详见 [P9.15–P9.26](P9.15-26.md)：常驻助手、三版对照、智能排版、设计审查与参考图。

## 从需求创建项目

1. 在[工作台](http://localhost:5182/p1/)选择「新建项目 → 空白项目」，填写项目名，进入第二步，打开「AI 蓝图」。例如输入「顾客在线预约咖啡品鉴，店员核销预约」，点「快速草拟 → 预览草案」。快速草拟是本地规则，不扣模型额度。
2. 按项选择目标、页面、角色、数据对象和业务规则。列表只追加，不重排、不删除。替换已有目标或规则默认不选。点「采用所选」只更新草稿。已有项目在概览也能打开「AI 蓝图」，继续编辑、撤销本次修改或保存；新增页从空白开始，已有设计不会被生成结果替换。
3. 仅新项目可以「按蓝图生成页面」，一次 1 至 5 页。切换提案页面及桌面、手机预览，核对后点「采用并创建」。页名、顺序与数量须与蓝图一致。链接由本机解析，预约项目只在对应页生成一个预约组件。生成内容为示例，不会创建真实预约或自动发布。取消或保存失败不把临时设计写入草稿。超过 5 页仍可直接建项，按需在设计器中继续创作。
4. 蓝图请求只包含本次需求；多页请求包含补充要求、项目名、类型、目标、页面、角色、数据对象名称和规则，不附带项目 ID、设计树或业务记录。文本检查不能替代人工脱敏，外发前请核对完整请求。手动导入蓝图的示例：

```json
{"goal":"介绍展览内容","pages":["首页","展览详情"],"roles":["访客"],"data":[],"rules":""}
```

五个字段必填。目标不能为空，目标和规则各限 600 个字符。三个列表各限 40 项，组内名称去重、单行、每项最多 16 个字符，页面至少一项。页面设计另用下方的区块提案格式。新旧项目共用现有存储结构；回退时可继续使用手动蓝图、设计器和已经生成的原生图层。

## 在设计器中创作

1. 打开[本机演示](http://localhost:5182/p1/)，进入设计器，选「AI 创作 → 新建页面 → 品牌官网 → 快速草拟 → 预览草案」。快速草拟是本地规则，不调用模型。
2. 在提案中勾选需要的页面和区块，在桌面与手机预览间切换。导航仅指向将采用的页面，重名会自动区分。决定保留现有入口、在当前页追加入口链接或将新页设为首页，不会删除已有页面。
3. 应用后可继续调整每个原生图层。「追加区块」在单选所在顶层之后插入，其他情况追加到当前页尾部。看板中的示例数据不是真实业务数据。
4. 整次应用只产生一条历史记录，可撤销、重做。预览、取消、失败均不写入项目。审阅期间原稿或选区变化时，重新打开提案；不强行覆盖。
5. 「改写文案」可逐条查看和选择，默认不采纳。跳过锁定、初始隐藏、共享源及其子树、实例、带局部格式的文案、超长文案、表单和数据集。

## 局部重设计和交互编排

单选或多选图层后，从「AI 修改选区」、右键菜单、窄屏「图层操作」或命令面板的「AI 选区」进入局部重设计、改写文案或交互编排。快捷入口固定选区；选区、文档、画布断点或权限改变后旧提案失效。选区内没有适用目标时不会扩展到整页。关闭后焦点返回画布。要调整参考范围，使用常规「AI 创作」。

- **局部重设计**：选中图层或容器，在「AI 创作」中调整范围和桌面、平板或手机断点。试用清新、暖调或鲜明配色，或在 DeepSeek 下用编号描述改动，如「L3 设为 32px」。在原稿与提案间切换，按图层核对差异再勾选。预览设备不会改变写入断点。每次最多 24 个可编辑图层，跳过锁定、隐藏、共享源和实例，保护令牌绑定及局部文字格式。
- **交互编排**：选中按钮、表单或其容器，指定触发器、目标和执行顺序。每次最多 12 个触发器，每个最多 8 步。支持按容器可见性判断，再执行显示、隐藏、切换、滚动、提示或站内跳转。跳转结束流程。检查诊断提示，逐步试演、重置再调整；试演不实际提交表单。替换旧行为或有风险提示的项目默认不勾选。
- **请求边界**：上述两种任务只提供本次可用的匿名编号、类型和必要的样式或状态信息，名称映射留在本机。用「插入对象编号」引用目标，不要填写真实链接、联系方式或表单数据。选区或原稿变化后重新生成。只应用审核通过的编辑器命令，取消预览不写入项目，可用一次撤销回退已应用的整批修改。

## P9.9 至 P9.14：从检查到交付

1. **P9.9 布局修复**：在当前画布打开「布局检查」。依据实际尺寸定位越界、截断、间距及按钮热区等问题。「预览修复」仅对有明确修复方式的对象开放，核对后「确认修复」只写入当前断点，可撤销。页面、尺寸或问题变化时先复检。「AI 调整」打开固定选区的改版面板并预填要求，不自动发出请求。间距阈值是提示，不强制修改。
2. **P9.10 方案记录**：设计器六类创作任务共用最近 8 份不重复的有效提案。打开「方案记录」查看当前范围，选择两份「对比方案」，按对象编号或页面及区块位置看差异。「重新审阅」重新校验并恢复任务默认勾选规则，不会直接改动原稿。可单独清空当前范围。记录仅存在本次设计器内存中，按文档快照、任务和目标范围隔离，退出、刷新或账号变更后不会带到新会话。它不替代已保存的项目版本，蓝图向导不在记录范围内。
3. **P9.11 画布响应**：行内编辑时只切换文字层及祖先的原生拖动状态，不改写整页图层。退出后恢复焦点与拖放。见[千层验收口径](P8.14.md)。
4. **P9.12 多轮续改**：在提案上点「继续修改」，例如首屏先选暖调，再分别输入「标题居中」「标题字号改为 29px」。本机快速草拟只解释局部改版的有限样式要求。其他任务可用手动导入、DSH 或可用模型。续改以选中版本的完整提案为基础，不是只对已勾选行续改；「独立创作」断开关联。会把上一版经校验的数据与本轮要求一起放进请求，不附加历史指令、图层映射或勾选状态。合并请求限 32 KiB，远端按轮确认，DSH 按轮换编号。
5. **P9.13 全站换肤**：从「AI 创作 → 全站换肤」或「项目数据 → 样式令牌 → AI 全站换肤」进入。选青瓷、书卷、钴蓝，或导入形如 `{"tokens":[{"key":"T1","value":"#146752"}]}` 的候选值。编号必须来自当前请求，既有令牌影响所有引用页；新增绑定只针对目标页，未确定目标页时不增加绑定。受保护引用不会被全局改写；保留断点覆盖和已存主题。默认未勾选，先核对各页与配色对比，再选择需要的令牌，一次应用、一次撤销。
6. **P9.14 交付预检**：项目概览打开「交付工程」，自动核对页面可达性、按钮及流程、三端固定尺寸、可访问名称和图片。按问题类别筛选和分页，依据页面、图层位置和建议修改后复检。每张图片最多等待 5 秒，同时检查最多 4 张；关闭时取消。预检只读，不改变下载校验、不自动部署；三端估算和条件路径不能替代实际预览。

以上功能沿用原文档结构和设计器命令，无数据库迁移。回退时可继续使用手动编辑和原有交付流程。账号版远端换肤需同步更新并重启 Go 服务；旧版不识别 `tokens`，请改用本地预设或手动导入。

## 输入与隐私

- **参考范围**：新建和追加选「项目」时只取项目名、目标、页面名，选「页面 / 选区」最多取 12 处文案摘要，页面模式还含页面名。改写取所选范围内最多 12 条原文，项目模式用当前页原文并补充项目摘要。提示词含用户输入，请检查「查看请求」中的完整内容。不要输入密钥或个人敏感信息。
- **本机生成**：检查浏览器 [Prompt API](https://developer.chrome.com/docs/ai/prompt-api) 的中文能力，不主动下载模型，不自动改走远端。实际可用性取决于浏览器和设备。
- **DeepSeek**：仅[账号版](http://localhost:5183/studio/)提供。选择该选项时检查服务状态，须确认本次请求和可能费用后才会发送。每次生成、失败重试或停止后重发均需重新勾选。生成中可停止，完成后显示已知用量。「本页远端」可设置[累计用量暂停阈值](P9.27-42.md)，不替代服务商账单。超时、限流、断流或非法回复不采纳，不自动重试。取消不会退回服务商已经计算的用量。
- **手动导入**：可自行编写 JSON 或先复制请求再粘贴完整回复。复制会把请求写入系统剪贴板。提案、模型状态、密钥不会作为项目字段保留；只有应用后的内容进入保存和交付。

## DSH 交接

演示版和账号版的蓝图规划、按蓝图生成页面和设计器六种任务都支持手动往返 DeepSeek Harness（DSH）。不必在 Studio 配置密钥，也不会启动本机程序、自动读取剪贴板或调用模型接口。

1. 在蓝图面板或「AI 创作」选择任务，填写要求，选择「DSH 交接」。检查展开的完整请求和参考资料，确认可以外发后点击「复制 DSH 请求」。剪贴板权限受限时可直接选中请求手动复制。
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

在蓝图面板或「设计器 → AI 创作 → 选择任务 → DeepSeek → 模型」切换。蓝图、页面、区块、文案、改版、交互和换肤都使用结构化文本输出，仅展示服务端开放的当前两款 `deepseek-flash` 和 `deepseek-v4-pro`，不重复展示历史别名。下拉框的版本标注来自官方模型表，并非锁定上游版本；调用仍使用稳定的 API 名称。初始采用后端默认值（未设置时为 Flash），各任务在本页内分别记住选择，刷新后恢复默认。切换型号会清空旧提案和发送确认，生成中可先停止再切换。参见[官方模型与价格](https://api-docs.deepseek.com/quick_start/pricing/)及[后端配置](../../backend/README.md#studio-远程创作可选p91)。未配置时默认关闭；关闭开关并重启即可回退，已应用的页面仍可编辑，无需数据库迁移。

同源 `GET /api/studio/ai` 返回启用状态，启用时附带默认型号和候选列表，不验证密钥或余额。经授权的 `POST` 接收 `prompt` 和可选的 `model`；未指定时使用后端默认值。旧版服务仅返回默认型号时，前端不发送新字段。响应按 NDJSON 分帧传输。[账号、权限、限流及失败约定](Studio-E-notes.md)由服务端统一处理。`CreationSource.vue` 管理来源与取消，`aiProvider.ts` 处理模型与流。完整提案由 `creationPlan.ts`、`writingReview.ts`、`redesign.ts`、`flowProposal.ts` 或 `themeProposal.ts` 复核；`ProposalPreview.vue` 隔离预览，`flowDiagnostics.ts` 复用手动编排的诊断规则。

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
npm --prefix frontend test -- p1/designer/layout p1/designer/largeLayers p1/designer/proposalJournal p1/designer/themeProposal p1/delivery
npm --prefix frontend test -- p1/designer/handoff.test.ts p1/designer/creationSource.test.ts
npm --prefix frontend test -- p1/blueprint p1/designer/blueprintPages.test.ts p1/designer/selectionQuickAi.test.ts
go test -race ./backend/internal/studioai ./backend/cmd/server -run 'TestStudioAI'
node scripts/acceptance/studio-blueprint.mjs
node scripts/acceptance/studio-designer-quick-ai.mjs
node scripts/acceptance/studio-layout-repair.mjs
node scripts/acceptance/studio-ai-conversation.mjs
node scripts/acceptance/studio-theme-ai.mjs
node scripts/acceptance/studio-delivery-check.mjs
node scripts/acceptance/studio-designer-next.mjs --performance --large --budget
node scripts/acceptance/studio-designer-next.mjs --writing
node scripts/acceptance/studio-designer-next.mjs --creation
node scripts/acceptance/studio-designer-next.mjs --revision
node scripts/acceptance/studio-designer-next.mjs --handoff
node scripts/acceptance/studio-designer-next.mjs --creation --sandbox
node scripts/acceptance/studio-designer-next.mjs --revision --sandbox
```

不带 `--sandbox` 的浏览器检查使用 5182 演示。最后两项在专用 5183 沙箱中创建验收项目并真实保存、刷新；DeepSeek 网络响应由测试拦截模拟，不验证真实模型质量，不消耗密钥额度。
