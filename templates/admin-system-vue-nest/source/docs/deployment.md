# Admin Bloom 部署文档

本文说明如何把 Admin Bloom 从本地开发环境部署到服务器。文档按“单机部署”写，新手可以直接照着做；后续要上云、容器化或接入 CI/CD，也可以基于这里扩展。

## 1. 部署产物

正式发布前执行独立质量门禁：

```bash
npm run verify:release
```

该命令先验证由 Prisma 7.8 DMMF 生成并入库的租户模型 metadata 与当前 schema 完全一致，再在一次性 MySQL 8.4 容器中重放完整历史迁移链，以独立容器验证租户 Prisma facade 和真实跨租户隔离，然后对本地 demo 库执行原子种子门禁，最后执行普通 `npm run build` 生成产物。普通 build 不依赖 Docker，只包含类型检查、单元/API 测试和构建，因此不能单独作为正式发布验收。

成功后会生成：

```text
dist/
  client/                         # Vite 前端静态产物
release/
  admin-system-template-example-v0.1.0/
    client/                       # 可直接部署的前端静态文件
    backend/                      # 后端 API 源码
    prisma/                       # Prisma schema、迁移和种子数据
    docs/                         # 项目文档
    package.json                  # 生产运行脚本和依赖
    package-lock.json
    .env.example
    docker-compose.yml
    build-manifest.json
    README.md
```

`release/admin-system-template-example-v0.1.0` 是建议上传到服务器的目录。
其中 `package.json.engines` 与源码包一致，`build-manifest.json.qualityGate` 会记录本次产物要求的正式门禁命令。

## 2. 为什么后端不做单文件打包

本项目后端使用 NestJS + Prisma。

Prisma 生成客户端依赖运行时 schema、生成目录和 `import.meta.url`。NestJS 依赖中也存在 CommonJS 动态 require。把后端强行打成单文件会出现运行时路径错误或动态 require 错误。

因此当前部署策略是：

- 前端：编译为纯静态文件。
- 后端：发布 TypeScript 源码，通过 `tsx` 在 Node.js 中运行。
- 数据库：通过 Prisma CLI 执行迁移和生成客户端。

这不是偷懒，而是为了模板稳定可解释。后续如果要做 Docker 镜像，可以在镜像里执行同样的步骤。

## 3. 服务器要求

推荐：

- Ubuntu 22.04 或 24.04。
- Node.js `^20.19 || ^22.12 || >=24.0`，与 Prisma 7.8 的运行时要求一致。
- npm 10+。
- MySQL 8.4。
- Nginx 1.24+。

如果服务器使用 Docker MySQL，也需要 Docker 和 Docker Compose。

## 4. 上传产物

本地构建后，把 release 目录上传到服务器：

```bash
scp -r release/admin-system-template-example-v0.1.0 user@server:/opt/admin-bloom
```

服务器进入目录：

```bash
cd /opt/admin-bloom
```

## 5. 配置环境变量

复制环境变量：

```bash
cp .env.example .env
```

编辑 `.env`：

```bash
vim .env
```

关键配置：

```env
ADMIN_API_HOST=127.0.0.1
ADMIN_API_PORT=5190
ADMIN_CORS_ORIGIN=https://admin.example.com
ADMIN_AUTH_REQUIRED=true
ADMIN_JWT_SECRET=请替换为至少32位随机字符串
DATABASE_URL=mysql://用户名:密码@数据库地址:3306/admin_bloom
```

说明：

- `ADMIN_API_HOST` 建议保持 `127.0.0.1`，让后端只被本机 Nginx 代理访问。
- `ADMIN_API_PORT` 是后端监听端口。
- `ADMIN_CORS_ORIGIN` 必须改成真实前端域名。
- `ADMIN_AUTH_REQUIRED=true` 表示 API 强制鉴权。
- `ADMIN_JWT_SECRET` 生产环境必须更换。
- `DATABASE_URL` 指向真实 MySQL。

## 6. 安装生产依赖

```bash
npm ci --omit=dev
```

release 包的 `package.json` 只保留后端运行、Prisma 迁移和 TypeScript 运行时依赖。前端依赖已经被 Vite 打进 `client` 静态文件，所以生产服务器不会再安装 Naive UI、ECharts、Vite 等构建侧依赖。

如果服务器网络不稳定，可以在 CI 或本地构建 Docker 镜像时提前安装依赖。

## 7. 初始化数据库

第一次部署：

```bash
npm run db:generate
npm run db:migrate
```

已有生产数据的升级部署：

```bash
npm run db:generate
npm run db:migrate
```

release 包中的 `npm run db:setup` 也只执行 Prisma Client 生成和迁移，不会自动 seed。`db:seed` 是重建 Admin Bloom/Northwind 公开 demo 数据的破坏性命令，必须额外设置 `ADMIN_ALLOW_DESTRUCTIVE_SEED=true` 才能运行。生产环境禁止开启该开关；如需公开演示实例，应使用独立数据库，并在明确接受覆盖两个演示租户后手工执行：

```bash
ADMIN_ALLOW_DESTRUCTIVE_SEED=true npm run db:seed
```

## 8. 启动后端

直接启动：

```bash
npm run start:api
```

建议用 PM2 管理：

```bash
npm install -g pm2
pm2 start "npm run start:api" --name admin-bloom-api
pm2 save
pm2 startup
```

健康检查：

```bash
curl http://127.0.0.1:5190/api/health
```

返回类似：

```json
{
  "status": "ok",
  "database": "ok"
}
```

## 9. 配置 Nginx

示例配置：

```nginx
server {
  listen 80;
  server_name admin.example.com;

  root /opt/admin-bloom/client;
  index index.html;

  location / {
    try_files $uri $uri/ /index.html;
  }

  location /api/ {
    proxy_pass http://127.0.0.1:5190/api/;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

启用配置：

```bash
nginx -t
systemctl reload nginx
```

如果使用 HTTPS，请用 Certbot 或云厂商证书把 80/443 配好，并把 `ADMIN_CORS_ORIGIN` 改为 `https://admin.example.com`。

## 10. 部署检查清单

部署完成后检查：

```bash
curl http://127.0.0.1:5190/api/health
curl -I http://admin.example.com/
curl -I http://admin.example.com/api/health
```

浏览器检查：

1. 打开登录页。
2. 使用默认账号登录。
3. 进入工作台。
4. 打开用户列表、角色列表、组织架构、菜单与权限资源。
5. 刷新页面，确认动态路由不丢失。
6. 退出登录，确认后台页面会跳回登录页。

## 11. 升级部署

新版本构建后上传到新目录：

```bash
/opt/admin-bloom-0.1.1
```

执行：

```bash
npm ci --omit=dev
npm run db:generate
npm run db:migrate
```

切换 Nginx root 或软链：

```bash
ln -sfn /opt/admin-bloom-0.1.1 /opt/admin-bloom-current
```

重启 API：

```bash
pm2 restart admin-bloom-api
```

## 12. 回滚策略

回滚分两部分：

- 前端和后端代码回滚：切回上一个 release 目录并重启 API。
- 数据库回滚：Prisma migrate 不自动回滚，生产数据库变更前必须备份。

建议每次执行迁移前备份：

```bash
mysqldump -u 用户名 -p admin_bloom > admin_bloom_$(date +%F_%H%M).sql
```

## 13. 安全建议

生产环境必须处理：

- 更换 `ADMIN_JWT_SECRET`。
- 删除或改造演示账号。
- 关闭前端返回演示短信验证码的逻辑。
- MySQL 使用强密码。
- Nginx 开启 HTTPS。
- 限制 API 只允许内网或本机访问。
- 定期备份数据库。
- 接入真实短信服务和日志平台。

## 14. 常见部署问题

### 前端刷新 404

Nginx 缺少：

```nginx
try_files $uri $uri/ /index.html;
```

Vue Router 使用 history 模式时必须配置这个规则。

### 登录后 API 401

检查：

- `ADMIN_JWT_SECRET` 是否在重启前后变动。
- 浏览器是否保存了旧 token。
- 后端时间是否异常。

### API 跨域失败

检查：

```env
ADMIN_CORS_ORIGIN=https://admin.example.com
```

必须和浏览器地址完全一致，包括协议和端口。

### Prisma 连接失败

检查：

```bash
echo $DATABASE_URL
npm run db:generate
npm run db:migrate
```

确认数据库账号有建表、索引、外键和写入权限。
