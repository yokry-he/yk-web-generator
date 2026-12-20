# Studio 项目存储与迁移 011（历史版本）

> 当前启动目标为 **012**。请先看 [历史表及修订接口](ia/P8.5.md)。P8.9 和 P8.13 只扩展现有设计 JSON 的应用层校验，不变更表结构。参见[兼容与回退](ia/P8.13.md)。以下迁移命令只适用于 011 版本的工具和数据库；已升级 012 时不得直接降到 010。

首版只保存每个账号、每个项目的**最新完整草稿**。与旧版生成器、Builder 项目及生成应用的业务数据独立，不迁移、不回填旧记录，不保存历史版本。归档和恢复是对完整 `document` 的条件保存，不删除数据，也不释放项目 ID。

## 接入与读写

服务端在验证迁移成功后，用现有工作台 MySQL 连接池构造 `store := storage.NewStudioStore(db)`。构造函数不执行 SQL，连接池生命周期归调用方。每次传入已认证的 authn 用户 ID，不能使用请求体里的所有者、邮箱、会话 ID 或其他客户端声明。调用方负责鉴权、项目 ID 规则、草稿业务校验、请求体大小限制和错误脱敏。

| 调用 | 语义 |
| --- | --- |
| `store.List(ctx, owner)` | 仅列出本人项目，含归档，省略设计树 `design`；按修改毫秒、项目 ID 依次降序，空结果为非 nil 空切片。首版无分页。修改前必须使用 Get 读取完整快照。 |
| `store.Get(ctx, owner, id)` | 获取当前快照。本人没有该项目时返回 `studioproject.ErrNotFound`，不探测其他用户。 |
| `store.Save(ctx, owner, id, 0, document)` | 新建并返回修订号 1。并发创建由唯一索引仲裁，重复业务键返回 `studioproject.ErrConflict`。 |
| `store.Save(ctx, owner, id, current.Revision, document)` | 整体替换并返回新快照。过期修订号返回 `ErrConflict`，不存在返回 `ErrNotFound`，不会隐式创建。 |

每次保存使用独立 InnoDB 事务。更新语句同时匹配所有者、项目和预期修订号，自增修订号；即使内容相同，也只有一次同版本写入能成功。更新零行时只查询当前用户的键区分冲突和不存在。写锁释放前回读数据库规范化的 JSON，提交成功后才返回。MySQL 可能改变空白、对象键序或数字表示，不能依赖字节级相等，输入应避免重复键。

使用 `errors.Is` 区分未找到和冲突，建议分别映射到 404 和 409。发生冲突应重新读取并由用户核对，不自动覆盖。其他失败保留内部错误链，勿向客户端返回数据库错误。提交时连接中断可能导致结果未知，先按同一用户和项目重新读取并核对修订号与内容，禁止盲目递增重试。

## 表与索引

`yk_studio_projects` 的列均为 `NOT NULL` 且无数据库默认值，由存储层显式写入。没有外键或级联更新、删除。身份表与草稿生命周期独立，账号停用不会删除草稿；不得复用已注销的用户 ID。

| 列 | 类型 | 业务约束 |
| --- | --- | --- |
| `id` | `BINARY(16)` | 创建时生成的随机内部主键，仅用于符合受管表主键约定，不出现在对外记录中。 |
| `owner_id` | `VARBINARY(256)` | 逻辑引用 `yk_users.id`，非空白、最多 64 个 UTF-8 字符，按字节匹配，不受默认不区分大小写的排序规则影响。 |
| `project_id` | `VARBINARY(256)` | 对应 `Record.ID`，非空白、最多 256 个 UTF-8 字节。同一所有者内唯一，允许跨账号同名；不裁剪或规范化。 |
| `document_json` | `JSON` | UTF-8 单一对象，包含归档状态及其余蓝图字段。对象形态由存储层检查，字段由业务层定义。不得放入生产密钥、会话或真实业务记录。 |
| `revision` | `BIGINT` | 正数，从 1 开始，每次成功加 1。0 仅用于创建请求，负值或无法再加 1 的预期版本按冲突拒绝。 |
| `updated_ms` | `BIGINT` | 正数，服务端 Unix 毫秒；更新取原值和当前值较大者，可同毫秒重复。仅供展示排序，不代替修订号。 |

`uq_studio_projects_owner_project(owner_id, project_id)` 保证租户内唯一，支持单条查找和条件更新。普通索引 `idx_studio_projects_recent(owner_id, updated_ms, project_id)` 支持按账号倒序读取，避免为列表解析 JSON 排序。

## 升级与故障恢复

使用认识 011 的构建。迁移定义为 `storage.StudioProjectsMigration()`，通过 `generator.RenderCreateTable` 生成 SQL。仓库 `deployments/mysql/011_studio_projects.{up,down}.sql` 为审计副本，由测试校验逐字一致。不要单独执行副本、编辑历史摘要或手改台账。

1. 先确认工作台目标库与备份可恢复，停止相关写入，按后端说明配置 MySQL。已有 010 库先执行 `go run ./backend/cmd/migrate verify --to 010`；空库直接执行下一步，会按序应用前置迁移。
2. 从仓库根目录执行 `go run ./backend/cmd/migrate up --to 011`，再执行 `go run ./backend/cmd/migrate verify --to 011`。从 010 升级仅新增空表及 011 台账，验收通过后才开放 Studio 写入。
3. MySQL DDL 可隐式提交。建表后未记账时，先核对目标库、错误和表结构。011 仅含建表，结构与受管契约完全一致时，重跑 `up` 可补记台账而不重放建表。漂移时停止发布，备份并按差异人工修复后再验收。已记账时不能用 `up` 替代 `verify`。

## 回退到 010

优先停用 Studio 入口并保留认识 011 的兼容构建及表。原版 010 不认识 011 台账，不能直接切换。必须降库时，确认当前最高版本为 011，停止所有写入，备份整个工作台库并单独导出项目表（包括内部主键、二进制字段、原始修订号和时间），在隔离库验证可恢复并获得明确授权。

**以下降级会删除全部 Studio 草稿（含已归档项目）和 011 台账，重新升级不会自动恢复内容。** 使用 011 构建执行：

```sh
CONFIRM_DESTRUCTIVE_MIGRATION=011 go run ./backend/cmd/migrate down --to 010
go run ./backend/cmd/migrate verify --to 010
```

确认通过后才启动 010。恢复时重新升级并验证 011，在停写且项目表为空时恢复已核对的表数据，保留原账号对应关系、修订号和时间，再按账号检查数量、归档与抽样内容。若出现新数据或跨表不一致，暂停恢复并在隔离库核对，不覆盖现有行。

## 验证

离线测试：`go test -mod=readonly -count=1 ./backend/internal/storage -run '^TestStudio'`，覆盖迁移文件、接管与漂移拒绝、输入边界和写失败回滚。

真实 MySQL：只在**单独、可丢弃且尚无 Studio 项目表**的 MySQL 8.4 测试库运行。按 [后端说明](../backend/README.md) 设置 `BUILDER_MYSQL_TEST_DSN`（库名 `yk_test_builder_<后缀>`，启用多语句和时间解析）并明确设置 `BUILDER_MYSQL_TEST_ALLOW_DESTRUCTIVE=builder-repository`。执行 `go test -mod=readonly -count=1 ./backend/internal/storage -run '^TestMySQLStudioProjects$' -v`。该测试复用 Builder 测试初始化，会清理 Builder 测试数据，升级至 012、验证并发创建与更新、账号隔离、归档恢复和排序，演练历史表升级及回滚。不要指向日常开发库或要保留数据的库。
