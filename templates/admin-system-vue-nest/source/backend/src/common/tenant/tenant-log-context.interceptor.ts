import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from "@nestjs/common";
import type { RequestWithUser } from "../auth.guard";

export interface TenantLogContext {
  traceId?: string;
  tenantId?: string;
  membershipId?: string;
  userId?: string;
}

export function buildTenantLogContext(
  request: RequestWithUser & { id?: string },
): TenantLogContext {
  return {
    traceId: request.id,
    tenantId: request.user?.tenant?.tenantId,
    membershipId: request.user?.tenant?.membershipId,
    userId: request.user?.id,
  };
}

@Injectable()
export class TenantLogContextInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest<
      RequestWithUser & {
        id?: string;
        log?: { assign?: (value: TenantLogContext) => void };
      }
    >();
    request.log?.assign?.(buildTenantLogContext(request));
    return next.handle();
  }
}
