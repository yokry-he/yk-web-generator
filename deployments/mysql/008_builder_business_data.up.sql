CREATE TABLE IF NOT EXISTS yk_business_connections (
  id VARCHAR(64) NOT NULL COMMENT '服务端生成的连接 ID，非空全局唯一，无默认值。',
  document_id VARCHAR(64) NOT NULL COMMENT '拥有连接的 Builder 文档。非空，删除文档时级联清理连接与查询。',
  name VARCHAR(100) NOT NULL COMMENT '管理员填写的连接名称，非空，无默认值，允许重名。',
  host_name VARCHAR(253) NOT NULL COMMENT 'MySQL TCP 主机名或 IP，非空，无默认值。',
  port_number INT UNSIGNED NOT NULL COMMENT 'TCP 端口，非空，服务端接受 1 至 65535。',
  database_name VARCHAR(64) NOT NULL COMMENT '业务数据库名，非空，仅允许受限标识符。',
  user_name VARCHAR(32) NOT NULL COMMENT '业务库只读账号名称，非空，无默认值。',
  secret_ref VARCHAR(128) NOT NULL COMMENT '服务进程环境中的专用密码引用，非空，无默认值。',
  enabled TINYINT(1) NOT NULL COMMENT '1 表示允许执行，0 表示停用；非空，创建接口默认启用。',
  PRIMARY KEY (id),
  KEY idx_business_connections_doc (document_id),
  CONSTRAINT fk_business_connection_doc FOREIGN KEY (document_id) REFERENCES yk_builder_documents (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='项目业务库连接。连接目标创建后固定，可停用或轮换引用的环境密钥。';

CREATE TABLE IF NOT EXISTS yk_business_queries (
  id VARCHAR(64) NOT NULL COMMENT '查询修订 ID，非空全局唯一；页面保存此 ID，重复登记产生新修订。',
  connection_id VARCHAR(64) NOT NULL COMMENT '查询使用的不可变连接，非空；删除连接时级联清理所属查询。',
  definition_json JSON NOT NULL COMMENT '非空查询声明，无默认值。包含名称、连接 ID、表、列、有序投影、可选等值筛选与升序字段、公开许可。',
  PRIMARY KEY (id),
  KEY idx_business_queries_connection (connection_id),
  CONSTRAINT fk_business_query_connection FOREIGN KEY (connection_id) REFERENCES yk_business_connections (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='不可变的项目命名查询。项目由所属连接确定，每次登记分配独立修订 ID。';
