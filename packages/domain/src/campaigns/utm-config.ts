import { Result, Schema } from "effect";
import { Url } from "effect/http";

import {
  decodeHtmlCharRefs,
  escapeHtml,
  scanHtmlOpenTags,
} from "../shared/html-scan.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";
import { hasLiquidSyntax } from "./merge-tags.ts";

const MAX_UTM_VALUE_LENGTH = 128;

const SINGLE_LINE_PATTERN = /^[^\r\n]+$/u;

const HTTP_PREFIX = /^https?:\/\//iu;

const TEXT_URL_PREFIX_PATTERN = /https?:\/\//giu;

const INTERNAL_PATHS = new Set([
  "/unsubscribe",
  "/onboarding-unsubscribe",
  "/preferences",
  "/confirm",
  "/reconfirm",
  "/t/o",
  "/t/c",
]);

const ORIGIN_SCOPED_INTERNAL_PATHS = new Set(["/subscribe", "/archive"]);

const TRAILING_TEXT_URL_PUNCTUATION = new Set([
  ".",
  ",",
  ";",
  ":",
  "!",
  "?",
  ")",
  "]",
  ">",
  '"',
  "'",
]);

/** Validated single-line UTM query parameter value (1–128 characters). */
export const UtmParamValue = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a UTM parameter value." }),
  Schema.isMaxLength(MAX_UTM_VALUE_LENGTH, {
    message: `Use at most ${MAX_UTM_VALUE_LENGTH} characters.`,
  }),
  Schema.isPattern(SINGLE_LINE_PATTERN, {
    message: "UTM parameter values must stay on a single line.",
  }),
  noNulCharacters
);

const enabledUtmRequiresCoreParams = Schema.makeFilter(
  (config: {
    readonly campaign?: string | null | undefined;
    readonly enabled: boolean;
    readonly medium?: string | null | undefined;
    readonly source?: string | null | undefined;
  }) => {
    if (!config.enabled) {
      return true;
    }

    return (
      config.source !== null &&
      config.source !== undefined &&
      config.medium !== null &&
      config.medium !== undefined &&
      config.campaign !== null &&
      config.campaign !== undefined
    );
  },
  {
    message:
      "When UTM tagging is enabled, utm_source, utm_medium, and utm_campaign are required.",
  }
);

/**
 * Input schema for configuring automatic UTM tagging on a Campaign or
 * Automation Send Step. By default (`overwriteExisting: false`), existing
 * `utm_*` parameters on an outbound link are preserved.
 */
export const UtmConfigInputSchema = Schema.Struct({
  campaign: Schema.optionalKey(Schema.NullOr(UtmParamValue)),
  content: Schema.optionalKey(Schema.NullOr(UtmParamValue)),
  enabled: Schema.Boolean,
  medium: Schema.optionalKey(Schema.NullOr(UtmParamValue)),
  overwriteExisting: Schema.optionalKey(Schema.Boolean),
  source: Schema.optionalKey(Schema.NullOr(UtmParamValue)),
  term: Schema.optionalKey(Schema.NullOr(UtmParamValue)),
}).check(enabledUtmRequiresCoreParams);

export type UtmConfigInput = typeof UtmConfigInputSchema.Type;

/** Stored and returned normalized UTM tagging configuration. */
export const UtmConfigSchema = Schema.Struct({
  campaign: Schema.NullOr(UtmParamValue),
  content: Schema.NullOr(UtmParamValue),
  enabled: Schema.Boolean,
  medium: Schema.NullOr(UtmParamValue),
  overwriteExisting: Schema.Boolean,
  source: Schema.NullOr(UtmParamValue),
  term: Schema.NullOr(UtmParamValue),
}).check(enabledUtmRequiresCoreParams);

export type UtmConfig = typeof UtmConfigSchema.Type;

/** Normalizes an optional `UtmConfigInput` into a canonical `UtmConfig` or `null`. */
export const normalizeUtmConfig = (
  input: UtmConfigInput | UtmConfig | null | undefined
) => {
  if (input === null || input === undefined) {
    return null;
  }

  return {
    campaign: input.campaign ?? null,
    content: input.content ?? null,
    enabled: input.enabled,
    medium: input.medium ?? null,
    overwriteExisting: input.overwriteExisting ?? false,
    source: input.source ?? null,
    term: input.term ?? null,
  } satisfies UtmConfig;
};

interface SearchParamsLike {
  readonly delete: (name: string) => void;
  readonly has: (name: string) => boolean;
  readonly keys: () => IterableIterator<string>;
  readonly set: (name: string, value: string) => void;
}

const isInternalSystemUrl = (
  url: {
    readonly origin: string;
    readonly pathname: string;
    readonly searchParams: SearchParamsLike;
  },
  internalOrigins?: ReadonlySet<string>
) => {
  const path = url.pathname.toLowerCase();

  for (const internalPath of INTERNAL_PATHS) {
    if (path === internalPath || path.startsWith(`${internalPath}/`)) {
      if (internalOrigins === undefined || internalOrigins.has(url.origin)) {
        return true;
      }

      if (url.searchParams.has("token")) {
        return true;
      }
    }
  }

  if (internalOrigins !== undefined && internalOrigins.has(url.origin)) {
    for (const internalPath of ORIGIN_SCOPED_INTERNAL_PATHS) {
      if (path === internalPath || path.startsWith(`${internalPath}/`)) {
        return true;
      }
    }
  }

  return false;
};

const hasParamCaseInsensitive = (
  searchParams: SearchParamsLike,
  targetKey: string
) => {
  const lower = targetKey.toLowerCase();

  for (const key of searchParams.keys()) {
    if (key.toLowerCase() === lower) {
      return true;
    }
  }

  return false;
};

const deleteParamCaseInsensitive = (
  searchParams: SearchParamsLike,
  targetKey: string
) => {
  const lower = targetKey.toLowerCase();
  const toDelete: string[] = [];

  for (const key of searchParams.keys()) {
    if (key.toLowerCase() === lower) {
      toDelete.push(key);
    }
  }

  for (const key of toDelete) {
    searchParams.delete(key);
  }
};

const parseEligibleHttpUrl = (
  rawUrl: string,
  internalOrigins?: ReadonlySet<string>
) => {
  const trimmed = rawUrl.trim();

  if (
    trimmed.length === 0 ||
    !HTTP_PREFIX.test(trimmed) ||
    hasLiquidSyntax(trimmed)
  ) {
    return null;
  }

  const parsed = Url.fromString(trimmed);

  if (Result.isFailure(parsed)) {
    return null;
  }

  const url = parsed.success;

  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.hostname.length === 0 ||
    isInternalSystemUrl(url, internalOrigins)
  ) {
    return null;
  }

  return url;
};

/**
 * Appends configured `utm_*` parameters to a single outbound `http://` or
 * `https://` URL, preserving existing query params and `#hash` fragments.
 * Skips `mailto:`, `tel:`, `#anchors`, non-HTTP schemes, and Mailquilt system
 * unsubscribe/preferences/confirm/tracking links. Never overwrites an existing
 * `utm_*` parameter unless `config.overwriteExisting` is `true`.
 */
export const applyUtmParametersToUrl = (
  rawUrl: string,
  config: UtmConfig | null | undefined,
  options?: { readonly internalOrigins?: ReadonlySet<string> | undefined }
) => {
  if (config === null || config === undefined || !config.enabled) {
    return rawUrl;
  }

  const url = parseEligibleHttpUrl(rawUrl, options?.internalOrigins);

  if (url === null) {
    return rawUrl;
  }

  const entries: readonly (readonly [string, string | null])[] = [
    ["utm_source", config.source],
    ["utm_medium", config.medium],
    ["utm_campaign", config.campaign],
    ["utm_content", config.content],
    ["utm_term", config.term],
  ];

  let mutated = false;

  for (const [key, value] of entries) {
    if (value === null || value === "") {
      continue;
    }

    const exists = hasParamCaseInsensitive(url.searchParams, key);

    if (exists && !config.overwriteExisting) {
      continue;
    }

    if (exists && config.overwriteExisting) {
      deleteParamCaseInsensitive(url.searchParams, key);
    }

    url.searchParams.set(key, value);
    mutated = true;
  }

  return mutated ? url.href : rawUrl;
};

/**
 * Deterministically rewrites outbound `<a href="http(s)://...">` links in HTML
 * to include configured `utm_*` query parameters in a single linear pass.
 * Intended to run BEFORE click tracking wraps links.
 */
export const applyUtmParametersToHtml = (
  html: string,
  config: UtmConfig | null | undefined,
  options?: { readonly internalOrigins?: ReadonlySet<string> | undefined }
) => {
  if (config === null || config === undefined || !config.enabled) {
    return html;
  }

  const anchorTags = scanHtmlOpenTags(html, "a");

  if (anchorTags.length === 0) {
    return html;
  }

  const parts: string[] = [];
  let cursor = 0;

  for (const tag of anchorTags) {
    const isCanary = tag.attributes.some(
      (attr) => attr.name === "data-mailquilt-canary"
    );

    if (isCanary) {
      continue;
    }

    const hrefAttr = tag.attributes.find((attr) => attr.name === "href");

    if (hrefAttr === undefined || hrefAttr.value === null) {
      continue;
    }

    const decodedHref = decodeHtmlCharRefs(hrefAttr.value);
    const updated = applyUtmParametersToUrl(decodedHref, config, options);

    if (updated === decodedHref) {
      continue;
    }

    parts.push(
      html.slice(cursor, hrefAttr.start),
      `href="${escapeHtml(updated)}"`
    );
    cursor = hrefAttr.end;
  }

  if (cursor === 0) {
    return html;
  }

  parts.push(html.slice(cursor));

  return parts.join("");
};

const isUrlStopChar = (char: string) =>
  char === " " ||
  char === "\t" ||
  char === "\n" ||
  char === "\r" ||
  char === "<" ||
  char === ">" ||
  char === '"' ||
  char === "'";

/**
 * Deterministically rewrites outbound `http(s)://` URLs inside plain-text
 * email bodies to include configured `utm_*` query parameters in linear time.
 */
export const applyUtmParametersToText = (
  text: string,
  config: UtmConfig | null | undefined,
  options?: { readonly internalOrigins?: ReadonlySet<string> | undefined }
) => {
  if (config === null || config === undefined || !config.enabled) {
    return text;
  }

  const parts: string[] = [];
  let cursor = 0;
  let searchFrom = 0;

  while (searchFrom < text.length) {
    TEXT_URL_PREFIX_PATTERN.lastIndex = searchFrom;
    const match = TEXT_URL_PREFIX_PATTERN.exec(text);

    if (match === null) {
      break;
    }

    const start = match.index;

    let end = start;

    while (end < text.length && !isUrlStopChar(text[end] ?? "")) {
      end += 1;
    }

    while (
      end > start &&
      TRAILING_TEXT_URL_PUNCTUATION.has(text[end - 1] ?? "")
    ) {
      end -= 1;
    }

    const rawUrl = text.slice(start, end);
    const updated = applyUtmParametersToUrl(rawUrl, config, options);

    if (updated !== rawUrl) {
      parts.push(text.slice(cursor, start), updated);
      cursor = end;
    }

    searchFrom = Math.max(end, start + 7);
  }

  if (cursor === 0) {
    return text;
  }

  parts.push(text.slice(cursor));

  return parts.join("");
};
