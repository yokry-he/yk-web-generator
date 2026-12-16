# Admin Bloom 设计文档

本文面向第一次接触此模板的新开发者，解释这个后台模板为什么这样设计、每一层承担什么职责，以及后续扩展时应该遵守哪些边界。

## 1. 项目定位

Admin Bloom 是一个可商业化后台系统模板，不是静态页面示例。它包含：

- Vue 3 + TypeScript 前端应用。
- Naive UI 组件体系。
- NestJS 后端 API。
- Prisma + MySQL 数据层。
- 登录、用户、角色、组织、菜单资源、动态路由、RBAC 权限控制。

模板目标是让使用者能看到真实项目中的完整闭环：

1. 用户从登录页进入系统。
2. 前端通过 Axios 请求后端。
3. 后端通过 JWT、Guard 和 Prisma 访问 MySQL。
4. 当前用户的角色和资源决定可访问菜单、动态路由和操作按钮。
5. 用户、角色、组织、资源等核心后台能力均可真实写入数据库。

## 2. 整体架构

```mermaid
flowchart LR
  Browser["浏览器"] --> Vue["Vue 3 前端"]
  Vue --> Router["vue-router 动态路由"]
  Vue --> Axios["Axios API Client"]
  Axios --> Nest["NestJS API"]
  Nest --> Guard["JWT Guard / RBAC Guard"]
  Guard --> Service["业务 Service"]
  Service --> Prisma["Prisma Client"]
  Prisma --> MySQL["MySQL"]
```

### 前端职责

- 页面布局和交互。
- 表格、抽屉、树、图表等 UI 组件复用。
- 登录态保存和 Axios Token 注入。
- 动态路由注册。
- 根据当前用户权限隐藏不可用入口。

前端不直接操作数据库，也不在本地伪造运行时数据。所有运行时数据必须来自 API。

### 后端职责

- 登录认证。
- 用户、角色、资源、组织等业务规则校验。
- 权限校验。
- 数据库读写。
- 为前端返回稳定的数据结构。

后端不关心页面样式，但必须保证接口含义清楚、校验严格、错误可定位。

### 数据库职责

- 保存系统真实状态。
- 通过主键、唯一约束、索引和外键保护数据一致性。
- 保存菜单资源树、角色授权、用户多角色关系、组织部门员工关系。

数据库结构变化必须配套迁移、种子数据说明和文档更新。

## 3. 模块边界

```text
src/
  app/          应用级路由、动态资源、主题配置
  components/   可复用 UI 和业务基础组件
  composables/  前端组合式逻辑
  features/     页面级业务模块
  layouts/      后台主框架
  services/     API 请求和登录态
  styles/       设计 token 与业务样式
  types/        前端领域类型

backend/src/
  common/       Guard、异常过滤器、权限装饰器
  config/       环境变量读取和校验
  database/     Prisma 服务和数据库连接
  domain/       可测试的业务规则
  modules/      业务 API 模块
```

新增功能时优先按上面的边界放置代码：

- 页面放到 `src/features/<feature>/`。
- 可复用列表、树、抽屉逻辑放到 `src/components/`。
- API 请求放到 `src/services/adminApiService.ts`。
- 类型放到 `src/types/admin.ts`。
- 后端接口放到对应 `backend/src/modules/*`。
- 数据库结构放到 `prisma/schema.prisma` 和 `prisma/migrations/`。

## 4. 菜单资源模型

菜单与权限资源使用一张 `system_resources` 表统一表达。

资源类型：

- `DIRECTORY`：目录，只用于菜单分组。
- `MENU`：菜单，也是前端路由。
- `ACTION_GROUP`：功能组，用于组织页面内操作权限。
- `ACTION`：功能点，对应按钮、API 或具体操作。

父子关系规则：

- 目录下可以放目录或菜单。
- 菜单下可以继续放菜单，用于多级路由。
- 菜单下也可以放功能组或功能。
- 功能组下只能放功能。
- 功能不能有下级。

侧边栏只展示 `DIRECTORY` 和 `MENU`。功能组和功能只参与权限判断，不展示为菜单项。

### 动态路由

`MENU` 类型资源会包含：

- `routePath`：真实前端路径，例如 `/users`。
- `routeName`：路由名，例如 `users`。
- `componentKey`：前端组件白名单 Key，例如 `users.view`。

前端不会直接执行后端下发的组件路径，而是通过 `src/app/dynamicResources.ts` 的白名单映射真实组件。这是安全边界，不能改成任意路径加载。

## 5. 权限设计

当前模板同时保留了两套权限信息：

- 旧权限点：`permissions` / `role_permissions`，用于兼容早期页面。
- 新资源授权：`system_resources` / `role_resources`，用于菜单、路由、功能统一授权。

用户支持多个角色，最终权限是所有角色权限的并集。

```mermaid
flowchart TB
  User["用户"] --> UserRole["user_roles"]
  UserRole --> Role["角色"]
  Role --> RoleResource["role_resources"]
  RoleResource --> Resource["system_resources"]
```

用户授权时必须展示：

- 当前已授权角色。
- 当前未授权角色。
- 本次新增角色。
- 本次移除角色。

这样可以避免保存前无法确认权限变化。

## 6. 组织架构设计

组织架构由三类节点组成：

- 组织：公司、集团、区域、分公司等。
- 部门：组织下的多级部门。
- 员工：一对一关联登录用户，可不绑定用户但应保留员工档案。

组织树查询规则：

- 可传 `organizationId` 或 `organizationCode` 指定根组织。
- 不传时自动使用当前登录人的组织范围。
- 后端必须校验当前用户不能越权查看范围外组织。

组织 code 规则：

- 根组织使用三位编码，例如 `101`。
- 子组织在父级 code 后追加两位序号，例如 `10101`、`10102`。
- 部门 code 在组织 code 后追加 `D` 和两位序号，例如 `10101D01`。

组织、部门、员工抽屉都作为公共业务组件维护，避免每个页面重复实现表单和校验。

## 7. 通用列表设计

`ResourceTable.vue` 是后台列表的基础组件，目标是把常见列表能力封装到一个地方：

- 标题和副标题。
- 总条数。
- 表格。
- 按列搜索。
- 列显隐。
- 分页。
- 超过阈值自动虚拟滚动。
- 手机端资源卡片。
- 批量操作。
- 工具栏插槽。

分页规则：

- 数据超过当前每页条数时显示分页。
- 不超过一页时隐藏分页。
- 每页条数选项为 `5, 8, 10, 20, 50, 100, 200, 500`。

虚拟滚动规则：

- 默认超过 100 条启用。
- 树和表格都应根据数据量自动切换。
- 小数据量不启用，避免交互复杂化。

## 8. 响应式规则

桌面端：

- 固定左侧栏。
- 主内容区域使用卡片式管理台布局。
- 列表使用表格。
- 复杂编辑使用右侧抽屉。

移动端：

- 不把桌面侧边栏堆叠到首屏。
- 导航收纳到顶部按钮和抽屉。
- 列表切换为资源卡片。
- 抽屉改为底部或全屏形态。
- 首屏优先展示当前页面核心内容。

## 9. UI 样式约束

项目使用 Naive UI。基础控件必须优先使用组件库，不要手写按钮、开关、输入框、抽屉、分页等控件。

CSS 必须命中明确业务 class，例如：

```css
.metric-card__value {}
.resource-table__header {}
.permission-switch-row {}
```

不要使用下面这类宽泛选择器：

```css
.page div {}
.table span {}
.drawer * {}
```

原因是组件库内部 DOM 不稳定，宽泛选择器会污染 Naive UI 组件，导致按钮、开关、表格和抽屉样式异常。

## 10. 打包设计

当前打包策略是：

1. 前端通过 Vite 构建到 `dist/client`。
2. 后端不做单文件 bundle，发布源码和运行依赖。
3. Prisma schema、migrations 和 seed 一起进入发布目录。
4. 生成 `release/admin-system-template-example-v版本号` 作为可部署包。

不把后端强行打成单文件的原因：

- Prisma 生成客户端依赖运行时 schema 和 `import.meta.url`。
- NestJS 依赖中存在 CommonJS 动态 require。
- 单文件打包会引入不可预期的启动风险。

因此生产部署采用更稳定的方式：前端静态托管，后端通过 `tsx` 运行 TypeScript 源码，数据库迁移通过 Prisma CLI 执行。
