import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import type { Request, Response } from "express";
import type { RequestWithUser } from "./auth.guard";
import { buildTenantLogContext } from "./tenant/tenant-log-context.interceptor";

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const request = http.getRequest<RequestWithUser & Request & { id?: string }>();
    const response = http.getResponse<Response>();
    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const payload = exception instanceof HttpException ? exception.getResponse() : undefined;
    const traceId = request.id;

    if (typeof payload === "object" && payload !== null && "error" in payload) {
      const traceablePayload =
        typeof payload.error === "object" && payload.error !== null
          ? { ...payload, error: { ...payload.error, traceId } }
          : { ...payload, traceId };
      response.status(status).json(traceablePayload);
      return;
    }

    if (status === HttpStatus.INTERNAL_SERVER_ERROR) {
      const error = exception instanceof Error ? exception : new Error(String(exception));
      this.logger.error(
        redactSensitiveLogValue({
          ...buildTenantLogContext(request),
          errorName: error.name,
          errorMessage: error.message,
        }),
        redactSensitiveLogValue(error.stack),
      );
    }

    const message =
      typeof payload === "string"
        ? payload
        : exception instanceof Error
          ? exception.message
          : "服务端处理失败";

    response.status(status).json({
      error: {
        message: status === HttpStatus.INTERNAL_SERVER_ERROR ? "服务端处理失败" : message,
        traceId,
      },
    });
  }
}

function redactSensitiveLogValue<T>(value: T): T {
  if (typeof value === "string") {
    return redactSensitiveLogText(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveLogValue(item)) as T;
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        SENSITIVE_KEY_PATTERN.test(key) ? "[REDACTED]" : redactSensitiveLogValue(item),
      ]),
    ) as T;
  }
  return value;
}

function redactSensitiveLogText(value: string) {
  return value
    .replace(BEARER_VALUE_PATTERN, "Bearer [REDACTED]")
    .replace(SENSITIVE_KEY_VALUE_PATTERN, "$1=[REDACTED]");
}

const BEARER_VALUE_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const SENSITIVE_KEY_PATTERN = /authorization|password|secret|token|sms(?:code)?|验证码/i;
const SENSITIVE_KEY_VALUE_PATTERN = /\b(authorization|password|secret|token|sms(?:code)?|验证码)\b\s*[:=]\s*([^\s,;]+)/gi;
