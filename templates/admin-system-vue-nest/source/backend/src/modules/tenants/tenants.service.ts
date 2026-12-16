import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { TenantContext } from "../../common/tenant/tenant-context";
import { PrismaService } from "../../database/prisma.service";
import { TenantSecretService } from "./tenant-secret.service";

@Injectable()
export class TenantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantSecrets: TenantSecretService,
  ) {}

  async tenantContext(tenant: TenantContext) {
    const currentTenant = await this.prisma.tenant.findUnique({
      where: { id: tenant.tenantId },
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        planCode: true,
        updatedAt: true,
      },
    });
    if (!currentTenant) throw new NotFoundException("租户不存在");

    return {
      tenant: currentTenant,
      runtime: {
        tenantId: tenant.tenantId,
        membershipId: tenant.membershipId,
        userId: tenant.userId,
        workspaceId: tenant.workspaceId,
      },
    };
  }

  workspaces(tenant: TenantContext) {
    return this.prisma.workspace.findMany({
      where: { tenantId: tenant.tenantId },
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        isDefault: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  environments(tenant: TenantContext) {
    return this.prisma.environment.findMany({
      where: { tenantId: tenant.tenantId },
      orderBy: [{ code: "asc" }, { id: "asc" }],
      select: {
        id: true,
        code: true,
        name: true,
        type: true,
        status: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  secrets(tenant: TenantContext) {
    return this.tenantSecrets.listSecrets(tenant);
  }
}

// See TenantSecretService for why these decorators are applied imperatively.
Inject(PrismaService)(TenantsService, undefined, 0);
Inject(TenantSecretService)(TenantsService, undefined, 1);
