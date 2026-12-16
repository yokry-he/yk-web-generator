CREATE TABLE IF NOT EXISTS yk_builder_publications (
  id VARCHAR(64) NOT NULL COMMENT '文档稳定 ID，同时作为发布记录主键。每个文档最多发布一个当前版本，无默认值。',
  version_number BIGINT UNSIGNED NOT NULL COMMENT '已发布的文档内版本号，从 1 开始，无默认值。与 id 一同引用同文档的不可变版本，删除该版本时级联清理。',
  PRIMARY KEY (id),
  KEY idx_builder_publications_version (id, version_number),
  CONSTRAINT fk_builder_publications_version FOREIGN KEY (id, version_number) REFERENCES yk_builder_versions (document_id, version_number) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='个人站点当前发布指针。首次发布前没有记录，重新发布只替换版本号。';
