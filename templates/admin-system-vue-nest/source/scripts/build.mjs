import { spawn } from "node:child_process";
import { copyFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageInfo = JSON.parse(await readFile(path.join(rootDir, "package.json"), "utf8"));
const releaseName = `${packageInfo.name}-v${packageInfo.version}`;
const distDir = path.join(rootDir, "dist");
const clientDir = path.join(distDir, "client");
const releaseRoot = path.join(rootDir, "release");
const releaseDir = path.join(releaseRoot, releaseName);

const args = new Set(process.argv.slice(2));
const skipTests = args.has("--skip-tests");
const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const releaseDependencyNames = [
  "@nestjs/common",
  "@nestjs/config",
  "@nestjs/core",
  "@nestjs/jwt",
  "@nestjs/platform-express",
  "@nestjs/swagger",
  "@nestjs/terminus",
  "@nestjs/throttler",
  "@prisma/adapter-mariadb",
  "@prisma/client",
  "bcryptjs",
  "dotenv",
  "joi",
  "nestjs-pino",
  "pino",
  "pino-http",
  "prisma",
  "reflect-metadata",
  "rxjs",
  "tsx",
  "typescript",
];

function run(command, commandArgs, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, {
      cwd: rootDir,
      env: {
        ...process.env,
        ...options.env,
      },
      stdio: "inherit",
    });

    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${commandArgs.join(" ")} exited with code ${code}`));
    });
  });
}

async function clean() {
  await rm(distDir, { recursive: true, force: true });
  await rm(releaseRoot, { recursive: true, force: true });
  await rm(path.join(rootDir, ".tmp-build-test"), { recursive: true, force: true });
}

async function copyIfExists(source, target) {
  if (!existsSync(source)) return;
  await mkdir(path.dirname(target), { recursive: true });
  await copyFile(source, target);
}

async function writeReleasePackage() {
  // Release 包只保留 API 运行、Prisma 迁移和 TypeScript 运行时需要的依赖。
  // 前端库已经由 Vite 打进 client 静态产物，生产服务器无需再次安装。
  const releaseDependencies = Object.fromEntries(
    releaseDependencyNames
      .map((name) => [name, packageInfo.dependencies[name]])
      .filter(([, version]) => Boolean(version)),
  );
  const releasePackage = {
    name: packageInfo.name,
    version: packageInfo.version,
    private: true,
    type: "module",
    engines: packageInfo.engines,
    scripts: {
      "start:api": "NODE_ENV=production tsx --tsconfig tsconfig.backend.json backend/src/main.ts",
      "db:generate": "prisma generate",
      "db:migrate": "prisma migrate deploy",
      "db:seed": "tsx --tsconfig tsconfig.backend.json prisma/seed.ts",
      "db:setup": "npm run db:generate && npm run db:migrate",
    },
    dependencies: releaseDependencies,
    prisma: packageInfo.prisma,
  };

  await writeFile(path.join(releaseDir, "package.json"), `${JSON.stringify(releasePackage, null, 2)}\n`);
}

async function writeReleaseManifest() {
  const manifest = {
    name: packageInfo.name,
    version: packageInfo.version,
    builtAt: new Date().toISOString(),
    nodeTarget: "Node.js ^20.19 || ^22.12 || >=24.0",
    clientDir: "client",
    apiEntry: "backend/src/main.ts",
    database: "MySQL 8.4",
    qualityGate: "npm run verify:release",
    notes: [
      "client 目录是 Vite 构建后的静态前端产物，可由 Nginx、Caddy 或任意静态文件服务托管。",
      "server 运行依赖 Prisma Client 生成结果，部署时请先执行 npm run db:generate 和 npm run db:migrate。",
      "后端保持源码发布而不是单文件打包，是因为 Prisma 生成客户端依赖 import.meta.url 和运行时 schema 路径，单文件打包会引入不可预期风险。",
      "正式发布前必须从源码仓库执行 npm run verify:release；普通 npm run build 不启动 Docker，也不验证历史迁移链或租户 Prisma 隔离。",
    ],
  };

  await writeFile(path.join(releaseDir, "build-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}

async function writeReleaseReadme() {
  const content = `# Admin Bloom Release

此目录由 \`npm run build\` 自动生成，包含可部署的前端静态产物、后端 API 源码、Prisma schema 与迁移文件。正式发布前必须先在源码仓库执行 \`npm run verify:release\`，验证真实 MySQL 8.4 历史迁移链、租户 Prisma 隔离和原子双租户种子；普通 build 不依赖 Docker，也不能替代发布门禁。

## 目录

- \`client/\`：前端静态文件，部署到 Nginx/Caddy/对象存储静态托管均可。
- \`backend/\`：NestJS API 源码，生产环境通过 \`npm run start:api\` 启动。
- \`prisma/\`：数据库模型、迁移和种子数据。
- \`.env.example\`：生产环境变量模板。
- \`build-manifest.json\`：本次构建的版本和产物说明。

## 最小启动步骤

\`\`\`bash
npm ci --omit=dev
cp .env.example .env
npm run db:generate
npm run db:migrate
npm run start:api
\`\`\`

前端静态文件需要单独由 Web 服务器托管，并将 \`/api\` 反向代理到后端 API。
完整部署说明请查看源码仓库的 \`docs/deployment.md\`。
`;

  await writeFile(path.join(releaseDir, "README.md"), content);
}

async function createReleasePackage() {
  await mkdir(releaseDir, { recursive: true });
  await cp(clientDir, path.join(releaseDir, "client"), { recursive: true });
  await cp(path.join(rootDir, "backend"), path.join(releaseDir, "backend"), {
    recursive: true,
    filter: (source) => !source.includes(`${path.sep}node_modules${path.sep}`),
  });
  await cp(path.join(rootDir, "prisma"), path.join(releaseDir, "prisma"), { recursive: true });
  await cp(path.join(rootDir, "docs"), path.join(releaseDir, "docs"), { recursive: true });
  await copyIfExists(path.join(rootDir, "package-lock.json"), path.join(releaseDir, "package-lock.json"));
  await copyIfExists(path.join(rootDir, ".env.example"), path.join(releaseDir, ".env.example"));
  await copyIfExists(path.join(rootDir, "docker-compose.yml"), path.join(releaseDir, "docker-compose.yml"));
  await copyIfExists(path.join(rootDir, "tsconfig.json"), path.join(releaseDir, "tsconfig.json"));
  await copyIfExists(path.join(rootDir, "tsconfig.backend.json"), path.join(releaseDir, "tsconfig.backend.json"));

  await writeReleasePackage();
  await writeReleaseManifest();
  await writeReleaseReadme();
}

async function main() {
  console.log(`\n[build] Building ${packageInfo.name} v${packageInfo.version}\n`);

  await clean();
  await run(npmCommand, ["run", "typecheck:web"]);
  await run(npmCommand, ["run", "typecheck:api"]);

  if (!skipTests) {
    await run(npmCommand, ["run", "test:unit"]);
    await run(npmCommand, ["run", "test:api"]);
  }

  await run(npmCommand, ["run", "build:web"]);
  await createReleasePackage();

  console.log(`\n[build] Release package ready: ${path.relative(rootDir, releaseDir)}\n`);
}

main().catch((error) => {
  console.error(`\n[build] ${error.message}`);
  process.exit(1);
});
