import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import request from "supertest";
import type { App } from "supertest/types";
import { tsImport } from "tsx/esm/api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../../generated/prisma/client";
import { createPrismaAdapter } from "../../database/prisma-adapter";

interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  user: {
    activeTenant: { id: string; name: string };
    availableTenants: Array<{ id: string; name: string }>;
  };
}

interface OrderResponse {
  id: string;
}

describe("tenant isolation e2e", () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let httpServer: App;

  beforeAll(async () => {
    const { AppModule } = await tsImport("../../app.module.ts", {
      parentURL: import.meta.url,
      tsconfig: "./tsconfig.backend.json",
    });
    app = await NestFactory.create(AppModule, { logger: false });
    app.setGlobalPrefix("api");
    await app.init();
    prisma = new PrismaClient({ adapter: createPrismaAdapter() });
    await prisma.$connect();
    httpServer = app.getHttpServer();
  }, 30_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await app?.close();
  });

  it("returns isolated order data for each tenant and ignores forged X-Tenant-Id", async () => {
    const adminBloom = await login();
    expect(adminBloom.user.activeTenant.id).toBe("tenant-admin-bloom");

    const northwind = await switchTenant(adminBloom.accessToken, "tenant-northwind");
    expect(northwind.user.activeTenant.id).toBe("tenant-northwind");

    const adminBloomOrders = await getOrders(adminBloom.accessToken, {
      "X-Tenant-Id": "tenant-northwind",
    });
    const northwindOrders = await getOrders(northwind.accessToken);

    expect(adminBloomOrders.length).toBeGreaterThan(0);
    expect(northwindOrders.length).toBeGreaterThan(0);
    expect(adminBloomOrders.every((row) => row.id.startsWith("AB-"))).toBe(true);
    expect(northwindOrders.every((row) => row.id.startsWith("NW-"))).toBe(true);
    expect(new Set(adminBloomOrders.map((row) => row.id))).not.toContain(northwindOrders[0]?.id);
  });

  it("hides cross-tenant order ids behind a 404 boundary", async () => {
    const adminBloom = await login();
    const northwind = await switchTenant(adminBloom.accessToken, "tenant-northwind");
    const northwindOrders = await getOrders(northwind.accessToken);
    const northwindOrderId = northwindOrders[0]?.id;
    expect(northwindOrderId).toMatch(/^NW-/);

    const response = await request(httpServer)
      .patch(`/api/orders/${encodeURIComponent(northwindOrderId)}/status`)
      .set("Authorization", `Bearer ${adminBloom.accessToken}`)
      .send({ status: "processing" });

    expect(response.status).toBe(404);
    expect(JSON.stringify(response.body)).not.toContain(northwindOrderId);
  });

  it("rejects an existing token after its membership is disabled", async () => {
    const adminBloom = await login();
    const membershipId = "membership-admin-ab";

    await prisma.tenantMembership.update({
      where: { tenantId_id: { tenantId: "tenant-admin-bloom", id: membershipId } },
      data: { status: "disabled" },
    });

    try {
      await request(httpServer)
        .get("/api/orders")
        .set("Authorization", `Bearer ${adminBloom.accessToken}`)
        .expect(401);
    } finally {
      await prisma.tenantMembership.update({
        where: { tenantId_id: { tenantId: "tenant-admin-bloom", id: membershipId } },
        data: { status: "active" },
      });
    }
  });

  it("rejects an existing token after its tenant is disabled", async () => {
    const adminBloom = await login();

    await prisma.tenant.update({
      where: { id: "tenant-admin-bloom" },
      data: { status: "disabled" },
    });

    try {
      await request(httpServer)
        .get("/api/orders")
        .set("Authorization", `Bearer ${adminBloom.accessToken}`)
        .expect(401);
    } finally {
      await prisma.tenant.update({
        where: { id: "tenant-admin-bloom" },
        data: { status: "active" },
      });
    }
  });

  async function login() {
    const response = await request(httpServer)
      .post("/api/auth/login")
      .send({ account: "admin@example.com", password: "AdminBloom@2026" })
      .expect(201);
    return response.body as AuthResponse;
  }

  async function switchTenant(accessToken: string, tenantId: string) {
    const response = await request(httpServer)
      .post("/api/auth/switch-tenant")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ tenantId })
      .expect(201);
    return response.body as AuthResponse;
  }

  async function getOrders(accessToken: string, extraHeaders: Record<string, string> = {}) {
    const response = await request(httpServer)
      .get("/api/orders")
      .set("Authorization", `Bearer ${accessToken}`)
      .set(extraHeaders)
      .expect(200);
    return response.body as OrderResponse[];
  }
});
