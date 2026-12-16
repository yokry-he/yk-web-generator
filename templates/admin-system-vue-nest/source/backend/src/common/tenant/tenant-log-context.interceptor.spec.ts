import { BadRequestException, HttpException, HttpStatus, Logger } from "@nestjs/common";
import type { ArgumentsHost } from "@nestjs/common";
import { tsImport } from "tsx/esm/api";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { RequestWithUser } from "../auth.guard";

let ApiExceptionFilter: typeof import("../api-exception.filter").ApiExceptionFilter;
let TenantLogContextInterceptor: typeof import("./tenant-log-context.interceptor").TenantLogContextInterceptor;
let buildTenantLogContext: typeof import("./tenant-log-context.interceptor").buildTenantLogContext;

describe("tenant log context", () => {
  beforeAll(async () => {
    ({ ApiExceptionFilter } = await tsImport("../api-exception.filter.ts", {
      parentURL: import.meta.url,
      tsconfig: "./tsconfig.backend.json",
    }));
    ({ TenantLogContextInterceptor, buildTenantLogContext } = await tsImport(
      "./tenant-log-context.interceptor.ts",
      {
        parentURL: import.meta.url,
        tsconfig: "./tsconfig.backend.json",
      },
    ));
  });

  it("includes tenant identifiers without copying credentials", () => {
    const context = buildTenantLogContext({
      id: "trace-1",
      headers: { authorization: "Bearer token" },
      body: { password: "secret-password", smsCode: "246810" },
      user: {
        id: "user-1",
        email: "admin@example.com",
        name: "管理员",
        permissions: [],
        tenant: {
          tenantId: "tenant-a",
          membershipId: "membership-a",
          userId: "user-1",
        },
      },
    } as unknown as RequestWithUser & { id: string });

    expect(context).toEqual({
      traceId: "trace-1",
      tenantId: "tenant-a",
      membershipId: "membership-a",
      userId: "user-1",
    });
    expect(JSON.stringify(context)).not.toMatch(/authorization|password|secret|token|sms/i);
  });

  it("assigns tenant context to the request logger", () => {
    const assign = vi.fn();
    const request = {
      id: "trace-2",
      log: { assign },
      user: {
        id: "user-2",
        email: "operator@example.com",
        name: "运营",
        permissions: [],
        tenant: {
          tenantId: "tenant-b",
          membershipId: "membership-b",
          userId: "user-2",
        },
      },
    };
    const next = { handle: vi.fn(() => "next-stream") };
    const executionContext = {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    };

    const result = new TenantLogContextInterceptor().intercept(
      executionContext as never,
      next as never,
    );

    expect(assign).toHaveBeenCalledWith({
      traceId: "trace-2",
      tenantId: "tenant-b",
      membershipId: "membership-b",
      userId: "user-2",
    });
    expect(result).toBe("next-stream");
  });

  it("continues when the request logger does not expose assign", () => {
    const request = {
      id: "trace-without-assign",
      log: {},
      user: {
        id: "user-3",
        email: "admin@example.com",
        name: "管理员",
        permissions: [],
        tenant: {
          tenantId: "tenant-c",
          membershipId: "membership-c",
          userId: "user-3",
        },
      },
    };
    const next = { handle: vi.fn(() => "next-stream") };
    const executionContext = {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    };

    const result = new TenantLogContextInterceptor().intercept(
      executionContext as never,
      next as never,
    );

    expect(result).toBe("next-stream");
    expect(next.handle).toHaveBeenCalledOnce();
  });

  it("adds traceId to existing error payloads", () => {
    const response = createResponse();
    const filter = new ApiExceptionFilter();

    filter.catch(
      new HttpException(
        { error: { message: "参数错误", code: "BAD_REQUEST" } },
        HttpStatus.BAD_REQUEST,
      ),
      createArgumentsHost(response, { id: "trace-3" }),
    );

    expect(response.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(response.json).toHaveBeenCalledWith({
      error: {
        message: "参数错误",
        code: "BAD_REQUEST",
        traceId: "trace-3",
      },
    });
  });

  it("keeps standard Nest error shape while adding traceId", () => {
    const response = createResponse();
    const filter = new ApiExceptionFilter();

    filter.catch(
      new BadRequestException("tenantId 必须是非空字符串"),
      createArgumentsHost(response, { id: "trace-std" }),
    );

    expect(response.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(response.json).toHaveBeenCalledWith({
      error: "Bad Request",
      message: "tenantId 必须是非空字符串",
      statusCode: HttpStatus.BAD_REQUEST,
      traceId: "trace-std",
    });
  });

  it("hides internal errors from responses while keeping traceId", () => {
    const response = createResponse();
    const filter = new ApiExceptionFilter();
    const loggerSpy = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);

    filter.catch(
      new Error(
        "password=plain-secret Authorization: Bearer jwt-secret-value smsCode=246810 token=raw-token",
      ),
      createArgumentsHost(response, { id: "trace-4" }),
    );

    expect(response.status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(response.json).toHaveBeenCalledWith({
      error: {
        message: "服务端处理失败",
        traceId: "trace-4",
      },
    });
    expect(JSON.stringify(response.json.mock.calls)).not.toContain("plain-secret");
    const loggerPayload = JSON.stringify(loggerSpy.mock.calls);
    expect(loggerPayload).not.toContain("plain-secret");
    expect(loggerPayload).not.toContain("jwt-secret-value");
    expect(loggerPayload).not.toContain("246810");
    expect(loggerPayload).not.toContain("raw-token");

    loggerSpy.mockRestore();
  });
});

function createResponse() {
  return {
    status: vi.fn().mockReturnThis(),
    json: vi.fn(),
  };
}

function createArgumentsHost(
  response: ReturnType<typeof createResponse>,
  request: { id: string },
): ArgumentsHost {
  return {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;
}
