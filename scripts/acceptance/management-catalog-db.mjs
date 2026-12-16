import { readFileSync } from 'node:fs'
import { demoSQL, database } from './business-catalog-db.mjs'

export const writer = 'yk_catalog_writer'
export const writerSecret = 'YK_BUSINESS_SECRET_PRINT_WRITER'

// 只升级本项目自带的商品示例库。密码只经 mysql 的标准输入传入，不进入命令行参数。
export function prepareManagementExample() {
  const password = process.env[writerSecret]
  if (!/^[a-f0-9]{48}$/.test(password ?? '')) throw Error('缺少示例写账号密码')
  const columns = demoSQL("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='yk_print_catalog_demo' AND TABLE_NAME='print_products' ORDER BY ORDINAL_POSITION").split('\n').join(',')
  const previous = 'id,title,price_cents,cover,alt,listed'
  if (columns === previous) {
    const sql = readFileSync(new URL('../../examples/print-catalog/management.sql', import.meta.url),'utf8')
    demoSQL('USE '+database+';\n'+sql)
  } else if (columns !== previous+',row_revision') {
    throw Error('业务表示例结构与预期不一致')
  }
  if (demoSQL("SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA='yk_print_catalog_demo' AND TRIGGER_NAME='print_products_revision'") !== '1') {
    throw Error('示例库缺少商品行修订触发器')
  }
  if (demoSQL("SELECT COUNT(*) FROM mysql.user WHERE User='yk_catalog_writer'") === '0') {
    demoSQL(`CREATE USER 'yk_catalog_writer'@'%' IDENTIFIED BY '${password}';
      GRANT SELECT (id,title,price_cents,listed,row_revision), UPDATE (price_cents,listed,row_revision)
      ON yk_print_catalog_demo.print_products TO 'yk_catalog_writer'@'%';`)
  }
}

// 仅为一次性验收库建真实普通账号，沿用本次验收生成的随机密码。
// 权限全部由管理页成员接口授予；不向账号赋予平台管理员角色。
export function seedManagementTestMembers() {
  if (process.env.YK_CATALOG_SEED !== '1' || process.env.MYSQL_DATABASE !== 'yk_acceptance') throw Error('成员测试需要隔离验收环境')
  for (const role of ['reader','operator','outsider']) {
    const id='test_catalog_'+role, email=role+'@catalog.example.test'
    demoSQL(`USE yk_acceptance;
      INSERT INTO yk_users (id,email,normalized_email,normalized_phone,password_hash,role_id,display_name,status,email_verified_at,created_at,updated_at)
      SELECT '${id}','${email}','${email}',NULL,password_hash,'basic-creator','图录测试 ${role}','active',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)
      FROM yk_users WHERE normalized_email='acceptance@example.test'`)
  }
}
