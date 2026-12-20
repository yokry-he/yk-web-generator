# P5.9 高级外观

在主平台设计器中单选未锁定的图层，打开属性栏；窄屏使用「属性面板」抽屉。选中关联实例时，编辑的是实例自己的外观，适用的控件按源图层类型显示。

## 编辑与预览

- **外观 → 独立圆角**：四个输入框按左上、右上、左下、右下排列。未设置的角使用基础圆角，基础值未指定时按钮为 6px，其它图层为 0。单角可设为 0。清除一角恢复该角的继承；清除整组不会清掉基础圆角。
- **外观 → 渐变细节**：先填「渐变终色」，背景色即起色。线性渐变可调角度，径向渐变可调中心 X、Y。填中间色后可以指定色标位置。关闭中间色恢复双色。容器有背景图时保留原有半透明渐变遮色；渐变不修改素材。
- **效果 → 多层阴影**：添加后按编号选层，可设偏移、模糊、扩展、颜色、不透明度及内阴影。上移、下移改变绘制顺序，第 1 层在最上面。自定义层与原来的预设独立，删除最后一层仍保留预设。要完全关闭阴影，需同时关闭预设并移除自定义层。
- **效果 → 蒙版与混合**：线性淡出可调角度，径向淡出从中心向最近边缘变化，两者都可调淡出起点。蒙版作用于整个图层和子内容，不改变布局、命中范围或可访问性树，不应代替隐藏或禁用。混合结果取决于图层下方的颜色。
- **效果 → 图层滤镜**：模糊、亮度、对比度、饱和度、灰度依次作用于图层自身；「背景模糊」仍只处理图层后方。悬停变暗与静态滤镜叠加，减少动态效果时保留静态滤镜。
- **文字 → 排版细节**：标题、正文、按钮、表单和组件可调字距、词距、字形、文字装饰及大小写。大小写只影响渲染，不改写文案、变量值。

切换设备会重建属性栏。平板、手机分别继承桌面，单项和整组都可恢复，其他组和断点不变。数值及颜色连续编辑按图层、设备、字段合并撤销，阴影还区分层序号和参数。增删、排序、选择枚举和组重置各自为一步；展开、折叠、选层不写历史。

## 数据约束

以下均为 `NodeStyle` 可选字段，可出现在 `style`、`tablet`、`mobile`。缺键表示继承；空串、0、空数组和 `none` 是显式值。数值允许范围内的小数；颜色仅接受 `#RRGGBB`。不接受 CSS 片段、任意 URL、脚本或自定义函数。

| 字段 | 取值与含义 |
| --- | --- |
| `radiusTopLeft`、`radiusTopRight`、`radiusBottomLeft`、`radiusBottomRight` | 各 0 至 200px。渲染简写使用顺时针顺序。 |
| `shadows` | 0 至 4 个完整对象。每项仅含 `x`、`y`（各 -200 至 200px）、`blur`（0 至 120px）、`spread`（-100 至 100px）、`color`、`opacity`（0 至 100%）、`inset`（布尔）。按整个数组覆盖，`[]` 关闭继承的自定义层。 |
| `gradientType`、`gradientMiddle`、`gradientStop` | `linear`（默认）或 `radial`；中间色可为空串；位置 0 至 100%，默认 50%。仍由 `gradientEnd` 控制开关。 |
| `gradientX`、`gradientY` | 径向中心，各 0 至 100%，默认 50%。 |
| `mask`、`maskAngle`、`maskStart` | `none`（默认）、`linear`、`radial`；角度 0 至 360°，默认 180°；起点 0 至 100%，默认 40%。 |
| `blendMode` | `normal`（默认）、`multiply`、`screen`、`overlay`、`darken`、`lighten`、`soft-light`、`difference`。 |
| `filterBlur`、`brightness`、`contrast`、`saturation`、`grayscale` | 0 至 32px、0 至 200%、0 至 200%、0 至 300%、0 至 100%；默认分别为 0、100、100、100、0。 |
| `letterSpacing`、`wordSpacing` | -5 至 32px、0 至 64px。 |
| `fontStyle`、`textDecoration`、`textTransform` | 字形 `normal` 或 `italic`；装饰 `none`、`underline`、`line-through`；大小写 `none`、`uppercase`、`lowercase`、`capitalize`。 |

## 实现与兼容

前端在 `frontend/p1/designer/`。入口 `InspectorPanel.vue` 按组装配 `AppearanceControls.vue`、`AppearanceNumber.vue` 和 `ShadowLayers.vue`。控件从合并样式读值，只用当前端本地覆盖生成 `patch`。字段定义见 `model.ts`；`appearance.ts` 维护选项、范围和启用条件。`engine.ts` 校验并复制阴影层、按值比较历史。`styleClipboard.ts` 仅传递兼容外观和当前启用的渐变、蒙版参数，不粘贴布局、交互或素材。既有命名变体的白名单不变。

画布、预览和独立预览共用 `canvasStyle.ts` 与 `appearanceStyle.ts`，仅从受限数据生成样式。`appearance.css` 补充悬停亮度。服务端 `backend/internal/studioproject/validate.go` 在 JSON 预检阶段限制阴影层数，随后逐字段校验；没有扩大文档深度或变更数据库结构。

旧稿无需迁移。先升级服务端校验器，再开放新控件。写入新字段后，旧严格校验器会拒绝文档。回滚应保留兼容读写能力或使用写入新字段前的备份，不可仅改版本号或批量删除字段。

## 验证

在工作树根目录执行：

```sh
npm --prefix frontend test -- p1/designer/appearance p1/designer/inspector.test.ts p1/designer/styleClipboard.test.ts p1/designer/canvasSurface.test.ts p1/designer/engine p1/designer/instances.test.ts p1/designer/buttonStates.test.ts p1/designer/motionRuntime.test.ts
frontend/node_modules/.bin/vue-tsc --noEmit -p frontend/p1/tsconfig.json
go test -count=1 ./backend/internal/studioproject
node frontend/p1/designer/appearance.browser.mjs
```

最后一条复用仓库验收脚本的 Playwright 和 Chromium，要求已有 [5182 本机演示](http://localhost:5182/p1/)。仅在独立上下文编辑示例，拦截业务接口，检查撤销、重做、三端样式、保存重开、独立预览和 320、390、768、1120、1440px 属性栏横向溢出。
