import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import prismaInternals from "@prisma/internals";
import { TENANT_MODELS, type TenantModelName } from "../backend/src/database/tenant-query-scope";

const { getDMMF } = prismaInternals;
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const schemaPath = resolve(projectRoot, "prisma/schema.prisma");
const outputPath = resolve(
  projectRoot,
  "backend/src/database/generated/tenant-model-metadata.ts",
);

interface GeneratedModelMetadata {
  readonly relationFields: readonly string[];
  readonly relationScalarFields: readonly string[];
  readonly scalarFields: readonly string[];
}

function sortStrings(values: Iterable<string>): string[] {
  return [...values].sort((left, right) => left.localeCompare(right, "en"));
}

async function renderMetadata(): Promise<string> {
  const schema = await readFile(schemaPath, "utf8");
  const schemaSha256 = createHash("sha256").update(schema).digest("hex");
  const dmmf = await getDMMF({ datamodel: schema });
  const dmmfModels = new Map(dmmf.datamodel.models.map((model) => [model.name, model]));
  const metadata = {} as Record<TenantModelName, GeneratedModelMetadata>;

  for (const modelName of sortStrings(TENANT_MODELS) as TenantModelName[]) {
    const model = dmmfModels.get(modelName);
    if (!model) {
      throw new Error(`Prisma DMMF 缺少租户模型 ${modelName}`);
    }
    const scalarFields = new Set(
      model.fields
        .filter((field) => field.kind === "scalar" || field.kind === "enum")
        .map((field) => field.name),
    );
    const relationFields = model.fields.filter((field) => field.kind === "object");
    const relationScalarFields = new Set<string>();

    if (!scalarFields.has("tenantId")) {
      throw new Error(`Prisma DMMF 租户模型 ${modelName} 缺少 scalar tenantId`);
    }
    for (const relationField of relationFields) {
      if (
        !Array.isArray(relationField.relationFromFields) ||
        relationField.relationFromFields.some((field) => typeof field !== "string")
      ) {
        throw new Error(
          `Prisma DMMF 租户模型 ${modelName}.${relationField.name} 的 relationFromFields 必须是字符串数组`,
        );
      }
      for (const relationScalarField of relationField.relationFromFields) {
        if (!scalarFields.has(relationScalarField)) {
          throw new Error(
            `Prisma DMMF 租户模型 ${modelName}.${relationField.name} 引用未知 scalar 字段 ${relationScalarField}`,
          );
        }
        relationScalarFields.add(relationScalarField);
      }
    }

    metadata[modelName] = {
      relationFields: sortStrings(relationFields.map((field) => field.name)),
      relationScalarFields: sortStrings(relationScalarFields),
      scalarFields: sortStrings(scalarFields),
    };
  }

  return `/*
 * 此文件由 scripts/generate-tenant-model-metadata.ts 使用 Prisma 7.8 getDMMF 生成。
 * 来源：prisma/schema.prisma
 * Schema SHA-256：${schemaSha256}
 * 禁止手工修改；请运行 npm run db:metadata:generate，并提交生成结果。
 */
import type { TenantModelName } from "../tenant-query-scope";

export interface GeneratedTenantModelFieldMetadata {
  readonly relationFields: readonly string[];
  readonly relationScalarFields: readonly string[];
  readonly scalarFields: readonly string[];
}

export const TENANT_MODEL_SCHEMA_SHA256 = "${schemaSha256}";

export const GENERATED_TENANT_MODEL_METADATA = ${JSON.stringify(metadata, null, 2)} as const satisfies Readonly<
  Record<TenantModelName, GeneratedTenantModelFieldMetadata>
>;
`;
}

const rendered = await renderMetadata();
if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = await readFile(outputPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (current !== rendered) {
    throw new Error(
      "checked-in tenant model metadata is stale; run npm run db:metadata:generate",
    );
  }
  process.stdout.write("tenant model metadata is current\n");
} else {
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, rendered, "utf8");
  process.stdout.write(`generated tenant model metadata: ${outputPath}\n`);
}
