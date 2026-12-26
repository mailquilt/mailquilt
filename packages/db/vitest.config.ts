import { availableParallelism } from "node:os";

import { defineConfig } from "vitest/config";

// WARNING: `@repo/db` suites (`locking-and-consistency`, `migrate`) talk to Testcontainers Postgres alongside sibling Turborepo tasks in CI; capping workers avoids shared-Postgres saturation, and `testTimeout: 15_000` accommodates running all 100+ Drizzle migrations from scratch on 2-vCPU CI runners where the 5,000ms default flakes.
const MAX_DB_WORKERS = Math.min(3, Math.max(1, availableParallelism() - 1));

const skipDbGlobalSetup = process.env.MAILQUILT_SKIP_DB_GLOBAL_SETUP === "1";

export default defineConfig({
  test: {
    globalSetup: skipDbGlobalSetup ? [] : ["./test/global-setup.ts"],
    maxWorkers: MAX_DB_WORKERS,
    // oxlint-disable-next-line landmines-testing/no-flake-masking -- running all 100+ Drizzle migrations from scratch against Testcontainers Postgres exceeds Vitest's 5,000ms default on 2-vCPU CI runners.
    testTimeout: 15_000,
  },
});
