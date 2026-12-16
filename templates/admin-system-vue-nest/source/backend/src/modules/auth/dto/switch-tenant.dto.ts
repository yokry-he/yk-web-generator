import { BadRequestException } from "@nestjs/common";

export interface SwitchTenantDto {
  tenantId: string;
}

export function parseTenantId(value: unknown): string {
  if (typeof value !== "string") {
    throw new BadRequestException("tenantId 必须是非空字符串");
  }
  const tenantId = value.trim();
  if (!tenantId || tenantId.length > 64) {
    throw new BadRequestException("tenantId 必须是长度不超过 64 的非空字符串");
  }
  return tenantId;
}

export function parseSwitchTenantDto(body: unknown): SwitchTenantDto {
  // 项目没有全局 ValidationPipe，因此在 HTTP 边界显式拒绝数组和对象值，不能依赖 String() 隐式转换。
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new BadRequestException("请求体格式不正确");
  }
  return { tenantId: parseTenantId((body as Record<string, unknown>).tenantId) };
}
