# Studio B：专业布局与图片形状

入口：[5182 本机演示](http://localhost:5182/p1/) → 项目 → 进入设计器。窄屏从「属性面板」打开当前选区。本文补充 [P8.2](P8.2.md) 和 [P8.9](P8.9.md)；原「自由布局」开关仍只改容器开关。

## P8.16 专业布局

- 单选未锁定的普通区块，在「布局」切换横向弹性、纵向弹性或网格。九点对齐一次修改主轴分布与交叉轴对齐，网格可点选 1–6 列；旁边的示意图反映方向、列比例和间距，不按子层实际尺寸绘制。换行、拉伸、两端分布、列比例和跨度仍用原控件。
- 打开「画布间距手柄」或画布设置中的「样式手柄」。绿色实心条向内增加内边距，橙色空心条向外增加外边距，红色条调整水平或垂直间距。悬停或聚焦可查看范围；拖动预览，松手一次提交，Escape 取消。方向键调整 1px，Shift 加速为 10px，Home / End 取边界。
- 外边距只适用于普通流、网格和吸顶层，范围 0–320px。自由或绝对定位项没有外距手柄，自由容器不显示行列间距。网格优先使用浏览器解析的轨道；Flex 以实际子项含外距的边界估算。每轴只显示一个代表性间距，空间不足时优先留出尺寸手柄与文字编辑区，可改用属性栏数字。
- 「保留位置转自由布局」按定位父级边框内沿读取直接子层的布局坐标，不含缩放和旋转。写入当前断点的自由坐标；脱离流式排版时会将非固定、非适应内容的普通子层宽度转为实测固定像素，自动高度容器尽量保留实测最小高度。不会改锁定子层、嵌套内容或源组件。整次转换只产生一条历史。
- 「按位置转自动布局」对文档顺序一致、不交叠的单行或单列拟合方向、起始内距、轴间距和各项前边距。原网格、含锁定项或绝对定位项以及不能拟合的组合沿用原自动配置，不改变图层顺序。自由坐标保留。需要原样恢复时用撤销；简单切换用原开关。

**限制**：按整数设计像素测量，受自由坐标 3200px、可见边缘 32px、最小高度 1600px 和各项间距上限约束。换行、复杂跨度、锁定项、吸顶和内容重排可能产生偏差。无法完整测量或超过 1000 条命令时不提交。桌面修改仍按现有规则被未覆盖的较小断点继承。

实现：`LayoutControls.vue` 按需加载 `LayoutVisual.vue`，由 `layoutWorkspace.ts` 连接当前设计器选区，`layoutConversion.ts` 生成批量命令。`transformDirect.ts` 测量手柄，`DirectHandles.vue` 绘制提示；`TransformOverlay.vue` 仅调整间距拖出纸张后取消时的指针捕获。不增加布局存储字段。

## P8.17 图片与形状

1. 单选图片，展开「图片裁剪与蒙版」。选覆盖裁剪、完整显示或拉伸，调节 100%–400% 缩放，点击预览或拖动焦点，也可输入 X、Y 百分比。仅改变显示，不改素材文件、引用或替代文本。
2. 「形状蒙版」支持无、圆形、椭圆、圆角矩形、菱形和多边形。圆形使用短边内切圆，圆角矩形单独设置 0%–50% 圆角。蒙版与原有渐隐效果独立；取景和形状分别重置，断点和实例可恢复继承。
3. 「添加 → 基础组件 → 矢量形状」插入带填色的空区块，在「矢量形状」展开编辑。也可选已有空区块。选择多边形后拖顶点，或在顶点列表选中后输入坐标；加号在当前点与下一点之间插入中点，删除至少保留三个点。颜色与尺寸仍用「外观」和「定位与尺寸」。
4. 焦点和顶点均支持方向键微调 1 个百分点，Shift 为 10 个百分点。拖动时只更新局部预览，松手一次提交；Escape、失焦或丢失捕获则取消。多边形模式下拖动编辑顶点，图片焦点改用数字框。

**限制**：预览区会限制极端宽高比，最终以画布和独立预览为准。未产生裁切的轴在 100% 时移动焦点可能没有视觉变化。形状是百分比轮廓，不支持曲线或任意 SVG 路径；非零有向面积的自交轮廓不保证简单多边形。空区块加入子层后保留形状设置但停止裁切，避免遮住可聚焦的内容。

### 契约与回退

- 设计文档仍为版本 2，桌面 `style`、`tablet`、`mobile` 中均为可选字段。旧项目不回填；默认居中覆盖、100% 缩放、无形状裁切。无数据库结构变动。
- `imageFit`：`cover | contain | fill`；`imageFocusX/Y` 各 0–100，`imageZoom` 100–400。`shapeMask`：`none | circle | ellipse | rounded | diamond | polygon`，`shapeRadius` 0–50。`shapePoints` 为 3–12 对交错的 X、Y 整数百分比（0–100），整体覆盖；拒绝重复点和零有向面积。未自定义时多边形采用五边形。
- `ShapeControls.vue` 和 `ShapeSurface.vue` 仅在展开后加载。前端引擎与 Go 的 `validate_shape.go` 共用 `testdata/shape.json` 样例；`shape.ts` 仅从白名单和数值生成样式，随 `delivery/pack.ts` 打包，画布、预览、访客使用同一渲染路径。
- 先升级后端校验，再开放新编辑器。旧版严格校验器不识别新字段；回退界面应保留读写和渲染兼容。要退回旧校验器，先导出备份并确认项目及历史版本均无新增字段，不能直接清理线上数据。

## 验证

在工作树根目录执行。浏览器脚本依赖已运行的 5182 演示、仓库已有 Playwright、Chromium 和本地 tar；创建隔离项目，阻断业务 API 和外站请求，只读取交付包指定条目。

```sh
npm --prefix frontend test -- p1/designer/layoutVisual.test.ts p1/designer/transformDirect.test.ts p1/designer/transformOverlay.test.ts p1/designer/layout.test.ts p1/designer/layoutPlacement.test.ts p1/designer/shape.test.ts p1/designer/canvasSurface.test.ts p1/designer/appearance.test.ts p1/designer/instanceOverrides.test.ts p1/designer/inspector.test.ts p1/delivery/pack.test.ts --maxWorkers=2
frontend/node_modules/.bin/vue-tsc --noEmit -p frontend/p1/tsconfig.json
go test ./backend/internal/studioproject -run '^TestStudioImageShapes$' -count=1
node frontend/p1/designer/layoutShape.browser.mjs
```

本次定向验证：11 个前端测试文件共 111 项通过，P1 类型检查和 Go 专项通过。Chromium 验证了 1440px 和 320px、布局切换、间距拖动与取消、保位转换、顶点编辑、焦点缩放、撤销、预览，以及源码包中的形状运行时、顶点与图片参数。未运行全量验收、账号库、生产部署或下载包的独立构建。
