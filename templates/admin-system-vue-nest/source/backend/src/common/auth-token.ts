import { UnauthorizedException } from "@nestjs/common";
import type { JwtService } from "@nestjs/jwt";

export type { TenantJwtClaims } from "./tenant/tenant-context";

export async function verifyJwtPayload<TPayload extends object>(
  jwtService: JwtService,
  token: string
) {
  try {
    return await jwtService.verifyAsync<TPayload>(token);
  } catch {
    throw new UnauthorizedException("访问令牌已失效，请重新登录");
  }
}
