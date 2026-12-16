# Admin Bloom 打包文档

本文说明项目的打包流程、产物结构和脚本设计。日常构建使用 `npm run build`；正式发布必须使用 `npm run verify:release`。

## 1. 打包命令

完整打包：

```bash
npm run build
```

正式发布质量门禁：

```bash
npm run verify:release
```

快速打包：

```bash
npm run build:fast
```

区别：

- `npm run build` 会执行类型检查、前端单测、后端测试、前端构建和 release 目录生成。
- `npm run build` 刻意不依赖 Docker，也不重放数据库迁移，不能替代正式发布门禁。
- `npm run verify:release` 先检查已入库的 Prisma DMMF 租户 metadata 未漂移，再依次执行隔离 MySQL 8.4 完整迁移测试、真实租户 Prisma 隔离测试、原子双租户种子测试、真实跨租户 API E2E、浏览器租户切换 E2E 和 `npm run build`；CI 和发布人员必须使用该命令对应的门禁。
- `npm run build:fast` 跳过测试，只执行类型检查和构建，适合本地快速预览。

## 2. 完整流程

`scripts/build.mjs` 会按顺序执行：

1. 清理 `dist/` 和 `release/`。
2. 执行 `npm run typecheck:web`。
3. 执行 `npm run typecheck:api`。
4. 执行 `npm run test:unit`。
5. 执行 `npm run test:api`。
6. 执行 `npm run build:web`。
7. 生成 release 包。

如果中间任一步失败，构建会立即停止，不会生成误导性的发布包。

`verify:release` 在以上普通流程前额外执行 `npm run db:metadata:check`、`npm run test:migrations`、`npm run test:tenant-prisma-scope`、`npm run test:seed`、`npm run test:api:e2e` 和 `npm run test:e2e`。metadata 检查必须发生在任何生成动作之前，避免 CI 自动重写后掩盖未提交的 schema 漂移；数据库测试分别在一次性 MySQL 8.4 容器或本地 compose MySQL 中验证迁移链、租户 Prisma facade、原子种子、运行时认证隔离和浏览器租户切换。`test:api:e2e` 与 `test:e2e` 会先执行 `npm run db:setup`，因此它们使用重建后的演示数据，不应混入日常快速单元测试。根目录 `.github/workflows/admin-system-release.yml` 会按 `npm ci -> db:metadata:check -> db:generate -> test:migrations -> test:tenant-prisma-scope -> test:seed -> test:api:e2e -> test:e2e -> build` 执行同等门禁。

## 3. 产物结构

```text
dist/
  client/

release/
  admin-system-template-example-v0.1.0/
    client/
    backend/
    prisma/
    docs/
    package.json
    package-lock.json
    .env.example
    docker-compose.yml
    tsconfig.json
    tsconfig.backend.json
    build-manifest.json
    README.md
```

### dist/client

这是 Vite 的前端构建结果。它只包含浏览器需要的 HTML、CSS、JS 和静态资源。

### release/admin-system-template-example-v版本号

这是完整部署包。它包含前端静态文件、后端源码、数据库迁移、生产运行脚本和文档。

## 4. 为什么先跑类型检查

Vue 和 NestJS 都使用 TypeScript。类型检查可以提前发现：

- 组件 props 传错。
- API 返回类型和页面使用方式不一致。
- 后端 DTO 或 Service 参数不匹配。
- Prisma 类型变化后业务代码没有同步修改。

如果类型检查不通过，不应该继续打包。

## 5. 为什么先跑测试

模板里的测试覆盖了关键业务规则，例如：

- ResourceTable 总条数文案。
- 用户角色授权差异。
- 用户表单 payload。
- 后端权限策略。
- JWT 和 API 基础行为。

这些测试不是为了追求覆盖率数字，而是为了防止模板核心能力在持续修改中退化。

## 6. 为什么前端输出到 dist/client

默认 Vite 输出目录是 `dist`。本项目把前端输出改为 `dist/client`，原因是 release 里还需要放后端和数据库资源。

这样结构更清楚：

- `dist/client`：纯前端。
- `release/.../backend`：后端。
- `release/.../prisma`：数据库。

## 7. 为什么后端不 bundle

已经验证过后端强行单文件打包的风险：

- ESM 单文件会遇到 NestJS 依赖中的 CommonJS 动态 require。
- CJS 单文件会破坏 Prisma 生成客户端对 `import.meta.url` 的依赖。

因此正式打包不再追求单文件，而是发布源码并在生产环境通过 `tsx` 启动。这个方案更稳定，也更适合模板项目让使用者阅读和二次开发。

## 8. release package.json

打包脚本会为 release 目录生成一个精简 `package.json`，继承源码包的 `engines.node` 并只保留生产运行所需命令：

```json
{
  "engines": {
    "node": "^20.19 || ^22.12 || >=24.0"
  },
  "scripts": {
    "start:api": "NODE_ENV=production tsx --tsconfig tsconfig.backend.json backend/src/main.ts",
    "db:generate": "prisma generate",
    "db:migrate": "prisma migrate deploy",
    "db:seed": "tsx --tsconfig tsconfig.backend.json prisma/seed.ts",
    "db:setup": "npm run db:generate && npm run db:migrate"
  }
}
```

开发命令不会进入 release 包，避免生产服务器误启动 Vite 开发服务。源码仓库的 `db:generate` 还会用 `@prisma/internals` 生成并检查租户 metadata；release 包直接携带发布门禁确认过的生成文件，因此 release 内的 `db:generate` 只生成 Prisma Client，不把 `@prisma/internals` 带入生产依赖。release 的 `db:setup` 不执行破坏性 seed；`db:seed` 本身仍要求调用方显式设置 `ADMIN_ALLOW_DESTRUCTIVE_SEED=true`，生产环境禁止开启。

release 包也只保留后端运行依赖，例如 NestJS、Prisma、JWT、日志和 `tsx`。Vue、Naive UI、ECharts、Vite 等前端或构建侧依赖已经进入 `client` 静态产物，不会再作为生产服务器依赖安装。

## 9. 常见打包问题

### 类型检查失败

先看第一条 TypeScript 错误，不要被后续连锁错误干扰。

常见原因：

- 类型定义没有同步。
- 新增字段没有更新 `src/types/admin.ts`。
- Vue 模板里访问了不存在的变量。

### 测试失败

先确认是前端测试还是后端测试：

```bash
npm run test:unit
npm run test:api
npm run test:api:e2e
npm run test:e2e
```

单独运行可以更快定位问题。

`npm run test:api` 只运行后端普通单元/API 测试，不包含 `*.e2e-spec.ts`。真实数据库和浏览器级别的租户隔离验证分别放在 `npm run test:api:e2e` 与 `npm run test:e2e` 中，避免日常开发测试因为 Docker、数据库重建或浏览器启动而变慢。

### Vite chunk 过大警告

ECharts 相关 chunk 可能超过默认提示阈值。只要构建退出码为 0，且页面运行正常，这通常不是阻塞问题。后续可以通过更细粒度懒加载继续优化。

### release 目录缺文件

执行：

```bash
npm run clean
npm run build
```

如果仍缺文件，检查 `scripts/build.mjs` 的复制清单。
