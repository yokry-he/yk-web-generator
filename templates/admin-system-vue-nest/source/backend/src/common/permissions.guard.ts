import { CanActivate, ExecutionContext, Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import { PERMISSIONS_KEY } from "./permissions.decorator";
import type { RequestWithUser } from "./auth.guard";

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    @Inject(Reflector)
    private readonly reflector: Reflector,
    @Inject(ConfigService)
    private readonly configService: ConfigService,
  ) {}

  canActivate(context: ExecutionContext) {
    const requiredPermissions =
      this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];

    if (!requiredPermissions.length) return true;

    const authRequired = this.configService.get<boolean>("ADMIN_AUTH_REQUIRED", false);
    const request = context.switchToHttp().getRequest<RequestWithUser>();

    if (!authRequired && !request.user) return true;
    const userPermissions = new Set(request.user?.permissions ?? []);
    return requiredPermissions.every((permission) => userPermissions.has(permission));
  }
}
