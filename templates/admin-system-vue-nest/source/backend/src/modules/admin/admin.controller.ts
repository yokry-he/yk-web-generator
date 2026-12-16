import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../../common/auth.guard";
import { PermissionsGuard } from "../../common/permissions.guard";
import { RequirePermissions } from "../../common/permissions.decorator";
import { CurrentTenant } from "../../common/tenant/current-tenant.decorator";
import type { TenantContext } from "../../common/tenant/tenant-context";
import { AdminService } from "./admin.service";

@ApiTags("admin")
@ApiBearerAuth()
@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminController {
  constructor(@Inject(AdminService) private readonly adminService: AdminService) {}

  @Get("dashboard-overview")
  @ApiOperation({ summary: "获取工作台指标、趋势和队列" })
  dashboardOverview(@CurrentTenant() tenant: TenantContext) {
    return this.adminService.dashboardOverview(tenant);
  }

  @Get("orders")
  @ApiOperation({ summary: "获取订单列表" })
  orders(@CurrentTenant() tenant: TenantContext) {
    return this.adminService.orders(tenant);
  }

  @Post("orders")
  @RequirePermissions("订单")
  @ApiOperation({ summary: "创建订单" })
  createOrder(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return this.adminService.createOrder(tenant, body);
  }

  @Patch("orders/:id/status")
  @RequirePermissions("订单", "审核")
  @ApiOperation({ summary: "更新订单状态" })
  updateOrderStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param("id") id: string,
    @Body("status") status: unknown,
  ) {
    return this.adminService.updateOrderStatus(tenant, id, status);
  }

  @Post("orders/bulk/approve")
  @RequirePermissions("订单", "审核")
  @ApiOperation({ summary: "批量审核订单" })
  approveOrders(@CurrentTenant() tenant: TenantContext, @Body("ids") ids: unknown) {
    return this.adminService.approveOrders(tenant, ids);
  }

  @Get("customers")
  @ApiOperation({ summary: "获取客户列表" })
  customers(@CurrentTenant() tenant: TenantContext) {
    return this.adminService.customers(tenant);
  }

  @Get("access-control")
  @ApiOperation({ summary: "获取用户、角色、权限和审计记录" })
  accessControl(@CurrentTenant() tenant: TenantContext) {
    return this.adminService.accessControl(tenant);
  }

  @Get("system-resources")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "获取目录、菜单、功能组和功能组成的系统资源树" })
  systemResources(@CurrentTenant() tenant: TenantContext) {
    return this.adminService.systemResources(tenant);
  }

  @Get("auth/runtime-resources")
  @ApiOperation({ summary: "获取当前登录人的运行时菜单、动态路由和权限编码" })
  runtimeResources(@CurrentTenant() tenant: TenantContext) {
    return this.adminService.runtimeResources(tenant);
  }

  @Post("system-resources")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "新增系统资源节点" })
  createSystemResource(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return this.adminService.createSystemResource(tenant, body);
  }

  @Put("system-resources/:id")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "编辑系统资源节点" })
  updateSystemResource(
    @CurrentTenant() tenant: TenantContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.adminService.updateSystemResource(tenant, id, body);
  }

  @Delete("system-resources/:id")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "删除无下级的系统资源节点" })
  deleteSystemResource(@CurrentTenant() tenant: TenantContext, @Param("id") id: string) {
    return this.adminService.deleteSystemResource(tenant, id);
  }

  @Put("roles/:id/resources")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "授予角色系统资源并返回授权差异" })
  updateRoleResources(
    @CurrentTenant() tenant: TenantContext,
    @Param("id") id: string,
    @Body("resourceIds") resourceIds: unknown,
  ) {
    return this.adminService.updateRoleResources(tenant, id, resourceIds);
  }

  @Get("user-employee-options")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "获取当前组织范围内可绑定用户的员工候选列表" })
  userEmployeeOptions(
    @CurrentTenant() tenant: TenantContext,
    @Query("userId") userId?: string,
  ) {
    return this.adminService.userEmployeeOptions(tenant, { userId });
  }

  @Post("users")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "新增用户账号并可关联员工档案" })
  createUser(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return this.adminService.createUser(tenant, { body });
  }

  @Put("users/:id")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "编辑用户账号、角色和员工关联" })
  updateUser(
    @CurrentTenant() tenant: TenantContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.adminService.updateUser(tenant, { id, body });
  }

  @Delete("users/:id")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "删除用户账号并自动解除员工绑定" })
  deleteUser(@CurrentTenant() tenant: TenantContext, @Param("id") id: string) {
    return this.adminService.deleteUser(tenant, { id });
  }

  @Patch("users/:id/password")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "重置用户登录密码" })
  resetUserPassword(
    @CurrentTenant() tenant: TenantContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.adminService.resetUserPassword(tenant, { id, body });
  }

  @Patch("users/:id/role")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "授予用户角色" })
  updateUserRoles(
    @CurrentTenant() tenant: TenantContext,
    @Param("id") id: string,
    @Body("roleIds") roleIds: unknown,
  ) {
    return this.adminService.updateUserRoles(tenant, id, roleIds);
  }

  @Patch("users/:id/status")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "启用或停用用户账号" })
  updateUserStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param("id") id: string,
    @Body("status") status: unknown,
  ) {
    return this.adminService.updateUserStatus(tenant, { id, status });
  }

  @Get("organization-tree")
  @ApiOperation({ summary: "获取当前登录人组织范围内的组织、部门和员工树" })
  organizationTree(
    @CurrentTenant() tenant: TenantContext,
    @Query("organizationId") organizationId?: string,
    @Query("organizationCode") organizationCode?: string,
  ) {
    return this.adminService.organizationTree(tenant, {
      organizationId,
      organizationCode,
    });
  }

  @Post("organizations/:parentId/organizations")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "在指定组织下新增子组织" })
  createOrganization(
    @CurrentTenant() tenant: TenantContext,
    @Param("parentId") parentId: string,
    @Body() body: unknown,
  ) {
    return this.adminService.createOrganization(tenant, {
      parentOrganizationId: parentId,
      body,
    });
  }

  @Put("organizations/:id")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "编辑组织基础信息" })
  updateOrganization(
    @CurrentTenant() tenant: TenantContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.adminService.updateOrganization(tenant, {
      id,
      body,
    });
  }

  @Post("organizations/:parentId/departments")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "在指定组织下新增直属部门" })
  createDepartmentUnderOrganization(
    @CurrentTenant() tenant: TenantContext,
    @Param("parentId") parentId: string,
    @Body() body: unknown,
  ) {
    return this.adminService.createDepartment(tenant, {
      parentType: "organization",
      parentId,
      body,
    });
  }

  @Post("departments/:parentId/departments")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "在指定部门下新增子部门" })
  createDepartmentUnderDepartment(
    @CurrentTenant() tenant: TenantContext,
    @Param("parentId") parentId: string,
    @Body() body: unknown,
  ) {
    return this.adminService.createDepartment(tenant, {
      parentType: "department",
      parentId,
      body,
    });
  }

  @Put("departments/:id")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "编辑部门基础信息" })
  updateDepartment(
    @CurrentTenant() tenant: TenantContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.adminService.updateDepartment(tenant, {
      id,
      body,
    });
  }

  @Post("organizations/:parentId/employees")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "在指定组织下新增直属员工" })
  createEmployeeUnderOrganization(
    @CurrentTenant() tenant: TenantContext,
    @Param("parentId") parentId: string,
    @Body() body: unknown,
  ) {
    return this.adminService.createEmployee(tenant, {
      parentType: "organization",
      parentId,
      body,
    });
  }

  @Post("departments/:parentId/employees")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "在指定部门下新增员工" })
  createEmployeeUnderDepartment(
    @CurrentTenant() tenant: TenantContext,
    @Param("parentId") parentId: string,
    @Body() body: unknown,
  ) {
    return this.adminService.createEmployee(tenant, {
      parentType: "department",
      parentId,
      body,
    });
  }

  @Put("employees/:id")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "编辑员工档案" })
  updateEmployee(
    @CurrentTenant() tenant: TenantContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.adminService.updateEmployee(tenant, {
      id,
      body,
    });
  }

  @Post("roles")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "创建角色" })
  createRole(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return this.adminService.createRole(tenant, body);
  }

  @Put("roles/:id/permissions")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "更新角色权限" })
  updateRolePermissions(
    @CurrentTenant() tenant: TenantContext,
    @Param("id") id: string,
    @Body("permissions") permissions: unknown,
  ) {
    return this.adminService.updateRolePermissions(tenant, id, permissions);
  }

  @Post("roles/:id/copy")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "复制角色" })
  copyRole(@CurrentTenant() tenant: TenantContext, @Param("id") id: string) {
    return this.adminService.copyRole(tenant, id);
  }

  @Patch("roles/:id/status")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "启用或停用角色" })
  updateRoleStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param("id") id: string,
    @Body("status") status: unknown,
  ) {
    return this.adminService.updateRoleStatus(tenant, id, status);
  }

  @Post("roles/bulk/disable")
  @RequirePermissions("用户")
  @ApiOperation({ summary: "批量停用角色" })
  disableRoles(@CurrentTenant() tenant: TenantContext, @Body("ids") ids: unknown) {
    return this.adminService.disableRoles(tenant, ids);
  }

  @Get("settings")
  @ApiOperation({ summary: "获取系统设置和集成状态" })
  settings(@CurrentTenant() tenant: TenantContext) {
    return this.adminService.settings(tenant);
  }

  @Put("settings")
  @RequirePermissions("设置")
  @ApiOperation({ summary: "保存系统设置" })
  saveSettings(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return this.adminService.saveSettings(tenant, body);
  }

  @Post("settings/reset")
  @RequirePermissions("设置")
  @ApiOperation({ summary: "恢复系统设置默认值" })
  resetSettings(@CurrentTenant() tenant: TenantContext) {
    return this.adminService.resetSettings(tenant);
  }
}
