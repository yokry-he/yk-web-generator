-- YK Web Generator private deployment asset model.
-- MySQL 8.x compatible baseline for platform users, governed assets, projects,
-- preview sessions, deployments, and audit events.

CREATE TABLE IF NOT EXISTS yk_users (
  id VARCHAR(64) NOT NULL COMMENT '主键 ID，使用业务可读的稳定字符串标识。',
  email VARCHAR(190) NOT NULL COMMENT '平台用户登录邮箱，私有化部署内应保持唯一。',
  display_name VARCHAR(190) NOT NULL COMMENT '平台用户显示名称，用于界面展示和审计识别。',
  role_id VARCHAR(64) NULL COMMENT '用户关联的平台角色 ID，对应 yk_roles.id。',
  password_hash VARCHAR(255) NOT NULL COMMENT '用户密码哈希值，只保存不可逆哈希，不保存明文密码。',
  status VARCHAR(80) NOT NULL COMMENT '记录状态，如 active、draft、published、running、failed、stopped 等。',
  last_login_at DATETIME NULL COMMENT '用户最近一次成功登录时间。',
  created_at DATETIME NULL COMMENT '记录创建时间。',
  updated_at DATETIME NULL COMMENT '记录最后更新时间。',
  PRIMARY KEY (id),
  KEY idx_yk_users_email (email),
  KEY idx_yk_users_role_id (role_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='平台用户账号表，保存私有化部署控制台的登录身份、角色归属和账号状态。';

CREATE TABLE IF NOT EXISTS yk_roles (
  id VARCHAR(64) NOT NULL COMMENT '主键 ID，使用业务可读的稳定字符串标识。',
  name VARCHAR(190) NOT NULL COMMENT '内部名称或业务名称，用于后台识别。',
  label VARCHAR(190) NOT NULL COMMENT '面向用户展示的名称。',
  description TEXT NULL COMMENT '业务描述，说明该记录的用途和适用范围。',
  permission_codes_json JSON NOT NULL COMMENT '角色包含的权限编码 JSON 数组，对应 yk_permissions.code。',
  created_at DATETIME NULL COMMENT '记录创建时间。',
  updated_at DATETIME NULL COMMENT '记录最后更新时间。',
  PRIMARY KEY (id),
  KEY idx_yk_roles_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='平台角色表，定义管理员、模板维护者、部署操作员等角色及其权限集合。';

CREATE TABLE IF NOT EXISTS yk_permissions (
  id VARCHAR(64) NOT NULL COMMENT '主键 ID，使用业务可读的稳定字符串标识。',
  code VARCHAR(120) NOT NULL COMMENT '稳定权限编码，后端接口授权时使用。',
  label VARCHAR(190) NOT NULL COMMENT '面向用户展示的名称。',
  scope VARCHAR(80) NOT NULL COMMENT '权限所属业务域，如 templates、projects、deployments、settings。',
  description TEXT NULL COMMENT '业务描述，说明该记录的用途和适用范围。',
  created_at DATETIME NULL COMMENT '记录创建时间。',
  PRIMARY KEY (id),
  KEY idx_yk_permissions_code (code),
  KEY idx_yk_permissions_scope (scope)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='平台权限点表，记录可被角色引用的稳定权限编码，用于后端接口授权。';

CREATE TABLE IF NOT EXISTS yk_sessions (
  id VARCHAR(64) NOT NULL COMMENT '主键 ID，使用业务可读的稳定字符串标识。',
  user_id VARCHAR(64) NULL COMMENT '会话所属用户 ID，对应 yk_users.id。',
  token_hash VARCHAR(255) NOT NULL COMMENT '会话令牌哈希值，只保存哈希，不保存浏览器持有的原始令牌。',
  status VARCHAR(80) NOT NULL COMMENT '记录状态，如 active、draft、published、running、failed、stopped 等。',
  expires_at DATETIME NULL COMMENT '会话或预览任务过期时间，用于自动失效和清理。',
  last_seen_at DATETIME NULL COMMENT '会话最近一次被验证或访问的时间。',
  created_at DATETIME NULL COMMENT '记录创建时间。',
  PRIMARY KEY (id),
  KEY idx_yk_sessions_user_id (user_id),
  KEY idx_yk_sessions_token_hash (token_hash),
  KEY idx_yk_sessions_expires_at (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='平台登录会话表，保存服务端会话状态、过期时间和最近访问时间。';

CREATE TABLE IF NOT EXISTS yk_template_families (
  id VARCHAR(64) NOT NULL COMMENT '主键 ID，使用业务可读的稳定字符串标识。',
  label VARCHAR(190) NOT NULL COMMENT '面向用户展示的名称。',
  category VARCHAR(80) NOT NULL COMMENT '资产分类，用于目录筛选和治理分组。',
  description TEXT NULL COMMENT '业务描述，说明该记录的用途和适用范围。',
  examples_json JSON NOT NULL COMMENT '模板家族示例 JSON 数组，描述典型页面或项目类型。',
  use_cases_json JSON NOT NULL COMMENT '适用场景 JSON 数组，用于推荐和筛选。',
  tags_json JSON NOT NULL COMMENT '标签 JSON 数组，用于搜索、筛选和治理标记。',
  created_at DATETIME NULL COMMENT '记录创建时间。',
  updated_at DATETIME NULL COMMENT '记录最后更新时间。',
  PRIMARY KEY (id),
  KEY idx_yk_template_families_category (category)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='模板家族表，按官网、门户、电商、看板等产品类型组织模板资产。';

CREATE TABLE IF NOT EXISTS yk_templates (
  id VARCHAR(64) NOT NULL COMMENT '主键 ID，使用业务可读的稳定字符串标识。',
  family_id VARCHAR(64) NULL COMMENT '模板所属家族 ID，对应 yk_template_families.id。',
  prototype VARCHAR(80) NOT NULL COMMENT '模板原型类型，如 official-site、admin-system、tool-site。',
  label VARCHAR(190) NOT NULL COMMENT '面向用户展示的名称。',
  description TEXT NULL COMMENT '业务描述，说明该记录的用途和适用范围。',
  category VARCHAR(80) NOT NULL COMMENT '资产分类，用于目录筛选和治理分组。',
  status VARCHAR(80) NOT NULL COMMENT '记录状态，如 active、draft、published、running、failed、stopped 等。',
  version VARCHAR(80) NOT NULL COMMENT '模板或资产版本号，用于发布、回滚和兼容性判断。',
  owner VARCHAR(190) NOT NULL COMMENT '资产负责人或维护团队。',
  risk_level VARCHAR(80) NOT NULL COMMENT '模板风险等级，用于私有化交付前的治理检查。',
  asset_json JSON NOT NULL COMMENT '完整资产快照 JSON，保存模板、预设或主题的结构化元数据。',
  created_at DATETIME NULL COMMENT '记录创建时间。',
  updated_at DATETIME NULL COMMENT '记录最后更新时间。',
  PRIMARY KEY (id),
  KEY idx_yk_templates_family_id (family_id),
  KEY idx_yk_templates_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='模板资产主表，保存模板原型、版本、负责人、风险等级和完整资产元数据。';

CREATE TABLE IF NOT EXISTS yk_template_versions (
  id VARCHAR(64) NOT NULL COMMENT '主键 ID，使用业务可读的稳定字符串标识。',
  template_id VARCHAR(64) NULL COMMENT '关联模板 ID，对应 yk_templates.id。',
  version VARCHAR(80) NOT NULL COMMENT '模板或资产版本号，用于发布、回滚和兼容性判断。',
  status VARCHAR(80) NOT NULL COMMENT '记录状态，如 active、draft、published、running、failed、stopped 等。',
  asset_json JSON NOT NULL COMMENT '完整资产快照 JSON，保存模板、预设或主题的结构化元数据。',
  created_by VARCHAR(64) NULL COMMENT '创建该记录的平台用户 ID，用于权限过滤和审计追踪。',
  created_at DATETIME NULL COMMENT '记录创建时间。',
  PRIMARY KEY (id),
  KEY idx_yk_template_versions_template_id (template_id),
  KEY idx_yk_template_versions_version (version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='模板版本表，记录每次发布或评审的模板快照，支持回滚和治理审计。';

CREATE TABLE IF NOT EXISTS yk_industry_packs (
  id VARCHAR(64) NOT NULL COMMENT '主键 ID，使用业务可读的稳定字符串标识。',
  label VARCHAR(190) NOT NULL COMMENT '面向用户展示的名称。',
  description TEXT NULL COMMENT '业务描述，说明该记录的用途和适用范围。',
  sectors_json JSON NOT NULL COMMENT '行业细分 JSON 数组，如教育、制造、餐饮等。',
  recommended_families_json JSON NOT NULL COMMENT '推荐模板家族 JSON 数组，用于行业包默认推荐。',
  default_variables_json JSON NOT NULL COMMENT '行业包默认变量 JSON，用于填充品牌、文案和业务字段。',
  sections_json JSON NOT NULL COMMENT '行业推荐页面区块 JSON，用于生成内容结构。',
  presets_json JSON NOT NULL COMMENT '行业默认功能预设 JSON 数组。',
  created_at DATETIME NULL COMMENT '记录创建时间。',
  updated_at DATETIME NULL COMMENT '记录最后更新时间。',
  PRIMARY KEY (id),
  KEY idx_yk_industry_packs_label (label)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='行业包表，为教育、制造、餐饮等行业保存默认变量、推荐模板和预设组合。';

CREATE TABLE IF NOT EXISTS yk_presets (
  id VARCHAR(64) NOT NULL COMMENT '主键 ID，使用业务可读的稳定字符串标识。',
  label VARCHAR(190) NOT NULL COMMENT '面向用户展示的名称。',
  description TEXT NULL COMMENT '业务描述，说明该记录的用途和适用范围。',
  status VARCHAR(80) NOT NULL COMMENT '记录状态，如 active、draft、published、running、failed、stopped 等。',
  tags_json JSON NOT NULL COMMENT '标签 JSON 数组，用于搜索、筛选和治理标记。',
  asset_json JSON NOT NULL COMMENT '完整资产快照 JSON，保存模板、预设或主题的结构化元数据。',
  created_at DATETIME NULL COMMENT '记录创建时间。',
  updated_at DATETIME NULL COMMENT '记录最后更新时间。',
  PRIMARY KEY (id),
  KEY idx_yk_presets_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='功能预设表，保存登录外壳、国际化、数据表格、分析卡片等可组合功能能力。';

CREATE TABLE IF NOT EXISTS yk_themes (
  id VARCHAR(64) NOT NULL COMMENT '主键 ID，使用业务可读的稳定字符串标识。',
  label VARCHAR(190) NOT NULL COMMENT '面向用户展示的名称。',
  mode VARCHAR(80) NOT NULL COMMENT '运行或主题模式，如 light、dark、download、local。',
  type VARCHAR(80) NOT NULL COMMENT '资产或部署目标类型，用于区分不同实现方式。',
  tokens_json JSON NOT NULL COMMENT '设计 Token JSON，包含颜色、字体、间距等主题变量。',
  tags_json JSON NOT NULL COMMENT '标签 JSON 数组，用于搜索、筛选和治理标记。',
  created_at DATETIME NULL COMMENT '记录创建时间。',
  updated_at DATETIME NULL COMMENT '记录最后更新时间。',
  PRIMARY KEY (id),
  KEY idx_yk_themes_mode (mode),
  KEY idx_yk_themes_type (type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='主题资产表，保存内置和自定义设计 Token 主题，用于生成项目的视觉风格。';

CREATE TABLE IF NOT EXISTS yk_projects (
  id VARCHAR(64) NOT NULL COMMENT '主键 ID，使用业务可读的稳定字符串标识。',
  name VARCHAR(190) NOT NULL COMMENT '内部名称或业务名称，用于后台识别。',
  description TEXT NULL COMMENT '业务描述，说明该记录的用途和适用范围。',
  template_id VARCHAR(64) NULL COMMENT '关联模板 ID，对应 yk_templates.id。',
  industry_pack_id VARCHAR(64) NULL COMMENT '项目使用的行业包 ID，对应 yk_industry_packs.id。',
  stack_json JSON NOT NULL COMMENT '项目技术栈 JSON，记录前端、后端和兼容性选择。',
  features_json JSON NOT NULL COMMENT '项目功能选择 JSON，记录登录、看板、数据表等功能项。',
  variables_json JSON NOT NULL COMMENT '项目变量 JSON，保存模板宏替换所需的品牌、文案和配置。',
  status VARCHAR(80) NOT NULL COMMENT '记录状态，如 active、draft、published、running、failed、stopped 等。',
  created_by VARCHAR(64) NULL COMMENT '创建该记录的平台用户 ID，用于权限过滤和审计追踪。',
  created_at DATETIME NULL COMMENT '记录创建时间。',
  updated_at DATETIME NULL COMMENT '记录最后更新时间。',
  PRIMARY KEY (id),
  KEY idx_yk_projects_template_id (template_id),
  KEY idx_yk_projects_industry_pack_id (industry_pack_id),
  KEY idx_yk_projects_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='项目记录表，保存每次生成的项目意图、选中的模板/行业包/技术栈和变量。';

CREATE TABLE IF NOT EXISTS yk_generation_runs (
  id VARCHAR(64) NOT NULL COMMENT '主键 ID，使用业务可读的稳定字符串标识。',
  project_id VARCHAR(64) NULL COMMENT '关联项目 ID，对应 yk_projects.id。',
  mode VARCHAR(80) NOT NULL COMMENT '运行或主题模式，如 light、dark、download、local。',
  status VARCHAR(80) NOT NULL COMMENT '记录状态，如 active、draft、published、running、failed、stopped 等。',
  quality_json JSON NOT NULL COMMENT '生成质量检查 JSON，记录宏覆盖、文件数量、主题选择等结果。',
  artifact_path VARCHAR(512) NULL COMMENT '生成或部署产物路径，用于下载、部署和排查。',
  file_count INT NULL COMMENT '本次生成、预览或部署涉及的文件数量。',
  created_by VARCHAR(64) NULL COMMENT '创建该记录的平台用户 ID，用于权限过滤和审计追踪。',
  created_at DATETIME NULL COMMENT '记录创建时间。',
  PRIMARY KEY (id),
  KEY idx_yk_generation_runs_project_id (project_id),
  KEY idx_yk_generation_runs_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='生成运行记录表，记录生成、打包、本地写入等动作的质量检查结果和产物路径。';

CREATE TABLE IF NOT EXISTS yk_preview_sessions (
  id VARCHAR(64) NOT NULL COMMENT '主键 ID，使用业务可读的稳定字符串标识。',
  project_id VARCHAR(64) NULL COMMENT '关联项目 ID，对应 yk_projects.id。',
  status VARCHAR(80) NOT NULL COMMENT '记录状态，如 active、draft、published、running、failed、stopped 等。',
  url VARCHAR(512) NULL COMMENT '预览或部署后的访问地址。',
  runtime VARCHAR(80) NOT NULL COMMENT '执行运行时类型，如 static-preview、local-static。',
  pid INT NULL COMMENT '本地运行进程 ID，用于停止和排查。',
  port INT NULL COMMENT '本地预览或部署进程监听端口。',
  command_json JSON NOT NULL COMMENT '启动命令 JSON 数组，用于审计、排查和复现。',
  workspace_dir VARCHAR(512) NULL COMMENT '运行工作目录，保存临时预览或部署文件。',
  log_path VARCHAR(512) NULL COMMENT '任务日志文件路径。',
  file_count INT NULL COMMENT '本次生成、预览或部署涉及的文件数量。',
  expires_at DATETIME NULL COMMENT '会话或预览任务过期时间，用于自动失效和清理。',
  created_by VARCHAR(64) NULL COMMENT '创建该记录的平台用户 ID，用于权限过滤和审计追踪。',
  created_at DATETIME NULL COMMENT '记录创建时间。',
  updated_at DATETIME NULL COMMENT '记录最后更新时间。',
  PRIMARY KEY (id),
  KEY idx_yk_preview_sessions_project_id (project_id),
  KEY idx_yk_preview_sessions_status (status),
  KEY idx_yk_preview_sessions_expires_at (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='预览会话表，记录本地预览进程、端口、工作目录、日志和过期清理状态。';

CREATE TABLE IF NOT EXISTS yk_deploy_targets (
  id VARCHAR(64) NOT NULL COMMENT '主键 ID，使用业务可读的稳定字符串标识。',
  name VARCHAR(190) NOT NULL COMMENT '内部名称或业务名称，用于后台识别。',
  type VARCHAR(80) NOT NULL COMMENT '资产或部署目标类型，用于区分不同实现方式。',
  status VARCHAR(80) NOT NULL COMMENT '记录状态，如 active、draft、published、running、failed、stopped 等。',
  description TEXT NULL COMMENT '业务描述，说明该记录的用途和适用范围。',
  host VARCHAR(190) NOT NULL COMMENT '部署目标主机地址。',
  port INT NULL COMMENT '本地预览或部署进程监听端口。',
  url VARCHAR(512) NULL COMMENT '预览或部署后的访问地址。',
  username VARCHAR(190) NOT NULL COMMENT '连接部署目标时使用的用户名。',
  credential_ref VARCHAR(64) NULL COMMENT '部署凭据引用，不直接保存密钥明文。',
  settings_json JSON NOT NULL COMMENT '部署目标配置 JSON，用于保存路径、环境变量等扩展设置。',
  created_by VARCHAR(64) NULL COMMENT '创建该记录的平台用户 ID，用于权限过滤和审计追踪。',
  created_at DATETIME NULL COMMENT '记录创建时间。',
  updated_at DATETIME NULL COMMENT '记录最后更新时间。',
  PRIMARY KEY (id),
  KEY idx_yk_deploy_targets_type (type),
  KEY idx_yk_deploy_targets_host (host),
  KEY idx_yk_deploy_targets_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='部署目标表，保存本地静态、Docker、SSH 等私有化部署目标及连接配置引用。';

CREATE TABLE IF NOT EXISTS yk_deployment_runs (
  id VARCHAR(64) NOT NULL COMMENT '主键 ID，使用业务可读的稳定字符串标识。',
  project_id VARCHAR(64) NULL COMMENT '关联项目 ID，对应 yk_projects.id。',
  deploy_target_id VARCHAR(64) NULL COMMENT '关联部署目标 ID，对应 yk_deploy_targets.id。',
  target_name VARCHAR(190) NOT NULL COMMENT '部署目标显示名称，作为运行快照保存。',
  target_type VARCHAR(80) NOT NULL COMMENT '部署目标类型快照，如 local-static、local-docker、ssh。',
  status VARCHAR(80) NOT NULL COMMENT '记录状态，如 active、draft、published、running、failed、stopped 等。',
  runtime VARCHAR(80) NOT NULL COMMENT '执行运行时类型，如 static-preview、local-static。',
  url VARCHAR(512) NULL COMMENT '预览或部署后的访问地址。',
  pid INT NULL COMMENT '本地运行进程 ID，用于停止和排查。',
  port INT NULL COMMENT '本地预览或部署进程监听端口。',
  command_json JSON NOT NULL COMMENT '启动命令 JSON 数组，用于审计、排查和复现。',
  workspace_dir VARCHAR(512) NULL COMMENT '运行工作目录，保存临时预览或部署文件。',
  artifact_path VARCHAR(512) NULL COMMENT '生成或部署产物路径，用于下载、部署和排查。',
  log_path VARCHAR(512) NULL COMMENT '任务日志文件路径。',
  file_count INT NULL COMMENT '本次生成、预览或部署涉及的文件数量。',
  created_by VARCHAR(64) NULL COMMENT '创建该记录的平台用户 ID，用于权限过滤和审计追踪。',
  created_at DATETIME NULL COMMENT '记录创建时间。',
  updated_at DATETIME NULL COMMENT '记录最后更新时间。',
  PRIMARY KEY (id),
  KEY idx_yk_deployment_runs_project_id (project_id),
  KEY idx_yk_deployment_runs_deploy_target_id (deploy_target_id),
  KEY idx_yk_deployment_runs_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='部署运行记录表，记录每次部署尝试的目标、进程、日志、产物路径和访问地址。';

CREATE TABLE IF NOT EXISTS yk_audit_events (
  id VARCHAR(64) NOT NULL COMMENT '主键 ID，使用业务可读的稳定字符串标识。',
  actor_id VARCHAR(64) NULL COMMENT '执行动作的平台用户 ID。',
  action VARCHAR(80) NOT NULL COMMENT '审计动作编码，如 auth.login、projects.generate、deployments.run。',
  resource_type VARCHAR(80) NOT NULL COMMENT '被操作资源类型，如 user、template、project、deployment。',
  resource_id VARCHAR(190) NOT NULL COMMENT '被操作资源 ID 或业务标识。',
  detail_json JSON NOT NULL COMMENT '审计详情 JSON，保存错误原因、目标地址、模板 ID 等上下文。',
  created_at DATETIME NULL COMMENT '记录创建时间。',
  PRIMARY KEY (id),
  KEY idx_yk_audit_events_actor_id (actor_id),
  KEY idx_yk_audit_events_action (action),
  KEY idx_yk_audit_events_resource_type (resource_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='审计事件表，记录用户、权限、模板、生成、预览、部署等关键动作的安全审计轨迹。';
