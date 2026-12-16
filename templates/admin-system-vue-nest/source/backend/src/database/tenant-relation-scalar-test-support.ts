import { GENERATED_TENANT_MODEL_METADATA } from "./generated/tenant-model-metadata";

export function generatedRelationScalarAttackKeys(): string[] {
  return Object.entries(GENERATED_TENANT_MODEL_METADATA)
    .flatMap(([model, metadata]) =>
      metadata.relationScalarFields
        .filter((field) => field !== "tenantId")
        .map((field) => `${model}.${field}`),
    )
    .sort();
}

/** 测试矩阵必须逐项覆盖 DMMF 中所有可绕过 relation envelope 的非租户外键。 */
export function assertRelationScalarAttackCoverage(coveredKeys: readonly string[]): void {
  const expected = generatedRelationScalarAttackKeys();
  const covered = [...coveredKeys].sort();
  if (
    covered.length !== expected.length ||
    covered.some((key, index) => key !== expected[index])
  ) {
    throw new Error(
      `unchecked relation scalar attack matrix drifted: expected ${expected.join(", ")}; received ${covered.join(", ")}`,
    );
  }
}
