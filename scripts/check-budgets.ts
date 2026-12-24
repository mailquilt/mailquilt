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

const MAX_PUBLIC_PAGES_CSS_BYTES = 32_768;
const MAX_DASHBOARD_MODULEPRELOADS = 28;
const MAX_SERVER_BUNDLE_BYTES = 6 * 1024 * 1024;
const PRECOMPRESS_CHECK_MIN_BYTES = 4096;
const PRECOMPRESS_CHECK_EXTENSIONS = new Set([".js", ".css"]);
const MODULEPRELOAD_PATTERN = /rel="modulepreload"/gu;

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
