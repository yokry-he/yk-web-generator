package storage

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"yk-web-generator/backend/internal/generator"
)

const migrationLockName = "yk_web_generator_migrations"

var (
	// 这些 sentinel 是 CLI 与 HTTP 层的稳定映射依据；调用方不应解析可读错误文本。
	ErrBaselineSchemaIncomplete  = errors.New("baseline_schema_incomplete")
	ErrMigrationChecksumMismatch = errors.New("migration_checksum_mismatch")
	ErrMigrationLockUnavailable  = errors.New("migration_lock_unavailable")
	ErrUnknownMigrationTarget    = errors.New("unknown_migration_target")
	ErrMigrationTargetNotApplied = errors.New("migration_target_not_applied")
	ErrInvalidMigrationRunner    = errors.New("invalid_migration_runner")
	ErrInvalidMigrationCatalog   = errors.New("invalid_migration_catalog")
)

// Migration 是 runner 使用的规范迁移内容。Checksum 必须等于 UpSQL 原始字节的 SHA-256；
// DownSQL 的摘要在写入台账时单独计算，使升级和回滚都能检测发布后脚本漂移。
type Migration struct {
	Version            string
	Name               string
	Checksum           string
	UpSQL              string
	DownSQL            string
	schemaTables       []generator.SchemaTable
	schemaAdoptionSafe bool
}

// MigrationStatus 是 status 命令与运维接口共享的稳定状态结构。
// ChecksumMatch 只有在版本已应用且台账 checksum 与当前二进制完全一致时才为 true。
type MigrationStatus struct {
	Version       string     `json:"version"`
	Name          string     `json:"name"`
	Checksum      string     `json:"checksum"`
	DownChecksum  string     `json:"downChecksum"`
	Applied       bool       `json:"applied"`
	ChecksumMatch bool       `json:"checksumMatch"`
	AppliedAt     *time.Time `json:"appliedAt,omitempty"`
	ExecutionMS   int64      `json:"executionMs,omitempty"`
}

// MigrationRunner 在同一个专用 MySQL 连接上持有 advisory lock 并执行所有操作。
// MySQL 的 GET_LOCK 是连接级锁；若通过连接池分别 acquire/release，会造成锁泄漏。
type MigrationRunner struct {
	DB         *sql.DB
	Migrations []Migration
	Now        func() time.Time

	// acquireConnection 仅用于包内测试隔离 database/sql 的三个调用入口；生产始终为 nil，
	// 并通过 DB.Conn 获取真实专用连接。该 seam 不导出，也不改变 CLI/server 的公开构造方式。
	acquireConnection func(context.Context) (migrationConnection, error)
}

type migrationRows interface {
	Next() bool
	Scan(...any) error
	Err() error
	Close() error
}

type migrationRow interface{ Scan(...any) error }

type migrationConnection interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
	QueryContext(context.Context, string, ...any) (migrationRows, error)
	QueryRowContext(context.Context, string, ...any) migrationRow
	Close() error
}

// sqlMigrationConnection 只做返回类型适配，使生产仍完整委托 *sql.Conn，测试则能分别
// 记录 ExecContext、QueryContext、QueryRowContext，而不受 database/sql/driver 降级影响。
type sqlMigrationConnection struct{ conn *sql.Conn }

func (c sqlMigrationConnection) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	return c.conn.ExecContext(ctx, query, args...)
}
func (c sqlMigrationConnection) QueryContext(ctx context.Context, query string, args ...any) (migrationRows, error) {
	return c.conn.QueryContext(ctx, query, args...)
}
func (c sqlMigrationConnection) QueryRowContext(ctx context.Context, query string, args ...any) migrationRow {
	return c.conn.QueryRowContext(ctx, query, args...)
}
func (c sqlMigrationConnection) Close() error { return c.conn.Close() }

type appliedMigration struct {
	Version, Name, Checksum, DownChecksum string
	AppliedAt                             time.Time
	ExecutionMS                           int64
}

// DefaultMigrations 从编译进二进制的 generator 元数据构造 catalog，不依赖 cwd 或磁盘文件。
func DefaultMigrations() []Migration {
	baseline := generator.AssetSchema()
	builder := generator.BuilderPersistenceMigration()
	creationReceipts := generator.BuilderCreationReceiptMigration()
	packageVersions := generator.BuilderPackageVersionMigration()
	authentication := generator.AuthenticationMigration()
	themeStudio := generator.ThemeStudioMigration()
	publication := generator.BuilderPublicationMigration()
	business := generator.BusinessDataMigration()
	management := generator.BusinessManagementMigration()
	appearance := generator.LoginAppearanceMigration()
	studio := StudioProjectsMigration()
	revisions := StudioProjectRevisionsMigration()
	return []Migration{
		{Version: baseline.Version, Name: "private_asset_model", Checksum: checksum(baseline.SQL), UpSQL: baseline.SQL, DownSQL: "", schemaTables: assetSchemaTables()},
		{Version: builder.Version, Name: builder.Name, Checksum: builder.UpChecksum, UpSQL: builder.UpSQL, DownSQL: builder.DownSQL, schemaTables: builder.Tables, schemaAdoptionSafe: true},
		{Version: creationReceipts.Version, Name: creationReceipts.Name, Checksum: creationReceipts.UpChecksum, UpSQL: creationReceipts.UpSQL, DownSQL: creationReceipts.DownSQL, schemaTables: creationReceipts.Tables, schemaAdoptionSafe: true},
		{Version: packageVersions.Version, Name: packageVersions.Name, Checksum: packageVersions.UpChecksum, UpSQL: packageVersions.UpSQL, DownSQL: packageVersions.DownSQL, schemaTables: packageVersions.Tables},
		{Version: authentication.Version, Name: authentication.Name, Checksum: authentication.UpChecksum, UpSQL: authentication.UpSQL, DownSQL: authentication.DownSQL, schemaTables: authentication.Tables, schemaAdoptionSafe: true},
		{Version: themeStudio.Version, Name: themeStudio.Name, Checksum: themeStudio.UpChecksum, UpSQL: themeStudio.UpSQL, DownSQL: themeStudio.DownSQL, schemaTables: themeStudio.Tables, schemaAdoptionSafe: true},
		{Version: publication.Version, Name: publication.Name, Checksum: publication.UpChecksum, UpSQL: publication.UpSQL, DownSQL: publication.DownSQL, schemaTables: publication.Tables, schemaAdoptionSafe: true},
		{Version: business.Version, Name: business.Name, Checksum: business.UpChecksum, UpSQL: business.UpSQL, DownSQL: business.DownSQL, schemaTables: business.Tables, schemaAdoptionSafe: true},
		{Version: management.Version, Name: management.Name, Checksum: management.UpChecksum, UpSQL: management.UpSQL, DownSQL: management.DownSQL, schemaTables: management.Tables, schemaAdoptionSafe: true},
		{Version: appearance.Version, Name: appearance.Name, Checksum: appearance.UpChecksum, UpSQL: appearance.UpSQL, DownSQL: appearance.DownSQL, schemaTables: appearance.Tables, schemaAdoptionSafe: true},
		{Version: studio.Version, Name: studio.Name, Checksum: studio.UpChecksum, UpSQL: studio.UpSQL, DownSQL: studio.DownSQL, schemaTables: studio.Tables, schemaAdoptionSafe: true},
		{Version: revisions.Version, Name: revisions.Name, Checksum: revisions.UpChecksum, UpSQL: revisions.UpSQL, DownSQL: revisions.DownSQL, schemaTables: revisions.Tables, schemaAdoptionSafe: true},
	}
}

func checksum(value string) string {
	sum := sha256.Sum256([]byte(value))
	return hex.EncodeToString(sum[:])
}

func emptyChecksum() string { return checksum("") }

// Status 返回严格按 catalog 排序的状态，并在任何台账摘要漂移时整体失败。
func (r *MigrationRunner) Status(ctx context.Context) (statuses []MigrationStatus, err error) {
	catalog, err := r.validCatalog()
	if err != nil {
		return nil, err
	}
	err = r.withLock(ctx, func(conn migrationConnection) error {
		applied, loadErr := bootstrapAndLoad(ctx, conn)
		if loadErr != nil {
			return loadErr
		}
		if validateErr := validateAppliedChecksums(catalog, applied, true); validateErr != nil {
			return validateErr
		}
		statuses = make([]MigrationStatus, 0, len(catalog))
		for _, migration := range catalog {
			status := MigrationStatus{Version: migration.Version, Name: migration.Name, Checksum: migration.Checksum, DownChecksum: checksum(migration.DownSQL)}
			if row, ok := applied[migration.Version]; ok {
				appliedAt := row.AppliedAt
				status.Applied, status.ChecksumMatch, status.AppliedAt, status.ExecutionMS = true, true, &appliedAt, row.ExecutionMS
			}
			statuses = append(statuses, status)
		}
		return nil
	})
	return statuses, err
}

// Verify 只读验收到目标版本为止的完整台账与最终表结构。后续迁移可能重新定义表，
// 每张表只检查截至目标版本最新的契约，避免遗漏早期表或使用已经过时的结构。
func (r *MigrationRunner) Verify(ctx context.Context, target string) error {
	catalog, err := r.validCatalog()
	if err != nil {
		return err
	}
	if !containsVersion(catalog, target) {
		return fmt.Errorf("%w: %q", ErrUnknownMigrationTarget, target)
	}
	return r.withLock(ctx, func(conn migrationConnection) error {
		applied, err := loadAppliedLedger(ctx, conn)
		if err != nil {
			return err
		}
		if err := validateAppliedChecksums(catalog, applied, true); err != nil {
			return err
		}
		var required []generator.SchemaTable
		positions := make(map[string]int)
		for _, migration := range catalog {
			if migration.Version > target {
				break
			}
			if _, ok := applied[migration.Version]; !ok {
				return fmt.Errorf("%w: %s", ErrMigrationTargetNotApplied, migration.Version)
			}
			for _, table := range migration.schemaTables {
				if i, exists := positions[table.Name]; exists {
					required[i] = table
					continue
				}
				positions[table.Name] = len(required)
				required = append(required, table)
			}
		}
		return verifyMigrationSchema(ctx, conn, target, required)
	})
}

// Up 将数据库推进到 target（包含 target）。每段 DDL 完整 Exec 成功后才写台账。
// MySQL DDL 会隐式提交，因此这里明确不宣称跨文件原子性；失败后可由 status 定位边界。
func (r *MigrationRunner) Up(ctx context.Context, target string) error {
	catalog, err := r.validCatalog()
	if err != nil {
		return err
	}
	return r.withLock(ctx, func(conn migrationConnection) error {
		if !containsVersion(catalog, target) {
			return fmt.Errorf("%w: %q", ErrUnknownMigrationTarget, target)
		}
		applied, err := bootstrapAndLoad(ctx, conn)
		if err != nil {
			return err
		}
		if err := validateAppliedChecksums(catalog, applied, true); err != nil {
			return err
		}

		for _, migration := range catalog {
			if migration.Version > target {
				break
			}
			if _, ok := applied[migration.Version]; ok {
				continue
			}
			if migration.Version == "001" {
				adopt, inspectErr := inspectBaseline(ctx, conn, migration)
				if inspectErr != nil {
					return inspectErr
				}
				if !adopt {
					if err := executeUp(ctx, conn, r.clock(), migration); err != nil {
						return err
					}
					continue
				}
				if err := insertLedger(ctx, conn, r.clock(), migration, 0); err != nil {
					return fmt.Errorf("adopt migration %s: %w", migration.Version, err)
				}
				continue
			}
			presence, inspectErr := inspectPendingMigrationSchema(ctx, conn, catalog, migration)
			if inspectErr != nil {
				return inspectErr
			}
			switch presence {
			case pendingMigrationSchemaMissing:
				if err := executeUp(ctx, conn, r.clock(), migration); err != nil {
					return err
				}
			case pendingMigrationSchemaOwned:
				if !migration.schemaAdoptionSafe {
					return fmt.Errorf("migration %s schema is complete but its data side effects cannot be proven; use the documented migration recovery procedure: %w", migration.Version, ErrMigrationSchemaMismatch)
				}
				if err := insertLedger(ctx, conn, r.clock(), migration, 0); err != nil {
					return fmt.Errorf("adopt fully applied migration %s: %w", migration.Version, err)
				}
			}
		}
		return nil
	})
}

// Down 回滚所有高于 target 的版本。001 是最低合法 target，runner 永不删除 baseline 或台账。
// 002 的规范 DownSQL 已在末尾删除自身台账行，因此 runner 只查询确认，不重复 DELETE。
func (r *MigrationRunner) Down(ctx context.Context, target string) error {
	catalog, err := r.validCatalog()
	if err != nil {
		return err
	}
	return r.withLock(ctx, func(conn migrationConnection) error {
		if !containsVersion(catalog, target) {
			return fmt.Errorf("%w: %q", ErrUnknownMigrationTarget, target)
		}
		applied, err := bootstrapAndLoad(ctx, conn)
		if err != nil {
			return err
		}
		if err := validateAppliedChecksums(catalog, applied, true); err != nil {
			return err
		}
		for i := len(catalog) - 1; i >= 0; i-- {
			migration := catalog[i]
			if migration.Version <= target {
				continue
			}
			if _, ok := applied[migration.Version]; !ok {
				continue
			}
			if strings.TrimSpace(migration.DownSQL) == "" {
				return fmt.Errorf("migration %s has no down SQL", migration.Version)
			}
			if _, err := conn.ExecContext(ctx, migration.DownSQL); err != nil {
				return fmt.Errorf("down migration %s (%s): %w", migration.Version, migration.Name, err)
			}
			var remaining int
			if err := conn.QueryRowContext(ctx, "SELECT COUNT(*) FROM yk_schema_migrations WHERE version = ?", migration.Version).Scan(&remaining); err != nil {
				return fmt.Errorf("confirm migration %s ledger deletion: %w", migration.Version, err)
			}
			if remaining != 0 {
				return fmt.Errorf("confirm migration %s ledger deletion: row still exists", migration.Version)
			}
		}
		return nil
	})
}

func (r *MigrationRunner) validCatalog() ([]Migration, error) {
	if r == nil || r.DB == nil {
		return nil, fmt.Errorf("%w: database is required", ErrInvalidMigrationRunner)
	}
	if len(r.Migrations) == 0 {
		return nil, fmt.Errorf("%w: at least one migration is required", ErrInvalidMigrationCatalog)
	}
	catalog := append([]Migration(nil), r.Migrations...)
	for i, migration := range catalog {
		if strings.TrimSpace(migration.Version) == "" || strings.TrimSpace(migration.Name) == "" || strings.TrimSpace(migration.Checksum) == "" || strings.TrimSpace(migration.UpSQL) == "" {
			return nil, fmt.Errorf("%w: migration at index %d has empty required fields", ErrInvalidMigrationCatalog, i)
		}
		if migration.Checksum != checksum(migration.UpSQL) {
			return nil, fmt.Errorf("%w: migration %s checksum does not match UpSQL", ErrInvalidMigrationCatalog, migration.Version)
		}
		if migration.schemaAdoptionSafe && (!schemaAdoptionVersionAllowed(migration.Version) || !schemaAdoptionSQLIsDDLOnly(migration.UpSQL) || len(migration.schemaTables) == 0) {
			return nil, fmt.Errorf("%w: migration %s schema adoption is enabled for SQL with data side effects or no schema contract", ErrInvalidMigrationCatalog, migration.Version)
		}
		if i > 0 && catalog[i-1].Version >= migration.Version {
			return nil, fmt.Errorf("%w: versions must be unique and strictly increasing near %s", ErrInvalidMigrationCatalog, migration.Version)
		}
	}
	return catalog, nil
}

func (r *MigrationRunner) clock() func() time.Time {
	if r.Now != nil {
		return r.Now
	}
	return time.Now
}

func (r *MigrationRunner) withLock(ctx context.Context, operation func(migrationConnection) error) (err error) {
	if err := ctx.Err(); err != nil {
		return err
	}
	conn, err := r.connection(ctx)
	if err != nil {
		return fmt.Errorf("reserve migration connection: %w", err)
	}
	defer conn.Close()
	var acquired sql.NullInt64
	if err := conn.QueryRowContext(ctx, "SELECT GET_LOCK(?, ?)", migrationLockName, 10).Scan(&acquired); err != nil {
		return fmt.Errorf("%w: acquire advisory lock: %w", ErrMigrationLockUnavailable, err)
	}
	if !acquired.Valid || acquired.Int64 != 1 {
		return fmt.Errorf("%w: GET_LOCK returned %v", ErrMigrationLockUnavailable, acquired)
	}
	defer func() {
		// 请求 context 可能已取消；WithoutCancel 保留诊断 value、移除取消/旧 deadline，
		// 再施加独立的 5 秒上限，保证同一连接归还前尝试释放且不会无限挂起。
		releaseCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		var released sql.NullInt64
		releaseErr := conn.QueryRowContext(releaseCtx, "SELECT RELEASE_LOCK(?)", migrationLockName).Scan(&released)
		if releaseErr == nil && (!released.Valid || released.Int64 != 1) {
			releaseErr = fmt.Errorf("RELEASE_LOCK returned %v", released)
		}
		if releaseErr != nil {
			wrapped := fmt.Errorf("release migration advisory lock: %w", releaseErr)
			if err != nil {
				err = errors.Join(err, wrapped)
			} else {
				err = wrapped
			}
		}
	}()
	return operation(conn)
}

func (r *MigrationRunner) connection(ctx context.Context) (migrationConnection, error) {
	if r.acquireConnection != nil {
		return r.acquireConnection(ctx)
	}
	conn, err := r.DB.Conn(ctx)
	if err != nil {
		return nil, err
	}
	return sqlMigrationConnection{conn: conn}, nil
}

func bootstrapAndLoad(ctx context.Context, conn migrationConnection) (map[string]appliedMigration, error) {
	if _, err := conn.ExecContext(ctx, generator.MigrationInfrastructureSQL()); err != nil {
		return nil, fmt.Errorf("create migration ledger: %w", err)
	}
	return loadAppliedLedger(ctx, conn)
}

// loadAppliedLedger is deliberately query-only. Startup verification uses it
// instead of bootstrapAndLoad so enabling Builder persistence cannot create
// even migration infrastructure as a side effect.
func loadAppliedLedger(ctx context.Context, conn migrationConnection) (map[string]appliedMigration, error) {
	rows, err := conn.QueryContext(ctx, "SELECT version, name, checksum, down_checksum, applied_at, execution_ms FROM yk_schema_migrations ORDER BY version")
	if err != nil {
		return nil, fmt.Errorf("query migration ledger: %w", err)
	}
	defer rows.Close()
	applied := map[string]appliedMigration{}
	for rows.Next() {
		var row appliedMigration
		if err := rows.Scan(&row.Version, &row.Name, &row.Checksum, &row.DownChecksum, &row.AppliedAt, &row.ExecutionMS); err != nil {
			return nil, fmt.Errorf("scan migration ledger: %w", err)
		}
		applied[row.Version] = row
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate migration ledger: %w", err)
	}
	return applied, nil
}

func validateAppliedChecksums(catalog []Migration, applied map[string]appliedMigration, includeDown bool) error {
	known := make(map[string]Migration, len(catalog))
	for _, migration := range catalog {
		known[migration.Version] = migration
	}
	for version, row := range applied {
		migration, ok := known[version]
		if !ok {
			return fmt.Errorf("%w: applied version %s is not in catalog", ErrMigrationChecksumMismatch, version)
		}
		if row.Name != migration.Name || row.Checksum != migration.Checksum || (includeDown && row.DownChecksum != checksum(migration.DownSQL)) {
			return fmt.Errorf("%w: applied migration %s metadata differs from catalog", ErrMigrationChecksumMismatch, version)
		}
	}
	return nil
}

// inspectBaseline 将 information_schema 限定到 SELECT DATABASE() 返回的当前 schema。
// 只有 0 张已知表可新建、或全部表全部明确列且类型/可空性匹配时可接管；任何部分状态均拒绝自动补列。
// 用户自建的额外表和额外列不属于 001 required contract，允许保留，避免安全接管破坏客户扩展。
func inspectBaseline(ctx context.Context, conn migrationConnection, migration Migration) (bool, error) {
	actual, err := inspectMigrationSchema(ctx, conn, migration.schemaTables)
	if err != nil {
		return false, fmt.Errorf("inspect baseline schema: %w", err)
	}
	present := 0
	for _, table := range migration.schemaTables {
		if _, ok := actual[table.Name]; ok {
			present++
		}
	}
	if present == 0 {
		return false, nil
	}
	if present != len(migration.schemaTables) {
		return false, fmt.Errorf("%w: found %d of %d baseline tables", ErrBaselineSchemaIncomplete, present, len(migration.schemaTables))
	}
	if err := compareMigrationSchema(migration.Version, migration.schemaTables, actual); err != nil {
		return false, fmt.Errorf("%w: %v", ErrBaselineSchemaIncomplete, err)
	}
	return true, nil
}

type pendingMigrationSchemaState uint8

const (
	pendingMigrationSchemaMissing pendingMigrationSchemaState = iota
	pendingMigrationSchemaOwned
)

// inspectPendingMigrationSchema 在执行非 001 UpSQL 前只读检查该版本 owned
// objects。全缺失才允许正常执行；全存在且逐项 canonical 才可能补 ledger；混合状态
// 一律在 DDL/DML 前拒绝，避免重放非幂等 ALTER 进一步扩大部分提交。
func inspectPendingMigrationSchema(ctx context.Context, conn migrationConnection, catalog []Migration, migration Migration) (pendingMigrationSchemaState, error) {
	if len(migration.schemaTables) == 0 {
		return pendingMigrationSchemaMissing, nil
	}
	actual, err := inspectMigrationSchema(ctx, conn, migration.schemaTables)
	if err != nil {
		return 0, fmt.Errorf("inspect pending migration %s schema: %w", migration.Version, err)
	}
	states, err := migrationRecoveryObjectStates(catalog, migration, actual)
	if err != nil {
		return 0, err
	}
	owned, missing := 0, 0
	for _, state := range states {
		switch state.State {
		case MigrationRecoveryObjectOwned:
			owned++
		case MigrationRecoveryObjectMissing:
			missing++
		default:
			return 0, fmt.Errorf("%w: migration %s returned an invalid schema object state", ErrMigrationSchemaMismatch, migration.Version)
		}
	}
	if owned > 0 && missing > 0 {
		return 0, fmt.Errorf("migration %s has mixed owned and missing schema objects; do not replay UpSQL, inspect recovery-plan and use the documented migration recovery procedure: %w", migration.Version, ErrMigrationSchemaMismatch)
	}
	if owned == 0 {
		return pendingMigrationSchemaMissing, nil
	}
	if err := compareMigrationSchema(migration.Version, migration.schemaTables, actual); err != nil {
		return 0, err
	}
	return pendingMigrationSchemaOwned, nil
}

func executeUp(ctx context.Context, conn migrationConnection, now func() time.Time, migration Migration) error {
	started := now()
	if _, err := conn.ExecContext(ctx, migration.UpSQL); err != nil {
		return fmt.Errorf("up migration %s (%s): %w", migration.Version, migration.Name, err)
	}
	if len(migration.schemaTables) > 0 {
		if err := verifyMigrationSchema(ctx, conn, migration.Version, migration.schemaTables); err != nil {
			return fmt.Errorf("verify migration %s after DDL; MySQL DDL may already be committed: manually repair or remove unrecorded residual objects before retry: %w", migration.Version, err)
		}
	}
	finished := now()
	executionMS := finished.Sub(started).Milliseconds()
	if executionMS < 0 {
		executionMS = 0
	}
	if err := insertLedger(ctx, conn, now, migration, executionMS); err != nil {
		return fmt.Errorf("record migration %s after DDL success: %w", migration.Version, err)
	}
	return nil
}

func insertLedger(ctx context.Context, conn migrationConnection, now func() time.Time, migration Migration, executionMS int64) error {
	if executionMS < 0 {
		executionMS = 0
	}
	_, err := conn.ExecContext(ctx, "INSERT INTO yk_schema_migrations (version, name, checksum, down_checksum, applied_at, execution_ms) VALUES (?, ?, ?, ?, ?, ?)", migration.Version, migration.Name, migration.Checksum, checksum(migration.DownSQL), now().UTC(), executionMS)
	return err
}

func containsVersion(catalog []Migration, target string) bool {
	i := sort.Search(len(catalog), func(i int) bool { return catalog[i].Version >= target })
	return i < len(catalog) && catalog[i].Version == target
}
