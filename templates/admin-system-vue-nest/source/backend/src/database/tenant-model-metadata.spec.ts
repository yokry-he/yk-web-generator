import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { mkdtempSync, copyFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import prismaInternals from "@prisma/internals";
import { describe, expect, it } from "vitest";
import { GENERATED_TENANT_MODEL_METADATA } from "./generated/tenant-model-metadata";
import { TENANT_MODELS } from "./tenant-query-scope";

const projectRoot = resolve(import.meta.dirname, "../../..");
const { getDMMF } = prismaInternals;

describe("generated tenant model metadata", () => {
  it("fails the contract gate when checked-in metadata drifts from Prisma DMMF", () => {
    const result = spawnSync("npm", ["run", "db:metadata:check"], {
      cwd: projectRoot,
      encoding: "utf8",
      env: process.env,
    });

    expect(`${result.stdout}${result.stderr}`).toContain("tenant model metadata is current");
    expect(result.status).toBe(0);
  });

  it("runs the metadata generator as part of db:generate", () => {
    const packageJson = JSON.parse(
      readFileSync(resolve(projectRoot, "package.json"), "utf8"),
    ) as { scripts: Record<string, string> };

    expect(packageJson.scripts["db:generate"]).toContain("db:metadata:generate");
    expect(packageJson.scripts["test:api"]).toContain("db:metadata:check");

    const integrationRunner = readFileSync(
      resolve(projectRoot, "scripts/run-tenant-prisma-scope.mjs"),
      "utf8",
    );
    expect(integrationRunner).toContain('["run", "db:generate"]');
  });

  it("keeps the generated tenant metadata path eligible for source control", () => {
    const metadataPath = "backend/src/database/generated/tenant-model-metadata.ts";
    const repo = mkdtempSync(resolve(tmpdir(), "admin-gitignore-"));
    try {
      expect(spawnSync("git", ["init", "--quiet"], { cwd: repo }).status).toBe(0);
      copyFileSync(resolve(projectRoot, ".gitignore"), resolve(repo, ".gitignore"));
      expect(spawnSync("git", ["check-ignore", metadataPath], { cwd: repo }).status).toBe(1);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("matches every tenant relationFromFields entry from Prisma DMMF", async () => {
    const schema = readFileSync(resolve(projectRoot, "prisma/schema.prisma"), "utf8");
    const dmmf = await getDMMF({ datamodel: schema });
    const models = new Map(dmmf.datamodel.models.map((model) => [model.name, model]));

    expect(Object.keys(GENERATED_TENANT_MODEL_METADATA).sort()).toEqual(
      [...TENANT_MODELS].sort(),
    );
    for (const modelName of TENANT_MODELS) {
      const model = models.get(modelName);
      expect(model, `${modelName} must exist in Prisma DMMF`).toBeDefined();
      const expectedRelationScalarFields = [
        ...new Set(
          model!.fields
            .filter((field) => field.kind === "object")
            .flatMap((field) => field.relationFromFields),
        ),
      ].sort();

      expect(GENERATED_TENANT_MODEL_METADATA[modelName].relationScalarFields).toEqual(
        expectedRelationScalarFields,
      );
    }
  });

  it("does not parse Prisma inlineSchema in TenantPrismaService", () => {
    const serviceSource = readFileSync(
      resolve(projectRoot, "backend/src/database/tenant-prisma.service.ts"),
      "utf8",
    );

    expect(serviceSource).not.toContain("inlineSchema");
    expect(serviceSource).not.toContain("escapeRegExp");
  });
});
