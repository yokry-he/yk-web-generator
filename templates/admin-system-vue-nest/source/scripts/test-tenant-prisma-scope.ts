import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { NestFactory } from "@nestjs/core";
import { Prisma } from "../backend/generated/prisma/client";
import { DatabaseModule } from "../backend/src/database/database.module";
import { PrismaService } from "../backend/src/database/prisma.service";
import { TenantPrismaService } from "../backend/src/database/tenant-prisma.service";
import { assertRelationScalarAttackCoverage } from "../backend/src/database/tenant-relation-scalar-test-support";
import { runWithCleanup } from "./cleanup-steps";
import {
  TENANT_DELEGATE_KEYS,
  TENANT_OPERATIONS,
} from "../backend/src/database/tenant-query-scope";

const runId = randomUUID().replaceAll("-", "").slice(0, 10);
const tenantAId = `scope-tenant-a-${runId}`;
const tenantBId = `scope-tenant-b-${runId}`;
const userAId = `scope-user-a-${runId}`;
const userBId = `scope-user-b-${runId}`;
const userAlternateAId = `scope-user-alt-${runId}`;
const membershipAId = `scope-membership-a-${runId}`;
const membershipBId = `scope-membership-b-${runId}`;
const membershipAlternateAId = `scope-membership-alt-${runId}`;
const sessionAId = `scope-session-a-${runId}`;
const organizationAId = `scope-org-a-${runId}`;
const organizationChildAId = `scope-org-child-a-${runId}`;
const organizationAlternateAId = `scope-org-alt-a-${runId}`;
const departmentAId = `scope-dept-a-${runId}`;
const departmentAlternateAId = `scope-dept-alt-a-${runId}`;
const employeeAId = `scope-employee-a-${runId}`;
const roleAId = `scope-role-a-${runId}`;
const roleAlternateAId = `scope-role-alt-a-${runId}`;
const resourceAId = `scope-resource-a-${runId}`;
const resourceAlternateAId = `scope-resource-alt-a-${runId}`;
const workspaceAId = `scope-workspace-a-${runId}`;
const workspaceAlternateAId = `scope-workspace-alt-a-${runId}`;
const environmentAId = `scope-environment-a-${runId}`;
const environmentAlternateAId = `scope-environment-alt-a-${runId}`;
const tenantSecretAId = `scope-secret-a-${runId}`;
const foreignOrderId = `scope-b-${runId}`;
const createManyOrderId = `scope-cm-${runId}`;
const upsertOrderId = `scope-up-${runId}`;
const raw = new PrismaService();
let app: Awaited<ReturnType<typeof NestFactory.createApplicationContext>> | undefined;

function orderData(id: string, tenantId: string, status = "pending") {
  return {
    id,
    tenantId,
    customer: "Tenant scope integration",
    owner: "Task 4",
    status,
    amount: "0",
    priority: "low",
    channel: "integration-test",
    createdAt: "integration-test",
    note: `temporary Task 4 verification ${runId}`,
  };
}

async function cleanup() {
  await raw.roleResource.deleteMany({ where: { tenantId: tenantAId } });
  await raw.membershipRole.deleteMany({ where: { tenantId: tenantAId } });
  await raw.tenantSecret.deleteMany({ where: { id: tenantSecretAId } });
  await raw.employee.deleteMany({ where: { id: employeeAId } });
  await raw.department.deleteMany({
    where: { id: { in: [departmentAId, departmentAlternateAId] } },
  });
  await raw.systemResource.deleteMany({
    where: { id: { in: [resourceAId, resourceAlternateAId] } },
  });
  await raw.session.deleteMany({ where: { id: sessionAId } });
  await raw.organization.deleteMany({ where: { id: organizationChildAId } });
  await raw.organization.deleteMany({
    where: { id: { in: [organizationAId, organizationAlternateAId] } },
  });
  await raw.tenantMembership.deleteMany({
    where: { id: { in: [membershipAId, membershipBId, membershipAlternateAId] } },
  });
  await raw.role.deleteMany({ where: { id: { in: [roleAId, roleAlternateAId] } } });
  await raw.user.deleteMany({
    where: { id: { in: [userAId, userBId, userAlternateAId] } },
  });
  await raw.order.deleteMany({ where: { tenantId: { in: [tenantAId, tenantBId] } } });
  await raw.workspace.deleteMany({
    where: { id: { in: [workspaceAId, workspaceAlternateAId] } },
  });
  await raw.environment.deleteMany({
    where: { id: { in: [environmentAId, environmentAlternateAId] } },
  });
  await raw.tenant.deleteMany({ where: { id: { in: [tenantAId, tenantBId] } } });
}

function assertFacade(client: object) {
  assert.equal(Object.getPrototypeOf(client), null);
  assert.equal(Object.isFrozen(client), true);
  assert.deepEqual(Reflect.ownKeys(client).sort(), [...TENANT_DELEGATE_KEYS].sort());

  const record = client as Record<string, unknown>;
  for (const blocked of [
    "$parent",
    "_request",
    "_executeRequest",
    "_runtimeDataModel",
    "$queryRaw",
    "$executeRaw",
    "$queryRawUnsafe",
    "$executeRawUnsafe",
    "$transaction",
    "$extends",
    "tenant",
    "user",
    "session",
    "loginAudit",
    "permission",
    "rolePermission",
    "loginVerificationCode",
  ]) {
    assert.equal(blocked in record, false, `${blocked} must not be reachable`);
    assert.equal(record[blocked], undefined, `${blocked} must not have a value`);
  }

  for (const delegateKey of TENANT_DELEGATE_KEYS) {
    const delegate = record[delegateKey] as Record<string, unknown>;
    assert.equal(Object.getPrototypeOf(delegate), null);
    assert.equal(Object.isFrozen(delegate), true);
    assert.deepEqual(Reflect.ownKeys(delegate).sort(), [...TENANT_OPERATIONS].sort());
    assert.equal(delegate.$parent, undefined);
    assert.equal(Prisma.getExtensionContext(delegate).$parent, undefined);
  }
}

await runWithCleanup(async () => {
  await raw.$connect();
  await cleanup();
  await raw.tenant.createMany({
    data: [
      { id: tenantAId, code: `scope-a-${runId}`, name: "Scope tenant A", planCode: "test" },
      { id: tenantBId, code: `scope-b-${runId}`, name: "Scope tenant B", planCode: "test" },
    ],
  });
  await raw.workspace.createMany({
    data: [
      {
        id: workspaceAId,
        tenantId: tenantAId,
        code: `scope-workspace-${runId}`,
        name: "Scope workspace",
      },
      {
        id: workspaceAlternateAId,
        tenantId: tenantAId,
        code: `scope-workspace-alt-${runId}`,
        name: "Scope alternate workspace",
      },
    ],
  });
  await raw.environment.createMany({
    data: [
      {
        id: environmentAId,
        tenantId: tenantAId,
        code: `scope-env-${runId}`,
        name: "Scope environment",
        type: "testing",
      },
      {
        id: environmentAlternateAId,
        tenantId: tenantAId,
        code: `scope-env-alt-${runId}`,
        name: "Scope alternate environment",
        type: "testing",
      },
    ],
  });
  await raw.tenantSecret.create({
    data: {
      id: tenantSecretAId,
      tenantId: tenantAId,
      workspaceId: workspaceAId,
      environmentId: environmentAId,
      scopeKey: `workspace:${workspaceAId}:environment:${environmentAId}`,
      key: "scope-integration-secret",
      cipherText: Buffer.from("scope-integration-ciphertext"),
      iv: Buffer.alloc(12, 1),
      authTag: Buffer.alloc(16, 2),
      keyVersion: 1,
    },
  });
  await raw.user.createMany({
    data: [
      {
        id: userAId,
        email: `scope-a-${runId}@example.test`,
        phone: `170${runId.padEnd(8, "0").slice(0, 8)}`,
        name: "Scope user A",
        passwordHash: "integration-password-hash-a",
        status: "active",
      },
      {
        id: userBId,
        email: `scope-b-${runId}@example.test`,
        phone: `171${runId.padEnd(8, "0").slice(0, 8)}`,
        name: "Scope user B",
        passwordHash: "integration-password-hash-b",
        status: "active",
      },
      {
        id: userAlternateAId,
        email: `scope-alt-${runId}@example.test`,
        phone: `172${runId.padEnd(8, "0").slice(0, 8)}`,
        name: "Scope alternate user A",
        passwordHash: "integration-password-hash-alt",
        status: "active",
      },
    ],
  });
  await raw.role.createMany({
    data: [
      {
        id: roleAId,
        tenantId: tenantAId,
        code: `scope-role-${runId}`,
        name: "Scope role A",
        members: 1,
        scope: "integration-test",
        status: "active",
      },
      {
        id: roleAlternateAId,
        tenantId: tenantAId,
        code: `scope-role-alt-${runId}`,
        name: "Scope alternate role A",
        members: 0,
        scope: "integration-test",
        status: "active",
      },
    ],
  });
  await raw.tenantMembership.createMany({
    data: [
      {
        id: membershipAId,
        tenantId: tenantAId,
        userId: userAId,
        primaryRoleId: roleAId,
        status: "active",
        isDefault: false,
      },
      {
        id: membershipBId,
        tenantId: tenantBId,
        userId: userBId,
        status: "active",
        isDefault: false,
      },
      {
        id: membershipAlternateAId,
        tenantId: tenantAId,
        userId: userAlternateAId,
        status: "active",
        isDefault: false,
      },
    ],
  });
  await raw.session.create({
    data: {
      id: sessionAId,
      tenantId: tenantAId,
      membershipId: membershipAId,
      userId: userAId,
      refreshToken: `scope-token-${runId}`,
      expiresAt: new Date(Date.now() + 60_000),
    },
  });
  await raw.organization.create({
    data: {
      id: organizationAId,
      tenantId: tenantAId,
      code: `scope-org-${runId}`,
      name: "Scope organization",
      path: `/scope-org-${runId}`,
      depth: 1,
      status: "active",
    },
  });
  await raw.organization.create({
    data: {
      id: organizationAlternateAId,
      tenantId: tenantAId,
      code: `scope-alt-${runId}`,
      name: "Scope alternate organization",
      path: `/scope-alt-${runId}`,
      depth: 1,
      status: "active",
    },
  });
  await raw.department.createMany({
    data: [
      {
        id: departmentAId,
        tenantId: tenantAId,
        organizationId: organizationAId,
        code: `dept-${runId}`,
        name: "Scope department",
        path: `/scope-org-${runId}/dept-${runId}`,
        depth: 1,
      },
      {
        id: departmentAlternateAId,
        tenantId: tenantAId,
        organizationId: organizationAId,
        code: `dept-alt-${runId}`,
        name: "Scope alternate department",
        path: `/scope-org-${runId}/dept-alt-${runId}`,
        depth: 1,
      },
    ],
  });
  await raw.employee.create({
    data: {
      id: employeeAId,
      tenantId: tenantAId,
      employeeNo: `employee-${runId}`,
      name: "Scope employee",
      organizationId: organizationAId,
      departmentId: departmentAId,
      membershipId: membershipAId,
    },
  });
  await raw.systemResource.createMany({
    data: [
      {
        id: resourceAId,
        tenantId: tenantAId,
        type: "ACTION",
        name: "Scope resource",
        code: `scope-resource-${runId}`,
        path: `/scope-resource-${runId}`,
      },
      {
        id: resourceAlternateAId,
        tenantId: tenantAId,
        type: "ACTION",
        name: "Scope alternate resource",
        code: `scope-resource-alt-${runId}`,
        path: `/scope-resource-alt-${runId}`,
      },
    ],
  });
  await raw.membershipRole.create({
    data: { tenantId: tenantAId, membershipId: membershipAId, roleId: roleAId },
  });
  await raw.roleResource.create({
    data: { tenantId: tenantAId, roleId: roleAId, resourceId: resourceAId },
  });
  await raw.organization.create({
    data: {
      id: organizationChildAId,
      tenantId: tenantAId,
      code: `scope-child-${runId}`,
      name: "Scope child organization",
      parentId: organizationAId,
      path: `/scope-org-${runId}/scope-child-${runId}`,
      depth: 2,
      status: "active",
    },
  });
  await raw.order.create({ data: orderData(foreignOrderId, tenantBId) });

  app = await NestFactory.createApplicationContext(DatabaseModule, { logger: false });
  const resolvedTenantPrisma = app.get(TenantPrismaService);
  assert.ok(resolvedTenantPrisma instanceof TenantPrismaService);
  const client = resolvedTenantPrisma.forTenant({
    tenantId: tenantAId,
    membershipId: membershipAId,
    userId: userAId,
  });
  assertFacade(client);

  await assert.rejects(
    client.tenantMembership.findMany({ include: { user: true } } as never),
    /租户客户端禁止读取关系字段/,
  );
  await assert.rejects(
    client.tenantMembership.findMany({ select: { id: true, user: true } } as never),
    /租户客户端禁止读取关系字段/,
  );
  const scalarMembership = await client.tenantMembership.findFirst({
    where: { id: membershipAId },
    select: { id: true, tenantId: true, userId: true, status: true },
  });
  assert.deepEqual(scalarMembership, {
    id: membershipAId,
    tenantId: tenantAId,
    userId: userAId,
    status: "active",
  });

  for (const where of [
    { user: { passwordHash: "integration-password-hash-a" } },
    { user: { passwordHash: { startsWith: "integration-password" } } },
    { AND: [{ status: "active" }, { user: { passwordHash: "integration-password-hash-a" } }] },
    { OR: [{ status: "disabled" }, { user: { passwordHash: "integration-password-hash-a" } }] },
    { NOT: { user: { passwordHash: "wrong" } } },
  ]) {
    await assert.rejects(
      client.tenantMembership.findMany({ where } as never),
      /禁止使用关系字段过滤：user/,
    );
  }
  await assert.rejects(
    client.tenantMembership.findMany({ orderBy: { user: { name: "asc" } } } as never),
    /禁止使用关系字段排序：user/,
  );
  const scalarFiltered = await client.tenantMembership.findMany({
    where: { id: membershipAId, status: { startsWith: "act" } },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    select: { id: true },
  });
  assert.deepEqual(scalarFiltered, [{ id: membershipAId }]);

  const beforeRelationAttacks = {
    passwordHash: (await raw.user.findUniqueOrThrow({ where: { id: userAId } })).passwordHash,
    membership: await raw.tenantMembership.findUniqueOrThrow({ where: { id: membershipAId } }),
    sessionCount: await raw.session.count({ where: { id: sessionAId } }),
    childOrganization: await raw.organization.findUniqueOrThrow({
      where: { id: organizationChildAId },
    }),
    department: await raw.department.findUniqueOrThrow({ where: { id: departmentAId } }),
    employee: await raw.employee.findUniqueOrThrow({ where: { id: employeeAId } }),
    resource: await raw.systemResource.findUniqueOrThrow({ where: { id: resourceAId } }),
    membershipRole: await raw.membershipRole.findUniqueOrThrow({
      where: {
        tenantId_membershipId_roleId: {
          tenantId: tenantAId,
          membershipId: membershipAId,
          roleId: roleAId,
        },
      },
    }),
    roleResource: await raw.roleResource.findUniqueOrThrow({
      where: {
        tenantId_roleId_resourceId: {
          tenantId: tenantAId,
          roleId: roleAId,
          resourceId: resourceAId,
        },
      },
    }),
    tenantSecret: await raw.tenantSecret.findUniqueOrThrow({ where: { id: tenantSecretAId } }),
  };
  await assert.rejects(
    client.tenantMembership.update({
      where: { id: membershipAId },
      data: { user: { update: { passwordHash: "after" } } },
    } as never),
    /禁止写入关系字段：user/,
  );
  await assert.rejects(
    client.tenantMembership.update({
      where: { id: membershipAId },
      data: { tenant: { connect: { id: tenantBId } } },
    } as never),
    /禁止写入关系字段：tenant/,
  );
  await assert.rejects(
    client.tenantMembership.update({
      where: { id: membershipAId },
      data: { sessions: { deleteMany: {} } },
    } as never),
    /禁止写入关系字段：sessions/,
  );
  await assert.rejects(
    client.organization.update({
      where: { id: organizationAId },
      data: {
        children: {
          updateMany: { where: {}, data: { status: "disabled" } },
        },
      },
    } as never),
    /禁止写入关系字段：children/,
  );
  const relationScalarAttacks = [
    {
      key: "Department.organizationId",
      field: "organizationId",
      run: async () =>
        client.department.update({
          where: { id: departmentAId },
          data: { organizationId: organizationAlternateAId },
        } as never),
    },
    {
      key: "Department.parentId",
      field: "parentId",
      run: async () =>
        client.department.update({
          where: { id: departmentAId },
          data: { parentId: departmentAlternateAId },
        } as never),
    },
    {
      key: "Employee.departmentId",
      field: "departmentId",
      run: async () =>
        client.employee.update({
          where: { id: employeeAId },
          data: { departmentId: departmentAlternateAId },
        } as never),
    },
    {
      key: "Employee.membershipId",
      field: "membershipId",
      run: async () =>
        client.employee.update({
          where: { id: employeeAId },
          data: { membershipId: membershipAlternateAId },
        } as never),
    },
    {
      key: "Employee.organizationId",
      field: "organizationId",
      run: async () =>
        client.employee.update({
          where: { id: employeeAId },
          data: { organizationId: organizationChildAId },
        } as never),
    },
    {
      key: "MembershipRole.membershipId",
      field: "membershipId",
      run: async () =>
        client.membershipRole.update({
          where: {
            tenantId_membershipId_roleId: {
              tenantId: tenantAId,
              membershipId: membershipAId,
              roleId: roleAId,
            },
          },
          data: { membershipId: membershipAlternateAId },
        } as never),
    },
    {
      key: "MembershipRole.roleId",
      field: "roleId",
      run: async () =>
        client.membershipRole.update({
          where: {
            tenantId_membershipId_roleId: {
              tenantId: tenantAId,
              membershipId: membershipAId,
              roleId: roleAId,
            },
          },
          data: { roleId: roleAlternateAId },
        } as never),
    },
    {
      key: "Organization.parentId",
      field: "parentId",
      run: async () =>
        client.organization.update({
          where: { id: organizationChildAId },
          data: { parentId: organizationAlternateAId },
        } as never),
    },
    {
      key: "RoleResource.resourceId",
      field: "resourceId",
      run: async () =>
        client.roleResource.update({
          where: {
            tenantId_roleId_resourceId: {
              tenantId: tenantAId,
              roleId: roleAId,
              resourceId: resourceAId,
            },
          },
          data: { resourceId: resourceAlternateAId },
        } as never),
    },
    {
      key: "RoleResource.roleId",
      field: "roleId",
      run: async () =>
        client.roleResource.update({
          where: {
            tenantId_roleId_resourceId: {
              tenantId: tenantAId,
              roleId: roleAId,
              resourceId: resourceAId,
            },
          },
          data: { roleId: roleAlternateAId },
        } as never),
    },
    {
      key: "SystemResource.parentId",
      field: "parentId",
      run: async () =>
        client.systemResource.update({
          where: { id: resourceAId },
          data: { parentId: resourceAlternateAId },
        } as never),
    },
    {
      key: "TenantMembership.primaryRoleId",
      field: "primaryRoleId",
      run: async () =>
        client.tenantMembership.update({
          where: { id: membershipAId },
          data: { primaryRoleId: roleAlternateAId },
        } as never),
    },
    {
      key: "TenantMembership.userId",
      field: "userId",
      run: async () =>
        client.tenantMembership.update({
          where: { id: membershipAId },
          data: { userId: userBId },
        } as never),
    },
    {
      key: "TenantSecret.environmentId",
      field: "environmentId",
      run: async () =>
        client.tenantSecret.update({
          where: { id: tenantSecretAId },
          data: {
            environmentId: environmentAlternateAId,
            scopeKey: `workspace:${workspaceAId}:environment:${environmentAlternateAId}`,
          },
        } as never),
    },
    {
      key: "TenantSecret.workspaceId",
      field: "workspaceId",
      run: async () =>
        client.tenantSecret.update({
          where: { id: tenantSecretAId },
          data: {
            workspaceId: workspaceAlternateAId,
            scopeKey: `workspace:${workspaceAlternateAId}:environment:${environmentAId}`,
          },
        } as never),
    },
  ] as const;
  assertRelationScalarAttackCoverage(relationScalarAttacks.map(({ key }) => key));
  for (const attack of relationScalarAttacks) {
    await assert.rejects(attack.run(), new RegExp(`禁止写入关系标量字段：${attack.field}`));
  }
  assert.equal(
    (await raw.user.findUniqueOrThrow({ where: { id: userAId } })).passwordHash,
    beforeRelationAttacks.passwordHash,
  );
  assert.deepEqual(
    await raw.tenantMembership.findUniqueOrThrow({ where: { id: membershipAId } }),
    beforeRelationAttacks.membership,
  );
  assert.equal(await raw.session.count({ where: { id: sessionAId } }), beforeRelationAttacks.sessionCount);
  assert.deepEqual(
    await raw.organization.findUniqueOrThrow({ where: { id: organizationChildAId } }),
    beforeRelationAttacks.childOrganization,
  );
  assert.deepEqual(
    await raw.department.findUniqueOrThrow({ where: { id: departmentAId } }),
    beforeRelationAttacks.department,
  );
  assert.deepEqual(
    await raw.employee.findUniqueOrThrow({ where: { id: employeeAId } }),
    beforeRelationAttacks.employee,
  );
  assert.deepEqual(
    await raw.systemResource.findUniqueOrThrow({ where: { id: resourceAId } }),
    beforeRelationAttacks.resource,
  );
  assert.deepEqual(
    await raw.membershipRole.findUniqueOrThrow({
      where: {
        tenantId_membershipId_roleId: {
          tenantId: tenantAId,
          membershipId: membershipAId,
          roleId: roleAId,
        },
      },
    }),
    beforeRelationAttacks.membershipRole,
  );
  assert.deepEqual(
    await raw.roleResource.findUniqueOrThrow({
      where: {
        tenantId_roleId_resourceId: {
          tenantId: tenantAId,
          roleId: roleAId,
          resourceId: resourceAId,
        },
      },
    }),
    beforeRelationAttacks.roleResource,
  );
  assert.deepEqual(
    await raw.tenantSecret.findUniqueOrThrow({ where: { id: tenantSecretAId } }),
    beforeRelationAttacks.tenantSecret,
  );

  assert.equal(await client.order.findUnique({ where: { id: foreignOrderId } }), null);
  const compoundMembership = await client.tenantMembership.findUnique({
    where: { tenantId_userId: { tenantId: tenantBId, userId: userAId } },
    select: { id: true, tenantId: true },
  });
  assert.deepEqual(compoundMembership, { id: membershipAId, tenantId: tenantAId });

  await client.order.createMany({
    data: [orderData(createManyOrderId, tenantBId)],
  });
  assert.equal((await raw.order.findUniqueOrThrow({ where: { id: createManyOrderId } })).tenantId, tenantAId);

  const upserted = await client.order.upsert({
    where: { id: upsertOrderId },
    create: orderData(upsertOrderId, tenantBId),
    update: { tenantId: tenantBId, status: "upserted" },
  });
  assert.equal(upserted.tenantId, tenantAId);

  const updated = await client.order.update({
    where: { id: upsertOrderId },
    data: { tenantId: tenantBId, status: "updated" },
  });
  assert.equal(updated.tenantId, tenantAId);
  assert.equal(updated.status, "updated");
  await assert.rejects(
    client.order.update({ where: { id: foreignOrderId }, data: { status: "forged" } }),
  );
  assert.equal((await raw.order.findUniqueOrThrow({ where: { id: foreignOrderId } })).status, "pending");

  const deleted = await client.order.delete({ where: { id: upsertOrderId } });
  assert.equal(deleted.tenantId, tenantAId);
  await assert.rejects(client.order.delete({ where: { id: foreignOrderId } }));
  assert.equal((await raw.order.findUniqueOrThrow({ where: { id: foreignOrderId } })).tenantId, tenantBId);

  process.stdout.write("[tenant-prisma-scope] PASS facade, relation access, Nest wiring, and tenant write isolation\n");
}, [
  {
    name: "app.close",
    run: async () => {
      if (app) await app.close();
    },
  },
  { name: "data cleanup", run: cleanup },
  {
    name: "zero residue verification",
    run: async () => {
      const leftovers = await Promise.all([
        raw.tenant.count({ where: { id: { in: [tenantAId, tenantBId] } } }),
        raw.user.count({ where: { id: { in: [userAId, userBId, userAlternateAId] } } }),
        raw.tenantMembership.count({
          where: { id: { in: [membershipAId, membershipBId, membershipAlternateAId] } },
        }),
        raw.session.count({ where: { id: sessionAId } }),
        raw.organization.count({
          where: {
            id: { in: [organizationAId, organizationChildAId, organizationAlternateAId] },
          },
        }),
        raw.department.count({
          where: { id: { in: [departmentAId, departmentAlternateAId] } },
        }),
        raw.employee.count({ where: { id: employeeAId } }),
        raw.role.count({ where: { id: { in: [roleAId, roleAlternateAId] } } }),
        raw.systemResource.count({
          where: { id: { in: [resourceAId, resourceAlternateAId] } },
        }),
        raw.membershipRole.count({ where: { tenantId: tenantAId } }),
        raw.roleResource.count({ where: { tenantId: tenantAId } }),
        raw.tenantSecret.count({ where: { id: tenantSecretAId } }),
        raw.workspace.count({
          where: { id: { in: [workspaceAId, workspaceAlternateAId] } },
        }),
        raw.environment.count({
          where: { id: { in: [environmentAId, environmentAlternateAId] } },
        }),
        raw.order.count({ where: { tenantId: { in: [tenantAId, tenantBId] } } }),
      ]);
      assert.deepEqual(leftovers, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
      process.stdout.write("[tenant-prisma-scope] PASS row cleanup confirmed\n");
    },
  },
  { name: "prisma disconnect", run: () => raw.$disconnect() },
]);
