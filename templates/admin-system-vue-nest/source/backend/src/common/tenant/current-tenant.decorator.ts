import {
  createParamDecorator,
  type ExecutionContext,
  UnauthorizedException,
} from "@nestjs/common";
import type { RequestWithUser } from "../auth.guard";
import type { TenantContext } from "./tenant-context";

export function readTenantContext(request: RequestWithUser): TenantContext {
  if (!request.user?.tenant) throw new UnauthorizedException("缺少租户上下文");
  return request.user.tenant;
}

export const CurrentTenant = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    readTenantContext(context.switchToHttp().getRequest<RequestWithUser>()),
);
