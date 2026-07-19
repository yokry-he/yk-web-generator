CREATE TABLE IF NOT EXISTS themes (
  id VARCHAR(64) NOT NULL COMMENT '主题主键；内置主题为目录稳定 ID，自定义主题为 theme-<uuid> 形式的不可预测 ID。',
  owner_id VARCHAR(64) NOT NULL COMMENT '主题属主平台用户 ID；''system'' 表示平台内置主题，不建立外键以兼容私有化身份源。',
  name VARCHAR(120) NOT NULL COMMENT '主题显示名；仅在列表与编辑器中展示，不作为唯一标识。',
  description VARCHAR(512) NOT NULL DEFAULT '' COMMENT '主题用途说明；缺省为空串，不保存敏感信息。',
  mode VARCHAR(16) NOT NULL DEFAULT 'light' COMMENT '主题模式，仅允许 light、dark 或 dual；dual 表示同时提供明暗两个变体。',
  visibility VARCHAR(16) NOT NULL DEFAULT 'private' COMMENT '主题可见性，仅允许 private 或 public；public 主题可被全部登录用户读取与克隆。',
  type VARCHAR(16) NOT NULL DEFAULT 'custom' COMMENT '主题类型，仅允许 built-in 或 custom；built-in 由服务端 seed 维护且只读。',
  tags JSON NOT NULL COMMENT '主题标签 JSON 数组；用于目录筛选，元素为短字符串。',
  tokens JSON NOT NULL COMMENT '完整 theme/v2 token 文档 JSON；写入前必须通过服务端 theme/v2 校验（含 WCAG 对比度门槛）。',
  component_libraries JSON NOT NULL COMMENT '主题声明适配的组件库稳定 ID JSON 数组，例如 naive-ui、element-plus。',
  seed_color VARCHAR(16) NOT NULL DEFAULT '' COMMENT '生成主题时使用的种子色 hex；内置主题记录 accent 锚点，允许为空串。',
  version INT NOT NULL DEFAULT 1 COMMENT '主题乐观锁版本号，必须大于 0；每次成功更新递增 1 并写入 theme_versions。',
  parent_id VARCHAR(64) NOT NULL DEFAULT '' COMMENT '克隆来源主题 ID；全新主题为''''，不建立自外键以便来源删除后保留审计线索。',
  created_at DATETIME(6) NOT NULL COMMENT '主题创建 UTC 时间，精确到微秒；创建后不得改写。',
  updated_at DATETIME(6) NOT NULL COMMENT '主题最近更新 UTC 时间，精确到微秒；随每次成功更新推进。',
  PRIMARY KEY (id),
  KEY ix_themes_owner (owner_id),
  KEY ix_themes_visibility (visibility),
  CONSTRAINT chk_themes_mode CHECK (mode IN ('light', 'dark', 'dual')),
  CONSTRAINT chk_themes_visibility CHECK (visibility IN ('private', 'public')),
  CONSTRAINT chk_themes_type CHECK (type IN ('built-in', 'custom')),
  CONSTRAINT chk_themes_version CHECK (version > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Theme Studio 主题表；tokens 列保存完整 theme/v2 JSON 文档，内置主题以 owner_id=''system'' 与 type=''built-in'' 标识且只读。';

CREATE TABLE IF NOT EXISTS theme_versions (
  id VARCHAR(64) NOT NULL COMMENT '主题版本主键；应用生成的不可预测字符串 ID，供排障与审计关联。',
  theme_id VARCHAR(64) NOT NULL COMMENT '所属主题 ID，引用 themes.id；不建立外键，由存储层在删除主题时同事务清理。',
  version INT NOT NULL COMMENT '主题内单调递增版本号，必须大于 0；与 themes.version 的成功写入一一对应。',
  tokens JSON NOT NULL COMMENT '该版本完整 theme/v2 token 文档 JSON 快照；创建后不可变。',
  created_by VARCHAR(64) NOT NULL COMMENT '写入该版本的平台用户 ID；不保存会话或令牌信息。',
  created_at DATETIME(6) NOT NULL COMMENT '版本创建 UTC 时间，精确到微秒；创建后不得改写。',
  PRIMARY KEY (id),
  UNIQUE KEY uq_theme_version (theme_id, version),
  CONSTRAINT chk_theme_versions_version CHECK (version > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='主题版本表；同一主题内 version 唯一，快照创建后不可改写，供历史查看与后续回滚能力使用。';
