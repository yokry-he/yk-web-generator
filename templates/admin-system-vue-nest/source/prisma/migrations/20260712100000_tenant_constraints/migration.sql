-- Phase 0 租户约束收口迁移（第二阶段：断言、非空、唯一键、外键和旧授权模型清理）。
--
-- 执行前提：20260712090000_tenant_control_plane 已完整回填默认租户、成员、授权、会话和员工绑定。
-- 本文件先使用 SIGNAL SQLSTATE '45000' 检查关键数据；任何断言失败都必须先修复数据，不得删除断言或强行改列。
--
-- MySQL DDL 与人工恢复说明：
-- ALTER TABLE、DROP TABLE 等 DDL 会隐式提交，因此本文件不能整体事务回滚。执行前必须备份数据库并停止 API 写流量。
-- 若中途失败，应按以下步骤人工恢复：
-- 1. 查询 information_schema.columns/statistics/referential_constraints，确认执行停在哪个“阶段完成标记”。
-- 2. 若只完成 NOT NULL 或索引变更，优先修复剩余数据并从下一条未执行语句继续，不要盲目重放已成功的 ADD INDEX/ADD CONSTRAINT。
--    若迁移被数据断言的 SIGNAL 阻止，临时 admin_bloom_20260712100000_raise_tenant_constraint_error 过程可能尚未删除；重试前可人工 DROP PROCEDURE IF EXISTS，文件也会在创建前兜底清理。
-- 3. 若必须回退旧应用，先从备份恢复 user_roles、users.role_id 和 employees.user_id 的数据，再按外键逆序删除本迁移新增的复合外键和租户索引，
--    最后把业务 tenant_id/Session.membership_id 改回可空；仅重新建空列不能恢复旧授权语义。
-- 4. 若 DROP user_roles 或 DROP users.role_id 已完成，推荐直接恢复整库备份，而不是手工猜测多角色授权；这些删除操作不可由 DDL 自动撤销。
-- 5. 结构与数据恢复完成后再使用 prisma migrate resolve 修正 _prisma_migrations 状态；禁止只修改迁移记录。

-- ============================================================================
-- 1. 数据完整性断言。
-- 使用临时存储过程是为了在 MySQL 中执行条件 SIGNAL；过程在检查后立即删除，不属于业务 schema。
-- LoginAudit 的 tenant_id/membership_id 允许同时为空，但禁止只填写一列；成员已知时 user_id 也必须存在并匹配成员。Employee.membership_id 允许未绑定账号时为空。
-- ============================================================================

-- Prisma migrate 不解释 mysql 客户端专用的 DELIMITER 指令，因此这里使用“单语句存储过程 + 动态 CALL”。
-- 存储过程主体只有一条 SIGNAL，不需要复合 BEGIN/END 或自定义分隔符；PREPARE 最终只准备 CALL 或 DO 0。
DROP PROCEDURE IF EXISTS `admin_bloom_20260712100000_raise_tenant_constraint_error`;
CREATE PROCEDURE `admin_bloom_20260712100000_raise_tenant_constraint_error`(IN `error_message` VARCHAR(128))
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = `error_message`;

SET @tenant_constraint_error = CASE
  WHEN EXISTS (SELECT 1 FROM `dashboard_metrics` WHERE `tenant_id` IS NULL LIMIT 1)
    THEN 'dashboard_metrics.tenant_id 尚未回填'
  WHEN EXISTS (SELECT 1 FROM `dashboard_trend_points` WHERE `tenant_id` IS NULL LIMIT 1)
    THEN 'dashboard_trend_points.tenant_id 尚未回填'
  WHEN EXISTS (SELECT 1 FROM `dashboard_queue_items` WHERE `tenant_id` IS NULL LIMIT 1)
    THEN 'dashboard_queue_items.tenant_id 尚未回填'
  WHEN EXISTS (SELECT 1 FROM `orders` WHERE `tenant_id` IS NULL LIMIT 1)
    THEN 'orders.tenant_id 尚未回填'
  WHEN EXISTS (SELECT 1 FROM `customers` WHERE `tenant_id` IS NULL LIMIT 1)
    THEN 'customers.tenant_id 尚未回填'
  WHEN EXISTS (SELECT 1 FROM `roles` WHERE `tenant_id` IS NULL OR `code` IS NULL OR `code` = '' LIMIT 1)
    THEN 'roles 租户或稳定 code 尚未回填'
  WHEN EXISTS (SELECT 1 FROM `system_resources` WHERE `tenant_id` IS NULL LIMIT 1)
    THEN 'system_resources.tenant_id 尚未回填'
  WHEN EXISTS (SELECT 1 FROM `role_resources` WHERE `tenant_id` IS NULL LIMIT 1)
    THEN 'role_resources.tenant_id 尚未回填'
  WHEN EXISTS (SELECT 1 FROM `organizations` WHERE `tenant_id` IS NULL LIMIT 1)
    THEN 'organizations.tenant_id 尚未回填'
  WHEN EXISTS (SELECT 1 FROM `departments` WHERE `tenant_id` IS NULL LIMIT 1)
    THEN 'departments.tenant_id 尚未回填'
  WHEN EXISTS (SELECT 1 FROM `employees` WHERE `tenant_id` IS NULL LIMIT 1)
    THEN 'employees.tenant_id 尚未回填'
  WHEN EXISTS (SELECT 1 FROM `audit_logs` WHERE `tenant_id` IS NULL LIMIT 1)
    THEN 'audit_logs.tenant_id 尚未回填'
  WHEN EXISTS (SELECT 1 FROM `admin_settings` WHERE `tenant_id` IS NULL OR `key` IS NULL OR `key` = '' LIMIT 1)
    THEN 'admin_settings 租户或 key 尚未回填'
  WHEN EXISTS (SELECT 1 FROM `integrations` WHERE `tenant_id` IS NULL LIMIT 1)
    THEN 'integrations.tenant_id 尚未回填'
  WHEN EXISTS (SELECT 1 FROM `sessions` WHERE `tenant_id` IS NULL OR `membership_id` IS NULL LIMIT 1)
    THEN 'sessions 租户或成员尚未回填'
  WHEN EXISTS (SELECT 1 FROM `employees` WHERE `user_id` IS NOT NULL AND `membership_id` IS NULL LIMIT 1)
    THEN 'employees.user_id 未转换为 membership_id'
  WHEN EXISTS (
    SELECT 1 FROM `login_audits`
    WHERE (`tenant_id` IS NULL) <> (`membership_id` IS NULL)
    LIMIT 1
  ) THEN 'LoginAudit 的 tenant_id 与 membership_id 必须同时为空或同时非空'
  WHEN EXISTS (
    SELECT 1 FROM `login_audits`
    WHERE `membership_id` IS NOT NULL AND `user_id` IS NULL
    LIMIT 1
  ) THEN 'LoginAudit 已识别成员但 user_id 为空'
  WHEN EXISTS (
    SELECT 1 FROM `login_audits`
    WHERE NOT (
      BINARY `status` = BINARY 'success'
      OR BINARY `status` = BINARY 'failure'
    )
    LIMIT 1
  ) THEN 'LoginAudit.status 必须逐字节等于 success 或 failure'
  WHEN EXISTS (
    SELECT 1 FROM `login_audits`
    WHERE BINARY `status` = BINARY 'success'
      AND (`tenant_id` IS NULL OR `membership_id` IS NULL OR `user_id` IS NULL)
    LIMIT 1
  ) THEN '成功 LoginAudit 必须包含租户、成员和用户完整主体'
  WHEN EXISTS (
    SELECT 1 FROM `tenant_memberships`
    WHERE (`is_default` = true AND (`default_user_slot` IS NULL OR BINARY `default_user_slot` <> BINARY `user_id`))
       OR (`is_default` = false AND `default_user_slot` IS NOT NULL)
    LIMIT 1
  ) THEN 'TenantMembership 默认槽与 is_default/user_id 不一致'
  WHEN EXISTS (
    SELECT 1 FROM `workspaces`
    WHERE (`is_default` = true AND (`default_tenant_slot` IS NULL OR BINARY `default_tenant_slot` <> BINARY `tenant_id`))
       OR (`is_default` = false AND `default_tenant_slot` IS NOT NULL)
    LIMIT 1
  ) THEN 'Workspace 默认槽与 is_default/tenant_id 不一致'
  WHEN EXISTS (
    SELECT 1 FROM `tenant_memberships` AS `tm`
    INNER JOIN `roles` AS `r` ON `r`.`id` = `tm`.`primary_role_id`
    WHERE `tm`.`primary_role_id` IS NOT NULL AND `r`.`tenant_id` <> `tm`.`tenant_id` LIMIT 1
  ) THEN '成员主角色存在跨租户引用'
  WHEN EXISTS (
    SELECT 1 FROM `membership_roles` AS `mr`
    INNER JOIN `tenant_memberships` AS `tm` ON `tm`.`id` = `mr`.`membership_id`
    INNER JOIN `roles` AS `r` ON `r`.`id` = `mr`.`role_id`
    WHERE `tm`.`tenant_id` <> `mr`.`tenant_id` OR `r`.`tenant_id` <> `mr`.`tenant_id` LIMIT 1
  ) THEN '成员角色授权存在跨租户引用'
  WHEN EXISTS (
    SELECT 1 FROM `role_resources` AS `rr`
    INNER JOIN `roles` AS `r` ON `r`.`id` = `rr`.`role_id`
    INNER JOIN `system_resources` AS `sr` ON `sr`.`id` = `rr`.`resource_id`
    WHERE `r`.`tenant_id` <> `rr`.`tenant_id` OR `sr`.`tenant_id` <> `rr`.`tenant_id` LIMIT 1
  ) THEN '角色资源授权存在跨租户引用'
  WHEN EXISTS (
    SELECT 1 FROM `sessions` AS `s`
    INNER JOIN `tenant_memberships` AS `tm` ON `tm`.`id` = `s`.`membership_id`
    WHERE `tm`.`tenant_id` <> `s`.`tenant_id` OR `tm`.`user_id` <> `s`.`user_id` LIMIT 1
  ) THEN 'Session 的租户、成员与用户不一致'
  WHEN EXISTS (
    SELECT 1 FROM `employees` AS `e`
    INNER JOIN `tenant_memberships` AS `tm` ON `tm`.`id` = `e`.`membership_id`
    WHERE `e`.`membership_id` IS NOT NULL AND `tm`.`tenant_id` <> `e`.`tenant_id` LIMIT 1
  ) THEN 'Employee 成员绑定存在跨租户引用'
  WHEN EXISTS (
    SELECT 1 FROM `login_audits` AS `la`
    LEFT JOIN `tenant_memberships` AS `tm`
      ON `tm`.`tenant_id` = `la`.`tenant_id`
     AND `tm`.`id` = `la`.`membership_id`
     AND `tm`.`user_id` = `la`.`user_id`
    WHERE `la`.`membership_id` IS NOT NULL
      AND `tm`.`id` IS NULL LIMIT 1
  ) THEN 'LoginAudit 的租户、成员与用户不一致'
  ELSE NULL
END;

SET @tenant_constraint_statement = IF(
  @tenant_constraint_error IS NULL,
  'DO 0',
  CONCAT('CALL `admin_bloom_20260712100000_raise_tenant_constraint_error`(', QUOTE(@tenant_constraint_error), ')')
);
PREPARE `tenant_constraint_check` FROM @tenant_constraint_statement;
EXECUTE `tenant_constraint_check`;
DEALLOCATE PREPARE `tenant_constraint_check`;
DROP PROCEDURE `admin_bloom_20260712100000_raise_tenant_constraint_error`;

-- 阶段完成标记 A：所有将收紧为 NOT NULL 的列均已回填，关键同租户关系已通过数据断言。

-- ============================================================================
-- 2. 收紧租户业务表 tenant_id，创建租户索引、支撑复合唯一键和租户外键。
-- ============================================================================

-- MySQL 没有 partial unique index，因此用“可空唯一槽 + CHECK”表达唯一默认项。
-- false 行的槽必须为 NULL，允许任意数量非默认记录；true 行的槽必须以 BINARY 逐字节等于业务归属键，唯一索引据此限制一个账号/租户只有一个默认项。
-- 两个 CHECK 引用的 user_id/tenant_id 外键在第一阶段已使用 RESTRICT；这是 MySQL 8.4 对 CHECK 引用级联外键列的兼容要求。
ALTER TABLE `tenant_memberships`
  ADD UNIQUE INDEX `uk_memberships_default_user_slot` (`default_user_slot`),
  ADD CONSTRAINT `ck_memberships_default_user_slot` CHECK (
    (`is_default` = false AND `default_user_slot` IS NULL)
    OR (`is_default` = true AND `default_user_slot` IS NOT NULL AND BINARY `default_user_slot` = BINARY `user_id`)
  );

ALTER TABLE `workspaces`
  ADD UNIQUE INDEX `uk_workspaces_default_tenant_slot` (`default_tenant_slot`),
  ADD CONSTRAINT `ck_workspaces_default_tenant_slot` CHECK (
    (`is_default` = false AND `default_tenant_slot` IS NULL)
    OR (`is_default` = true AND `default_tenant_slot` IS NOT NULL AND BINARY `default_tenant_slot` = BINARY `tenant_id`)
  );

-- 先移除旧的单列层级/授权外键；随后会用包含 tenant_id 的复合外键替代。
ALTER TABLE `system_resources` DROP FOREIGN KEY `system_resources_parent_id_fkey`;
ALTER TABLE `role_resources`
  DROP FOREIGN KEY `role_resources_role_id_fkey`,
  DROP FOREIGN KEY `role_resources_resource_id_fkey`;
ALTER TABLE `organizations` DROP FOREIGN KEY `organizations_parent_id_fkey`;
ALTER TABLE `departments`
  DROP FOREIGN KEY `departments_organization_id_fkey`,
  DROP FOREIGN KEY `departments_parent_id_fkey`;
ALTER TABLE `employees`
  DROP FOREIGN KEY `employees_organization_id_fkey`,
  DROP FOREIGN KEY `employees_department_id_fkey`;

-- tenant_id 统一改为非空；字段注释同步说明业务含义和迁移原因。
ALTER TABLE `dashboard_metrics` MODIFY COLUMN `tenant_id` VARCHAR(64) NOT NULL COMMENT '指标所属租户；查询、更新和删除必须携带当前租户条件';
ALTER TABLE `dashboard_trend_points` MODIFY COLUMN `tenant_id` VARCHAR(64) NOT NULL COMMENT '趋势点所属租户；用于工作台数据隔离';
ALTER TABLE `dashboard_queue_items` MODIFY COLUMN `tenant_id` VARCHAR(64) NOT NULL COMMENT '待办队列项所属租户；用于工作台数据隔离';
ALTER TABLE `orders` MODIFY COLUMN `tenant_id` VARCHAR(64) NOT NULL COMMENT '订单所属租户；禁止跨租户读取或修改';
ALTER TABLE `customers` MODIFY COLUMN `tenant_id` VARCHAR(64) NOT NULL COMMENT '客户所属租户；禁止跨租户读取或修改';
ALTER TABLE `roles`
  MODIFY COLUMN `tenant_id` VARCHAR(64) NOT NULL COMMENT '角色所属租户；角色权限只在该租户内生效',
  MODIFY COLUMN `code` VARCHAR(64) NOT NULL COMMENT '角色稳定编码；租户内唯一且不随展示名称变化';
ALTER TABLE `system_resources` MODIFY COLUMN `tenant_id` VARCHAR(64) NOT NULL COMMENT '系统资源所属租户；资源树和授权均校验同租户';
ALTER TABLE `role_resources` MODIFY COLUMN `tenant_id` VARCHAR(64) NOT NULL COMMENT '角色资源授权所属租户；参与复合主键和复合外键';
ALTER TABLE `organizations` MODIFY COLUMN `tenant_id` VARCHAR(64) NOT NULL COMMENT '组织所属租户；组织树不得跨租户';
ALTER TABLE `departments` MODIFY COLUMN `tenant_id` VARCHAR(64) NOT NULL COMMENT '部门所属租户；组织和父部门关系均校验同租户';
ALTER TABLE `employees` MODIFY COLUMN `tenant_id` VARCHAR(64) NOT NULL COMMENT '员工所属租户；组织、部门和成员绑定均校验同租户';
ALTER TABLE `audit_logs` MODIFY COLUMN `tenant_id` VARCHAR(64) NOT NULL COMMENT '业务操作审计所属租户';
ALTER TABLE `admin_settings`
  MODIFY COLUMN `id` VARCHAR(64) NOT NULL COMMENT '设置全局唯一主键；不再默认 default，以允许每租户独立记录',
  MODIFY COLUMN `tenant_id` VARCHAR(64) NOT NULL COMMENT '设置所属租户',
  MODIFY COLUMN `key` VARCHAR(32) NOT NULL DEFAULT 'default' COMMENT '租户内设置分组键；default 表示主配置';
ALTER TABLE `integrations` MODIFY COLUMN `tenant_id` VARCHAR(64) NOT NULL COMMENT '外部集成所属租户；秘密值应写入 tenant_secrets';

-- 为显式 tenantId 查询和后续复合外键创建索引。即使部分复合唯一键可覆盖 tenant_id，仍保留 schema 声明的稳定索引名。
ALTER TABLE `dashboard_metrics` ADD INDEX `idx_dashboard_metrics_tenant_id` (`tenant_id`);
ALTER TABLE `dashboard_trend_points` ADD INDEX `idx_dashboard_trend_points_tenant_id` (`tenant_id`);
ALTER TABLE `dashboard_queue_items` ADD INDEX `idx_dashboard_queue_items_tenant_id` (`tenant_id`);
ALTER TABLE `orders` ADD INDEX `idx_orders_tenant_id` (`tenant_id`);
ALTER TABLE `customers` ADD INDEX `idx_customers_tenant_id` (`tenant_id`);
ALTER TABLE `roles`
  ADD INDEX `idx_roles_tenant_id` (`tenant_id`),
  ADD UNIQUE INDEX `uk_roles_tenant_id` (`tenant_id`, `id`);
ALTER TABLE `system_resources`
  ADD INDEX `idx_system_resources_tenant_id` (`tenant_id`),
  ADD UNIQUE INDEX `uk_resources_tenant_id` (`tenant_id`, `id`);
ALTER TABLE `role_resources` ADD INDEX `idx_role_resources_tenant_id` (`tenant_id`);
ALTER TABLE `organizations`
  ADD INDEX `idx_organizations_tenant_id` (`tenant_id`),
  ADD UNIQUE INDEX `uk_organizations_tenant_id` (`tenant_id`, `id`);
ALTER TABLE `departments`
  ADD INDEX `idx_departments_tenant_id` (`tenant_id`),
  ADD UNIQUE INDEX `uk_departments_tenant_id` (`tenant_id`, `id`);
ALTER TABLE `employees` ADD INDEX `idx_employees_tenant_id` (`tenant_id`);
ALTER TABLE `audit_logs` ADD INDEX `idx_audit_logs_tenant_id` (`tenant_id`);
ALTER TABLE `admin_settings` ADD INDEX `idx_admin_settings_tenant_id` (`tenant_id`);
ALTER TABLE `integrations` ADD INDEX `idx_integrations_tenant_id` (`tenant_id`);
ALTER TABLE `login_audits`
  ADD INDEX `idx_login_audits_tenant_id` (`tenant_id`),
  ADD INDEX `idx_login_audits_membership_created_at` (`membership_id`, `created_at`);

-- 每张租户业务表直接引用 tenants；LoginAudit 保留可空并使用 RESTRICT，避免删除租户时静默丢失安全审计。
ALTER TABLE `dashboard_metrics` ADD CONSTRAINT `dashboard_metrics_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `dashboard_trend_points` ADD CONSTRAINT `dashboard_trend_points_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `dashboard_queue_items` ADD CONSTRAINT `dashboard_queue_items_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `orders` ADD CONSTRAINT `orders_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `customers` ADD CONSTRAINT `customers_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `roles` ADD CONSTRAINT `roles_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `system_resources` ADD CONSTRAINT `system_resources_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `role_resources` ADD CONSTRAINT `role_resources_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `organizations` ADD CONSTRAINT `organizations_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `departments` ADD CONSTRAINT `departments_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `employees` ADD CONSTRAINT `employees_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `audit_logs` ADD CONSTRAINT `audit_logs_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `admin_settings` ADD CONSTRAINT `admin_settings_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `integrations` ADD CONSTRAINT `integrations_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `login_audits` ADD CONSTRAINT `login_audits_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- 授权和树使用租户复合外键，数据库层拒绝跨租户关系。
-- primary_role_id 使用 RESTRICT 而非复合 SET NULL：后者会同时清空必填 tenant_id。角色采用 disabled 软停用，硬删除前服务必须显式清空成员主角色。
ALTER TABLE `tenant_memberships` ADD CONSTRAINT `tenant_memberships_tenant_id_primary_role_id_fkey` FOREIGN KEY (`tenant_id`, `primary_role_id`) REFERENCES `roles` (`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `membership_roles` ADD CONSTRAINT `membership_roles_tenant_id_role_id_fkey` FOREIGN KEY (`tenant_id`, `role_id`) REFERENCES `roles` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `system_resources` ADD CONSTRAINT `system_resources_tenant_id_parent_id_fkey` FOREIGN KEY (`tenant_id`, `parent_id`) REFERENCES `system_resources` (`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `organizations` ADD CONSTRAINT `organizations_tenant_id_parent_id_fkey` FOREIGN KEY (`tenant_id`, `parent_id`) REFERENCES `organizations` (`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `departments`
  ADD CONSTRAINT `departments_tenant_id_organization_id_fkey` FOREIGN KEY (`tenant_id`, `organization_id`) REFERENCES `organizations` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `departments_tenant_id_parent_id_fkey` FOREIGN KEY (`tenant_id`, `parent_id`) REFERENCES `departments` (`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;
-- 旧 departments.parent_id 外键曾由 MySQL 自动创建同名单列索引；复合父级外键已有自己的索引后删除该冗余索引，保持 schema 与数据库一致。
ALTER TABLE `departments` DROP INDEX `departments_parent_id_fkey`;
-- 历史 user_id 外键使用 SET NULL，但 MySQL 8.4 禁止 CHECK 引用带 SET NULL/CASCADE 动作的列。
-- 登录审计属于安全留存数据，因此改为 RESTRICT：硬删除全局账号前必须先按留存策略脱敏或删除审计，不能静默抹去审计主体。
ALTER TABLE `login_audits` DROP FOREIGN KEY `login_audits_user_id_fkey`;
ALTER TABLE `login_audits`
  ADD CONSTRAINT `login_audits_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE `login_audits` ADD CONSTRAINT `login_audits_tenant_id_membership_id_user_id_fkey` FOREIGN KEY (`tenant_id`, `membership_id`, `user_id`) REFERENCES `tenant_memberships` (`tenant_id`, `id`, `user_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
-- Prisma schema 不表达 CHECK；该持久约束封闭复合外键遇到 NULL 时不校验的漏洞。登录前允许只识别全局 user；一旦成员非空，三列必须全部存在并由上方复合外键验证。
ALTER TABLE `login_audits`
  ADD CONSTRAINT `ck_login_audits_tenant_membership_pair`
  CHECK (
    (`tenant_id` IS NULL AND `membership_id` IS NULL)
    OR (`tenant_id` IS NOT NULL AND `membership_id` IS NOT NULL AND `user_id` IS NOT NULL)
  ),
  ADD CONSTRAINT `ck_login_audits_status_enum`
  CHECK (
    BINARY `status` = BINARY 'success'
    OR BINARY `status` = BINARY 'failure'
  ),
  ADD CONSTRAINT `ck_login_audits_success_subject`
  CHECK (
    BINARY `status` <> BINARY 'success'
    OR (`tenant_id` IS NOT NULL AND `membership_id` IS NOT NULL AND `user_id` IS NOT NULL)
  );

-- ck_login_audits_status_enum 使用 BINARY 把状态封闭为逐字节完全一致的 success/failure，拒绝大小写变体、尾随空格和未知值。
-- ck_login_audits_success_subject 使用同样的 BINARY 语义识别 success，避免大小写不敏感排序规则扩大状态语义。
-- success 必须记录完整租户主体；failure 仍允许匿名、仅识别全局用户，或记录由三元复合外键校验的完整主体。
-- 阶段完成标记 B：业务 tenant_id 已非空，租户直接外键、授权/树复合外键和 LoginAudit 主体 CHECK/三元复合外键已建立；Session 仍为已回填的可空过渡列。

-- ============================================================================
-- 3. 把全局唯一约束收口为租户内唯一，并调整 RoleResource 主键。
-- ============================================================================

ALTER TABLE `dashboard_metrics`
  DROP INDEX `dashboard_metrics_key_key`,
  ADD UNIQUE INDEX `uk_dashboard_metrics_tenant_key` (`tenant_id`, `key`);

ALTER TABLE `roles`
  ADD UNIQUE INDEX `uk_roles_tenant_code` (`tenant_id`, `code`),
  ADD UNIQUE INDEX `uk_roles_tenant_name` (`tenant_id`, `name`);

ALTER TABLE `system_resources`
  DROP INDEX `system_resources_code_key`,
  DROP INDEX `system_resources_path_key`,
  ADD UNIQUE INDEX `uk_resources_tenant_code` (`tenant_id`, `code`),
  ADD UNIQUE INDEX `uk_resources_tenant_path` (`tenant_id`, `path`);

ALTER TABLE `organizations`
  DROP INDEX `organizations_code_key`,
  ADD UNIQUE INDEX `uk_organizations_tenant_code` (`tenant_id`, `code`);

ALTER TABLE `departments`
  DROP INDEX `uk_departments_org_code`,
  ADD UNIQUE INDEX `uk_departments_tenant_org_code` (`tenant_id`, `organization_id`, `code`);

ALTER TABLE `employees`
  DROP INDEX `uk_employees_org_no`,
  ADD UNIQUE INDEX `uk_employees_tenant_org_no` (`tenant_id`, `organization_id`, `employee_no`);

ALTER TABLE `admin_settings`
  ADD UNIQUE INDEX `uk_admin_settings_tenant_key` (`tenant_id`, `key`);

-- RoleResource 的旧主键缺少 tenant_id。先前已删除旧单列外键，此处把租户纳入授权事实主键，再添加同租户角色/资源外键。
ALTER TABLE `role_resources`
  DROP PRIMARY KEY,
  ADD PRIMARY KEY (`tenant_id`, `role_id`, `resource_id`);

ALTER TABLE `role_resources`
  ADD CONSTRAINT `role_resources_tenant_id_role_id_fkey` FOREIGN KEY (`tenant_id`, `role_id`) REFERENCES `roles` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `role_resources_tenant_id_resource_id_fkey` FOREIGN KEY (`tenant_id`, `resource_id`) REFERENCES `system_resources` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- 阶段完成标记 C：历史全局唯一键已替换为租户复合唯一键，角色资源授权包含 tenant_id 主键与双重复合外键。

-- ============================================================================
-- 4. 收紧 Session 的 tenant_id/membership_id，并建立租户、成员、全局账号三者一致的关系。
-- 先前断言已保证没有 NULL 且 membership 的 tenant_id/user_id 与 Session 一致，因此本步骤不会把脏数据带入 NOT NULL 或复合外键。
-- ============================================================================

ALTER TABLE `sessions`
  MODIFY COLUMN `tenant_id` VARCHAR(64) NOT NULL COMMENT '会话所属租户；JWT 租户上下文必须与本列一致',
  MODIFY COLUMN `membership_id` VARCHAR(64) NOT NULL COMMENT '会话对应租户成员；必须与 tenant_id 和 user_id 同时匹配',
  ADD INDEX `idx_sessions_tenant_id` (`tenant_id`),
  ADD INDEX `idx_sessions_membership_id` (`membership_id`);

ALTER TABLE `sessions`
  ADD CONSTRAINT `sessions_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `sessions_tenant_id_membership_id_user_id_fkey` FOREIGN KEY (`tenant_id`, `membership_id`, `user_id`) REFERENCES `tenant_memberships` (`tenant_id`, `id`, `user_id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- 阶段完成标记 D：Session 两列已非空，且 tenant_id + membership_id + user_id 由数据库复合外键共同校验。

-- ============================================================================
-- 5. Employee 从全局 users 关系切换为租户成员关系。
-- membership_id 保持可空，以支持没有登录账号的员工；全局唯一键保证一个成员最多绑定一个员工。
-- 复合唯一键是 Prisma 一对一关系的定义要求，也供 tenant_id + membership_id 外键使用。
-- membership 采用 RESTRICT 而非复合 SET NULL，避免清空必填 tenant_id；成员采用 disabled 软停用，硬删除前服务必须显式清空 Employee.membership_id。
-- ============================================================================

ALTER TABLE `employees`
  DROP FOREIGN KEY `employees_user_id_fkey`,
  DROP INDEX `employees_user_id_key`,
  ADD UNIQUE INDEX `employees_membership_id_key` (`membership_id`),
  ADD UNIQUE INDEX `uk_employees_tenant_membership` (`tenant_id`, `membership_id`);

ALTER TABLE `employees`
  ADD CONSTRAINT `employees_tenant_id_organization_id_fkey` FOREIGN KEY (`tenant_id`, `organization_id`) REFERENCES `organizations` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `employees_tenant_id_department_id_fkey` FOREIGN KEY (`tenant_id`, `department_id`) REFERENCES `departments` (`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `employees_tenant_id_membership_id_fkey` FOREIGN KEY (`tenant_id`, `membership_id`) REFERENCES `tenant_memberships` (`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `employees` DROP COLUMN `user_id`;

-- ============================================================================
-- 6. 删除旧全局账号授权模型。
-- 删除后认证逻辑只能读取 membership_roles 与 tenant_memberships.primary_role_id；Session.user_id 仍保留为全局账号关联。
-- ============================================================================

DROP TABLE `user_roles`;

ALTER TABLE `users`
  DROP FOREIGN KEY `users_role_id_fkey`,
  DROP INDEX `idx_users_role_id`,
  DROP COLUMN `role_id`;

-- 阶段完成标记 E：旧 UserRole/users.role_id/Employee.user_id 已删除；新 schema 的授权主体统一为 TenantMembership。
-- 若此标记后的应用启动失败，优先检查后端是否仍引用旧字段；不要在数据库中临时重建不完整的旧授权数据。
