import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    include: ["backend/src/**/*.e2e-spec.ts"],
    fileParallelism: false,
  },
});
