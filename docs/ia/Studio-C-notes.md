# Studio C：单选变换与局部文字样式

入口：[本机演示](http://localhost:5182/p1/) → 项目 → 进入设计器。选一个未锁定图层。窄屏用右上角「属性面板」打开抽屉。

## P8.15 / P8.16 单选变换

- 拖动选框上方的「旋转图层」手柄，靠近纸张顶边时手柄可能移到底边。悬停、聚焦或拖动时显示旋转中心。预览只转动选框，松手提交一次；Escape、失焦、丢失捕获、切换设备或选区会取消草稿。
- 开启画布吸附时，距 15° 的整数倍不超过 3° 自动吸附。Shift 强制按 15° 分档，Alt / Option 临时关闭。手柄获焦后，右、上方向键增加 1°，左、下减少 1°，Shift 加速到 15°，Home 归零。
- 「定位与尺寸」可输入旋转角度（`rotation`，−360 至 360）和旋转中心（`originX/Y`，各 0 至 100，默认 50，按未旋转边框盒的百分比）。改变中心会改变已有旋转的可见位置，不重写定位坐标。
- 自动高度的「宽高比」是 CSS 首选比例（`aspectRatio`，宽除以高，0.01 至 100；0 显式取消）。内容、内边距、最小高度及父布局仍可撑大实际框。固定高度不应用此比例。
- 「锁定宽高比」即 `lockAspect`，约束画布手柄和方向键缩放，按操作起点的实测比例联动，不强制联动属性栏两个数字输入框。Shift 拖动仍可临时等比。
- 自由布局直接子层及绝对定位层可选「缩放锚点」：`resizeAnchor` 默认 `auto` 固定对边，另有九点位置。与固定点重合的轴不移动；Ctrl / Command 拖动临时改为中心。流式层由父级控制位置。
- 已旋转层或有旋转祖先时，单选手柄按局部坐标工作，不显示未旋转坐标系的边线吸附。旋转不改变文档流占位，不保证可见内容留在父容器内。实例只转动外壳。这里不提供多选旋转。

三端走既有稀疏样式补丁。显式 0、false 和 auto 可以覆盖继承值；恢复按钮删除本端单项。几何逻辑在 `transform.ts`、`transformRotation.ts`，操作及属性入口在 `TransformOverlay.vue`、`TransformControls.vue`，画布、预览、交付共用 `canvasStyle.ts` 的独立 CSS rotate，保留悬停和动效属性。

## P8.17 富文本

- 选中标题、正文、按钮、表单标题或组件标题，在「内容」的原文输入框中选字，或双击画布文字后选取未修改的原文。也可用「全选文字」。局部工具显示选区内容，可设置加粗、斜体、下划线或删除线、字体、字号、文字色、底色，以及清除选区格式。属性栏输入框支持 Ctrl / Command + B、I、U。格式操作可撤销。
- 全层字体和局部字体使用无衬线、衬线、等宽、楷体、仿宋五种本机字体栈。不会请求外部字体，缺少指定字形时由浏览器回退。下划线与删除线共用一项，不能叠加。
- 原文 `text` 仍是纯文本。可选 `textRuns` 跨端共享，最多 64 段。每段 `{ start, end, style }` 使用原文 UTF-16 左闭右开区间，有序且不重叠；不能切断代理对或完整的 `{{变量}}`。选中部分变量会扩展到完整占位符，先分段再替换，未知变量保留原样。跨项目导入重命名变量时重算偏移。
- 片段只接收 `fontFamily`、`fontSize`（10 至 128px）、`weight`、`fontStyle`、`textDecoration`、`color` 和 `background`。颜色为六位十六进制。没有 HTML、脚本、远程字体、任意 CSS 或富文本粘贴。编辑中显示纯原文，退出后按样式渲染。
- **替换原文会清除旧范围**：行内编辑、普通输入、插入变量或应用文案提案修改原文且未提供新范围时，旧格式与文案一起进入撤销历史。建议先定稿再排版。修改变量的值不影响片段。跟随源的实例继承格式；自定义文案、子层文案覆盖及文字属性值不套用源范围，恢复跟随后重新显示。实例不直接写片段。

`InspectorText.vue` 静态引用 `TextRunControls.vue`，只在支持的节点挂载，选区存在时才渲染字体和颜色输入。编辑算法见 `textFormatting.ts`；运行时 `richText.ts` 已纳入 `delivery/pack.ts`，编辑器不随站点打包。`CanvasNode.vue` 用 Vue 纯文本插值渲染。前端 `engine.ts` 和 Go `validate.go`、`rich_text.go` 双重校验。

## 兼容和验证

旧项目不回填、不改 schema 版本，无数据库迁移。先升级校验端再启用编辑器。旧版严格校验器不识别新字段或字体；回滚应保留兼容读取，或恢复写入前备份，不直接丢弃片段与断点样式。

在工作树根目录执行：

```sh
npm --prefix frontend test -- p1/designer/{transformRotation,transformOverlay,transformResize,transform,transformDirect,responsiveLayout,instanceOverrides,richText,inspector,instances,engine,canvasSurface,componentFile,writingReview,designSystem}.test.ts p1/delivery/pack.test.ts --maxWorkers=2
npm --prefix frontend test -- p1/designer/responsiveLayout.test.ts --maxWorkers=2
frontend/node_modules/.bin/vue-tsc --noEmit -p frontend/p1/tsconfig.json
go test ./backend/internal/studioproject -run 'Test(StudioRichText|StudioTransform|ResponsiveLayout|StudioStyleThemes|StudioThemeBindings|StudioLayout|ValidateStudioDesign|StudioLayerProperties)$' -count=1
```

本机 5182 隔离浏览器检查：1440px 桌面，75% 缩放拖转 90°，撤销重做，改偏心和 35° 后对比图层与选框；切到 360px 检查键盘转动、页面和属性抽屉无横溢出。正文选区叠加粗体、斜体、楷体和字号，画布键盘选字加下划线，清除与撤销、改文案后清理。未连接真实账号或外部服务，未做完整发布或全仓验收。
