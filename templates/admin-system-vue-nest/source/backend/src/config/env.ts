import Joi from "joi";

export const ADMIN_DEV_ENCRYPTION_KEY = Buffer.from(
  "admin-bloom-dev-key-32-bytes!!!!",
).toString("base64");

export interface AdminEnv {
  host: string;
  port: number;
  corsOrigins: string[];
  authRequired: boolean;
  jwtSecret: string;
  encryptionKey: string;
}

function assertBase64Encoding(value: string) {
  return /^[A-Za-z0-9+/]+={0,2}$/.test(value) && value.length % 4 === 0;
}

export function decodeAdminEncryptionKey(value?: string | null) {
  const normalizedValue = (value ?? ADMIN_DEV_ENCRYPTION_KEY).trim();
  if (process.env.NODE_ENV === "production" && normalizedValue === ADMIN_DEV_ENCRYPTION_KEY) {
    throw new Error("ADMIN_ENCRYPTION_KEY 生产环境不能使用开发默认密钥");
  }
  if (!assertBase64Encoding(normalizedValue)) {
    throw new Error("ADMIN_ENCRYPTION_KEY 必须是 base64 编码的 32 字节密钥");
  }
  const decoded = Buffer.from(normalizedValue, "base64");
  if (decoded.length !== 32) {
    throw new Error("ADMIN_ENCRYPTION_KEY base64 解码后必须正好为 32 字节");
  }
  return decoded;
}

export const envValidationSchema = Joi.object({
  ADMIN_API_HOST: Joi.string().default("127.0.0.1"),
  ADMIN_API_PORT: Joi.number().port().default(5190),
  ADMIN_CORS_ORIGIN: Joi.string().default("http://127.0.0.1:5188,http://localhost:5188"),
  ADMIN_AUTH_REQUIRED: Joi.boolean().truthy("true").falsy("false").default(false),
  ADMIN_JWT_SECRET: Joi.string().min(16).default("change-this-secret-before-production"),
  ADMIN_ENCRYPTION_KEY: Joi.string()
    .default(ADMIN_DEV_ENCRYPTION_KEY)
    .custom((value, helpers) => {
      try {
        decodeAdminEncryptionKey(value);
        return value.trim();
      } catch (error) {
        return helpers.error("any.invalid");
      }
    })
    .messages({
      "any.invalid": "ADMIN_ENCRYPTION_KEY must decode to exactly 32 bytes; generate with: openssl rand -base64 32",
    }),
  DATABASE_URL: Joi.string().uri({ scheme: ["mysql"] }).default(
    "mysql://admin_bloom:admin_bloom_password@127.0.0.1:3307/admin_bloom",
  ),
});

export function readAdminEnv(): AdminEnv {
  const encryptionKey = (process.env.ADMIN_ENCRYPTION_KEY ?? ADMIN_DEV_ENCRYPTION_KEY).trim();
  decodeAdminEncryptionKey(encryptionKey);

  const corsOrigins = String(process.env.ADMIN_CORS_ORIGIN ?? "http://127.0.0.1:5188,http://localhost:5188")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  return {
    host: process.env.ADMIN_API_HOST ?? "127.0.0.1",
    port: Number(process.env.ADMIN_API_PORT ?? 5190),
    corsOrigins,
    authRequired: String(process.env.ADMIN_AUTH_REQUIRED ?? "false") === "true",
    jwtSecret: process.env.ADMIN_JWT_SECRET ?? "change-this-secret-before-production",
    encryptionKey,
  };
}
