import { rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

await Promise.all([
  rm(path.join(rootDir, "dist"), { recursive: true, force: true }),
  rm(path.join(rootDir, "release"), { recursive: true, force: true }),
  rm(path.join(rootDir, ".tmp-build-test"), { recursive: true, force: true }),
]);

console.log("Cleaned dist, release and temporary build artifacts.");
