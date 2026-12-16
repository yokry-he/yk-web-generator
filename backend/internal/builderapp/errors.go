package builderapp

import "errors"

// codedError 是应用层稳定错误的不可变实现。具体类型及字段不导出，调用方只能
// 比较 sentinel 或读取稳定 code，不能在运行时改写面向用户的消息或协议编码。
type codedError struct {
	code    string
	message string
}

func (e *codedError) Error() string { return e.message }
func (e *codedError) Code() string  { return e.code }

// 应用错误只描述业务语义，不包含 SQL、驱动、HTTP 状态或内部对象信息。
// 传输层负责把稳定 code 映射为具体协议状态。
var (
	ErrInvalidArgument            error = &codedError{"invalid_argument", "请求参数无效"}
	ErrNotFound                   error = &codedError{"not_found", "请求的资源不存在"}
	ErrUnauthorized               error = &codedError{"unauthorized", "需要有效身份才能执行此操作"}
	ErrForbidden                  error = &codedError{"forbidden", "当前身份无权执行此操作"}
	ErrValidation                 error = &codedError{"validation_failed", "Builder 文档校验失败"}
	ErrPersistenceUnavailable     error = &codedError{"persistence_unavailable", "持久化服务暂时不可用"}
	ErrProjectBuilderExists       error = &codedError{"project_builder_exists", "项目已经存在 Builder 文档"}
	ErrTemplatePackageUnsupported error = &codedError{"template_package_unsupported", "模板包不受支持"}
	ErrDocumentConflict           error = &codedError{"document_revision_conflict", "文档已被其他操作更新"}
	ErrManagementPublication      error = &codedError{"management_action_unavailable", "管理页需要有效的表格和项目操作绑定"}
	ErrBusinessPublication        error = &codedError{"business_query_unavailable", "发布版本引用了不可公开的查询或列"}
	ErrPublicationConflict        error = &codedError{"publication_conflict", "线上版本已被其他操作更新"}
	ErrPageConflict               error = &codedError{"page_revision_conflict", "页面已被其他操作更新"}
	ErrCommandScopeInvalid        error = &codedError{"command_scope_invalid", "命令作用域与请求不一致"}
	// ErrCommandScope 是命令作用域错误的简洁名称。保留旧名称作为同一 sentinel
	// 的兼容别名，确保 errors.Is 和稳定错误编码在两种名称下完全一致。
	ErrCommandScope         error = ErrCommandScopeInvalid
	ErrIdempotencyReuse     error = &codedError{"idempotency_key_reused", "幂等键已用于不同请求"}
	ErrIdempotencyKeyReused       = ErrIdempotencyReuse
	ErrRequestInProgress    error = &codedError{"request_in_progress", "相同请求正在处理中"}
	ErrProcessingTokenLost  error = &codedError{"processing_token_lost", "请求处理租约已失效"}
	ErrTemplateImmutable    error = &codedError{"template_immutable", "模板版本不可修改"}
	ErrRevisionOutOfRange   error = &codedError{"revision_out_of_range", "修订号超出安全范围"}
	ErrLimitExceeded        error = &codedError{"limit_exceeded", "请求超过允许限制"}
	ErrRepositoryConflict   error = &codedError{"repository_conflict", "数据已被并发修改"}
)

// Code 提取可跨 API、任务和日志边界持久使用的应用错误编码。它只通过 errors.As
// 识别本包私有 codedError 及其 %w 包装；外部同名 Code 方法不会穿透此信任边界。
// nil 返回空字符串，未知错误统一隐藏为 internal_error。
func Code(err error) string {
	if err == nil {
		return ""
	}
	var coded *codedError
	if errors.As(err, &coded) && coded.code != "" {
		return coded.code
	}
	return "internal_error"
}
