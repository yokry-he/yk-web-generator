CREATE TABLE IF NOT EXISTS yk_studio_projects (
  id BINARY(16) NOT NULL COMMENT '内部随机主键，非空，无默认值，创建时生成，不作为对外项目 ID。',
  owner_id VARBINARY(256) NOT NULL COMMENT '服务端 authn 会话中的 yk_users.id，非空，无默认值，最多 64 个 UTF-8 字符，逐字节比较，逻辑引用无外键或级联。',
  project_id VARBINARY(256) NOT NULL COMMENT '对外项目 ID，非空，无默认值，最多 256 个 UTF-8 字节，同一所有者下按字节唯一，跨账号可重复。',
  document_json JSON NOT NULL COMMENT '完整草稿对象，非空，无默认值，包含软归档状态，恢复时整份替换，不用文档字段授权。',
  revision BIGINT NOT NULL COMMENT '修订号，非空，无默认值，创建为 1，按所有者、项目及预期修订号条件更新，每次成功加 1。',
  updated_ms BIGINT NOT NULL COMMENT '最后保存的 Unix 毫秒正整数，非空，无默认值，由服务端写入，列表同毫秒按项目 ID 倒序。',
  PRIMARY KEY (id),
  UNIQUE KEY uq_studio_projects_owner_project (owner_id, project_id),
  KEY idx_studio_projects_recent (owner_id, updated_ms, project_id),
  CONSTRAINT chk_studio_projects_revision CHECK (revision > 0),
  CONSTRAINT chk_studio_projects_updated CHECK (updated_ms > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Studio 项目最新草稿，初始为空，不回填旧项目。按所有者和项目唯一定位，按所有者、修改时间及项目倒序列出。';
