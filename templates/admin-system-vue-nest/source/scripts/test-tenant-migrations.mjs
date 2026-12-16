import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const mysqlImage = process.env.MIGRATION_TEST_MYSQL_IMAGE || "mysql:8.4";
const parsePositiveTimeout = (name, fallback) => {
  const value = process.env[name];
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer in milliseconds`);
  }
  return parsed;
};
const commandTimeoutMs = parsePositiveTimeout("MIGRATION_TEST_COMMAND_TIMEOUT_MS", 600_000);
const startupTimeoutMs = parsePositiveTimeout("MIGRATION_TEST_STARTUP_TIMEOUT_MS", 300_000);
const containerName = `admin-bloom-migrations-${process.pid}-${Date.now()}`;
const databaseName = "admin_bloom_migration_test";
const rootPassword = randomBytes(18).toString("hex");
const longUserId = `user-${"x".repeat(59)}`;
const userBId = "user-secondary";
const defaultTenantId = "tenant-admin-bloom";
let containerStarted = false;
const expectedMembershipId = (userId) =>
  `membership-${createHash("sha256").update(userId).digest("hex").slice(0, 53)}`;

const oldMigrations = [
  "20260617000000_init",
  "20260622000000_auth_phone_sms_login",
  "20260622001000_auth_login_audits",
  "20260623000000_organization_tree",
  "20260702000000_user_roles_multi_assignment",
  "20260704000000_system_resources",
];

const requiredCompositeFkCaseNames = [
  "membership-role.membership-side",
  "membership-role.role-side",
  "role-resource.role-side",
  "role-resource.resource-side",
  "system-resource.parent",
  "tenant-membership.primary-role",
  "session.membership",
  "session.user",
  "session.tenant",
  "login-audit.membership",
  "login-audit.user",
  "login-audit.tenant",
  "organization.parent",
  "department.organization",
  "department.parent",
  "employee.organization",
  "employee.department",
  "employee.membership",
  "tenant-secret.workspace",
  "tenant-secret.environment",
  "tenant-secret.combined-scope",
];

function assertCompositeFkCoverage(cases) {
  const implementedNames = cases.map(({ name }) => name);
  const missing = requiredCompositeFkCaseNames.filter(
    (name) => !implementedNames.includes(name),
  );
  const unexpected = implementedNames.filter(
    (name) => !requiredCompositeFkCaseNames.includes(name),
  );
  const duplicates = implementedNames.filter(
    (name, index) => implementedNames.indexOf(name) !== index,
  );
  const invalidCategories = cases
    .filter(({ category }) => category !== "foreign-key")
    .map(({ name }) => name);
  if (missing.length || unexpected.length || duplicates.length || invalidCategories.length) {
    throw new Error(
      [
        missing.length ? `missing=${missing.join(",")}` : null,
        unexpected.length ? `unexpected=${unexpected.join(",")}` : null,
        duplicates.length ? `duplicates=${duplicates.join(",")}` : null,
        invalidCategories.length ? `invalid-category=${invalidCategories.join(",")}` : null,
      ]
        .filter(Boolean)
        .join("; "),
    );
  }
  process.stdout.write(`[migrations] PASS composite FK matrix covers ${cases.length} named cases\n`);
}

function runRejectedCases(group, cases) {
  for (const { name, category, constraint, sql } of cases) {
    mysql(sql, {
      expectFailure: true,
      errorPattern: new RegExp(constraint, "i"),
      label: `${group} ${name} [${category}:${constraint}]`,
    });
  }
}

function stage(message) {
  process.stdout.write(`\n[migrations] ${message}\n`);
}

function yieldToSignals() {
  return new Promise((resolvePromise) => setImmediate(resolvePromise));
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: projectRoot,
    encoding: "utf8",
    timeout: commandTimeoutMs,
    ...options,
  });
  if (result.error) throw result.error;
  return result;
}

function requireSuccess(result, label) {
  if (result.status === 0) return result;
  throw new Error(
    `${label} failed with exit ${result.status}\n${result.stdout ?? ""}${result.stderr ?? ""}`,
  );
}

function docker(args, options = {}) {
  return run("docker", args, options);
}

function cleanupContainer(reason) {
  if (!containerStarted) return;
  stage(`cleaning isolated container ${containerName} (${reason})`);
  requireSuccess(docker(["rm", "-f", containerName]), "remove isolated MySQL container");
  containerStarted = false;
  process.stdout.write(`[migrations] PASS cleanup confirmed for ${containerName}\n`);
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    try {
      cleanupContainer(signal);
    } catch (error) {
      process.stderr.write(
        `[migrations] cleanup after ${signal} failed: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    }
    process.exit(signal === "SIGINT" ? 130 : 143);
  });
}

function mysql(sql, { expectFailure, errorPattern, label = "MySQL statement" } = {}) {
  const result = docker(
    [
      "exec",
      "-i",
      containerName,
      "mysql",
      "--protocol=TCP",
      "-h127.0.0.1",
      "-uroot",
      `-p${rootPassword}`,
      "--default-character-set=utf8mb4",
      databaseName,
    ],
    { input: sql },
  );
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (expectFailure) {
    if (result.status === 0) throw new Error(`${label} unexpectedly succeeded`);
    if (errorPattern && !errorPattern.test(output)) {
      throw new Error(`${label} failed for the wrong reason\n${output}`);
    }
    process.stdout.write(`[migrations] PASS rejected: ${label}\n`);
    return output;
  }
  requireSuccess(result, label);
  return result.stdout;
}

function queryScalar(sql) {
  const result = docker(
    [
      "exec",
      "-i",
      containerName,
      "mysql",
      "--protocol=TCP",
      "-h127.0.0.1",
      "-uroot",
      `-p${rootPassword}`,
      "--default-character-set=utf8mb4",
      "--batch",
      "--skip-column-names",
      databaseName,
    ],
    { input: sql },
  );
  requireSuccess(result, "MySQL assertion query");
  return result.stdout.trim();
}

function assertScalar(label, sql, expected) {
  const actual = queryScalar(sql);
  if (actual !== String(expected)) {
    throw new Error(`${label}: expected ${JSON.stringify(String(expected))}, got ${JSON.stringify(actual)}`);
  }
  process.stdout.write(`[migrations] PASS ${label}\n`);
}

function migrationSql(name) {
  return readFileSync(resolve(projectRoot, "prisma", "migrations", name, "migration.sql"), "utf8");
}

function waitForMysql() {
  const deadline = Date.now() + startupTimeoutMs;
  while (Date.now() < deadline) {
    const result = docker([
      "exec",
      containerName,
      "mysqladmin",
      "ping",
      "-h127.0.0.1",
      "-uroot",
      `-p${rootPassword}`,
      "--silent",
    ], { timeout: Math.min(commandTimeoutMs, 10_000) });
    if (result.status === 0) return;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1_000);
  }
  const logs = docker(["logs", containerName]);
  throw new Error(`MySQL did not become healthy\n${logs.stdout ?? ""}${logs.stderr ?? ""}`);
}

function insertLegacyFixture() {
  mysql(`
    INSERT INTO roles (id, name, members, scope, status, created_at, updated_at) VALUES
      ('role-primary', 'Primary Role', 1, 'all', 'active', NOW(3), NOW(3)),
      ('role-secondary', 'Secondary Role', 1, 'limited', 'active', NOW(3), NOW(3));

    INSERT INTO users (id, email, phone, name, password_hash, status, role_id, created_at, updated_at) VALUES
      ('${longUserId}', 'long@example.com', '13900000001', 'Long User', 'test-hash', 'active', 'role-primary', NOW(3), NOW(3)),
      ('${userBId}', 'secondary@example.com', '13900000002', 'Secondary User', 'test-hash', 'active', 'role-secondary', NOW(3), NOW(3));

    INSERT INTO user_roles (user_id, role_id, assigned_at) VALUES
      ('${longUserId}', 'role-primary', NOW(3)),
      ('${longUserId}', 'role-secondary', NOW(3)),
      ('${userBId}', 'role-secondary', NOW(3));

    INSERT INTO sessions (id, user_id, refresh_token, expires_at, created_at)
    VALUES ('session-long', '${longUserId}', 'refresh-token', DATE_ADD(NOW(3), INTERVAL 1 DAY), NOW(3));

    INSERT INTO login_audits (id, user_id, identifier, method, status, created_at) VALUES
      ('audit-long', '${longUserId}', 'long@example.com', 'password', 'success', NOW(3)),
      ('audit-prelogin', NULL, 'unknown@example.com', 'password', 'failure', NOW(3));

    INSERT INTO organizations (id, code, name, path, depth, sort_order, status, created_at, updated_at)
    VALUES ('org-root', '901', 'Root Organization', '/901', 1, 0, 'active', NOW(3), NOW(3));

    INSERT INTO departments (id, organization_id, code, name, path, depth, sort_order, status, created_at, updated_at)
    VALUES ('dept-root', 'org-root', '901D01', 'Root Department', '/901/901D01', 1, 0, 'active', NOW(3), NOW(3));

    INSERT INTO employees (id, employee_no, name, status, organization_id, department_id, user_id, created_at, updated_at)
    VALUES ('employee-long', 'EMP-LONG', 'Long User', 'active', 'org-root', 'dept-root', '${longUserId}', NOW(3), NOW(3));

    INSERT INTO system_resources
      (id, parent_id, type, name, code, sort_order, visible, enabled, keep_alive, path, depth, created_at, updated_at)
    VALUES
      ('resource-root', NULL, 'MENU', 'Root Resource', 'root:view', 0, true, true, false, '/root:view', 1, NOW(3), NOW(3));

    INSERT INTO role_resources (role_id, resource_id, granted_at)
    VALUES ('role-primary', 'resource-root', NOW(3));
  `, { label: "insert legacy fixture" });
}

function assertMappings() {
  const membershipA = expectedMembershipId(longUserId);
  assertScalar(
    "64-character user ID maps deterministically",
    `SELECT id FROM tenant_memberships WHERE user_id = '${longUserId}';`,
    membershipA,
  );
  assertScalar(
    "membership ID remains 64 characters",
    `SELECT CHAR_LENGTH(id) FROM tenant_memberships WHERE user_id = '${longUserId}';`,
    64,
  );
  assertScalar(
    "primary role migrated",
    `SELECT primary_role_id FROM tenant_memberships WHERE user_id = '${longUserId}';`,
    "role-primary",
  );
  assertScalar(
    "multi-role assignments migrated",
    `SELECT COUNT(*) FROM membership_roles WHERE membership_id = '${membershipA}';`,
    2,
  );
  assertScalar(
    "session tenant/member/user migrated",
    `SELECT COUNT(*) FROM sessions WHERE id = 'session-long' AND tenant_id = '${defaultTenantId}' AND membership_id = '${membershipA}' AND user_id = '${longUserId}';`,
    1,
  );
  assertScalar(
    "employee membership migrated",
    `SELECT COUNT(*) FROM employees WHERE id = 'employee-long' AND tenant_id = '${defaultTenantId}' AND membership_id = '${membershipA}';`,
    1,
  );
  assertScalar(
    "identified login audit migrated as a triple",
    `SELECT COUNT(*) FROM login_audits WHERE id = 'audit-long' AND tenant_id = '${defaultTenantId}' AND membership_id = '${membershipA}' AND user_id = '${longUserId}';`,
    1,
  );
  assertScalar(
    "pre-login failure remains outside tenant membership",
    "SELECT COUNT(*) FROM login_audits WHERE id = 'audit-prelogin' AND tenant_id IS NULL AND membership_id IS NULL AND user_id IS NULL;",
    1,
  );
  assertScalar(
    "default membership slot backfilled",
    `SELECT COUNT(*) FROM tenant_memberships WHERE user_id = '${longUserId}' AND is_default = true AND BINARY default_user_slot = BINARY user_id;`,
    1,
  );
  assertScalar(
    "default workspace slot backfilled",
    `SELECT COUNT(*) FROM workspaces WHERE tenant_id = '${defaultTenantId}' AND is_default = true AND BINARY default_tenant_slot = BINARY tenant_id;`,
    1,
  );
}

function assertLoginAuditConstraints() {
  const membershipA = expectedMembershipId(longUserId);
  const invalidStatusCases = [
    ["upper", "SUCCESS"],
    ["title", "Success"],
    ["trailing-space", "success "],
    ["unknown", "pending"],
  ];
  for (const [caseName, status] of invalidStatusCases) {
    mysql(
      `INSERT INTO login_audits (id, tenant_id, membership_id, user_id, identifier, method, status, created_at)
       VALUES ('audit-invalid-status-${caseName}', NULL, NULL, NULL, 'anonymous', 'password', '${status}', NOW(3));`,
      {
        expectFailure: true,
        errorPattern: /ck_login_audits_status_enum/i,
        label: `LoginAudit rejects non-canonical status ${JSON.stringify(status)}`,
      },
    );
  }
  mysql(
    `INSERT INTO login_audits (id, tenant_id, membership_id, user_id, identifier, method, status, created_at)
     VALUES ('audit-success-anonymous', NULL, NULL, NULL, 'anonymous', 'password', 'success', NOW(3));`,
    {
      expectFailure: true,
      errorPattern: /ck_login_audits_success_subject|check constraint/i,
      label: "successful LoginAudit without any subject",
    },
  );
  mysql(
    `INSERT INTO login_audits (id, tenant_id, membership_id, user_id, identifier, method, status, created_at)
     VALUES ('audit-success-user-only', NULL, NULL, '${userBId}', 'secondary@example.com', 'password', 'success', NOW(3));`,
    {
      expectFailure: true,
      errorPattern: /ck_login_audits_success_subject|check constraint/i,
      label: "successful LoginAudit with only global user",
    },
  );
  mysql(
    `INSERT INTO login_audits (id, tenant_id, membership_id, user_id, identifier, method, status, created_at)
     VALUES ('audit-success-complete', '${defaultTenantId}', '${membershipA}', '${longUserId}', 'long@example.com', 'password', 'success', NOW(3));`,
    { label: "successful LoginAudit with complete tenant/member/user subject" },
  );
  mysql(
    `INSERT INTO login_audits (id, tenant_id, membership_id, user_id, identifier, method, status, created_at)
     VALUES ('audit-failure-anonymous', NULL, NULL, NULL, 'anonymous', 'password', 'failure', NOW(3));`,
    { label: "failed LoginAudit may remain anonymous" },
  );
  mysql(
    `INSERT INTO login_audits (id, tenant_id, membership_id, user_id, identifier, method, status, created_at)
     VALUES ('audit-wrong-user', '${defaultTenantId}', '${membershipA}', '${userBId}', 'wrong', 'password', 'failure', NOW(3));`,
    {
      expectFailure: true,
      errorPattern: /login_audits_tenant_id_membership_id_user_id_fkey|foreign key constraint fails/i,
      label: "LoginAudit membership-a with user-b",
    },
  );
  mysql(
    `INSERT INTO login_audits (id, tenant_id, membership_id, user_id, identifier, method, status, created_at)
     VALUES ('audit-member-without-user', '${defaultTenantId}', '${membershipA}', NULL, 'missing-user', 'password', 'failure', NOW(3));`,
    {
      expectFailure: true,
      errorPattern: /ck_login_audits_tenant_membership_pair|check constraint/i,
      label: "LoginAudit membership without user",
    },
  );
  mysql(
    `INSERT INTO login_audits (id, tenant_id, membership_id, user_id, identifier, method, status, created_at)
     VALUES ('audit-tenant-without-member', '${defaultTenantId}', NULL, '${longUserId}', 'missing-member', 'password', 'failure', NOW(3));`,
    {
      expectFailure: true,
      errorPattern: /ck_login_audits_tenant_membership_pair|check constraint/i,
      label: "LoginAudit tenant without membership",
    },
  );
  mysql(
    `INSERT INTO login_audits (id, tenant_id, membership_id, user_id, identifier, method, status, created_at)
     VALUES ('audit-user-only', NULL, NULL, '${userBId}', 'secondary@example.com', 'password', 'failure', NOW(3));`,
    { label: "LoginAudit may identify only the global user before tenant selection" },
  );
  assertScalar(
    "LoginAudit accepts complete success and both pre-tenant failure forms",
    `SELECT COUNT(*) FROM login_audits WHERE id IN ('audit-success-complete', 'audit-failure-anonymous', 'audit-user-only');`,
    3,
  );
}

function secretValues({ id, scopeKey, key, workspaceId = "NULL", environmentId = "NULL", cipher = "X'01'", ivBytes = 12, tagBytes = 16, version = 1 }) {
  return `('${id}', '${defaultTenantId}', ${workspaceId}, ${environmentId}, '${scopeKey}', '${key}', ${cipher}, UNHEX(REPEAT('01', ${ivBytes})), UNHEX(REPEAT('02', ${tagBytes})), ${version}, NOW(3), NOW(3))`;
}

function insertSecret(values, options) {
  return mysql(
    `INSERT INTO tenant_secrets
      (id, tenant_id, workspace_id, environment_id, scope_key, \`key\`, cipher_text, iv, auth_tag, key_version, created_at, updated_at)
     VALUES ${values};`,
    options,
  );
}

function assertSecretConstraints() {
  const workspace = "'workspace-admin-bloom-default'";
  const environment = "'environment-admin-bloom-development'";
  insertSecret(secretValues({ id: "secret-valid-tenant", scopeKey: "tenant", key: "tenant.valid" }), { label: "valid tenant secret" });
  insertSecret(secretValues({ id: "secret-valid-workspace", workspaceId: workspace, scopeKey: "workspace:workspace-admin-bloom-default", key: "workspace.valid" }), { label: "valid workspace secret" });
  insertSecret(secretValues({ id: "secret-valid-environment", environmentId: environment, scopeKey: "environment:environment-admin-bloom-development", key: "environment.valid" }), { label: "valid environment secret" });
  insertSecret(secretValues({ id: "secret-valid-combined", workspaceId: workspace, environmentId: environment, scopeKey: "workspace:workspace-admin-bloom-default:environment:environment-admin-bloom-development", key: "combined.valid" }), { label: "valid combined secret" });
  assertScalar(
    "all four legal secret scopes accept valid cipher shapes",
    "SELECT COUNT(*) FROM tenant_secrets WHERE id LIKE 'secret-valid-%';",
    4,
  );
  insertSecret(secretValues({ id: "secret-duplicate-tenant", scopeKey: "tenant", key: "tenant.valid" }), {
    expectFailure: true,
    errorPattern: /uk_tenant_secrets_scope_key|duplicate entry/i,
    label: "duplicate tenant-scoped secret key",
  });

  const scopeFailures = [
    ["secret-scope-upper", "TENANT", "scope.upper"],
    ["secret-scope-space", "tenant ", "scope.space"],
  ];
  for (const [id, scopeKey, key] of scopeFailures) {
    insertSecret(secretValues({ id, scopeKey, key }), {
      expectFailure: true,
      errorPattern: /ck_tenant_secrets_scope|check constraint/i,
      label: `strict secret scope ${JSON.stringify(scopeKey)}`,
    });
  }
  insertSecret(secretValues({ id: "secret-workspace-case", workspaceId: workspace, scopeKey: "workspace:WORKSPACE-ADMIN-BLOOM-DEFAULT", key: "scope.workspace.case" }), {
    expectFailure: true,
    errorPattern: /ck_tenant_secrets_scope|check constraint/i,
    label: "workspace scope ID case variant",
  });
  insertSecret(secretValues({ id: "secret-environment-case", environmentId: environment, scopeKey: "environment:ENVIRONMENT-ADMIN-BLOOM-DEVELOPMENT", key: "scope.environment.case" }), {
    expectFailure: true,
    errorPattern: /ck_tenant_secrets_scope|check constraint/i,
    label: "environment scope ID case variant",
  });

  const shapeFailures = [
    ["secret-short-iv", { scopeKey: "tenant", key: "shape.iv", ivBytes: 1 }],
    ["secret-short-tag", { scopeKey: "tenant", key: "shape.tag", tagBytes: 1 }],
    ["secret-zero-version", { scopeKey: "tenant", key: "shape.version", version: 0 }],
    ["secret-empty-cipher", { scopeKey: "tenant", key: "shape.cipher", cipher: "X''" }],
  ];
  for (const [id, shape] of shapeFailures) {
    insertSecret(secretValues({ id, ...shape }), {
      expectFailure: true,
      errorPattern: /ck_tenant_secrets_cipher_shape|check constraint/i,
      label: `invalid encrypted secret shape ${id}`,
    });
  }
}

function assertDefaultSlots() {
  mysql(`
    INSERT INTO tenants (id, code, name, status, plan_code, created_at, updated_at)
    VALUES ('tenant-secondary', 'secondary', 'Secondary Tenant', 'active', 'default', NOW(3), NOW(3));
  `, { label: "create secondary tenant" });

  mysql(
    `INSERT INTO tenant_memberships
      (id, tenant_id, user_id, primary_role_id, status, is_default, default_user_slot, created_at, updated_at)
     VALUES ('membership-invalid-false-slot', 'tenant-secondary', '${userBId}', NULL, 'active', false, 'not-a-user-id', NOW(3), NOW(3));`,
    {
      expectFailure: true,
      errorPattern: /ck_memberships_default_user_slot|check constraint/i,
      label: "non-default membership with populated slot",
    },
  );
  mysql(
    `INSERT INTO tenant_memberships
      (id, tenant_id, user_id, primary_role_id, status, is_default, default_user_slot, created_at, updated_at)
     VALUES ('membership-invalid-true-slot', 'tenant-secondary', '${userBId}', NULL, 'active', true, 'wrong-user-id', NOW(3), NOW(3));`,
    {
      expectFailure: true,
      errorPattern: /ck_memberships_default_user_slot|check constraint/i,
      label: "default membership with mismatched slot",
    },
  );

  mysql(
    `INSERT INTO tenant_memberships
      (id, tenant_id, user_id, primary_role_id, status, is_default, default_user_slot, created_at, updated_at)
     VALUES ('membership-duplicate-default', 'tenant-secondary', '${longUserId}', NULL, 'active', true, '${longUserId}', NOW(3), NOW(3));`,
    {
      expectFailure: true,
      errorPattern: /uk_memberships_default_user_slot|duplicate entry/i,
      label: "second default membership for one global user",
    },
  );
  mysql(`
    INSERT INTO tenant_memberships
      (id, tenant_id, user_id, primary_role_id, status, is_default, default_user_slot, created_at, updated_at)
    VALUES
      ('membership-secondary-a', 'tenant-secondary', '${longUserId}', NULL, 'active', false, NULL, NOW(3), NOW(3)),
      ('membership-secondary-b', 'tenant-secondary', '${userBId}', NULL, 'active', false, NULL, NOW(3), NOW(3));
  `, { label: "multiple non-default memberships" });
  assertScalar(
    "multiple non-default memberships remain allowed",
    "SELECT COUNT(*) FROM tenant_memberships WHERE tenant_id = 'tenant-secondary' AND is_default = false AND default_user_slot IS NULL;",
    2,
  );

  mysql(
    `INSERT INTO workspaces
      (id, tenant_id, code, name, status, is_default, default_tenant_slot, created_at, updated_at)
     VALUES ('workspace-invalid-false-slot', '${defaultTenantId}', 'invalid-false-slot', 'Invalid False Slot', 'active', false, 'not-a-tenant-id', NOW(3), NOW(3));`,
    {
      expectFailure: true,
      errorPattern: /ck_workspaces_default_tenant_slot|check constraint/i,
      label: "non-default workspace with populated slot",
    },
  );
  mysql(
    `INSERT INTO workspaces
      (id, tenant_id, code, name, status, is_default, default_tenant_slot, created_at, updated_at)
     VALUES ('workspace-invalid-true-slot', 'tenant-secondary', 'invalid-true-slot', 'Invalid True Slot', 'active', true, 'wrong-tenant-id', NOW(3), NOW(3));`,
    {
      expectFailure: true,
      errorPattern: /ck_workspaces_default_tenant_slot|check constraint/i,
      label: "default workspace with mismatched slot",
    },
  );

  mysql(
    `INSERT INTO workspaces
      (id, tenant_id, code, name, status, is_default, default_tenant_slot, created_at, updated_at)
     VALUES ('workspace-duplicate-default', '${defaultTenantId}', 'duplicate-default', 'Duplicate Default', 'active', true, '${defaultTenantId}', NOW(3), NOW(3));`,
    {
      expectFailure: true,
      errorPattern: /uk_workspaces_default_tenant_slot|duplicate entry/i,
      label: "second default workspace for one tenant",
    },
  );
  mysql(`
    INSERT INTO workspaces
      (id, tenant_id, code, name, status, is_default, default_tenant_slot, created_at, updated_at)
    VALUES
      ('workspace-extra-a', '${defaultTenantId}', 'extra-a', 'Extra A', 'active', false, NULL, NOW(3), NOW(3)),
      ('workspace-extra-b', '${defaultTenantId}', 'extra-b', 'Extra B', 'active', false, NULL, NOW(3), NOW(3)),
      ('workspace-secondary', 'tenant-secondary', 'default', 'Secondary Default', 'active', true, 'tenant-secondary', NOW(3), NOW(3));
  `, { label: "multiple non-default workspaces" });
  assertScalar(
    "multiple non-default workspaces remain allowed",
    `SELECT COUNT(*) FROM workspaces WHERE tenant_id = '${defaultTenantId}' AND is_default = false AND default_tenant_slot IS NULL;`,
    2,
  );

  mysql(`
    INSERT INTO roles (id, tenant_id, code, name, members, scope, status, created_at, updated_at)
    VALUES ('role-tenant-secondary', 'tenant-secondary', 'secondary-role', 'Secondary Tenant Role', 0, 'limited', 'active', NOW(3), NOW(3));

    INSERT INTO system_resources
      (id, tenant_id, parent_id, type, name, code, sort_order, visible, enabled, keep_alive, path, depth, created_at, updated_at)
    VALUES
      ('resource-tenant-secondary', 'tenant-secondary', NULL, 'MENU', 'Secondary Resource', 'secondary:view', 0, true, true, false, '/secondary:view', 1, NOW(3), NOW(3));
  `, { label: "create secondary role and resource for cross-tenant checks" });
}

function createCompositeFkFixtures() {
  mysql(`
    INSERT INTO system_resources
      (id, tenant_id, parent_id, type, name, code, sort_order, visible, enabled, keep_alive, path, depth, created_at, updated_at)
    VALUES
      ('resource-admin-child', '${defaultTenantId}', 'resource-root', 'MENU', 'Admin Child', 'admin-child:view', 1, true, true, false, '/root:view/admin-child:view', 2, NOW(3), NOW(3));

    INSERT INTO organizations
      (id, tenant_id, code, name, parent_id, path, depth, sort_order, status, created_at, updated_at)
    VALUES
      ('org-admin-child', '${defaultTenantId}', '902', 'Admin Child Organization', 'org-root', '/901/902', 2, 1, 'active', NOW(3), NOW(3)),
      ('org-secondary-root', 'tenant-secondary', '901', 'Secondary Root Organization', NULL, '/901', 1, 0, 'active', NOW(3), NOW(3)),
      ('org-secondary-child', 'tenant-secondary', '902', 'Secondary Child Organization', 'org-secondary-root', '/901/902', 2, 1, 'active', NOW(3), NOW(3));

    INSERT INTO departments
      (id, tenant_id, organization_id, code, name, parent_id, path, depth, sort_order, status, created_at, updated_at)
    VALUES
      ('dept-admin-child', '${defaultTenantId}', 'org-root', '901D02', 'Admin Child Department', 'dept-root', '/901/901D01/901D02', 2, 1, 'active', NOW(3), NOW(3)),
      ('dept-secondary-root', 'tenant-secondary', 'org-secondary-root', '901D01', 'Secondary Root Department', NULL, '/901/901D01', 1, 0, 'active', NOW(3), NOW(3)),
      ('dept-secondary-child', 'tenant-secondary', 'org-secondary-root', '901D02', 'Secondary Child Department', 'dept-secondary-root', '/901/901D01/901D02', 2, 1, 'active', NOW(3), NOW(3));

    INSERT INTO environments
      (id, tenant_id, code, name, type, status, created_at, updated_at)
    VALUES
      ('environment-secondary', 'tenant-secondary', 'development', 'Secondary Development', 'development', 'active', NOW(3), NOW(3));

    UPDATE tenant_memberships
    SET primary_role_id = 'role-tenant-secondary'
    WHERE id = 'membership-secondary-a' AND tenant_id = 'tenant-secondary';

    INSERT INTO membership_roles (tenant_id, membership_id, role_id, assigned_at)
    VALUES ('tenant-secondary', 'membership-secondary-a', 'role-tenant-secondary', NOW(3));

    INSERT INTO role_resources (tenant_id, role_id, resource_id, granted_at)
    VALUES ('tenant-secondary', 'role-tenant-secondary', 'resource-tenant-secondary', NOW(3));

    INSERT INTO employees
      (id, tenant_id, employee_no, name, status, organization_id, department_id, membership_id, created_at, updated_at)
    VALUES
      ('employee-secondary', 'tenant-secondary', 'EMP-SECONDARY', 'Secondary Employee', 'active', 'org-secondary-root', 'dept-secondary-root', 'membership-secondary-b', NOW(3), NOW(3));

    INSERT INTO sessions
      (id, tenant_id, membership_id, user_id, refresh_token, expires_at, created_at)
    VALUES
      ('session-secondary-valid', 'tenant-secondary', 'membership-secondary-a', '${longUserId}', 'secondary-valid-token', DATE_ADD(NOW(3), INTERVAL 1 DAY), NOW(3));

    INSERT INTO login_audits
      (id, tenant_id, membership_id, user_id, identifier, method, status, created_at)
    VALUES
      ('audit-secondary-valid', 'tenant-secondary', 'membership-secondary-a', '${longUserId}', 'long@example.com', 'password', 'failure', NOW(3));

    INSERT INTO tenant_secrets
      (id, tenant_id, workspace_id, environment_id, scope_key, \`key\`, cipher_text, iv, auth_tag, key_version, created_at, updated_at)
    VALUES
      ('secret-secondary-valid', 'tenant-secondary', 'workspace-secondary', 'environment-secondary', 'workspace:workspace-secondary:environment:environment-secondary', 'matrix.valid', X'01', UNHEX(REPEAT('01', 12)), UNHEX(REPEAT('02', 16)), 1, NOW(3), NOW(3));
  `, { label: "create valid positive fixtures for every composite tenant relation" });

  assertScalar(
    "positive composite tenant fixtures exist",
    `SELECT
       (SELECT COUNT(*) FROM system_resources WHERE id = 'resource-admin-child' AND parent_id = 'resource-root')
       + (SELECT COUNT(*) FROM organizations WHERE id = 'org-secondary-child' AND parent_id = 'org-secondary-root')
       + (SELECT COUNT(*) FROM departments WHERE id = 'dept-secondary-child' AND parent_id = 'dept-secondary-root')
       + (SELECT COUNT(*) FROM employees WHERE id = 'employee-secondary' AND membership_id = 'membership-secondary-b')
       + (SELECT COUNT(*) FROM sessions WHERE id = 'session-secondary-valid')
       + (SELECT COUNT(*) FROM login_audits WHERE id = 'audit-secondary-valid')
       + (SELECT COUNT(*) FROM tenant_secrets WHERE id = 'secret-secondary-valid');`,
    7,
  );
}

function compositeFkCases() {
  const membershipA = expectedMembershipId(longUserId);
  return [
    {
      name: "membership-role.membership-side",
      category: "foreign-key",
      constraint: "membership_roles_tenant_id_membership_id_fkey",
      sql: `INSERT INTO membership_roles (tenant_id, membership_id, role_id, assigned_at)
            VALUES ('tenant-secondary', '${membershipA}', 'role-tenant-secondary', NOW(3));`,
    },
    {
      name: "membership-role.role-side",
      category: "foreign-key",
      constraint: "membership_roles_tenant_id_role_id_fkey",
      sql: `INSERT INTO membership_roles (tenant_id, membership_id, role_id, assigned_at)
            VALUES ('${defaultTenantId}', '${membershipA}', 'role-tenant-secondary', NOW(3));`,
    },
    {
      name: "role-resource.role-side",
      category: "foreign-key",
      constraint: "role_resources_tenant_id_role_id_fkey",
      sql: `INSERT INTO role_resources (tenant_id, role_id, resource_id, granted_at)
            VALUES ('tenant-secondary', 'role-primary', 'resource-tenant-secondary', NOW(3));`,
    },
    {
      name: "role-resource.resource-side",
      category: "foreign-key",
      constraint: "role_resources_tenant_id_resource_id_fkey",
      sql: `INSERT INTO role_resources (tenant_id, role_id, resource_id, granted_at)
            VALUES ('${defaultTenantId}', 'role-primary', 'resource-tenant-secondary', NOW(3));`,
    },
    {
      name: "system-resource.parent",
      category: "foreign-key",
      constraint: "system_resources_tenant_id_parent_id_fkey",
      sql: `INSERT INTO system_resources
              (id, tenant_id, parent_id, type, name, code, sort_order, visible, enabled, keep_alive, path, depth, created_at, updated_at)
            VALUES
              ('resource-cross-parent', '${defaultTenantId}', 'resource-tenant-secondary', 'MENU', 'Cross Parent', 'cross-parent:view', 0, true, true, false, '/cross-parent:view', 2, NOW(3), NOW(3));`,
    },
    {
      name: "tenant-membership.primary-role",
      category: "foreign-key",
      constraint: "tenant_memberships_tenant_id_primary_role_id_fkey",
      sql: "UPDATE tenant_memberships SET primary_role_id = 'role-primary' WHERE id = 'membership-secondary-b';",
    },
    {
      name: "session.membership",
      category: "foreign-key",
      constraint: "sessions_tenant_id_membership_id_user_id_fkey",
      sql: `INSERT INTO sessions (id, tenant_id, membership_id, user_id, refresh_token, expires_at, created_at)
            VALUES ('session-cross-membership', '${defaultTenantId}', 'membership-secondary-a', '${longUserId}', 'cross-membership-token', DATE_ADD(NOW(3), INTERVAL 1 DAY), NOW(3));`,
    },
    {
      name: "session.user",
      category: "foreign-key",
      constraint: "sessions_tenant_id_membership_id_user_id_fkey",
      sql: `INSERT INTO sessions (id, tenant_id, membership_id, user_id, refresh_token, expires_at, created_at)
            VALUES ('session-cross-user', '${defaultTenantId}', '${membershipA}', '${userBId}', 'cross-user-token', DATE_ADD(NOW(3), INTERVAL 1 DAY), NOW(3));`,
    },
    {
      name: "session.tenant",
      category: "foreign-key",
      constraint: "sessions_tenant_id_membership_id_user_id_fkey",
      sql: `INSERT INTO sessions (id, tenant_id, membership_id, user_id, refresh_token, expires_at, created_at)
            VALUES ('session-cross-tenant', 'tenant-secondary', '${membershipA}', '${longUserId}', 'cross-tenant-token', DATE_ADD(NOW(3), INTERVAL 1 DAY), NOW(3));`,
    },
    {
      name: "login-audit.membership",
      category: "foreign-key",
      constraint: "login_audits_tenant_id_membership_id_user_id_fkey",
      sql: `INSERT INTO login_audits (id, tenant_id, membership_id, user_id, identifier, method, status, created_at)
            VALUES ('audit-cross-membership', '${defaultTenantId}', 'membership-secondary-a', '${longUserId}', 'cross', 'password', 'failure', NOW(3));`,
    },
    {
      name: "login-audit.user",
      category: "foreign-key",
      constraint: "login_audits_tenant_id_membership_id_user_id_fkey",
      sql: `INSERT INTO login_audits (id, tenant_id, membership_id, user_id, identifier, method, status, created_at)
            VALUES ('audit-cross-user', '${defaultTenantId}', '${membershipA}', '${userBId}', 'cross', 'password', 'failure', NOW(3));`,
    },
    {
      name: "login-audit.tenant",
      category: "foreign-key",
      constraint: "login_audits_tenant_id_membership_id_user_id_fkey",
      sql: `INSERT INTO login_audits (id, tenant_id, membership_id, user_id, identifier, method, status, created_at)
            VALUES ('audit-cross-tenant', 'tenant-secondary', '${membershipA}', '${longUserId}', 'cross', 'password', 'failure', NOW(3));`,
    },
    {
      name: "organization.parent",
      category: "foreign-key",
      constraint: "organizations_tenant_id_parent_id_fkey",
      sql: `INSERT INTO organizations
              (id, tenant_id, code, name, parent_id, path, depth, sort_order, status, created_at, updated_at)
            VALUES
              ('org-cross-parent', '${defaultTenantId}', '903', 'Cross Parent Organization', 'org-secondary-root', '/903', 2, 0, 'active', NOW(3), NOW(3));`,
    },
    {
      name: "department.organization",
      category: "foreign-key",
      constraint: "departments_tenant_id_organization_id_fkey",
      sql: `INSERT INTO departments
              (id, tenant_id, organization_id, code, name, parent_id, path, depth, sort_order, status, created_at, updated_at)
            VALUES
              ('dept-cross-organization', '${defaultTenantId}', 'org-secondary-root', 'CROSS-ORG', 'Cross Organization Department', NULL, '/cross-org', 1, 0, 'active', NOW(3), NOW(3));`,
    },
    {
      name: "department.parent",
      category: "foreign-key",
      constraint: "departments_tenant_id_parent_id_fkey",
      sql: `INSERT INTO departments
              (id, tenant_id, organization_id, code, name, parent_id, path, depth, sort_order, status, created_at, updated_at)
            VALUES
              ('dept-cross-parent', '${defaultTenantId}', 'org-root', 'CROSS-PARENT', 'Cross Parent Department', 'dept-secondary-root', '/cross-parent', 2, 0, 'active', NOW(3), NOW(3));`,
    },
    {
      name: "employee.organization",
      category: "foreign-key",
      constraint: "employees_tenant_id_organization_id_fkey",
      sql: `INSERT INTO employees
              (id, tenant_id, employee_no, name, status, organization_id, department_id, membership_id, created_at, updated_at)
            VALUES
              ('employee-cross-organization', '${defaultTenantId}', 'EMP-CROSS-ORG', 'Cross Organization Employee', 'active', 'org-secondary-root', NULL, NULL, NOW(3), NOW(3));`,
    },
    {
      name: "employee.department",
      category: "foreign-key",
      constraint: "employees_tenant_id_department_id_fkey",
      sql: `INSERT INTO employees
              (id, tenant_id, employee_no, name, status, organization_id, department_id, membership_id, created_at, updated_at)
            VALUES
              ('employee-cross-department', '${defaultTenantId}', 'EMP-CROSS-DEPT', 'Cross Department Employee', 'active', 'org-root', 'dept-secondary-root', NULL, NOW(3), NOW(3));`,
    },
    {
      name: "employee.membership",
      category: "foreign-key",
      constraint: "employees_tenant_id_membership_id_fkey",
      sql: "UPDATE employees SET membership_id = 'membership-secondary-a' WHERE id = 'employee-long';",
    },
    {
      name: "tenant-secret.workspace",
      category: "foreign-key",
      constraint: "tenant_secrets_tenant_id_workspace_id_fkey",
      sql: `INSERT INTO tenant_secrets
              (id, tenant_id, workspace_id, environment_id, scope_key, \`key\`, cipher_text, iv, auth_tag, key_version, created_at, updated_at)
            VALUES
              ('secret-cross-workspace', '${defaultTenantId}', 'workspace-secondary', NULL, 'workspace:workspace-secondary', 'cross.workspace', X'01', UNHEX(REPEAT('01', 12)), UNHEX(REPEAT('02', 16)), 1, NOW(3), NOW(3));`,
    },
    {
      name: "tenant-secret.environment",
      category: "foreign-key",
      constraint: "tenant_secrets_tenant_id_environment_id_fkey",
      sql: `INSERT INTO tenant_secrets
              (id, tenant_id, workspace_id, environment_id, scope_key, \`key\`, cipher_text, iv, auth_tag, key_version, created_at, updated_at)
            VALUES
              ('secret-cross-environment', '${defaultTenantId}', NULL, 'environment-secondary', 'environment:environment-secondary', 'cross.environment', X'01', UNHEX(REPEAT('01', 12)), UNHEX(REPEAT('02', 16)), 1, NOW(3), NOW(3));`,
    },
    {
      name: "tenant-secret.combined-scope",
      category: "foreign-key",
      constraint: "tenant_secrets_tenant_id_(workspace|environment)_id_fkey",
      sql: `INSERT INTO tenant_secrets
              (id, tenant_id, workspace_id, environment_id, scope_key, \`key\`, cipher_text, iv, auth_tag, key_version, created_at, updated_at)
            VALUES
              ('secret-cross-combined', '${defaultTenantId}', 'workspace-secondary', 'environment-secondary', 'workspace:workspace-secondary:environment:environment-secondary', 'cross.combined', X'01', UNHEX(REPEAT('01', 12)), UNHEX(REPEAT('02', 16)), 1, NOW(3), NOW(3));`,
    },
  ];
}

function assertCrossTenantRelations() {
  const cases = compositeFkCases();
  assertCompositeFkCoverage(cases);
  runRejectedCases("composite tenant FK", cases);
}

async function main() {
  stage(`checking Docker and starting isolated ${mysqlImage}`);
  requireSuccess(docker(["version", "--format", "{{.Server.Version}}"]), "Docker availability check");
  requireSuccess(
    docker([
      "run",
      "--rm",
      "-d",
      "--name",
      containerName,
      "-e",
      `MYSQL_ROOT_PASSWORD=${rootPassword}`,
      "-e",
      `MYSQL_DATABASE=${databaseName}`,
      mysqlImage,
    ]),
    "start isolated MySQL",
  );
  containerStarted = true;
  waitForMysql();
  await yieldToSignals();

  const mysqlVersion = queryScalar("SELECT VERSION();");
  if (!/^8\.4(?:\.|$)/.test(mysqlVersion)) {
    throw new Error(`migration tests require MySQL 8.4, received ${mysqlVersion}`);
  }
  process.stdout.write(`[migrations] PASS MySQL version ${mysqlVersion}\n`);

  stage("applying six historical migrations");
  for (const migration of oldMigrations) {
    mysql(migrationSql(migration), { label: `historical migration ${migration}` });
    await yieldToSignals();
  }

  stage("inserting old-schema fixture including 64-character user ID");
  insertLegacyFixture();
  await yieldToSignals();

  stage("applying two tenant migrations");
  mysql(migrationSql("20260712090000_tenant_control_plane"), { label: "tenant control-plane migration" });
  mysql(migrationSql("20260712100000_tenant_constraints"), { label: "tenant constraints migration" });
  await yieldToSignals();

  stage("asserting migrated data mappings");
  assertMappings();
  await yieldToSignals();

  stage("asserting LoginAudit triple consistency");
  assertLoginAuditConstraints();
  await yieldToSignals();

  stage("asserting encrypted secret scope and shape constraints");
  assertSecretConstraints();
  await yieldToSignals();

  stage("asserting unique default membership/workspace slots");
  assertDefaultSlots();
  await yieldToSignals();

  stage("creating positive composite tenant foreign-key fixtures");
  createCompositeFkFixtures();
  await yieldToSignals();

  stage("asserting table-driven composite tenant foreign-key matrix");
  assertCrossTenantRelations();

  stage("PASS all tenant migration checks");
}

try {
  await main();
} catch (error) {
  process.stderr.write(`\n[migrations] FAIL ${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
} finally {
  try {
    cleanupContainer("finally");
  } catch (error) {
    process.stderr.write(
      `[migrations] FAIL cleanup: ${error instanceof Error ? error.stack : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
