import { Module } from "@nestjs/common";
import { PermissionsGuard } from "../../common/permissions.guard";
import { AuthModule } from "../auth/auth.module";
import { TenantSecretService } from "./tenant-secret.service";
import { TenantsController } from "./tenants.controller";
import { TenantsService } from "./tenants.service";

@Module({
  imports: [AuthModule],
  controllers: [TenantsController],
  providers: [TenantsService, TenantSecretService, PermissionsGuard],
  exports: [TenantSecretService],
})
export class TenantsModule {}
