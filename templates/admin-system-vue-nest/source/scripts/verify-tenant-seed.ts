import { PrismaClient } from "../backend/generated/prisma/client";
import { createPrismaAdapter } from "../backend/src/database/prisma-adapter";
import { assertExactTenantSeedOracle } from "./tenant-seed-oracle";
import {
  hashCompleteTenantSeedSnapshot,
  loadCompleteTenantSeedSnapshot,
} from "./tenant-seed-snapshot";

const prisma = new PrismaClient({ adapter: createPrismaAdapter() });
const tenantIds = ["tenant-admin-bloom", "tenant-northwind"] as const;

async function main() {
  const snapshot = await loadCompleteTenantSeedSnapshot(prisma);
  assertExactTenantSeedOracle(snapshot);

  for (const tenantId of tenantIds) {
    const counts = Object.fromEntries(
      Object.entries(snapshot)
        .filter(([model]) => !["users", "permissions", "rolePermissions"].includes(model))
        .map(([model, records]) => [
          model,
          (records as Array<Record<string, unknown>>).filter(
            (record) => record.tenantId === tenantId || record.id === tenantId,
          ).length,
        ]),
    );
    console.log(tenantId, counts);
  }

  console.log("Tenant seed snapshot hash", hashCompleteTenantSeedSnapshot(snapshot));
  console.log("Tenant seed isolation verified");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
