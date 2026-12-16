package builderapp

import (
	"encoding/json"
	"time"

	"yk-web-generator/backend/internal/builder"
)

// Actor 是经过上游认证后交给应用层的主体，不包含 Bearer token、cookie 或 session。
// permission 集合私有保存，必须通过 NewActor 创建，防止调用方修改切片后提升权限。
type Actor struct {
	ID          string
	permissions map[string]struct{}
}

func NewActor(id string, permissions []string) Actor {
	actor := Actor{ID: id, permissions: make(map[string]struct{}, len(permissions))}
	for _, permission := range permissions {
		if permission != "" {
			actor.permissions[permission] = struct{}{}
		}
	}
	return actor
}

func (a Actor) HasPermission(permission string) bool {
	_, ok := a.permissions[permission]
	return ok
}

func (a Actor) Clone() Actor {
	permissions := make([]string, 0, len(a.permissions))
	for permission := range a.permissions {
		permissions = append(permissions, permission)
	}
	return NewActor(a.ID, permissions)
}

// StoredProject 是 Builder 克隆与所有权校验所需的最小旧项目投影。CreatedBy 是
// Phase 2 的所有者边界；三个 JSON 字段用于创建项目，内容必须由调用方独立拥有。
type StoredProject struct {
	ID            string
	Name          string
	Description   string
	StackJSON     json.RawMessage
	FeaturesJSON  json.RawMessage
	VariablesJSON json.RawMessage
	Status        string
	CreatedBy     string
	CreatedAt     time.Time
	UpdatedAt     time.Time
}

func (p StoredProject) Clone() StoredProject {
	p.StackJSON = cloneBytes(p.StackJSON)
	p.FeaturesJSON = cloneBytes(p.FeaturesJSON)
	p.VariablesJSON = cloneBytes(p.VariablesJSON)
	return p
}

type DocumentStatus string

// 文档状态只表达草稿可编辑性；发布历史由 StoredVersion 独立保存，不能把版本状态
// 混入当前文档行。
const (
	DocumentDraft    DocumentStatus = "draft"
	DocumentArchived DocumentStatus = "archived"
)

func (status DocumentStatus) Valid() bool {
	return status == DocumentDraft || status == DocumentArchived
}

// PageRevision 是按稳定 PageID 定位的页面乐观锁版本。revision 不写入
// builder.Page JSON，而由页面表单独维护。
type PageRevision struct {
	PageID   string
	Revision uint64
}

// StoredDocument 是仓储与应用服务交换的完整聚合。Revision 是权威存储值，
// Document.Revision 是经安全转换后的 JSON/领域镜像；PageRevisions 的 key 必须是 PageID。
type StoredDocument struct {
	Document                    builder.Document
	Revision                    uint64
	Status                      DocumentStatus
	SourceTemplateID            string
	SourceTemplateVersionNumber *uint64
	PageRevisions               map[string]uint64
	CreatedBy                   string
	UpdatedBy                   string
	CreatedAt                   time.Time
	UpdatedAt                   time.Time
}

// DocumentProjectAccess is the lightweight authorization projection read
// before decoding the Builder aggregate JSON. It intentionally carries no
// document or project payload fields that could fail domain validation.
type DocumentProjectAccess struct {
	ProjectName      string
	DocumentID       string
	ProjectID        string
	ProjectCreatedBy string
}

func (d StoredDocument) Clone() (StoredDocument, error) {
	document, err := cloneBuilderDocument(d.Document)
	if err != nil {
		return StoredDocument{}, err
	}
	d.Document = document
	d.SourceTemplateVersionNumber = cloneUint64Pointer(d.SourceTemplateVersionNumber)
	d.PageRevisions = cloneRevisionMap(d.PageRevisions)
	return d, nil
}

// CommandBatch 是规范化后的写命令输入。Fingerprint 基于除幂等键之外的稳定字段；
// BasePageRevision 仅用于页面作用域，Commands 必须在进入异步或事务边界前复制。
type CommandBatch struct {
	DocumentID         string
	BaseRevision       uint64
	PageID             string
	BasePageRevision   *uint64
	ClientSessionID    string
	IdempotencyKey     string
	RequestFingerprint string
	Commands           []builder.Command
}

func (b CommandBatch) Clone() (CommandBatch, error) {
	b.BasePageRevision = cloneUint64Pointer(b.BasePageRevision)
	commands, err := builder.CloneCommands(b.Commands)
	if err != nil {
		return CommandBatch{}, invalidCloneError(err)
	}
	b.Commands = commands
	return b, nil
}

// ResponseOutcome 是规范响应的应用级结果类别，不等同于 HTTP 状态码。
type ResponseOutcome string

const (
	ResponseSucceeded ResponseOutcome = "succeeded"
	ResponseRejected  ResponseOutcome = "rejected"
	ResponseFailed    ResponseOutcome = "failed"
)

func (outcome ResponseOutcome) Valid() bool {
	return outcome == ResponseSucceeded || outcome == ResponseRejected || outcome == ResponseFailed
}

// ResponseRecord 保存幂等重放所需、但不依赖 HTTP 的规范响应。Outcome 与 ErrorCode
// 由传输层映射为协议状态；ETag 是聚合版本标识；JSON 是已规范编码、可按原字节重放
// 的响应体。成功时 ErrorCode 为空，拒绝/失败时保存 Code(err) 的稳定值。
type ResponseRecord struct {
	Outcome   ResponseOutcome
	ErrorCode string
	ETag      string
	JSON      json.RawMessage
}

func (r ResponseRecord) Clone() ResponseRecord {
	r.JSON = cloneBytes(r.JSON)
	return r
}

// CommandBatchResult 是命令完成后的独立聚合快照。Replay 表示内容来自已完成回执，
// 调用方仍必须得到自有 Document、PageRevisions 和 Response 字节。
type CommandBatchResult struct {
	Document      builder.Document
	Revision      uint64
	PageRevisions map[string]uint64
	Replay        bool
	Response      ResponseRecord
}

func (r CommandBatchResult) Clone() (CommandBatchResult, error) {
	document, err := cloneBuilderDocument(r.Document)
	if err != nil {
		return CommandBatchResult{}, err
	}
	r.Document = document
	r.PageRevisions = cloneRevisionMap(r.PageRevisions)
	r.Response = r.Response.Clone()
	return r, nil
}

// VersionSummary 是列表用的轻量不可变版本元数据，刻意不携带 DocumentJSON，避免
// 分页查询意外加载和复制大快照。
type VersionSummary struct {
	ID             string
	DocumentID     string
	VersionNumber  uint64
	SourceRevision uint64
	SchemaVersion  int
	Label          string
	Description    string
	ContentSHA256  string
	CreatedBy      string
	CreatedAt      time.Time
}

// StoredVersion 是不可变完整快照。DocumentJSON 是规范字节，仓储与调用方都不得
// 原地修改；读取后使用 Clone 再交给其他层。
type StoredVersion struct {
	VersionSummary
	DocumentJSON json.RawMessage
}

func (v StoredVersion) Clone() StoredVersion {
	v.DocumentJSON = cloneBytes(v.DocumentJSON)
	return v
}

// TemplateKind 区分平台治理的官方模板与单一所有者的个人模板。
type TemplateKind string

// TemplateStatus 表达模板目录生命周期，不改变已创建版本的不可变性。
type TemplateStatus string

const (
	TemplateOfficial  TemplateKind   = "official"
	TemplatePersonal  TemplateKind   = "personal"
	TemplateDraft     TemplateStatus = "draft"
	TemplatePublished TemplateStatus = "published"
	TemplateArchived  TemplateStatus = "archived"
)

func (kind TemplateKind) Valid() bool {
	return kind == TemplateOfficial || kind == TemplatePersonal
}

func (status TemplateStatus) Valid() bool {
	return status == TemplateDraft || status == TemplatePublished || status == TemplateArchived
}

// TemplateSummary 是模板目录记录。OwnerID 仅在 personal 类型下有值；当前版本指针
// 为空表示尚无可克隆版本。
type TemplateSummary struct {
	ID                     string
	TemplatePackageID      string
	TemplatePackageVersion string
	OwnerID                string
	Kind                   TemplateKind
	Name                   string
	Slug                   string
	Description            string
	Status                 TemplateStatus
	CurrentVersionNumber   *uint64
	CreatedAt              time.Time
	UpdatedAt              time.Time
}

// StoredTemplate 是创建模板版本时同步写入的模板主记录。嵌入 summary 可保证列表与
// 单条写入使用同一字段语义。
type StoredTemplate struct {
	TemplateSummary
}

func (t StoredTemplate) Clone() StoredTemplate {
	t.CurrentVersionNumber = cloneUint64Pointer(t.CurrentVersionNumber)
	return t
}

// StoredTemplateVersion 是模板的不可变规范快照。Template 是读取版本时与模板目录
// 同一查询连接得到的完整元数据快照，必须与该版本所属模板保持一致；DocumentJSON
// 与 checksum 创建后不得更新，Clone 确保调用方不能修改仓储缓存内容。
type StoredTemplateVersion struct {
	Template               TemplateSummary
	ID                     string
	TemplateID             string
	TemplatePackageVersion string
	VersionNumber          uint64
	SchemaVersion          int
	DocumentJSON           json.RawMessage
	ContentSHA256          string
	ReleaseNotes           string
	CreatedBy              string
	CreatedAt              time.Time
}

func (v StoredTemplateVersion) Clone() StoredTemplateVersion {
	v.Template.CurrentVersionNumber = cloneUint64Pointer(v.Template.CurrentVersionNumber)
	v.DocumentJSON = cloneBytes(v.DocumentJSON)
	return v
}

// TemplateFilter 是应用语义过滤器；空字段表示不过滤。Page 控制稳定分页，
// 不允许仓储自行采用不同默认值。
type TemplateFilter struct {
	OwnerID                  string
	Kind                     TemplateKind
	Status                   TemplateStatus
	TemplatePackageID        string
	Page                     PageRequest
	VisibilityOwnerID        string
	PublishedOfficialOrOwner bool
	VisibilityAll            bool
}

// AssetReference 是 Builder 聚合到媒体资产的权威引用。Phase 2 的文档级引用将
// PageID、NodeID、PropertyPath 留空；未来细化作用域时仍复用同一记录。
type AssetReference struct {
	ID           string
	DocumentID   string
	AssetID      string
	PageID       string
	NodeID       string
	PropertyPath string
	CreatedAt    time.Time
}

// PackageAssetRecord is an immutable, package-owned media asset registration.
// Package synchronization may insert a missing record, but must never update or
// delete it: changing bytes, identity, metadata, or storage location requires a
// new stable asset ID and object key.
type PackageAssetRecord struct {
	ID              string
	OwnerID         string
	Kind            string
	MIMEType        string
	ByteSize        int64
	StorageProvider string
	ObjectKey       string
	SHA256          string
	Width           *uint32
	Height          *uint32
	MetadataJSON    json.RawMessage
	Status          string
	CreatedAt       time.Time
	UpdatedAt       time.Time
}

func (record PackageAssetRecord) Clone() PackageAssetRecord {
	record.Width = cloneUint32Pointer(record.Width)
	record.Height = cloneUint32Pointer(record.Height)
	record.MetadataJSON = cloneBytes(record.MetadataJSON)
	return record
}

func cloneUint32Pointer(value *uint32) *uint32 {
	if value == nil {
		return nil
	}
	copy := *value
	return &copy
}

// ReceiptStatus 是幂等回执状态机：processing 可被租约接管，completed/failed 为终态。
type ReceiptStatus string

const (
	ReceiptProcessing ReceiptStatus = "processing"
	ReceiptCompleted  ReceiptStatus = "completed"
	ReceiptFailed     ReceiptStatus = "failed"
)

func (status ReceiptStatus) Valid() bool {
	return status == ReceiptProcessing || status == ReceiptCompleted || status == ReceiptFailed
}

// CreationReceiptReservation 是创建型操作的短事务租约请求。模板克隆使用固定
// operation_scope=template_clone；模板身份属于请求指纹而不是幂等命名空间。
type CreationReceiptReservation struct {
	ID                  string
	ActorID             string
	OperationScope      string
	IdempotencyKey      string
	RequestFingerprint  string
	ProcessingToken     string
	ProcessingLease     time.Duration
	Retention           time.Duration
	ProcessingExpiresAt time.Time
	ExpiresAt           time.Time
}

// CreationReceipt 保存创建操作的租约和可确定重放终态。ResponseJSON 由应用层按
// HTTP 成功 DTO 的规范字段编码，仓储不得重编码或修改其字节。
type CreationReceipt struct {
	CreationReceiptReservation
	Status       ReceiptStatus
	ProjectID    string
	DocumentID   string
	ResponseJSON json.RawMessage
	ErrorCode    string
	CompletedAt  *time.Time
}

func (r CreationReceipt) Clone() CreationReceipt {
	r.ResponseJSON = cloneBytes(r.ResponseJSON)
	r.CompletedAt = cloneTimePointer(r.CompletedAt)
	return r
}

type CreationReceiptReservationResult struct {
	Disposition ReceiptReservationDisposition
	Receipt     CreationReceipt
}

func (r CreationReceiptReservationResult) Clone() CreationReceiptReservationResult {
	r.Receipt = r.Receipt.Clone()
	return r
}

// ReceiptReservation 描述第一次短事务的原子租约请求。ProcessingExpiresAt 和
// ExpiresAt 都是 UTC 绝对时间；RequestJSON 必须是计算 RequestFingerprint 的规范字节。
type ReceiptReservation struct {
	ID                  string
	DocumentID          string
	IdempotencyKey      string
	RequestFingerprint  string
	BaseRevision        uint64
	PageID              string
	BasePageRevision    *uint64
	ClientSessionID     string
	ProcessingToken     string
	ProcessingExpiresAt time.Time
	RequestJSON         json.RawMessage
	ExpiresAt           time.Time
	CreatedAt           time.Time
}

func (r ReceiptReservation) Clone() ReceiptReservation {
	r.BasePageRevision = cloneUint64Pointer(r.BasePageRevision)
	r.RequestJSON = cloneBytes(r.RequestJSON)
	return r
}

// ReceiptReservationDisposition 是预留事务的互斥结果，避免调用方组合多个 bool。
type ReceiptReservationDisposition string

const (
	ReceiptReserved ReceiptReservationDisposition = "reserved"
	ReceiptReplay   ReceiptReservationDisposition = "replay"
	ReceiptBusy     ReceiptReservationDisposition = "busy"
)

func (disposition ReceiptReservationDisposition) Valid() bool {
	return disposition == ReceiptReserved || disposition == ReceiptReplay || disposition == ReceiptBusy
}

// ReceiptReservationResult 明确区分取得租约、重放终态和有效租约占用，避免用多个
// bool 组合出非法状态。Receipt 始终是调用方独立拥有的快照。
type ReceiptReservationResult struct {
	Disposition ReceiptReservationDisposition
	Receipt     CommandReceipt
}

func (r ReceiptReservationResult) Clone() ReceiptReservationResult {
	r.Receipt = r.Receipt.Clone()
	return r
}

// CommandReceipt 覆盖回执表的业务状态。processing 状态必须持有 token 与租约截止；
// completed/failed 状态保存规范 ResponseJSON 和 CompletedAt。ResultPageRevision 仅为
// 历史诊断信息，页面删除不应删除回执。
type CommandReceipt struct {
	ID                  string
	DocumentID          string
	IdempotencyKey      string
	RequestFingerprint  string
	Status              ReceiptStatus
	BaseRevision        uint64
	ResultRevision      *uint64
	PageID              string
	BasePageRevision    *uint64
	ResultPageRevision  *uint64
	ClientSessionID     string
	ProcessingToken     string
	ProcessingExpiresAt *time.Time
	RequestJSON         json.RawMessage
	ResponseOutcome     ResponseOutcome
	ResponseErrorCode   string
	ResponseETag        string
	ResponseJSON        json.RawMessage
	ExpiresAt           time.Time
	CreatedAt           time.Time
	CompletedAt         *time.Time
}

func (r CommandReceipt) Clone() CommandReceipt {
	r.ResultRevision = cloneUint64Pointer(r.ResultRevision)
	r.BasePageRevision = cloneUint64Pointer(r.BasePageRevision)
	r.ResultPageRevision = cloneUint64Pointer(r.ResultPageRevision)
	r.ProcessingExpiresAt = cloneTimePointer(r.ProcessingExpiresAt)
	r.CompletedAt = cloneTimePointer(r.CompletedAt)
	r.RequestJSON = cloneBytes(r.RequestJSON)
	r.ResponseJSON = cloneBytes(r.ResponseJSON)
	return r
}

// PageRequest 采用不透明游标进行稳定分页。Limit 为调用方规范化后的实际页大小；
// 空 Cursor 表示第一页，仓储不能把游标解释为 HTTP query string。
type PageRequest struct {
	Limit  int
	Cursor string
}

// PageWriteMode 明确页面保存范围；零值不写页面，差量与全量替换不能同时出现。
type PageWriteMode uint8

const (
	PageWriteNone PageWriteMode = iota
	PageWriteChanged
	PageWriteReplaceAll
)

func (mode PageWriteMode) Valid() bool {
	return mode == PageWriteNone || mode == PageWriteChanged || mode == PageWriteReplaceAll
}

// SaveSet 描述一次 SaveDocument 的精确持久化意图。Global 控制文档全局列；Pages
// 使用显式枚举区分不写页面、差量页面和恢复时全量替换；ChangedPageIDs 只在差量模式
// 使用且按 PageID 去重；AssetReferences 是本次要替换的权威引用集合。
type SaveSet struct {
	Global          bool
	Pages           PageWriteMode
	ChangedPageIDs  []string
	AssetReferences []AssetReference
}

func (s SaveSet) Clone() SaveSet {
	s.ChangedPageIDs = cloneSlice(s.ChangedPageIDs)
	s.AssetReferences = cloneSlice(s.AssetReferences)
	return s
}
