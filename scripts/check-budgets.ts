import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

const DASHBOARD_CLIENT_DIR = path.join(
  REPO_ROOT,
  "apps",
  "dashboard",
  "dist",
  "client"
);

const DASHBOARD_ASSETS_DIR = path.join(DASHBOARD_CLIENT_DIR, "assets");
const DASHBOARD_INDEX_HTML = path.join(DASHBOARD_CLIENT_DIR, "index.html");
const PUBLIC_PAGES_CSS = path.join(DASHBOARD_CLIENT_DIR, "public-pages.css");

const SERVER_BUNDLE = path.join(
  REPO_ROOT,
  "apps",
  "server",
  "dist",
  "main.mjs"
);

const E2E_SMOKE_TEST = path.join(REPO_ROOT, "e2e", "smoke.test.ts");

const MAX_PUBLIC_PAGES_CSS_BYTES = 32_768;
const MAX_DASHBOARD_MODULEPRELOADS = 28;
const MAX_SERVER_BUNDLE_BYTES = 7.5 * 1024 * 1024;
const MAX_E2E_SMOKE_TEST_LINES = 300;
const MAX_TEST_FILE_LINES = 1200;
const PRECOMPRESS_CHECK_MIN_BYTES = 4096;
const PRECOMPRESS_CHECK_EXTENSIONS = new Set([".js", ".css"]);
const MODULEPRELOAD_PATTERN = /rel="modulepreload"/gu;
const TEST_FILE_PATTERN = /\.test\.tsx?$/u;
const TEST_ROOT_DIRS = ["apps", "packages", "e2e"] as const;
const SKIP_DIRS = new Set(["node_modules", "dist", ".turbo", ".astro"]);

const LEGACY_TEST_FILE_LINE_LIMITS = new Map<string, number>(
  Object.entries({
    "apps/dashboard/src/audience/contacts/contact-detail-page.test.tsx": 1446,
    "apps/dashboard/src/audience/contacts/contacts-page.test.tsx": 1227,
    "apps/dashboard/src/audience/imports/contact-import-page.test.tsx": 2341,
    "apps/dashboard/src/automations/automation-builder.test.tsx": 3358,
    "apps/dashboard/src/billing/organization-billing-tab.test.tsx": 2317,
    "apps/dashboard/src/campaigns/campaign-form-pages.test.tsx": 1978,
    "apps/dashboard/src/campaigns/campaign-page.test.tsx": 2122,
    "apps/dashboard/src/domains/domains-pages.test.tsx": 1923,
    "apps/dashboard/src/home/home-overview.test.tsx": 1306,
    "apps/dashboard/src/home/setup-steps.test.tsx": 1561,
    "apps/dashboard/src/instance/instance-settings-page.test.tsx": 1441,
    "apps/dashboard/src/organizations/organization-settings-tabs.test.tsx": 1807,
    "apps/dashboard/src/organizations/organization-switcher.test.tsx": 1717,
    "apps/dashboard/src/organizations/tracking-domain-page.test.tsx": 1517,
    "apps/dashboard/src/providers/bounces-page.test.tsx": 1641,
    "apps/dashboard/src/providers/connection-pages.test.tsx": 2052,
    "apps/dashboard/src/providers/provider-onboarding.test.tsx": 2258,
    "apps/dashboard/src/providers/providers-page.test.tsx": 1625,
    "apps/dashboard/src/templates/templates-page.test.tsx": 2080,
    "apps/server/src/server.test.ts": 2156,
    "packages/api/test/auth-hardening.test.ts": 1557,
    "packages/api/test/auth.test.ts": 3344,
    "packages/api/test/automations.test.ts": 3406,
    "packages/api/test/billing-usage.test.ts": 1477,
    "packages/api/test/billing.test.ts": 2775,
    "packages/api/test/campaigns.test.ts": 3303,
    "packages/api/test/hosted-mode.test.ts": 1604,
    "packages/api/test/members-and-invitations.test.ts": 1703,
    "packages/api/test/organization-isolation.test.ts": 2924,
    "packages/api/test/provider-connections.test.ts": 1252,
    "packages/api/test/provider-metrics-matrix.test.ts": 1577,
    "packages/api/test/segments.test.ts": 1388,
    "packages/api/test/smtp-bounce-mailbox.test.ts": 1867,
    "packages/api/test/smtp-sync-bounces.test.ts": 1364,
    "packages/api/test/smtp-webhook.test.ts": 1287,
    "packages/api/test/tracking.test.ts": 1479,
    "packages/api/test/transactional.test.ts": 1287,
    "packages/core/src/campaigns/campaigns.test.ts": 1800,
    "packages/core/src/delivery/tracking.test.ts": 1249,
    "packages/db/test/coalesced-counters.test.ts": 1470,
    "packages/db/test/contact-imports.test.ts": 1470,
    "packages/db/test/locking-and-consistency.test.ts": 2676,
    "packages/db/test/migrate.test.ts": 2153,
    "packages/db/test/operational-retention-and-optimizations.test.ts": 1228,
    "packages/db/test/paging-segments-and-snapshots.test.ts": 1449,
    "packages/providers/test/imap.test.ts": 1505,
    "packages/providers/test/ses.test.ts": 1844,
    "packages/providers/test/smtp.test.ts": 1908,
    "packages/runtime-node/test/queue.test.ts": 3236,
    "packages/runtime-node/test/redis.test.ts": 2092,
  })
);

interface BudgetResult {
  readonly actual: string;
  readonly limit: string;
  readonly name: string;
  readonly ok: boolean;
}

const formatKiB = (bytes: number) => `${(bytes / 1024).toFixed(1)} KiB`;

const formatMiB = (bytes: number) =>
  `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;

const collectPrecompressionGaps = (dir: string) => {
  const missing: string[] = [];
  let checked = 0;

  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);

      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }

      if (!entry.isFile()) {
        continue;
      }

      const ext = path.extname(entry.name).toLowerCase();

      if (!PRECOMPRESS_CHECK_EXTENSIONS.has(ext)) {
        continue;
      }

      const rawSize = statSync(fullPath).size;

      if (rawSize < PRECOMPRESS_CHECK_MIN_BYTES) {
        continue;
      }

      checked += 1;
      const rel = path.relative(DASHBOARD_CLIENT_DIR, fullPath);

      if (!existsSync(`${fullPath}.br`)) {
        missing.push(`${rel}.br`);
      }

      if (!existsSync(`${fullPath}.gz`)) {
        missing.push(`${rel}.gz`);
      }
    }
  };

  walk(dir);

  return { checked, missing };
};

const countLines = (filePath: string) => {
  const content = readFileSync(filePath, "utf-8");

  if (content.length === 0) {
    return 0;
  }

  let lines = 1;

  for (const ch of content) {
    if (ch === "\n") {
      lines += 1;
    }
  }

  return content.endsWith("\n") ? lines - 1 : lines;
};

const collectOversizedTestFiles = () => {
  const violations: string[] = [];
  let checked = 0;

  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) {
          walk(path.join(current, entry.name));
        }

        continue;
      }

      if (!entry.isFile() || !TEST_FILE_PATTERN.test(entry.name)) {
        continue;
      }

      const fullPath = path.join(current, entry.name);
      const rel = path.relative(REPO_ROOT, fullPath).replaceAll("\\", "/");
      const lines = countLines(fullPath);

      const limit =
        LEGACY_TEST_FILE_LINE_LIMITS.get(rel) ?? MAX_TEST_FILE_LINES;

      checked += 1;

      if (lines > limit) {
        violations.push(`${rel} (${lines} > ${limit})`);
      }
    }
  };

  for (const root of TEST_ROOT_DIRS) {
    const dir = path.join(REPO_ROOT, root);

    if (existsSync(dir)) {
      walk(dir);
    }
  }

  return { checked, violations };
};

const run = () => {
  const requireServer = process.argv.includes("--require-server");
  const results: BudgetResult[] = [];

  if (!existsSync(DASHBOARD_INDEX_HTML) || !existsSync(PUBLIC_PAGES_CSS)) {
    throw new Error(
      "Missing built dashboard assets. Run `bun --filter dashboard build` first."
    );
  }

  const publicCssBytes = statSync(PUBLIC_PAGES_CSS).size;

  results.push({
    actual: `${publicCssBytes} B (${formatKiB(publicCssBytes)})`,
    limit: `<= ${MAX_PUBLIC_PAGES_CSS_BYTES} B (${formatKiB(MAX_PUBLIC_PAGES_CSS_BYTES)})`,
    name: "public-pages.css raw size",
    ok: publicCssBytes > 0 && publicCssBytes <= MAX_PUBLIC_PAGES_CSS_BYTES,
  });

  const indexHtml = readFileSync(DASHBOARD_INDEX_HTML, "utf-8");

  const preloadCount = (indexHtml.match(MODULEPRELOAD_PATTERN) ?? []).length;

  results.push({
    actual: String(preloadCount),
    limit: `<= ${MAX_DASHBOARD_MODULEPRELOADS}`,
    name: "dashboard index.html modulepreloads",
    ok: preloadCount > 0 && preloadCount <= MAX_DASHBOARD_MODULEPRELOADS,
  });

  const precompress = collectPrecompressionGaps(DASHBOARD_ASSETS_DIR);

  results.push({
    actual:
      precompress.missing.length === 0
        ? `${precompress.checked} assets verified`
        : `${precompress.missing.length} missing (${precompress.missing.slice(0, 5).join(", ")})`,
    limit: "all >=4 KiB .js/.css assets have .br and .gz",
    name: "dashboard precompressed sidecars",
    ok: precompress.checked > 0 && precompress.missing.length === 0,
  });

  if (existsSync(SERVER_BUNDLE)) {
    const serverBytes = statSync(SERVER_BUNDLE).size;

    results.push({
      actual: `${serverBytes} B (${formatMiB(serverBytes)})`,
      limit: `<= ${MAX_SERVER_BUNDLE_BYTES} B (${formatMiB(MAX_SERVER_BUNDLE_BYTES)})`,
      name: "server dist/main.mjs size",
      ok: serverBytes > 0 && serverBytes <= MAX_SERVER_BUNDLE_BYTES,
    });
  } else if (requireServer) {
    throw new Error(
      "Missing built server bundle. Run `bun --filter server build` first."
    );
  }

  const smokeLines = countLines(E2E_SMOKE_TEST);

  results.push({
    actual: `${smokeLines} lines`,
    limit: `<= ${MAX_E2E_SMOKE_TEST_LINES} lines`,
    name: "e2e/smoke.test.ts line count",
    ok: smokeLines > 0 && smokeLines <= MAX_E2E_SMOKE_TEST_LINES,
  });

  const testFiles = collectOversizedTestFiles();

  results.push({
    actual:
      testFiles.violations.length === 0
        ? `${testFiles.checked} test files within limits`
        : `${testFiles.violations.length} exceeded (${testFiles.violations.slice(0, 5).join(", ")})`,
    limit: `<= ${MAX_TEST_FILE_LINES} lines (or legacy ceiling)`,
    name: "test file max line count",
    ok: testFiles.checked > 0 && testFiles.violations.length === 0,
  });

  const failed = results.filter((entry) => !entry.ok);

  for (const entry of results) {
    const prefix = entry.ok ? "PASS" : "FAIL";

    process.stdout.write(
      `[${prefix}] ${entry.name}: ${entry.actual} (budget: ${entry.limit})\n`
    );
  }

  if (failed.length > 0) {
    process.stderr.write(
      `\nBuild budget check failed: ${failed.length} of ${results.length} budgets exceeded.\n`
    );
    process.exit(1);
  }
};

run();
