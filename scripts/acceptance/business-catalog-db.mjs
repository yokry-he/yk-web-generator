// 此工具只操作专用示例库，绝不执行针对工作台库或用户业务表的 SQL。
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

export const database = 'yk_print_catalog_demo'
export const user = 'yk_catalog_reader'
export const secretRef = 'YK_BUSINESS_SECRET_PRINT_CATALOG'
const container = process.env.YK_CATALOG_MYSQL_CONTAINER
export function demoSQL(statement) {
  if (!container || !/^[A-Za-z0-9_-]+$/.test(container)) throw Error('请指定示例 MySQL 容器')
  return execFileSync('docker', ['exec', '-i', container, 'sh', '-c',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot --default-character-set=utf8mb4 -BN'],
    { input: statement, encoding:'utf8', stdio:['pipe','pipe','pipe'] }).trim()
}

export function seedDatabase(html) {
  const password = process.env[secretRef]
  if (!password || !/^[a-f0-9]{48}$/.test(password)) throw Error('缺少示例只读账号的随机密码')
  if (demoSQL("SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='yk_print_catalog_demo'") !== '0') {
    throw Error('专用示例库已存在，已保留当前数据。')
  }
  if (demoSQL("SELECT COUNT(*) FROM mysql.user WHERE User='yk_catalog_reader'") !== '0') {
    throw Error('示例只读账号已存在，请使用新的验收容器。')
  }
  const doc = JSON.parse(html.match(/<script id="site-document" type="application\/json">([\s\S]*?)<\/script>/)[1])
  const images = []
  function visit(node) {
    if (node.componentType === 'content.image') images.push(node.props.src)
    for (const children of Object.values(node.children)) children.forEach(visit)
  }
  visit(doc.pages[0].root)
  if (images.length !== 2 || !images.every(src => /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(src) && src.length < 65580)) throw Error('图录示例需要两张已验证的 JPEG 封面')
  const schema = readFileSync(new URL('../../examples/print-catalog/products.sql',import.meta.url),'utf8')
  const products = [
    [101,'田野图谱',12800,images[0],'墨绿山坡与赭色河道的木刻版画',1],
    [102,'信号色谱',9650,images[1],'钴蓝与朱红交错的几何版画',1],
    [103,'田野图谱 · 典藏版',16880,images[0],'限量编号的棉质美术纸版画',1],
    [104,'信号色谱 · 校样',5200,images[1],'工作室留存的双色校样',0],
  ]
  const values = products.map(row => '('+row.map(value=>typeof value === 'string' ? "CONVERT(0x"+Buffer.from(value).toString('hex')+" USING utf8mb4)" : value).join(',')+')').join(',\n')
  demoSQL(`CREATE DATABASE yk_print_catalog_demo CHARACTER SET utf8mb4; USE yk_print_catalog_demo;
${schema}
INSERT INTO print_products (id,title,price_cents,cover,alt,listed) VALUES ${values};
CREATE USER 'yk_catalog_reader'@'%' IDENTIFIED BY '${password}';
GRANT SELECT ON yk_print_catalog_demo.print_products TO 'yk_catalog_reader'@'%';`)
}
