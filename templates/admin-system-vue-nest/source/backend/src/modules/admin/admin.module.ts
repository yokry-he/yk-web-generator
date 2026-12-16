import { Module } from "@nestjs/common";
import { PermissionsGuard } from "../../common/permissions.guard";
import { AuthModule } from "../auth/auth.module";
import { AccountsModule } from "../accounts/accounts.module";
import { AdminController } from "./admin.controller";
import {
  AdminPermissionCatalogService,
  AdminService,
} from "./admin.service";

@Module({
  imports: [AuthModule, AccountsModule],
  controllers: [AdminController],
  providers: [
    AdminService,
    AdminPermissionCatalogService,
    PermissionsGuard,
  ],
})
export class AdminModule {}
