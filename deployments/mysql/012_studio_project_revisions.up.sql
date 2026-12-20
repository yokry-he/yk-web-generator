CREATE TABLE IF NOT EXISTS yk_studio_project_revisions (
  id BINARY(16) NOT NULL COMMENT '快照内部随机主键，非空，无默认值，写入时生成，不对外暴露。',
  project_key BINARY(16) NOT NULL COMMENT '引用 yk_studio_projects.id，非空，无默认值，禁止级联更新或删除，不是对外项目 ID。',
  revision BIGINT NOT NULL COMMENT '项目原修订号，正整数，非空，无默认值，同项目内唯一，首次补录可大于 1。',
  updated_ms BIGINT NOT NULL COMMENT '原稿保存时的 Unix 毫秒正整数，非空，无默认值，允许同毫秒多次保存。',
  document_json JSON NOT NULL COMMENT '原稿完整对象，含设计、内嵌素材和归档状态，非空，无默认值，不从文档取账号。',
  PRIMARY KEY (id),
  UNIQUE KEY uq_studio_project_revision (project_key, revision),
  CONSTRAINT fk_studio_revision_project FOREIGN KEY (project_key) REFERENCES yk_studio_projects (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_studio_revision_number CHECK (revision > 0),
  CONSTRAINT chk_studio_revision_updated CHECK (updated_ms > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Studio 项目完整快照。按项目内部主键和修订号唯一定位、倒序读取和淘汰，归属由项目表确定。升级时不批量回填。';
