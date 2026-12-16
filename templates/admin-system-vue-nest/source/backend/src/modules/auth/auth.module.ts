import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";
import { JwtAuthGuard } from "../../common/auth.guard";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";

const AUTH_ACCESS_TOKEN_EXPIRES_IN = "2h";

// AuthModule 共享同一个 JwtModule 配置给 AuthService 发令牌与 JwtAuthGuard 验签，避免密钥或有效期配置漂移。
// 认证发生在租户选择之前并负责校验全局 User、Session 与 TenantMembership，因此必须使用控制面 PrismaService，不能改用 TenantPrismaService。
@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>("ADMIN_JWT_SECRET"),
        signOptions: { expiresIn: AUTH_ACCESS_TOKEN_EXPIRES_IN },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtAuthGuard],
  exports: [JwtModule, AuthService, JwtAuthGuard],
})
export class AuthModule {}
