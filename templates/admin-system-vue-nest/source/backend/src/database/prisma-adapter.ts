import { PrismaMariaDb } from "@prisma/adapter-mariadb";

const fallbackDatabaseUrl = "mysql://admin_bloom:admin_bloom_password@127.0.0.1:3307/admin_bloom";

export function createPrismaAdapter() {
  const databaseUrl = new URL(process.env.DATABASE_URL ?? fallbackDatabaseUrl);

  return new PrismaMariaDb({
    host: databaseUrl.hostname,
    port: Number(databaseUrl.port || 3306),
    user: decodeURIComponent(databaseUrl.username),
    password: decodeURIComponent(databaseUrl.password),
    database: databaseUrl.pathname.replace(/^\//, ""),
    connectionLimit: 10,
  });
}
