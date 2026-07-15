// Package builderapp 定义 Builder 的应用层边界。该包只表达用例需要的记录、
// 业务错误和端口，不包含 HTTP、SQL 或具体数据库实现。
package builderapp

import (
	"encoding/json"
	"fmt"
	"reflect"
	"time"

	"yk-web-generator/backend/internal/builder"
)

// MaxJavaScriptSafeInteger 是 JSON 数字可被 JavaScript Number 精确表达的最大整数。
// 存储层虽使用 uint64，但任何写回 builder.Document.Revision 的值都必须先经过此边界。
const MaxJavaScriptSafeInteger uint64 = 9007199254740991

// BuilderRevision 把数据库 revision 转换为领域模型 int。转换前同时检查 JavaScript
// 安全整数和当前平台 int 上限，从而不依赖溢出后的实现行为。
func BuilderRevision(revision uint64) (int, error) {
	maxInt := uint64(^uint(0) >> 1)
	if revision > MaxJavaScriptSafeInteger || revision > maxInt {
		return 0, fmt.Errorf("convert storage revision %d: %w", revision, ErrRevisionOutOfRange)
	}
	return int(revision), nil
}

// StorageRevision 把领域模型 revision 转换为存储 revision。负数以及超出
// JavaScript 精确整数范围的 int 会在转换为 uint64 前被拒绝。
func StorageRevision(revision int) (uint64, error) {
	if revision < 0 || uint64(revision) > MaxJavaScriptSafeInteger {
		return 0, fmt.Errorf("convert builder revision %d: %w", revision, ErrRevisionOutOfRange)
	}
	return uint64(revision), nil
}

// Limits 集中应用层可验证的资源上限。零值表示未配置，服务构造器后续会用
// DefaultLimits 整体替换零值，而不是把部分零字段猜测为调用方意图。
type Limits struct {
	MaxCommands          int
	MaxPages             int
	MaxBodyBytes         int64
	MaxPageJSONBytes     int
	MaxSnapshotJSONBytes int
	DefaultPageSize      int
	MaxPageSize          int
	ProcessingLease      time.Duration
	ReceiptRetention     time.Duration
}

// DefaultLimits 返回一份值类型配置，调用方修改结果不会改变后续默认值。
func DefaultLimits() Limits {
	return Limits{
		MaxCommands:          100,
		MaxPages:             32,
		MaxBodyBytes:         2 << 20,
		MaxPageJSONBytes:     2 << 20,
		MaxSnapshotJSONBytes: 10 << 20,
		DefaultPageSize:      20,
		MaxPageSize:          100,
		ProcessingLease:      2 * time.Minute,
		ReceiptRetention:     24 * time.Hour,
	}
}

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

func (d StoredDocument) Clone() (StoredDocument, error) {
	document, err := cloneDocumentWithState(d.Document, newCloneState(), "document")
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
	originalCommands := b.Commands
	if originalCommands == nil {
		b.Commands = nil
		return b, nil
	}
	b.Commands = make([]builder.Command, len(originalCommands))
	state := newCloneState()
	for index := range originalCommands {
		command, err := cloneCommand(originalCommands[index], state, fmt.Sprintf("commands[%d]", index))
		if err != nil {
			return CommandBatch{}, err
		}
		b.Commands[index] = command
	}
	return b, nil
}

// ResponseOutcome 是规范响应的应用级结果类别，不等同于 HTTP 状态码。
type ResponseOutcome string

const (
	ResponseSucceeded ResponseOutcome = "succeeded"
	ResponseRejected  ResponseOutcome = "rejected"
	ResponseFailed    ResponseOutcome = "failed"
)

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
	document, err := cloneDocumentWithState(r.Document, newCloneState(), "document")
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

// TemplateSummary 是模板目录记录。OwnerID 仅在 personal 类型下有值；当前版本指针
// 为空表示尚无可克隆版本。
type TemplateSummary struct {
	ID                   string
	TemplatePackageID    string
	OwnerID              string
	Kind                 TemplateKind
	Name                 string
	Slug                 string
	Description          string
	Status               TemplateStatus
	CurrentVersionNumber *uint64
	CreatedAt            time.Time
	UpdatedAt            time.Time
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
	Template      TemplateSummary
	ID            string
	TemplateID    string
	VersionNumber uint64
	SchemaVersion int
	DocumentJSON  json.RawMessage
	ContentSHA256 string
	ReleaseNotes  string
	CreatedBy     string
	CreatedAt     time.Time
}

func (v StoredTemplateVersion) Clone() StoredTemplateVersion {
	v.Template.CurrentVersionNumber = cloneUint64Pointer(v.Template.CurrentVersionNumber)
	v.DocumentJSON = cloneBytes(v.DocumentJSON)
	return v
}

// TemplateFilter 是应用语义过滤器；空字段表示不过滤。Page 控制稳定分页，
// 不允许仓储自行采用不同默认值。
type TemplateFilter struct {
	OwnerID           string
	Kind              TemplateKind
	Status            TemplateStatus
	TemplatePackageID string
	Page              PageRequest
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

// ReceiptStatus 是幂等回执状态机：processing 可被租约接管，completed/failed 为终态。
type ReceiptStatus string

const (
	ReceiptProcessing ReceiptStatus = "processing"
	ReceiptCompleted  ReceiptStatus = "completed"
	ReceiptFailed     ReceiptStatus = "failed"
)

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

func cloneUint64Pointer(value *uint64) *uint64 {
	if value == nil {
		return nil
	}
	copy := *value
	return &copy
}

func cloneTimePointer(value *time.Time) *time.Time {
	if value == nil {
		return nil
	}
	copy := *value
	return &copy
}

func cloneBytes[T ~[]byte](value T) T {
	if value == nil {
		return nil
	}
	out := make(T, len(value))
	copy(out, value)
	return out
}

func cloneSlice[T any](value []T) []T {
	if value == nil {
		return nil
	}
	out := make([]T, len(value))
	copy(out, value)
	return out
}

func cloneRevisionMap(in map[string]uint64) map[string]uint64 {
	if in == nil {
		return nil
	}
	out := make(map[string]uint64, len(in))
	for key, value := range in {
		out[key] = value
	}
	return out
}

// cloneDocument 是应用边界专用的结构化深拷贝。builder 当前只暴露内部 clone，
// 因此这里显式复制领域字段，不使用 JSON round-trip，以保留具体动态值类型与可空语义。
func cloneDocument(in builder.Document) (builder.Document, error) {
	return cloneDocumentWithState(in, newCloneState(), "document")
}

type cloneState struct {
	nodes   map[*builder.Node]string
	dynamic map[cloneVisit]string
}

func newCloneState() *cloneState {
	return &cloneState{
		nodes:   make(map[*builder.Node]string),
		dynamic: make(map[cloneVisit]string),
	}
}

func cloneDocumentWithState(in builder.Document, state *cloneState, path string) (builder.Document, error) {
	out := in
	out.AssetIDs = cloneSlice(in.AssetIDs)
	out.GlobalSettings.Breakpoints = cloneSlice(in.GlobalSettings.Breakpoints)
	dataSources, err := cloneJSONValueWithState(in.DataSources, state, path+".dataSources")
	if err != nil {
		return builder.Document{}, err
	}
	if dataSources != nil {
		out.DataSources = dataSources.(map[string]any)
	} else {
		out.DataSources = nil
	}
	out.Pages = cloneSlice(in.Pages)
	for index := range out.Pages {
		out.Pages[index].Root, err = cloneNode(in.Pages[index].Root, state, fmt.Sprintf("%s.pages[%d].root", path, index))
		if err != nil {
			return builder.Document{}, err
		}
	}
	return out, nil
}

func cloneNode(in *builder.Node, state *cloneState, path string) (*builder.Node, error) {
	if in == nil {
		return nil, nil
	}
	if firstPath, exists := state.nodes[in]; exists {
		return nil, fmt.Errorf("clone builder node at %s: identity already seen at %s: %w", path, firstPath, ErrInvalidArgument)
	}
	// 整个应用层聚合中的 Node 指针只能出现一次。不删除标记，因而同一状态同时
	// 拒绝递归环、跨 slot、跨页面以及跨命令字段共享节点。
	state.nodes[in] = path
	out := *in
	var err error
	if value, cloneErr := cloneJSONValueWithState(in.Props, state, path+".props"); cloneErr != nil {
		return nil, cloneErr
	} else if value != nil {
		out.Props = value.(map[string]any)
	} else {
		out.Props = nil
	}
	out.Styles, err = cloneResponsiveMap(in.Styles, state, path+".styles")
	if err != nil {
		return nil, err
	}
	out.Responsive, err = cloneResponsiveMap(in.Responsive, state, path+".responsive")
	if err != nil {
		return nil, err
	}
	out.Visibility, err = cloneResponsiveValue(in.Visibility, state, path+".visibility")
	if err != nil {
		return nil, err
	}
	out.Effects = cloneSlice(in.Effects)
	for index := range out.Effects {
		value, cloneErr := cloneJSONValueWithState(in.Effects[index].Options, state, fmt.Sprintf("%s.effects[%d].options", path, index))
		if cloneErr != nil {
			return nil, cloneErr
		}
		if value != nil {
			out.Effects[index].Options = value.(map[string]any)
		} else {
			out.Effects[index].Options = nil
		}
	}
	if in.Bindings == nil {
		out.Bindings = nil
	} else {
		out.Bindings = make(map[string]builder.DataBinding, len(in.Bindings))
		for key, value := range in.Bindings {
			out.Bindings[key] = value
		}
	}
	if in.Children == nil {
		out.Children = nil
	} else {
		out.Children = make(map[string][]*builder.Node, len(in.Children))
		for slot, children := range in.Children {
			copies := cloneSlice(children)
			for index, child := range children {
				copies[index], err = cloneNode(child, state, fmt.Sprintf("%s.children[%q][%d]", path, slot, index))
				if err != nil {
					return nil, err
				}
			}
			out.Children[slot] = copies
		}
	}
	return &out, nil
}

func cloneResponsiveMap(in map[string]builder.ResponsiveValue, state *cloneState, path string) (map[string]builder.ResponsiveValue, error) {
	if in == nil {
		return nil, nil
	}
	out := make(map[string]builder.ResponsiveValue, len(in))
	for key, value := range in {
		copy, err := cloneResponsiveValue(value, state, fmt.Sprintf("%s[%q]", path, key))
		if err != nil {
			return nil, err
		}
		out[key] = copy
	}
	return out, nil
}

func cloneResponsiveValue(in builder.ResponsiveValue, state *cloneState, path string) (builder.ResponsiveValue, error) {
	out := in
	var err error
	out.Base, err = cloneJSONValueWithState(in.Base, state, path+".base")
	if err != nil {
		return builder.ResponsiveValue{}, err
	}
	if in.HasTablet() {
		out.Tablet, err = cloneJSONValueWithState(in.Tablet, state, path+".tablet")
		if err != nil {
			return builder.ResponsiveValue{}, err
		}
	}
	if in.HasDesktop() {
		out.Desktop, err = cloneJSONValueWithState(in.Desktop, state, path+".desktop")
		if err != nil {
			return builder.ResponsiveValue{}, err
		}
	}
	return out, nil
}

func cloneCommand(in builder.Command, state *cloneState, path string) (builder.Command, error) {
	out := in
	var err error
	out.Node, err = cloneNode(in.Node, state, path+".node")
	if err != nil {
		return builder.Command{}, err
	}
	out.Wrapper, err = cloneNode(in.Wrapper, state, path+".wrapper")
	if err != nil {
		return builder.Command{}, err
	}
	if in.Document != nil {
		document, cloneErr := cloneDocumentWithState(*in.Document, state, path+".document")
		if cloneErr != nil {
			return builder.Command{}, cloneErr
		}
		out.Document = &document
	}
	if in.Binding != nil {
		binding := *in.Binding
		out.Binding = &binding
	}
	out.NewIDs = nil
	if in.NewIDs != nil {
		out.NewIDs = make(map[string]string, len(in.NewIDs))
		for key, value := range in.NewIDs {
			out.NewIDs[key] = value
		}
	}
	out.NodeIDs = cloneSlice(in.NodeIDs)
	out.RemoveKeys = cloneSlice(in.RemoveKeys)
	for _, field := range []struct {
		name   string
		source map[string]any
		target *map[string]any
	}{
		{name: "patch", source: in.Patch, target: &out.Patch},
		{name: "props", source: in.Props, target: &out.Props},
	} {
		value, cloneErr := cloneJSONValueWithState(field.source, state, path+"."+field.name)
		if cloneErr != nil {
			return builder.Command{}, cloneErr
		}
		if value == nil {
			*field.target = nil
		} else {
			*field.target = value.(map[string]any)
		}
	}
	out.Value, err = cloneJSONValueWithState(in.Value, state, path+".value")
	if err != nil {
		return builder.Command{}, err
	}
	return out, nil
}

// cloneJSONValue 复制 Builder 允许的动态 JSON 值，同时保留命名 map/slice 和整数类型。
func cloneJSONValue(value any) (any, error) {
	return cloneJSONValueWithState(value, newCloneState(), "value")
}

type cloneVisit struct {
	kind    reflect.Kind
	pointer uintptr
}

func cloneJSONValueWithState(value any, state *cloneState, path string) (any, error) {
	return cloneReflect(reflect.ValueOf(value), state, path)
}

func cloneReflect(value reflect.Value, state *cloneState, path string) (any, error) {
	if !value.IsValid() {
		return nil, nil
	}
	if value.Kind() == reflect.Interface {
		if value.IsNil() {
			return nil, nil
		}
		return cloneReflect(value.Elem(), state, path)
	}
	switch value.Kind() {
	case reflect.String, reflect.Bool, reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
		reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Float32, reflect.Float64:
		return value.Interface(), nil
	case reflect.Map:
		if value.IsNil() {
			return reflect.Zero(value.Type()).Interface(), nil
		}
		if value.Type().Key().Kind() != reflect.String {
			return nil, fmt.Errorf("clone dynamic value: unsupported map key %s: %w", value.Type().Key(), ErrInvalidArgument)
		}
		visit := cloneVisit{value.Kind(), value.Pointer()}
		if value.Len() > 0 {
			if firstPath, exists := state.dynamic[visit]; exists {
				return nil, fmt.Errorf("clone dynamic value at %s: identity already seen at %s: %w", path, firstPath, ErrInvalidArgument)
			}
			state.dynamic[visit] = path
		}
		out := reflect.MakeMapWithSize(value.Type(), value.Len())
		iterator := value.MapRange()
		for iterator.Next() {
			entryPath := fmt.Sprintf("%s[%q]", path, iterator.Key().String())
			copy, err := cloneReflect(iterator.Value(), state, entryPath)
			if err != nil {
				return nil, err
			}
			converted, err := assignClone(copy, value.Type().Elem())
			if err != nil {
				return nil, err
			}
			out.SetMapIndex(iterator.Key(), converted)
		}
		return out.Interface(), nil
	case reflect.Slice:
		if value.IsNil() {
			return reflect.Zero(value.Type()).Interface(), nil
		}
		visit := cloneVisit{value.Kind(), value.Pointer()}
		if value.Len() > 0 {
			if firstPath, exists := state.dynamic[visit]; exists {
				return nil, fmt.Errorf("clone dynamic value at %s: identity already seen at %s: %w", path, firstPath, ErrInvalidArgument)
			}
			state.dynamic[visit] = path
		}
		out := reflect.MakeSlice(value.Type(), value.Len(), value.Len())
		for index := 0; index < value.Len(); index++ {
			copy, err := cloneReflect(value.Index(index), state, fmt.Sprintf("%s[%d]", path, index))
			if err != nil {
				return nil, err
			}
			converted, err := assignClone(copy, value.Type().Elem())
			if err != nil {
				return nil, err
			}
			out.Index(index).Set(converted)
		}
		return out.Interface(), nil
	default:
		return nil, fmt.Errorf("clone dynamic value: unsupported type %s: %w", value.Type(), ErrInvalidArgument)
	}
}

func assignClone(value any, target reflect.Type) (reflect.Value, error) {
	if value == nil {
		switch target.Kind() {
		case reflect.Interface, reflect.Map, reflect.Slice, reflect.Ptr:
			return reflect.Zero(target), nil
		}
		return reflect.Value{}, fmt.Errorf("clone dynamic value: nil is not assignable to %s: %w", target, ErrInvalidArgument)
	}
	source := reflect.ValueOf(value)
	if source.Type().AssignableTo(target) {
		return source, nil
	}
	if target.Kind() == reflect.Interface && source.Type().Implements(target) {
		boxed := reflect.New(target).Elem()
		boxed.Set(source)
		return boxed, nil
	}
	return reflect.Value{}, fmt.Errorf("clone dynamic value: %s is not assignable to %s: %w", source.Type(), target, ErrInvalidArgument)
}
