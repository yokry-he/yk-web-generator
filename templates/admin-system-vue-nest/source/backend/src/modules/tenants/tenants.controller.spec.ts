import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

describe("TenantsController permission policy", () => {
  it("requires settings permission before exposing tenant secret metadata", () => {
    const source = readFileSync(
      fileURLToPath(new URL("./tenants.controller.ts", import.meta.url)),
      "utf8",
    );

    expect(source).toMatch(
      /@RequirePermissions\("设置"\)\s+@Get\("secrets"\)/,
    );
  });
});
