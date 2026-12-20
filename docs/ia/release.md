# P8 独立工程本机发布

以下命令在**解压后的独立工程根目录**运行。模板是 `frontend/delivery/release.mjs`，导出后为 `release.mjs`。只面向获授权的 macOS / Linux 本机测试，不连接工作台、不推送、不操作远程 Git，不是公网托管服务。

## 首次发布

使用 Node.js 24、npm、本机 Git、满足 `server/go.mod` 的 Go 工具链。只构建自己审查过的工程：执行 npm 脚本和运行二进制**不是沙箱**。有 npm 依赖时，需提前按随包锁文件准备本机缓存；在允许联网的环境可先执行 `npm ci`。CLI 自身只用 Node 标准库，构建步骤使用离线安装，不会自动回退到联网安装。

确认独立目录已初始化为自己的 Git 仓库，审查并在本地提交工程源码、锁文件、`delivery.json` 和交付脚本。不要提交环境文件、业务数据或构建目录。用 `git status --short` 确认没有输出。以下流程不会替你提交代码。

```sh
export STUDIO_RELEASE_DIR="$HOME/.studio-local/demo"
export STUDIO_ADDR=127.0.0.1:8080
# 需要店员功能时，在当前会话通过安全方式注入 STUDIO_STAFF_PASSWORD。
node release.mjs build
node release.mjs deploy
node release.mjs start
```

启动成功后，访问 [本机站点](http://127.0.0.1:8080/) 和 [健康检查](http://127.0.0.1:8080/healthz)。`start` 在前台常驻，按 Ctrl+C 或发送 SIGTERM 停止。单独运行 `npm start` 是开发模式，不会使用发布指针。禁止其他进程直接读写发布服务的数据目录。

- `STUDIO_RELEASE_DIR`：工程外的绝对路径，一个目录只绑定一个项目。未设置时使用 `~/.studio-releases/<projectId 的 SHA-256>`。自定义目录须不存在或为空，归当前用户所有且不可由组或其他用户写入；不要复用业务库目录。多个副本需要相互隔离时指定不同目录。
- `STUDIO_ADDR`：固定访客地址，只允许 `127.0.0.1:1–65535`，默认 `127.0.0.1:8080`。同时运行的项目分配不同端口。Go 进程使用内部临时回环端口，请只访问固定地址。
- `STUDIO_STAFF_PASSWORD`：仅通过环境传入，按 Go 服务约定启用店员功能，官网可不设。停服发布及启动时分别读取；在线切换沿用常驻进程的值，更换需重启。不会写入版本记录或传给构建子进程。
- `STUDIO_DATA_DIR` 由 CLI 为 Go 设置为发布目录下 `data/` 的绝对路径，外部同名变量不覆盖它。它与开发模式的 `.runtime` 相互独立，不会自动导入旧数据。

## 命令与结果

在另一个终端进入同一工程，使用相同的 `STUDIO_RELEASE_DIR`。下列命令也可通过 `npm run --silent release -- <命令>` 调用。成功输出一行 JSON；失败写标准错误并以非零状态退出。

| 命令 | 约定 |
| --- | --- |
| `node release.mjs build` | 只构建干净的本地 HEAD。返回 `projectId`、`schemaVersion`、完整 `commit`、二进制 `sha256` 和 `builtAt`。同一提交仅复用校验通过的本机产物。 |
| `node release.mjs list` | 查询 `releases` 构建记录与 `history` 成功切换记录，按发生顺序排列。后者含 `action`、`commit`、`at`。构建成功不等于已发布。 |
| `node release.mjs status` | 查看 `current`、`previous`、`running`。未发布为 `null`，已初始化时含 `dataDir`，运行时还有 `address`。 |
| `node release.mjs deploy [完整提交哈希]` | 发布已构建的版本。省略哈希时要求 HEAD 干净且已构建。首次或停服时验证后登记，不留后台进程；运行时同步热切换。 |
| `node release.mjs rollback [完整提交哈希]` | 只接受成功发布过的版本，默认上一次成功切换前的版本。回退本身计入历史，再次无参数回退会切回刚才的版本。 |
| `node release.mjs start` | 校验并启动当前已发布二进制，无需重编译。未发布、端口被占用、重复启动都会失败。 |

指定版本只接受 `list` 返回的完整小写 Git 哈希，不能传分支、短哈希或文件路径。显式部署及回退不读取草稿源码，允许工作区继续编辑，但根清单的项目和数据版本必须仍然匹配。重复选择当前版本不追加历史。

## 一致性与恢复

1. 使用临时 Git 索引从提交[导出源码](https://git-scm.com/docs/git-checkout-index)，不修改工作树及用户索引。隔离目录中有依赖时先按锁文件执行 `npm ci --offline`，然后 `npm run build` 生成 `server/dist`，在 `server/` 执行 `go build -o <临时路径> .`。构建前后均检查 HEAD 与工作区。产物为 `<提交哈希>.bin`，嵌入前端，不从当前草稿提供静态文件。
2. `state.json` 保存项目、构建与切换记录，最后一条成功记录即当前版本。每次先校验项目身份、数据标记与产物摘要；先用隔离数据副本预检，再用真实目录启动验证。要求 `GET /healthz` 返回 HTTP 200 且 JSON 的 `ok` 严格等于 `true`。停服发布验证后停止候选。失败不写成功记录。
3. 在线切换走私有 Unix 套接字 `control.sock`。代理暂停转发新请求，最多等待 10 秒排空代理请求；再通知旧服务优雅关闭，确认它退出后才让候选读取正式数据。健康通过后用临时文件和 rename 提交完整记录，再转发请求。旧版本未正常退出或候选失败，尝试从原指针重新启动旧服务；恢复失败则停服，需要核对数据后手动启动。不自动重放写请求，切换期间可能短暂不可用。服务启动时不得执行不可逆迁移或后台写入。
4. `delivery.json`、构建记录与 `data/.studio-delivery.json` 必须属于同一 `projectId`，只支持数值 `schemaVersion: 1`。首次初始化 `data/business.json` 后在标记中记录初始化状态；以后缺失时拒绝重建空库。**回退只切换二进制，不恢复预检副本、不回退预约或表单记录。** 不兼容时保留现状，先停服备份整个发布目录，用兼容的工程和数据恢复验证，禁止手改版本号或删除标记绕过检查。
5. 变更操作用 `operation.lock` 互斥，冲突时稍后重试。通信超时先检查 `status` 与 `list`，不要盲目重复回退。强制杀进程或断电可能遗留锁、套接字或临时目录；先核对锁内 PID、原 Node 与 Go 进程及端口，确认无写者、完成备份并获得授权后，才可处理已确认失效的残留。不要删除 `data/` 或 `state.json`。当前版本进程异常退出时需人工排查并重新 `start`，不承诺自动容灾。

## 验证

在工作台仓库运行 `node --test frontend/delivery/release.test.mjs`；在导出工程运行 `node --test release.test.mjs`。测试使用可丢弃的本地 Git 仓库、隔离 HOME、无外部依赖的 npm 构建和真实 Go 夹具，覆盖干净提交、失败保护、并发写入、热切换、回退、重启、项目与数据隔离。不会提交当前仓库，不需要工作台服务。

真实导出验收：在专用目录发布 v1 并提交一笔预约；修改界面后提交 v2，构建时确认 v1 仍可用，部署后在同一地址确认界面与预约；新增一笔记录，执行 `rollback` 并重启，确认界面回到 v1 且两笔记录仍在。另用官网工程、不设店员口令，确认独立目录不会生成业务库。
