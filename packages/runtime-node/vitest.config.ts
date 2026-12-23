import { availableParallelism } from "node:os";

import { defineConfig } from "vitest/config";

// WARNING: `@repo/runtime-node` queue tests run against Postgres alongside sibling Turborepo tasks in CI; capping workers avoids shared-Postgres saturation that pushes tests over 5,000ms.
const MAX_RUNTIME_WORKERS = Math.min(
  3,
  Math.max(1, availableParallelism() - 1)
);

export default defineConfig({
  test: {
    globalSetup: ["../db/test/global-setup.ts"],
    maxWorkers: MAX_RUNTIME_WORKERS,
  },
});
