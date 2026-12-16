import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Prisma } from "../../../generated/prisma/client";
import type { TenantContext } from "../../common/tenant/tenant-context";
import { PrismaService } from "../../database/prisma.service";

export interface AccountIdentifiers {
  email: string;
  phone: string;
}

export interface AccountProfileInput extends AccountIdentifiers {
  name: string;
}

export interface CreateTenantAccountInput extends AccountProfileInput {
  passwordHash: string;
  roleIds: string[];
  status: string;
  employeeId?: string | null;
}

export interface UpdateTenantAccountInput extends AccountProfileInput {
  roleIds: string[];
  status: string;
  employeeId?: string | null;
}

@Injectable()
export class AccountDirectoryService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /**
   * 租户业务读取全局账号前必须经过成员关系校验。
   *
   * 这里故意不提供按全局 userId 直接读取账号的公开方法，避免调用方先泄露账号是否
   * 存在，再补做租户校验。
   */
  async getAccountForMembership(tenant: TenantContext, userId: string) {
    const membership = await this.prisma.tenantMembership.findFirst({
      where: {
        tenantId: tenant.tenantId,
        userId,
      },
      include: { user: true },
    });
    if (!membership) throw new NotFoundException("租户成员不存在");

    return {
      membership,
      account: membership.user,
    };
  }

  async listAccountsForTenant(tenant: TenantContext) {
    return this.prisma.tenantMembership.findMany({
      where: { tenantId: tenant.tenantId },
      include: { user: true },
      orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
    });
  }

  async updateAccountForMembership(
    tenant: TenantContext,
    userId: string,
    input: AccountProfileInput,
  ) {
    await this.getAccountForMembership(tenant, userId);
    await this.ensureAccountIdentifiersAvailable(input, userId);

    try {
      return await this.prisma.user.update({
        where: { id: userId },
        data: {
          email: input.email,
          phone: input.phone,
          name: input.name,
        },
      });
    } catch (error) {
      this.rethrowAccountIdentifierConflict(error);
    }
  }

  async resetPasswordForMembership(
    tenant: TenantContext,
    userId: string,
    passwordHash: string,
  ) {
    await this.getAccountForMembership(tenant, userId);
    return this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    });
  }

  async ensureAccountIdentifiersAvailable(
    input: AccountIdentifiers,
    excludeUserId?: string,
  ) {
    const existing = await this.prisma.user.findFirst({
      where: {
        OR: [{ email: input.email }, { phone: input.phone }],
        ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
      },
      select: { id: true, email: true, phone: true },
    });
    if (!existing) return;

    if (existing.email === input.email) {
      throw new UnprocessableEntityException({ message: "邮箱已被其他用户使用" });
    }
    throw new UnprocessableEntityException({ message: "手机号已被其他用户使用" });
  }

  /**
   * 原子创建全局账号、当前租户成员、成员角色和可选员工绑定。
   * 角色和员工 ID 由调用方先通过 tenant client 校验，本事务仍显式写入 tenantId，
   * 并依赖数据库复合外键作为最后一道跨租户防线。
   */
  async createAccountWithTenantMembership(
    tenant: TenantContext,
    input: CreateTenantAccountInput,
  ) {
    if (!input.roleIds.length) {
      throw new UnprocessableEntityException({ message: "租户成员至少需要一个角色" });
    }
    await this.ensureAccountIdentifiersAvailable(input);

    const userId = `user-${randomUUID()}`;
    const membershipId = `membership-${randomUUID()}`;
    try {
      return await this.prisma.$transaction(async (tx) => {
        // 必须在写 primaryRoleId 前完成租户校验，否则复合外键会先抛出底层错误。
        await this.assertAssignableRolesInTransaction(tx, tenant, input.roleIds);
        const account = await tx.user.create({
          data: {
            id: userId,
            email: input.email,
            phone: input.phone,
            name: input.name,
            passwordHash: input.passwordHash,
            // 账号状态是全局登录开关；租户内启停由 membership.status 表达。
            status: "active",
          },
        });
        const membership = await tx.tenantMembership.create({
          data: {
            id: membershipId,
            tenantId: tenant.tenantId,
            userId,
            primaryRoleId: input.roleIds[0],
            status: input.status,
            isDefault: false,
            defaultUserSlot: null,
          },
        });
        await this.replaceMembershipRolesInTransaction(tx, tenant, membershipId, input.roleIds);
        if (input.employeeId) {
          const bound = await tx.employee.updateMany({
            where: {
              tenantId: tenant.tenantId,
              id: input.employeeId,
              membershipId: null,
            },
            data: { membershipId },
          });
          if (bound.count !== 1) throw new ConflictException("员工已绑定其他租户成员");
        }
        return { account, membership };
      });
    } catch (error) {
      this.rethrowAccountIdentifierConflict(error);
    }
  }

  /** 原子更新账号资料、当前租户成员状态、多角色集合及员工一对一绑定。 */
  async updateAccountAndTenantMembership(
    tenant: TenantContext,
    userId: string,
    input: UpdateTenantAccountInput,
  ) {
    const current = await this.getAccountForMembership(tenant, userId);
    await this.ensureAccountIdentifiersAvailable(input, userId);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const membership = await tx.tenantMembership.findFirst({
          where: { tenantId: tenant.tenantId, userId },
          select: { id: true },
        });
        if (!membership || membership.id !== current.membership.id) {
          throw new NotFoundException("租户成员不存在");
        }
        await this.assertAssignableRolesInTransaction(tx, tenant, input.roleIds);

        const account = await tx.user.update({
          where: { id: userId },
          data: {
            email: input.email,
            phone: input.phone,
            name: input.name,
          },
        });
        const updatedMembership = await tx.tenantMembership.update({
          where: {
            tenantId_id: {
              tenantId: tenant.tenantId,
              id: membership.id,
            },
          },
          data: {
            primaryRoleId: input.roleIds[0],
            status: input.status,
          },
        });
        await this.replaceMembershipRolesInTransaction(
          tx,
          tenant,
          membership.id,
          input.roleIds,
        );
        await tx.employee.updateMany({
          where: {
            tenantId: tenant.tenantId,
            membershipId: membership.id,
            ...(input.employeeId ? { id: { not: input.employeeId } } : {}),
          },
          data: { membershipId: null },
        });
        if (input.employeeId) {
          const bound = await tx.employee.updateMany({
            where: {
              tenantId: tenant.tenantId,
              id: input.employeeId,
              OR: [{ membershipId: null }, { membershipId: membership.id }],
            },
            data: { membershipId: membership.id },
          });
          if (bound.count !== 1) throw new ConflictException("员工已绑定其他租户成员");
        }

        return { account, membership: updatedMembership };
      });
    } catch (error) {
      this.rethrowAccountIdentifierConflict(error);
    }
  }

  async replaceMembershipRoles(
    tenant: TenantContext,
    userId: string,
    roleIds: string[],
  ) {
    const current = await this.getAccountForMembership(tenant, userId);
    return this.prisma.$transaction(async (tx) => {
      const membership = await tx.tenantMembership.findFirst({
        where: { tenantId: tenant.tenantId, userId },
        select: { id: true },
      });
      if (!membership || membership.id !== current.membership.id) {
        throw new NotFoundException("租户成员不存在");
      }
      await this.assertAssignableRolesInTransaction(tx, tenant, roleIds);

      await tx.tenantMembership.update({
        where: {
          tenantId_id: {
            tenantId: tenant.tenantId,
            id: membership.id,
          },
        },
        data: { primaryRoleId: roleIds[0] },
      });
      await this.replaceMembershipRolesInTransaction(
        tx,
        tenant,
        membership.id,
        roleIds,
      );
      return tx.tenantMembership.findFirstOrThrow({
        where: { tenantId: tenant.tenantId, id: membership.id },
      });
    });
  }

  async updateMembershipStatus(tenant: TenantContext, userId: string, status: string) {
    const { membership } = await this.getAccountForMembership(tenant, userId);
    return this.prisma.tenantMembership.update({
      where: {
        tenantId_id: {
          tenantId: tenant.tenantId,
          id: membership.id,
        },
      },
      data: { status },
    });
  }

  /**
   * 删除的是当前租户成员关系，而不是共享的全局账号。
   * 全局账号可能仍属于其他租户，硬删 User 会造成跨租户数据破坏。
   */
  async removeMembershipFromTenant(tenant: TenantContext, userId: string) {
    const { membership, account } = await this.getAccountForMembership(tenant, userId);
    await this.prisma.$transaction(async (tx) => {
      await tx.employee.updateMany({
        where: { tenantId: tenant.tenantId, membershipId: membership.id },
        data: { membershipId: null },
      });
      await tx.membershipRole.deleteMany({
        where: { tenantId: tenant.tenantId, membershipId: membership.id },
      });
      await tx.tenantMembership.delete({
        where: {
          tenantId_id: {
            tenantId: tenant.tenantId,
            id: membership.id,
          },
        },
      });
    });
    return account;
  }

  private async replaceMembershipRolesInTransaction(
    tx: Prisma.TransactionClient,
    tenant: TenantContext,
    membershipId: string,
    roleIds: string[],
  ) {
    await tx.membershipRole.deleteMany({
      where: { tenantId: tenant.tenantId, membershipId },
    });
    await tx.membershipRole.createMany({
      data: roleIds.map((roleId) => ({
        tenantId: tenant.tenantId,
        membershipId,
        roleId,
      })),
    });
  }

  private async assertAssignableRolesInTransaction(
    tx: Prisma.TransactionClient,
    tenant: TenantContext,
    roleIds: string[],
  ) {
    if (!roleIds.length) {
      throw new UnprocessableEntityException({ message: "租户成员至少需要一个角色" });
    }
    const roles = await tx.role.findMany({
      where: {
        tenantId: tenant.tenantId,
        id: { in: roleIds },
        status: "active",
      },
      select: { id: true },
    });
    if (roles.length !== roleIds.length) throw new NotFoundException("角色不存在");
  }

  private rethrowAccountIdentifierConflict(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const target = Array.isArray(error.meta?.target)
        ? error.meta.target.map(String)
        : [String(error.meta?.target ?? "")];
      if (target.some((field) => field.includes("email"))) {
        throw new UnprocessableEntityException({ message: "邮箱已被其他用户使用" });
      }
      if (target.some((field) => field.includes("phone"))) {
        throw new UnprocessableEntityException({ message: "手机号已被其他用户使用" });
      }
    }
    throw error;
  }
}
