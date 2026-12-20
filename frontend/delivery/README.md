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

## 业务与维护

开启业务记录后，每张表单由图层 ID 独立标识。可选仅店员可读或允许同一浏览器查看本人最近 20 条提交；店员审核需启用下述管理入口。新记录写入后，旧版程序可能无法读取，请按 BUSINESS.md 预检回退。

独立服务只在 server/services.json 启用对应能力。server/forms.json 是可信字段定义，与 site.json 中表单的图层和字段 ID 一一对应；手改字段时同步更新两处。预约以北京时间次日为准，容量规则在 server/business/bookings.go，取消释放座位。使用不同浏览器检查最后一个名额只能提交一次。表单、预约通过服务端校验，失败时不执行前端成功流程。

启动前通过本机进程环境安全注入 STUDIO_STAFF_PASSWORD 后，店员可访问 /api/staff/ 查看表单和处理预约；未设置则管理入口关闭。不要提交密码、登录信息或真实顾客数据。默认地址仅回环，STUDIO_ADDR 可覆盖。访客身份按浏览器 Cookie 区分；清空 Cookie 后需联系店员处理旧记录。独立应用不继承工作台账号或登录态。

直接启动默认数据在 server/.runtime，建议 STUDIO_DATA_DIR 指定工程外专用绝对路径，单进程独占。发布工具另用工程外的独立数据目录。停机后再备份整个数据目录，恢复到空目录后重启核对；不要用旧数据覆盖现有订单。详见 BUSINESS.md。仅供本机或受控环境验证，公网前另行配置 HTTPS、限流、访问控制、日志与备份。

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
