# 工作台外观与语言

`Appearance.vue` 是由宿主控制的右侧抽屉。`show` 控制显隐，`look` 使用完整的 `Look` 偏好。选择即通过 `update:look` 发出新对象，关闭只隐藏面板。宿主负责持久化、应用 Naive UI 主题、监听系统明暗与减少动效。面板不连接业务接口。

## 公共单选组件

`ui/ChoiceCards.vue` 和 `ui/SegmentedControl.vue` 依赖 Vue、Naive UI 和 Arco 图标，不读取会话、路由或全局翻译。传入已本地化的 `label`、含唯一字符串 `value` 与 `label` 的 `options`、以字符串为值的 `v-model`。每组一个 Tab 停靠点，方向键循环切换，Home 和 End 跳转首尾。宿主可设置 `--accent`、`--surface`、`--ink`、`--line`、`--radius`、`--yk-duration` 和 `--yk-ease`。

- 预览选项用 `ChoiceCards`，默认插槽接收 `value`、`label` 和 `selected`。只展示色样时使用 `variant="swatches"`，仍保留读屏名称。
- 等宽分段用 `SegmentedControl`，每个选项可传 `icon` 组件。它复用同一套单选与键盘逻辑。

```vue
<SegmentedControl v-model="width" label="内容宽度"
  :options="[{ value: 'centered', label: '居中' }, { value: 'fluid', label: '铺满' }]" />
```

## 偏好与数据边界

- 从存储读取时调用 `normalizeLook`。旧版完整默认组合迁移到暖橙顶栏，其他偏好保留原导航与密度，并匹配接近的配色。新字段无效时按字段回退。单独恢复默认可传入 `{ ...defaults }`。
- `applyLook` 只同步工作台主题属性和 CSS 变量，不写入作品。宿主在系统主题变化时重新调用。控件前景使用经过明度校正的 `--accent`，装饰色使用 `--primary` 和 `--secondary`。
- 提示框底色和箭头共用 `--tooltip-surface`，文字使用 `--tooltip-text`。菜单用更淡的 `--menu-surface`，悬浮项与提示框共用配色。优先通过 `App.vue` 的 Naive UI 主题统一调整。
- 新增选项时同步 `preferences.ts`、`zh.json`、`en.json`、`ja.json` 的 `appearance` 文案及下方测试。桌面布局切换不改变手机导航。
- 壁纸内置图取自已有的 `public/auth-brand/v1`。本地文件仅在当前浏览器解码，支持不超过 10 MB 的 PNG、JPEG、WebP，长边缩至 1600px 以内，存储 JPEG 数据。若浏览器配额紧张，清除壁纸可减小偏好体积。链接模式会从用户指定的 HTTP(S) 地址加载原图，跨域取色需要图片服务器允许 CORS。
- 在 `frontend` 运行 `npx vitest run p1/appearance` 与 `npx vue-tsc --noEmit -p p1/tsconfig.json`。浏览器复验覆盖主题恢复、窄屏面板、键盘选择、深浅色切换和上传失败。
