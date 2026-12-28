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

const RESTRICT_TEST_CLASSNAME = {
  message:
    "Do not assert CSS classes in dashboard tests (docs/agents/testing.md). Assert accessible roles, text, state, or attributes instead, or add a static invariant in design-system.test.ts.",
  property: "className",
} as const;

const RESTRICT_TEST_TO_HAVE_CLASS = {
  message:
    "Do not assert CSS classes with toHaveClass in dashboard tests (docs/agents/testing.md). Assert accessible roles, text, state, or attributes instead, or add a static invariant in design-system.test.ts.",
  property: "toHaveClass",
} as const;

const RESTRICT_TEST_GET_ATTRIBUTE_CLASS = {
  message:
    "Do not inspect raw class attributes in dashboard tests (docs/agents/testing.md). Assert accessible roles, text, state, or attributes instead, or add a static invariant in design-system.test.ts.",
  selector:
    "CallExpression[callee.property.name='getAttribute'][arguments.0.value='class']",
} as const;

const RESTRICT_TEST_URL_SUBSTRING_INCLUDES = {
  message:
    "Do not assert URLs with substring .includes('http://...' | 'https://...') in tests (CodeQL js/incomplete-url-substring-sanitization). Parse with new URL(...) or assert exact href/src attributes instead.",
  selector:
    "CallExpression[callee.property.name='includes'][arguments.0.value=/^https?:\\/\\//]",
} as const;

const RESTRICT_HTML_TO_TEXT_CONVERT = {
  importNames: ["convert"],
  message:
    "Use plainTextOf from @repo/core instead of html-to-text convert(), which recompiles selector options on every call.",
  name: "html-to-text",
} as const;

const RESTRICT_SET_TIMEOUT_GLOBAL = {
  message:
    "Do not use wall-clock setTimeout in tests; synchronize with Effect TestClock / Deferred / Queue or Vitest fake timers instead.",
  name: "setTimeout",
} as const;

const RESTRICT_TIMER_IMPORTS = [
  {
    importNames: ["setTimeout"],
    message:
      "Do not use wall-clock setTimeout in tests; synchronize with Effect TestClock / Deferred / Queue or Vitest fake timers instead.",
    name: "node:timers",
  },
  {
    importNames: ["setTimeout"],
    message:
      "Do not use wall-clock setTimeout in tests; synchronize with Effect TestClock / Deferred / Queue or Vitest fake timers instead.",
    name: "node:timers/promises",
  },
  {
    importNames: ["setTimeout"],
    message:
      "Do not use wall-clock setTimeout in tests; synchronize with Effect TestClock / Deferred / Queue or Vitest fake timers instead.",
    name: "timers",
  },
  {
    importNames: ["setTimeout"],
    message:
      "Do not use wall-clock setTimeout in tests; synchronize with Effect TestClock / Deferred / Queue or Vitest fake timers instead.",
    name: "timers/promises",
  },
] as const;

const RESTRICT_RAW_TURNSTILE_MOCK = {
  message:
    "Use installMockTurnstile from src/auth/test-turnstile.ts instead of mocking window.turnstile directly.",
  object: "window",
  property: "turnstile",
} as const;

const RESTRICT_MAILQUILT_API_GROUPS = {
  message:
    "Reflect MailquiltApi endpoints through packages/api/test/endpoint-matrix.ts instead of reading MailquiltApi.groups directly.",
  object: "MailquiltApi",
  property: "groups",
} as const;

const RESTRICT_DASHBOARD_UI_IMPORTS = [
  {
    importNames: ["Badge"],
    message:
      "Use QuiltStatusBlock or SquareChip from src/brand/quilt-block.tsx instead of Kumo Badge pills (docs/agents/design-decisions.md).",
    name: "@cloudflare/kumo",
  },
  {
    importNames: ["Dialog"],
    message:
      "Use ActionDialog from src/layout/action-dialog.tsx or LayerDialog instead of deprecated Kumo Dialog.",
    name: "@cloudflare/kumo",
  },
  {
    importNames: ["Code", "CodeBlock"],
    message:
      "Use styled <pre><code> or mq-inline-mono instead of deprecated Kumo Code/CodeBlock.",
    name: "@cloudflare/kumo",
  },
  {
    message:
      "Kumo bundles its own copy of Base UI; do not import @base-ui/react directly.",
    name: "@base-ui/react",
  },
] as const;

const RESTRICT_KUMO_RADIO_IMPORT = {
  importNames: ["Radio", "RadioGroup"],
  message:
    "Use CardRadioGroup, RadioGroup, or Radio from src/layout/radio.tsx instead of raw Kumo Radio (enforces left-side indicators).",
  name: "@cloudflare/kumo",
} as const;

const RESTRICT_KUMO_TABS_IMPORT = {
  importNames: ["Tabs"],
  message:
    "Use UnderlineTabs or Tabs from src/layout/tabs.tsx instead of raw Kumo Tabs.",
  name: "@cloudflare/kumo",
} as const;

const RESTRICT_KUMO_TABLE_IMPORT = {
  importNames: ["Table"],
  message:
    "Use Table from src/layout/table.tsx instead of raw Kumo Table (enforces Mailquilt table header styling).",
  name: "@cloudflare/kumo",
} as const;

const RESTRICT_KUMO_SELECT_IMPORT = {
  importNames: ["Select"],
  message:
    "Use LabeledSelect from src/audience/labeled-select.tsx instead of raw Kumo Select (enforces width bounds and label rendering).",
  name: "@cloudflare/kumo",
} as const;

const RESTRICT_DASHBOARD_WRAPPED_KUMO_IMPORTS = [
  RESTRICT_KUMO_RADIO_IMPORT,
  RESTRICT_KUMO_TABS_IMPORT,
  RESTRICT_KUMO_TABLE_IMPORT,
  RESTRICT_KUMO_SELECT_IMPORT,
] as const;

const RESTRICT_BASE_UI_PATTERNS = [
  {
    group: ["@base-ui/react/*"],
    message:
      "Kumo bundles its own copy of Base UI; do not import @base-ui/react subpaths directly.",
  },
] as const;

const RESTRICT_DASHBOARD_ICON_IMPORTS = [
  {
    message: "Import all dashboard icons from src/icons/icons.tsx (ADR 0013).",
    name: "@phosphor-icons/react",
  },
  {
    message: "Import all dashboard icons from src/icons/icons.tsx (ADR 0013).",
    name: "@hugeicons/react",
  },
  {
    message: "Import all dashboard icons from src/icons/icons.tsx (ADR 0013).",
    name: "@hugeicons/core-free-icons",
  },
] as const;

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
      files: ["packages/domain/src/**/*.ts", "packages/core/src/**/*.ts"],
      rules: {
        "max-classes-per-file": "off",
        "unicorn/throw-new-error": "off",
      },
    },
    {
      files: ["packages/*/src/**/*.ts", "apps/server/src/**/*.ts"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [RESTRICT_HTML_TO_TEXT_CONVERT],
          },
        ],
      },
    },
    {
      files: ["packages/core/src/**/*.ts"],
      rules: {
        "no-restricted-properties": [
          "error",
          {
            message:
              "Use synchronous node:crypto helpers instead of async crypto.subtle on backend hot paths.",
            object: "crypto",
            property: "subtle",
          },
        ],
      },
    },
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
      excludeFiles: [
        "apps/dashboard/src/audience/labeled-select.tsx",
        "apps/dashboard/src/icons/icons.tsx",
        "apps/dashboard/src/layout/radio.tsx",
        "apps/dashboard/src/layout/tabs.tsx",
        "apps/dashboard/src/layout/table.tsx",
      ],
      files: ["apps/dashboard/src/**/*.{ts,tsx}"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              ...RESTRICT_DASHBOARD_UI_IMPORTS,
              ...RESTRICT_DASHBOARD_WRAPPED_KUMO_IMPORTS,
              ...RESTRICT_DASHBOARD_ICON_IMPORTS,
            ],
            patterns: [...RESTRICT_BASE_UI_PATTERNS],
          },
        ],
      },
    },
    {
      files: ["apps/dashboard/src/audience/labeled-select.tsx"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              ...RESTRICT_DASHBOARD_UI_IMPORTS,
              RESTRICT_KUMO_RADIO_IMPORT,
              RESTRICT_KUMO_TABS_IMPORT,
              RESTRICT_KUMO_TABLE_IMPORT,
              ...RESTRICT_DASHBOARD_ICON_IMPORTS,
            ],
            patterns: [...RESTRICT_BASE_UI_PATTERNS],
          },
        ],
      },
    },
    {
      files: ["apps/dashboard/src/icons/icons.tsx"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              ...RESTRICT_DASHBOARD_UI_IMPORTS,
              ...RESTRICT_DASHBOARD_WRAPPED_KUMO_IMPORTS,
            ],
            patterns: [...RESTRICT_BASE_UI_PATTERNS],
          },
        ],
      },
    },
    {
      files: ["apps/dashboard/src/layout/radio.tsx"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              ...RESTRICT_DASHBOARD_UI_IMPORTS,
              RESTRICT_KUMO_TABS_IMPORT,
              RESTRICT_KUMO_TABLE_IMPORT,
              RESTRICT_KUMO_SELECT_IMPORT,
              ...RESTRICT_DASHBOARD_ICON_IMPORTS,
            ],
            patterns: [...RESTRICT_BASE_UI_PATTERNS],
          },
        ],
      },
    },
    {
      files: ["apps/dashboard/src/layout/tabs.tsx"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              ...RESTRICT_DASHBOARD_UI_IMPORTS,
              RESTRICT_KUMO_RADIO_IMPORT,
              RESTRICT_KUMO_TABLE_IMPORT,
              RESTRICT_KUMO_SELECT_IMPORT,
              ...RESTRICT_DASHBOARD_ICON_IMPORTS,
            ],
            patterns: [...RESTRICT_BASE_UI_PATTERNS],
          },
        ],
      },
    },
    {
      files: ["apps/dashboard/src/layout/table.tsx"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              ...RESTRICT_DASHBOARD_UI_IMPORTS,
              RESTRICT_KUMO_RADIO_IMPORT,
              RESTRICT_KUMO_TABS_IMPORT,
              RESTRICT_KUMO_SELECT_IMPORT,
              ...RESTRICT_DASHBOARD_ICON_IMPORTS,
            ],
            patterns: [...RESTRICT_BASE_UI_PATTERNS],
          },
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
      files: ["apps/dashboard/src/api.ts"],
      rules: {
        "no-restricted-properties": ["error", RESTRICT_PREDICATE_IS_TAGGED],
      },
    },
    {
      files: ["**/*.test.{ts,tsx}"],
      rules: {
        "no-restricted-syntax": ["error", RESTRICT_TEST_URL_SUBSTRING_INCLUDES],
      },
    },
    {
      excludeFiles: [
        "apps/dashboard/src/design-system.test.ts",
        "apps/dashboard/src/auth/turnstile-widget.test.tsx",
      ],
      files: ["apps/dashboard/src/**/*.test.{ts,tsx}"],
      rules: {
        "no-restricted-properties": [
          "error",
          RESTRICT_PREDICATE_IS_TAGGED,
          RESTRICT_TEST_CLASSNAME,
          RESTRICT_TEST_TO_HAVE_CLASS,
          RESTRICT_RAW_TURNSTILE_MOCK,
        ],
      },
    },
    {
      files: ["apps/dashboard/src/auth/turnstile-widget.test.tsx"],
      rules: {
        "no-restricted-properties": [
          "error",
          RESTRICT_PREDICATE_IS_TAGGED,
          RESTRICT_TEST_CLASSNAME,
          RESTRICT_TEST_TO_HAVE_CLASS,
        ],
      },
    },
    {
      excludeFiles: ["apps/dashboard/src/design-system.test.ts"],
      files: ["apps/dashboard/src/**/*.test.{ts,tsx}"],
      rules: {
        "no-restricted-syntax": [
          "error",
          RESTRICT_TEST_URL_SUBSTRING_INCLUDES,
          RESTRICT_TEST_GET_ATTRIBUTE_CLASS,
        ],
      },
    },
    {
      files: ["apps/dashboard/src/**/*.test.{ts,tsx}"],
      rules: {
        "no-restricted-globals": ["error", RESTRICT_SET_TIMEOUT_GLOBAL],
        "no-restricted-imports": [
          "error",
          {
            paths: [
              ...RESTRICT_DASHBOARD_UI_IMPORTS,
              ...RESTRICT_DASHBOARD_WRAPPED_KUMO_IMPORTS,
              ...RESTRICT_DASHBOARD_ICON_IMPORTS,
              ...RESTRICT_TIMER_IMPORTS,
            ],
            patterns: [...RESTRICT_BASE_UI_PATTERNS],
          },
        ],
      },
    },
    {
      files: ["packages/core/src/**/*.test.ts"],
      rules: {
        "no-restricted-globals": ["error", RESTRICT_SET_TIMEOUT_GLOBAL],
        "no-restricted-imports": [
          "error",
          {
            paths: [RESTRICT_HTML_TO_TEXT_CONVERT, ...RESTRICT_TIMER_IMPORTS],
          },
        ],
      },
    },
    {
      files: ["packages/api/src/**/*.test.ts"],
      rules: {
        "no-restricted-globals": ["error", RESTRICT_SET_TIMEOUT_GLOBAL],
        "no-restricted-imports": [
          "error",
          {
            paths: [RESTRICT_HTML_TO_TEXT_CONVERT, ...RESTRICT_TIMER_IMPORTS],
          },
        ],
      },
    },
    {
      files: ["packages/api/test/**/*.test.ts"],
      rules: {
        "no-restricted-globals": ["error", RESTRICT_SET_TIMEOUT_GLOBAL],
        "no-restricted-imports": [
          "error",
          {
            paths: [...RESTRICT_TIMER_IMPORTS],
          },
        ],
        "no-restricted-properties": ["error", RESTRICT_MAILQUILT_API_GROUPS],
      },
    },
    {
      files: ["packages/providers/test/**/*.test.ts"],
      rules: {
        "no-restricted-globals": ["error", RESTRICT_SET_TIMEOUT_GLOBAL],
        "no-restricted-imports": [
          "error",
          {
            paths: [...RESTRICT_TIMER_IMPORTS],
          },
        ],
      },
    },
  ],
};
