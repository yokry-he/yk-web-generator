-- Admin Bloom 后台模版初始数据库结构。
-- 本迁移把原本 JSON 文件中的演示数据拆分为可商业化维护的 MySQL 表：
-- 1. dashboard_* 表服务工作台指标、趋势和队列。
-- 2. orders/customers 表服务订单与客户管理列表。
-- 3. roles/permissions/role_permissions/users/sessions 表服务 RBAC、登录和会话。
-- 4. audit_logs/admin_settings/integrations 表服务审计、系统配置和外部集成状态。
-- 所有状态字段保留为 varchar，方便模版使用者在二次开发时接入字典表或枚举迁移。

CREATE TABLE `dashboard_metrics` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `key` VARCHAR(64) NOT NULL COMMENT '指标业务键，例如 revenue、customers，用于前端稳定识别卡片',
  `label` VARCHAR(80) NOT NULL COMMENT '指标展示名称',
  `value` VARCHAR(80) NOT NULL COMMENT '指标主值，保留格式化后的展示文本',
  `delta` VARCHAR(120) NOT NULL COMMENT '指标辅助变化说明',
  `tone` VARCHAR(32) NOT NULL COMMENT '视觉语义色调',
  `chart_type` VARCHAR(32) NOT NULL COMMENT '指标图表类型：area、donut、progress、gauge',
  `chart_value` DOUBLE NULL COMMENT '图表中心值或当前进度值',
  `series` JSON NOT NULL COMMENT '迷你图或进度图所需序列数据',
  `sort_order` INT NOT NULL DEFAULT 0 COMMENT '工作台指标排序',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `dashboard_metrics_key_key` (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `dashboard_trend_points` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `label` VARCHAR(40) NOT NULL COMMENT '趋势图横轴标签',
  `orders` INT NOT NULL COMMENT '订单数量',
  `revenue` INT NOT NULL COMMENT '收入规模，单位为千元',
  `exception_rate` DOUBLE NOT NULL COMMENT '异常率百分比',
  `sort_order` INT NOT NULL DEFAULT 0 COMMENT '趋势点排序',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `dashboard_queue_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `label` VARCHAR(80) NOT NULL COMMENT '待办队列名称',
  `count` INT NOT NULL COMMENT '待处理数量',
  `tone` VARCHAR(32) NOT NULL COMMENT '队列语义色调',
  `sort_order` INT NOT NULL DEFAULT 0 COMMENT '队列排序',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `orders` (
  `id` VARCHAR(32) NOT NULL COMMENT '订单业务编号，例如 YK-2048',
  `customer` VARCHAR(120) NOT NULL COMMENT '客户名称',
  `owner` VARCHAR(80) NOT NULL COMMENT '订单负责人',
  `status` VARCHAR(32) NOT NULL COMMENT '订单状态：completed、review、processing',
  `amount` VARCHAR(40) NOT NULL COMMENT '订单金额展示文本',
  `priority` VARCHAR(16) NOT NULL COMMENT '优先级：高、中、低',
  `channel` VARCHAR(80) NOT NULL COMMENT '线索或订单来源渠道',
  `created_at_label` VARCHAR(80) NOT NULL COMMENT '业务展示时间文本',
  `note` TEXT NOT NULL COMMENT '订单处理备注',
  `created_on` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_on` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_orders_status` (`status`),
  KEY `idx_orders_priority` (`priority`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `customers` (
  `id` VARCHAR(32) NOT NULL COMMENT '客户业务编号',
  `name` VARCHAR(120) NOT NULL COMMENT '客户名称',
  `tier` VARCHAR(32) NOT NULL COMMENT '客户分层：strategic、growth、standard',
  `contact` VARCHAR(80) NOT NULL COMMENT '主要联系人',
  `health` INT NOT NULL COMMENT '客户健康分 0-100',
  `last_touch` VARCHAR(80) NOT NULL COMMENT '最近触达时间展示文本',
  `owner` VARCHAR(80) NOT NULL COMMENT '客户负责人',
  `contract_value` VARCHAR(40) NOT NULL COMMENT '合同金额展示文本',
  `next_action` VARCHAR(160) NOT NULL COMMENT '下一步运营动作',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_customers_tier` (`tier`),
  KEY `idx_customers_owner` (`owner`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `roles` (
  `id` VARCHAR(64) NOT NULL COMMENT '角色业务键',
  `name` VARCHAR(120) NOT NULL COMMENT '角色名称',
  `members` INT NOT NULL COMMENT '角色下成员数量',
  `scope` VARCHAR(120) NOT NULL COMMENT '角色适用范围',
  `status` VARCHAR(32) NOT NULL COMMENT '角色状态：active、disabled',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_roles_status` (`status`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `permissions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(80) NOT NULL COMMENT '权限展示名称',
  `code` VARCHAR(120) NOT NULL COMMENT '权限代码，后续可用于后端 Guard 判断',
  `group` VARCHAR(80) NOT NULL COMMENT '权限所属业务模块',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `permissions_name_key` (`name`),
  UNIQUE KEY `permissions_code_key` (`code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `role_permissions` (
  `role_id` VARCHAR(64) NOT NULL,
  `permission_id` INT NOT NULL,
  PRIMARY KEY (`role_id`, `permission_id`),
  CONSTRAINT `role_permissions_role_id_fkey` FOREIGN KEY (`role_id`) REFERENCES `roles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `role_permissions_permission_id_fkey` FOREIGN KEY (`permission_id`) REFERENCES `permissions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `users` (
  `id` VARCHAR(64) NOT NULL COMMENT '用户业务键',
  `email` VARCHAR(160) NOT NULL COMMENT '登录邮箱',
  `name` VARCHAR(80) NOT NULL COMMENT '用户姓名',
  `password_hash` VARCHAR(255) NOT NULL COMMENT 'bcrypt 密码哈希',
  `status` VARCHAR(32) NOT NULL DEFAULT 'active' COMMENT '用户状态',
  `role_id` VARCHAR(64) NOT NULL COMMENT '用户所属角色',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `users_email_key` (`email`),
  KEY `idx_users_role_id` (`role_id`),
  CONSTRAINT `users_role_id_fkey` FOREIGN KEY (`role_id`) REFERENCES `roles` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `sessions` (
  `id` VARCHAR(80) NOT NULL COMMENT '会话编号',
  `user_id` VARCHAR(64) NOT NULL COMMENT '会话所属用户',
  `refresh_token` VARCHAR(255) NOT NULL COMMENT '刷新令牌哈希或演示令牌',
  `expires_at` DATETIME(3) NOT NULL COMMENT '刷新令牌过期时间',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_sessions_user_id` (`user_id`),
  CONSTRAINT `sessions_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `audit_logs` (
  `id` VARCHAR(80) NOT NULL COMMENT '审计记录编号',
  `actor` VARCHAR(80) NOT NULL COMMENT '操作人',
  `action` VARCHAR(120) NOT NULL COMMENT '操作动作',
  `target` VARCHAR(160) NOT NULL COMMENT '操作对象',
  `time` VARCHAR(80) NOT NULL COMMENT '展示时间文本',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_audit_logs_created_at` (`created_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `admin_settings` (
  `id` VARCHAR(32) NOT NULL DEFAULT 'default' COMMENT '单例配置键',
  `page_size` INT NOT NULL COMMENT '默认每页数量',
  `audit_retention` INT NOT NULL COMMENT '审计保留天数',
  `notify_email` VARCHAR(160) NOT NULL COMMENT '通知邮箱',
  `risk_mode` VARCHAR(32) NOT NULL COMMENT '风控策略：balanced、strict、relaxed',
  `auto_sync` BOOLEAN NOT NULL COMMENT '是否自动同步业务数据',
  `require_review` BOOLEAN NOT NULL COMMENT '是否强制高风险复核',
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `integrations` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(120) NOT NULL COMMENT '集成名称',
  `status` VARCHAR(80) NOT NULL COMMENT '集成状态展示文本',
  `tone` VARCHAR(32) NOT NULL COMMENT '状态语义色调',
  `detail` VARCHAR(200) NOT NULL COMMENT '集成状态详情',
  `sort_order` INT NOT NULL DEFAULT 0 COMMENT '集成排序',
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
