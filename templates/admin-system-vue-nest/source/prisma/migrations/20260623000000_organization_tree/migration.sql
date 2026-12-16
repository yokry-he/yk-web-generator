-- CreateTable
CREATE TABLE `organizations` (
  `id` VARCHAR(64) NOT NULL COMMENT '组织机构主键，使用稳定业务 ID，便于前端树节点和审计记录引用。',
  `code` VARCHAR(32) NOT NULL COMMENT '组织编码。根组织使用三位编码，例如 101；子组织在父级 code 后追加两位序号，例如 10101、10102。',
  `name` VARCHAR(120) NOT NULL COMMENT '组织全称，例如 Admin Bloom 总部、华东大区、上海分公司。',
  `short_name` VARCHAR(80) NULL COMMENT '组织简称，用于树节点、面包屑或紧凑列表展示。',
  `parent_id` VARCHAR(64) NULL COMMENT '上级组织 ID。为空表示当前节点是根组织。',
  `path` VARCHAR(255) NOT NULL COMMENT '组织物化路径，格式为 /101/10101，用于快速查询当前组织及全部下级组织。',
  `depth` INTEGER NOT NULL DEFAULT 1 COMMENT '组织层级深度。根组织为 1，每下钻一级加 1。',
  `sort_order` INTEGER NOT NULL DEFAULT 0 COMMENT '同级组织排序值，数值越小越靠前。',
  `status` VARCHAR(32) NOT NULL DEFAULT 'active' COMMENT '组织状态。active 表示启用，disabled 表示停用，archived 表示归档。',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间。',
  `updated_at` DATETIME(3) NOT NULL COMMENT '更新时间。',

  UNIQUE INDEX `organizations_code_key`(`code`),
  INDEX `idx_organizations_parent_sort`(`parent_id`, `sort_order`),
  INDEX `idx_organizations_path`(`path`),
  INDEX `idx_organizations_status`(`status`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT='组织机构表。承载公司、集团、区域、分公司等多级组织，是数据权限范围和部门/员工归属的最高层级。';

-- CreateTable
CREATE TABLE `departments` (
  `id` VARCHAR(64) NOT NULL COMMENT '部门主键，使用稳定业务 ID。',
  `organization_id` VARCHAR(64) NOT NULL COMMENT '部门所属组织 ID。部门树始终挂在某个组织下。',
  `code` VARCHAR(48) NOT NULL COMMENT '部门编码。在组织 code 后追加 D + 两位序号，例如 10101D01；子部门继续追加两位序号，例如 10101D0101。',
  `name` VARCHAR(120) NOT NULL COMMENT '部门名称，例如 运营中心、客户成功部、审核组。',
  `parent_id` VARCHAR(64) NULL COMMENT '上级部门 ID。为空表示组织下的一级部门。',
  `path` VARCHAR(255) NOT NULL COMMENT '部门物化路径，格式为 /组织code/部门code/子部门code，用于查询部门及下级部门。',
  `depth` INTEGER NOT NULL DEFAULT 1 COMMENT '部门层级深度。一级部门为 1，每下钻一级加 1。',
  `sort_order` INTEGER NOT NULL DEFAULT 0 COMMENT '同级部门排序值，数值越小越靠前。',
  `status` VARCHAR(32) NOT NULL DEFAULT 'active' COMMENT '部门状态。active 表示启用，disabled 表示停用，archived 表示归档。',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间。',
  `updated_at` DATETIME(3) NOT NULL COMMENT '更新时间。',

  UNIQUE INDEX `uk_departments_org_code`(`organization_id`, `code`),
  INDEX `idx_departments_org_parent_sort`(`organization_id`, `parent_id`, `sort_order`),
  INDEX `idx_departments_path`(`path`),
  INDEX `idx_departments_status`(`status`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT='部门表。承载组织下的多级部门结构，员工可以归属到具体部门。';

-- CreateTable
CREATE TABLE `employees` (
  `id` VARCHAR(64) NOT NULL COMMENT '员工主键，使用稳定业务 ID。',
  `employee_no` VARCHAR(64) NOT NULL COMMENT '员工工号。要求在同一组织内唯一。',
  `name` VARCHAR(80) NOT NULL COMMENT '员工姓名。',
  `title` VARCHAR(120) NULL COMMENT '员工岗位或职务，例如 运营负责人、审核专员。',
  `email` VARCHAR(160) NULL COMMENT '员工工作邮箱，可不同于登录账号邮箱。',
  `phone` VARCHAR(32) NULL COMMENT '员工工作手机号，可不同于登录手机号。',
  `status` VARCHAR(32) NOT NULL DEFAULT 'active' COMMENT '员工状态。active 在职，probation 试用，resigned 离职，disabled 停用。',
  `organization_id` VARCHAR(64) NOT NULL COMMENT '员工所属组织 ID，用于数据权限范围和组织树过滤。',
  `department_id` VARCHAR(64) NULL COMMENT '员工所属部门 ID。为空表示直属组织或暂未分配部门员工。',
  `user_id` VARCHAR(64) NULL COMMENT '绑定的登录用户 ID。唯一约束保证员工与登录用户一对一关联。',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间。',
  `updated_at` DATETIME(3) NOT NULL COMMENT '更新时间。',

  UNIQUE INDEX `employees_user_id_key`(`user_id`),
  UNIQUE INDEX `uk_employees_org_no`(`organization_id`, `employee_no`),
  INDEX `idx_employees_org_id`(`organization_id`),
  INDEX `idx_employees_department_id`(`department_id`),
  INDEX `idx_employees_status`(`status`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT='员工档案表。承载真实员工身份、人事编号、岗位和组织/部门归属，并可一对一绑定登录用户。';

-- AddForeignKey
ALTER TABLE `organizations` ADD CONSTRAINT `organizations_parent_id_fkey` FOREIGN KEY (`parent_id`) REFERENCES `organizations`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `departments` ADD CONSTRAINT `departments_organization_id_fkey` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `departments` ADD CONSTRAINT `departments_parent_id_fkey` FOREIGN KEY (`parent_id`) REFERENCES `departments`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `employees` ADD CONSTRAINT `employees_organization_id_fkey` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `employees` ADD CONSTRAINT `employees_department_id_fkey` FOREIGN KEY (`department_id`) REFERENCES `departments`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `employees` ADD CONSTRAINT `employees_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
