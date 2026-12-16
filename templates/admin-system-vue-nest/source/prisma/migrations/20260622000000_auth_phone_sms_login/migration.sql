-- Admin Bloom 登录能力增强迁移。
-- 本次迁移把后台模板的登录从单一邮箱密码扩展为商业后台常见的两类入口：
-- 1. 账号/手机号 + 密码登录：users.phone 用于手机号唯一识别，同时保留 users.email 作为账号。
-- 2. 手机号 + 短信验证码登录：login_verification_codes 记录验证码签发、过期和使用状态。
-- 设计说明：
-- - phone 使用 VARCHAR(32)，保留国家区号、短横线或后续规范化格式的扩展空间。
-- - code_hash 存储 bcrypt 哈希，不落库明文验证码，避免日志或数据库泄露直接暴露验证码。
-- - purpose 预留 login、bind_phone、reset_password 等用途，当前模板只使用 login。
-- - status 使用 pending/used/expired 等文本状态，方便模板使用者后续迁移到字典表或枚举。
-- - expires_at 用于限制验证码有效期；used_at 用于审计验证码是否已被消费。

ALTER TABLE `users`
  ADD COLUMN `phone` VARCHAR(32) NULL COMMENT '登录手机号，支持手机号+密码和手机号+验证码登录；迁移阶段先允许为空，填充后再改为唯一非空';

UPDATE `users`
SET `phone` = '13800000000'
WHERE `email` = 'admin@example.com' AND (`phone` IS NULL OR `phone` = '');

ALTER TABLE `users`
  MODIFY COLUMN `phone` VARCHAR(32) NOT NULL COMMENT '登录手机号，支持手机号+密码和手机号+验证码登录',
  ADD UNIQUE KEY `users_phone_key` (`phone`),
  ADD KEY `idx_users_phone` (`phone`);

CREATE TABLE `login_verification_codes` (
  `id` VARCHAR(80) NOT NULL COMMENT '验证码签发编号',
  `phone` VARCHAR(32) NOT NULL COMMENT '接收验证码的手机号，按业务登录手机号保存',
  `code_hash` VARCHAR(255) NOT NULL COMMENT '短信验证码 bcrypt 哈希，禁止存储明文验证码',
  `purpose` VARCHAR(32) NOT NULL DEFAULT 'login' COMMENT '验证码用途：login、bind_phone、reset_password 等',
  `status` VARCHAR(32) NOT NULL DEFAULT 'pending' COMMENT '验证码状态：pending、used、expired',
  `expires_at` DATETIME(3) NOT NULL COMMENT '验证码过期时间',
  `used_at` DATETIME(3) NULL COMMENT '验证码消费时间，未使用时为空',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '验证码签发时间',
  PRIMARY KEY (`id`),
  KEY `idx_login_codes_lookup` (`phone`, `purpose`, `status`, `expires_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
