# Studio F：响应式断点、边框与层次

适用于 `frontend/p1` 多页设计器。两批共用原来的文档历史、保存与校验流程，不新增依赖、数据库表或存储键。

## P8.16 响应式断点

1. 从「画布设置 → 响应式断点」打开，也可在命令面板搜索「断点」。移动端和平板端填写**包含该像素**的宽度上限。默认移动端 ≤700px、平板端 701–1024px、桌面端 ≥1025px。当前端在继承图中突出显示。
2. 选中图层后，展开平板或移动端查看继承和覆盖的属性。两端各自继承桌面端，不互相继承。显式的 0、空串和空阴影数组属于覆盖。关联实例按源、变体和本地覆盖合并后的根样式展示。
3. 开启「窄容器自动单列」后，横向弹性容器和多列网格在内容宽度不大于阈值时临时纵向单列。内容宽度不含边框和内边距，按设计像素计算，不按缩放后显示宽度计算。它不切换子项设备、不改写栅格和原始布局。变宽自动恢复。
4. 「应用」把项目级配置一次写入历史。自定义画布宽度会立即重新判端，撤销、重做同样生效。「恢复默认断点」后应用可移除自定义项。单纯改画布宽度仍只影响本次视图。

可选字段 `design.breakpoints` 示例：`{"mobile":640,"tablet":900,"stackAt":480}`。要求整数 `320 ≤ mobile < tablet ≤ 2559`，保留三端可检查宽度。`stackAt` 为可选整数 120–2560，缺省关闭。设计稿缺少整个对象时沿用默认设置。多断点对照提供自定义边界两侧的相邻像素。

容器规则是全站选项，不针对单个容器配置。使用 ResizeObserver；不支持时保留原布局。自由布局、适应内容宽度的容器不参与自动单列，避免内容决定宽度又反向改变排布。固定子项、绝对定位和不可压缩内容仍需检查窄屏。

## P8.17 边框与层次

- 「属性 → 外观 → 独立边框」：选上、右、下、左，分别设置宽度、线型和颜色。宽度为 0–12 整数像素，0 显式关闭该边。支持实线、虚线、点线、双线；双线太细时浏览器可能按实线显示。未配置的边回落到统一宽度和颜色，未指定颜色时跟随文字。可单项或整组清除、恢复继承。
- 「属性 → 效果 → 多层阴影」：添加外阴影或内阴影，复制当前层、切换内外、上下移、调节偏移、模糊、扩展、颜色和不透明度。沿用最多 4 个自定义层，前面的层在上方，预设阴影仍在下方。小端删除全部自定义层会写入空数组；恢复继承与关闭效果不同。
- 「属性 → 效果 → 图层滤镜」：亮度、对比度、饱和度和灰度步长为 0.1%，色相旋转为 -180° 至 180°，复古色调与反相为 0–100%。图层滤镜与背景模糊分开，保留悬停变暗效果。

每端的 `border{Top,Right,Bottom,Left}{Width,Color,Style}` 是独立字段，颜色只接受六位十六进制，线型白名单为 `solid/dashed/dotted/double`。滤镜新增 `hueRotate/sepia/invert` 三个数值字段。继承、样式复制、实例覆盖、内边距手柄和非对称按钮点击范围使用同一套边框约定。阴影仍用原 `shadows` 数据结构。

## 交付与兼容

- 入口为 `ResponsiveSettings.vue`、`BorderControls.vue`、`ShadowLayers.vue` 和 `AppearanceControls.vue`。设置弹层及边框子面板按需加载。`responsive.ts`、`containerLayout.ts`、`borders.ts` 已列入 `frontend/p1/delivery/pack.ts`；独立预览和交付工程的 `visitor/Site.vue` 共用宽度判定与画布渲染。
- 现有 P1 离线项目 JSON 备份包含设计字段，恢复时重新校验；源码包按已保存快照生成，先保存再交付。P1 当前没有单独下载单文件 HTML 的入口。旧版 `/studio-v2` 单页作品集的独立 HTML 使用另一份文档模型，不在本次修改范围。
- 无需迁移旧稿。先升级 Go 校验端，再启用编辑器。回滚须保留兼容读取能力，或恢复写入新字段前的项目备份；旧严格校验器会拒绝新字段。不要直接删改线上项目。

## 定向验证

在工作树根目录运行。浏览器脚本复用已有 `http://localhost:5182/p1/` 演示，使用隔离 Chromium 上下文。未安装依赖、启停服务或执行全量发布验收。

```sh
npm --prefix frontend test -- p1/designer/borders.test.ts p1/designer/appearance.test.ts p1/designer/appearancePanel.test.ts p1/designer/styleClipboard.test.ts p1/designer/buttonHit.test.ts p1/designer/responsive.test.ts p1/designer/breakpointPreview.test.ts p1/designer/responsiveLayout.test.ts p1/designer/instanceOverrides.test.ts p1/designer/transformDirect.test.ts p1/designer/canvasSurface.test.ts p1/designer/inspector.test.ts p1/designer/projectComponentBrowser.test.ts p1/delivery/pack.test.ts --maxWorkers=2
go test ./backend/internal/studioproject -run 'Test(Breakpoints|ResponsiveLayout|StudioBorderEffects|StudioAdvancedAppearance|StudioShadowsAtMaximumDepth)$' -count=1
frontend/node_modules/.bin/vue-tsc --noEmit -p frontend/p1/tsconfig.json
node frontend/p1/designer/responsive.browser.mjs
node frontend/p1/designer/breakpointPreview.browser.mjs
node frontend/p1/designer/borders.browser.mjs
```

本次定向验证：前端 14 个文件共 93 项、Go 指定用例、P1 类型检查和以上三个浏览器脚本通过。浏览器覆盖 320、390、768、1440px，独立预览检查 640/641px 视口分界及 630/631px 内容宽度分界。交付验证覆盖运行时依赖闭包、工程快照、离线备份恢复和访客组件，未执行解压后的全新安装构建或真实账号服务联调。
