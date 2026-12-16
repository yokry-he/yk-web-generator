-- 资源菜单与权限统一模型。
--
-- 变更原因：
-- 1. 商业后台的“菜单管理”不仅管理侧边栏菜单，还需要承载动态路由、按钮权限、API 权限和角色授权。
-- 2. 如果拆成 menu 表、route 表、permission 表，目录、菜单、功能组、功能会形成多套树结构，后续授权和审计容易出现不一致。
-- 3. 本迁移新增 system_resources 作为统一资源表，把目录、菜单、功能组、功能都放在一棵无限层级树中；其中 MENU 类型资源即动态路由。
-- 4. 新增 role_resources 记录角色与资源的授权关系，为后续角色授权、运行时菜单生成和按钮/API 权限控制提供统一数据源。
--
-- 兼容策略：
-- - 现有 permissions / role_permissions 暂时保留，保障旧页面、旧登录态和已有 @RequirePermissions 校验不被一次性破坏。
-- - 种子数据会同步写入 system_resources 和 role_resources；认证接口会同时返回旧权限名和新资源 code。
-- - 后续稳定后可以逐步把按钮/API 校验迁移到 system:* 资源编码。

CREATE TABLE `system_resources` (
  `id` VARCHAR(64) NOT NULL COMMENT '资源主键，模板内使用稳定字符串 ID，便于种子数据、角色授权和前端示例保持可读',
  `parent_id` VARCHAR(64) NULL COMMENT '父资源 ID；为空表示根资源。目录和菜单可以有子节点，功能不能有子节点',
  `type` VARCHAR(32) NOT NULL COMMENT '资源类型：DIRECTORY=目录，MENU=菜单/路由，ACTION_GROUP=功能组，ACTION=功能/按钮/API 权限',
  `name` VARCHAR(120) NOT NULL COMMENT '资源显示名称，用于菜单、树节点、授权面板和审计记录',
  `code` VARCHAR(160) NOT NULL COMMENT '全局唯一权限编码，例如 system:user:create；用于前端 can()、后端权限守卫和授权差异展示',
  `route_path` VARCHAR(160) NULL COMMENT 'MENU 类型资源的路由路径，例如 /users；目录、功能组和功能为空',
  `route_name` VARCHAR(120) NULL COMMENT 'MENU 类型资源的路由名称，例如 users；用于 vue-router 动态路由注册',
  `component_key` VARCHAR(160) NULL COMMENT 'MENU 类型资源的前端组件白名单 key，例如 users.view；不得直接存储任意组件路径',
  `redirect` VARCHAR(160) NULL COMMENT '目录或菜单的重定向路径，主要用于目录默认跳转到第一个子菜单',
  `icon` VARCHAR(80) NULL COMMENT '菜单图标 key，由前端图标映射表解释',
  `sort_order` INTEGER NOT NULL DEFAULT 0 COMMENT '同级排序值，数值越小越靠前，默认按 10 递增便于插入',
  `visible` BOOLEAN NOT NULL DEFAULT true COMMENT '是否显示在菜单中；功能组和功能通常为 false，但仍可参与授权',
  `enabled` BOOLEAN NOT NULL DEFAULT true COMMENT '是否启用；停用后不生成菜单、不注册动态路由、权限不生效',
  `keep_alive` BOOLEAN NOT NULL DEFAULT false COMMENT 'MENU 类型资源是否启用页面缓存，由前端路由 meta.keepAlive 使用',
  `external_link` VARCHAR(255) NULL COMMENT '外链地址；当菜单跳转外部系统时使用，内部路由为空',
  `path` VARCHAR(512) NOT NULL COMMENT '物化路径，由上级 path + 当前 code 组成，例如 /system/system:user/system:user:create，用于无限层级查询和移动校验；长度控制在 512 以内以兼容 MySQL utf8mb4 唯一索引长度限制',
  `depth` INTEGER NOT NULL DEFAULT 1 COMMENT '层级深度，根节点为 1；用于树渲染、虚拟滚动和管理页展示',
  `description` TEXT NULL COMMENT '资源业务说明，例如该菜单用途、功能按钮影响范围或 API 授权风险',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `system_resources_code_key` (`code`),
  UNIQUE KEY `system_resources_path_key` (`path`),
  KEY `idx_system_resources_parent_sort` (`parent_id`, `sort_order`),
  KEY `idx_system_resources_type_enabled` (`type`, `enabled`),
  KEY `idx_system_resources_visible_enabled` (`visible`, `enabled`),
  CONSTRAINT `system_resources_parent_id_fkey` FOREIGN KEY (`parent_id`) REFERENCES `system_resources` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT='系统资源表：统一承载目录、菜单路由、功能组和功能权限点';

CREATE TABLE `role_resources` (
  `role_id` VARCHAR(64) NOT NULL COMMENT '授权角色 ID，关联 roles.id',
  `resource_id` VARCHAR(64) NOT NULL COMMENT '被授予的系统资源 ID，关联 system_resources.id',
  `granted_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '授权时间，用于审计和后续授权差异追踪',
  PRIMARY KEY (`role_id`, `resource_id`),
  KEY `idx_role_resources_resource_id` (`resource_id`),
  CONSTRAINT `role_resources_role_id_fkey` FOREIGN KEY (`role_id`) REFERENCES `roles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `role_resources_resource_id_fkey` FOREIGN KEY (`resource_id`) REFERENCES `system_resources` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT='角色资源授权关系表：支持角色授予目录、菜单、功能组和功能';
