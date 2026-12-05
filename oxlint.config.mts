import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";
import astro from "ultracite/oxlint/astro";
import core from "ultracite/oxlint/core";
import landmines from "ultracite/oxlint/landmines";
import playwright from "ultracite/oxlint/playwright";
import react from "ultracite/oxlint/react";
import shadcn from "ultracite/oxlint/shadcn";
import tanstack from "ultracite/oxlint/tanstack";
import vitest from "ultracite/oxlint/vitest";

export default defineConfig({
  env: core.env,
  extends: [
    core,
    react,
    tanstack,
    astro,
    vitest,
    playwright,
    shadcn,
    landmines,
    antiSlop,
  ],
  ignorePatterns: [...(core.ignorePatterns ?? []), ".agents/**", ".claude/**"],
  jsPlugins: [...shadcn.jsPlugins, ...landmines.jsPlugins],
  overrides: [
    {
      files: ["packages/api/src/**/*.ts"],
      rules: {
        "no-restricted-properties": [
          "error",
          {
            message:
              "Do not use HttpServerResponse.jsonUnsafe in API handlers; define a typed Schema.TaggedError in @repo/domain and @repo/contract instead.",
            object: "HttpServerResponse",
            property: "jsonUnsafe",
          },
        ],
      },
    },
    {
      excludeFiles: ["apps/dashboard/src/api-errors.ts"],
      files: ["apps/dashboard/src/**/*.{ts,tsx}"],
      rules: {
        "no-restricted-properties": [
          "error",
          {
            message:
              "Use matchApiError or isApiErrorTag from api-errors.ts instead of hand-rolling Predicate.isTagged error checks in dashboard components.",
            object: "Predicate",
            property: "isTagged",
          },
        ],
      },
    },
    {
      files: ["packages/api/test/**/*.test.ts"],
      rules: {
        "no-restricted-globals": [
          "error",
          {
            message:
              "Do not use wall-clock setTimeout in API tests; synchronize forked fibers with Effect Deferred/Queue and TestClock instead.",
            name: "setTimeout",
          },
        ],
        "no-restricted-imports": [
          "error",
          {
            paths: [
              {
                importNames: ["setTimeout"],
                message:
                  "Do not use wall-clock setTimeout in API tests; synchronize forked fibers with Effect Deferred/Queue and TestClock instead.",
                name: "node:timers",
              },
              {
                importNames: ["setTimeout"],
                message:
                  "Do not use wall-clock setTimeout in API tests; synchronize forked fibers with Effect Deferred/Queue and TestClock instead.",
                name: "node:timers/promises",
              },
              {
                importNames: ["setTimeout"],
                message:
                  "Do not use wall-clock setTimeout in API tests; synchronize forked fibers with Effect Deferred/Queue and TestClock instead.",
                name: "timers",
              },
              {
                importNames: ["setTimeout"],
                message:
                  "Do not use wall-clock setTimeout in API tests; synchronize forked fibers with Effect Deferred/Queue and TestClock instead.",
                name: "timers/promises",
              },
            ],
          },
        ],
      },
    },
  ],
});
