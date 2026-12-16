package builderapp

import (
	"context"
	"time"

	"yk-web-generator/backend/internal/builder"
)

// LockMode 是仓储读取的严格锁意图。适配器必须拒绝未知值，不能把它直接拼接为 SQL。
type LockMode uint8

const (
	LockNone LockMode = iota
	LockUpdate
)

func (mode LockMode) Valid() bool { return mode == LockNone || mode == LockUpdate }

// Store 是一个读取视图或单个事务内部的 Builder 仓储。所有返回记录必须由调用方
// 独立拥有。GetTemplateVersion 返回的 StoredTemplateVersion.Template 必须是与版本
// 同一一致性快照连接读取的完整模板元数据。由 Transactions 回调获得的 Store 仅在
// 回调期间有效，不得保存、异步使用或从回调中逃逸；LockUpdate 只允许用于事务 Store。
type Store interface {
	GetProject(context.Context, string, LockMode) (StoredProject, error)
	CreateProject(context.Context, StoredProject) error
	GetDocument(context.Context, string, LockMode) (StoredDocument, error)
	CreateDocument(context.Context, StoredDocument) error
	SaveDocument(context.Context, StoredDocument, SaveSet) error
	ReserveReceipt(context.Context, ReceiptReservation) (ReceiptReservationResult, error)
	LockReceipt(context.Context, string, string) (CommandReceipt, error)
	CompleteReceipt(context.Context, CommandReceipt) error
	ReserveCreationReceipt(context.Context, CreationReceiptReservation) (CreationReceiptReservationResult, error)
	LockCreationReceipt(context.Context, string, string, string) (CreationReceipt, error)
	CompleteCreationReceipt(context.Context, CreationReceipt) error
	CreateVersion(context.Context, StoredVersion) error
	ListVersions(context.Context, string, PageRequest) ([]VersionSummary, error)
	GetVersion(context.Context, string, string) (StoredVersion, error)
	GetPublication(context.Context, string) (Publication, error)
	// SetPublication 仅在已锁定所属文档的事务内更新公开版本，不改变草稿或历史快照。
	SetPublication(context.Context, string, VersionSummary) error
	GetLatestVersionSummary(context.Context, string) (VersionSummary, error)
	GetVersionByChecksum(context.Context, string, string) (StoredVersion, error)
	CreateTemplateVersion(context.Context, StoredTemplate, StoredTemplateVersion) error
	ListTemplates(context.Context, TemplateFilter) ([]TemplateSummary, error)
	GetTemplateVersion(context.Context, string, *uint64) (StoredTemplateVersion, error)
	GetTemplateVersionForUpdate(context.Context, string, *uint64) (StoredTemplateVersion, error)
	GetTemplateVersionByChecksum(context.Context, string, string) (StoredTemplateVersion, error)
	GetPackageAsset(context.Context, string) (PackageAssetRecord, error)
	CreatePackageAsset(context.Context, PackageAssetRecord) error
	DeleteExpiredReceipts(context.Context, int) (int, error)
}

// ReadStore is the non-transactional, capability-limited read port. It exposes
// neither LockMode nor any mutation/lease method, so callers cannot request a
// write lock or persist data through a read-only dependency by mistake.
type ReadStore interface {
	ListSiteProjects(context.Context, string, PageRequest) ([]SiteProject, error)
	GetProject(context.Context, string) (StoredProject, error)
	GetDocumentProject(context.Context, string) (DocumentProjectAccess, error)
	GetDocument(context.Context, string) (StoredDocument, error)
	ListVersions(context.Context, string, PageRequest) ([]VersionSummary, error)
	GetVersion(context.Context, string, string) (StoredVersion, error)
	GetPublication(context.Context, string) (Publication, error)
	ListTemplates(context.Context, TemplateFilter) ([]TemplateSummary, error)
	GetTemplateVersion(context.Context, string, *uint64) (StoredTemplateVersion, error)
}

// Transactions 划定应用用例的原子边界。WithinTransaction 必须只把同一底层事务的
// Store 交给同步回调：回调返回错误即回滚，成功才提交，Store 不得逃逸。ReadStore
// 仅用于无需写锁的一致读取，不得接受 LockUpdate。
type Transactions interface {
	WithinTransaction(context.Context, func(Store) error) error
	ReadStore() ReadStore
}

// Clock 返回当前时间。应用在写入 DATETIME(6) 或生成可重放响应的领域边界统一规范化为
// UTC 微秒精度，避免数据库截断造成首次响应与持久化重放不一致；测试实现可返回固定时间。
type Clock interface{ Now() time.Time }

// IDGenerator 为业务用途生成不可预测且全局唯一的 ID。prefix 是受信任的用途前缀
// （例如 bdoc_、bver_、btpl_、brec_），生成源不可用时返回错误而不是降级为弱随机数。
type IDGenerator interface {
	NewID(prefix string) (string, error)
}

// RegistryProvider 按模板包的精确版本返回独立拥有的注册表。每次成功调用都必须返回新的
// *builder.Registry；调用方注册额外描述符不能影响未来调用。未知包返回
// ErrTemplatePackageUnsupported，具体包装配不属于应用边界。
type RegistryProvider interface {
	RegistryFor(templatePackageID, templatePackageVersion string) (*builder.Registry, error)
}

// MigrationRegistryProvider is an optional capability for template packages
// that own historical raw-schema migrations. Each successful call must return
// an independently owned registry. Current-schema snapshots do not require it.
type MigrationRegistryProvider interface {
	MigrationRegistryFor(templatePackageID string) (*builder.MigrationRegistry, error)
}

// TemplateCustomizationProvider is an optional package capability. Builderapp
// knows neither package IDs nor preset/theme catalogs; package assembly injects
// the exact strategy for an exact package version.
type TemplateCustomizationProvider interface {
	CustomizationFor(templatePackageID, templatePackageVersion string) (builder.TemplateCustomizationStrategy, error)
}

// AuditEvent 是不含请求、令牌或传输头的应用审计事实。Metadata 仅保存非敏感、
// 可稳定序列化的诊断标签，并在跨层传递时复制。
type AuditEvent struct {
	ActorID    string
	Action     string
	TargetID   string
	Outcome    AuditOutcome
	OccurredAt time.Time
	Metadata   map[string]string
}

type AuditOutcome string

const (
	AuditOutcomeSuccess  AuditOutcome = "success"
	AuditOutcomeRejected AuditOutcome = "rejected"
	AuditOutcomeFailed   AuditOutcome = "failed"
)

func (event AuditEvent) Clone() AuditEvent {
	if event.Metadata == nil {
		return event
	}
	original := event.Metadata
	event.Metadata = make(map[string]string, len(original))
	for key, value := range original {
		event.Metadata[key] = value
	}
	return event
}

// AuditSink 接收已经完成业务校验的审计事件。Phase 2 在业务提交后以 best-effort
// 方式投递：实现应显式返回失败，由应用边界记录脱敏告警，但不能把已经提交的业务
// 结果反转成失败响应。需要保证投递时应演进为与业务写同事务的 outbox。
type AuditSink interface {
	Record(context.Context, AuditEvent) error
}
