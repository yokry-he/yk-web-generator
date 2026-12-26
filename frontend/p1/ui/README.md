# Studio 公共交互组件

业务页面从 `./ui` 引用组件。组件只接收属性、事件、插槽及已经翻译好的文案，保持与工作区、权限、路由、存储和项目模型的边界。现有的 Vue 3、Naive UI、Arco 图标由宿主提供。这里是工作台内部的复用入口，尚未独立打包或发布。

| 导出 | 用法与行为 |
| --- | --- |
| `RailHint` | 图标轨的单级提示与多级菜单。每个入口提供唯一 `name`、本地化 `label`，同一组共享字符串 `v-model:active`。将默认插槽的 `trigger` 用 `v-bind` 传给单个可聚焦入口。仅图标模式启用 `enabled`。有 `options` 时通过 Naive UI 下拉菜单呈现子项，支持嵌套 `children`，`select` 返回选中键。未传或空数组时显示紧凑提示。 |
| `IconButton` | 传入 `label` 和默认图标插槽，原生属性及点击事件透传给 Naive UI 按钮。沿用原 `Tool.vue`，设计器无需迁移。 |
| `LoopCarousel` | `slides` 提供稳定且唯一的 `key` 和朗读用 `label`，默认插槽接收 `index`、`active`。容器和前后按钮分别传入 `label`、`previous-label`、`next-label`。支持 `motion` 和系统减少动态效果设置。位置连续累加，仅在读取数据时循环取值，拖动和跨越首尾时保持方向。每项只渲染一次，非当前项的内部控件不可聚焦。 |
| `PromptComposer` | 绑定字符串 `v-model`，提供 `placeholder`、`max-length` 和 `submit-label`。通过 `#tools` 添加操作。点击提交、⌘ / Ctrl + Enter 触发去首尾空白的 `submit`，普通回车换行。输入法组词、长按重复、`disabled` 与 `loading` 受保护。支持 `focus()`。空字符串的含义交给宿主。 |
| `SettingsGroup` | 布尔 `v-model` 控制折叠，`title` 为标题，`summary` 为收起时的摘要，`#icon` 与默认插槽提供图标和内容。 |
| `ChoiceCards`、`SegmentedControl` | 共享单选状态、焦点和键盘导航，具体插槽及参数见[设置面板约定](../appearance/README.md)。 |
| `vSliderLabel` | 将已有文本节点的唯一 ID 传给 `v-slider-label`，关联实际可聚焦的滑块。 |
| `commandShortcut`、`nextCommand` | 识别 ⌘ / Ctrl + K、循环移动并跳过禁用项。无可用项时返回 -1。快捷键监听由所在页面管理。 |

例如，已有页面可以自行组合表单与工具按钮。

```vue
<PromptComposer v-model="text" :max-length="600" :placeholder="t('promptPlaceholder')"
  :submit-label="t('create')" :loading="busy" @submit="begin">
  <template #tools>
    <IconButton :label="t('addBrief')" :disabled="busy" @click="pickFile"><IconPlus /></IconButton>
  </template>
</PromptComposer>
```

主题变量由 `appearance/preferences.ts` 和 `studio.css` 提供。主要使用 `--primary`、`--accent`、`--ink`、`--surface`、`--line`、`--shadow`、`--radius`、`--yk-duration`、`--yk-ease`。提取独立包前需要携带图标按钮的尺寸、反馈和减弱动效样式。组件内部通过 Naive UI 公开属性接入主题。

[项目画廊](../library/README.md)复用这些交互，但仍属于业务层。首页的文件校验与分步新建共用 `creation/draft.ts`。在仓库根目录执行 `npm run test:studio`，本地服务启动后执行 `node scripts/acceptance/p1-workbench.mjs`。
