-- 支持用户多角色授权。
-- 业务背景：
-- 1. 原 users.role_id 只能表达一个用户一个角色，无法覆盖真实后台中“主岗位 + 临时权限 + 跨部门协作”的授权场景。
-- 2. 新增 user_roles 作为用户与角色的多对多授权关系表，权限计算以用户所有授权角色的权限并集为准。
-- 3. users.role_id 暂时保留为主角色字段，用于兼容旧接口、JWT 主角色、列表默认展示和已有数据迁移；后续如果产品完全切换到多角色，可再做废弃迁移。
--
-- 数据约束：
-- - user_id 必须引用 users.id，用户删除时级联删除授权关系。
-- - role_id 必须引用 roles.id，角色删除时级联删除授权关系。
-- - user_id + role_id 是复合主键，防止同一用户重复授予同一角色。
-- - assigned_at 记录授权关系创建时间，用于后续扩展审计或授权有效期。

CREATE TABLE `user_roles` (
  `user_id` VARCHAR(64) NOT NULL COMMENT '被授权用户 ID，关联 users.id',
  `role_id` VARCHAR(64) NOT NULL COMMENT '授予的角色 ID，关联 roles.id',
  `assigned_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '授权关系创建时间',
  PRIMARY KEY (`user_id`, `role_id`),
  KEY `idx_user_roles_role_id` (`role_id`),
  CONSTRAINT `user_roles_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `user_roles_role_id_fkey` FOREIGN KEY (`role_id`) REFERENCES `roles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 历史数据回填：
-- 每个已有用户至少把 users.role_id 迁移为一条 user_roles 授权关系，保证升级后登录权限和页面展示不丢失。
INSERT INTO `user_roles` (`user_id`, `role_id`)
SELECT `id`, `role_id`
FROM `users`;
