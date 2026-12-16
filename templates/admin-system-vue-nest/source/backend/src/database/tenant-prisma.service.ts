import type { TenantContext } from "../common/tenant/tenant-context";
import type { PrismaClient } from "../../generated/prisma/client";
import { PrismaService } from "./prisma.service";
import { GENERATED_TENANT_MODEL_METADATA } from "./generated/tenant-model-metadata";
import {
  TENANT_DELEGATE_KEYS,
  TENANT_MODELS,
  TENANT_OPERATIONS,
  assertTenantScalarRead,
  scopeTenantOperation,
  type TenantDelegateKey,
  type TenantModelMetadataMap,
  type TenantModelName,
  type TenantOperation,
} from "./tenant-query-scope";

type TenantDelegateFacade<Key extends TenantDelegateKey> = Readonly<
  Pick<PrismaClient[Key], Extract<TenantOperation, keyof PrismaClient[Key]>>
>;

export type TenantPrismaClient = Readonly<{
  [Key in TenantDelegateKey]: TenantDelegateFacade<Key>;
}>;

interface RuntimeField {
  readonly kind: string;
  readonly name: string;
}

interface RuntimeDataModel {
  readonly models: Record<string, { readonly fields: readonly RuntimeField[] }>;
}

type PrismaWithRuntimeDataModel = PrismaService & { readonly _runtimeDataModel: RuntimeDataModel };

function sortedFields(fields: ReadonlySet<string>): string[] {
  return [...fields].sort((left, right) => left.localeCompare(right, "en"));
}

function assertRuntimeFieldsMatchGenerated(
  model: TenantModelName,
  fieldKind: "relationFields" | "scalarFields",
  runtimeFields: ReadonlySet<string>,
  generatedFields: readonly string[],
): void {
  const actual = sortedFields(runtimeFields);
  if (
    actual.length !== generatedFields.length ||
    actual.some((field, index) => field !== generatedFields[index])
  ) {
    throw new Error(
      `TenantPrismaService 租户模型 ${model} 的 runtime ${fieldKind} 与生成 metadata 不一致`,
    );
  }
}

function buildTenantModelMetadata(prisma: PrismaService): TenantModelMetadataMap {
  // relationFromFields 在生成阶段由 Prisma 7.8 getDMMF 结构化提取；启动阶段只把入库
  // metadata 与当前 runtime model/field kind 双向核对，不读取 Prisma 内部 schema 字符串。
  const runtimeDataModel = (prisma as PrismaWithRuntimeDataModel)._runtimeDataModel;
  if (!runtimeDataModel?.models) {
    throw new Error("TenantPrismaService 无法读取 Prisma runtime data model");
  }

  const generatedModelNames = Object.keys(GENERATED_TENANT_MODEL_METADATA).sort();
  const tenantModelNames = [...TENANT_MODELS].sort();
  if (
    generatedModelNames.length !== tenantModelNames.length ||
    generatedModelNames.some((model, index) => model !== tenantModelNames[index])
  ) {
    throw new Error("TenantPrismaService 生成 metadata 的租户模型清单不完整");
  }

  const metadataEntries: Array<[TenantModelName, TenantModelMetadataMap[TenantModelName]]> = [];
  for (const model of TENANT_MODELS) {
    const fields = runtimeDataModel.models[model]?.fields;
    if (!fields) {
      throw new Error(`TenantPrismaService 缺少租户模型 ${model} 的 runtime metadata`);
    }
    if (fields.length === 0) {
      throw new Error(`TenantPrismaService 租户模型 ${model} 的 runtime fields 不能为空`);
    }

    const relationFields = new Set<string>();
    const scalarFields = new Set<string>();
    for (const field of fields) {
      if (field.kind === "object") {
        relationFields.add(field.name);
      } else if (field.kind === "scalar" || field.kind === "enum") {
        scalarFields.add(field.name);
      } else {
        throw new Error(
          `TenantPrismaService 租户模型 ${model} 的字段 ${field.name} 使用未知 runtime kind ${field.kind}`,
        );
      }
    }
    if (!scalarFields.has("tenantId")) {
      throw new Error(
        `TenantPrismaService 租户模型 ${model} 的 runtime metadata 缺少 scalar tenantId`,
      );
    }
    if (relationFields.size + scalarFields.size !== fields.length) {
      throw new Error(`TenantPrismaService 租户模型 ${model} 的 runtime fields 包含重复字段`);
    }

    const generated = GENERATED_TENANT_MODEL_METADATA[model];
    assertRuntimeFieldsMatchGenerated(model, "relationFields", relationFields, generated.relationFields);
    assertRuntimeFieldsMatchGenerated(model, "scalarFields", scalarFields, generated.scalarFields);
    for (const relationScalarField of generated.relationScalarFields) {
      if (!scalarFields.has(relationScalarField)) {
        throw new Error(
          `TenantPrismaService 租户模型 ${model} 的生成 relationScalarFields 引用未知 scalar 字段 ${relationScalarField}`,
        );
      }
    }
    const relationScalarFields = new Set(generated.relationScalarFields);
    metadataEntries.push([model, { relationFields, relationScalarFields, scalarFields }]);
  }
  return Object.freeze(Object.fromEntries(metadataEntries)) as TenantModelMetadataMap;
}

function createDelegateFacade(delegate: Record<string, unknown>, key: TenantDelegateKey): object {
  const facade = Object.create(null) as Record<string, unknown>;

  for (const operation of TENANT_OPERATIONS) {
    const method = delegate[operation];
    if (typeof method !== "function") {
      throw new Error(`Prisma delegate ${key} 缺少已审计操作 ${operation}`);
    }
    Object.defineProperty(facade, operation, {
      enumerable: true,
      value: (...args: unknown[]) => Reflect.apply(method, delegate, args),
    });
  }

  return Object.freeze(facade);
}

function createTenantFacade(client: object): TenantPrismaClient {
  const source = client as Record<TenantDelegateKey, Record<string, unknown>>;
  const facade = Object.create(null) as Record<TenantDelegateKey, object>;

  for (const key of TENANT_DELEGATE_KEYS) {
    Object.defineProperty(facade, key, {
      enumerable: true,
      value: createDelegateFacade(source[key], key),
    });
  }

  return Object.freeze(facade) as TenantPrismaClient;
}

export class TenantPrismaService {
  private readonly modelMetadata: TenantModelMetadataMap;

  constructor(private readonly prisma: PrismaService) {
    this.modelMetadata = buildTenantModelMetadata(prisma);
  }

  /**
   * 返回只允许已审计模型操作的租户客户端。
   *
   * 返回值不是 Prisma Client 或其 Proxy，而是新建的冻结白名单对象；每个 delegate 也只
   * 包含已审计操作的包装函数，因此 `$parent`、内部请求方法、raw SQL 和控制面模型均不可达。
   * 当前 facade 会创建 19 x 15 个包装函数；调用方必须在单个请求内最多调用一次。
   * Task 6 的 request-scoped provider 负责该生命周期，这里不按 tenantId 建立无界全局缓存。
   */
  forTenant(context: TenantContext): TenantPrismaClient {
    const tenantId = context.tenantId?.trim();
    if (!tenantId) {
      throw new Error("TenantPrismaService tenantId 不能为空");
    }

    const client = this.prisma.$extends({
      name: `tenant-${tenantId}`,
      query: {
        $allModels: {
          $allOperations: async ({ model, operation, args, query }) => {
            const modelName = String(model);
            if (!model || !TENANT_MODELS.has(modelName as TenantModelName)) {
              throw new Error(`TenantPrismaClient 禁止访问非租户数据模型 ${modelName}`);
            }
            const tenantModelName = modelName as TenantModelName;
            assertTenantScalarRead(
              tenantModelName,
              args as Record<string, unknown>,
              this.modelMetadata[tenantModelName],
            );
            const scopedArgs = scopeTenantOperation(
              tenantModelName,
              String(operation),
              args as Record<string, unknown>,
              tenantId,
              this.modelMetadata,
            );
            return query(scopedArgs as typeof args);
          },
        },
      },
    });

    return createTenantFacade(client);
  }
}
