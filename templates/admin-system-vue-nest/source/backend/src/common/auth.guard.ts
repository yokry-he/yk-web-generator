import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import type { Request } from "express";
import type { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../database/prisma.service";
import { verifyJwtPayload } from "./auth-token";
import {
  resolveTenantAuthPermissions,
  resolveTenantAuthRoles,
} from "./tenant-auth-permissions";
import {
  buildTenantContext,
  type TenantContext,
  type TenantJwtClaims,
} from "./tenant/tenant-context";

export interface AuthenticatedUser {
  id: string;
  email: string;
  phone?: string;
  name: string;
  roleId?: string;
  permissions: string[];
  tenant: TenantContext;
}

export interface RequestWithUser extends Request {
  user?: AuthenticatedUser;
}

const ROLE_INCLUDE = {
  permissions: {
    orderBy: { permissionId: "asc" },
    include: { permission: true },
  },
  resources: {
    orderBy: { resourceId: "asc" },
    include: { resource: true },
  },
} as const satisfies Prisma.RoleInclude;

const GUARDED_MEMBERSHIP_INCLUDE = {
  user: {
    select: { id: true, email: true, phone: true, name: true, status: true },
  },
  tenant: {
    include: {
      workspaces: {
        where: { status: "active" },
        orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }, { id: "asc" }],
      },
    },
  },
  roleAssignments: {
    orderBy: [{ assignedAt: "asc" }, { roleId: "asc" }],
    include: { role: { include: ROLE_INCLUDE } },
  },
} as const satisfies Prisma.TenantMembershipInclude;

type GuardedMembership = Prisma.TenantMembershipGetPayload<{
  include: typeof GUARDED_MEMBERSHIP_INCLUDE;
}>;

export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const authRequired = this.configService.get<boolean>("ADMIN_AUTH_REQUIRED", false);
    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const token = this.readBearerToken(request);

    if (!token && !authRequired) return true;
    if (!token) throw new UnauthorizedException("缺少访问令牌");

    const rawPayload = await verifyJwtPayload<Record<string, unknown>>(this.jwtService, token);
    const claims = this.requireTenantClaims(rawPayload);
    const session = await this.prisma.session.findUnique({ where: { id: claims.sessionId } });

    // JWT 只声明上下文，Session 才是服务端可撤销凭据；四个主体字段必须逐项完全一致。
    if (
      !session ||
      session.expiresAt <= new Date() ||
      session.userId !== claims.sub ||
      session.tenantId !== claims.tenantId ||
      session.membershipId !== claims.membershipId
    ) {
      throw new UnauthorizedException("登录会话已失效");
    }

    const now = new Date();
    const membership = await this.prisma.tenantMembership.findFirst({
      where: {
        id: claims.membershipId,
        tenantId: claims.tenantId,
        userId: claims.sub,
        status: "active",
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        tenant: { status: "active" },
        user: { status: "active" },
      },
      include: GUARDED_MEMBERSHIP_INCLUDE,
    });

    // 即使底层查询被测试替身或未来 repository 改写，也不能省略返回结果的三元组复核。
    if (!this.isUsableMembership(membership, claims, now)) {
      throw new UnauthorizedException("当前租户成员关系已失效");
    }

    const roles = resolveTenantAuthRoles(membership);
    const workspaceId = this.selectWorkspaceId(membership.tenant.workspaces);
    request.user = {
      id: membership.user.id,
      email: membership.user.email,
      phone: membership.user.phone,
      name: membership.user.name,
      roleId: roles.find((role) => role.id === membership.primaryRoleId)?.id,
      permissions: resolveTenantAuthPermissions(roles, membership.tenantId),
      tenant: buildTenantContext({
        tenantId: membership.tenantId,
        membershipId: membership.id,
        userId: membership.userId,
        workspaceId,
      }),
    };

    return true;
  }

  private requireTenantClaims(payload: unknown): TenantJwtClaims {
    const claimNames: Array<keyof TenantJwtClaims> = ["sub", "tenantId", "membershipId", "sessionId"];
    if (!payload || typeof payload !== "object") {
      throw new UnauthorizedException("访问令牌缺少租户上下文");
    }
    const candidate = payload as Partial<TenantJwtClaims>;
    if (claimNames.some((name) => typeof candidate[name] !== "string" || !candidate[name]?.trim())) {
      throw new UnauthorizedException("访问令牌缺少租户上下文");
    }
    return candidate as TenantJwtClaims;
  }

  private isUsableMembership(
    membership: GuardedMembership | null,
    claims: TenantJwtClaims,
    now: Date,
  ): membership is GuardedMembership {
    return Boolean(
      membership &&
        membership.id === claims.membershipId &&
        membership.tenantId === claims.tenantId &&
        membership.userId === claims.sub &&
        membership.status === "active" &&
        (!membership.expiresAt || membership.expiresAt > now) &&
        membership.tenant.id === claims.tenantId &&
        membership.tenant.status === "active" &&
        membership.user.id === claims.sub &&
        membership.user.status === "active",
    );
  }

  private selectWorkspaceId(
    workspaces: Array<{ id: string; isDefault: boolean; status: string; createdAt: Date }>,
  ) {
    // 数据库已排序；这里再次确定性排序，防止调用方或测试替身返回无序集合。
    return workspaces.filter((workspace) => workspace.status === "active").sort((left, right) => {
      if (left.isDefault !== right.isDefault) return left.isDefault ? -1 : 1;
      const createdAtOrder = left.createdAt.getTime() - right.createdAt.getTime();
      return createdAtOrder || left.id.localeCompare(right.id);
    })[0]?.id;
  }

  private readBearerToken(request: Request) {
    const authorization = request.headers.authorization;
    if (!authorization?.startsWith("Bearer ")) return "";
    return authorization.slice("Bearer ".length).trim();
  }
}

// 使用函数形式保留 Nest 注入元数据，同时让 Vitest 4/Rolldown 可直接加载后端类。
Inject(ConfigService)(JwtAuthGuard, undefined, 0);
Inject(JwtService)(JwtAuthGuard, undefined, 1);
Inject(PrismaService)(JwtAuthGuard, undefined, 2);
Injectable()(JwtAuthGuard);
