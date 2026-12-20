# 独立应用业务运行时（P6 / P8.4）

`frontend/delivery/server/business` 只依赖 Go 标准库。交付应用在自己的进程中调用
`handler, err := business.New(dataDir, staffPassword, formsJSON)`，先处理初始化错误，再
`mux.Handle("/api/", handler)`，不要去掉前缀。一个应用使用一个私有数据目录、独立站点和一个写进程；不使用 Studio 账号、项目稿或预览数据。

## 同源接口

响应为 JSON，时间戳使用 RFC3339 UTC，预约日期和时段使用北京时间（UTC+8）。
浏览器使用同源 Cookie。POST 只收 `Content-Type: application/json`，包括空对象 `{}`，正文最大 96 KiB。
JSON 使用 UTF-8，区分字段名大小写，不接受额外属性、重复键、null 或尾随数据。
创建预约、提交表单必须带一个 `Idempotency-Key` 请求头（16 至 128 位英文字母、数字、下划线或短横线，建议每次新操作用 `crypto.randomUUID()`，网络重试沿用同一个值）。

独立工程的 `POST /api/forms` 还要求 `X-Studio-Form-Schema` 为构建时 `server/forms.json` 原始字节的 SHA-256 小写十六进制摘要。该标识只防止旧页面将数据写入改义后的字段，不是访问凭证。版本不一致时返回 409 `form_changed`，保留输入，不自动重放。

仅启用表单时，店员仍可查看和处理升级前的预约，但关闭预约接口和暂停开关。店员面板的 `bookingEnabled`、`formsEnabled` 表明当前能力；已停用且没有历史记录的栏目不显示。两者都关闭的静态站不挂载业务服务。
首次写入 201，幂等重放 200；其余成功 200。重放返回当前状态，不重新占位。

| 方法与路径 | 输入 | 成功结果 |
| --- | --- | --- |
| GET /api/bookings | 页面首次加载先请求，建立顾客 Cookie | `{paused,slots:[{date,time,capacity,remaining}],bookings:[Booking]}`，仅本人，最新在前 |
| POST /api/bookings | `{name,date,time}`，姓名去两端空白后 1 至 24 字，日期和时间取自 slots | `{booking:Booking}` |
| POST /api/bookings/{id}/cancel | `{}`，仅本人 | `{booking:Booking}` |
| POST /api/forms | `{"formId":"contact","fields":{"email":"lin@example.com","note":""}}`，不要求先访问预约接口 | `{id,createdAt}` |
| POST /api/staff/login | `{password}`，与 New 注入的密码匹配 | `{ok:true}`，设置店员 Cookie |
| POST /api/staff/logout | `{}` | `{ok:true}`，撤销当前会话 |
| GET /api/staff/dashboard | 店员 | `{paused,bookingEnabled,formsEnabled,bookings:[Booking],forms:[Form]}`，最新在前 |
| POST /api/staff/bookings/{id} | 店员，`{status}` | `{booking:Booking}` |
| POST /api/forms/session | 仅有本人查询表单时可用；`{}`，同提交请求需版本指纹 | `{ok:true}`，首次设置有效期 90 天的表单 Cookie |
| GET /api/forms?formId=… | 本浏览器、当前允许本人查询的表单；无 Cookie 返回空列表 | `{forms:[Form]}`，最新 20 条 |
| POST /api/staff/forms/{id} | 店员，`{"status":"approved"}` 或 `{"status":"rejected"}` | 更新后的 Form；只允许 pending 转为终态，重复或竞争返回 409 |
| POST /api/staff/settings | 店员，`{paused:true}` 暂停或 `{paused:false}` 恢复 | `{paused}` |

- Booking：`{id,name,date,time,status,createdAt,updatedAt}`。日期为 YYYY-MM-DD，时间为 HH:mm。新预约 pending；店员可确认（confirmed）、确认后核销（completed）；待确认或已确认时本人或店员能取消（cancelled）。核销和取消是终态，只有取消释放名额。
- Form：`{id,formId,title,fields:[{id,label,value}],createdAt}`。默认仅店员可读。标题和标签来自服务端配置，值为不可信纯文本。开启记录集后增加 collection、status，审核后增加 reviewedAt。
- 错误：`{code,message}`，中文提示。400 参数错误，401 凭证缺失、过期或密码错误，403 来源不允许，404 不存在或非本人，405 方法不允许，409 冲突（`full`、`paused`、`already_booked`、`idempotency_conflict`、`invalid_status`），413 请求过大，415 类型错误，429 登录过于频繁或会话已满，500 存储错误。
- `/api/staff/` 为 Go 内嵌的中文管理页。未配置密码或密码全为空白时不开放店员页面和接口。

## 表单配置

表单可选 `"records":{"name":"到店申请","access":"owner","workflow":"review"}`，三个字段须同时给出。名称 1–40 字，仅供展示，不作路由或数据表名。access 为 staff（仅店员）或 owner（店员及原提交浏览器）；后者按表单 ID 和独立 Cookie 过滤，先请求 session 再提交，禁用 Cookie 返回 401。共享设备不推荐开启本人查询。收紧权限后停用查询，重新开启只显示原来记录了归属的提交。表单 ID 变更不会迁移旧记录。

workflow 为 receipt（received 已收件）或 review（pending 待审核）。先配置店员口令再启用审核。服务端按提交时的规则初始化状态；店员可在 /api/staff/ 确认通过或拒绝，审核不可撤回。以后改变流程不追改历史；所有业务模块均移除时后台也不再挂载。

由入口嵌入 `forms.json`，不从请求或数据目录加载。没有表单用 `[]`。每个表单包含唯一的 id、可选 title（省略时使用 id）和 1 至 8 个字段，例如：

```json
[{"id":"contact","fields":[
  {"id":"email","label":"邮箱","kind":"email","required":true},
  {"id":"note","label":"留言","kind":"textarea","required":false}
]}]
```

字段 ID 在表单内唯一，提交时所有 ID 必须恰好各出现一次，可选空项传空字符串。拒绝未知表单、重复 JSON 键、缺项、多项、非字符串、访客自带标签或标题。服务端按配置顺序验证并保存，字段内容错误返回 400 和 `fieldId`。单行 text 最多 500 字，email 最多 254 字，textarea 最多 2000 字且允许换行，按 Unicode 码点计。

表单与字段 ID 非空、各最多 256 字，标签 1 至 40 字，标题最多 500 字。字段 required 必须是布尔值；值先去两端空白，单行不允许控制字符，多行可包含回车、换行、制表符。配置无效时 New 返回错误，绝不接收未经配置的表单。更新标题或字段标签不重写历史内容。字段改义应换 ID；新增、移除字段后旧页面需刷新。

## 预约和幂等

- `bookings.go` 的 `slots` 提供北京时间次日的排班。10:00、11:00、13:00、15:00、16:00 各 2 席，14:00 为 1 席。每单一席。暂停时仍显示实际余量，可查单、取消、处理和提交普通表单。跨零点提交旧日期返回 400 `invalid_slot`，重新加载时段。排班变化不改历史记录，余量最小为零。
- 顾客同一日期、时段只允许一条未取消预约。不同顾客使用相同幂等键也不能读取彼此数据。创建重放按顾客与键查找，比对姓名、日期和时间，先于暂停、名额和日期检查。取消后重放仍是原取消记录；重新预约要换新键。
- 表单幂等键在本应用所有表单中唯一，默认不需要顾客 Cookie；owner 模式校验表单归属，跨人重放同键返回 409。仅接受符合当前配置的输入，按表单 ID 和字段 ID 到去空白后值的映射比较，不依赖字段顺序或标签。同键不同有效内容返回 409，不透露原文。同键去重与记录同寿命；重试不要换键。验证或写盘失败且未提交时不占键。
- 设置和状态写入发送目标值而不是切换命令，相同目标重复写入不更新时间；非法逆向操作返回冲突。提交或取消结果不明时先重新查询，不要自行增减展示余量。

## 部署边界

- 交付入口以 `STUDIO_DATA_DIR` 指定独立持久目录，建议使用站点静态根目录、版本目录和 Git 之外的绝对路径。运行用户需有读写权限。本应用无数据库、外部 API、启动迁移任务或密码文件。禁止多进程、多个 New 或多个副本共写一个目录。按小门店单进程、支持同目录原子替换和目录同步的本地 Unix 文件系统设计，不承诺网络文件系统或 Windows 的替换语义。
- 店员共享密码由运行环境 `STUDIO_STAFF_PASSWORD` 注入，使用独立高熵口令，不能写入仓库、蓝图、浏览器存储或静态包。每个直连地址一分钟内失败 5 次后限制登录，成功后清除该地址计数；不信任转发头。反向代理后的地址可能共享限额。店员会话只存内存，最多 256 个，8 小时绝对过期，退出立即撤销，重启或换密码重启后重新登录。
- 顾客身份是浏览器持有的随机凭证，非实名账号；首次查询完成后再创建，避免并发设置 Cookie。顾客 Cookie 浏览器保留 90 天，清除、到期或更换设备后无法自行找回，请联系店员。服务端仅存摘要，不追踪顾客凭证过期时间，不能把泄漏后的浏览器过期视为撤销。不同应用请隔离主机名，不能仅用端口隔离 Cookie。
- 凭证均使用 32 字节随机数，Cookie 限当前主机、HttpOnly、SameSite=Strict，预约凭证路径 `/api/bookings`，表单凭证路径 `/api/forms`，店员路径 `/api/staff/`。除本机 HTTP 调试外要求 HTTPS 并设置 Secure；反向代理应保留原始 Host，不要开启跨域读取。请求和响应不得记录密码、Cookie、幂等键、访客正文或返回数据。业务包不写访问日志。不要在同源托管不受信任的可执行脚本。
- 每次写入序列化整份快照，查询线性扫描，店员列表在浏览器分页。没有自动清理、分库、独立店员审计或公网防滥用服务；发布前由运营方规划数据保留、磁盘监控、访问限流和加密备份。数据增加到全量读写成本不可接受时，应先完成存储迁移和并发验收。

## 数据文件 v1

唯一正式文件是数据目录下的 `business.json`。新目录权限 0700，快照权限 0600（已有目录权限由运维核实）。明文 JSON 包含个人信息；只允许服务账号和授权备份者读取。所有下列字段必填，不可为 null。首次在空目录启动时建立：

```json
{"schemaVersion":1,"paused":false,"bookings":[],"forms":[]}
```

| 字段 | 类型、含义与约束 |
| --- | --- |
| schemaVersion | 整数，当前仅 1，表示业务数据结构，不等于项目或交付包版本 |
| paused | 布尔，初始 false，true 只阻止新预约 |
| bookings、forms | 对象数组，初始空，按受理顺序追加；记录更新不改变顺序 |
| bookings[].ownerHash | 64 位小写十六进制字符串，顾客凭证的 SHA-256，标记归属，不引用平台用户或店员 |
| forms[].ownerHash | 仅 owner 模式写入，64 位小写十六进制摘要；缺省表示不可由访客读取，不回填，独立于预约身份 |
| submission.collection、status、reviewedAt | 前两者是可选的记录集名和提交状态，仅启用记录集时同时写入；最后一项仅终态存在，RFC3339 UTC，不早于创建时间 |
| bookings[].keyHash、forms[].keyHash | 64 位小写十六进制字符串，幂等键的 SHA-256；前者与 ownerHash 联合唯一，后者独立唯一 |
| bookings[].booking.id、forms[].submission.id | 随机 32 字节编码为 64 位小写十六进制字符串，记录标识，全文件唯一；不作为访问凭证 |
| booking.name、date、time、status | 字符串，分别为预约姓名、门店日期、时段、状态；范围、初始状态和流转见上文，无空值 |
| booking.createdAt、updatedAt | RFC3339 UTC 字符串，创建时相同，状态更新时更新后者，不早于创建 |
| submission.formId、title、createdAt | 字符串，原表单标识、当时标题和提交时间（RFC3339 UTC），不随配置变化 |
| submission.fields | 1 至 8 项数组，每项为字符串 id、label、value，按当时配置顺序存储；仅非必填 value 可为空字符串 |

无外键、级联删除或持久索引。字段和来源是提交时快照，不回连设计器；预约归属、时段占用和幂等查找均在进程内完成，不持久化可推导的剩余名额。读者使用不可变快照，写锁覆盖校验当前状态、计算、写盘及发布。先写同目录 `.business-*.tmp` 并同步、关闭，再 rename 替换正式文件并同步父目录。替换前失败保持旧文件和内存；替换后目录同步失败返回 500，内存跟随已替换文件，但断电持久性未确认。异常停机遗留的临时文件不会参与恢复，需按敏感数据保护。

## 升级与回滚

P8.4 保留 v1 基本结构，未启用记录集时不新增持久化字段。首次写入记录集后，较早的严格解码程序会拒绝新字段。切换前务必备份并使用数据副本预检；回退须使用能读取这些字段的版本，不要删除归属或审核记录以绕过校验。

1. 首版无旧表回填，不导入预览或 Studio 数据。升级前停写并停进程，核实绝对目录和正式文件存在，制作受限、加密的完整快照备份并记录应用版本和校验和。错误指向空目录会创建新库；不能把空库当成恢复成功。
2. 用备份副本和隔离环境验证目标版本能打开，核对记录数、最近预约、历史字段、暂停标记以及同键重放；未知结构、缺项、损坏或较新版本会拒绝启动，不能靠删除文件或改版本号启动。
3. v1 到 v1 沿用原目录，只替换应用。先停旧进程再启动新进程。今后改变结构须新增版本号，提供单步迁移、字段回填与校验、反向兼容或逆迁移方案，在副本上验证后另行授权切换；此版本不自动升级或降级。
4. 回滚时先停写并另备最新文件。旧应用能读取当前结构就只回退应用，保留新记录。不能读取时停止回滚，先用兼容版本或受审查的逆迁移保留新增记录。恢复旧备份会丢失备份后的变更，需先对账、确认授权并在新目录中验证后再切换，不能直接覆盖现有文件。

## 验证

在模板 `frontend/delivery/server/business` 运行 `go test -race ./...` 和 `go vet ./...`，测试使用临时目录与真实本机 HTTP/HTTPS 监听器，不读生产目录。交付后在已具备 `dist/`、`forms.json`、`services.json` 的 `server/` 运行同样的命令检查整个模块。

浏览器验收使用隔离数据目录和测试口令。两个浏览器上下文竞争最后一席，只有一方成功；另一方既不能查到也不能取消。店员从 `/api/staff/` 登录、确认、暂停、查看表单，刷新或重启后复查。取消释放后重新开放，再完成一笔核销。检查无密码、登录失败、会话失效、错误重试、空列表、键盘操作和窄屏换行。
