import { describe, expect, it, vi } from "vitest";
import { runCleanupSteps, runWithCleanup } from "../../../scripts/cleanup-steps";

describe("tenant Prisma integration cleanup", () => {
  it("runs every cleanup step and aggregates failures without skipping later verification", async () => {
    const calls: string[] = [];
    const closeError = new Error("app close failed");
    const cleanupError = new Error("row cleanup failed");
    const verify = vi.fn(async () => calls.push("verify"));
    const disconnect = vi.fn(async () => calls.push("disconnect"));

    const result = runCleanupSteps([
      { name: "app.close", run: async () => { calls.push("close"); throw closeError; } },
      { name: "data cleanup", run: async () => { calls.push("cleanup"); throw cleanupError; } },
      { name: "zero residue verification", run: verify },
      { name: "prisma disconnect", run: disconnect },
    ]);

    await expect(result).rejects.toMatchObject({
      errors: [closeError, cleanupError],
      message: "租户 Prisma 集成测试清理失败：app.close, data cleanup",
    });
    expect(calls).toEqual(["close", "cleanup", "verify", "disconnect"]);
    expect(verify).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("keeps the primary error first when the test and multiple cleanup steps fail", async () => {
    const calls: string[] = [];
    const primaryError = new Error("tenant assertion failed");
    const closeError = new Error("app close failed");
    const cleanupError = new Error("row cleanup failed");

    const result = runWithCleanup(
      async () => {
        calls.push("test");
        throw primaryError;
      },
      [
        {
          name: "app.close",
          run: async () => {
            calls.push("close");
            throw closeError;
          },
        },
        {
          name: "data cleanup",
          run: async () => {
            calls.push("cleanup");
            throw cleanupError;
          },
        },
        { name: "zero residue verification", run: async () => { calls.push("verify"); } },
        { name: "prisma disconnect", run: async () => { calls.push("disconnect"); } },
      ],
    );

    await expect(result).rejects.toMatchObject({
      cause: primaryError,
      errors: [primaryError, closeError, cleanupError],
      message: "租户 Prisma 集成测试失败，且清理步骤失败：app.close, data cleanup",
    });
    expect(calls).toEqual(["test", "close", "cleanup", "verify", "disconnect"]);
  });

  it("rethrows the original primary error when cleanup succeeds", async () => {
    const primaryError = new Error("tenant assertion failed");

    await expect(
      runWithCleanup(
        async () => {
          throw primaryError;
        },
        [{ name: "cleanup", run: async () => undefined }],
      ),
    ).rejects.toBe(primaryError);
  });

  it("throws only the cleanup aggregate when the primary operation succeeds", async () => {
    const cleanupError = new Error("cleanup failed");

    await expect(
      runWithCleanup(async () => "ok", [
        {
          name: "cleanup",
          run: async () => {
            throw cleanupError;
          },
        },
      ]),
    ).rejects.toMatchObject({
      errors: [cleanupError],
      message: "租户 Prisma 集成测试清理失败：cleanup",
    });
  });
});
