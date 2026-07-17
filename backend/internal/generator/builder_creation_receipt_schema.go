package generator

import "fmt"

const (
	builderCreationReceiptMigrationVersion  = "003"
	builderCreationReceiptMigrationName     = "builder_creation_receipts"
	builderCreationReceiptMigrationUpPath   = "deployments/mysql/003_builder_creation_receipts.up.sql"
	builderCreationReceiptMigrationDownPath = "deployments/mysql/003_builder_creation_receipts.down.sql"
)

// BuilderCreationReceiptMigration 返回模板克隆创建回执的纯增量 003 迁移。
// 该版本刻意不修改 001/002 对象，使应用回滚可安全保留终态重放记录。
func BuilderCreationReceiptMigration() MigrationDefinition {
	tables := []SchemaTable{builderCreationReceiptsTable()}
	if err := validateSchemaCollection(tables); err != nil {
		panic(fmt.Sprintf("validate builder creation receipt migration %s: %v", builderCreationReceiptMigrationVersion, err))
	}
	upSQL := renderSchemaCollection(tables)
	downSQL := "DROP TABLE IF EXISTS yk_builder_creation_receipts;\n\nDELETE FROM yk_schema_migrations WHERE version = '003';"
	return MigrationDefinition{
		Version: builderCreationReceiptMigrationVersion, Name: builderCreationReceiptMigrationName,
		UpPath: builderCreationReceiptMigrationUpPath, DownPath: builderCreationReceiptMigrationDownPath,
		UpSQL: upSQL, DownSQL: downSQL, UpChecksum: migrationChecksum(upSQL), DownChecksum: migrationChecksum(downSQL),
		Tables: cloneSchemaTables(tables),
	}
}

func builderCreationReceiptsTable() SchemaTable {
	return SchemaTable{
		Name: "yk_builder_creation_receipts", Purpose: "保存创建型 Builder 操作的幂等租约和终态响应。",
		TableComment: "Builder 创建回执表；按主体、操作作用域和幂等键精确去重模板克隆，并持久化足够长时间的终态响应供安全重试。",
		CharacterSet: DefaultSchemaCharacterSet, Collation: DefaultSchemaCollation,
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "创建回执主键；由应用生成稳定且不可预测的字符串 ID，用于租约更新与排障关联。"},
			{Name: "actor_id", SQLType: "VARCHAR(64)", Comment: "发起创建操作的认证主体 ID；与 operation_scope、idempotency_key 共同形成幂等边界，不建立身份强外键以兼容私有化身份源。"},
			{Name: "operation_scope", SQLType: "VARCHAR(64)", Comment: "创建操作稳定作用域；模板克隆固定为 template_clone，使同一主体不能跨模板复用同一幂等键。"},
			{Name: "idempotency_key", SQLType: "VARCHAR(190)", Comment: "客户端提供的幂等键；同一主体和操作作用域内唯一，相同键必须始终携带相同请求指纹。"},
			{Name: "request_fingerprint", SQLType: "CHAR(64)", Comment: "模板 ID 与严格请求体规范字节的 SHA-256 小写十六进制摘要；用于拒绝同键不同载荷。"},
			{Name: "status", SQLType: "VARCHAR(32)", Comment: "回执状态，仅允许 processing、completed 或 failed；终态不得回到 processing。"},
			{Name: "project_id", SQLType: "VARCHAR(64)", Nullable: true, Comment: "成功克隆产生的项目 ID；processing 或失败时为 NULL，终态重放时必须与 response_json 一致。"},
			{Name: "document_id", SQLType: "VARCHAR(64)", Nullable: true, Comment: "成功克隆产生的 Builder 文档 ID；processing 或失败时为 NULL，成功终态必须与项目及响应一致。"},
			{Name: "processing_token", SQLType: "CHAR(64)", Nullable: true, Comment: "当前处理者持有的随机租约令牌；仅 processing 状态使用，防止过期 owner 完成已被接管的操作。"},
			{Name: "processing_expires_at", SQLType: "DATETIME(6)", Nullable: true, Comment: "处理租约过期 UTC 时间；未过期时重试返回稳定处理中错误，过期后可原子接管。"},
			{Name: "response_json", SQLType: "JSON", Nullable: true, Comment: "终态规范响应 JSON；成功时保存完整克隆响应以保证状态码、响应体与 ETag 可确定重放。"},
			{Name: "error_code", SQLType: "VARCHAR(64)", Nullable: true, Comment: "失败终态的稳定应用错误码；成功或 processing 时为 NULL，不保存内部错误或堆栈。"},
			{Name: "expires_at", SQLType: "DATETIME(6)", Comment: "允许清理该回执的 UTC 时间；终态至少保留完整客户端安全重试窗口，活跃 processing 不得清理。"},
			{Name: "created_at", SQLType: "DATETIME(6)", Comment: "首次接收幂等请求的 UTC 时间，精确到微秒；接管和重放不得改写。"},
			{Name: "completed_at", SQLType: "DATETIME(6)", Nullable: true, Comment: "进入 completed 或 failed 终态的 UTC 时间；processing 时必须为 NULL。"},
		},
		Indexes: []SchemaIndex{
			{Name: "uq_builder_creation_receipts_actor_scope_key", Columns: []string{"actor_id", "operation_scope", "idempotency_key"}, Unique: true},
			{Name: "idx_builder_creation_receipts_expiry", Columns: []string{"expires_at"}},
			{Name: "idx_builder_creation_receipts_processing", Columns: []string{"status", "processing_expires_at"}},
			{Name: "idx_builder_creation_receipts_project", Columns: []string{"project_id"}},
			{Name: "idx_builder_creation_receipts_document", Columns: []string{"document_id"}},
		},
		Checks: []SchemaCheck{{Name: "chk_builder_creation_receipts_status", Expression: "status IN ('processing', 'completed', 'failed')"}},
	}
}
