import { randomUUID } from "node:crypto";
import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { compare, hash } from "bcryptjs";
import type { Prisma } from "../../../generated/prisma/client";
import type { AuthenticatedUser } from "../../common/auth.guard";
import {
  resolveTenantAuthPermissions,
  resolveTenantAuthRoles,
} from "../../common/tenant-auth-permissions";
import type { TenantJwtClaims } from "../../common/tenant/tenant-context";
import { PrismaService } from "../../database/prisma.service";
import { parseTenantId } from "./dto/switch-tenant.dto";

const DEMO_SMS_CODE = "246810";
const SMS_CODE_TTL_SECONDS = 300;
const SESSION_TTL_MILLISECONDS = 7 * 24 * 60 * 60 * 1000;

interface LoginRequestContext {
  ipAddress?: string;
  userAgent?: string;
}

interface TenantSummary {
  id: string;
  code: string;
  name: string;
  planCode: string;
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

const AUTH_MEMBERSHIP_INCLUDE = {
  tenant: true,
  roleAssignments: {
    orderBy: [{ assignedAt: "asc" }, { roleId: "asc" }],
    include: { role: { include: ROLE_INCLUDE } },
  },
} as const satisfies Prisma.TenantMembershipInclude;

type AvailableMembership = Prisma.TenantMembershipGetPayload<{ include: { tenant: true } }>;
type AuthMembership = Prisma.TenantMembershipGetPayload<{ include: typeof AUTH_MEMBERSHIP_INCLUDE }>;
type SessionWriter = Pick<Prisma.TransactionClient, "session">;

interface PreparedSession {
  session: Prisma.SessionUncheckedCreateInput;
  accessToken: string;
  refreshToken: string;
  membership: AuthMembership;
}

export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  async login(identifier: string, password: string, context: LoginRequestContext = {}) {
    const normalizedIdentifier = this.normalizeLoginIdentifier(identifier);
    const user = await this.prisma.user.findUnique({
      where: normalizedIdentifier.includes("@")
        ? { email: normalizedIdentifier }
        : { phone: normalizedIdentifier },
    });

    if (!user || user.status !== "active") {
      await this.recordLoginAudit({
        identifier: normalizedIdentifier,
        method: "password",
        status: "failure",
        reason: "账号不存在或已停用",
        context,
      });
      throw new UnauthorizedException("账号或密码不正确");
    }

    if (!(await compare(password, user.passwordHash))) {
      await this.recordLoginAudit({
        userId: user.id,
        identifier: normalizedIdentifier,
        method: "password",
        status: "failure",
        reason: "密码不正确",
        context,
      });
      throw new UnauthorizedException("账号或密码不正确");
    }

    const availableMemberships = await this.findAvailableMemberships(user.id);
    const activeMembership = availableMemberships[0];
    if (!activeMembership) {
      await this.recordLoginAudit({
        userId: user.id,
        identifier: normalizedIdentifier,
        method: "password",
        status: "failure",
        reason: "账号未加入可用租户",
        context,
      });
      throw new UnauthorizedException("账号未加入可用租户");
    }

    const payload = await this.issueSession(user, activeMembership, availableMemberships);
    await this.recordLoginAudit({
      userId: user.id,
      tenantId: activeMembership.tenantId,
      membershipId: activeMembership.id,
      identifier: normalizedIdentifier,
      method: "password",
      status: "success",
      reason: "密码登录成功",
      context,
    });
    return payload;
  }

  async sendSmsCode(phone: string) {
    const normalizedPhone = this.normalizePhone(phone);
    const user = await this.prisma.user.findUnique({
      where: { phone: normalizedPhone },
      select: { id: true, status: true },
    });

    if (!user || user.status !== "active") throw new UnauthorizedException("手机号未绑定可用账号");

    // 发码发生在租户选择前，但只向至少拥有一个有效租户入口的全局账号开放。
    if (!(await this.findAvailableMemberships(user.id))[0]) {
      throw new UnauthorizedException("账号未加入可用租户");
    }

    await this.prisma.loginVerificationCode.updateMany({
      where: {
        phone: normalizedPhone,
        purpose: "login",
        status: "pending",
      },
      data: { status: "expired" },
    });

    await this.prisma.loginVerificationCode.create({
      data: {
        id: `sms-${randomUUID()}`,
        phone: normalizedPhone,
        codeHash: await hash(DEMO_SMS_CODE, 10),
        purpose: "login",
        status: "pending",
        expiresAt: new Date(Date.now() + SMS_CODE_TTL_SECONDS * 1000),
      },
    });

    return {
      phone: normalizedPhone,
      expiresInSeconds: SMS_CODE_TTL_SECONDS,
      demoCode: DEMO_SMS_CODE,
    };
  }

  async loginWithSmsCode(phone: string, code: string, context: LoginRequestContext = {}) {
    const normalizedPhone = this.normalizePhone(phone);
    const user = await this.prisma.user.findUnique({ where: { phone: normalizedPhone } });

    if (!user || user.status !== "active") {
      await this.recordLoginAudit({
        identifier: normalizedPhone,
        method: "sms",
        status: "failure",
        reason: "手机号不存在或账号已停用",
        context,
      });
      throw new UnauthorizedException("手机号或验证码不正确");
    }

    // 在消费验证码前先完成租户资格解析，避免不可登录账号的验证码被错误标记为已使用。
    const availableMemberships = await this.findAvailableMemberships(user.id);
    const activeMembership = availableMemberships[0];
    if (!activeMembership) {
      await this.recordLoginAudit({
        userId: user.id,
        identifier: normalizedPhone,
        method: "sms",
        status: "failure",
        reason: "账号未加入可用租户",
        context,
      });
      throw new UnauthorizedException("账号未加入可用租户");
    }

    const verificationCode = await this.prisma.loginVerificationCode.findFirst({
      where: {
        phone: normalizedPhone,
        purpose: "login",
        status: "pending",
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });

    if (!verificationCode) {
      await this.recordLoginAudit({
        userId: user.id,
        identifier: normalizedPhone,
        method: "sms",
        status: "failure",
        reason: "验证码不存在或已过期",
        context,
      });
      throw new UnauthorizedException("验证码已失效，请重新获取");
    }

    if (!(await compare(code.trim(), verificationCode.codeHash))) {
      await this.recordLoginAudit({
        userId: user.id,
        identifier: normalizedPhone,
        method: "sms",
        status: "failure",
        reason: "验证码不正确",
        context,
      });
      throw new UnauthorizedException("手机号或验证码不正确");
    }

    // JWT 必须先完成签名；签名服务失败时不能进入事务，更不能提前消费验证码。
    const preparedSession = await this.prepareSession(user, activeMembership);
    const usedAt = new Date();
    await this.prisma.$transaction(async (transaction) => {
      // CAS 与 Session 同处一个事务：并发请求只有一个能把 pending 改为 used，后续写入失败也会整体回滚。
      const consumed = await transaction.loginVerificationCode.updateMany({
        where: {
          id: verificationCode.id,
          status: "pending",
          expiresAt: { gt: usedAt },
        },
        data: { status: "used", usedAt },
      });
      if (consumed.count !== 1) {
        throw new UnauthorizedException("验证码已失效或已使用");
      }
      await this.commitPreparedSession(preparedSession, transaction);
    });

    const payload = this.buildSessionResponse(user, preparedSession, availableMemberships);
    await this.recordLoginAudit({
      userId: user.id,
      tenantId: activeMembership.tenantId,
      membershipId: activeMembership.id,
      identifier: normalizedPhone,
      method: "sms",
      status: "success",
      reason: "短信验证码登录成功",
      context,
    });
    return payload;
  }

  async switchTenant(userId: string, tenantId: string) {
    // Service 仍校验一次，避免任务脚本或其他非 HTTP 调用绕过 Controller 输入边界。
    const normalizedTenantId = parseTenantId(tenantId);
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== "active") throw new UnauthorizedException("无权进入该租户");

    const availableMemberships = await this.findAvailableMemberships(user.id);
    const targetMembership = availableMemberships.find(
      (membership) => membership.tenantId === normalizedTenantId,
    );
    if (!targetMembership) throw new UnauthorizedException("无权进入该租户");

    // 切换租户发放全新会话；旧会话不撤销，便于多个标签页分别保持各自租户上下文。
    return this.issueSession(user, targetMembership, availableMemberships, "无权进入该租户");
  }

  async profile(authenticatedUser: AuthenticatedUser) {
    const user = await this.prisma.user.findUnique({ where: { id: authenticatedUser.id } });
    if (!user || user.status !== "active") throw new UnauthorizedException("用户不存在或已停用");

    const availableMemberships = await this.findAvailableMemberships(user.id);
    const activeMembership = availableMemberships.find(
      (membership) =>
        membership.id === authenticatedUser.tenant.membershipId &&
        membership.tenantId === authenticatedUser.tenant.tenantId,
    );
    if (!activeMembership) throw new UnauthorizedException("当前租户成员关系已失效");

    const scopedMembership = await this.findAuthMembership(
      user.id,
      activeMembership.tenantId,
      activeMembership.id,
    );
    if (!scopedMembership) throw new UnauthorizedException("当前租户成员关系已失效");

    return this.buildAuthUser(user, scopedMembership, availableMemberships);
  }

  private async issueSession(
    user: Prisma.UserModel,
    membership: AvailableMembership,
    availableMemberships: AvailableMembership[],
    unavailableMessage = "账号未加入可用租户",
  ) {
    const preparedSession = await this.prepareSession(user, membership, unavailableMessage);
    await this.commitPreparedSession(preparedSession, this.prisma);
    return this.buildSessionResponse(user, preparedSession, availableMemberships);
  }

  private async prepareSession(
    user: Prisma.UserModel,
    membership: AvailableMembership,
    unavailableMessage = "账号未加入可用租户",
  ): Promise<PreparedSession> {
    const scopedMembership = await this.findAuthMembership(
      user.id,
      membership.tenantId,
      membership.id,
    );
    if (!scopedMembership) throw new UnauthorizedException(unavailableMessage);

    const sessionId = randomUUID();
    const refreshToken = randomUUID();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MILLISECONDS);
    const claims: TenantJwtClaims = {
      sub: user.id,
      tenantId: scopedMembership.tenantId,
      membershipId: scopedMembership.id,
      sessionId,
    };
    const accessToken = await this.jwtService.signAsync(claims);

    // 签名先于持久化，避免令牌服务故障在数据库留下永远无法交付的孤儿 Session。
    return {
      session: {
        id: sessionId,
        userId: user.id,
        tenantId: scopedMembership.tenantId,
        membershipId: scopedMembership.id,
        refreshToken,
        expiresAt,
      },
      accessToken,
      refreshToken,
      membership: scopedMembership,
    };
  }

  private commitPreparedSession(preparedSession: PreparedSession, writer: SessionWriter) {
    // Session 与已签 JWT 使用同一组租户主体；事务调用方可传入 TransactionClient 保证原子提交。
    return writer.session.create({ data: preparedSession.session });
  }

  private buildSessionResponse(
    user: Prisma.UserModel,
    preparedSession: PreparedSession,
    availableMemberships: AvailableMembership[],
  ) {
    return {
      accessToken: preparedSession.accessToken,
      refreshToken: preparedSession.refreshToken,
      user: this.buildAuthUser(user, preparedSession.membership, availableMemberships),
    };
  }

  private async findAvailableMemberships(userId: string) {
    const queryTime = new Date();
    const memberships = await this.prisma.tenantMembership.findMany({
      where: {
        userId,
        status: "active",
        OR: [{ expiresAt: null }, { expiresAt: { gt: queryTime } }],
        tenant: { status: "active" },
      },
      include: { tenant: true },
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }, { id: "asc" }],
    });

    const validationTime = new Date();
    // Prisma 条件是第一道边界；返回后再次核验，防止测试替身或未来 repository 漂移放入无效成员。
    return memberships
      .filter(
        (membership) =>
          membership.userId === userId &&
          membership.status === "active" &&
          (!membership.expiresAt || membership.expiresAt > validationTime) &&
          membership.tenantId === membership.tenant.id &&
          membership.tenant.status === "active",
      )
      .sort((left, right) => {
        if (left.isDefault !== right.isDefault) return left.isDefault ? -1 : 1;
        const createdAtOrder = left.createdAt.getTime() - right.createdAt.getTime();
        if (createdAtOrder) return createdAtOrder;
        return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
      });
  }

  private findAuthMembership(userId: string, tenantId: string, membershipId: string) {
    const now = new Date();
    return this.prisma.tenantMembership.findFirst({
      where: {
        id: membershipId,
        tenantId,
        userId,
        status: "active",
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        tenant: { status: "active" },
      },
      include: AUTH_MEMBERSHIP_INCLUDE,
    });
  }

  private buildAuthUser(
    user: Pick<Prisma.UserModel, "id" | "email" | "phone" | "name">,
    membership: AuthMembership,
    availableMemberships: AvailableMembership[],
  ) {
    const roles = resolveTenantAuthRoles(membership);
    return {
      id: user.id,
      email: user.email,
      phone: user.phone,
      name: user.name,
      role: roles.map((role) => role.name).join("、"),
      permissions: resolveTenantAuthPermissions(roles, membership.tenantId),
      activeTenant: this.toTenantSummary(membership.tenant),
      availableTenants: availableMemberships.map((item) => this.toTenantSummary(item.tenant)),
    };
  }

  private toTenantSummary(tenant: TenantSummary): TenantSummary {
    return {
      id: tenant.id,
      code: tenant.code,
      name: tenant.name,
      planCode: tenant.planCode,
    };
  }

  private normalizeLoginIdentifier(identifier: string) {
    const value = String(identifier ?? "").trim();
    return value.includes("@") ? value.toLowerCase() : this.normalizePhone(value);
  }

  private normalizePhone(phone: string) {
    return String(phone ?? "").replace(/\s|-/g, "").trim();
  }

  private async recordLoginAudit(input: {
    userId?: string;
    tenantId?: string;
    membershipId?: string;
    identifier: string;
    method: "password" | "sms";
    status: "success" | "failure";
    reason: string;
    context: LoginRequestContext;
  }) {
    try {
      await this.prisma.loginAudit.create({
        data: {
          id: `login-${randomUUID()}`,
          userId: input.userId,
          tenantId: input.tenantId,
          membershipId: input.membershipId,
          identifier: input.identifier.slice(0, 160),
          method: input.method,
          status: input.status,
          reason: input.reason.slice(0, 200),
          ipAddress: input.context.ipAddress?.slice(0, 80),
          userAgent: input.context.userAgent?.slice(0, 255),
        },
      });
    } catch {
      // 登录审计属于安全观测数据，写入失败不能阻断用户完成认证主流程。
    }
  }
}

// 使用函数形式保留 Nest 注入元数据，同时让 Vitest 4/Rolldown 可直接加载后端类。
Inject(PrismaService)(AuthService, undefined, 0);
Inject(JwtService)(AuthService, undefined, 1);
Injectable()(AuthService);
