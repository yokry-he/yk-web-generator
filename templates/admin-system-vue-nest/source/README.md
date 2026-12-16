# $M{brand.name} · Admin Bloom

开发前复制 .env.example 为 .env 并配置独立 MySQL 数据库。npm run dev 会生成 Prisma Client、执行迁移并启动前后端。仅在全新的演示库需要样例账号时显式执行 ADMIN_ALLOW_DESTRUCTIVE_SEED=true npm run db:seed，该命令会重置演示数据。工作台静态预览展示登录界面，登录及业务接口需要运行 NestJS 服务。

Admin Bloom 是 `yk-web-generator` 的后台系统商业模版示例。它不是单屏截图，而是一个可运行的 Vue 3 + Naive UI 管理控制台，并配套 NestJS + Prisma + Docker MySQL 后端，用于展示后台类项目常见的工程结构、业务页面、数据层和交互模式。

## 文档导航

如果你是第一次接触这个模板，建议按下面顺序阅读：

- [设计文档](./docs/design.md)：说明项目定位、整体架构、菜单资源、权限、组织架构、通用列表、响应式和打包设计。
- [开发文档](./docs/development.md)：说明环境准备、本地启动、常用命令、新增页面、新增接口、数据库变更、抽屉和列表开发约定。
- [打包文档](./docs/build.md)：说明 `npm run build` 的完整流程、产物目录、质量门禁和常见打包问题。
- [部署文档](./docs/deployment.md)：说明 release 包结构、服务器环境、环境变量、MySQL、Nginx、PM2、升级和回滚。

常用命令：

```bash
npm install
npm run dev
npm run build
```

## 设计参考

- Ant Design Table：后台列表应支持结构化数据展示、搜索、筛选、排序和批量处理能力。
- Ant Design Drawer：复杂详情、创建和编辑任务可以放在抽屉内完成，用户无需离开当前列表上下文。
- Shopify Polaris Index Table：订单、客户等资源列表应帮助用户快速扫描对象、进入详情，并对多个对象执行批量操作；少量数据不需要强行分页。

本模版结合这些模式，采用“资源列表 + 过滤工具条 + 批量操作 + 详情抽屉 + 状态摘要”的后台交互骨架，同时保持清新、轻量、友好的视觉风格。

## 项目结构

```text
backend/
  data/
    admin-data.json     # Prisma seed 的初始示例数据来源
  generated/            # Prisma 生成目录，本地生成，不提交
  src/
    common/             # 全局异常、JWT Guard、RBAC Guard 和权限装饰器
    config/             # 环境变量读取和校验
    database/           # Prisma adapter、PrismaService 和数据库模块
    domain/             # 可测试的业务输入校验规则
    modules/
      admin/            # 工作台、订单、客户、角色和设置 API
      auth/             # 登录、JWT 和当前用户接口
      health/           # API 与 MySQL 健康检查
  dev.mjs               # 启动 Docker MySQL、迁移、种子、API 和 Vite 的开发入口
docker-compose.yml      # Docker MySQL 开发数据库
prisma/
  schema.prisma         # Prisma 数据模型
  migrations/           # MySQL 迁移 SQL，包含业务注释
  seed.ts               # 将 admin-data.json 灌入 MySQL
src/
  app/
    dynamicResources.ts # 根据后端 system_resources 运行时注册动态路由
    navigation.ts       # 侧边导航配置
    routes.ts           # 真实应用路由与页面元信息
    theme.ts            # Naive UI 主题 token
  components/
    DashboardTrendChart.vue # ECharts 业务趋势组合图
    MetricCard.vue      # 指标卡片
    MetricChart.vue     # ECharts 指标图表，按业务场景展示面积、环形、进度和仪表
    OrganizationTree.vue # 可复用组织/部门/员工混合机构树，支持按节点数量自动启用虚拟滚动
    ResourceTable.vue   # 带标题、副标题、按列搜索、列显隐、自动分页和自动虚拟滚动的通用列表
    StatusPill.vue      # 业务状态标签
  features/
    dashboard/          # 运营概览
    login/              # 登录页，进入真实 JWT 后台会话
    orders/             # 订单管理
    customers/          # 客户管理
    organization/        # 组织架构，按当前登录人范围展示机构树
    resources/           # 菜单与权限资源，统一管理目录、菜单路由、功能组和功能
    users/              # 用户列表
    roles/              # 角色列表和权限配置
    settings/           # 系统设置
  layouts/
    AdminShell.vue      # 后台主框架
  services/
    adminApiService.ts  # Axios API client
    authSession.ts      # 前端登录态、token 和当前用户缓存
  composables/
    useAuthPermissions.ts # 前端 RBAC 权限判断入口
  styles/
    tokens.css          # 颜色、阴影、基础 token
    global.css          # 布局、业务组件和响应式规则
  types/
    admin.ts            # 后台领域类型
```

## 页面能力

- `登录`：支持账号/手机号+密码、手机号+验证码两种登录方式；通过真实 API 获取 JWT，进入后台后由 Axios 自动注入 `Authorization`，刷新页面仍保留登录态。
- `运营概览`：ECharts 指标卡、今日运营路径、业务趋势组合图、订单列表、风险雷达、处理队列和快捷操作。
- `订单管理`：摘要指标、按列搜索、状态/优先级筛选、批量审核、批量导出、新建订单抽屉和详情状态流转。
- `客户管理`：客户分层、健康度、合同金额、最近触达、行点击详情和客户详情抽屉。
- `组织架构`：通过独立的 `OrganizationTree.vue` 展示组织、部门和员工混合树；节点前用不同标识区分类型，默认按当前登录人的组织及下级范围加载，也支持通过组织 ID 或组织 code 指定根节点。组织、部门和员工支持右键新增与编辑，提交后走真实后端接口写入 MySQL，并重新拉取机构树保证前后端数据一致。机构树默认在节点总数超过 100 时自动启用虚拟滚动，避免真实公司组织数据较大时撑高页面。组织树、资源树和角色授权资源树统一规范化叶节点：没有真实下级数据的节点不保留空 `children`，也不展示展开/收起图标。
- `用户列表`：登录账号、手机号、角色、员工档案、组织部门和账号状态集中查看；支持用户新增、编辑、删除、启停账号、查看关联员工信息，并在独立授权抽屉中通过穿梭框授予多个角色。授权抽屉会展示本次新增角色和本次移除角色，避免保存前无法判断权限变化。新增用户时可选择初始角色；编辑用户只维护账号基础信息和员工关联，不展示角色选择。新增和编辑用户时，员工关联采用只读输入框 + 选择按钮，点击后弹出员工列表，选择员工后回填到用户表单；编辑用户不展示密码字段，重置密码作为独立操作打开单独抽屉完成；用户最终权限按已授权角色权限并集计算。
- `角色列表`：角色状态、新增角色、复制角色、批量停用和角色资源授权抽屉；成员数按真实用户角色绑定关系统计。授权抽屉直接使用 `system_resources` 资源树勾选目录、菜单、功能组和功能，保存后调用 `PUT /api/roles/:id/resources`，并提示本次新增和移除的资源数量。
- `菜单与权限资源`：通过 `system_resources` 统一维护目录、菜单、功能组和功能。目录用于菜单分组，菜单即动态路由，功能组用于页面内权限分组，功能用于按钮和 API 权限控制。页面左侧使用 Naive UI 树展示无限层级资源，右侧展示节点详情，详情区保留新增下级、编辑、删除按钮；树节点同时支持右键菜单执行新增下级、编辑和删除。后端校验父子关系：目录下只能放目录或菜单，菜单下可以继续放菜单以支持多级路由，也可以放功能组或功能，功能组下只能放功能，功能不能有下级节点。
- `系统设置`：系统偏好、风控策略、开关项、集成状态、保存反馈和恢复默认。
- 移动端导航：桌面使用固定左侧栏，手机端改为顶部栏 + 组件库抽屉菜单，避免导航占满首屏。
- 侧边栏信息：桌面侧边栏顶部复用登录页同款品牌 Logo，底部固定展示当前模板版本和运行环境；中间导航区独立滚动，只要导航节点存在可见下级目录或菜单，就支持展开和收起，展开图标固定在节点行右侧。移动端抽屉菜单保持同样的信息层级。版本号由 `vite.config.ts` 从 `package.json` 注入到 `__APP_VERSION__`，更新项目版本时只需要维护 `package.json`。
- 前端 RBAC：侧边菜单、路由访问、顶部导出、页面主操作、批量操作和配置抽屉保存入口都基于当前用户权限控制。

## UI 开发规则

- 页面首屏优先展示可操作内容，避免大面积空白或纯装饰区域。
- Dashboard 指标卡应按业务含义选择图表类型，不要统一使用同一种迷你柱状图；收入适合面积趋势，客户适合占比环形，任务适合分段进度，健康度适合仪表。
- 各业务页面顶部统一使用 `MetricCard.vue` 指标卡，并根据页面业务含义配置面积、环形、进度和仪表图；不要再使用无图表反馈的静态摘要卡作为首屏顶部。
- 指标卡的图表必须和卡片主数字对应：金额、人数、订单数、天数、时长等连续数据用面积趋势且序列终点对齐主数字；占比、完成率、可用率用环形或仪表且中心百分比对齐指标含义；分层、优先级、权限模块等构成数据用进度条且序列来自真实分类数量。
- Dashboard 主趋势图应优先使用能表达业务关系的组合图，不要用单一柱状图承载所有数据；订单趋势、收入规模、异常率应在同一图表中形成可比较的运营判断。
- 列表页统一使用摘要区、工具条、表格和抽屉结构。
- 通用列表优先使用 `ResourceTable.vue`：内置列表标题、副标题、总条数、按列搜索、列显隐控制、分页、每页条数切换、加载/错误/空状态、批量操作插槽、行点击事件和手机端资源卡片；桌面端使用高密度表格，手机端自动切换为 App 式资源卡片和轻量分页控制。总条数显示在标题说明下方，不在右侧重复展示“当前显示”信息。未筛选时显示总数据条数，筛选时同时显示筛选结果条数和总数据条数。当过滤后的数据超过当前每页条数时显示分页，不超过一页时自动隐藏分页。分页支持切换每页显示条数，默认选项为 5、8、10、20、50、100、200、500。过滤后的总数据量超过 100 条时自动启用 Naive UI DataTable 虚拟滚动，并限制表格主体高度，数据量降回阈值以下时自动恢复普通表格。列显隐入口统一使用设置图标，筛选默认收纳到设置弹层，也就是 `searchPlacement="popover"`；如需外露在工具栏，显式传入 `searchPlacement="inline"`。
- 外部业务筛选和设置弹层内的按列搜索不能重复同一维度；例如页面外已经有“客户分层”筛选时，弹层搜索项中不再提供“分层”搜索。设置按钮必须在所有资源列表标题行稳定出现，包括预览型次级列表。
- Naive UI 在 `App.vue` 统一配置中文 `zhCN` 和 `dateZhCN`，避免分页、日期、空状态等组件显示英文默认文案。
- 权限配置不在页面右侧直接摊开大量开关；列表中的“配置”应打开抽屉，抽屉内按业务模块分组选择权限，并提供取消、保存和审计说明。
- 移动端不直接堆叠桌面侧栏，导航应收纳到抽屉、弹层或底部导航中，首屏优先展示当前页面内容。
- 少量示例数据不启用分页，避免模版显得臃肿。
- 操作列只放一个主要动作，批量动作放在表格上方。
- 卡片半径、页面间距、表格密度和状态标签都由 `styles/global.css` 统一控制。
- 全局样式只能命中明确的业务 class，禁止用 `.xxx div` 这类宽泛后代选择器影响组件库内部结构。
- 头像、图标按钮、品牌标识等固定尺寸元素必须设置不可压缩行为，避免在工具栏中被挤压变形。
- 修改页面布局后，需要在桌面视口至少验证无横向溢出、主面板位置一致、重要列表进入第一屏。

## ResourceTable 用法

`ResourceTable.vue` 是后台资源列表的统一入口。常用属性包括：

- `columns`、`data`、`rowKey`：传入 Naive UI DataTable 列、数据和行主键。
- `columnOptions`、`defaultVisibleColumnKeys`：控制用户可显示/隐藏的列。
- `searchOptions`、`searchPlacement`：控制按列搜索；组件会先按表格列自动生成搜索项，`searchOptions` 用于覆盖字段映射、占位文案或追加非表格列字段；`searchPlacement` 默认是 `popover`，需要外露时传 `inline`。
- `pageSize`、`pageSizes`：控制分页默认条数和可切换条数。
- `virtualScrollThreshold`、`virtualScrollMaxHeight`：控制桌面端自动虚拟滚动阈值和启用后的表格最大高度；默认超过 100 条启用，最大高度为 520px。
- `checkedRowKeys`：配合 `v-model:checked-row-keys` 使用，驱动批量操作。
- `loading`、`error`、`emptyText`：统一处理加载、错误和空状态。
- `clickableRows`、`rowClick`：用于行点击进入详情；组件会自动避开按钮、复选框和下拉框。
- `mobileTitleKey`、`mobileSubtitleKey`：控制手机端资源列表项的标题和副标题；默认只展示主信息与行操作，保持手机端列表足够轻。
- `mobileFields`、`mobileShowFields`：配置手机端可选字段区；`mobileShowFields` 默认关闭，只有明确需要在手机列表里展示字段时才打开。
- `mobileListMode`：控制手机端列表等级，`primary` 表示主列表，`preview` 表示多列表页面里的次级预览列表。
- `mobilePagination`：控制手机端分页形态，默认 `load-more`，也支持 `prev-next` 和 `hidden`。
- `mobileSelectionBehavior`：控制手机端选择逻辑，默认 `explicit`，即点击“选择”后才进入多选模式；也支持 `always` 和 `none`。
- `maxPreviewRows`：控制 `mobileListMode="preview"` 时默认展示的条数，避免多列表页面在手机端过长。

常用插槽包括：

- `actions`：标题行右侧主操作，例如“新建订单”。
- `toolbar-extra`：标题下方、表格主体上方的自定义区域，可放快捷说明、局部操作、轻量筛选或统计提示；没有内容时不占位。
- `after-toolbar`：兼容旧页面的扩展区域，新页面优先使用 `toolbar-extra`。
- `batch-actions`：批量选择后展示的操作按钮。
- `mobile-card-actions`：手机端资源列表项右侧的行级操作，例如“查看”“配置”。

## 业务抽屉

业务详情、创建和配置类抽屉统一使用 `useResponsiveDrawer`。桌面端保持右侧抽屉，手机端自动切换为底部全宽抽屉，并由 `.app-drawer--business` 控制圆角、滚动高度、安全区和页脚按钮布局。新增页面不要直接写固定 `placement="right"` 与固定宽度，避免小屏下抽屉溢出或表单按钮被遮挡。

## 后端能力

- `NestJS`：模块化 Controller、Service、Guard、全局异常过滤器和 OpenAPI 文档。
- `Prisma 7 + @prisma/adapter-mariadb`：通过 driver adapter 连接 Docker MySQL。
- `Docker MySQL`：`docker-compose.yml` 默认使用 `mysql:8.4`，映射到本机 `3307`。
- `租户 RBAC`：`users` 是全局登录账号，`tenant_memberships`、`membership_roles`、`roles`、`role_permissions` 和 `role_resources` 共同定义当前租户内的角色与权限；`membership_roles` 是角色授权的唯一事实，`primary_role_id` 只对已授权角色排序和展示，权限解析不会读取其他租户的角色或资源。
- `资源权限`：`system_resources` 和 `role_resources` 支持目录、菜单路由、功能组、功能的统一资源树授权。`MENU` 类型资源即动态路由，前端通过 `component_key` 白名单映射真实 Vue 页面并调用 `router.addRoute()` 注册；侧边栏导航只读取可见的目录和菜单，不展示功能组和功能。登录态会同时返回旧权限名和新资源编码，保障现有页面兼容并为后续按钮/API 细粒度权限提供统一入口。种子数据包含 `数据中台 / 数据治理 / 数据资产 / 资产目录 / 字段血缘` 五级资源，用于验证多级目录、多级菜单、父级菜单折叠和空白占位路由。
- `组织架构`：`organizations`、`departments`、`employees` 表支持多级组织、多级部门和员工档案；`employees.user_id` 唯一约束保证员工与登录用户一对一绑定。组织 code 按父级自动延展，根组织示例为 `101`，下级组织示例为 `10101`、`10102`。
- `登录认证`：密码和短信登录都会先解析账号的有效租户成员关系，以默认成员作为初始租户，并返回全部可用租户；`users.phone` 支持手机号登录，`login_verification_codes` 保存短信验证码哈希、过期时间和使用状态。
- `租户会话`：JWT 的 `sub`、`tenantId`、`membershipId`、`sessionId` 与服务端 Session 完全绑定。切换租户会创建独立 Session/JWT，原会话继续有效，适合多个标签页并行处理不同租户。
- `登录审计`：`login_audits` 保存登录方式、成功/失败状态、失败原因、IP 和 User-Agent，用于后续扩展异常登录识别与风控策略。
- `JWT 登录`：内置多个不同角色的演示账号，密码统一为 `AdminBloom@2026`，登录后菜单、路由和操作权限会跟随 RBAC 权限变化。
- `短信验证码登录`：演示验证码 `246810`。验证码通过 `pending` 条件 CAS 保证只能消费一次，消费与 Session 创建在同一数据库事务中；JWT 在事务前签名，签名或事务失败都不会留下已消费验证码或孤儿 Session。当前模板会在发送验证码接口返回 `demoCode`，接入真实短信网关时应移除该字段并发送短信。
- `Swagger`：启动后访问 `http://127.0.0.1:5190/api/docs`。
- `Pino`：结构化请求日志，便于后续接入日志平台。
- `Health`：`GET /api/health` 会真实检查 MySQL 连接。

## 数据来源

当前模版使用真实后端 API，不再从前端 mock service 或 JSON 文件直接读取运行时数据。`backend/data/admin-data.json` 只作为 `prisma/seed.ts` 的初始种子数据来源。运行时数据保存在 Docker MySQL 中，新建订单、更新订单状态、批量审核、创建角色、保存权限、复制/启停角色、批量停用角色、保存设置、恢复默认、组织/部门/员工新增编辑、验证码发放、会话创建和登录审计都会写入 MySQL，刷新页面后仍可看到变更。

系统资源数据由 `prisma/seed.ts` 写入 `system_resources` 和 `role_resources`。资源编码采用 `模块:资源:动作` 形式，例如 `system:user:create`、`system:role:grant`、`system:resource:view`。编辑资源时暂不允许直接修改编码和父级，因为这会影响下级资源物化路径、角色授权、动态路由和 API 权限校验；后续如需调整层级，应通过专门的“移动节点/编码迁移”流程处理。

前端通过 `src/services/adminApiService.ts` 中的 Axios 实例统一访问后端，所有查询、创建、更新和批量操作都走同一个请求入口。Axios 请求拦截器会从 `src/services/authSession.ts` 读取 JWT 并注入 `Authorization: Bearer <token>`；响应拦截器遇到 401 会清理本地登录态，路由守卫会把未登录用户带回 `/login`。默认 API 地址为：

```text
http://127.0.0.1:5190/api
```

如需切换后端地址，可设置：

```bash
VITE_ADMIN_API_BASE=http://你的后端地址/api npm run dev:web
```

主要接口包括：

- `GET /api/health`：后端健康检查。
- `POST /api/auth/login`：账号/手机号 + 密码登录。
- `POST /api/auth/sms-code`：发送演示短信验证码。
- `POST /api/auth/sms-login`：手机号 + 验证码登录。
- `GET /api/auth/profile`：获取当前用户。
- `POST /api/auth/switch-tenant`：切换到当前账号有权进入的租户并创建独立会话；请求体为 `{ "tenantId": "..." }`。
- `GET /api/auth/runtime-resources`：获取当前登录人的运行时菜单、动态路由和权限编码。前端会用返回的 `MENU` 资源注册动态路由，并用资源 code 参与权限判断。
- `GET /api/dashboard-overview`：工作台指标、趋势和队列。
- `GET /api/orders`、`POST /api/orders`、`PATCH /api/orders/:id/status`、`POST /api/orders/bulk/approve`：订单列表和状态流转。
- `GET /api/customers`：客户列表。
- `GET /api/organization-tree`：组织、部门、员工混合机构树；可传 `organizationId` 或 `organizationCode` 指定根组织，不传时自动使用当前登录人绑定员工的所属组织。接口会校验指定组织必须位于当前登录人组织及其下级范围内。
- `POST /api/organizations/:parentId/organizations`、`PUT /api/organizations/:id`：新增和编辑组织；后端校验组织范围、组织编码唯一和同级组织名称唯一。组织编码涉及下级路径和历史数据，当前编辑接口不允许直接修改编码。
- `POST /api/organizations/:parentId/departments`、`POST /api/departments/:parentId/departments`、`PUT /api/departments/:id`：在组织或部门下新增部门，并编辑部门基础信息；后端校验组织范围、部门编码唯一和同级部门名称唯一。部门编码当前不允许在编辑中直接修改。
- `POST /api/organizations/:parentId/employees`、`POST /api/departments/:parentId/employees`、`PUT /api/employees/:id`：在组织或部门下新增员工，并编辑员工档案；员工姓名、工号和手机号必填，后端校验当前组织下工号唯一、手机号全局唯一、邮箱格式和员工状态。
- `GET /api/access-control`、`PATCH /api/users/:id/role`、`PATCH /api/users/:id/status`、`POST /api/roles`、`PUT /api/roles/:id/permissions`、`PUT /api/roles/:id/resources`、`POST /api/roles/:id/copy`、`PATCH /api/roles/:id/status`、`POST /api/roles/bulk/disable`：用户、多角色授权、角色、旧权限兼容和资源授权。
- `GET /api/system-resources`、`POST /api/system-resources`、`PUT /api/system-resources/:id`、`DELETE /api/system-resources/:id`：系统资源树查询、新增、编辑和删除。删除只允许无下级节点的资源，避免误删整棵授权树。
- `PUT /api/roles/:id/resources`：授予角色系统资源，并返回新增资源和移除资源差异，便于授权保存前后做审计和前端提示。
- `GET /api/user-employee-options`：获取当前登录人组织范围内可关联员工；新增用户时返回未绑定员工，编辑用户时也返回当前用户已绑定员工，保证一对一员工档案可以被安全回填。
- `POST /api/users`、`PUT /api/users/:id`、`DELETE /api/users/:id`：用户新增、编辑和删除；后端校验邮箱唯一、手机号唯一、至少一个有效角色、员工绑定范围和员工一对一绑定关系，删除用户时自动解除员工档案的账号绑定。
- `PATCH /api/users/:id/password`：独立重置用户登录密码；后端校验密码必填、至少 8 位且两次输入一致，编辑用户接口不再承担密码修改职责。
- `GET /api/settings`、`PUT /api/settings`、`POST /api/settings/reset`：系统设置和集成状态。

## 启动

```bash
npm install
npm run dev
```

`npm run dev` 会先启动 Docker MySQL，生成 Prisma Client，执行迁移，然后同时启动真实 API 服务和 Vite 前端。也可以分开启动：

```bash
npm run db:setup
npm run dev:api
npm run dev:web
```

默认本地地址：

```text
http://127.0.0.1:5188/
http://127.0.0.1:5188/login
http://127.0.0.1:5190/api/health
http://127.0.0.1:5190/api/docs
```

默认 Docker MySQL 连接信息：

```text
DATABASE_URL=mysql://admin_bloom:admin_bloom_password@127.0.0.1:3307/admin_bloom
```

演示账号：

```text
系统所有者：admin@example.com / 13800000000
系统管理员：sysadmin@example.com / 13800000004
运营管理员：operator@example.com / 13800000001
审计员：auditor@example.com / 13800000002
只读观察员：readonly@example.com / 13800000003
统一密码：AdminBloom@2026
演示短信验证码：246810
```

登录页提供“密码登录”和“验证码登录”两种模式。点击“获取验证码”会调用真实后端接口，验证码摘要写入 MySQL，并在前端进入 60 秒倒计时；验证码本身固定为 `246810`，方便模板演示。

## 构建验证

```bash
npm run typecheck:web
npm run typecheck:api
npm run test:unit
npm run test:api
npm run build
```

`npm run build` 会执行完整质量门禁并生成：

```text
dist/client/
release/admin-system-template-example-v0.1.0/
```

如果只是本地快速验证构建产物，可以执行：

```bash
npm run build:fast
```

当前完成标准：

- TypeScript 构建通过。
- `/dashboard`、`/orders`、`/customers`、`/organization`、`/users`、`/roles`、`/settings` 均为真实路由；`/access-control` 保留为旧链接兼容并重定向到 `/roles`。
- 未登录访问后台路由会跳转 `/login`；登录后 Axios 自动携带 JWT；前端菜单、路由和写操作入口会根据 `auth/profile` 返回的权限点控制。
- `GET /api/organization-tree` 默认返回当前登录人组织范围；传入下级组织 code 可以缩小根节点；传入范围外组织 code 会返回 403。
- 组织、部门和员工新增编辑均通过真实 API 写入 MySQL；提交成功后前端重新拉取机构树并选中刚刚操作的节点。
- 组织编码、部门编码暂不支持在普通编辑中修改；如需修改应走专门的编码迁移流程，避免破坏下级路径、员工归属和历史数据。
- 桌面视口下无横向溢出。
- 工作台指标区、流程区和主工作区之间的垂直间距稳定在 12px。

## 静态预览

工作台使用同一套 Vue 源码的构建产物预览登录页面。运行完整的登录与管理流程需要启动 NestJS 和 MySQL。
