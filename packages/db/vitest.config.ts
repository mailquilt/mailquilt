import { availableParallelism } from "node:os";

import { defineConfig } from "vitest/config";

// WARNING: `@repo/db` suites (`locking-and-consistency`, `migrate`) talk to Testcontainers Postgres alongside sibling Turborepo tasks in CI; capping workers avoids shared-Postgres saturation that pushes tests over 5,000ms.
const MAX_DB_WORKERS = Math.min(3, Math.max(1, availableParallelism() - 1));

const skipDbGlobalSetup = process.env.MAILQUILT_SKIP_DB_GLOBAL_SETUP === "1";

export default defineConfig({
  test: {
    globalSetup: skipDbGlobalSetup ? [] : ["./test/global-setup.ts"],
    maxWorkers: MAX_DB_WORKERS,
  },
});
