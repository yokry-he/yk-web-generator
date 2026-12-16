-- 登录审计增强：
-- 1. login_audits 表专门记录认证入口的尝试结果，与业务操作审计 audit_logs 分离。
-- 2. identifier 保存用户输入的邮箱或手机号，便于排查未匹配到用户的失败登录。
-- 3. method 区分 password、sms 等登录方式，方便后续统计不同认证通道的风险。
-- 4. status 使用 success / failure 这类稳定枚举值，reason 记录失败原因或成功说明。
-- 5. ip_address 与 user_agent 用于商业后台常见的安全审计、异常登录分析和设备追踪。
-- 6. user_id 允许为空，因为失败登录可能无法匹配到具体用户；用户删除后审计记录保留但解除关联。
CREATE TABLE `login_audits` (
  `id` VARCHAR(80) NOT NULL,
  `user_id` VARCHAR(64) NULL,
  `identifier` VARCHAR(160) NOT NULL,
  `method` VARCHAR(32) NOT NULL,
  `status` VARCHAR(32) NOT NULL,
  `reason` VARCHAR(200) NULL,
  `ip_address` VARCHAR(80) NULL,
  `user_agent` VARCHAR(255) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_login_audits_user_created_at` (`user_id`, `created_at`),
  KEY `idx_login_audits_identifier_created_at` (`identifier`, `created_at`),
  KEY `idx_login_audits_status_created_at` (`status`, `created_at`),
  CONSTRAINT `login_audits_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
