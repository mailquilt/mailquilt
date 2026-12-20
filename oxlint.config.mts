import antiSlop from "ultracite/oxlint/anti-slop";
import astro from "ultracite/oxlint/astro";
import core from "ultracite/oxlint/core";
import landmines from "ultracite/oxlint/landmines";
import playwright from "ultracite/oxlint/playwright";
import react from "ultracite/oxlint/react";
import shadcn from "ultracite/oxlint/shadcn";
import tanstack from "ultracite/oxlint/tanstack";
import vitest from "ultracite/oxlint/vitest";

const coreForBunLint = {
  ...core,
  plugins: (core.plugins ?? []).filter((plugin) => plugin !== "jsdoc"),
  rules: Object.fromEntries(
    Object.entries(core.rules ?? {}).filter(
      ([rule]) => !rule.startsWith("jsdoc/")
    )
  ),
};

const RESTRICT_PREDICATE_IS_TAGGED = {
  message:
    "Use matchApiError or isApiErrorTag from api-errors.ts instead of hand-rolling Predicate.isTagged error checks in dashboard components.",
  object: "Predicate",
  property: "isTagged",
} as const;

const RESTRICT_SET_QUERY_DATA = {
  message:
    "Use updateQueryData from api.ts instead of calling setQueryData directly, so in-flight refetches are cancelled first.",
  property: "setQueryData",
} as const;

export default {
  env: core.env,
  extends: [
    coreForBunLint,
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
      excludeFiles: [
        "apps/dashboard/src/api.ts",
        "apps/dashboard/src/api-errors.ts",
        "apps/dashboard/src/**/*.test.{ts,tsx}",
      ],
      files: ["apps/dashboard/src/**/*.{ts,tsx}"],
      rules: {
        "no-restricted-properties": [
          "error",
          RESTRICT_PREDICATE_IS_TAGGED,
          RESTRICT_SET_QUERY_DATA,
        ],
      },
    },
    {
      files: ["apps/dashboard/src/api-errors.ts"],
      rules: {
        "no-restricted-properties": ["error", RESTRICT_SET_QUERY_DATA],
      },
    },
    {
      files: [
        "apps/dashboard/src/api.ts",
        "apps/dashboard/src/**/*.test.{ts,tsx}",
      ],
      rules: {
        "no-restricted-properties": ["error", RESTRICT_PREDICATE_IS_TAGGED],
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
};
