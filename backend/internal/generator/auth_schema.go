package generator

import (
	"fmt"
	"strings"
)

const (
	authenticationMigrationVersion  = "005"
	authenticationMigrationName     = "authentication_and_login_branding"
	authenticationMigrationUpPath   = "deployments/mysql/005_authentication_and_login_branding.up.sql"
	authenticationMigrationDownPath = "deployments/mysql/005_authentication_and_login_branding.down.sql"
)

// AuthenticationMigration 返回统一身份认证、服务端会话和登录品牌配置的 005 迁移。
//
// 001/002 已有表只增加可空字段或安全默认字段，因此旧账号、会话和 Builder 媒体行可在
// 未回填认证元数据时继续存在。新表使用显式外键、唯一键和检查约束保护身份关联、一次性
// 挑战、单一 published 品牌版本以及历史品牌资产引用。
func AuthenticationMigration() MigrationDefinition {
	tables := authenticationSchemaTables()
	if err := validateSchemaCollection(tables); err != nil {
		panic(fmt.Sprintf("validate authentication migration %s: %v", authenticationMigrationVersion, err))
	}
	upSQL := authenticationMigrationUpSQL(tables)
	downSQL := authenticationMigrationDownSQL()
	return MigrationDefinition{
		Version: authenticationMigrationVersion, Name: authenticationMigrationName,
		UpPath: authenticationMigrationUpPath, DownPath: authenticationMigrationDownPath,
		UpSQL: upSQL, DownSQL: downSQL, UpChecksum: migrationChecksum(upSQL), DownChecksum: migrationChecksum(downSQL),
		Tables: cloneSchemaTables(tables),
	}
}

// authenticationSchemaTables 返回执行 005 后需要由 information_schema 严格验收的最终结构。
// 已有表保留旧列、索引和检查约束，仅在 contract 中叠加 005 所有的增量对象。
func authenticationSchemaTables() []SchemaTable {
	users := authenticationBaselineTable("yk_users")
	users.Columns = insertSchemaColumnsAfter(users.Columns, "email",
		SchemaColumn{Name: "normalized_email", SQLType: "VARCHAR(254)", Nullable: true, Comment: "规范化登录邮箱；由认证服务按稳定规则写入，NULL 表示旧账号尚未回填，禁止保存未经规范化的别名。"},
		SchemaColumn{Name: "normalized_phone", SQLType: "VARCHAR(32)", Nullable: true, Comment: "E.164 规范化登录手机号；NULL 表示未绑定或旧账号尚未回填，不保存短信验证码明文。"},
	)
	users.Columns = insertSchemaColumnsAfter(users.Columns, "password_hash",
		SchemaColumn{Name: "password_hash_algorithm", SQLType: "VARCHAR(32)", Nullable: true, Comment: "password_hash 使用的自适应哈希算法稳定编码；NULL 兼容 001 旧账号，认证成功后可渐进升级。"},
		SchemaColumn{Name: "password_hash_parameters_json", SQLType: "JSON", Nullable: true, Comment: "密码哈希成本、版本和盐值编码策略的非敏感 JSON 元数据；不得保存密码、验证码或可逆密钥。"},
		SchemaColumn{Name: "password_changed_at", SQLType: "DATETIME(6)", Nullable: true, Comment: "密码最近成功设置或升级的 UTC 时间；NULL 表示旧账号时间未知或账号没有密码身份。"},
		SchemaColumn{Name: "email_verified_at", SQLType: "DATETIME(6)", Nullable: true, Comment: "normalized_email 最近一次完成可信验证的 UTC 时间；NULL 表示未验证或尚未回填。"},
		SchemaColumn{Name: "phone_verified_at", SQLType: "DATETIME(6)", Nullable: true, Comment: "normalized_phone 最近一次完成短信验证的 UTC 时间；NULL 表示未验证或尚未回填。"},
	)
	users.Indexes = append(users.Indexes,
		SchemaIndex{Name: "uq_users_normalized_email", Columns: []string{"normalized_email"}, Unique: true},
		SchemaIndex{Name: "uq_users_normalized_phone", Columns: []string{"normalized_phone"}, Unique: true},
	)

	sessions := authenticationBaselineTable("yk_sessions")
	sessions.Columns = insertSchemaColumnsAfter(sessions.Columns, "token_hash",
		SchemaColumn{Name: "csrf_hash", SQLType: "CHAR(64)", Nullable: true, Comment: "短时 CSRF secret 的 SHA-256 小写十六进制摘要；浏览器只接收原始 secret，数据库不保存明文。"},
	)
	sessions.Columns = insertSchemaColumnsAfter(sessions.Columns, "expires_at",
		SchemaColumn{Name: "absolute_expires_at", SQLType: "DATETIME(6)", Nullable: true, Comment: "会话不可续期越过的绝对 UTC 过期时间；NULL 仅兼容 001 旧会话，新认证会话必须写入。"},
		SchemaColumn{Name: "rotated_from_session_id", SQLType: "VARCHAR(64)", Nullable: true, Comment: "轮换来源会话 ID 的审计摘要引用；不建立自外键，以便过期清理后继续保留轮换诊断信息。"},
		SchemaColumn{Name: "rotated_at", SQLType: "DATETIME(6)", Nullable: true, Comment: "当前会话完成令牌轮换的 UTC 时间；NULL 表示尚未轮换或属于旧会话。"},
		SchemaColumn{Name: "revoked_at", SQLType: "DATETIME(6)", Nullable: true, Comment: "会话被注销、重置、禁用或管理员撤销的 UTC 时间；NULL 表示尚未显式撤销。"},
		SchemaColumn{Name: "revocation_reason", SQLType: "VARCHAR(190)", Nullable: true, Comment: "会话撤销的稳定原因编码或安全摘要；不得保存内部堆栈、Cookie 或原始会话令牌。"},
		SchemaColumn{Name: "client_ip_hash", SQLType: "CHAR(64)", Nullable: true, Comment: "客户端网络地址的带部署密钥摘要，用于异常检测；不保存无需保留的原始 IP。"},
		SchemaColumn{Name: "user_agent_summary", SQLType: "VARCHAR(512)", Nullable: true, Comment: "经过截断和清洗的客户端类型摘要，用于会话列表与排障；不作为认证凭据。"},
		SchemaColumn{Name: "device_id_hash", SQLType: "CHAR(64)", Nullable: true, Comment: "可选设备标识的带部署密钥摘要，用于轮换与撤销关联；不保存原始设备指纹。"},
	)
	sessions.Indexes = append(sessions.Indexes,
		SchemaIndex{Name: "idx_auth_sessions_absolute_expiry", Columns: []string{"absolute_expires_at"}},
		SchemaIndex{Name: "idx_auth_sessions_user_revoked", Columns: []string{"user_id", "revoked_at"}},
		SchemaIndex{Name: "idx_auth_sessions_rotated_from", Columns: []string{"rotated_from_session_id"}},
	)
	sessions.Checks = append(sessions.Checks, SchemaCheck{
		Name:       "chk_auth_sessions_absolute_expiry",
		Expression: "absolute_expires_at IS NULL OR expires_at IS NULL OR absolute_expires_at >= expires_at",
	})

	media := mediaAssetsTable()
	media.CharacterSet = DefaultSchemaCharacterSet
	media.Collation = DefaultSchemaCollation
	media.Columns = insertSchemaColumnsAfter(media.Columns, "owner_id",
		SchemaColumn{Name: "purpose", SQLType: "VARCHAR(32)", Nullable: true, Comment: "005 引入的受控资产用途；auth_brand 表示登录品牌资产，NULL 明确保留 002 Builder 资产既有语义。"},
		SchemaColumn{Name: "visibility", SQLType: "VARCHAR(32)", Nullable: true, Comment: "认证品牌交付可见性，仅允许 private 或 public；NULL 保留现有 Builder 资产访问语义且不得被公开处理器放行。"},
	)
	media.Columns = insertSchemaColumnsAfter(media.Columns, "sha256",
		SchemaColumn{Name: "derivative_of_asset_id", SQLType: "VARCHAR(64)", Nullable: true, Comment: "响应式衍生图对应的原始媒体资产 ID；NULL 表示原始对象或旧 Builder 资产，删除安全由品牌引用检查协调。"},
		SchemaColumn{Name: "derivative_variant", SQLType: "VARCHAR(64)", Nullable: true, Comment: "衍生图稳定规格编码，例如 desktop-1600-webp；仅 derivative_of_asset_id 非空时使用。"},
		SchemaColumn{Name: "derivative_metadata_json", SQLType: "JSON", Nullable: true, Comment: "衍生图宽度、像素密度、编码器版本和裁切策略 JSON；不得保存对象存储凭据或临时签名 URL。"},
		SchemaColumn{Name: "safety_scan_status", SQLType: "VARCHAR(32)", Nullable: true, Comment: "认证品牌资产安全处理状态，仅允许 pending、approved 或 rejected；公开交付只接受 approved。"},
		SchemaColumn{Name: "metadata_sanitized_at", SQLType: "DATETIME(6)", Nullable: true, Comment: "EXIF、GPS 和其他非必要 metadata 完成移除的 UTC 时间；NULL 表示尚未验证或旧资产。"},
	)
	media.Indexes = append(media.Indexes,
		SchemaIndex{Name: "idx_media_assets_auth_delivery", Columns: []string{"purpose", "visibility", "safety_scan_status", "status"}},
		SchemaIndex{Name: "idx_media_assets_derivative_parent", Columns: []string{"derivative_of_asset_id"}},
	)
	media.Checks = append(media.Checks,
		SchemaCheck{Name: "chk_media_assets_auth_purpose", Expression: "purpose IS NULL OR purpose = 'auth_brand'"},
		SchemaCheck{Name: "chk_media_assets_auth_visibility", Expression: "visibility IS NULL OR visibility IN ('private', 'public')"},
		SchemaCheck{Name: "chk_media_assets_derivative_pair", Expression: "(derivative_of_asset_id IS NULL AND derivative_variant IS NULL) OR (derivative_of_asset_id IS NOT NULL AND derivative_variant IS NOT NULL)"},
		SchemaCheck{Name: "chk_media_assets_safety_status", Expression: "safety_scan_status IS NULL OR safety_scan_status IN ('pending', 'approved', 'rejected')"},
		SchemaCheck{Name: "chk_media_assets_auth_metadata", Expression: "purpose IS NULL OR (visibility IS NOT NULL AND safety_scan_status IS NOT NULL)"},
	)

	tables := []SchemaTable{
		users,
		sessions,
		media,
		authIdentitiesTable(),
		authChallengesTable(),
		authBrandConfigsTable(),
		authBrandAssetReferencesTable(),
	}
	for index := range tables {
		tables[index].CharacterSet = DefaultSchemaCharacterSet
		tables[index].Collation = DefaultSchemaCollation
	}
	return tables
}

// insertSchemaColumnsAfter 让 final schema metadata 与不可变 ALTER ... AFTER
// 契约保持同一列顺序。anchor 属于受版本控制的静态定义；缺失时立即 panic，避免把错误
// ordinal 静默带入 information_schema 验收与恢复接管判断。
func insertSchemaColumnsAfter(columns []SchemaColumn, anchor string, additions ...SchemaColumn) []SchemaColumn {
	for index, column := range columns {
		if column.Name != anchor {
			continue
		}
		result := make([]SchemaColumn, 0, len(columns)+len(additions))
		result = append(result, columns[:index+1]...)
		result = append(result, additions...)
		result = append(result, columns[index+1:]...)
		return result
	}
	panic("authentication migration column anchor is missing: " + anchor)
}

func authenticationBaselineTable(name string) SchemaTable {
	for _, table := range assetTables() {
		if table.Name != name {
			continue
		}
		return SchemaTable{
			Name: table.Name, Purpose: table.Purpose, TableComment: table.TableComment,
			CharacterSet: table.CharacterSet, Collation: table.Collation,
			Columns:     append([]SchemaColumn(nil), table.ColumnDefinitions...),
			Indexes:     append([]SchemaIndex(nil), table.IndexDefinitions...),
			ForeignKeys: append([]SchemaForeignKey(nil), table.ForeignKeys...),
			Checks:      append([]SchemaCheck(nil), table.Checks...),
		}
	}
	panic("authentication migration requires baseline table " + name)
}

func authIdentitiesTable() SchemaTable {
	return SchemaTable{
		Name: "yk_auth_identities", Purpose: "关联平台用户与密码、验证码或 OAuth 供应商身份。",
		TableComment: "统一认证身份表；以 provider 和不可变 provider_subject 唯一定位外部身份，并保存已验证联系方式与最小资料摘要。",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "认证身份主键；使用不可预测稳定字符串 ID，供登录、绑定和审计链路引用。"},
			{Name: "user_id", SQLType: "VARCHAR(64)", Comment: "身份所属平台用户 ID，引用 yk_users.id；删除用户时级联删除无法独立存在的认证身份。"},
			{Name: "provider", SQLType: "VARCHAR(32)", Comment: "身份供应商稳定编码，仅允许 password、email、phone、google 或 github。"},
			{Name: "provider_subject", SQLType: "VARCHAR(255)", Comment: "供应商返回的不可变主体标识；与 provider 共同唯一，禁止使用可变用户名代替。"},
			{Name: "normalized_email", SQLType: "VARCHAR(254)", Nullable: true, Comment: "供应商确认的规范化邮箱；无邮箱或未获可信邮箱时为 NULL，查询仍需同时校验 verified。"},
			{Name: "normalized_phone", SQLType: "VARCHAR(32)", Nullable: true, Comment: "供应商确认的 E.164 手机号；不适用或未验证时为 NULL。"},
			{Name: "verified", SQLType: "TINYINT UNSIGNED", DefaultSQL: "0", Comment: "身份是否已通过可信供应商或一次性挑战验证；只允许 0 或 1。"},
			{Name: "verified_at", SQLType: "DATETIME(6)", Nullable: true, Comment: "身份最近完成可信验证的 UTC 时间；verified=0 时必须为 NULL。"},
			{Name: "profile_summary_json", SQLType: "JSON", Nullable: true, Comment: "经过白名单筛选的供应商显示名、头像引用等资料摘要；不得保存 access token、refresh token 或原始响应。"},
			{Name: "created_at", SQLType: "DATETIME(6)", Comment: "认证身份首次绑定的 UTC 时间，精确到微秒。"},
			{Name: "updated_at", SQLType: "DATETIME(6)", Comment: "验证状态或安全资料摘要最近更新的 UTC 时间，精确到微秒。"},
		},
		Indexes: []SchemaIndex{
			{Name: "uq_auth_identities_provider_subject", Columns: []string{"provider", "provider_subject"}, Unique: true},
			{Name: "idx_auth_identities_user_provider", Columns: []string{"user_id", "provider"}},
			{Name: "idx_auth_identities_verified_email", Columns: []string{"normalized_email", "verified"}},
			{Name: "idx_auth_identities_verified_phone", Columns: []string{"normalized_phone", "verified"}},
		},
		ForeignKeys: []SchemaForeignKey{{Name: "fk_auth_identities_user", Columns: []string{"user_id"}, ReferenceTable: "yk_users", ReferenceColumns: []string{"id"}, OnDelete: "CASCADE"}},
		Checks: []SchemaCheck{
			{Name: "chk_auth_identities_provider", Expression: "provider IN ('password', 'email', 'phone', 'google', 'github')"},
			{Name: "chk_auth_identities_verified", Expression: "verified IN (0, 1)"},
			{Name: "chk_auth_identities_verified_at", Expression: "(verified = 0 AND verified_at IS NULL) OR (verified = 1 AND verified_at IS NOT NULL)"},
		},
	}
}

func authChallengesTable() SchemaTable {
	return SchemaTable{
		Name: "yk_auth_challenges", Purpose: "保存短时验证码、OAuth state/PKCE 和密码重置挑战的散列状态。",
		TableComment: "统一认证挑战表；仅保存一次性 secret、state 或 PKCE 的摘要、次数、过期和消费状态，原始凭据不落库。",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "认证挑战主键；使用不可预测稳定字符串 ID，不向日志暴露挑战原始 secret。"},
			{Name: "purpose", SQLType: "VARCHAR(32)", Comment: "挑战用途，仅允许 login、password_reset 或 oauth_login；不同用途不得交叉消费。"},
			{Name: "provider", SQLType: "VARCHAR(32)", Comment: "挑战供应商，仅允许 email、sms、google 或 github。"},
			{Name: "target_digest", SQLType: "CHAR(64)", Nullable: true, Comment: "规范化邮箱或手机号的带部署密钥摘要；OAuth 无直接目标时为 NULL，避免明文目标进入短时表。"},
			{Name: "secret_hash", SQLType: "CHAR(64)", Nullable: true, Comment: "邮箱或短信验证码及短时重置凭据的 SHA-256 摘要；OAuth 挑战为 NULL。"},
			{Name: "pkce_verifier_hash", SQLType: "CHAR(64)", Nullable: true, Comment: "OAuth PKCE verifier 的 SHA-256 摘要；供应商流程未使用 PKCE 时为 NULL，原始 verifier 不落库。"},
			{Name: "state_hash", SQLType: "CHAR(64)", Nullable: true, Comment: "OAuth state 的 SHA-256 摘要；验证码挑战为 NULL，并通过唯一键防止 state 重用。"},
			{Name: "expected_redirect", SQLType: "VARCHAR(2048)", Nullable: true, Comment: "通过站内回跳校验后的预期相对路径；NULL 表示使用默认工作台，禁止保存绝对外部 URL。"},
			{Name: "attempts", SQLType: "INT UNSIGNED", DefaultSQL: "0", Comment: "已失败验证次数；每次校验在事务中递增且不得超过 max_attempts。"},
			{Name: "max_attempts", SQLType: "INT UNSIGNED", DefaultSQL: "5", Comment: "挑战允许的最大验证次数，必须大于 0；达到上限后即使未过期也拒绝继续尝试。"},
			{Name: "expires_at", SQLType: "DATETIME(6)", Comment: "挑战失效的 UTC 时间；必须晚于 created_at，清理任务可删除过期且已完成审计的记录。"},
			{Name: "consumed_at", SQLType: "DATETIME(6)", Nullable: true, Comment: "挑战被原子成功消费的 UTC 时间；NULL 表示尚未消费，非空后禁止重放。"},
			{Name: "request_ip_hash", SQLType: "CHAR(64)", Nullable: true, Comment: "发起请求网络地址的带部署密钥摘要，用于限流和滥用排查；不保存原始 IP。"},
			{Name: "user_agent_summary", SQLType: "VARCHAR(512)", Nullable: true, Comment: "经过截断和清洗的请求客户端摘要；只用于风险判断与排障，不作为验证 secret。"},
			{Name: "created_at", SQLType: "DATETIME(6)", Comment: "挑战创建 UTC 时间，精确到微秒且后续不得改写。"},
		},
		Indexes: []SchemaIndex{
			{Name: "uq_auth_challenges_state_hash", Columns: []string{"state_hash"}, Unique: true},
			{Name: "idx_auth_challenges_target", Columns: []string{"target_digest", "purpose", "provider", "created_at"}},
			{Name: "idx_auth_challenges_expiry", Columns: []string{"expires_at", "consumed_at"}},
		},
		Checks: []SchemaCheck{
			{Name: "chk_auth_challenges_purpose", Expression: "purpose IN ('login', 'password_reset', 'oauth_login')"},
			{Name: "chk_auth_challenges_provider", Expression: "provider IN ('email', 'sms', 'google', 'github')"},
			{Name: "chk_auth_challenges_attempts", Expression: "max_attempts > 0 AND attempts <= max_attempts"},
			{Name: "chk_auth_challenges_expiry", Expression: "expires_at > created_at"},
			{Name: "chk_auth_challenges_secret_kind", Expression: "(secret_hash IS NOT NULL AND state_hash IS NULL) OR (secret_hash IS NULL AND state_hash IS NOT NULL)"},
			{Name: "chk_auth_challenges_pkce_state", Expression: "pkce_verifier_hash IS NULL OR state_hash IS NOT NULL"},
		},
	}
}

func authBrandConfigsTable() SchemaTable {
	return SchemaTable{
		Name: "yk_auth_brand_configs", Purpose: "保存不可变内容、可发布和可归档的登录品牌配置版本。",
		TableComment: "登录品牌版本表；配置 JSON 与摘要创建后不可原地改写，published_slot 唯一键保证同一时刻最多一个发布版本。",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "登录品牌配置主键；使用稳定字符串 ID，被品牌资产引用和审计事件关联。"},
			{Name: "version", SQLType: "BIGINT UNSIGNED", Comment: "全局单调递增品牌版本号，必须大于 0；发布、回滚和历史列表使用该稳定序号。"},
			{Name: "status", SQLType: "VARCHAR(32)", Comment: "品牌版本状态，仅允许 draft、published 或 archived；配置内容和摘要保持不可变。"},
			{Name: "published_slot", SQLType: "TINYINT UNSIGNED", Nullable: true, GeneratedSQL: "CASE WHEN status = 'published' THEN 1 ELSE NULL END", GeneratedStorage: "STORED", Comment: "published 状态生成固定值 1、其他状态生成 NULL；唯一键据此保证最多一个有效发布版本。"},
			{Name: "config_json", SQLType: "JSON", Comment: "经过严格 schema、布局、token 和对比度校验的不可变登录品牌配置 JSON；不保存对象存储密钥。"},
			{Name: "content_sha256", SQLType: "CHAR(64)", Comment: "规范化 config_json 字节及资产槽位声明的 SHA-256 小写十六进制摘要，用于完整性校验和审计。"},
			{Name: "created_by", SQLType: "VARCHAR(64)", Comment: "创建该版本的平台用户 ID，引用 yk_users.id；RESTRICT 防止删除创建人后丢失历史责任链。"},
			{Name: "source_version", SQLType: "BIGINT UNSIGNED", Nullable: true, Comment: "从历史版本回滚或复制时记录的来源 version；全新草稿为 NULL，不建立自外键以避免历史清理耦合。"},
			{Name: "published_at", SQLType: "DATETIME(6)", Nullable: true, Comment: "版本最近一次进入 published 状态的 UTC 时间；published 状态必须非 NULL，未发布草稿可为 NULL。"},
			{Name: "created_at", SQLType: "DATETIME(6)", Comment: "不可变配置内容创建 UTC 时间，精确到微秒。"},
		},
		Indexes: []SchemaIndex{
			{Name: "uq_auth_brand_configs_version", Columns: []string{"version"}, Unique: true},
			{Name: "uq_auth_brand_configs_published_slot", Columns: []string{"published_slot"}, Unique: true},
			{Name: "idx_auth_brand_configs_content_hash", Columns: []string{"content_sha256"}},
			{Name: "idx_auth_brand_configs_status_version", Columns: []string{"status", "version"}},
		},
		ForeignKeys: []SchemaForeignKey{{Name: "fk_auth_brand_configs_creator", Columns: []string{"created_by"}, ReferenceTable: "yk_users", ReferenceColumns: []string{"id"}, OnDelete: "RESTRICT"}},
		Checks: []SchemaCheck{
			{Name: "chk_auth_brand_configs_version", Expression: "version > 0 AND (source_version IS NULL OR source_version > 0)"},
			{Name: "chk_auth_brand_configs_status", Expression: "status IN ('draft', 'published', 'archived')"},
			{Name: "chk_auth_brand_configs_published_at", Expression: "status <> 'published' OR published_at IS NOT NULL"},
		},
	}
}

func authBrandAssetReferencesTable() SchemaTable {
	return SchemaTable{
		Name: "yk_auth_brand_asset_references", Purpose: "建立不可变登录品牌配置到经审核媒体资产的显式槽位引用。",
		TableComment: "登录品牌资产引用表；删除配置时引用级联清理，媒体资产有任何历史引用时限制删除以保证发布与回滚安全。",
		Columns: []SchemaColumn{
			{Name: "id", SQLType: "VARCHAR(64)", Comment: "登录品牌资产引用主键；使用稳定字符串 ID 便于发布校验、审计和垃圾回收排障。"},
			{Name: "config_id", SQLType: "VARCHAR(64)", Comment: "引用所属登录品牌配置 ID；删除配置时引用级联清理。"},
			{Name: "asset_id", SQLType: "VARCHAR(64)", Comment: "被引用 yk_media_assets 记录；存在任一草稿、发布或历史引用时限制删除媒体资产。"},
			{Name: "purpose", SQLType: "VARCHAR(32)", Comment: "配置内资产槽位，仅允许 logo、logo_dark、favicon、background 或 background_mobile。"},
			{Name: "created_at", SQLType: "DATETIME(6)", Comment: "资产引用写入 UTC 时间，精确到微秒；用于发布校验和安全垃圾回收窗口。"},
		},
		Indexes: []SchemaIndex{
			{Name: "uq_auth_brand_asset_refs_config_purpose", Columns: []string{"config_id", "purpose"}, Unique: true},
			{Name: "idx_auth_brand_asset_refs_asset", Columns: []string{"asset_id"}},
		},
		ForeignKeys: []SchemaForeignKey{
			{Name: "fk_auth_brand_asset_refs_config", Columns: []string{"config_id"}, ReferenceTable: "yk_auth_brand_configs", ReferenceColumns: []string{"id"}, OnDelete: "CASCADE"},
			{Name: "fk_auth_brand_asset_refs_asset", Columns: []string{"asset_id"}, ReferenceTable: "yk_media_assets", ReferenceColumns: []string{"id"}, OnDelete: "RESTRICT"},
		},
		Checks: []SchemaCheck{{Name: "chk_auth_brand_asset_refs_purpose", Expression: "purpose IN ('logo', 'logo_dark', 'favicon', 'background', 'background_mobile')"}},
	}
}

func authenticationMigrationUpSQL(tables []SchemaTable) string {
	alterStatements := []string{
		`ALTER TABLE yk_users
  ADD COLUMN normalized_email VARCHAR(254) NULL COMMENT '规范化登录邮箱；由认证服务按稳定规则写入，NULL 表示旧账号尚未回填，禁止保存未经规范化的别名。' AFTER email,
  ADD COLUMN normalized_phone VARCHAR(32) NULL COMMENT 'E.164 规范化登录手机号；NULL 表示未绑定或旧账号尚未回填，不保存短信验证码明文。' AFTER normalized_email,
  ADD COLUMN password_hash_algorithm VARCHAR(32) NULL COMMENT 'password_hash 使用的自适应哈希算法稳定编码；NULL 兼容 001 旧账号，认证成功后可渐进升级。' AFTER password_hash,
  ADD COLUMN password_hash_parameters_json JSON NULL COMMENT '密码哈希成本、版本和盐值编码策略的非敏感 JSON 元数据；不得保存密码、验证码或可逆密钥。' AFTER password_hash_algorithm,
  ADD COLUMN password_changed_at DATETIME(6) NULL COMMENT '密码最近成功设置或升级的 UTC 时间；NULL 表示旧账号时间未知或账号没有密码身份。' AFTER password_hash_parameters_json,
  ADD COLUMN email_verified_at DATETIME(6) NULL COMMENT 'normalized_email 最近一次完成可信验证的 UTC 时间；NULL 表示未验证或尚未回填。' AFTER password_changed_at,
  ADD COLUMN phone_verified_at DATETIME(6) NULL COMMENT 'normalized_phone 最近一次完成短信验证的 UTC 时间；NULL 表示未验证或尚未回填。' AFTER email_verified_at,
  ADD UNIQUE KEY uq_users_normalized_email (normalized_email),
  ADD UNIQUE KEY uq_users_normalized_phone (normalized_phone);`,
		`ALTER TABLE yk_sessions
  ADD COLUMN csrf_hash CHAR(64) NULL COMMENT '短时 CSRF secret 的 SHA-256 小写十六进制摘要；浏览器只接收原始 secret，数据库不保存明文。' AFTER token_hash,
  ADD COLUMN absolute_expires_at DATETIME(6) NULL COMMENT '会话不可续期越过的绝对 UTC 过期时间；NULL 仅兼容 001 旧会话，新认证会话必须写入。' AFTER expires_at,
  ADD COLUMN rotated_from_session_id VARCHAR(64) NULL COMMENT '轮换来源会话 ID 的审计摘要引用；不建立自外键，以便过期清理后继续保留轮换诊断信息。' AFTER absolute_expires_at,
  ADD COLUMN rotated_at DATETIME(6) NULL COMMENT '当前会话完成令牌轮换的 UTC 时间；NULL 表示尚未轮换或属于旧会话。' AFTER rotated_from_session_id,
  ADD COLUMN revoked_at DATETIME(6) NULL COMMENT '会话被注销、重置、禁用或管理员撤销的 UTC 时间；NULL 表示尚未显式撤销。' AFTER rotated_at,
  ADD COLUMN revocation_reason VARCHAR(190) NULL COMMENT '会话撤销的稳定原因编码或安全摘要；不得保存内部堆栈、Cookie 或原始会话令牌。' AFTER revoked_at,
  ADD COLUMN client_ip_hash CHAR(64) NULL COMMENT '客户端网络地址的带部署密钥摘要，用于异常检测；不保存无需保留的原始 IP。' AFTER revocation_reason,
  ADD COLUMN user_agent_summary VARCHAR(512) NULL COMMENT '经过截断和清洗的客户端类型摘要，用于会话列表与排障；不作为认证凭据。' AFTER client_ip_hash,
  ADD COLUMN device_id_hash CHAR(64) NULL COMMENT '可选设备标识的带部署密钥摘要，用于轮换与撤销关联；不保存原始设备指纹。' AFTER user_agent_summary,
  ADD KEY idx_auth_sessions_absolute_expiry (absolute_expires_at),
  ADD KEY idx_auth_sessions_user_revoked (user_id, revoked_at),
  ADD KEY idx_auth_sessions_rotated_from (rotated_from_session_id),
  ADD CONSTRAINT chk_auth_sessions_absolute_expiry CHECK (absolute_expires_at IS NULL OR expires_at IS NULL OR absolute_expires_at >= expires_at);`,
		`ALTER TABLE yk_media_assets
  ADD COLUMN purpose VARCHAR(32) NULL COMMENT '005 引入的受控资产用途；auth_brand 表示登录品牌资产，NULL 明确保留 002 Builder 资产既有语义。' AFTER owner_id,
  ADD COLUMN visibility VARCHAR(32) NULL COMMENT '认证品牌交付可见性，仅允许 private 或 public；NULL 保留现有 Builder 资产访问语义且不得被公开处理器放行。' AFTER purpose,
  ADD COLUMN derivative_of_asset_id VARCHAR(64) NULL COMMENT '响应式衍生图对应的原始媒体资产 ID；NULL 表示原始对象或旧 Builder 资产，删除安全由品牌引用检查协调。' AFTER sha256,
  ADD COLUMN derivative_variant VARCHAR(64) NULL COMMENT '衍生图稳定规格编码，例如 desktop-1600-webp；仅 derivative_of_asset_id 非空时使用。' AFTER derivative_of_asset_id,
  ADD COLUMN derivative_metadata_json JSON NULL COMMENT '衍生图宽度、像素密度、编码器版本和裁切策略 JSON；不得保存对象存储凭据或临时签名 URL。' AFTER derivative_variant,
  ADD COLUMN safety_scan_status VARCHAR(32) NULL COMMENT '认证品牌资产安全处理状态，仅允许 pending、approved 或 rejected；公开交付只接受 approved。' AFTER derivative_metadata_json,
  ADD COLUMN metadata_sanitized_at DATETIME(6) NULL COMMENT 'EXIF、GPS 和其他非必要 metadata 完成移除的 UTC 时间；NULL 表示尚未验证或旧资产。' AFTER safety_scan_status,
  ADD KEY idx_media_assets_auth_delivery (purpose, visibility, safety_scan_status, status),
  ADD KEY idx_media_assets_derivative_parent (derivative_of_asset_id),
  ADD CONSTRAINT chk_media_assets_auth_purpose CHECK (purpose IS NULL OR purpose = 'auth_brand'),
  ADD CONSTRAINT chk_media_assets_auth_visibility CHECK (visibility IS NULL OR visibility IN ('private', 'public')),
  ADD CONSTRAINT chk_media_assets_derivative_pair CHECK ((derivative_of_asset_id IS NULL AND derivative_variant IS NULL) OR (derivative_of_asset_id IS NOT NULL AND derivative_variant IS NOT NULL)),
  ADD CONSTRAINT chk_media_assets_safety_status CHECK (safety_scan_status IS NULL OR safety_scan_status IN ('pending', 'approved', 'rejected')),
  ADD CONSTRAINT chk_media_assets_auth_metadata CHECK (purpose IS NULL OR (visibility IS NOT NULL AND safety_scan_status IS NOT NULL));`,
	}
	return strings.Join(alterStatements, "\n\n") + "\n\n" + renderSchemaCollection(tables[3:])
}

func authenticationMigrationDownSQL() string {
	return `DROP TABLE IF EXISTS yk_auth_brand_asset_references;
DROP TABLE IF EXISTS yk_auth_brand_configs;
DROP TABLE IF EXISTS yk_auth_challenges;
DROP TABLE IF EXISTS yk_auth_identities;

ALTER TABLE yk_media_assets
  DROP CHECK chk_media_assets_auth_metadata,
  DROP CHECK chk_media_assets_safety_status,
  DROP CHECK chk_media_assets_derivative_pair,
  DROP CHECK chk_media_assets_auth_visibility,
  DROP CHECK chk_media_assets_auth_purpose,
  DROP INDEX idx_media_assets_derivative_parent,
  DROP INDEX idx_media_assets_auth_delivery,
  DROP COLUMN metadata_sanitized_at,
  DROP COLUMN safety_scan_status,
  DROP COLUMN derivative_metadata_json,
  DROP COLUMN derivative_variant,
  DROP COLUMN derivative_of_asset_id,
  DROP COLUMN visibility,
  DROP COLUMN purpose;

ALTER TABLE yk_sessions
  DROP CHECK chk_auth_sessions_absolute_expiry,
  DROP INDEX idx_auth_sessions_rotated_from,
  DROP INDEX idx_auth_sessions_user_revoked,
  DROP INDEX idx_auth_sessions_absolute_expiry,
  DROP COLUMN device_id_hash,
  DROP COLUMN user_agent_summary,
  DROP COLUMN client_ip_hash,
  DROP COLUMN revocation_reason,
  DROP COLUMN revoked_at,
  DROP COLUMN rotated_at,
  DROP COLUMN rotated_from_session_id,
  DROP COLUMN absolute_expires_at,
  DROP COLUMN csrf_hash;

ALTER TABLE yk_users
  DROP INDEX uq_users_normalized_phone,
  DROP INDEX uq_users_normalized_email,
  DROP COLUMN phone_verified_at,
  DROP COLUMN email_verified_at,
  DROP COLUMN password_changed_at,
  DROP COLUMN password_hash_parameters_json,
  DROP COLUMN password_hash_algorithm,
  DROP COLUMN normalized_phone,
  DROP COLUMN normalized_email;

DELETE FROM yk_schema_migrations WHERE version = '005';
`
}
