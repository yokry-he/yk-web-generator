import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import type { TenantContext } from "../../common/tenant/tenant-context";
import { decodeAdminEncryptionKey } from "../../config/env";
import { PrismaService } from "../../database/prisma.service";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

interface TenantSecretScopeInput {
  readonly workspaceId?: string | null;
  readonly environmentId?: string | null;
}

export interface CreateTenantSecretInput extends TenantSecretScopeInput {
  readonly key: string;
  readonly plaintext: string;
  readonly keyVersion?: number;
}

interface TenantSecretCipherRecord extends TenantSecretScopeInput {
  readonly tenantId: string;
  readonly scopeKey: string;
  readonly key: string;
  readonly cipherText: Uint8Array;
  readonly iv: Uint8Array;
  readonly authTag: Uint8Array;
}

const SAFE_SECRET_SELECT = {
  id: true,
  key: true,
  workspaceId: true,
  environmentId: true,
  scopeKey: true,
  keyVersion: true,
  updatedAt: true,
} as const;

export class TenantSecretService {
  private readonly masterKey: Buffer;

  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService,
  ) {
    const key = configService.get<string>("ADMIN_ENCRYPTION_KEY");
    this.masterKey = decodeAdminEncryptionKey(key);
  }

  computeScopeKey(scope: TenantSecretScopeInput) {
    const workspaceId = scope.workspaceId?.trim() || "";
    const environmentId = scope.environmentId?.trim() || "";
    if (workspaceId && environmentId) {
      return `workspace:${workspaceId}:environment:${environmentId}`;
    }
    if (workspaceId) return `workspace:${workspaceId}`;
    if (environmentId) return `environment:${environmentId}`;
    return "tenant";
  }

  async createSecret(tenant: TenantContext, input: CreateTenantSecretInput) {
    const key = this.requireSecretKey(input.key);
    const workspaceId = input.workspaceId?.trim() || null;
    const environmentId = input.environmentId?.trim() || null;
    const scopeKey = this.computeScopeKey({ workspaceId, environmentId });
    const encrypted = this.encrypt({
      tenantId: tenant.tenantId,
      scopeKey,
      workspaceId,
      environmentId,
      key,
      plaintext: input.plaintext,
    });

    return this.prisma.tenantSecret.create({
      data: {
        id: `tenant-secret-${randomUUID()}`,
        tenantId: tenant.tenantId,
        workspaceId,
        environmentId,
        scopeKey,
        key,
        cipherText: encrypted.cipherText,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
        keyVersion: input.keyVersion ?? 1,
      },
      select: SAFE_SECRET_SELECT,
    });
  }

  async listSecrets(tenant: TenantContext) {
    return this.prisma.tenantSecret.findMany({
      where: { tenantId: tenant.tenantId },
      orderBy: [
        { scopeKey: "asc" },
        { key: "asc" },
        { updatedAt: "desc" },
      ],
      select: SAFE_SECRET_SELECT,
    });
  }

  async decryptSecret(record: TenantSecretCipherRecord) {
    const expectedScopeKey = this.computeScopeKey({
      workspaceId: record.workspaceId,
      environmentId: record.environmentId,
    });
    if (record.scopeKey !== expectedScopeKey) {
      throw new BadRequestException("租户密钥范围不一致");
    }

    try {
      const decipher = createDecipheriv(ALGORITHM, this.masterKey, Buffer.from(record.iv));
      decipher.setAAD(this.createAdditionalAuthenticatedData({
        tenantId: record.tenantId,
        scopeKey: expectedScopeKey,
        workspaceId: record.workspaceId?.trim() || null,
        environmentId: record.environmentId?.trim() || null,
        key: record.key,
      }));
      decipher.setAuthTag(Buffer.from(record.authTag));
      const plaintext = Buffer.concat([
        decipher.update(Buffer.from(record.cipherText)),
        decipher.final(),
      ]);
      return plaintext.toString("utf8");
    } catch (error) {
      throw new BadRequestException("租户密钥解密失败");
    }
  }

  private encrypt(input: {
    readonly tenantId: string;
    readonly scopeKey: string;
    readonly workspaceId?: string | null;
    readonly environmentId?: string | null;
    readonly key: string;
    readonly plaintext: string;
  }) {
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv(ALGORITHM, this.masterKey, iv, {
      authTagLength: AUTH_TAG_LENGTH,
    });
    cipher.setAAD(this.createAdditionalAuthenticatedData(input));
    const cipherText = Buffer.concat([
      cipher.update(input.plaintext, "utf8"),
      cipher.final(),
    ]);
    return {
      cipherText,
      iv,
      authTag: cipher.getAuthTag(),
    };
  }

  private createAdditionalAuthenticatedData(input: {
    readonly tenantId: string;
    readonly scopeKey: string;
    readonly workspaceId?: string | null;
    readonly environmentId?: string | null;
    readonly key: string;
  }) {
    return Buffer.from(
      JSON.stringify([
        "tenant-secret:v1",
        input.tenantId,
        input.scopeKey,
        input.workspaceId ?? null,
        input.environmentId ?? null,
        input.key,
      ]),
      "utf8",
    );
  }

  private requireSecretKey(value: string) {
    const key = value.trim();
    if (!key) {
      throw new BadRequestException("租户密钥名称不能为空");
    }
    return key;
  }
}

// The backend test runner currently parses this file through Vitest/Rolldown.
// Imperative Nest decorators keep DI metadata explicit without relying on
// constructor decorator syntax support in that transform path.
Inject(PrismaService)(TenantSecretService, undefined, 0);
Inject(ConfigService)(TenantSecretService, undefined, 1);
Injectable()(TenantSecretService);
