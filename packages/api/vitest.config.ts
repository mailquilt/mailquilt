import { availableParallelism } from "node:os";

import { defineConfig } from "vitest/config";

// WARNING: every `@repo/api` worker shares one Postgres container (`global-setup.ts`) alongside sibling Turborepo packages in CI; leaving a core for Postgres and capping workers avoids shared-Postgres saturation, and `testTimeout: 15_000` accommodates high-volume Postgres integration tests (such as 2,400-contact warm-up ramp snapshots and role-matrix suites) on 2-vCPU CI runners where the 5,000ms default flakes.
const MAX_API_WORKERS = Math.min(3, Math.max(1, availableParallelism() - 1));

export default defineConfig({
  test: {
    globalSetup: ["./test/global-setup.ts"],
    maxWorkers: MAX_API_WORKERS,
    // oxlint-disable-next-line landmines-testing/no-flake-masking -- high-volume Postgres integration tests (such as 2,400-contact warm-up ramp snapshots) exceed Vitest's 5,000ms default on 2-vCPU CI runners.
    testTimeout: 15_000,
  },
});
