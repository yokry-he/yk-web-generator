# 独立应用

这是已保存设计的快照，无需登录工作台。工程根目录的 delivery.json 记录项目、修订及数据版本。blueprint.json 是交接说明，**不会把自然语言规则自动变成程序**。src/site.json 含页面、隐藏图层、项目变量及引用的上传图片，public/media 放引用的内置图片。这两处内容构建后对访客可见，不得放入秘密信息。

## 启动与验证

依赖 Node 22.13+ 或 24、npm、Go 1.24+；本地版本发布另需 Git 和支持 Unix 套接字的 macOS 或 Linux。建议使用 Node 24 与本机 Go 工具链。

```sh
npm ci
npm run build
npm test
npm start
```

浏览 http://127.0.0.1:8080/ ，健康检查 /healthz。首次安装需要网络或完整 npm 缓存。前端校验和构建输出 server/dist，Go 嵌入这份产物；源码或配置改变后须重新构建、重启。纯静态项目可只运行前两条命令并单独托管 server/dist。不要把整个工程作为静态目录。带预约或表单的项目必须前后端同源运行，仅部署 dist 不提供业务服务。

## 环境配置

交付面板生成的 `runtime.example` 只有本机地址和允许公开的快照标识，**不会自动加载**。检查文件后，将这两项作为进程环境变量传入。例如，有名为 `devices` 的公开数据源时，可在 macOS / Linux 运行：

```sh
STUDIO_ADDR=127.0.0.1:8096 STUDIO_PUBLIC_DATASETS=devices npm start
curl -fsS http://127.0.0.1:8096/healthz
curl -fsS http://127.0.0.1:8096/api/public/datasets/devices
```

在另一终端执行两条检查命令，预期分别得到健康状态和对象数组。未选数据源时保持 `STUDIO_PUBLIC_DATASETS` 为空。只修改环境变量时重启进程即可；配置文件、网页和快照变更需要重新构建。环境示例不存储密码、令牌或业务路径，不要把这些值写入前端配置。

## 内容管理

仅在模型存在且启动时显式配置 `STUDIO_CMS_USERS` 时启用 /cms/。通过受控的服务端密钥管理注入 JSON 数组，每项指定 user、password、role 和 collections。账号名不超过 40 字符，使用单独随机的长口令（去首尾空白至少 16 字节，不超过 256 字节）。所有角色都须明确列出允许访问的集合标识。示例结构（占位符必须替换，不要在终端历史、源码或前端中放真实值）：

```json
[{"user":"editor","password":"<替换>","role":"editor","collections":["articles"]}]
```

同范围内 viewer 只读，editor 另可新增、修改自己的草稿，admin 才能发布、撤回和删除。会话两小时有效，重启失效。管理操作需要同源、JSON 和 X-Studio-CMS: 1。反代请保留原始 Host 与 Origin，公网必须使用 HTTPS；不要将该服务与不可信应用共用同一来源。登录失败按直连地址限流，代理后应另行设置入口限流。适合小型单进程部署，不提供组织身份或多机同步。

模型在 server/collections.json；启动 CMS 后，每个已勾选公开映射的集合均会开放两列已发布记录，**即使没有页面引用该集合**。关闭映射前检查历史记录和页面绑定。page-copy 的 variable、copy 映射到已有同名项目变量，访客重新加载页面后生效，未匹配或接口失败保留交付文案。页面变量及静态样例都按公开数据处理。

备份整个 STUDIO_DATA_DIR，包括 cms-records.json 和 .cms-initialized；看见标记而找不到记录时服务拒绝启动。变更模型、账号、发布、回退前请阅读 [存储约束与恢复](server/cms/records.md)，先用数据副本演练；登录配置与工作台和店员后台均独立。

## 业务与维护

开启业务记录后，每张表单由图层 ID 独立标识。可选仅店员可读或允许同一浏览器查看本人最近 20 条提交；店员审核需启用下述管理入口。新记录写入后，旧版程序可能无法读取，请按 BUSINESS.md 预检回退。

独立服务只在 server/services.json 启用对应能力。server/forms.json 是可信字段定义，与 site.json 中表单的图层和字段 ID 一一对应；手改字段时同步更新两处。预约以北京时间次日为准，容量规则在 server/business/bookings.go，取消释放座位。使用不同浏览器检查最后一个名额只能提交一次。表单、预约通过服务端校验，失败时不执行前端成功流程。

启动前通过本机进程环境安全注入 STUDIO_STAFF_PASSWORD 后，店员可访问 /api/staff/ 查看表单和处理预约；未设置则管理入口关闭。不要提交密码、登录信息或真实顾客数据。默认地址仅回环，STUDIO_ADDR 可覆盖。访客身份按浏览器 Cookie 区分；清空 Cookie 后需联系店员处理旧记录。独立应用不继承工作台账号或登录态。

直接启动默认数据在 server/.runtime，建议 STUDIO_DATA_DIR 指定工程外专用绝对路径，单进程独占。发布工具另用工程外的独立数据目录。停机后再备份整个数据目录，恢复到空目录后重启核对；不要用旧数据覆盖现有订单。详见 BUSINESS.md。仅供本机或受控环境验证，公网前另行配置 HTTPS、限流、访问控制、日志与备份。

## 可选的公开数据集

未绑定标识的组件仅读取静态数据。绑定后访客端请求同源 `GET /api/public/datasets/{标识}`，标识必须匹配 `^[a-z][a-z0-9-]{0,39}$`。每个标识可选以下方式之一：

- **本地只读快照**：构建时从 `src/site.json` 按绑定提取两列文本，生成 `server/public-datasets.json` 并由 Go 嵌入。不要手改或单独托管此文件。启动时用 `STUDIO_PUBLIC_DATASETS` 逐项启用，以英文逗号分隔，不加空格。默认关闭，未启用返回 404；未知、重复或无效标识会阻止启动。数据来自构建时的设计，不会实时同步，不含表单或预约记录。关闭接口不会隐藏网页中已有的静态数据。
- **CMS**：启用内容管理时优先检查公开范围，不能与快照或连接器重名。每个集合最多 100 条。名称 1 至 60 字，值至多 500 字；图表数值为 1 至 7 位数字。
- **外部只读接口**：部署者可在站点入口配置指定路径的同源反代。也可在交付抽屉下载映射数组，核对主机与公开范围后，单独以 `STUDIO_CONNECTORS` 注入服务进程。数组每项形如 `{"id":"devices","url":"https://example.org/items?limit=20","path":"data","columns":{"title":"name","state":"details.status"},"bearer":false}`。path 为空表示根数组，columns 的键为本地两列，值为上游字段路径。bearer 为 true 时需在服务端为该项添加 token 字段。不要把密钥放在 URL 或样例中；不要提交配置文件。后端只允许构建清单内的数据源、固定 HTTPS GET、公网 IPv4、443 端口，无重定向，不传递访客身份或查询。上游返回 application/json，最多 100 行、256 KiB，字段为字符串或数字；超时 6 秒，各源读结果或错误缓存 5 秒。按需限制部署环境出站网络。纯静态托管需另配反代。

撤回本地接口时从环境变量移除对应标识，重启并核对响应。使用本机版本工具时，启动和切换前确认候选及回退版本均包含启用的标识；如有差异，先停用相关标识再切换。

返回 `application/json` 对象数组，例如 `[{"name":"相机","count":3}]`，列名对应绑定字段。最多 100 行、256 KiB，超时 10 秒。请求不带登录凭证、不跟随重定向；读取失败时使用随工程交付的快照，可手动刷新。接口和快照都只能包含允许公开的数据，不要放密钥或内部记录。

## 本地 Git 发布与回退

运维入口、终端配对与 GitHub 权限说明见 [OPERATIONS.md](OPERATIONS.md)。

在独立仓库中完成依赖安装及首次构建后，可在另一终端运行 `node release.mjs ops` 并在本机配对。可查看发布版本和健康采样、确认发布或回退、校验域名并生成反向代理配置。默认不访问远端；仅显式指定 `--github=OWNER/REPO` 后才可检查分支，推送另需 `--allow-push` 与逐次确认。不会自动申请域名或更改 DNS。不要将本机运维端口映射到公网。

先在解压目录创建独立 Git 仓库并提交经审阅的版本。不需要远程仓库。不要提交 node_modules、dist、业务记录和环境文件。仅构建受信任的内容。先执行 npm ci 预热缓存，再运行：

```sh
node release.mjs build
node release.mjs deploy
node release.mjs start
```

第三条前台运行，保持终端打开。默认 127.0.0.1:8080，先停掉直接启动的服务。另开同目录终端，在本地 Git 提交新版本后运行：

```sh
node release.mjs build
node release.mjs deploy
node release.mjs status
node release.mjs rollback
node release.mjs list
```

发布和回退也可传入已构建的完整提交哈希。两终端必须使用相同 STUDIO_RELEASE_DIR（可选，工程外绝对路径，默认家目录 .studio-releases 中按项目隔离）。数据保存在其 data 子目录，发布切换不倒退数据，禁止手改 schemaVersion 或跨项目复用目录。版本切换期间可能短暂不可用，不承诺零停机。详见 RELEASE.md。二次交付先比较改动，再合并到自己的仓库，不支持从手改源码反向导入工作台。
