import { BadRequestException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { describe, expect, it, vi } from "vitest";
import type { TenantContext } from "../../common/tenant/tenant-context";
import { ADMIN_DEV_ENCRYPTION_KEY, readAdminEnv } from "../../config/env";
import { TenantSecretService } from "./tenant-secret.service";

vi.mock("../../database/prisma.service", () => ({ PrismaService: class PrismaService {} }));

const masterKey = ADMIN_DEV_ENCRYPTION_KEY;
const otherMasterKey = Buffer.from("admin-bloom-test-key-32-bytes!!!").toString("base64");

const tenant: TenantContext = {
  tenantId: "tenant-a",
  membershipId: "membership-a",
  userId: "user-a",
  workspaceId: "workspace-a",
};

function createPrisma() {
  const records: any[] = [];
  return {
    records,
    tenantSecret: {
      create: vi.fn(async ({ data, select }: any) => {
        records.push(data);
        return Object.fromEntries(
          Object.keys(select).map((key) => [key, data[key]]),
        );
      }),
    },
  };
}

function createService(key = masterKey) {
  const prisma = createPrisma();
  const config = new ConfigService({
    ADMIN_ENCRYPTION_KEY: key,
  });
  const service = new TenantSecretService(prisma as any, config);

  return { prisma, service };
}

function restoreEnvValue(key: "ADMIN_ENCRYPTION_KEY" | "NODE_ENV", value: string | undefined) {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

describe("TenantSecretService", () => {
  it("encrypts secrets before persistence and never stores plaintext", async () => {
    const { prisma, service } = createService();

    await service.createSecret(tenant, {
      key: "OPENAI_API_KEY",
      plaintext: "sk-test-secret",
      workspaceId: "workspace-a",
      environmentId: "environment-production",
    });

    expect(prisma.tenantSecret.create).toHaveBeenCalledOnce();
    const stored = prisma.records[0];
    expect(stored.plaintext).toBeUndefined();
    expect(JSON.stringify(stored)).not.toContain("sk-test-secret");
    expect(Buffer.from(stored.cipherText).toString("utf8")).not.toBe("sk-test-secret");
    expect(stored.iv).toHaveLength(12);
    expect(stored.authTag).toHaveLength(16);
    expect(stored.scopeKey).toBe("workspace:workspace-a:environment:environment-production");
  });

  it("decrypts a stored secret with the same tenant, key and computed scope", async () => {
    const { prisma, service } = createService();
    await service.createSecret(tenant, {
      key: "DATABASE_PASSWORD",
      plaintext: "p@ssw0rd",
      workspaceId: "workspace-a",
    });

    await expect(service.decryptSecret(prisma.records[0])).resolves.toBe("p@ssw0rd");
  });

  it("rejects a tampered auth tag", async () => {
    const { prisma, service } = createService();
    await service.createSecret(tenant, {
      key: "DATABASE_PASSWORD",
      plaintext: "p@ssw0rd",
    });

    const stored = prisma.records[0];
    await expect(
      service.decryptSecret({
        ...stored,
        authTag: Buffer.alloc(16, 1),
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it("rejects decryption when the stored scope no longer matches the AAD", async () => {
    const { prisma, service } = createService();
    await service.createSecret(tenant, {
      key: "DATABASE_PASSWORD",
      plaintext: "p@ssw0rd",
      workspaceId: "workspace-a",
    });

    await expect(
      service.decryptSecret({
        ...prisma.records[0],
        environmentId: "environment-production",
        scopeKey: "workspace:workspace-a:environment:environment-production",
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it("rejects decryption with a different master key", async () => {
    const { prisma, service } = createService();
    await service.createSecret(tenant, {
      key: "DATABASE_PASSWORD",
      plaintext: "p@ssw0rd",
    });
    const wrongService = createService(otherMasterKey).service;

    await expect(wrongService.decryptSecret(prisma.records[0])).rejects.toThrow(BadRequestException);
  });

  it("rejects delimiter-collision attempts against tenant, scope and key AAD", async () => {
    const { prisma, service } = createService();
    await service.createSecret(tenant, {
      key: "b:c",
      plaintext: "scoped-secret",
      workspaceId: "a",
    });

    await expect(
      service.decryptSecret({
        ...prisma.records[0],
        workspaceId: "a:b",
        scopeKey: "workspace:a:b",
        key: "c",
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it("rejects delimiter-collision attempts inside workspace and environment scope fields", async () => {
    const { prisma, service } = createService();
    await service.createSecret(tenant, {
      key: "DATABASE_PASSWORD",
      plaintext: "workspace-only-secret",
      workspaceId: "a:environment:b",
    });

    await expect(
      service.decryptSecret({
        ...prisma.records[0],
        workspaceId: "a",
        environmentId: "b",
        scopeKey: "workspace:a:environment:b",
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it("computes scope keys from workspace and environment identifiers only", () => {
    const { service } = createService();

    expect(service.computeScopeKey({})).toBe("tenant");
    expect(service.computeScopeKey({ workspaceId: "workspace-a" })).toBe("workspace:workspace-a");
    expect(service.computeScopeKey({ environmentId: "environment-production" })).toBe(
      "environment:environment-production",
    );
    expect(
      service.computeScopeKey({
        workspaceId: "workspace-a",
        environmentId: "environment-production",
      }),
    ).toBe("workspace:workspace-a:environment:environment-production");
  });
});

describe("readAdminEnv encryption key validation", () => {
  it("rejects encryption keys that do not decode to 32 bytes", () => {
    const previous = {
      ADMIN_ENCRYPTION_KEY: process.env.ADMIN_ENCRYPTION_KEY,
      NODE_ENV: process.env.NODE_ENV,
    };
    process.env.NODE_ENV = "development";
    process.env.ADMIN_ENCRYPTION_KEY = Buffer.from("short").toString("base64");

    try {
      expect(() => readAdminEnv()).toThrow("ADMIN_ENCRYPTION_KEY");
    } finally {
      restoreEnvValue("ADMIN_ENCRYPTION_KEY", previous.ADMIN_ENCRYPTION_KEY);
      restoreEnvValue("NODE_ENV", previous.NODE_ENV);
    }
  });

  it("rejects the development encryption key in production", () => {
    const previous = {
      ADMIN_ENCRYPTION_KEY: process.env.ADMIN_ENCRYPTION_KEY,
      NODE_ENV: process.env.NODE_ENV,
    };
    process.env.NODE_ENV = "production";
    process.env.ADMIN_ENCRYPTION_KEY = ADMIN_DEV_ENCRYPTION_KEY;

    try {
      expect(() => readAdminEnv()).toThrow("ADMIN_ENCRYPTION_KEY");
    } finally {
      restoreEnvValue("ADMIN_ENCRYPTION_KEY", previous.ADMIN_ENCRYPTION_KEY);
      restoreEnvValue("NODE_ENV", previous.NODE_ENV);
    }
  });

  it("rejects the development encryption key in production after trimming whitespace", () => {
    const previous = {
      ADMIN_ENCRYPTION_KEY: process.env.ADMIN_ENCRYPTION_KEY,
      NODE_ENV: process.env.NODE_ENV,
    };
    process.env.NODE_ENV = "production";
    process.env.ADMIN_ENCRYPTION_KEY = ` ${ADMIN_DEV_ENCRYPTION_KEY}\n`;

    try {
      expect(() => readAdminEnv()).toThrow("ADMIN_ENCRYPTION_KEY");
    } finally {
      restoreEnvValue("ADMIN_ENCRYPTION_KEY", previous.ADMIN_ENCRYPTION_KEY);
      restoreEnvValue("NODE_ENV", previous.NODE_ENV);
    }
  });

  it("rejects service construction with the implicit development key in production", () => {
    const previous = {
      ADMIN_ENCRYPTION_KEY: process.env.ADMIN_ENCRYPTION_KEY,
      NODE_ENV: process.env.NODE_ENV,
    };
    process.env.NODE_ENV = "production";
    delete process.env.ADMIN_ENCRYPTION_KEY;

    try {
      expect(() => {
        new TenantSecretService(createPrisma() as any, new ConfigService({}));
      }).toThrow("ADMIN_ENCRYPTION_KEY");
    } finally {
      restoreEnvValue("ADMIN_ENCRYPTION_KEY", previous.ADMIN_ENCRYPTION_KEY);
      restoreEnvValue("NODE_ENV", previous.NODE_ENV);
    }
  });
});
