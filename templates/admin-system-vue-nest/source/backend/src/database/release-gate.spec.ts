import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const projectRoot = resolve(import.meta.dirname, "../../..");

describe("admin system release gate", () => {
  it("runs migration, tenant scope, seed, E2E, and build in the audited order", () => {
    const packageJson = JSON.parse(
      readFileSync(resolve(projectRoot, "package.json"), "utf8"),
    ) as { scripts: Record<string, string> };

    expect(packageJson.scripts["verify:release"]).toBe(
      "npm run db:metadata:check && npm run test:migrations && npm run test:tenant-prisma-scope && npm run test:seed && npm run test:api:e2e && npm run test:e2e && npm run build",
    );
  });

  it("keeps the root CI workflow aligned with the local release gate", () => {
    const workflow = readFileSync(
      resolve(projectRoot, ".github/workflows/admin-system-release.yml"),
      "utf8",
    );
    const metadataCheckIndex = workflow.indexOf("run: npm run db:metadata:check");
    const generateIndex = workflow.indexOf("run: npm run db:generate");
    const migrationIndex = workflow.indexOf("run: npm run test:migrations");
    const tenantScopeIndex = workflow.indexOf("run: npm run test:tenant-prisma-scope");
    const seedIndex = workflow.indexOf("run: npm run test:seed");
    const apiE2eIndex = workflow.indexOf("run: npm run test:api:e2e");
    const browserE2eIndex = workflow.indexOf("run: npm run test:e2e");
    const buildIndex = workflow.indexOf("run: npm run build");

    expect(workflow).toMatch(/timeout-minutes:\s+(?:[6-9]\d|\d{3,})/);
    expect(metadataCheckIndex).toBeGreaterThan(-1);
    expect(generateIndex).toBeGreaterThan(metadataCheckIndex);
    expect(migrationIndex).toBeGreaterThan(-1);
    expect(tenantScopeIndex).toBeGreaterThan(migrationIndex);
    expect(seedIndex).toBeGreaterThan(tenantScopeIndex);
    expect(apiE2eIndex).toBeGreaterThan(seedIndex);
    expect(browserE2eIndex).toBeGreaterThan(apiE2eIndex);
    expect(buildIndex).toBeGreaterThan(browserE2eIndex);
  });
});
