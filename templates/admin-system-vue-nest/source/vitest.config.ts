import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    include: ["backend/src/**/*.spec.ts", "src/**/*.spec.ts"],
  },
});
