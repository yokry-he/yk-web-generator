import {
  Body,
  Controller,
  Get,
  Inject,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { JwtAuthGuard } from "../../common/auth.guard";
import type { RequestWithUser } from "../../common/auth.guard";
import { AuthService } from "./auth.service";
import { parseSwitchTenantDto } from "./dto/switch-tenant.dto";

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(@Inject(AuthService) private readonly authService: AuthService) {}

  @Post("login")
  @ApiOperation({ summary: "账号或手机号密码登录" })
  login(
    @Body("account") account: string,
    @Body("email") email: string,
    @Body("password") password: string,
    @Req() request: Request
  ) {
    return this.authService.login(account || email, password, this.getRequestContext(request));
  }

  @Post("sms-code")
  @ApiOperation({ summary: "发送演示短信验证码" })
  sendSmsCode(@Body("phone") phone: string) {
    return this.authService.sendSmsCode(phone);
  }

  @Post("sms-login")
  @ApiOperation({ summary: "手机号验证码登录" })
  loginWithSmsCode(
    @Body("phone") phone: string,
    @Body("code") code: string,
    @Req() request: Request
  ) {
    return this.authService.loginWithSmsCode(phone, code, this.getRequestContext(request));
  }

  @Get("profile")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "获取当前登录用户" })
  profile(@Req() request: RequestWithUser) {
    return this.authService.profile(this.requireAuthenticatedUser(request));
  }

  @Post("switch-tenant")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: "切换当前租户并创建独立会话" })
  switchTenant(@Req() request: RequestWithUser, @Body() body: unknown) {
    const authenticatedUser = this.requireAuthenticatedUser(request);
    const { tenantId } = parseSwitchTenantDto(body);
    return this.authService.switchTenant(authenticatedUser.id, tenantId);
  }

  private requireAuthenticatedUser(request: RequestWithUser) {
    // optional-auth 允许普通匿名路由继续执行，但显式认证接口必须在 Controller 边界返回 401。
    if (!request.user) throw new UnauthorizedException("缺少认证主体");
    return request.user;
  }

  private getRequestContext(request: Request) {
    const forwardedFor = request.headers["x-forwarded-for"];
    const ipAddress = Array.isArray(forwardedFor)
      ? forwardedFor[0]
      : forwardedFor?.split(",")[0]?.trim() || request.ip;

    return {
      ipAddress,
      userAgent: request.headers["user-agent"],
    };
  }
}
