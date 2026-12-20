# Studio A：多选变换与多层背景

入口：[本机演示](http://localhost:5182/p1/) → 项目 → 进入设计器。以下内容补充 [P8.8](P8.8.md)、[高级外观](appearance.md) 和 [P8.10](P8.10.md)。

## P8.15 多选变换

- 框选或加选同一父级的未锁定绝对定位层，或同一自由容器的直接子层。拖动选中项移动整组；四角和四边手柄缩放位置与尺寸。按 Shift 等比，Ctrl / Command 居中，可叠加。手柄聚焦后方向键按 1 个逻辑像素调整，Shift 加速到 10 个；键盘不吸附。触屏保留点选和滚动，可直接拖手柄。
- 智能吸附遵循「画布设置」，Alt / Option 临时暂停。以 6 个屏幕像素为容差比较父级、同级、已启用的标尺线和等距位置。另一轴投影相交的邻项参与间距计算，可居中填补间隔或延续已有间距。数字为逻辑像素；居中缩放不自动套用等距位置。
- 仅预览外框，松手一次批量写入当前断点，保留选区，支持撤销重做。Escape、失焦、取消指针或切换选区均丢弃草稿。流式、锁定、跨容器、旋转父级和无法完整测量的选区不启用手柄。含旋转层的选区仅等比缩放，不改角度。
- 绝对定位使用百分比 X 和像素 Y，自由定位使用像素坐标。缩放按所有成员的合法倍率交集限幅；百分比宽、固定像素及自动最小高度沿用单选语义。填充、适应内容仅在改变对应轴时切为固定。不会缩放字号或递归改写子树；文字换行和内边距可能撑高自动高度，需精确高度时使用固定像素。
- `CanvasSelection.vue` 管理指针及边缘滚动，`SelectionTransform.vue` 同步建立选区测量与预览，只有 `SelectionHandles.vue` 在多选可变换时异步加载。原先把手势绑定放在异步组件内，首次加载慢时按下事件会丢失。`selectionDrag.ts`、`selectionTransform.ts` 和 `selectionSpacing.ts` 分别处理同级校验与移动、倍率和补丁、间距候选。无新文档字段。

## P8.17 多层背景

1. 在「外观」设置背景色、容器背景图和渐变终色。绘制顺序从底到顶为颜色、一张背景图、一层渐变；不新增图片地址入口。没有渐变时，背景图继续使用原有暗色遮罩。
2. 展开「渐变细节」。可指定独立起色、调整渐变不透明度、切换线性或径向、调整角度或中心。在「附加色标」点加号，从最大空档插入插值色，按编号选取后编辑颜色、位置或删除。位置受左右相邻附加色标限制；可使用相同位置形成硬边。原中间色仍单独启用和定位。色带只展示颜色分布，最终混合结果以画布为准。
3. 「效果 → 蒙版与混合 → 背景混合模式」只混合背景图层与底色，不改变文字和子层。原「混合模式」继续控制整个元素与下方内容的混合。两项分别支持正常、正片叠底、滤色、叠加、变暗、变亮、柔光和差值。
4. 沿用设备与实例局部覆盖；添加、删除、交换及恢复继承各可撤销，连续修改按色标编号和参数合并。复制样式深拷贝色标，不复制图片素材。

### 数据与兼容

沿用原有 `gradientType`、`gradientEnd`、`gradientMiddle`、`gradientStop` 和 `blendMode`。下列可选字段仅写在 `style`、`tablet` 或 `mobile`，不改变 schema 版本、数据库或命名变体白名单。

| 字段 | 约束与默认值 |
| --- | --- |
| `gradientStart` | `#RRGGBB`，缺省沿用原起色逻辑，空串显式跟随背景色。 |
| `gradientStops` | 最多 6 个附加色标，每项仅有 `color`（六位十六进制色）和 `position`（0–100，非递减）。整体覆盖，`[]` 关闭继承的附加色标，不影响原中间色。 |
| `gradientOpacity` | 0–100%，有背景图默认 60%，无图默认 100%，不修改图层不透明度。 |
| `backgroundBlendMode` | 与原 `blendMode` 共用 8 个枚举值，默认 `normal`。 |

`AppearanceControls.vue` 展开时加载 `GradientLayers.vue`。前端命令和 Go 项目校验拒绝非法颜色、超量、乱序、未知字段和任意 CSS。画布、预览及交付工程共用 `appearanceStyle.ts`、`canvasStyle.ts` 和 `gradientLayers.ts`，后者已加入 `delivery/pack.ts`。旧项目无需转换。上线应先更新服务端校验；旧严格校验器会拒绝新字段，回滚需保留兼容校验或恢复使用新字段之前的项目版本。

## 本次验证

在工作树根目录运行，浏览器脚本仅使用已有的 5182 演示服务和隔离上下文：

```sh
npm --prefix frontend test -- p1/designer/selectionTransform.test.ts p1/designer/selectionDrag.test.ts p1/designer/useNudge.test.ts p1/designer/gradientLayersPanel.test.ts p1/designer/gradientLayers.test.ts p1/designer/gradientPreview.test.ts p1/designer/appearance.test.ts p1/designer/appearancePanel.test.ts p1/designer/styleClipboard.test.ts p1/designer/instanceOverrides.test.ts p1/delivery/pack.test.ts --maxWorkers=2
frontend/node_modules/.bin/vue-tsc --noEmit -p frontend/p1/tsconfig.json --pretty false
go test -count=1 ./backend/internal/studioproject -run 'TestStudio(GradientLayers|AdvancedAppearance)'
node scripts/acceptance/studio-designer-next.mjs --selection
node frontend/p1/designer/selectionTransform.browser.mjs
```

- 11 个前端测试文件共 58 项、P1 类型检查、Go 专项通过。原 `--selection` 脚本未改断言，修正加载时序后连续 5 次通过。另用独立脚本阻塞手柄响应至撤销完成，检查取消、重拖、组合入口、选区保留、键盘缩放及 360px 窄屏。
- 另在隔离 Playwright 检查 Shift 拖角、渐变起色与附加色标、径向、背景滤色、撤销重做、6 个附加色标上限和 1440/390/320px 横向溢出。未运行账号服务、生产构建或全量验收。
