import { SITE_URL } from "./facts.ts";

export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";

const INDEXNOW_KEY_RE = /^[A-Za-z0-9-]{8,128}$/u;
const SITEMAP_LOC_RE = /<loc>(?<url>[^<]+)<\/loc>/gu;
const MAX_URLS_PER_BATCH = 10_000;

/**
 * Validate and trim an IndexNow key (8–128 ASCII alphanumeric or hyphen chars
 * per the IndexNow protocol specification). Returns `null` when missing or invalid.
 */
export const parseIndexNowKey = (raw: string | undefined) => {
  const trimmed = (raw ?? "").trim();

  return INDEXNOW_KEY_RE.test(trimmed) ? trimmed : null;
};

/** Extract unique same-origin `<loc>` URLs from a `sitemap.xml` document. */
export const extractSitemapUrls = (
  sitemapXml: string,
  siteUrl: string = SITE_URL
) => {
  const targetOrigin = new URL(siteUrl).origin;
  const seen = new Set<string>();
  const urls: string[] = [];

  for (const match of sitemapXml.matchAll(SITEMAP_LOC_RE)) {
    const rawUrl = match.groups?.url?.trim();

    if (!rawUrl) {
      continue;
    }

    let parsed: URL;

    try {
      parsed = new URL(rawUrl);
    } catch {
      continue;
    }

    if (parsed.origin !== targetOrigin) {
      continue;
    }

    const normalized = parsed.toString();

    if (!seen.has(normalized)) {
      seen.add(normalized);
      urls.push(normalized);
    }
  }

  return urls;
};

/** Build spec-compliant IndexNow batch payloads (capped at 10,000 URLs each). */
export const buildIndexNowPayloads = (input: {
  readonly key: string;
  readonly siteUrl?: string;
  readonly urls: readonly string[];
}) => {
  const siteBase = (input.siteUrl ?? SITE_URL).replace(/\/$/u, "");
  const { host } = new URL(siteBase);
  const keyLocation = `${siteBase}/${input.key}.txt`;

  const batches: {
    readonly host: string;
    readonly key: string;
    readonly keyLocation: string;
    readonly urlList: string[];
  }[] = [];

  for (let i = 0; i < input.urls.length; i += MAX_URLS_PER_BATCH) {
    const slice = input.urls.slice(i, i + MAX_URLS_PER_BATCH);

    if (slice.length > 0) {
      batches.push({
        host,
        key: input.key,
        keyLocation,
        urlList: slice,
      });
    }
  }

  return batches;
};
