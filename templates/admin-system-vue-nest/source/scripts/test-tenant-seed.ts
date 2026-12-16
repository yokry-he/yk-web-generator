import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { PrismaClient } from "../backend/generated/prisma/client";
import { createPrismaAdapter } from "../backend/src/database/prisma-adapter";
import { assertExactTenantSeedOracle } from "./tenant-seed-oracle";
import {
  hashCompleteTenantSeedSnapshot,
  loadCompleteTenantSeedSnapshot,
  serializeCompleteTenantSeedSnapshot,
} from "./tenant-seed-snapshot";

const prisma = new PrismaClient({ adapter: createPrismaAdapter() });
const destructiveFlag = "ADMIN_ALLOW_DESTRUCTIVE_SEED";
const triggerName = "task3_seed_failure_guard";
const collisionTenantId = "tenant-seed-collision";
const collisionAuditId = "ab-A-915";

if (process.env.DATABASE_URL) {
  const databaseUrl = new URL(process.env.DATABASE_URL);
  const isLocalHost = databaseUrl.hostname === "127.0.0.1" || databaseUrl.hostname === "localhost";
  const isDemoDatabase = databaseUrl.port === "3307" && databaseUrl.pathname === "/admin_bloom";
  if (!isLocalHost || !isDemoDatabase) {
    throw new Error(
      "test:seed only runs against the local 127.0.0.1:3307/admin_bloom demo database",
    );
  }
}

function run(command: string, args: string[], envOverrides: Record<string, string | undefined> = {}) {
  const env = { ...process.env };
  for (const [key, value] of Object.entries(envOverrides)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return spawnSync(command, args, {
    cwd: process.cwd(),
    env,
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 10 * 1024 * 1024,
  });
}

function commandOutput(result: SpawnSyncReturns<string>) {
  return `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim();
}

function assertSucceeded(result: SpawnSyncReturns<string>, label: string) {
  if (result.status !== 0) {
    throw new Error(`${label} failed with status ${String(result.status)}:\n${commandOutput(result)}`);
  }
}

function assertFailed(result: SpawnSyncReturns<string>, label: string, expectedMessage?: RegExp) {
  if (result.status === 0) throw new Error(`${label} unexpectedly succeeded`);
  if (expectedMessage && !expectedMessage.test(commandOutput(result))) {
    throw new Error(`${label} failed for the wrong reason:\n${commandOutput(result)}`);
  }
}

function runSeed(allowed: boolean) {
  return run("npm", ["run", "db:seed"], {
    [destructiveFlag]: allowed ? "true" : undefined,
  });
}

function runVerify() {
  return run("npx", ["tsx", "--tsconfig", "tsconfig.backend.json", "scripts/verify-tenant-seed.ts"]);
}

function runDockerSql(sql: string) {
  const result = spawnSync(
    "docker",
    [
      "compose",
      "exec",
      "-T",
      "mysql",
      "sh",
      "-lc",
      'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --user=root "$MYSQL_DATABASE"',
    ],
    {
      cwd: process.cwd(),
      env: process.env,
      input: sql,
      encoding: "utf8",
      timeout: 30_000,
      maxBuffer: 10 * 1024 * 1024,
    },
  );
  assertSucceeded(result, "temporary MySQL DDL");
}

async function snapshot() {
  const value = await loadCompleteTenantSeedSnapshot(prisma);
  return {
    value,
    serialized: serializeCompleteTenantSeedSnapshot(value),
    hash: hashCompleteTenantSeedSnapshot(value),
  };
}

async function demoUserPasswordSnapshot() {
  const users = await prisma.user.findMany({
    where: {
      id: {
        in: [
          "user-admin",
          "user-system-admin",
          "user-operator",
          "user-auditor",
          "user-readonly",
          "user-nw-operator",
          "user-nw-auditor",
        ],
      },
    },
    select: { id: true, passwordHash: true },
    orderBy: { id: "asc" },
  });
  return JSON.stringify(users);
}

async function dropFailureTrigger() {
  runDockerSql(`DROP TRIGGER IF EXISTS ${triggerName};`);
}

async function cleanupCollisionTenant() {
  await prisma.tenant.deleteMany({ where: { id: collisionTenantId } });
}

async function restoreDemoSeed() {
  await dropFailureTrigger();
  await cleanupCollisionTenant();
  assertSucceeded(runSeed(true), "final demo seed restore");
  assertSucceeded(runVerify(), "final tenant seed verification");
}

async function main() {
  assertSucceeded(runSeed(true), "baseline seed");
  assertSucceeded(runVerify(), "baseline verify");
  const baseline = await snapshot();
  assertExactTenantSeedOracle(baseline.value);

  const unauthorized = runSeed(false);
  assertFailed(unauthorized, "seed without destructive switch", /ADMIN_ALLOW_DESTRUCTIVE_SEED=true/);
  const afterUnauthorized = await snapshot();
  if (afterUnauthorized.serialized !== baseline.serialized) {
    throw new Error("Unauthorized seed changed demo data before failing");
  }
  console.log(`[seed-test] PASS destructive switch preserves ${baseline.hash}`);

  assertSucceeded(runSeed(true), "second idempotent seed");
  assertSucceeded(runVerify(), "second idempotent verify");
  const second = await snapshot();
  if (second.serialized !== baseline.serialized) {
    throw new Error(`Consecutive seed snapshots differ: ${baseline.hash} != ${second.hash}`);
  }
  console.log(`[seed-test] PASS consecutive snapshot ${second.hash}`);

  await prisma.roleResource.deleteMany({ where: { resourceId: "ab-res-data-assets-lineage" } });
  await prisma.systemResource.delete({ where: { id: "ab-res-data-assets-lineage" } });
  assertFailed(runVerify(), "resource leaf deletion verification", /resources oracle mismatch/);
  console.log("[seed-test] PASS missing resource leaf and grants rejected");
  assertSucceeded(runSeed(true), "resource leaf restore");

  const beforeRollback = await snapshot();
  const userPasswordsBeforeRollback = await demoUserPasswordSnapshot();
  await dropFailureTrigger();
  runDockerSql(`
    DELIMITER $$
    CREATE TRIGGER ${triggerName}
    BEFORE INSERT ON orders
    FOR EACH ROW
    BEGIN
      IF NEW.tenant_id = 'tenant-northwind' THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Task 3 injected seed failure';
      END IF;
    END$$
    DELIMITER ;
  `);
  const injectedFailure = runSeed(true);
  assertFailed(injectedFailure, "transaction rollback injection", /Task 3 injected seed failure/);
  const afterRollback = await snapshot();
  if (afterRollback.serialized !== beforeRollback.serialized) {
    throw new Error(`Failed seed did not roll back atomically: ${beforeRollback.hash} != ${afterRollback.hash}`);
  }
  if ((await demoUserPasswordSnapshot()) !== userPasswordsBeforeRollback) {
    throw new Error("Failed seed did not roll back global demo user password hashes");
  }
  console.log(`[seed-test] PASS transaction rollback preserved ${afterRollback.hash}`);
  await dropFailureTrigger();

  await cleanupCollisionTenant();
  await prisma.tenant.create({
    data: {
      id: collisionTenantId,
      code: "seed-collision",
      name: "Task 3 Seed Collision",
      status: "active",
      planCode: "test",
    },
  });
  await prisma.auditLog.delete({ where: { id: collisionAuditId } });
  await prisma.auditLog.create({
    data: {
      id: collisionAuditId,
      tenantId: collisionTenantId,
      actor: "Task 3 test",
      action: "fixture collision",
      target: "preflight",
      time: "test-only",
    },
  });
  const beforeCollisionSeed = await snapshot();
  const userPasswordsBeforeCollision = await demoUserPasswordSnapshot();
  const collisionFailure = runSeed(true);
  assertFailed(collisionFailure, "third-tenant fixture collision", /AuditLog fixture id ab-A-915/);
  const afterCollisionSeed = await snapshot();
  if (afterCollisionSeed.serialized !== beforeCollisionSeed.serialized) {
    throw new Error("Fixture collision seed changed demo data before preflight failure");
  }
  if ((await demoUserPasswordSnapshot()) !== userPasswordsBeforeCollision) {
    throw new Error("Fixture collision seed updated global demo users before preflight failure");
  }
  const collisionRecord = await prisma.auditLog.findUnique({ where: { id: collisionAuditId } });
  if (collisionRecord?.tenantId !== collisionTenantId) {
    throw new Error("Fixture collision record was cleaned or reassigned before seed failure");
  }
  console.log("[seed-test] PASS third-tenant fixture collision rejected before cleanup");
}

let failure: unknown;
try {
  await main();
} catch (error) {
  failure = error;
} finally {
  try {
    await restoreDemoSeed();
  } catch (restoreError) {
    failure = failure
      ? new AggregateError([failure, restoreError], "Seed test and final restore both failed")
      : restoreError;
  }
  await prisma.$disconnect();
}

if (failure) throw failure;
console.log("[seed-test] PASS all tenant seed checks and final restore");
