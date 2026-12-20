# Frontend Agent Guidelines

本文件约束前端项目后续开发方式。修改 `frontend` 代码时优先遵循这里的规则，并结合现有代码风格逐步演进。

## 工程目录

前端代码需要按标准工程化方式分层，避免把业务、组件、工具函数都堆在单个文件中。推荐目录结构：

```text
src/
  assets/          静态资源
  components/      跨业务公共组件
  composables/     可复用组合式逻辑
  constants/       常量和枚举
  features/        按业务功能拆分的模块
  layouts/         页面框架和布局组件
  i18n/            vue-i18n 配置、语言元信息和 locales/*.json
  router/          vue-router 路由定义、路由元信息和导航映射
  views/           路由级页面入口，尽量只做页面组合
  services/        API 请求和数据适配
  styles/          全局样式、变量和样式工具
  theme/           主题生成、主题预览和主题适配
  types/           跨模块共享类型
  utils/           纯工具函数
```

如果现有代码还没有对应目录，可以在相关功能改造时逐步迁移，不要为了建目录做大范围无关重构。

## 代码原则

- 代码尽可能优化和精简，删除重复逻辑和临时性写法。
- 单个组件只承担清晰职责，复杂页面拆成容器组件、展示组件和业务 hooks。
- 公共组件保持低耦合，通过 props、事件和 slot 传递数据，不直接依赖具体页面状态。
- 可复用计算逻辑优先放到 `composables/`、`utils/` 或功能模块内部工具文件。
- 类型定义集中、明确，避免在模板或渲染函数中散落大量隐式结构。
- 样式优先使用已有设计变量，避免重复定义一套视觉体系。
- 菜单和页面切换必须由 `vue-router` 驱动，不使用页面内 `activeView` 之类的局部状态模拟路由。
- 路由路径、菜单分组、菜单文案 key 应集中维护，避免在模板中散落硬编码路径。
- 多语言使用 `vue-i18n`，每种语言维护在独立 JSON 文件中，例如 `src/i18n/locales/zh-CN.json`，不要再把所有语言文案堆在单个 TypeScript 对象里。

## 工作台框架约定

- 新增工作台页面时，主体应随导航以外的实际可用空间伸缩，和项目列表对齐。不要用固定窄栏包住整个页面；仅限制需要控制行长的局部内容。宽屏优先分栏，窄屏自动堆叠。P1 使用共享的 `.page` 容器和 `@container workspace`，同时验证宽屏顶栏、桌面侧栏和手机布局。
- 主工作台由 `layouts/AppShell.vue` 装配。顶栏、侧栏、分区导航、内容区分工；同一份 `appRouteMeta` 决定菜单项、分组和真实路由。侧栏、窄栏、顶栏三种布局只切换导航，不按布局或风格为路由视图设置 `key`，避免丢失表单、筛选、分页及滚动状态。
- 主框架始终使用 flex。`AppContent` 为业务路由的共享滚动容器；顶部工具条固定占位，不在每个页面复制工具条或重复加外层内边距。向下滚动超过 400px 才显示回到顶部按钮，并遵守减少动画偏好。
- 981px 起可用桌面布局。分组侧栏可手动收起；窄栏使用固定尺寸语义图标，支持悬浮及焦点提示；单行顶栏的分区按钮展开下拉导航，只有二级链接触发路由跳转。较窄视口统一为右上角菜单按钮加导航抽屉，桌面布局偏好保留至视口恢复。
- 头像、品牌标识、图标按钮、导航圆点等固定视觉元素需要设置稳定宽高和 `flex` 不压缩规则，避免响应式布局中变形。
- 工作台默认采用纸白工作室、分组侧栏、舒适密度。在顶栏点击「工作台外观」打开右侧抽屉，样式、布局和密度独立。预览使用临时草稿；应用后本机记忆，取消、遮罩或 Esc 丢弃草稿。「恢复默认」同样需要应用。该偏好不写入蓝图、数据库、生成产物、独立预览或访客页面。
- 验证外观切换：启动本地工作台并准备仓库验收脚本使用的 Playwright/Chromium 后，在仓库根目录运行 `node scripts/acceptance/workbench-appearance.mjs`。默认地址为 `http://localhost:5180`，其他本机端口通过 `YK_APPEARANCE_ORIGIN` 指定。脚本使用独立浏览器会话；需要登录时读取本地开发账号配置，不修改业务数据。
- 偏好契约和版本化存储在 `features/appearance/useAppearance.ts`；浏览器键为 `yk-generator-appearance`，未识别数据回退到默认，存储不可用时仍可操作。业务样式复用 `workbench-skins.css` 的语义变量；Naive UI 通过局部 `NConfigProvider` 和 `naiveTheme.ts` 接收主题，不通过覆盖组件内部 DOM 换肤。
- 业务页面应优先复用现有业务 class 形成统一视觉：`management-view` 承担页面节奏，`management-panel` 承担主要工作台 surface，`panel-heading` 承担标题和操作区，`records-table` / `PaginatedDataTable` 承担列表，`empty-state` 承担空状态，`stats-grid` 承担指标区。不要为每个页面复制一套互不相干的卡片、表格和空状态样式。
- 生成器按基础信息、配置、交付三个步骤组织。阶段入口与「下一步」使用相同校验；仅挂载当前步骤，已填内容保存在表单状态。失败聚焦对应字段，切换成功聚焦新步骤标题。生成及交付反馈放在触发操作附近。
- 个人站与源码项目使用 `ProjectLibrary` 和 `ProjectLibraryRow`；整行保留真实链接，名称、版本与更新时间在窄屏仍可读。源码项目打开详情时只滚动工作台内容区，返回列表恢复焦点。复测命令和夹具见[工作台交互审查](../docs/ia/WORKBENCH-UX-REVIEW.md)。

## 单页编辑器技术验证

主项目以[主平台产品蓝图](../docs/ia/STUDIO-PLATFORM.md)为规划依据。`studio/index.html`（账号版）和 `p1/index.html`（本机演示）共用 `p1/main.ts`，演示不得访问业务 API。页面层通过 `studio.ts` 保存，设计操作经 `p1/designer/engine.ts`，同步维护 Go 端文档校验。流程与命令见[主平台设计器](../docs/ia/STUDIO-DESIGNER.md)。下列约定只适用于单页实验，不将作品集模型作为主平台所有应用的模型。

- 路由 `/studio-v2/:projectId?` 复用认证守卫，由 `App.vue` 直接渲染；不初始化旧工作台状态。所有业务模块位于 `src/features/studio-v2/`。保留旧项目与新文档的边界，不把本机示例写入旧接口。
- `editor/useDocument.ts` 通过不可变替换更新 `model/` 的 schema 1 文档，历史按字段合并连续输入。选择、设备和面板不写入文档。新增区块时同步修改校验、编辑面板、真实访客组件和导出检查；不要复制一套仅用于预览的 HTML。
- `drafts/` 按登录账号和项目 ID 读写 IndexedDB；异常和冲突不得静默覆盖。图片只保留压缩内容。编辑器主题与网站主题独立，预览与 `export/` 复用 `runtime/PortfolioSite.vue` 和 `runtime/site.css`，访客样式不得依赖工作台变量。
- 启动、限制、数据结构、回滚与浏览器验收见[单页实验交付说明](../docs/ia/STUDIO-V2-PLAN.md)。修改前后运行 `npm test -- src/features/studio-v2`，另从仓库根目录运行 `node scripts/acceptance/studio-v2.mjs`。

## 列表规范

列表需要符合当前主题页面的交互要求：

- 列表默认使用 Naive UI 组件开发，优先使用 `NDataTable`、`NPagination`、`NButton`、`NPopover`、`NPopconfirm`。
- 所有业务列表都需要支持分页；即使当前数据量小，也应保留分页能力。
- 带分页的列表应优先封装成公共组件，例如 `components/PaginatedDataTable.vue`，统一处理分页状态、每页数量、空状态和表格滚动。
- 删除操作必须有二次确认，优先使用 Naive UI 的 `NPopconfirm`。
- 操作列按钮组需要封装成公共组件，例如 `components/TableActionGroup.vue`。
- 操作列默认只展示两个高频按钮，其余按钮放入省略按钮弹层中。
- 如果省略弹层中的按钮全部是不可点击状态，则不显示省略按钮，也不渲染弹层。
- 操作列需要保持紧凑，避免撑宽表格；必要时使用固定列和横向滚动。

## 主题页面约定

- 主题主页面只展示主题列表和分页，不在主页面展开新增或编辑表单。
- 新增、查看详情、编辑等操作在右侧抽屉中完成。
- 内置主题不允许删除；自定义主题删除需要二次确认。
- 查看详情模式应为只读状态，不允许产生临时可编辑但不可保存的交互。
- 主题列表行内需要清晰展示主题名称、类型、组件库、关键颜色令牌和操作。
- 颜色主题构建器应作为 `theme/` 下的独立组件维护；从模板入口进入时使用模板传入的技术栈和组件库集合，单独访问主题页时再让用户选择技术栈和组件库。
- 颜色主题支持多个 seed 色和多个组件库。旧字段 `componentLibrary` / `componentTheme` 只表示主组件库，新字段 `componentLibraries` / `componentThemes` 表示完整覆盖集合。
- 颜色主题的语义色必须从当前主色派生：`info` 与组件主色保持一致，`success`、`warning`、`danger`、`error` 保留原有语义辨识度，但需要在色相、饱和度和明度上适度吸收主色，避免组件库状态色与品牌主色割裂。
- 多组件库主题只能覆盖同一前端技术栈内的组件库；切换 Vue/React 时需要自动剔除不匹配的组件库，避免生成无效 adapter。
- 主题构建抽屉中的组件库示例区固定放在页面底部，避免挤占主题色、组件库输出和代码预览的主要编辑区域。
- 完整组件库预览使用真实路由 `/themes/preview`，但不加入侧边导航主菜单；入口由主题构建器的“打开完整预览”按钮触发，并在浏览器新标签页打开。该路由需要通过 `meta.standalone` 脱离 `AppShell`，保持整页预览体验，避免被工作台菜单框架包裹。
- 组件库预览统一复用 `ComponentThemePreview`，抽屉内使用紧凑模式，完整预览页使用 full 模式，并按当前选中的全部组件库逐个展示。扩展示例时优先在共享预览组件中补齐，不要在抽屉和完整页面分别复制实现。
- 完整预览页需要承担主题覆盖验收职责，至少展示语义色、表面色、文本色、边框色、状态色的 token 覆盖矩阵，并按基础、表单、数据、导航、反馈等类别展示组件库真实控件。

## 认证页面约定

- `/login` 必须保持独立于 `AppShell`，受保护路由仍默认拒绝匿名访问；白名单只在 `features/auth/routes.ts` 维护。
- 密码和 OTP 的敏感字段在请求构造后立即清空。请求必须可取消、带有有界超时，并用 authentication state 对象身份/attempt gate 拒绝卸载后或新会话之后的迟到响应。
- OTP 渠道只能由 `GET /api/auth/config` 显式启用；未配置渠道保持可见但不可操作，不得在前端伪造 provider URL 或验证码。
- OTP 子表单负责渠道切换、目标保存、challenge/countdown 与验证码清理；页面容器负责 API、稳定错误映射、Cookie session 接受和安全 redirect。终态 challenge 错误必须失效当前 challenge。
- 登录表单继续优先使用 Naive UI，并通过 `input-props` 把 `id`、`name`、autocomplete、ARIA 关联落到真实 input；新增文案必须同步 `zh-CN`、`en`、`ja`。

- 登录主题与明暗基础 token 统一维护在仓库根目录的 backend/internal/authn/login-themes.json。主题本地化名称与说明随目录保存。前端 brandAssets.ts 组装资源，loginTheme.ts 映射组件样式。开发模式下保存目录与原图后刷新登录外观设置页，Vite 校验衍生图并与 Go 共享本地快照。正式构建使用内置目录。发布接口与访客读取封装在 `features/auth/appearancePublication.ts`，维护及回退行为见 `docs/auth-login-brand-assets.md`。
- 在仓库根目录运行 `bash scripts/acceptance/run.sh login-appearance` 可用临时 MySQL 和两个独立 Chromium 会话验证从管理员应用到匿名访客切换的完整流程。

## 变更验证

前端代码改动完成后，至少运行：

```bash
npm test -- --run src/features/auth
npm run build
```

如果只改文档，可不运行构建，但需要确认 Markdown 内容清晰、无冲突。
