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

- 主工作台框架由 `layouts/AppShell.vue` 负责装配，具体区域拆分为 `layouts/AppSidebar.vue`、`layouts/AppTopbar.vue`、`layouts/AppContent.vue` 和 `layouts/AppFooter.vue`。业务路由页面通过 `AppContent` 的 `<slot />` 注入，页面自身不应重复实现全局品牌区、侧边导航、面包屑、语言/主题工具按钮和底部框架信息。
- 主工作台框架使用 flex 布局：`AppShell` 是横向 flex 容器，侧边栏固定宽度，右侧 `workspace` 是纵向 flex 容器。`AppTopbar` 和 `AppFooter` 固定占位，`AppContent` 占满中间剩余高度。
- `AppContent` 是业务路由的唯一滚动容器，应使用 `overflow: auto`，并统一承担 12px 内容区内边距。业务页面根容器例如 `generator-workspace`、`management-view` 不再重复设置外层 padding，避免双层留白。
- 桌面端侧边栏必须支持展开和收起。收起状态只保留稳定尺寸的品牌标识、导航圆点和折叠按钮，避免挤压主内容；导航项仍需保留可访问名称。
- 主工作台框架不在顶部、左右边缘额外保留外圈间隙，顶部面包屑工具条固定在主区域顶部并贴齐内容宽度，底部 footer 固定在右侧工作区底部；业务页面需要的内部留白应由页面自身的面板、列表或表单容器承担。
- 移动端不得直接堆叠完整桌面侧边栏。移动端使用紧凑顶部栏承载品牌和菜单按钮，导航内容默认收起，展开后再显示路由入口和最近记录，确保首屏优先展示当前页面核心内容。
- 头像、品牌标识、图标按钮、导航圆点等固定视觉元素需要设置稳定宽高和 `flex` 不压缩规则，避免响应式布局中变形。
- 工作台默认视觉风格为现代产品工作台：浅底、深墨绿文字、低饱和浅色多色主题、轻量 matte surface 和克制的信息层级。新增页面应优先复用 `styles.css` 中的 `--fresh-*`、`--surface-*`、`--accent`、`--accent-warm`、`--accent-cool`、`--accent-sun`、`--ink`、`--muted`、`--surface-glass`、`--line-soft`、`--shadow-panel` 和 `--color-rail` 等 token，避免新增高饱和大面积色块、图纸网格背景、笨重虚线空框或旧式后台卡片堆叠。
- 业务页面应优先复用现有业务 class 形成统一视觉：`management-view` 承担页面节奏，`management-panel` 承担主要工作台 surface，`panel-heading` 承担标题和操作区，`records-table` / `PaginatedDataTable` 承担列表，`empty-state` 承担空状态，`stats-grid` 承担指标区。不要为每个页面复制一套互不相干的卡片、表格和空状态样式。
- 生成器页面保持“上方流程条 + 左侧输入配置 + 右侧输出预览”的工作流结构；流程条、输入区、输出区、模板/预设/主题选择卡片需要使用同一套多色浅色 token 表达层级，避免把生成器做成和资产管理页割裂的单独视觉体系。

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

## 变更验证

前端代码改动完成后，至少运行：

```bash
npm test -- --run src/features/auth
npm run build
```

如果只改文档，可不运行构建，但需要确认 Markdown 内容清晰、无冲突。
