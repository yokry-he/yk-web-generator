import { Controller, Get, Inject, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../../common/auth.guard";
import { PermissionsGuard } from "../../common/permissions.guard";
import { RequirePermissions } from "../../common/permissions.decorator";
import { CurrentTenant } from "../../common/tenant/current-tenant.decorator";
import type { TenantContext } from "../../common/tenant/tenant-context";
import { TenantsService } from "./tenants.service";

@ApiTags("tenants")
@ApiBearerAuth()
@Controller("tenants")
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class TenantsController {
  constructor(private readonly tenantsService: TenantsService) {}

  @Get("tenant-context")
  @ApiOperation({ summary: "获取当前租户运行上下文" })
  tenantContext(@CurrentTenant() tenant: TenantContext) {
    return this.tenantsService.tenantContext(tenant);
  }

  @Get("workspaces")
  @ApiOperation({ summary: "获取当前租户工作空间列表" })
  workspaces(@CurrentTenant() tenant: TenantContext) {
    return this.tenantsService.workspaces(tenant);
  }

  @Get("environments")
  @ApiOperation({ summary: "获取当前租户环境列表" })
  environments(@CurrentTenant() tenant: TenantContext) {
    return this.tenantsService.environments(tenant);
  }

  @RequirePermissions("设置")
  @Get("secrets")
  @ApiOperation({ summary: "获取当前租户密钥摘要列表" })
  secrets(@CurrentTenant() tenant: TenantContext) {
    return this.tenantsService.secrets(tenant);
  }
}

// See TenantSecretService for why this decorator is applied imperatively.
Inject(TenantsService)(TenantsController, undefined, 0);
