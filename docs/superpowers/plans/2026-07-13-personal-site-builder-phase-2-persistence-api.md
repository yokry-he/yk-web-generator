# Personal Site Builder Phase 2 Persistence and API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist Builder v1 drafts, page revisions, immutable versions, templates, idempotent command batches, and asset references in MySQL, and expose them through authenticated Go HTTP APIs.

**Architecture:** Keep `backend/internal/builder` as the storage-agnostic domain. Add `builderapp` for use cases and ports, `builderapi` for strict HTTP transport, and a MySQL adapter under `storage`. Extend the existing schema metadata so migration 002 can express explicit columns, composite unique indexes, foreign keys, generated columns, checks, comments, and reversible migration order without breaking existing schema API fields.

**Tech Stack:** Go 1.26, `database/sql`, go-sql-driver/mysql, MySQL 8, standard-library `net/http`, SHA-256 request fingerprints, Phase 1 Builder v1 domain, existing in-memory platform authentication, Vue/Vitest regression suite.

---

## Delivery boundaries

- Do not add editor routes, canvas UI, drag-and-drop, personal-site components, asset upload, preview rendering, or generated-project conversion.
- Do not change Builder schema version 1.
- Do not let HTTP handlers execute SQL or mutate BuilderDocument directly.
- Do not auto-run destructive down migrations when starting the API.
- Keep existing generator, deployment, preview, template catalog, and personal-homepage output working.
- Before running the live down migration, stop if any pre-existing Builder table contains non-synthetic data.

## File map

### Schema and migrations

- Create `backend/internal/generator/schema_types.go`: explicit column/index/foreign-key/check/migration metadata.
- Modify `backend/internal/generator/asset_schema.go`: render legacy and explicit table metadata while preserving response fields.
- Create `backend/internal/generator/builder_schema.go`: migration 002 table definitions and ordered up/down SQL.
- Create `backend/internal/generator/schema_migration_test.go`: DDL, comments, ordering, compatibility, and disk-sync tests.
- Create `deployments/mysql/002_builder_persistence.up.sql`.
- Create `deployments/mysql/002_builder_persistence.down.sql`.
- Create `backend/internal/storage/migrations.go`: migration ledger, checksum, baseline bootstrap, up/down runner.
- Create `backend/internal/storage/migrations_test.go`.
- Create `backend/cmd/migrate/main.go`: explicit status/up/down CLI.

### Application and persistence

- Create `backend/internal/builderapp/limits.go`, `records.go`, and `clone.go`: limits/revisions, API-neutral records/enums, and thin ownership wrappers over the domain clone source of truth.
- Create `backend/internal/builderapp/ports.go`: transaction, repository, clock, ID, fingerprint, registry provider ports.
- Create `backend/internal/builderapp/service.go`: constructor and document create/read use cases.
- Create `backend/internal/builderapp/commands.go`: scope classification, idempotent command batching, conflicts.
- Create `backend/internal/builderapp/versions.go`: immutable version create/list/read/restore.
- Create `backend/internal/builderapp/templates.go`: personal template versioning and clone.
- Create `backend/internal/builderapp/service_test.go` and focused test files.
- Create `backend/internal/storage/builder_mysql.go`: MySQL transaction and Builder repository.
- Create `backend/internal/storage/builder_mysql_integration_test.go`: optional real-MySQL repository and concurrency tests.

### HTTP and server assembly

- Create `backend/internal/builderapi/handler.go`: route registration and dependency boundary.
- Create `backend/internal/builderapi/json.go`: strict body decoding, limits, ETag, error envelope.
- Create `backend/internal/builderapi/handler_test.go`.
- Modify `backend/cmd/server/main.go`: initialize Builder dependencies when enabled and mount routes.
- Modify `backend/cmd/server/main_test.go`: disabled, unavailable, authenticated, and route smoke tests.
- Modify `backend/internal/platform/platform.go` and tests: stable Builder permissions.
- Modify `scripts/dev-backend-local-mysql.sh` and `scripts/dev-backend-docker-mysql.sh`: explicitly enable Builder persistence after migrations exist.

### Documentation and live verification

- Create `docs/builder-persistence-runbook.md`.
- Modify `README.md` and `backend/README.md`.
- Create `scripts/verify-builder-migration.sh`.
- Create `scripts/verify-builder-migration_test.sh`.

## Task 1: Add explicit schema metadata without breaking the existing API

**Files:**

- Create: `backend/internal/generator/schema_types.go`
- Modify: `backend/internal/generator/asset_schema.go`
- Create: `backend/internal/generator/schema_migration_test.go`

- [ ] **Step 1: Write failing compatibility and capability tests**

Add tests that require legacy fields and new structured metadata at the same time:

```go
func TestAssetTablePreservesLegacyFieldsAndExplicitDefinitions(t *testing.T) {
    table := AssetSchema().Tables[0]
    if len(table.Columns) == 0 || len(table.Indexes) == 0 {
        t.Fatal("legacy columns and indexes must remain populated")
    }
    if len(table.ColumnDefinitions) == 0 || table.ColumnDefinitions[0].Name != "id" {
        t.Fatalf("missing explicit column definitions: %+v", table)
    }
}

func TestExplicitTableRendersCompositeUniqueAndForeignKey(t *testing.T) {
    table := SchemaTable{
        Name: "child",
        Columns: []SchemaColumn{
            {Name: "id", SQLType: "VARCHAR(64)", Nullable: false},
            {Name: "parent_id", SQLType: "VARCHAR(64)", Nullable: false},
            {Name: "slug", SQLType: "VARCHAR(190)", Nullable: false},
        },
        Indexes: []SchemaIndex{{Name: "uq_child_parent_slug", Columns: []string{"parent_id", "slug"}, Unique: true}},
        ForeignKeys: []SchemaForeignKey{{Name: "fk_child_parent", Columns: []string{"parent_id"}, ReferenceTable: "parent", ReferenceColumns: []string{"id"}, OnDelete: "CASCADE"}},
    }
    sql := RenderCreateTable(table)
    for _, want := range []string{
        "UNIQUE KEY uq_child_parent_slug (parent_id, slug)",
        "CONSTRAINT fk_child_parent FOREIGN KEY (parent_id) REFERENCES parent (id) ON DELETE CASCADE",
    } {
        if !strings.Contains(sql, want) { t.Fatalf("missing %q in %s", want, sql) }
    }
}
```

- [ ] **Step 2: Run the tests and verify RED**

Run:

```bash
go test ./backend/internal/generator -run 'TestAssetTablePreserves|TestExplicitTableRenders' -v
```

Expected: compile failure because structured schema types and renderer do not exist.

- [ ] **Step 3: Implement explicit metadata types**

Define these stable shapes in `schema_types.go`:

```go
type SchemaColumn struct {
    Name string `json:"name"`
    SQLType string `json:"sqlType"`
    Nullable bool `json:"nullable"`
    DefaultSQL string `json:"defaultSql,omitempty"`
    GeneratedSQL string `json:"generatedSql,omitempty"`
    Comment string `json:"comment"`
}

type SchemaIndex struct {
    Name string `json:"name"`
    Columns []string `json:"columns"`
    Unique bool `json:"unique"`
}

type SchemaForeignKey struct {
    Name string `json:"name"`
    Columns []string `json:"columns"`
    ReferenceTable string `json:"referenceTable"`
    ReferenceColumns []string `json:"referenceColumns"`
    OnDelete string `json:"onDelete"`
    OnUpdate string `json:"onUpdate"`
}

type SchemaCheck struct { Name, Expression string }
type SchemaTable struct {
    Name, Purpose, TableComment string
    Columns []SchemaColumn
    Indexes []SchemaIndex
    ForeignKeys []SchemaForeignKey
    Checks []SchemaCheck
}
```

Add `ColumnDefinitions`, `IndexDefinitions`, `ForeignKeys`, and `Checks` to `AssetTable`. Populate both old and new fields for every 001 table. Validate identifiers against `^[a-z][a-z0-9_]*$`, validate index columns exist, require equal foreign-key column counts, and reject unsupported delete/update actions.

- [ ] **Step 4: Implement deterministic rendering**

Render columns, primary key, indexes, foreign keys, and checks in that order. Quote comments safely, never interpolate runtime request values, and keep table order stable. Keep the existing `AssetSchemaResponse` JSON field names unchanged.

- [ ] **Step 5: Run focused and full tests**

```bash
go test ./backend/internal/generator -v
go test ./backend/internal/storage -v
git diff --check
```

Expected: PASS; existing 001 SQL equality tests still pass.

- [ ] **Step 6: Commit**

```bash
git add backend/internal/generator/schema_types.go backend/internal/generator/asset_schema.go backend/internal/generator/schema_migration_test.go
git commit -m "refactor: add explicit schema metadata"
```

## Task 2: Define migration 002 and reversible Builder tables

**Files:**

- Create: `backend/internal/generator/builder_schema.go`
- Modify: `backend/internal/generator/schema_migration_test.go`
- Create: `deployments/mysql/002_builder_persistence.up.sql`
- Create: `deployments/mysql/002_builder_persistence.down.sql`

- [ ] **Step 1: Write failing table and migration tests**

```go
func TestBuilderMigrationDefinesEveryGovernedTable(t *testing.T) {
    migration := BuilderPersistenceMigration()
    want := []string{
        "yk_builder_documents", "yk_builder_pages", "yk_builder_command_receipts", "yk_builder_versions",
        "yk_builder_templates", "yk_builder_template_versions",
        "yk_media_assets", "yk_builder_asset_references",
    }
    for _, name := range want {
        if !strings.Contains(migration.UpSQL, "CREATE TABLE IF NOT EXISTS "+name) {
            t.Fatalf("missing table %s", name)
        }
    }
}

func TestBuilderMigrationHasCompositeConstraintsAndReverseDropOrder(t *testing.T) {
    migration := BuilderPersistenceMigration()
    for _, want := range []string{
        "UNIQUE KEY uq_builder_pages_document_route (document_id, route_path)",
        "CONSTRAINT fk_builder_pages_document FOREIGN KEY (document_id)",
        "UNIQUE KEY uq_builder_receipts_document_key (document_id, idempotency_key)",
        "processing_token CHAR(64)",
        "source_template_version_number BIGINT UNSIGNED",
    } {
        if !strings.Contains(migration.UpSQL, want) { t.Fatalf("missing %q", want) }
    }
    assertBefore(t, migration.DownSQL, "DROP TABLE IF EXISTS yk_builder_asset_references", "DROP TABLE IF EXISTS yk_builder_documents")
}
```

- [ ] **Step 2: Verify RED**

```bash
go test ./backend/internal/generator -run BuilderMigration -v
```

Expected: failure because `BuilderPersistenceMigration` is undefined.

- [ ] **Step 3: Define the exact migration metadata**

Create `MigrationDefinition` with `Version`, `Name`, `UpPath`, `DownPath`, `UpSQL`, `DownSQL`, and SHA-256 checksums. Define every table and constraint from the approved Phase 2 spec. Important implementation details:

- `MigrationInfrastructureSQL()` defines `yk_schema_migrations`; it is created by the runner before reading versions, is not part of 002 SQL, and is never dropped by 002 down.
- Receipt rows have `processing_token`, `processing_expires_at`, and final `expires_at`.
- Template `owner_scope` and asset-reference `node_scope/property_scope` use STORED generated columns. `page_scope` must use VIRTUAL because MySQL 8.4 rejects CASCADE/SET NULL on a foreign-key base column used by a STORED generated column; all scopes remain database-maintained and participate in the composite unique index.
- Add candidate key `yk_builder_pages(document_id,id)`. Asset references use `(document_id,page_id) REFERENCES yk_builder_pages(document_id,id) ON DELETE CASCADE`; `asset_id` uses `ON DELETE RESTRICT`. The nullable page component preserves document-level references while preventing cross-document page references.
- Receipt `page_id` is diagnostic metadata, not a foreign key. Task 5/8 repository writes must verify a non-empty page ID belongs to the same document; deleting a page must not delete or rewrite retained receipts.
- Every column and table has a detailed Chinese comment describing business meaning, expected values, relation, and change reason.
- Down SQL drops only 002 business tables in reverse foreign-key order and deletes migration version `002` from the ledger.

- [ ] **Step 4: Generate and lock disk SQL**

Render with two-space indentation and a trailing newline. Write the generated output into both SQL files. Add tests that read the files and compare byte-for-byte with `BuilderPersistenceMigration()`.

- [ ] **Step 5: Verify SQL and commit**

```bash
go test ./backend/internal/generator -v
git diff --check
git add backend/internal/generator/builder_schema.go backend/internal/generator/schema_migration_test.go deployments/mysql/002_builder_persistence.up.sql deployments/mysql/002_builder_persistence.down.sql
git commit -m "feat: define builder persistence migration"
```

## Task 3: Add the migration ledger, upgrade/down runner, and CLI

实现补充：私有迁移 HTTP 入口在 feature flag 之外必须通过 `settings.manage` 鉴权；MySQL
连接失败稳定映射为 502。001 adoption 与每个新版本 DDL 都使用 generator schema metadata
驱动的 `information_schema` 验收，required 对象精确匹配后才写 ledger，同时允许额外客户表、
列和索引。内置目录 seed 与 DDL 分离，在 runner 成功后执行幂等 DML；seed 失败可安全重试。
MySQL DDL 非文件级原子。DDL 后验收失败时当前版本尚未写入 ledger，因此 runner 的 Down
不会处理本次未记账对象；必须按验收错误人工修复，或删除本次创建的残留对象后再次执行 up。

**Files:**

- Create: `backend/internal/storage/migrations.go`
- Create: `backend/internal/storage/migrations_test.go`
- Modify: `backend/internal/storage/mysql.go`
- Modify: `backend/internal/storage/mysql_test.go`
- Create: `backend/cmd/migrate/main.go`
- Modify: `backend/cmd/server/main.go`
- Modify: `backend/cmd/server/main_test.go`

- [ ] **Step 1: Write failing runner tests**

Use a recording migration database fake with explicit fixtures and assertions:

| Test | Fake setup | Action | Exact assertion |
|---|---|---|---|
| `TestMigrationRunnerBootstrapsCleanDatabaseInOrder` | ledger absent; all known tables absent | `Up(ctx, "002")` | ledger create, 001 SQL, 001 ledger insert, 002 SQL, and 002 ledger insert occur in that order |
| `TestMigrationRunnerAdoptsComplete001AndApplies002` | every 001 table and required column exists; ledger empty | `Up(ctx, "002")` | 001 DDL is not executed; 001 checksum is recorded before 002 DDL |
| `TestMigrationRunnerRejectsPartial001` | only `yk_users` exists | `Up(ctx, "002")` | error is `baseline_schema_incomplete`; no 002 SQL or ledger insert occurs |
| `TestMigrationRunnerRejectsAppliedChecksumDrift` | ledger contains 001 with checksum `wrong` | `Status(ctx)` and `Up(ctx, "002")` | both return `migration_checksum_mismatch`; no DDL executes |
| `TestMigrationRunnerDown002DoesNotDrop001OrLedger` | ledger contains 001 and 002 | `Down(ctx, "001")` | 002 down executes and its ledger row is deleted; no 001 table or ledger table is dropped |

The fake must record `QueryContext`, `QueryRowContext`, and `ExecContext`; assertions must inspect statements and arguments, not only call counts.

- [ ] **Step 2: Verify RED**

```bash
go test ./backend/internal/storage -run MigrationRunner -v
```

Expected: compile failure because the runner is missing.

- [ ] **Step 3: Implement migration runner contracts**

```go
type Migration struct {
    Version, Name, Checksum, UpSQL, DownSQL string
}

type MigrationRunner struct {
    DB *sql.DB
    Migrations []Migration
    Now func() time.Time
}

func (r *MigrationRunner) Status(ctx context.Context) ([]MigrationStatus, error)
func (r *MigrationRunner) Up(ctx context.Context, target string) error
func (r *MigrationRunner) Down(ctx context.Context, target string) error
```

Use a dedicated migration advisory lock (`GET_LOCK('yk_web_generator_migrations', 10)`) so two operators cannot migrate concurrently. Because MySQL DDL can auto-commit, write the ledger row only after the complete migration SQL succeeds; do not claim file-level atomicity. Always release the lock.

- [ ] **Step 4: Implement safe 001 adoption**

When no ledger exists:

- zero known 001 tables: execute 001, then record checksum;
- all known 001 tables and required columns exist: record 001 without re-running it;
- partial/mismatched 001: return `baseline_schema_incomplete` and stop.

Do not silently add missing baseline columns.

- [ ] **Step 5: Add explicit migration CLI**

Support:

```bash
go run ./backend/cmd/migrate status
go run ./backend/cmd/migrate up --to 002
CONFIRM_DESTRUCTIVE_MIGRATION=002 go run ./backend/cmd/migrate down --to 001
```

Down must require the exact environment confirmation and refuse target 000. Update the existing private migration HTTP endpoint to run `Up(..., "002")`; it must never expose down.

- [ ] **Step 6: Verify and commit**

```bash
go test ./backend/internal/storage ./backend/cmd/server -v
go vet ./backend/internal/storage ./backend/cmd/migrate
git diff --check
git add backend/internal/storage/migrations.go backend/internal/storage/migrations_test.go backend/internal/storage/mysql.go backend/internal/storage/mysql_test.go backend/cmd/migrate/main.go backend/cmd/server/main.go backend/cmd/server/main_test.go
git commit -m "feat: add reversible mysql migrations"
```

## Task 4: Define Builder application ports, limits, and stable errors

**Files:**

- Create: `backend/internal/builderapp/limits.go`
- Create: `backend/internal/builderapp/records.go`
- Create: `backend/internal/builderapp/clone.go`
- Create: `backend/internal/builder/clone.go`
- Create: `backend/internal/builderapp/ports.go`
- Create: `backend/internal/builderapp/errors.go`
- Create: `backend/internal/builderapp/service_test.go`

- [ ] **Step 1: Write compile-time and behavior tests**

```go
func TestDefaultLimitsMatchPublishedAPIContract(t *testing.T) {
    limits := DefaultLimits()
    if limits.MaxCommands != 100 || limits.MaxPages != 32 || limits.MaxBodyBytes != 2<<20 {
        t.Fatalf("unexpected limits: %+v", limits)
    }
    if limits.MaxPageJSONBytes != 2<<20 || limits.MaxSnapshotJSONBytes != 10<<20 {
        t.Fatalf("unexpected persistence limits: %+v", limits)
    }
}

func TestConflictErrorsExposeStableCodes(t *testing.T) {
    if Code(ErrDocumentConflict) != "document_revision_conflict" { t.Fatal(Code(ErrDocumentConflict)) }
    if Code(ErrPageConflict) != "page_revision_conflict" { t.Fatal(Code(ErrPageConflict)) }
}
```

- [ ] **Step 2: Verify RED**

```bash
go test ./backend/internal/builderapp -v
```

Expected: package/API missing.

- [ ] **Step 3: Define API-neutral records**

Define `Actor`, `StoredProject`, `StoredDocument`, `PageRevision`, `CommandBatch`, `CommandBatchResult`, `VersionSummary`, `TemplateSummary`, `AssetReference`, `ReceiptReservation`, and `Limits`. Use `uint64` for storage revisions and reject values above JavaScript safe integer before converting to BuilderDocument `int`.

Command batch fields:

```go
type CommandBatch struct {
    DocumentID string
    BaseRevision uint64
    PageID string
    BasePageRevision *uint64
    ClientSessionID string
    IdempotencyKey string
    RequestFingerprint string
    Commands []builder.Command
}
```

- [ ] **Step 4: Define transaction and repository ports**

```go
type Store interface {
    GetProject(context.Context, string, LockMode) (StoredProject, error)
    CreateProject(context.Context, StoredProject) error
    GetDocument(context.Context, string, LockMode) (StoredDocument, error)
    CreateDocument(context.Context, StoredDocument) error
    SaveDocument(context.Context, StoredDocument, SaveSet) error
    ReserveReceipt(context.Context, ReceiptReservation) (ReceiptReservationResult, error)
    LockReceipt(context.Context, string, string) (CommandReceipt, error)
    CompleteReceipt(context.Context, CommandReceipt) error
    CreateVersion(context.Context, StoredVersion) error
    ListVersions(context.Context, string, PageRequest) ([]VersionSummary, error)
    GetVersion(context.Context, string, string) (StoredVersion, error)
    CreateTemplateVersion(context.Context, StoredTemplate, StoredTemplateVersion) error
    ListTemplates(context.Context, TemplateFilter) ([]TemplateSummary, error)
    GetTemplateVersion(context.Context, string, *uint64) (StoredTemplateVersion, error)
    DeleteExpiredReceipts(context.Context, time.Time, int) (int, error)
}

type Transactions interface {
    WithinTransaction(context.Context, func(Store) error) error
    ReadStore() ReadStore
}
```

`ReadStore` 只暴露不带 `LockMode` 的 `GetProject`、`GetDocument`、版本与模板读取方法；不得包含 Create/Save/Complete/DeleteExpired 或 `LockUpdate` 能力。事务回调仍接收完整 `Store`，锁与写入能力不能从非事务只读端口逃逸。用 compile-time fake 和 reflection method-set 测试锁定此能力边界。

Builder 所有权复制的唯一事实源位于 `backend/internal/builder`：公开 `CloneDocument`、`CloneCommands`，command/migration 与 builderapp record 都复用该实现。每次文档或命令批 clone 共享 identity state，先检查 10,000 node、100,000 dynamic value、256 dynamic depth 预算，再分配输出；节点遍历使用显式栈并覆盖合法 6,000 层树。拒绝共享 Node/map、引用环、重叠 slice backing range、NaN/Inf、无效 `json.Number` 与非 JSON 类型，同时保留命名类型及 nil/empty 语义。反射测试锁定 `builder.Command` 字段清单，新增字段必须显式加入 clone。

Add injected `Clock`, `IDGenerator`, `RegistryProvider`, and `AuditSink`; tests use deterministic fakes.

`RegistryProvider` returns a separately owned `*builder.Registry` for a template package ID. Phase 2 server assembly registers the current provisional `personal-site` package with `builder.FixtureRegistry()` so canonical documents can be persisted; unknown packages fail with `template_package_unsupported`. Phase 4 replaces this provider entry with the real personal-site component package without changing application or storage APIs.

- [ ] **Step 5: Verify and commit**

```bash
go test ./backend/internal/builderapp -v
git add backend/internal/builderapp
git commit -m "feat: define builder application ports"
```

## Task 5: Implement the MySQL Builder repository and document codec

**Files:**

- Create: `backend/internal/storage/builder_mysql.go`
- Create: `backend/internal/storage/builder_mysql_integration_test.go`
- Modify: `backend/internal/storage/mysql.go`

- [ ] **Step 1: Write integration tests that skip without a DSN**

```go
func integrationDB(t *testing.T) *sql.DB {
    dsn := os.Getenv("BUILDER_MYSQL_TEST_DSN")
    if dsn == "" { t.Skip("BUILDER_MYSQL_TEST_DSN is not configured") }
    db, err := sql.Open("mysql", dsn)
    if err != nil { t.Fatal(err) }
    t.Cleanup(func() { db.Close() })
    return db
}
```

Implement these real-MySQL cases:

| Test | Setup and action | Exact assertion |
|---|---|---|
| `TestMySQLBuilderRepositoryRoundTripsCanonicalDocument` | insert a synthetic project, persist `builder.FixtureDocument()`, read it back | deep-equal document; pages ordered by sort order; revisions zero; returned maps independently owned |
| `TestMySQLBuilderRepositoryLocksOneDocumentRow` | transaction A locks one document; transaction B tries the same document with a 250 ms context | B times out before A commits and succeeds afterward; another document remains writable |
| `TestMySQLBuilderRepositoryRollsBackPartialPageSave` | save global row plus a page with an injected FK failure | commit fails; global revision and page rows remain unchanged |
| `TestMySQLBuilderRepositoryEnforcesCompositeUniques` | insert duplicate route, idempotency key, and template version in separate transactions | each maps to repository conflict and leaves exactly one row |
| `TestMySQLBuilderRepositoryRejectsCrossDocumentPageReference` | create page in document A, insert asset reference using document B plus A page ID | composite FK rejects the write; document-level `page_id=NULL` reference still succeeds |
| `TestMySQLBuilderRepositoryValidatesReceiptPageOwnership` | reserve/complete a receipt with page ID from another document | repository rejects before receipt write; same-document page ID and empty page ID succeed |

- [ ] **Step 2: Verify the tests skip or fail for missing implementation**

```bash
go test ./backend/internal/storage -run MySQLBuilder -v
```

Expected: compile failure before implementation; after the skeleton exists and DSN is absent, integration tests report SKIP rather than false PASS claims in the live verification task.

- [ ] **Step 3: Implement strict document assembly**

Use Phase 1 `json.Marshal`/strict `json.Unmarshal` for page/global fields. Read pages with `ORDER BY sort_order, id`. After assembly, run `builder.MigrateDocument` and `builder.ValidateDocument` with the template package registry. Reject page JSON whose embedded ID/key/route/sort differs from indexed columns.

- [ ] **Step 4: Implement transaction adapters**

`MySQLTransactions.WithinTransaction` must use `BeginTx`, defer rollback, pass a store backed only by `*sql.Tx`, commit only after the callback succeeds, and never call `sql.DB` inside the callback. `GetDocument(..., LockUpdate)` appends `FOR UPDATE` to the document primary-key query and locks page rows in stable page ID order. `ReadStore()` returns a dedicated read-only wrapper backed by `*sql.DB`; that wrapper implements only the lock-free `ReadStore` method set, while the transaction store implements the lock/write `Store` contract.

- [ ] **Step 5: Implement writes and references**

- Save global columns only when `SaveSet.Global` is true.
- Upsert changed pages with explicit revision predicates.
- For restore, replace the full page set transactionally.
- Replace document-level asset reference rows from `Document.AssetIDs`; do not inspect arbitrary strings in props.
- When persisting an asset reference with non-empty `page_id`, always supply the owning `document_id`; rely on the composite FK as the final consistency boundary.
- Before writing receipt diagnostic metadata, query/lock the claimed page and reject it unless its `document_id` matches the receipt document. Do not add a receipt page FK: retained receipts must survive page deletion.
- Enforce serialized page/snapshot limits before SQL execution.

- [ ] **Step 6: Verify and commit**

```bash
go test ./backend/internal/storage ./backend/internal/builder -v
go vet ./backend/internal/storage
git diff --check
git add backend/internal/storage/builder_mysql.go backend/internal/storage/builder_mysql_integration_test.go backend/internal/storage/mysql.go
git commit -m "feat: persist builder documents in mysql"
```

## Task 6: Implement document create and read use cases

**Files:**

- Create: `backend/internal/builderapp/service.go`
- Modify: `backend/internal/builderapp/service_test.go`

- [ ] **Step 1: Write failing create/read tests**

Cover this matrix with the in-memory transactional fake:

| Test | Setup/action | Exact assertion |
|---|---|---|
| `TestCreateDocumentPersistsValidatedIndependentClone` | existing owned project plus canonical fixture | document/page revisions zero; mutating request/result cannot mutate stored data |
| `TestCreateDocumentRejectsMissingProjectOrDuplicateProject` | missing project, then project with existing document | `not_found`, then `project_builder_exists`; no second document stored |
| `TestGetDocumentRejectsWrongOwner` | actor B reads actor A document | same not-found result as nonexistent ID; no metadata leak |
| `TestGetDocumentReturnsPageRevisionsAndETagData` | stored revision 7 and page revision 3 | exact revisions and ETag input `builder-{id}-r7` |
| `TestCreateDocumentRejectsMoreThan32PagesAndOversizedPage` | 33 pages, then one page over 2 MiB | stable limit errors before `WithinTransaction` is called |

- [ ] **Step 2: Verify RED**

```bash
go test ./backend/internal/builderapp -run 'CreateDocument|GetDocument' -v
```

- [ ] **Step 3: Implement the service constructor**

Require all dependencies; reject nil ports. Default limits are applied only when the caller supplies a zero `Limits`. Generate IDs with a cryptographic injected source and prefixes `bdoc_`, `bver_`, `btpl_`, `brec_`.

- [ ] **Step 4: Implement create and read**

Creation accepts an existing project ID and either a validated initial document or a template-version reference, never both. Normalize document/project/template metadata server-side, set revision and page revisions to zero, validate, and save in one transaction. Read verifies ownership/admin access and returns an independent clone.

- [ ] **Step 5: Verify and commit**

```bash
go test ./backend/internal/builderapp -v
git add backend/internal/builderapp/service.go backend/internal/builderapp/service_test.go
git commit -m "feat: create and read builder documents"
```

## Task 7: Implement command scope classification and optimistic concurrency

**Files:**

- Create: `backend/internal/builderapp/commands.go`
- Create: `backend/internal/builderapp/commands_test.go`

- [ ] **Step 1: Write failing scope tests for every public command**

Use a table covering `InsertNode`, `MoveNode`, `RemoveNode`, `DuplicateNode`, `WrapNodes`, `UpdateProps`, `UpdateResponsiveValue`, `BindDataSource`, `ApplyTheme`, and `RestoreSnapshot`. Assert:

- node commands resolve to the actual page containing the target/parent;
- cross-page move is rejected;
- internal inverse commands are rejected from public HTTP batches;
- `ApplyTheme` and `RestoreSnapshot` are global;
- claimed page ID must match every page-scoped command.

- [ ] **Step 2: Write failing concurrency tests**

| Test | Current/request revisions | Commands | Exact assertion |
|---|---|---|---|
| `TestPageBatchMergesWhenGlobalRevisionChangedButPageRevisionMatches` | current global 8/page 2; request global 7/page 2 | one `UpdateProps` | applies to latest document; result global 9/page 3 |
| `TestPageBatchConflictsWhenPageRevisionChanged` | current global 8/page 3; request global 7/page 2 | one page command | `ErrPageConflict`; no save |
| `TestGlobalBatchConflictsWhenDocumentRevisionChanged` | current global 8; request 7 | `ApplyTheme` | `ErrDocumentConflict`; no save |
| `TestFailedBatchDoesNotSaveDocumentOrRevision` | matching | valid command followed by invalid node ID | transaction rolls back; first effect and revision changes absent |
| `TestSuccessfulBatchIncrementsGlobalAndAffectedPageOnce` | matching | three commands on one page | global/page revisions each increment once, not three times |

- [ ] **Step 3: Verify RED**

```bash
go test ./backend/internal/builderapp -run 'Scope|Batch|Conflict' -v
```

- [ ] **Step 4: Implement scope classification**

Locate node IDs iteratively, map root/page ownership, and classify before mutation. Require `BasePageRevision` for page scope and forbid it for global-only batches. Enforce 1–100 public commands.

- [ ] **Step 5: Implement the locked write transaction**

Inside one transaction: lock current document, re-check actor access, evaluate revision rules, execute commands on the latest document, validate, increment global revision once, increment each affected page once, save only the required set, and produce a canonical response.

- [ ] **Step 6: Verify and commit**

```bash
go test ./backend/internal/builderapp -v
go test -race ./backend/internal/builderapp
git add backend/internal/builderapp/commands.go backend/internal/builderapp/commands_test.go
git commit -m "feat: apply optimistic builder command batches"
```

## Task 8: Add idempotency reservation, fingerprinting, replay, and leases

**Files:**

- Modify: `backend/internal/builderapp/commands.go`
- Create: `backend/internal/builderapp/idempotency.go`
- Create: `backend/internal/builderapp/idempotency_test.go`
- Modify: `backend/internal/storage/builder_mysql.go`
- Modify: `backend/internal/storage/builder_mysql_integration_test.go`

- [ ] **Step 1: Write failing idempotency tests**

| Test | Receipt state/action | Exact assertion |
|---|---|---|
| `TestFirstRequestReservesLeaseThenCompletesWithDocument` | no row; submit valid batch | processing reservation commits, then document and completed response commit |
| `TestCompletedDuplicateReturnsStoredStatusHeadersAndBody` | completed with same fingerprint | no document transaction; stored status, ETag, and bytes returned |
| `TestSameKeyDifferentFingerprintReturnsIdempotencyReuse` | active/completed with different fingerprint | `ErrIdempotencyReuse`; original row unchanged |
| `TestConcurrentActiveLeaseReturnsRequestInProgress` | processing lease in future | `ErrRequestInProgress`; no document lock |
| `TestExpiredLeaseCanBeTakenOverBySameFingerprint` | processing lease expired | conditional update installs a new token and expiry |
| `TestOldProcessingTokenCannotCompleteTakenOverReceipt` | token B owns receipt | token A cannot update document or complete receipt |
| `TestDomainFailureStoresReplayableFailedResponse` | valid reservation, invalid command | canonical failed 422 response commits and replays |
| `TestPersistenceFailureLeavesProcessingLeaseForSafeTakeover` | injected save error | write rolls back; receipt becomes takeover-eligible after clock advance |
| `TestReceiptPageIDMustBelongToCommandDocument` | request claims a page from another document | reject before completing receipt; no document mutation and no mismatched diagnostic metadata |
| `TestDeletedPageDoesNotDeleteCompletedReceipt` | completed receipt points to a page later deleted | receipt remains replayable until `expires_at`; page ID remains diagnostic historical metadata |

- [ ] **Step 2: Verify RED**

```bash
go test ./backend/internal/builderapp -run 'Idempot|Lease|Replay' -v
```

- [ ] **Step 3: Implement canonical request fingerprints**

Fingerprint a private struct containing document ID, revisions, page ID, session ID, and commands. Use strict JSON encoding with stable struct field order and SHA-256 hex. Do not fingerprint HTTP whitespace or the Idempotency-Key itself. Validate the key as lowercase ASCII `[a-z0-9][a-z0-9._:-]{0,189}` before reserving a receipt so case-insensitive MySQL collations cannot merge otherwise distinct client keys.

- [ ] **Step 4: Implement two-transaction lease flow**

Transaction A reserves a two-minute processing token or returns replay/conflict. Transaction B locks the receipt and document, requires the same processing token, applies the batch, and completes receipt plus document atomically. Completed/failed responses expire after 24 hours. Store status, headers, and JSON error/success envelope so replay is byte-for-byte stable.

When `page_id` is non-empty, Transaction B must verify the page belongs to the locked document before mutation and receipt completion. The database intentionally has no receipt→page FK, so page deletion cannot erase or rewrite replay evidence; this repository check is mandatory in both unit and real-MySQL matrices.

- [ ] **Step 5: Add real-MySQL concurrent duplicate test**

Use two DB connections and a barrier channel. Assert one request owns the lease and the other returns in-progress or the stored replay; document revision increments exactly once.

- [ ] **Step 6: Verify and commit**

```bash
go test -race ./backend/internal/builderapp ./backend/internal/storage
git add backend/internal/builderapp/commands.go backend/internal/builderapp/idempotency.go backend/internal/builderapp/idempotency_test.go backend/internal/storage/builder_mysql.go backend/internal/storage/builder_mysql_integration_test.go
git commit -m "feat: make builder command batches idempotent"
```

## Task 9: Add immutable document versions and safe restore

**Files:**

- Create: `backend/internal/builderapp/versions.go`
- Create: `backend/internal/builderapp/versions_test.go`
- Modify: `backend/internal/storage/builder_mysql.go`

- [ ] **Step 1: Write failing version tests**

Cover create, duplicate checksum, stable pagination, immutable read, wrong owner, and restore:

| Test | Setup/action | Exact assertion |
|---|---|---|
| `TestCreateVersionStoresCurrentValidatedSnapshot` | current revision 4 | version 1 stores source revision 4, schema 1, normalized JSON and checksum |
| `TestCreateVersionReturnsExistingVersionForSameChecksum` | version 1 already has current checksum | returns version 1 and does not insert |
| `TestRestoreCreatesProtectionSnapshotBeforeNewDraftRevision` | draft revision 6, target from revision 2 | protection snapshot captures revision 6 before draft becomes revision 7 |
| `TestRestoreNeverUpdatesHistoricalVersionJSON` | retain target/protection bytes | bytes and checksums remain unchanged after restore |
| `TestRestoreRequiresCurrentGlobalRevision` | request base 5, current 6 | `ErrDocumentConflict`; no protection snapshot |
| `TestVersionListOmitsDocumentJSON` | 25 versions, page size 20 | descending summaries and cursor; no document JSON field |

- [ ] **Step 2: Verify RED**

```bash
go test ./backend/internal/builderapp -run 'Version|Restore' -v
```

- [ ] **Step 3: Implement version checksum and create/list/read**

Marshal the normalized complete document, enforce the 10 MiB limit, hash bytes with SHA-256, and allocate `version_number = MAX + 1` while the document row is locked. Duplicate content returns the existing version without creating a second row.

- [ ] **Step 4: Implement restore**

Require base revision/If-Match. In one transaction create a protection snapshot of the current draft, migrate and validate the target snapshot, replace draft global/pages/references, increment document revision once, increment every restored page revision from its current value or initialize a new page at zero, and never modify target history.

- [ ] **Step 5: Verify and commit**

```bash
go test ./backend/internal/builderapp ./backend/internal/storage -v
git add backend/internal/builderapp/versions.go backend/internal/builderapp/versions_test.go backend/internal/storage/builder_mysql.go
git commit -m "feat: version and restore builder documents"
```

## Task 10: Add personal template versions and independent cloning

**Files:**

- Create: `backend/internal/builderapp/templates.go`
- Create: `backend/internal/builderapp/templates_test.go`
- Modify: `backend/internal/storage/builder_mysql.go`

- [ ] **Step 1: Write failing template tests**

| Test | Setup/action | Exact assertion |
|---|---|---|
| `TestSavePersonalTemplateCreatesImmutableVersion` | actor saves current draft as `my-site` | owner is actor; version 1 bytes/checksum immutable |
| `TestSaveTemplateSameChecksumReturnsExistingVersion` | save unchanged draft again | current version remains 1; no duplicate insert |
| `TestNormalUserCannotMutateOfficialTemplate` | actor lacks template-manage permission | `ErrTemplateImmutable`; official rows unchanged |
| `TestCloneTemplateCreatesProjectDocumentPagesAndNewNodeIDs` | clone two-page template | project/document/page/node IDs are disjoint; bindings valid |
| `TestCloneUsesRequestedVersionAndRecordsProvenance` | current v3, request v2 | cloned content equals v2; document records template ID/version 2 |
| `TestCloneMigratesOldSchemaWithoutUpdatingTemplateSnapshot` | registered old-schema fixture | clone uses current schema; original template bytes/checksum unchanged |

- [ ] **Step 2: Verify RED**

```bash
go test ./backend/internal/builderapp -run 'Template|Clone' -v
```

- [ ] **Step 3: Implement save/list**

Personal template owner comes from `Actor`. Slug normalization is lowercase ASCII plus hyphens and has a 80-character limit. Saving a changed document appends a version and advances `current_version_number`; identical checksum reuses the version. Official template mutation requires the dedicated admin permission and is not exposed by the personal-save endpoint.

- [ ] **Step 4: Implement independent clone**

Create the `yk_projects` row, new document, pages, and provenance in one transaction. The project row uses status `draft`, `stack_json={"frontend":"vue","language":"typescript"}`, `features_json=[]`, `variables_json={}`, null legacy template/industry IDs, and the authenticated actor as creator. Produce a complete deterministic old-ID → new-ID map for document, pages, and every node using the injected ID source. Rewrite only structural document/page/node references. Keep data-source keys, `DataBinding.sourceId`, and media asset IDs unchanged because they reference cloned document data or shared immutable assets; never string-replace arbitrary props/content. Set document/page revisions to zero.

- [ ] **Step 5: Verify and commit**

```bash
go test ./backend/internal/builderapp ./backend/internal/storage -v
git add backend/internal/builderapp/templates.go backend/internal/builderapp/templates_test.go backend/internal/storage/builder_mysql.go
git commit -m "feat: version and clone builder templates"
```

## Task 11: Expose strict authenticated Builder HTTP APIs

**Files:**

- Create: `backend/internal/builderapi/handler.go`
- Create: `backend/internal/builderapi/json.go`
- Create: `backend/internal/builderapi/handler_test.go`

- [ ] **Step 1: Write failing transport tests**

Use `httptest` and a fake service. Cover every route, exact status, headers, and envelope:

| Test | Requests | Exact assertion |
|---|---|---|
| `TestCommandsRequireAuthorizationIdempotencyKeyAndIfMatch` | omit session, idempotency, or concurrency condition in subtests | 401, 400, and 400; service not called |
| `TestStrictDecoderRejectsUnknownFieldsSecondJSONAndBodyOver2MiB` | three malformed bodies | distinct stable 400 errors; service not called |
| `TestGetDocumentReturnsETagAndPageRevisions` | fake returns revision/page map | 200, exact ETag and JSON revisions |
| `TestConflictErrorsMapTo409AndPreconditionTo412` | service conflict and If-Match mismatch | 409 domain conflict; 412 precondition failure |
| `TestCompletedIdempotencyReplayPreservesStatusETagAndBody` | fake returns replay bytes | status, ETag, body equal stored response exactly |
| `TestVersionListUsesBoundedPagination` | limit missing, 100, 101 | default 20; 100 accepted; 101 returns 400 |
| `TestHandlerDoesNotExposePersistenceErrorDetails` | fake error contains DSN/password-like text | generic 503; secret substrings absent |

- [ ] **Step 2: Verify RED**

```bash
go test ./backend/internal/builderapi -v
```

- [ ] **Step 3: Implement strict JSON and error envelope**

Use `http.MaxBytesReader`, `json.Decoder.DisallowUnknownFields`, exactly one value plus EOF, exact header parsing, and request IDs. Error JSON must be:

```go
type ErrorEnvelope struct {
    Error struct {
        Code string `json:"code"`
        Message string `json:"message"`
        Details any `json:"details,omitempty"`
        RequestID string `json:"requestId"`
    } `json:"error"`
}
```

Never return SQL, DSN, object keys, password, or internal stack details.

Define request DTOs with no embedded domain structs except the already strict `builder.Command`:

```go
type CreateDocumentRequest struct { ProjectID, TemplatePackageID, TemplateID string; TemplateVersion *uint64; InitialDocument *builder.Document }
type CommandBatchRequest struct { BaseRevision uint64; PageID string; BasePageRevision *uint64; ClientSessionID string; Commands []builder.Command }
type CreateVersionRequest struct { Label, Description string; BaseRevision uint64 }
type RestoreVersionRequest struct { BaseRevision uint64 }
type SaveTemplateRequest struct { Name, Slug, Description string; BaseRevision uint64 }
type CloneTemplateRequest struct { VersionNumber *uint64; ProjectName, ProjectDescription string }
```

Custom decode validation enforces exactly one of initial document or template reference, non-empty IDs/names, revision presence including zero, and the body/command limits. Go tags in implementation use the camelCase names from the approved API spec.

- [ ] **Step 4: Register exact routes**

Mount the ten routes in the approved spec. Parse `If-Match: "builder-{id}-r{revision}"`; if body and header revisions disagree, return 400. Require `builder.read` for GET and `builder.edit` for writes. Pass actor identity from the authenticator callback, never request JSON.

- [ ] **Step 5: Verify and commit**

```bash
go test ./backend/internal/builderapi -v
go test -race ./backend/internal/builderapi
git add backend/internal/builderapi
git commit -m "feat: expose builder persistence api"
```

## Task 12: Wire Builder persistence into the server and permissions

**Files:**

- Modify: `backend/internal/platform/platform.go`
- Modify: `backend/internal/platform/platform_test.go`
- Modify: `backend/cmd/server/main.go`
- Modify: `backend/cmd/server/main_test.go`
- Modify: `scripts/dev-backend-local-mysql.sh`
- Modify: `scripts/dev-backend-docker-mysql.sh`
- Modify: `deployments/private.env.example`

- [ ] **Step 1: Write failing permission and server assembly tests**

Require `builder.read`, `builder.edit`, and `builder.templates.manage` in default permission catalogs. Test:

- persistence disabled → Builder routes return 503 but health and legacy routes work;
- enabled with invalid DB → startup returns a clear error before listening;
- enabled with injected fake handler → routes mount and current Bearer session becomes Actor;
- missing/read-only permissions return 401/403.

- [ ] **Step 2: Verify RED**

```bash
go test ./backend/internal/platform ./backend/cmd/server -run 'Builder|Permission' -v
```

- [ ] **Step 3: Add permissions and role assignments**

Administrators receive all three permissions. Template editors receive read/edit/template-manage. Generation operators receive read/edit but not official template management. Viewers receive read only. Keep IDs stable for migration seeds.

- [ ] **Step 4: Add explicit server configuration**

`BUILDER_PERSISTENCE_ENABLED=false` remains the compatibility default. When true, server startup opens MySQL, verifies migration 002 is applied, constructs storage/application/API dependencies, and fails before listening if unavailable or outdated. It does not auto-migrate. Dev MySQL scripts export true after the migration verification task.

- [ ] **Step 5: Verify and commit**

```bash
go test ./backend/internal/platform ./backend/cmd/server -v
go test ./...
git add backend/internal/platform backend/cmd/server scripts/dev-backend-local-mysql.sh scripts/dev-backend-docker-mysql.sh deployments/private.env.example
git commit -m "feat: wire builder api into server"
```

## Task 13: Add migration runbook and live Docker verification script

**Files:**

- Create: `docs/builder-persistence-runbook.md`
- Create: `scripts/verify-builder-migration.sh`
- Modify: `README.md`
- Modify: `backend/README.md`

- [ ] **Step 1: Write a shell contract test before the script**

Add `scripts/verify-builder-migration_test.sh` that places fake `docker` and `go` commands first on `PATH`, records invocations, and runs the verification script. Assert it:

- prints target host/database/container;
- queries `information_schema` and row counts before down;
- aborts when Builder tables contain rows not marked with the synthetic verification prefix;
- requires `CONFIRM_BUILDER_MIGRATION_ROLLBACK=1`;
- records 001 row counts before and after;
- runs up → inspect → synthetic integration → down → inspect → up.

- [ ] **Step 2: Verify RED**

```bash
bash scripts/verify-builder-migration_test.sh
```

Expected: failure because the script does not exist.

- [ ] **Step 3: Implement the verification script**

Use `docker compose ... exec -T mysql` with values from `deployments/private.env`; never print passwords. Use the migration CLI for up/down and SQL only for preflight/inspection. Tag synthetic IDs with `phase2_verify_`. Install a trap that attempts a final up migration if verification exits after down, and print manual recovery commands.

- [ ] **Step 4: Write the runbook**

Document architecture, tables, business constraints, environment variables, status/up/down commands, backups, partial-DDL recovery, checksum drift, rollback warning, idempotency lease operations, conflict troubleshooting, and exact validation queries. Synchronize the root/backend READMEs with API routes and Phase 2 boundaries.

The partial-DDL repair section must provide this explicit, non-automated procedure:

1. Run `go run ./backend/cmd/migrate status` and confirm the failed version is absent from `yk_schema_migrations`.
2. Preserve the complete verifier error, including table, object, and mismatch detail; take a database backup before changing objects.
3. Compare the named object with `information_schema` and the version-controlled migration SQL. Do not invoke `Down` for an unrecorded version because the runner will skip it.
4. Either repair the object to the exact contract or manually drop only the unrecorded residual tables created by that failed attempt, in reverse foreign-key order. Never delete 001 tables or `yk_schema_migrations`.
5. Re-run `up`, then `status`; require matching ledger checksums and both versions applied. Record the repair commands and validation result in the operations log.

This runbook must not add automatic cleanup: object ownership and pre-existing customer data require operator review.

- [ ] **Step 5: Verify docs/script and commit**

```bash
bash -n scripts/verify-builder-migration.sh
bash scripts/verify-builder-migration_test.sh
git diff --check
git add docs/builder-persistence-runbook.md scripts/verify-builder-migration.sh scripts/verify-builder-migration_test.sh README.md backend/README.md
git commit -m "docs: add builder persistence operations runbook"
```

## Task 14: Run isolated and real-MySQL acceptance verification

**Files:**

- Modify only files required by failures found during verification.

- [ ] **Step 1: Run all fast suites**

```bash
go test ./...
go test -race ./backend/internal/builder ./backend/internal/builderapp ./backend/internal/builderapi
go vet ./...
npm --prefix frontend test
npm --prefix frontend run build
npm --prefix templates/personal-homepage-vue/source run build
git diff --check
```

Expected: every command exits 0. Existing third-party `use client`/chunk-size warnings may remain but no new warning may be claimed as harmless without comparison to the baseline.

- [ ] **Step 2: Preflight the current Docker MySQL**

```bash
docker ps --format '{{.Names}}\t{{.Status}}\t{{.Ports}}'
go run ./backend/cmd/migrate status
```

Record database identity, existing migration ledger, 001 table counts, and whether any 002 table already exists. If non-synthetic Builder rows exist, stop before down and request user direction.

- [ ] **Step 3: Execute the authorized migration round trip**

```bash
CONFIRM_BUILDER_MIGRATION_ROLLBACK=1 ./scripts/verify-builder-migration.sh
```

Expected: 002 up succeeds; real constraints and repository/API integration tests pass; down removes only 002 business tables; 001 row counts remain unchanged; final re-up succeeds.

Inspect `SHOW CREATE TABLE yk_builder_asset_references` and require VIRTUAL `page_scope`, STORED `node_scope/property_scope`, and the `(document_id,page_id)` cascading FK. Insert a cross-document page reference and require FK rejection; insert a document-level NULL page reference and require success. This is the release gate for the MySQL generated-column compatibility adjustment made before 002 first deployment.

- [ ] **Step 4: Run real-MySQL integration and concurrency tests**

Export `BUILDER_MYSQL_TEST_DSN` without printing the password, then run:

```bash
go test -count=1 ./backend/internal/storage -run MySQLBuilder -v
go test -race -count=1 ./backend/internal/storage -run 'Concurrent|Idempotency' -v
```

Expected: no SKIP and all integration/concurrency tests PASS.

- [ ] **Step 5: Restart the same-version server and smoke the API**

Restart backend and frontend from the feature worktree. Authenticate with the seeded local admin, create/read a Builder document, submit one page command twice with the same Idempotency-Key, create/read/restore a version, save/list/clone a personal template, and verify the replay does not increment revision twice.

- [ ] **Step 6: Record the completion checkpoint**

Append exact test counts, migration versions/checksums, up/down/up timestamps, 001 before/after counts, API smoke IDs, and remaining baseline warnings to the runbook. Do not include passwords, Bearer tokens, DSNs, or full document bodies.

- [ ] **Step 7: Final review and commit any verification-only fixes**

```bash
git status --short
git diff --check
git log --oneline --decorate -20
```

If verification required code changes, repeat the relevant RED/GREEN cycle and commit them with a scoped `fix:` message. Finish with an independent full-range code review; Phase 2 is complete only when no Critical or Important findings remain.
