-- YK Web Generator private deployment asset model.
-- MySQL 8.x compatible baseline for platform users, governed assets, projects,
-- preview sessions, deployments, and audit events.

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(64) NOT NULL,
  email VARCHAR(190) NOT NULL,
  display_name VARCHAR(190) NOT NULL,
  role_id VARCHAR(64) NULL,
  password_hash VARCHAR(255) NOT NULL,
  status VARCHAR(80) NOT NULL,
  last_login_at DATETIME NULL,
  created_at DATETIME NULL,
  updated_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_users_email (email),
  KEY idx_users_role_id (role_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS roles (
  id VARCHAR(64) NOT NULL,
  name VARCHAR(190) NOT NULL,
  label VARCHAR(190) NOT NULL,
  description TEXT NULL,
  permission_codes_json JSON NOT NULL,
  created_at DATETIME NULL,
  updated_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_roles_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS permissions (
  id VARCHAR(64) NOT NULL,
  code VARCHAR(120) NOT NULL,
  label VARCHAR(190) NOT NULL,
  scope VARCHAR(80) NOT NULL,
  description TEXT NULL,
  created_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_permissions_code (code),
  KEY idx_permissions_scope (scope)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS sessions (
  id VARCHAR(64) NOT NULL,
  user_id VARCHAR(64) NULL,
  token_hash VARCHAR(255) NOT NULL,
  status VARCHAR(80) NOT NULL,
  expires_at DATETIME NULL,
  last_seen_at DATETIME NULL,
  created_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_sessions_user_id (user_id),
  KEY idx_sessions_token_hash (token_hash),
  KEY idx_sessions_expires_at (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS template_families (
  id VARCHAR(64) NOT NULL,
  label VARCHAR(190) NOT NULL,
  category VARCHAR(80) NOT NULL,
  description TEXT NULL,
  examples_json JSON NOT NULL,
  use_cases_json JSON NOT NULL,
  tags_json JSON NOT NULL,
  created_at DATETIME NULL,
  updated_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_template_families_category (category)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS templates (
  id VARCHAR(64) NOT NULL,
  family_id VARCHAR(64) NULL,
  prototype VARCHAR(80) NOT NULL,
  label VARCHAR(190) NOT NULL,
  description TEXT NULL,
  category VARCHAR(80) NOT NULL,
  status VARCHAR(80) NOT NULL,
  version VARCHAR(80) NOT NULL,
  owner VARCHAR(190) NOT NULL,
  risk_level VARCHAR(80) NOT NULL,
  asset_json JSON NOT NULL,
  created_at DATETIME NULL,
  updated_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_templates_family_id (family_id),
  KEY idx_templates_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS template_versions (
  id VARCHAR(64) NOT NULL,
  template_id VARCHAR(64) NULL,
  version VARCHAR(80) NOT NULL,
  status VARCHAR(80) NOT NULL,
  asset_json JSON NOT NULL,
  created_by VARCHAR(64) NULL,
  created_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_template_versions_template_id (template_id),
  KEY idx_template_versions_version (version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS industry_packs (
  id VARCHAR(64) NOT NULL,
  label VARCHAR(190) NOT NULL,
  description TEXT NULL,
  sectors_json JSON NOT NULL,
  recommended_families_json JSON NOT NULL,
  default_variables_json JSON NOT NULL,
  sections_json JSON NOT NULL,
  presets_json JSON NOT NULL,
  created_at DATETIME NULL,
  updated_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_industry_packs_label (label)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS presets (
  id VARCHAR(64) NOT NULL,
  label VARCHAR(190) NOT NULL,
  description TEXT NULL,
  status VARCHAR(80) NOT NULL,
  tags_json JSON NOT NULL,
  asset_json JSON NOT NULL,
  created_at DATETIME NULL,
  updated_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_presets_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS themes (
  id VARCHAR(64) NOT NULL,
  label VARCHAR(190) NOT NULL,
  mode VARCHAR(80) NOT NULL,
  type VARCHAR(80) NOT NULL,
  tokens_json JSON NOT NULL,
  tags_json JSON NOT NULL,
  created_at DATETIME NULL,
  updated_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_themes_mode (mode),
  KEY idx_themes_type (type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS projects (
  id VARCHAR(64) NOT NULL,
  name VARCHAR(190) NOT NULL,
  description TEXT NULL,
  template_id VARCHAR(64) NULL,
  industry_pack_id VARCHAR(64) NULL,
  stack_json JSON NOT NULL,
  features_json JSON NOT NULL,
  variables_json JSON NOT NULL,
  status VARCHAR(80) NOT NULL,
  created_by VARCHAR(64) NULL,
  created_at DATETIME NULL,
  updated_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_projects_template_id (template_id),
  KEY idx_projects_industry_pack_id (industry_pack_id),
  KEY idx_projects_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS generation_runs (
  id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NULL,
  mode VARCHAR(80) NOT NULL,
  status VARCHAR(80) NOT NULL,
  quality_json JSON NOT NULL,
  artifact_path VARCHAR(512) NULL,
  file_count INT NULL,
  created_by VARCHAR(64) NULL,
  created_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_generation_runs_project_id (project_id),
  KEY idx_generation_runs_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS preview_sessions (
  id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NULL,
  status VARCHAR(80) NOT NULL,
  url VARCHAR(512) NULL,
  runtime VARCHAR(80) NOT NULL,
  pid INT NULL,
  port INT NULL,
  command_json JSON NOT NULL,
  workspace_dir VARCHAR(512) NULL,
  log_path VARCHAR(512) NULL,
  file_count INT NULL,
  expires_at DATETIME NULL,
  created_by VARCHAR(64) NULL,
  created_at DATETIME NULL,
  updated_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_preview_sessions_project_id (project_id),
  KEY idx_preview_sessions_status (status),
  KEY idx_preview_sessions_expires_at (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS deploy_targets (
  id VARCHAR(64) NOT NULL,
  name VARCHAR(190) NOT NULL,
  type VARCHAR(80) NOT NULL,
  status VARCHAR(80) NOT NULL,
  description TEXT NULL,
  host VARCHAR(190) NOT NULL,
  port INT NULL,
  url VARCHAR(512) NULL,
  username VARCHAR(190) NOT NULL,
  credential_ref VARCHAR(64) NULL,
  settings_json JSON NOT NULL,
  created_by VARCHAR(64) NULL,
  created_at DATETIME NULL,
  updated_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_deploy_targets_type (type),
  KEY idx_deploy_targets_host (host),
  KEY idx_deploy_targets_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS deployment_runs (
  id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NULL,
  deploy_target_id VARCHAR(64) NULL,
  target_name VARCHAR(190) NOT NULL,
  target_type VARCHAR(80) NOT NULL,
  status VARCHAR(80) NOT NULL,
  runtime VARCHAR(80) NOT NULL,
  url VARCHAR(512) NULL,
  pid INT NULL,
  port INT NULL,
  command_json JSON NOT NULL,
  workspace_dir VARCHAR(512) NULL,
  artifact_path VARCHAR(512) NULL,
  log_path VARCHAR(512) NULL,
  file_count INT NULL,
  created_by VARCHAR(64) NULL,
  created_at DATETIME NULL,
  updated_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_deployment_runs_project_id (project_id),
  KEY idx_deployment_runs_deploy_target_id (deploy_target_id),
  KEY idx_deployment_runs_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS audit_events (
  id VARCHAR(64) NOT NULL,
  actor_id VARCHAR(64) NULL,
  action VARCHAR(80) NOT NULL,
  resource_type VARCHAR(80) NOT NULL,
  resource_id VARCHAR(190) NOT NULL,
  detail_json JSON NOT NULL,
  created_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_audit_events_actor_id (actor_id),
  KEY idx_audit_events_action (action),
  KEY idx_audit_events_resource_type (resource_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
