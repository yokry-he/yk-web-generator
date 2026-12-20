# Studio D 组：画布复制与组件复用

入口：已有的 [5182 演示](http://localhost:5182/p1/) → 项目 → 进入设计器。仅在编辑视图操作。两批都使用既有文档格式、权限、保存与撤销机制，不增加数据库字段、接口或生产依赖。

## P8.15 画布

- **复制拖动**：先按 Alt / Option，再用鼠标拖自由布局子层、绝对定位层或单选移动手柄。支持同级可定位多选，预览整组边界，松手选中新副本，一步撤销。小于 4 个屏幕像素按点击处理，Escape、失焦、指针取消、切换断点或选区取消草稿。普通流和网格单层沿用原生拖放，按 Alt 开始拖放时复制到插槽，不额外设置坐标。
- **快捷键分工**：先按下鼠标开始普通移动，再按 Alt，只暂停吸附；缩放和旋转不触发复制。Alt 悬停仍可测距，Ctrl / Command + Alt + C、V 仍复制和粘贴样式，Shift、Ctrl、Command 点击仍加选。触屏使用图层操作或浮动工具条，保留单指滚动。
- **连续副本**：让画布选中层获焦，重复按 Ctrl / Command + D，或点「复制选区副本」。首次直接复制自由层默认向右下各偏 16px，绝对层向右偏父宽 2%、向下偏 16px；拖出副本后沿用实际间隔，微移副本后按调整后的间隔继续。自由层追加到末尾，保留其他层依赖顺序的默认纵坐标。跨父级不能整体复制。切页、改选、换断点后重置间隔，不保存到项目。
- **选层**：Alt 点击按绘制顺序循环命中重叠层及其容器；Alt + Enter 使用焦点图层中心。双击容器自身空白处或在已选容器上按 Enter 进入首个直接子层，双击文本仍编辑文字。关联实例内部投影不是可选择的真实层。浮动栏可聚焦、上下级切换、锁定、组合、复制、删除；按 Escape 将焦点交回画布。
- **实现**：`CanvasCopyDrag.vue`、`copyPlacement.ts`、`useSelection.ts` 分别负责手势、坐标与命令。通过 `cloneManyForPaste` 重建内部引用。原生拖放在 `CanvasSurface.vue` 分流，穿透和下钻在 `CanvasNode.vue`。工具条由 `LayerActions.vue` 按需加载 `CanvasQuickTools.vue`。新增模块只在设计器使用；交付清单已含两个共享画布组件，无需新增访客依赖。

## P8.18 项目组件

1. 打开「项目组件库 → 项目组件」，选择源并展开「源影响范围」。按真实图层统计直接实例、经外层源传播的间接实例、涉及页面和局部覆盖，支持分页定位。统计是引用范围，不表示每个实例都会出现像素变化。编辑变体时仅统计选用该变体的分支。
2. 在源的「组件属性」中定义文本和子容器显隐。插入时在「内容插槽」预填或重置，检查预览，可与外观变体一起用于关联实例、独立副本或嵌入。选中源容器再选择另一个源，可指定「嵌入目标插槽」，默认追加至源末尾；跳过锁定层和其他源的内部容器。嵌入前用引擎检查循环、深度和展开预算，允许嵌套与插入共用一次撤销。插槽基于已有属性和子容器，不支持给单个实例注入任意子树。
3. 源至少有两个变体时，点「组合变体」。当前变体为基础，选择第二个变体，冲突字段以后者为准。核对色样和冲突清单，命名并应用。结果是独立普通变体，不改原变体、不持续联动，仍受每源 8 项上限。
4. 在「其他项目」选择来源，默认读取当前保存稿。点「查看来源版本」才读取账号修订列表或演示本机缓存。选历史修订只切换只读预览，不恢复或写回来源。切换项目或版本时撤下旧预览，失效响应不提交。
5. 「独立复制」保留原先完整导入路径。「更新已有组件」需手选当前页同类型源，逐项勾选根文案、同名同类型属性的默认文本或显隐、同名变体替换或新增变体。对照当前值与来源值，核对引用范围和更新后源预览，再确认。变体差异显示在清单中，源预览显示基础外观。保留本地源、属性及同名变体 ID 和实例覆盖，使用一次批处理，可撤销重做。

**更新边界**：没有持久跨项目绑定、自动同步、三方合并或单独组件版本库。选择性更新不替换整棵树、页面链接、素材、变量、令牌或根布局。跳过不匹配属性；锁定、涉及其他源、局部文字样式或变量定义冲突的内容不可按纯文本覆盖。完整迁移使用独立复制。使用现有项目读取与校验、组件文件白名单、图片解码、引擎预检和账号容量检查；最终仍由原保存端校验文档与修订号。未更改后端或放宽校验。回退编辑器代码无需迁移，已保存内容仍为普通图层、实例属性和变体。

**主要模块**：`ReusablePanel.vue`、`ComponentSlots.vue`、`ComponentImpact.vue`、`componentImpact.ts`、`VariantPanel.vue`；跨项目路径为 `ProjectComponentBrowser.vue` → `SavedComponentReview.vue` → 按需加载的 `ComponentUpdate.vue` 和 `componentUpdate.ts`。

## 核验

在指定工作树根目录使用已有依赖、已有 5182 演示服务。浏览器使用独立 Chromium 上下文，不访问实际业务服务。

```sh
npm --prefix frontend test -- p1/designer/{copyPlacement,selectionDrag,transformOverlay,transformRotation,canvasDrop,canvasSurface,largeLayers,componentUpdate,projectComponentBrowser,reusablePanels,variantPanel,engineVariants,componentFile,instances,engineFlowInstances,systemCanvas}.test.ts p1/delivery/pack.test.ts --maxWorkers=2
frontend/node_modules/.bin/vue-tsc --noEmit -p frontend/p1/tsconfig.json
node frontend/p1/designer/copyPlacement.browser.mjs
node frontend/p1/designer/componentUpdate.browser.mjs
node frontend/p1/designer/componentLibrary.browser.mjs
```

本批次 17 个测试文件、147 项通过，类型检查通过。旧宿主未传可选页面时，从目标源目录解析所属页，覆盖 `systemCanvas.test.ts:116`。浏览器验证了画布复制和撤销、穿透、1440/360/320px 布局、变体组合、插槽、嵌套、来源历史及选择更新。`componentLibrary.browser.mjs` 原脚本三次通过，包括重做、保存、刷新后显示「体验计划」及预览交互；未复现此前刷新失败，未确认是否与 HMR 有关。

未验证真实账号历史接口、真实数据库、生产构建及全量验收。原生流式拖放和旋转父级下复制没有单独的端到端断言。旧 `layout.browser.mjs` 普通移动的 Alt 时序由集成方处理。
