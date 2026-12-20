# P5.10 图层动效与时间轴

## 编排与预览

1. 在设计器选中一个未锁定的普通图层或源组件，打开属性栏的「动效与时间轴」。点「添加动效片段」默认添加 400 ms 的上移入场；也可以直接选触发条件创建第一段。关联实例跟随源组件，解除关联后可以单独编辑。
2. 选择时间条编辑该段。开始延迟相对上一段结束计算，首段相对触发时刻计算。滑杆用于粗调，数字框可精确到 1 ms。用上下箭头改变顺序，片段的延迟、时长和曲线随片段移动。删除需要确认，删除最后一段不影响已启用的状态过渡。
3. 重播会同时播放当前画布选区和属性栏小样；支持暂停、继续和停止。试播不执行链接或交互流程，不写入历史。属性修改即时生效，连续调节同一时间字段可一次撤销。所有设备共用编排，原有断点样式保持独立。
4. 「状态过渡」可单独启用。上浮、放大、变暗作用于悬停和聚焦，优先于原悬停效果；「沿用原有状态」只设置过渡时间和曲线。悬停、选中状态的文字色和背景色同步过渡，背景图片与渐变的切换不做插值。关闭后恢复图层原有行为。
5. 点「预览」测试真实触发，保存后用「独立预览」复核。按钮点按沿用链接或流程，动效不拦截导航，不延后业务操作。禁用按钮不响应悬停和点按。键盘聚焦会结束透明入场，避免焦点不可见。

| 触发方式 | 行为 |
| --- | --- |
| 图层入场 `enter` | 进入预览或隐藏的父容器重新展开时播放，不等待滚动。 |
| 首次滚入视口 `scroll` | 包括初次就在视口中的情况。首次可见后取消观察；重新挂载或展开时重新计次。 |
| 每次滚入视口 `reenter` | 离开再进入可重播；当前动画尚未结束时不叠加。 |
| 悬停或聚焦 `hover` | 鼠标进入或键盘焦点从外部进入时播放，不额外制造 Tab 停靠点。 |
| 点按按钮 `click` | 仅按钮可用；鼠标、触屏和原生键盘激活均可触发，再次激活从头播放。 |

例如，选中一张图片，设为首次滚入，上移 400 ms、延迟 100 ms，再加脉冲 300 ms、延迟 50 ms。时间条分别覆盖 100–500 ms、550–850 ms，整个序列 850 ms。

## 文档契约

可选的 `DesignNode.motion` 示例：

```json
{
  "trigger": "scroll",
  "clips": [
    { "effect": "rise", "duration": 400, "delay": 100, "easing": "ease-out" },
    { "effect": "pulse", "duration": 300, "delay": 50, "easing": "ease-in-out" }
  ],
  "transition": { "effect": "lift", "duration": 180, "easing": "ease-out" }
}
```

- 最多 8 段。时长 80–3000 ms、延迟 0–2000 ms、状态过渡时长 80–1000 ms，均为整数。曲线限 `ease-out`、`ease-in-out`、`ease-in`、`linear`。
- `fade`、`rise`、`slide`、`zoom` 在入场或滚入的首段从透明开始，后续片段和交互触发从原位变化后复原。`pulse`、`float` 始终往返。结尾保留原不透明度，不覆盖图层的悬停变换。
- `transition` 可省略，效果限 `inherit`、`lift`、`grow`、`dim`。仅配置过渡时写 `trigger: "enter"` 和 `clips: []`；全部关闭后移除 `motion`。不允许任意关键帧、脚本、样式字符串或实例本地动效。
- 前端 `engine.ts` 校验命令和快照，复制时独立克隆，服务端 `backend/internal/studioproject/validate.go` 复核。兼容 schema 1/2 旧稿，不新增表、列、生产依赖或接口。先升级校验端再启用编辑器；旧校验器不识别新字段，回滚应保留兼容读取或恢复写入前的备份，不要批量丢弃动效。

## 运行边界

`MotionPanel.vue`、`MotionTimeline.vue`、`MotionTime.vue` 只在编辑器使用。预览与交付站点均通过 `CanvasSurface.vue`、`CanvasNode.vue` 使用 `motion.ts`、`motionRuntime.ts`。时间轴由原生 [Web Animations API](https://developer.mozilla.org/en-US/docs/Web/API/Element/animate) 播放，每个图层一次只运行一条序列。滚入参考 [Motion 的视口触发模式](https://motion.dev/docs/inview)，共用一个 [IntersectionObserver](https://developer.mozilla.org/en-US/docs/Web/API/Intersection_Observer_API)，不逐帧读取布局。

系统 `prefers-reduced-motion: reduce` 或工作台 `data-motion="reduce"` 任一生效，停止时间轴、禁用试播、关闭过渡，保留内容及原有功能。隐藏、切页、退出预览和卸载时取消播放并清理监听；最后一个观察目标移除时断开观察器。不支持视口观察时退化为入场，不支持原生动画时直接显示内容。

## 复测

在项目工作树根目录执行。Go 用例通过 overlay 映射到已有校验包，不写入后端测试目录。最后一项要求已有 5182 演示服务和仓库验收所用的 Playwright、Chromium，只创建临时浏览器上下文，不连接账号或数据库。

```sh
npm --prefix frontend test -- p1/designer/motion
frontend/node_modules/.bin/vue-tsc --noEmit -p frontend/p1/tsconfig.json
go test -count=1 -overlay=frontend/p1/designer/testdata/motion-overlay.json ./backend/internal/studioproject
node frontend/p1/designer/motion.browser.mjs
```

浏览器验收覆盖 1440px 与 360px 的时间条几何、片段编排、播放控制、删除撤销、点按、滚入、减少动态效果、独立预览和交付文件清单。组件测试直接挂载访客入口验证观察器复用和释放；这些检查不替代完整交付包的离线安装与构建。
