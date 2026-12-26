# 工作台项目库

这里放依赖项目模型或路由的组合组件。与项目模型无关的交互组件由 `../ui` 提供。资源库、最近打开及项目网格共享 `ProjectCard`，卡片本身不保存项目、不判断编辑权限。

## 组件约定

- `ProjectCard` 接收 `name`、`cover`、`subtitle`、`to`，可用 `linkLabel` 指定链接的无障碍名称。操作通过 `#actions` 插槽放在链接之外，避免在链接中嵌套按钮。
- `ProjectTile` 组合 `ProjectCard` 和项目操作菜单，统一项目链接、类型与时间文案。
- `ProjectGrid` 的 `items` 为只读项目列表。`recent` 模式显示打开时间，多项时复用 `LoopCarousel`，只有一项时直接展示卡片。组件把 `action(key, project)` 交给页面处理，权限验证和实际写入仍由页面与数据层负责。
- `ProjectToolbar` 由父页面绑定 `v-model:view`、`v-model:kind`、`v-model:query`、`v-model:order`。在首页只搜索其他项目，切换列表时不改变上方最近打开。全部项目、收藏及归档页另有类型筛选与排序。
- `useProjectKind()` 返回类型显示函数。新增预设时需同步更新 `studio.kinds` 和各语言文件的 `projectKinds` 顺序。自定义类型保留原值。

例如资源入口可直接复用卡片。

```vue
<ProjectCard
  name="咖啡店预约"
  cover="cafe"
  :subtitle="kindLabel(kinds[0])"
  :to="{ name: 'create', query: { template: 'cafe' } }"
/>
```

在 `frontend` 目录运行 `npx vitest run p1/library p1/ui`，检查项目去重、空工作区、检索、视图切换、排序、轮播首尾衔接与本地化。
