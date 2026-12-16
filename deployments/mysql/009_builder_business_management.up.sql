CREATE TABLE IF NOT EXISTS yk_business_actions (
  id VARCHAR(64) NOT NULL COMMENT '动作修订的全局唯一 ID，非空，无默认值，由服务端分配。',
  connection_id VARCHAR(64) NOT NULL COMMENT '绑定连接 ID，非空，无默认值。连接所属文档决定项目范围；删除连接时级联删除动作。',
  definition_json JSON NOT NULL COMMENT '不可变的动作名称、连接 ID、业务表及五列映射，非空，无默认值。',
  PRIMARY KEY (id),
  KEY idx_business_actions_connection (connection_id),
  CONSTRAINT fk_business_action_connection FOREIGN KEY (connection_id) REFERENCES yk_business_connections (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='项目商品维护动作。发布版本绑定动作 ID，重新登记生成新 ID。';

CREATE TABLE IF NOT EXISTS yk_business_members (
  id VARCHAR(64) NOT NULL COMMENT '成员授权记录的全局唯一 ID，非空，无默认值，由服务端分配。',
  document_id VARCHAR(64) NOT NULL COMMENT '管理页所属文档 ID，非空，无默认值；删除文档时级联清理授权。',
  user_id VARCHAR(64) NOT NULL COMMENT '被授权的平台账号 ID，非空，无默认值；删除账号时级联清理授权。',
  access_level VARCHAR(8) NOT NULL COMMENT '已发布管理页权限，非空，无默认值。read 允许查看，edit 允许查看与更新。',
  PRIMARY KEY (id),
  UNIQUE KEY uq_business_members_doc_user (document_id, user_id),
  KEY idx_business_members_user (user_id),
  CONSTRAINT fk_business_member_document FOREIGN KEY (document_id) REFERENCES yk_builder_documents (id) ON DELETE CASCADE,
  CONSTRAINT fk_business_member_user FOREIGN KEY (user_id) REFERENCES yk_users (id) ON DELETE CASCADE,
  CONSTRAINT chk_business_member_access CHECK (access_level IN ('read', 'edit'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='管理页成员授权。在同一文档中每个账号最多有一条，撤销时删除该条。';
