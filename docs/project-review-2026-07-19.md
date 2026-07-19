# YK Web Generator 项目评审报告

> 评审日期：2026-07-19 · 方式：全量源码勘察 + 构建/测试实跑验证
> 验证结果：`go vet` 干净、`go test ./...` 5 包全过、前端 `npm run build` 成功（17s）

---

## 一、一句话结论

**这不是一个失败的项目，但它是"两层皮"：工作台外壳（前端 UI + 元数据治理模型）做到了 70 分，而核心价值（模板驱动生成）目前只有 15 分——生成器不从 `templates/` 读任何文件，20+ 个"模板"产出的是同一套 9 文件骨架。**

不建议整体推倒重来。建议"换心脏"式重构：保留工作台与治理模型，重写生成引擎，补齐安全与持久化。

## 二、实测出的真实现状

| 维度 | README 的叙事 | 实测现实 |
|---|---|---|
| 模板库 | 5 大类 20+ 商用模板 | `filesFor()` 忽略 template 参数（`generator.go:507-539`），所有模板产出同一骨架；`templates/` 目录 61 个真实源文件**从未被后端读取** |
| 生成产物 | 可运行项目 | 单页 App.vue（标题+标语+按钮），无路由无页面；组件库适配文件未被 import，是死文件；色阶全部退化为同一颜色 |
| MySQL 私有化 | 完整数据模型 | 仅迁移端点写入、无任何读路径；项目/会话/审计全内存，重启全丢 |
| 平台权限 | 角色/权限/审计 | 14 个权限码只护住 4 个只读端点；generate/write/preview/deploy/migrate **全部无认证**，且未认证操作不留审计 |
| 预览/部署 | TTL 30 分钟自动过期 | `CleanupExpired()` 从无生产调用（死代码）；ID 秒级碰撞致僵尸进程；无并发上限 |
| 交付镜像 | Docker 私有化部署 | Dockerfile 运行镜像 distroless **无 python3**，容器内预览/部署必败 |

## 三、值得保留的亮点（约占六成）

1. **前端工作台**：信息架构清晰（模板/生成/主题/预设/项目/运行/部署/设置 8 视图），设计 token 集中，6 套主题机制成立，`vue-tsc` 严格模式构建通过。
2. **宏协议设计**：`$M{namespace.key}` 避开 Vue/JSX/JS 模板语法冲突，渲染器（`renderer.go`，47 行）缺变量即报错，有测试。
3. **治理元数据模型**：template family / industry pack / preset / theme / version / audit 的领域建模是认真想过的，这是重做时最该继承的资产。
4. **后端包边界**：`internal/generator|platform|storage|worker` 分包合理，注释质量在同类项目里属上乘。
5. **测试态度**：generator 包 611 行测试，schema 与磁盘 SQL 一致性都有校验。
6. **两份高质量"展品"**：`templates/` 下 2 个真实 Vue 项目、`template-examples/admin-system`（Vue3+NestJS+Prisma）质量中上——目前只是没被接入生产流程。

## 四、按严重度排序的问题清单

### P0 — 核心价值缺失
1. **模板系统是摆设**：生成内容全部硬编码在 Go 字符串函数里（`generator.go:1272-2085`），模板目录零接入；模板源里 `$M{}` 宏密度为零（仅文档讲解提及）；`personal-homepage` 数据文件仍硬编码姓名 `yokry`。
2. **组件库适配语义塌缩**：主题只有 7 个 token，适配文件的 `primary50~500` 等色阶全部 `themeTokenOr` 退化为同一色；`focus` 硬编码 `#2563eb`；产物 package.json 不含组件库依赖、版本全钉 `latest`。

### P1 — 安全红线（当前只能绑 loopback 自用）
3. 写操作/进程操作端点全线无认证（`main.go:136-158`），`projects.generate` 权限码定义了却从未引用。
4. 明文密码比较 + 默认口令 `admin123` 硬编码（`platform.go:249,438-440`），登录零限流，token 随 JSON 下发落 localStorage。
5. 迁移端点仅靠环境变量挡门，且向客户端回显 MySQL 错误细节（`main.go:213-224`）。

### P2 — 稳定性
6. Worker：`CleanupExpired` 死代码；`freePort` 先听后放的 TOCTOU 竞争；秒级 ID 碰撞；无主进程优雅关停，python 子进程成孤儿（仓库里 6 月的 `previews/` 残留就是实证）。
7. 内存 map 全无所限/无清理（项目、会话、审计），日志接口无界读文件。
8. HTTP 无读写超时、无 body 上限；zip 全内存构建。

### P3 — 工程卫生
9. 前端 god composable：`useWorkspace.ts` 2350 行、~170 个导出，每个视图全量解构；挂载时无条件发起全部 API。
10. 依赖失控：11 个组件库 + React 运行时塞进 Vue 应用，node_modules 1GB，主 chunk 1053KB；构建工具链误放 `dependencies`。
11. 三套并行 i18n 机制（vue-i18n JSON / `localizedCopy` / 只翻中文的 `localizeExact` 硬编码表），日语用户面对大量英文原文。
12. `styles.css` 5471 行单文件、仅 4 个媒体查询；`naive-ui-cus.css` 是 1 行死文件仍被引入。
13. 模板目录混入 136MB node_modules + dist；根目录有空文件 `div`；`.DS_Store` 入库；生成产物目录含 .go 文件污染 `go test ./...`。

## 五、优化方案（三阶段路线图）

### 阶段 1 · 安全与卫生（1-2 天，低风险高收益）
- [ ] 给全部写/进程端点挂 `requirePlatformSession`（权限码已现成，改动集中在 main.go 路由注册处）
- [ ] 密码改 Argon2id/bcrypt 哈希；登录加频率限制；移除默认口令或启动时强制改密
- [ ] 接 `CleanupExpired` 到 ticker；预览/部署加并发上限（如 10）；ID 改 `项目ID-纳秒时间戳-随机后缀`
- [ ] 主进程加 signal 处理，退出前 kill 全部子进程；启动时扫描收割 `previews/` 历史残留
- [ ] HTTP server 补 Read/Write/Idle 超时 + 请求体上限；迁移端点不再回显内部错误
- [ ] 清理：模板目录的 node_modules/dist 加入忽略并删除；删空文件 `div`、死文件 `naive-ui-cus.css`；`generated/` 等产物目录移出 Go 模块枚举范围
- [ ] Dockerfile 运行镜像补 python3（或把预览运行时改为 Go 原生静态服务，**推荐后者**：`http.FileServer` 几十行即可替代 python，同时消灭对 python 的部署依赖）

### 阶段 2 · 换心脏：真正的模板驱动生成（3-5 天，本项目最重要的事）
这一步做完，项目才"名副其实"：

1. **模板包规范**：`templates/<id>/manifest.json + source/**`，source 内用 `$M{}` 标注变量；先按 `templates/official-site-vue-go/docs/development-plan.md` 阶段 4 的既有计划，把 2 个真实模板源完成变量抽取（品牌、姓名、联系方式、社交链接等）。
2. **生成器改造**：`filesFor()` 改为 `拷贝模板目录 → 遍历文本文件做 RenderTemplate 宏替换 → 按 selectedThemes 追加 tokens.css / themes.ts → 按 presets 注入对应模块文件 → 按 componentLibraries 生成适配文件`。硬编码骨架函数降级为"无模板目录时的 fallback"。
3. **模板完整性校验**：`/api/templates/scan` 从"扫请求体"改为"扫模板目录"，校验 manifest 声明的变量/组件库/预设与源码实际的一致性（现在 manifest 声称 5 组件库、源码 0 依赖，这种脱节应被扫描直接报红）。
4. **主题系统补全**：每套主题从 7 token 扩到完整色阶（50-900），`focus` 随主题派生；组件库适配文件进产物的 `package.json` dependencies + main.ts import，版本钉具体号而非 `latest`。
5. **质量门禁生效**：qualityChecks status=fail 时阻止 package/write（或至少要求显式确认）。

### 阶段 3 · 前端减负与持久化（持续）
- [ ] `useWorkspace.ts` 按域拆 4-5 个 store（生成器/主题/部署/平台账号），视图按需解构；路由懒加载
- [ ] 组件库预览改为按需异步加载或独立子包，主应用只留 naive-ui；React 预览移到独立 entry（或 iframe 隔离）
- [ ] i18n 收敛为单一 vue-i18n 机制，后端文案 key 化而非 `localizeExact` 硬编码对照表
- [ ] `styles.css` 按视图拆分；补响应式断点
- [ ] types.ts 由后端 OpenAPI/契约生成，消灭手写镜像漂移
- [ ] MySQL 从"只写迁移"变为真正仓储层（或短期干脆声明"本地模式=内存，私有化=MySQL"并补齐读路径）
- [ ] 会话 token 改 HttpOnly Cookie；审计覆盖未认证拒绝事件

## 六、如果要"参考本项目重新开发"，应该怎么取舍

仅在以下情况建议重写：**目标已从"内部工具"变成"多租户 SaaS/商业化产品"**（`docs/superpowers/specs/` 里的 personal-site-builder 设计文档已显露这个意图）。此时：

**带走的**：`$M{}` 宏协议与 renderer、治理元数据模型（family/pack/preset/theme 分层）、`templates/` 两份真实模板源、前端 8 视图的信息架构与 design token 体系。

**重写的**：生成引擎（模板目录驱动）、认证授权（OIDC/标准 session）、持久层（Postgres/MySQL 真仓储）、预览运行时（Go 原生静态服务 + 容器池，替代 python 子进程）、前端状态层（Pinia 按域拆分）。

**放弃的**：python 预览依赖、三轨 i18n、11 组件库捆绑、硬编码骨架生成。

**务实建议**：即便目标是 SaaS，也更推荐"阶段 1→2→3 渐进重构"而非另起仓库——本项目的 git 历史只有 9 个提交、包袱很轻，重写省不下多少时间，却会丢掉已经做对的治理模型和工作台 UI。
