import { availableParallelism } from "node:os";

import { defineConfig } from "vitest/config";

// WARNING: every `@repo/api` worker shares one Postgres container (`global-setup.ts`) alongside sibling Turborepo packages in CI; leaving a core for Postgres and capping workers avoids shared-Postgres saturation that pushes 2,000-recipient and role-matrix tests over the 5,000ms timeout.
const MAX_API_WORKERS = Math.min(3, Math.max(1, availableParallelism() - 1));

export default defineConfig({
  test: {
    globalSetup: ["./test/global-setup.ts"],
    maxWorkers: MAX_API_WORKERS,
  },
});
