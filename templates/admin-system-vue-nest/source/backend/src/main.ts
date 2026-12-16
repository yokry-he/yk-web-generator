import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { SwaggerModule, DocumentBuilder } from "@nestjs/swagger";
import { Logger } from "nestjs-pino";
import { AppModule } from "./app.module";
import { readAdminEnv } from "./config/env";

async function bootstrap() {
  const env = readAdminEnv();
  const app = await NestFactory.create(AppModule, { bufferLogs: true });

  app.useLogger(app.get(Logger));
  app.setGlobalPrefix("api");
  // CORS 必须通过环境变量控制：开发环境允许本机 Vite，生产环境应只保留真实前端域名。
  app.enableCors({
    origin: env.corsOrigins,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  });

  // Swagger 仅暴露 API 结构和鉴权方式，便于模板使用者理解真实后端能力。
  const swaggerConfig = new DocumentBuilder()
    .setTitle("Admin Bloom API")
    .setDescription("Admin Bloom 商业后台模版 API 文档")
    .setVersion("1.0.0")
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup("api/docs", app, document);

  await app.listen(env.port, env.host);
  console.log(`Admin system API listening on http://${env.host}:${env.port}`);
}

bootstrap();
