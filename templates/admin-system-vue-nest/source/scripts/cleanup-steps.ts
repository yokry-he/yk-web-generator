export interface CleanupStep {
  readonly name: string;
  readonly run: () => unknown | Promise<unknown>;
}

interface CleanupFailures {
  readonly errors: unknown[];
  readonly failedStepNames: string[];
}

async function collectCleanupFailures(steps: readonly CleanupStep[]): Promise<CleanupFailures> {
  const errors: unknown[] = [];
  const failedStepNames: string[] = [];

  for (const step of steps) {
    try {
      await step.run();
    } catch (error) {
      errors.push(error);
      failedStepNames.push(step.name);
    }
  }

  return { errors, failedStepNames };
}

/**
 * 逐项执行集成测试清理并聚合失败，确保 Nest 关闭或删数失败不会跳过残留校验和断连。
 */
export async function runCleanupSteps(steps: readonly CleanupStep[]): Promise<void> {
  const { errors, failedStepNames } = await collectCleanupFailures(steps);

  if (errors.length > 0) {
    throw new AggregateError(
      errors,
      `租户 Prisma 集成测试清理失败：${failedStepNames.join(", ")}`,
    );
  }
}

/**
 * 显式保存主流程错误后执行全部清理。主流程和清理同时失败时，主错误始终位于
 * AggregateError.errors 首位并作为 cause，避免 finally 抛错覆盖真正的隔离失败。
 */
export async function runWithCleanup<Result>(
  run: () => Result | Promise<Result>,
  steps: readonly CleanupStep[],
): Promise<Result> {
  let primaryError: unknown;
  let primaryFailed = false;
  let result: Result | undefined;

  try {
    result = await run();
  } catch (error) {
    primaryFailed = true;
    primaryError = error;
  }

  const { errors: cleanupErrors, failedStepNames } = await collectCleanupFailures(steps);
  if (primaryFailed) {
    if (cleanupErrors.length > 0) {
      throw new AggregateError(
        [primaryError, ...cleanupErrors],
        `租户 Prisma 集成测试失败，且清理步骤失败：${failedStepNames.join(", ")}`,
        { cause: primaryError },
      );
    }
    throw primaryError;
  }
  if (cleanupErrors.length > 0) {
    throw new AggregateError(
      cleanupErrors,
      `租户 Prisma 集成测试清理失败：${failedStepNames.join(", ")}`,
    );
  }

  return result as Result;
}
