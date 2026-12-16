import { Global, Module } from "@nestjs/common";
import { PrismaService } from "./prisma.service";
import { TenantPrismaService } from "./tenant-prisma.service";

@Global()
@Module({
  providers: [
    PrismaService,
    // 显式 factory 声明依赖，不依赖 TenantPrismaService 的 constructor metadata。
    {
      provide: TenantPrismaService,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) => new TenantPrismaService(prisma),
    },
  ],
  exports: [PrismaService, TenantPrismaService],
})
export class DatabaseModule {}
