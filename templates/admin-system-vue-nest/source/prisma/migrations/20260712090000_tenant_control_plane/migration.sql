-- Phase 0 租户控制面与单租户数据兼容迁移（第一阶段：建表、加可空列、回填数据）。
--
-- 业务目标：
-- 1. tenants 是业务数据最高隔离边界，TenantMembership 把全局 User 映射为租户内成员。
-- 2. MembershipRole 替代 user_roles 承载租户内多角色授权；primary_role_id 保留主角色语义。
-- 3. Workspace、Environment 和 TenantSecret 建立后续项目协作、发布目标和密钥托管的控制面基础。
-- 4. 升级前所有单租户数据归入 tenant-admin-bloom，确保部署迁移后不丢数据、不改变现有账号入口。
--
-- 执行与恢复警告：
-- MySQL 的 CREATE TABLE、ALTER TABLE 等 DDL 会隐式提交，本文件不能被当作一个可整体回滚的事务。
-- 执行前必须完成数据库备份，并记录本迁移在 _prisma_migrations 中的状态。若中途失败：
-- 1. 先停止 API 写流量，按下方“阶段完成标记”检查已创建的表、列和已回填数据，禁止直接重复整文件。
-- 2. 若仅数据回填失败，修复异常数据后从对应 UPDATE/INSERT 语句继续；本文件的 INSERT 使用稳定主键或 INSERT IGNORE，可人工核对后重放。
--    若固定长度成员 ID 的预检查失败，主控制面表尚未创建；先核对 users.id 的字节规范和哈希碰撞，再将失败迁移标记 rolled-back 后重试。
-- 3. 若要恢复旧版本，先从备份恢复数据；再按 tenant_secrets -> environments -> workspaces -> membership_roles -> tenant_memberships -> tenants
--    的逆依赖顺序删除新表，并从业务表删除本迁移新增的 tenant_id/code/key/membership_id 列。
-- 4. 确认数据库结构与 _prisma_migrations 记录一致后，再使用 prisma migrate resolve 标记 rolled-back 或重新部署；不得只改迁移记录而保留半成品 DDL。

-- ============================================================================
-- 0. 在任何控制面表 DDL 前验证历史成员 ID 映射。
-- membership- 前缀占 11 字符，SHA-256 十六进制摘要截取 53 字符后总长恒为 64；相同 user_id 在所有回填语句中得到相同 ID。
-- 53 个十六进制字符提供 212 bit 映射空间。迁移仍显式检查长度与当前历史数据集内碰撞，发现异常时用 SIGNAL 阻止任何业务表结构变更。
-- ============================================================================

DROP PROCEDURE IF EXISTS `admin_bloom_20260712090000_raise_membership_mapping_error`;
CREATE PROCEDURE `admin_bloom_20260712090000_raise_membership_mapping_error`(IN `error_message` VARCHAR(128))
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = `error_message`;

SET @membership_mapping_error = CASE
  WHEN EXISTS (
    SELECT 1 FROM `users`
    WHERE CHAR_LENGTH(CONCAT('membership-', LEFT(SHA2(CAST(`id` AS BINARY), 256), 53))) <> 64
    LIMIT 1
  ) THEN '固定成员 ID 长度不是 64，停止迁移'
  WHEN (SELECT COUNT(*) FROM `users`) <> (
    SELECT COUNT(DISTINCT CONCAT('membership-', LEFT(SHA2(CAST(`id` AS BINARY), 256), 53))) FROM `users`
  ) THEN '历史 user_id 的成员哈希发生碰撞，停止迁移'
  ELSE NULL
END;

SET @membership_mapping_statement = IF(
  @membership_mapping_error IS NULL,
  'DO 0',
  CONCAT('CALL `admin_bloom_20260712090000_raise_membership_mapping_error`(', QUOTE(@membership_mapping_error), ')')
);
PREPARE `membership_mapping_check` FROM @membership_mapping_statement;
EXECUTE `membership_mapping_check`;
DEALLOCATE PREPARE `membership_mapping_check`;
DROP PROCEDURE `admin_bloom_20260712090000_raise_membership_mapping_error`;

-- ============================================================================
-- 1. 创建租户控制面表。
-- ============================================================================

CREATE TABLE `tenants` (
  `id` VARCHAR(64) NOT NULL COMMENT '租户稳定主键；用于所有业务表的隔离外键，创建后不可修改',
  `code` VARCHAR(64) NOT NULL COMMENT '租户全局唯一编码；用于域名、日志、配置和运维识别，创建后不可修改',
  `name` VARCHAR(120) NOT NULL COMMENT '租户展示名称，可由租户管理员修改',
  `status` VARCHAR(32) NOT NULL DEFAULT 'active' COMMENT '租户状态：active=正常，disabled=停用，archived=归档',
  `plan_code` VARCHAR(64) NOT NULL COMMENT '套餐编码；由后续计费与配额模块解释，本阶段默认 default',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '租户创建时间',
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '租户最后更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `tenants_code_key` (`code`),
  KEY `idx_tenants_status` (`status`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT='租户控制面主表；平台内全部租户业务数据的最高隔离边界';

CREATE TABLE `tenant_memberships` (
  `id` VARCHAR(64) NOT NULL COMMENT '租户成员稳定主键；历史账号使用 membership- + 53 位 SHA-256 前缀确定性映射，避免原 user_id 长度溢出',
  `tenant_id` VARCHAR(64) NOT NULL COMMENT '成员所属租户，关联 tenants.id',
  `user_id` VARCHAR(64) NOT NULL COMMENT '平台级账号，关联 users.id；一个账号可加入多个租户',
  `primary_role_id` VARCHAR(64) NULL COMMENT '租户内主角色；第一阶段先保存数据，第二阶段添加包含 tenant_id 的复合外键',
  `status` VARCHAR(32) NOT NULL DEFAULT 'active' COMMENT '成员状态：active=正常，disabled=停用，invited=待接受邀请',
  `is_default` BOOLEAN NOT NULL DEFAULT false COMMENT '是否为账号默认进入的租户；单租户历史账号全部回填为 true',
  `default_user_slot` VARCHAR(64) NULL COMMENT '默认成员唯一槽；第一阶段为默认成员回填 user_id，第二阶段添加 BINARY 一致性 CHECK 和全局唯一键',
  `expires_at` DATETIME(3) NULL COMMENT '临时成员授权过期时间；为空表示不自动过期',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '成员关系创建时间',
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '成员关系最后更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_memberships_tenant_user` (`tenant_id`, `user_id`),
  UNIQUE KEY `uk_memberships_tenant_id` (`tenant_id`, `id`),
  UNIQUE KEY `uk_memberships_tenant_id_user` (`tenant_id`, `id`, `user_id`),
  KEY `idx_memberships_user_status` (`user_id`, `status`),
  KEY `idx_memberships_tenant_status` (`tenant_id`, `status`),
  CONSTRAINT `tenant_memberships_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `tenant_memberships_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT='平台账号在租户内的成员身份；认证会话、员工和角色授权均引用本表';

CREATE TABLE `membership_roles` (
  `tenant_id` VARCHAR(64) NOT NULL COMMENT '授权所属租户；参与复合主键和同租户外键校验',
  `membership_id` VARCHAR(64) NOT NULL COMMENT '被授权的租户成员 ID',
  `role_id` VARCHAR(64) NOT NULL COMMENT '授予的租户角色 ID；第二阶段添加 tenant_id + role_id 复合外键',
  `assigned_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '授权创建时间，用于审计和权限变更追踪',
  PRIMARY KEY (`tenant_id`, `membership_id`, `role_id`),
  KEY `idx_membership_roles_role_id` (`role_id`),
  CONSTRAINT `membership_roles_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `membership_roles_tenant_id_membership_id_fkey` FOREIGN KEY (`tenant_id`, `membership_id`) REFERENCES `tenant_memberships` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT='租户成员多角色授权；权限集合以成员全部角色的并集为准';

CREATE TABLE `workspaces` (
  `id` VARCHAR(64) NOT NULL COMMENT '工作空间稳定主键',
  `tenant_id` VARCHAR(64) NOT NULL COMMENT '工作空间所属租户，关联 tenants.id',
  `code` VARCHAR(64) NOT NULL COMMENT '租户内唯一工作空间编码，用于 URL、配置和 API 参数',
  `name` VARCHAR(120) NOT NULL COMMENT '工作空间展示名称',
  `status` VARCHAR(32) NOT NULL DEFAULT 'active' COMMENT '工作空间状态：active、disabled、archived',
  `is_default` BOOLEAN NOT NULL DEFAULT false COMMENT '是否为租户默认工作空间',
  `default_tenant_slot` VARCHAR(64) NULL COMMENT '默认工作空间唯一槽；第一阶段为默认工作空间回填 tenant_id，第二阶段添加 BINARY 一致性 CHECK 和唯一键',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '最后更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_workspaces_tenant_code` (`tenant_id`, `code`),
  UNIQUE KEY `uk_workspaces_tenant_id` (`tenant_id`, `id`),
  KEY `idx_workspaces_tenant_status` (`tenant_id`, `status`),
  CONSTRAINT `workspaces_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT='租户内部的应用或团队协作边界，不承担跨租户隔离职责';

CREATE TABLE `environments` (
  `id` VARCHAR(64) NOT NULL COMMENT '环境稳定主键',
  `tenant_id` VARCHAR(64) NOT NULL COMMENT '环境所属租户，关联 tenants.id',
  `code` VARCHAR(32) NOT NULL COMMENT '租户内唯一环境编码：development、testing、production 等',
  `name` VARCHAR(80) NOT NULL COMMENT '环境展示名称',
  `type` VARCHAR(32) NOT NULL COMMENT '环境类别：development、testing、production；便于策略和权限判断',
  `status` VARCHAR(32) NOT NULL DEFAULT 'active' COMMENT '环境状态：active、disabled、archived',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '最后更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_environments_tenant_code` (`tenant_id`, `code`),
  UNIQUE KEY `uk_environments_tenant_id` (`tenant_id`, `id`),
  CONSTRAINT `environments_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT='租户发布环境元数据；不直接保存连接凭据';

CREATE TABLE `tenant_secrets` (
  `id` VARCHAR(64) NOT NULL COMMENT '租户密钥记录主键',
  `tenant_id` VARCHAR(64) NOT NULL COMMENT '密钥所属租户；所有读取必须先校验当前租户上下文',
  `workspace_id` VARCHAR(64) NULL COMMENT '可选工作空间 ID；与 environment_id 组合表达密钥作用域',
  `environment_id` VARCHAR(64) NULL COMMENT '可选环境 ID；与 workspace_id 组合表达密钥作用域',
  `scope_key` VARCHAR(180) NOT NULL COMMENT '规范范围键：tenant、workspace:<id>、environment:<id> 或 workspace:<id>:environment:<id>',
  `key` VARCHAR(120) NOT NULL COMMENT '密钥业务名称，例如 database.url；不是秘密值本身',
  `cipher_text` LONGBLOB NOT NULL COMMENT 'AES-256-GCM 加密后的密文；禁止存储或记录明文',
  `iv` VARBINARY(12) NOT NULL COMMENT 'AES-GCM 12 字节随机 IV；每次加密必须重新生成且不可复用',
  `auth_tag` VARBINARY(16) NOT NULL COMMENT 'AES-GCM 16 字节认证标签，用于检测密文篡改',
  `key_version` INT NOT NULL DEFAULT 1 COMMENT '加密主密钥版本；轮换时用于选择正确的解密材料',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '密钥记录创建时间',
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '密钥最后轮换或更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_tenant_secrets_scope_key` (`tenant_id`, `scope_key`, `key`),
  KEY `idx_tenant_secrets_tenant_id` (`tenant_id`),
  CONSTRAINT `tenant_secrets_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `tenant_secrets_tenant_id_workspace_id_fkey` FOREIGN KEY (`tenant_id`, `workspace_id`) REFERENCES `workspaces` (`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `tenant_secrets_tenant_id_environment_id_fkey` FOREIGN KEY (`tenant_id`, `environment_id`) REFERENCES `environments` (`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `ck_tenant_secrets_scope` CHECK (
    (`workspace_id` IS NULL AND `environment_id` IS NULL AND BINARY `scope_key` = BINARY 'tenant')
    OR (`workspace_id` IS NOT NULL AND `environment_id` IS NULL AND BINARY `scope_key` = BINARY CONCAT('workspace:', `workspace_id`))
    OR (`workspace_id` IS NULL AND `environment_id` IS NOT NULL AND BINARY `scope_key` = BINARY CONCAT('environment:', `environment_id`))
    OR (`workspace_id` IS NOT NULL AND `environment_id` IS NOT NULL AND BINARY `scope_key` = BINARY CONCAT('workspace:', `workspace_id`, ':environment:', `environment_id`))
  ),
  CONSTRAINT `ck_tenant_secrets_cipher_shape` CHECK (
    OCTET_LENGTH(`cipher_text`) > 0
    AND OCTET_LENGTH(`iv`) = 12
    AND OCTET_LENGTH(`auth_tag`) = 16
    AND `key_version` >= 1
  )
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT='租户、工作空间及环境密钥密文；scope_key 由数据库约束为规范范围';

-- 阶段完成标记 A：以上六张表均应存在，且外键只指向升级前已经存在或本阶段先创建的稳定对象。

-- ============================================================================
-- 2. 创建默认租户，承接升级前全部单租户数据。
-- ============================================================================

INSERT INTO `tenants` (`id`, `code`, `name`, `status`, `plan_code`)
VALUES ('tenant-admin-bloom', 'admin-bloom', 'Admin Bloom', 'active', 'default');

-- ============================================================================
-- 3. 先增加可空隔离列和转换辅助列。
-- 禁止在本阶段直接声明 NOT NULL：已有行尚未回填，先收紧会使迁移立即失败。
-- ============================================================================

ALTER TABLE `dashboard_metrics` ADD COLUMN `tenant_id` VARCHAR(64) NULL COMMENT '指标所属租户；第一阶段回填后由第二阶段改为非空并添加外键';
ALTER TABLE `dashboard_trend_points` ADD COLUMN `tenant_id` VARCHAR(64) NULL COMMENT '趋势点所属租户；第一阶段允许为空以兼容已有行';
ALTER TABLE `dashboard_queue_items` ADD COLUMN `tenant_id` VARCHAR(64) NULL COMMENT '待办队列项所属租户；第一阶段允许为空以兼容已有行';
ALTER TABLE `orders` ADD COLUMN `tenant_id` VARCHAR(64) NULL COMMENT '订单所属租户；所有后续查询必须带租户条件';
ALTER TABLE `customers` ADD COLUMN `tenant_id` VARCHAR(64) NULL COMMENT '客户所属租户；所有后续查询必须带租户条件';
ALTER TABLE `roles`
  ADD COLUMN `tenant_id` VARCHAR(64) NULL COMMENT '角色所属租户；第一阶段回填后添加同租户授权外键',
  ADD COLUMN `code` VARCHAR(64) NULL COMMENT '角色稳定编码；历史数据使用 id 回填，后续在租户内唯一且不可随展示名称变化';
ALTER TABLE `system_resources` ADD COLUMN `tenant_id` VARCHAR(64) NULL COMMENT '资源所属租户；资源树父子关系将在第二阶段改为租户复合外键';
ALTER TABLE `role_resources` ADD COLUMN `tenant_id` VARCHAR(64) NULL COMMENT '角色资源授权所属租户；第二阶段加入复合主键及同租户外键';
ALTER TABLE `organizations` ADD COLUMN `tenant_id` VARCHAR(64) NULL COMMENT '组织所属租户；组织树父子关系将在第二阶段校验租户一致性';
ALTER TABLE `departments` ADD COLUMN `tenant_id` VARCHAR(64) NULL COMMENT '部门所属租户；第二阶段与组织、父部门建立租户复合外键';
ALTER TABLE `employees`
  ADD COLUMN `tenant_id` VARCHAR(64) NULL COMMENT '员工所属租户；第二阶段改为非空并添加外键',
  ADD COLUMN `membership_id` VARCHAR(64) NULL COMMENT '员工绑定的租户成员；由旧 user_id 转换而来，允许未绑定登录账号的员工为空';
ALTER TABLE `audit_logs` ADD COLUMN `tenant_id` VARCHAR(64) NULL COMMENT '业务操作审计所属租户；历史审计统一归入默认租户';
ALTER TABLE `admin_settings`
  ADD COLUMN `tenant_id` VARCHAR(64) NULL COMMENT '设置所属租户；第二阶段改为非空',
  ADD COLUMN `key` VARCHAR(32) NULL DEFAULT 'default' COMMENT '租户内设置分组键；历史单例配置回填为 default';
ALTER TABLE `integrations` ADD COLUMN `tenant_id` VARCHAR(64) NULL COMMENT '外部集成所属租户；密钥不得存入本表';
ALTER TABLE `login_audits`
  ADD COLUMN `tenant_id` VARCHAR(64) NULL COMMENT '登录审计关联租户；失败登录可能尚未识别租户，因此最终仍允许为空',
  ADD COLUMN `membership_id` VARCHAR(64) NULL COMMENT '登录审计关联成员；无法识别账号或租户时允许为空';
ALTER TABLE `sessions`
  ADD COLUMN `tenant_id` VARCHAR(64) NULL COMMENT '会话所属租户；回填完成后第二阶段改为非空',
  ADD COLUMN `membership_id` VARCHAR(64) NULL COMMENT '会话对应的租户成员；回填完成后第二阶段改为非空';

-- 阶段完成标记 B：此时新隔离列仍允许 NULL，应用尚不应切换到新 schema 写入。

-- ============================================================================
-- 4. 把所有升级前业务数据归入默认租户，并回填新增的稳定业务键。
-- ============================================================================

UPDATE `dashboard_metrics` SET `tenant_id` = 'tenant-admin-bloom' WHERE `tenant_id` IS NULL;
UPDATE `dashboard_trend_points` SET `tenant_id` = 'tenant-admin-bloom' WHERE `tenant_id` IS NULL;
UPDATE `dashboard_queue_items` SET `tenant_id` = 'tenant-admin-bloom' WHERE `tenant_id` IS NULL;
UPDATE `orders` SET `tenant_id` = 'tenant-admin-bloom' WHERE `tenant_id` IS NULL;
UPDATE `customers` SET `tenant_id` = 'tenant-admin-bloom' WHERE `tenant_id` IS NULL;
UPDATE `roles`
SET `tenant_id` = COALESCE(`tenant_id`, 'tenant-admin-bloom'),
    `code` = COALESCE(NULLIF(`code`, ''), `id`);
UPDATE `system_resources` SET `tenant_id` = 'tenant-admin-bloom' WHERE `tenant_id` IS NULL;
UPDATE `role_resources` SET `tenant_id` = 'tenant-admin-bloom' WHERE `tenant_id` IS NULL;
UPDATE `organizations` SET `tenant_id` = 'tenant-admin-bloom' WHERE `tenant_id` IS NULL;
UPDATE `departments` SET `tenant_id` = 'tenant-admin-bloom' WHERE `tenant_id` IS NULL;
UPDATE `employees` SET `tenant_id` = 'tenant-admin-bloom' WHERE `tenant_id` IS NULL;
UPDATE `audit_logs` SET `tenant_id` = 'tenant-admin-bloom' WHERE `tenant_id` IS NULL;
UPDATE `admin_settings`
SET `tenant_id` = COALESCE(`tenant_id`, 'tenant-admin-bloom'),
    `key` = COALESCE(NULLIF(`key`, ''), 'default');
UPDATE `integrations` SET `tenant_id` = 'tenant-admin-bloom' WHERE `tenant_id` IS NULL;
UPDATE `sessions` SET `tenant_id` = 'tenant-admin-bloom' WHERE `tenant_id` IS NULL;

-- ============================================================================
-- 5. 为每个已有全局账号创建默认租户成员。
-- 映射规则固定为 membership- + LEFT(SHA2(CAST(user_id AS BINARY), 256), 53)，无论旧 user_id 长度如何，结果都恰好为 64 字符。
-- 文件顶部已在任何控制面业务 DDL 前验证当前 users 数据集没有映射碰撞；后续所有 JOIN/回填必须复用完全相同的表达式。
-- ============================================================================

INSERT INTO `tenant_memberships` (
  `id`, `tenant_id`, `user_id`, `primary_role_id`, `status`, `is_default`, `default_user_slot`, `created_at`, `updated_at`
)
SELECT
  CONCAT('membership-', LEFT(SHA2(CAST(`users`.`id` AS BINARY), 256), 53)),
  'tenant-admin-bloom',
  `users`.`id`,
  NULL,
  CASE WHEN `users`.`status` = 'active' THEN 'active' ELSE 'disabled' END,
  true,
  `users`.`id`,
  `users`.`created_at`,
  `users`.`updated_at`
FROM `users`;

-- ============================================================================
-- 6. 把旧多角色授权复制到成员授权，并回填主角色。
-- INSERT IGNORE 的第二条语句兜底保证 users.role_id 即使未出现在 user_roles 中也不会丢失。
-- ============================================================================

INSERT INTO `membership_roles` (`tenant_id`, `membership_id`, `role_id`, `assigned_at`)
SELECT
  'tenant-admin-bloom',
  CONCAT('membership-', LEFT(SHA2(CAST(`user_roles`.`user_id` AS BINARY), 256), 53)),
  `user_roles`.`role_id`,
  `user_roles`.`assigned_at`
FROM `user_roles`;

INSERT IGNORE INTO `membership_roles` (`tenant_id`, `membership_id`, `role_id`, `assigned_at`)
SELECT
  'tenant-admin-bloom',
  CONCAT('membership-', LEFT(SHA2(CAST(`users`.`id` AS BINARY), 256), 53)),
  `users`.`role_id`,
  `users`.`created_at`
FROM `users`;

UPDATE `tenant_memberships`
INNER JOIN `users` ON `users`.`id` = `tenant_memberships`.`user_id`
SET `tenant_memberships`.`primary_role_id` = `users`.`role_id`
WHERE `tenant_memberships`.`tenant_id` = 'tenant-admin-bloom';

-- ============================================================================
-- 7. 把 Employee、Session、LoginAudit 从全局 user 语义转换到租户成员语义。
-- Employee.user_id 在本阶段保留，便于核对；第二阶段验证 membership_id 后再删除旧关系。
-- ============================================================================

UPDATE `employees`
INNER JOIN `tenant_memberships`
  ON `tenant_memberships`.`tenant_id` = `employees`.`tenant_id`
 AND `tenant_memberships`.`user_id` = `employees`.`user_id`
SET `employees`.`membership_id` = `tenant_memberships`.`id`
WHERE `employees`.`user_id` IS NOT NULL;

UPDATE `sessions`
INNER JOIN `tenant_memberships`
  ON `tenant_memberships`.`tenant_id` = `sessions`.`tenant_id`
 AND `tenant_memberships`.`user_id` = `sessions`.`user_id`
SET `sessions`.`membership_id` = `tenant_memberships`.`id`;

UPDATE `login_audits`
INNER JOIN `tenant_memberships`
  ON `tenant_memberships`.`tenant_id` = 'tenant-admin-bloom'
 AND `tenant_memberships`.`user_id` = `login_audits`.`user_id`
SET `login_audits`.`tenant_id` = `tenant_memberships`.`tenant_id`,
    `login_audits`.`membership_id` = `tenant_memberships`.`id`
WHERE `login_audits`.`user_id` IS NOT NULL;

-- ============================================================================
-- 8. 为默认租户创建默认工作空间和 development/testing/production 环境。
-- 稳定主键使重建、审计和后续 Task 3 种子数据能够可靠引用这些控制面对象。
-- ============================================================================

INSERT INTO `workspaces` (`id`, `tenant_id`, `code`, `name`, `status`, `is_default`, `default_tenant_slot`)
VALUES ('workspace-admin-bloom-default', 'tenant-admin-bloom', 'default', '默认工作空间', 'active', true, 'tenant-admin-bloom');

INSERT INTO `environments` (`id`, `tenant_id`, `code`, `name`, `type`, `status`)
VALUES
  ('environment-admin-bloom-development', 'tenant-admin-bloom', 'development', '开发环境', 'development', 'active'),
  ('environment-admin-bloom-testing', 'tenant-admin-bloom', 'testing', '测试环境', 'testing', 'active'),
  ('environment-admin-bloom-production', 'tenant-admin-bloom', 'production', '生产环境', 'production', 'active');

-- 阶段完成标记 C：第一阶段结束时，业务 tenant_id 和 Session.membership_id 应已全部回填；
-- LoginAudit 的 tenant_id/membership_id 必须同时为空或同时非空；成员非空时 user_id 必须存在且三者匹配。无法识别账号的失败登录保持三列都为空，已识别账号但未选租户时允许仅 user_id 非空。Employee.membership_id 按业务允许为空。
-- 第二阶段迁移会再次执行显式断言，只有数据完整时才会收紧 NOT NULL、唯一键和跨租户复合外键。
