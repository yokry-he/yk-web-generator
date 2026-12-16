import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import { tsImport } from "tsx/esm/api";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

describe("AuthController protected subjects", () => {
  let AuthController: new (authService: any) => any;
  let authService: any;
  let controller: any;

  beforeAll(async () => {
    // 后端 Controller 使用 Nest 参数装饰器，交给 tsx 按后端 tsconfig 加载，避免 Vitest 前端转换器误解析。
    ({ AuthController } = await tsImport("./auth.controller.ts", {
      parentURL: import.meta.url,
      tsconfig: "./tsconfig.backend.json",
    }));
  });

  beforeEach(() => {
    authService = {
      profile: vi.fn(),
      switchTenant: vi.fn(),
    };
    controller = new AuthController(authService);
  });

  it("returns UnauthorizedException instead of TypeError when profile has no authenticated user", () => {
    expect(() => controller.profile({ headers: {} })).toThrow(UnauthorizedException);
    expect(authService.profile).not.toHaveBeenCalled();
  });

  it("returns UnauthorizedException instead of TypeError when tenant switch has no authenticated user", () => {
    expect(() => controller.switchTenant({ headers: {} }, { tenantId: "tenant-a" })).toThrow(
      UnauthorizedException,
    );
    expect(authService.switchTenant).not.toHaveBeenCalled();
  });

  it.each([
    ["array", []],
    ["object", {}],
    ["blank", "   "],
    ["too long", "x".repeat(65)],
  ])("rejects a %s tenantId with BadRequestException", (_label, tenantId) => {
    const request = { headers: {}, user: { id: "user-1" } };

    expect(() => controller.switchTenant(request, { tenantId })).toThrow(BadRequestException);
    expect(authService.switchTenant).not.toHaveBeenCalled();
  });

  it("passes a normalized DTO tenantId to the service", () => {
    const request = { headers: {}, user: { id: "user-1" } };

    controller.switchTenant(request, { tenantId: " tenant-a " });

    expect(authService.switchTenant).toHaveBeenCalledWith("user-1", "tenant-a");
  });
});
