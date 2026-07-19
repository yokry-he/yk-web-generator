import { describe, expect, it, vi } from "vitest";

import { createEnsureLoader } from "./ensureLoader";

describe("createEnsureLoader", () => {
  it("shares one in-flight load across concurrent callers", async () => {
    let release!: () => void;
    const load = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    const ensureLoaded = createEnsureLoader(load);

    const first = ensureLoaded();
    const second = ensureLoaded();
    expect(load).toHaveBeenCalledTimes(1);

    release();
    await Promise.all([first, second]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("skips reloading once the domain has loaded", async () => {
    const load = vi.fn(async () => undefined);
    const ensureLoaded = createEnsureLoader(load);

    await ensureLoaded();
    await ensureLoaded();

    expect(load).toHaveBeenCalledTimes(1);
  });

  it("retries on the next call after a failed load", async () => {
    const load = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(undefined);
    const ensureLoaded = createEnsureLoader(load);

    await expect(ensureLoaded()).rejects.toThrow("boom");
    await expect(ensureLoaded()).resolves.toBeUndefined();

    expect(load).toHaveBeenCalledTimes(2);
  });
});
