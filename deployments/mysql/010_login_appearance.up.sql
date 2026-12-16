CREATE TABLE IF NOT EXISTS yk_login_appearance (
  id TINYINT UNSIGNED NOT NULL COMMENT '单行主键，非空，无默认值，固定为 1。读取及并发首次发布通过此主键定位。',
  enabled_ids_json JSON NOT NULL COMMENT '有序内置主题 ID 字符串数组，非空，无默认值，至少包含一项且不可重复。引用随应用分发的资源，无外键。',
  default_id VARCHAR(64) NOT NULL COMMENT '平台默认主题 ID，非空，无默认值，须属于同一行的启用列表，由发布服务校验。',
  revision INT UNSIGNED NOT NULL COMMENT '已发布修订号，非空，无默认值，从 1 起逐次递增，写入方用上次读取的值检测并发覆盖。',
  PRIMARY KEY (id),
  CONSTRAINT chk_login_appearance_singleton CHECK (id = 1),
  CONSTRAINT chk_login_appearance_revision CHECK (revision > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='平台登录主题发布策略，仅保存最新快照，无历史数据需要回填。';
