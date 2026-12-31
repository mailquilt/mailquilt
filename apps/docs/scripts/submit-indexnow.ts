import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { SITE_URL } from "../src/facts.ts";
import {
  buildIndexNowPayloads,
  extractSitemapUrls,
  INDEXNOW_ENDPOINT,
  parseIndexNowKey,
} from "../src/indexnow.ts";

const DOCS_ROOT = path.resolve(import.meta.dirname, "..");
const DIST_SITEMAP_PATH = path.resolve(DOCS_ROOT, "dist", "sitemap.xml");
const SUBMIT_TIMEOUT_MS = 15_000;

const readTargetUrls = (argv: readonly string[], siteUrl: string) => {
  const urlArg = argv.find((arg) => arg.startsWith("--urls="));

  if (urlArg) {
    return urlArg
      .slice("--urls=".length)
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
  }

  if (!existsSync(DIST_SITEMAP_PATH)) {
    throw new Error(
      `Missing ${DIST_SITEMAP_PATH}. Run "bun run --filter docs build" before submitting to IndexNow.`
    );
  }

  return extractSitemapUrls(readFileSync(DIST_SITEMAP_PATH, "utf-8"), siteUrl);
};

const submitBatch = async (
  payload: ReturnType<typeof buildIndexNowPayloads>[number],
  index: number,
  total: number,
  dryRun: boolean
) => {
  if (dryRun) {
    process.stdout.write(
      `[dry-run] IndexNow batch ${index + 1}/${total}: ${payload.urlList.length} URLs for ${payload.host}\n`
    );

    return;
  }

  const response = await fetch(INDEXNOW_ENDPOINT, {
    body: JSON.stringify(payload),
    headers: { "content-type": "application/json; charset=utf-8" },
    method: "POST",
    signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");

    throw new Error(
      `IndexNow submission failed (HTTP ${response.status}): ${body.slice(0, 200)}`
    );
  }

  process.stdout.write(
    `IndexNow batch ${index + 1}/${total} accepted (HTTP ${response.status}): ${payload.urlList.length} URLs.\n`
  );
};

const verifyLiveKeyFile = async (siteUrl: string, key: string) => {
  const siteBase = siteUrl.replace(/\/$/u, "");
  const keyLocation = `${siteBase}/${key}.txt`;

  let response: Response;

  try {
    response = await fetch(keyLocation, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    process.stdout.write(
      `Could not reach ${keyLocation} (${message}); skipping IndexNow submission until the site is deployed.\n`
    );

    return false;
  }

  if (!response.ok) {
    process.stdout.write(
      `${keyLocation} returned HTTP ${response.status}; skipping IndexNow submission until the live deploy serves the key file.\n`
    );

    return false;
  }

  const rawBody = await response.text();
  const body = rawBody.trim();

  if (body !== key) {
    process.stdout.write(
      `${keyLocation} content did not match INDEXNOW_KEY; skipping IndexNow submission.\n`
    );

    return false;
  }

  return true;
};

const run = async () => {
  const rawKey = process.env.INDEXNOW_KEY;
  const key = parseIndexNowKey(rawKey);
  const dryRun = process.argv.includes("--dry-run");
  const siteUrl = (process.env.INDEXNOW_SITE_URL ?? SITE_URL).trim();

  if (!key) {
    if (rawKey && rawKey.trim().length > 0) {
      throw new Error(
        "INDEXNOW_KEY is invalid (expected 8–128 ASCII letters, digits, or hyphens)."
      );
    }

    process.stdout.write(
      "INDEXNOW_KEY is not set; skipping IndexNow submission.\n"
    );

    return;
  }

  if (!dryRun && !(await verifyLiveKeyFile(siteUrl, key))) {
    return;
  }

  const urls = readTargetUrls(process.argv.slice(2), siteUrl);

  if (urls.length === 0) {
    process.stdout.write("No URLs found to submit to IndexNow.\n");

    return;
  }

  const batches = buildIndexNowPayloads({ key, siteUrl, urls });

  await Promise.all(
    batches.map((payload, index) =>
      submitBatch(payload, index, batches.length, dryRun)
    )
  );
};

await run();
