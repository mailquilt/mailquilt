import { Option, Schema } from "effect";
import { HttpClientRequest } from "effect/http";

import {
  renderMergeTagsHtml,
  renderMergeTagsSubject,
} from "../campaigns/merge-tags.ts";
import {
  decodeHtmlCharRefs,
  escapeHtml,
  findRawTextElementEnd,
  isHtmlWhitespace,
  scanHtmlOpenTagAt,
} from "../shared/html-scan.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";
import { absolutizePublicAssetUrl } from "./brand-kit.ts";

const MIN_ARCHIVE_SLUG_LENGTH = 3;
const MAX_ARCHIVE_SLUG_LENGTH = 63;
const MAX_ARCHIVE_TITLE_LENGTH = 120;
const MAX_ARCHIVE_DESCRIPTION_LENGTH = 300;
const MAX_ARCHIVE_EXCERPT_LENGTH = 220;

/** Public rate limit for `/archive/*` pages and RSS feeds (120 requests per minute per client IP). */
export const ARCHIVE_PUBLIC_RATE_LIMIT = {
  max: 120,
  minutes: 1,
} as const;

/** Slugs reserved for Mailquilt application, API, static, and public routes. */
export const RESERVED_ARCHIVE_SLUGS: ReadonlySet<string> = new Set([
  "abuse",
  "admin",
  "api",
  "archive",
  "assets",
  "auth",
  "confirm",
  "favicon",
  "feed",
  "health",
  "images",
  "legal",
  "mcp",
  "preferences",
  "public",
  "robots",
  "rss",
  "setup",
  "sitemap",
  "static",
  "subscribe",
  "t",
  "unsubscribe",
]);

const RESERVED_CAMPAIGN_ARCHIVE_SLUGS: ReadonlySet<string> = new Set([
  "body",
  "feed",
  "rss",
]);

const ARCHIVE_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/u;

/**
 * Organization public web archive URL slug (`/archive/:orgSlug`). Lowercase
 * ASCII letters, numbers, and hyphens, 3 to 63 characters, excluding reserved
 * application route names.
 */
export const PublicArchiveSlug = Schema.Trim.check(
  Schema.isMinLength(MIN_ARCHIVE_SLUG_LENGTH, {
    message: `Use at least ${MIN_ARCHIVE_SLUG_LENGTH} characters.`,
  }),
  Schema.isMaxLength(MAX_ARCHIVE_SLUG_LENGTH, {
    message: `Use at most ${MAX_ARCHIVE_SLUG_LENGTH} characters.`,
  }),
  Schema.isPattern(ARCHIVE_SLUG_PATTERN, {
    message:
      "Use lowercase letters, numbers, and hyphens, starting and ending with a letter or number.",
  }),
  Schema.makeFilter((slug) => !RESERVED_ARCHIVE_SLUGS.has(slug), {
    message: "That archive slug is reserved. Choose a different one.",
  })
);

/**
 * Campaign public web archive issue slug (`/archive/:orgSlug/:issueSlug`).
 * Lowercase ASCII letters, numbers, and hyphens, 3 to 63 characters.
 */
export const CampaignArchiveSlug = Schema.Trim.check(
  Schema.isMinLength(MIN_ARCHIVE_SLUG_LENGTH, {
    message: `Use at least ${MIN_ARCHIVE_SLUG_LENGTH} characters.`,
  }),
  Schema.isMaxLength(MAX_ARCHIVE_SLUG_LENGTH, {
    message: `Use at most ${MAX_ARCHIVE_SLUG_LENGTH} characters.`,
  }),
  Schema.isPattern(ARCHIVE_SLUG_PATTERN, {
    message:
      "Use lowercase letters, numbers, and hyphens, starting and ending with a letter or number.",
  }),
  Schema.makeFilter((slug) => !RESERVED_CAMPAIGN_ARCHIVE_SLUGS.has(slug), {
    message: "That issue slug is reserved. Choose a different one.",
  })
);

/** Optional custom display title for an Organization's public web archive (max 120 characters). */
export const PublicArchiveTitle = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter an archive title." }),
  Schema.isMaxLength(MAX_ARCHIVE_TITLE_LENGTH, {
    message: `Use at most ${MAX_ARCHIVE_TITLE_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Optional short description shown on an Organization's public web archive index and RSS feed (max 300 characters). */
export const PublicArchiveDescription = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter an archive description." }),
  Schema.isMaxLength(MAX_ARCHIVE_DESCRIPTION_LENGTH, {
    message: `Use at most ${MAX_ARCHIVE_DESCRIPTION_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Request body for `PATCH /api/organizations/:organizationId/archive-settings`. */
export const PublicArchiveSettingsInput = Schema.Struct({
  description: Schema.NullOr(PublicArchiveDescription),
  enabled: Schema.Boolean,
  slug: Schema.NullOr(PublicArchiveSlug),
  title: Schema.NullOr(PublicArchiveTitle),
});

export type PublicArchiveSettingsInputValue =
  typeof PublicArchiveSettingsInput.Type;

/** Request body for `PATCH /api/organizations/:organizationId/campaigns/:campaignId/archive`. */
export const CampaignArchiveUpdateInput = Schema.Struct({
  archiveSlug: Schema.optionalKey(Schema.NullOr(CampaignArchiveSlug)),
  publishedToArchive: Schema.Boolean,
});

export type CampaignArchiveUpdateInputValue =
  typeof CampaignArchiveUpdateInput.Type;

const NON_SLUG_CHARS = /[^a-z0-9]+/gu;

const trimEdgeHyphens = (value: string) => {
  let start = 0;
  let end = value.length;

  while (start < end && value[start] === "-") {
    start += 1;
  }

  while (end > start && value[end - 1] === "-") {
    end -= 1;
  }

  return value.slice(start, end);
};

/**
 * Generates a deterministic, URL-safe issue slug (`3..63` chars) from a
 * Campaign's subject and ID, guaranteed to satisfy `ARCHIVE_SLUG_PATTERN`.
 */
export const deriveCampaignArchiveSlug = (
  subject: string,
  campaignId: string
) => {
  const cleanId = campaignId
    .toLowerCase()
    .replaceAll(NON_SLUG_CHARS, "")
    .slice(-8);

  const suffix = cleanId.length >= 3 ? cleanId : "issue";

  const base = trimEdgeHyphens(
    subject.toLowerCase().replaceAll(NON_SLUG_CHARS, "-")
  );

  const maxBaseLength = MAX_ARCHIVE_SLUG_LENGTH - suffix.length - 1;
  const trimmedBase = trimEdgeHyphens(base.slice(0, maxBaseLength));

  const candidate =
    trimmedBase.length > 0 ? `${trimmedBase}-${suffix}` : `issue-${suffix}`;

  return candidate.length < MIN_ARCHIVE_SLUG_LENGTH
    ? `issue-${suffix}`
    : candidate;
};

const STRIPPED_ARCHIVE_BLOCK_TAGS = new Set([
  "animate",
  "applet",
  "base",
  "embed",
  "foreignobject",
  "form",
  "iframe",
  "link",
  "math",
  "noembed",
  "noframes",
  "noscript",
  "object",
  "script",
  "set",
  "svg",
  "textarea",
  "title",
  "xmp",
]);

const RAW_TEXT_ARCHIVE_TAGS = new Set([
  "iframe",
  "noembed",
  "noframes",
  "noscript",
  "script",
  "style",
  "textarea",
  "title",
  "xmp",
]);

const NESTABLE_STRIPPED_ARCHIVE_TAGS = new Set([
  "foreignobject",
  "form",
  "math",
  "svg",
]);

const STRIPPED_ARCHIVE_VOID_TAGS = new Set(["base", "embed", "link"]);

const TRACKING_OR_RECIPIENT_PATHS = [
  "/t/o",
  "/t/c",
  "/unsubscribe",
  "/onboarding-unsubscribe",
  "/preferences",
  "/confirm",
  "/reconfirm",
  "/proof",
  "/report",
] as const;

const SAFE_DATA_IMAGE_PREFIXES = [
  "data:image/png;base64,",
  "data:image/jpeg;base64,",
  "data:image/gif;base64,",
  "data:image/webp;base64,",
] as const;

const BASE64_PAYLOAD_PATTERN = /^[a-z0-9+/]+={0,2}$/iu;

const JS_SCHEME_PREFIX = `${"java"}script:`;
const VBS_SCHEME_PREFIX = `${"vb"}script:`;

const stripControlAndSpace = (raw: string) => {
  let out = "";

  for (const ch of raw) {
    const code = ch.codePointAt(0) ?? 0;

    if (code > 0x20 && code !== 0x7f) {
      out += ch;
    }
  }

  return out;
};

const unwrapBackticks = (raw: string) => {
  const trimmed = raw.trim();

  if (trimmed.length >= 2 && trimmed.startsWith("`") && trimmed.endsWith("`")) {
    return trimmed.slice(1, -1);
  }

  return trimmed;
};

const normalizeUrlForSchemeCheck = (raw: string) =>
  stripControlAndSpace(decodeHtmlCharRefs(unwrapBackticks(raw))).toLowerCase();

const isUnsafeArchiveUrl = (raw: string, allowRasterDataImage: boolean) => {
  const normalized = normalizeUrlForSchemeCheck(raw);

  if (
    normalized.startsWith(JS_SCHEME_PREFIX) ||
    normalized.startsWith(VBS_SCHEME_PREFIX)
  ) {
    return true;
  }

  if (normalized.startsWith("data:")) {
    if (!allowRasterDataImage) {
      return true;
    }

    const matchedPrefix = SAFE_DATA_IMAGE_PREFIXES.find((prefix) =>
      normalized.startsWith(prefix)
    );

    if (matchedPrefix === undefined) {
      return true;
    }

    const payload = normalized.slice(matchedPrefix.length);

    return payload.length === 0 || !BASE64_PAYLOAD_PATTERN.test(payload);
  }

  return false;
};

const matchesTrackingOrRecipientPath = (rawPathname: string) => {
  const lower = rawPathname.toLowerCase();

  return TRACKING_OR_RECIPIENT_PATHS.some(
    (prefix) => lower === prefix || lower.startsWith(`${prefix}/`)
  );
};

const safePercentDecode = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const parseArchiveUrlPathname = (rawUrl: string) => {
  const parsed = HttpClientRequest.toUrl(HttpClientRequest.get(rawUrl));

  return Option.isSome(parsed) ? parsed.value.pathname : null;
};

const isTrackingOrRecipientUrl = (raw: string) => {
  const decoded = decodeHtmlCharRefs(unwrapBackticks(raw)).trim();

  if (decoded.length === 0) {
    return false;
  }

  let pathname: string | null;

  if (decoded.startsWith("//")) {
    pathname = parseArchiveUrlPathname(`https:${decoded}`);
  } else if (decoded.startsWith("/")) {
    pathname = parseArchiveUrlPathname(`https://archive.invalid${decoded}`);
  } else {
    pathname = parseArchiveUrlPathname(decoded);
  }

  if (pathname === null) {
    return false;
  }

  if (matchesTrackingOrRecipientPath(pathname)) {
    return true;
  }

  const decodedPath = safePercentDecode(pathname);

  if (decodedPath === pathname) {
    return false;
  }

  const normalizedDecoded =
    parseArchiveUrlPathname(
      `https://archive.invalid${decodedPath.startsWith("/") ? decodedPath : `/${decodedPath}`}`
    ) ?? decodedPath;

  return matchesTrackingOrRecipientPath(normalizedDecoded);
};

const isExternalHttpUrl = (raw: string) => {
  const normalized = normalizeUrlForSchemeCheck(raw);

  return normalized.startsWith("http://") || normalized.startsWith("https://");
};

const isUnsafeOrTrackingSrcset = (raw: string, allowDataImage: boolean) => {
  for (const part of raw.split(",")) {
    const candidate = part.trim().split(/\s+/u)[0] ?? "";

    if (candidate.length === 0) {
      continue;
    }

    if (
      isUnsafeArchiveUrl(candidate, allowDataImage) ||
      isTrackingOrRecipientUrl(candidate)
    ) {
      return true;
    }
  }

  return false;
};

interface ParsedTagAttr {
  readonly name: string;
  readonly raw: string;
  readonly value: string;
}

const skipHtmlSpaces = (text: string, start: number) => {
  let cursor = start;

  while (cursor < text.length && isHtmlWhitespace(text[cursor] ?? "")) {
    cursor += 1;
  }

  return cursor;
};

const readQuotedOrBareValue = (tagInner: string, start: number) => {
  let cursor = skipHtmlSpaces(tagInner, start);
  const quote = tagInner[cursor];

  if (quote === '"' || quote === "'") {
    cursor += 1;
    const valueStart = cursor;

    while (cursor < tagInner.length && tagInner[cursor] !== quote) {
      cursor += 1;
    }

    const value = tagInner.slice(valueStart, cursor);

    return {
      end: cursor < tagInner.length ? cursor + 1 : cursor,
      value,
    };
  }

  const valueStart = cursor;

  while (
    cursor < tagInner.length &&
    !isHtmlWhitespace(tagInner[cursor] ?? "")
  ) {
    cursor += 1;
  }

  return {
    end: cursor,
    value: tagInner.slice(valueStart, cursor),
  };
};

const parseTagAttributes = (tagInner: string) => {
  const attrs: ParsedTagAttr[] = [];
  let cursor = 0;

  while (cursor < tagInner.length) {
    while (
      cursor < tagInner.length &&
      (isHtmlWhitespace(tagInner[cursor] ?? "") || tagInner[cursor] === "/")
    ) {
      cursor += 1;
    }

    if (cursor >= tagInner.length) {
      break;
    }

    const attrStart = cursor;

    while (
      cursor < tagInner.length &&
      !isHtmlWhitespace(tagInner[cursor] ?? "") &&
      tagInner[cursor] !== "=" &&
      tagInner[cursor] !== "/"
    ) {
      cursor += 1;
    }

    const name = tagInner.slice(attrStart, cursor).toLowerCase();

    if (name.length === 0) {
      cursor += 1;
      continue;
    }

    cursor = skipHtmlSpaces(tagInner, cursor);

    let value = "";

    if (tagInner[cursor] === "=") {
      const parsed = readQuotedOrBareValue(tagInner, cursor + 1);
      ({ value } = parsed);
      cursor = parsed.end;
    }

    attrs.push({
      name,
      raw: tagInner.slice(attrStart, cursor),
      value,
    });
  }

  return attrs;
};

const CLOSING_TAG_PATTERN = /^<\/\s*(?<name>[a-z0-9:-]+)/iu;

const URL_ATTR_NAMES = new Set([
  "action",
  "background",
  "cite",
  "dynsrc",
  "formaction",
  "href",
  "lowsrc",
  "ping",
  "poster",
  "src",
  "srcset",
  "xlink:href",
]);

const isUnsafeOrTrackingPing = (raw: string) => {
  for (const candidate of raw.trim().split(/\s+/u)) {
    if (candidate.length === 0) {
      continue;
    }

    if (
      isUnsafeArchiveUrl(candidate, false) ||
      isTrackingOrRecipientUrl(candidate)
    ) {
      return true;
    }
  }

  return false;
};

const isIdentChar = (char: string | undefined) => {
  if (char === undefined || char.length === 0) {
    return false;
  }

  const code = char.codePointAt(0) ?? 0;

  return (
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    (code >= 0x30 && code <= 0x39) ||
    code === 0x2d ||
    code === 0x5f
  );
};

const extractCssUrlToken = (decodedStyle: string, start: number) => {
  let cursor = start;

  while (
    cursor < decodedStyle.length &&
    isHtmlWhitespace(decodedStyle[cursor] ?? "")
  ) {
    cursor += 1;
  }

  const quote = decodedStyle[cursor];

  if (quote === '"' || quote === "'") {
    cursor += 1;
    const valueStart = cursor;

    while (cursor < decodedStyle.length) {
      const ch = decodedStyle[cursor];

      if (ch === "\\" && cursor + 1 < decodedStyle.length) {
        cursor += 2;
        continue;
      }

      if (ch === quote) {
        break;
      }

      cursor += 1;
    }

    const value = decodedStyle.slice(valueStart, cursor);
    let close = cursor < decodedStyle.length ? cursor + 1 : cursor;

    while (
      close < decodedStyle.length &&
      isHtmlWhitespace(decodedStyle[close] ?? "")
    ) {
      close += 1;
    }

    const end = decodedStyle[close] === ")" ? close + 1 : close;

    return { end, value };
  }

  const close = decodedStyle.indexOf(")", cursor);

  if (close === -1) {
    return {
      end: decodedStyle.length,
      value: decodedStyle.slice(cursor).trim(),
    };
  }

  return {
    end: close + 1,
    value: decodedStyle.slice(cursor, close).trim(),
  };
};

const scrubStyleUrls = (rawStyle: string) => {
  const decoded = decodeHtmlCharRefs(rawStyle);
  const parts: string[] = [];
  let lastEmit = 0;
  let cursor = 0;
  let changed = false;

  while (cursor < decoded.length) {
    const ch = decoded[cursor];

    const isUrlStart =
      (ch === "u" || ch === "U") &&
      !isIdentChar(decoded[cursor - 1]) &&
      decoded.slice(cursor, cursor + 4).toLowerCase() === "url(";

    if (!isUrlStart) {
      cursor += 1;
      continue;
    }

    const token = extractCssUrlToken(decoded, cursor + 4);

    if (
      isUnsafeArchiveUrl(token.value, true) ||
      isTrackingOrRecipientUrl(token.value)
    ) {
      parts.push(decoded.slice(lastEmit, cursor), "none");
      lastEmit = token.end;
      changed = true;
    }

    cursor = token.end;
  }

  if (!changed) {
    return { changed: false, value: decoded };
  }

  parts.push(decoded.slice(lastEmit));

  return { changed: true, value: parts.join("") };
};

interface AnchorSanitizeState {
  hasExternalHref: boolean;
  hasSafeRel: boolean;
  hasTargetBlank: boolean;
}

const handleAnchorMetaAttr = (
  attr: ParsedTagAttr,
  anchor: AnchorSanitizeState,
  keptAttrs: string[]
) => {
  if (attr.name === "target") {
    if (attr.value.trim().toLowerCase() === "_blank") {
      anchor.hasTargetBlank = true;
      keptAttrs.push(attr.raw);

      return false;
    }

    return true;
  }

  const tokens = attr.value.trim().toLowerCase().split(/\s+/u);

  if (tokens.includes("noopener") && tokens.includes("noreferrer")) {
    anchor.hasSafeRel = true;
    keptAttrs.push(attr.raw);

    return false;
  }

  return true;
};

const handleUrlAttr = (
  tagName: string,
  attr: ParsedTagAttr,
  anchor: AnchorSanitizeState,
  keptAttrs: string[],
  publicPagesOrigin?: string | null
) => {
  const allowDataImage = tagName === "img" && attr.name === "src";

  if (isUnsafeArchiveUrl(attr.value, allowDataImage)) {
    return true;
  }

  if (
    tagName === "img" &&
    attr.name === "src" &&
    publicPagesOrigin !== undefined
  ) {
    const decodedValue = decodeHtmlCharRefs(attr.value).trim();

    if (decodedValue.startsWith("/images/")) {
      const resolved = absolutizePublicAssetUrl(
        decodedValue,
        publicPagesOrigin
      );

      if (resolved === null) {
        return true;
      }

      if (resolved !== decodedValue) {
        keptAttrs.push(`src="${escapeHtml(resolved)}"`);

        return true;
      }
    }
  }

  if (attr.name === "href" && isTrackingOrRecipientUrl(attr.value)) {
    keptAttrs.push('href="#"');

    return true;
  }

  if (
    tagName === "a" &&
    attr.name === "href" &&
    isExternalHttpUrl(attr.value)
  ) {
    anchor.hasExternalHref = true;
  }

  keptAttrs.push(attr.raw);

  return false;
};

const sanitizeTagAttrs = (
  tagName: string,
  attrs: readonly ParsedTagAttr[],
  publicPagesOrigin?: string | null
) => {
  let modified = false;
  const keptAttrs: string[] = [];

  const anchor: AnchorSanitizeState = {
    hasExternalHref: false,
    hasSafeRel: false,
    hasTargetBlank: false,
  };

  for (const attr of attrs) {
    if (attr.name.startsWith("on") || attr.name === "srcdoc") {
      modified = true;
      continue;
    }

    if (attr.name === "srcset") {
      if (isUnsafeOrTrackingSrcset(attr.value, tagName === "img")) {
        modified = true;
      } else {
        keptAttrs.push(attr.raw);
      }

      continue;
    }

    if (attr.name === "ping") {
      if (isUnsafeOrTrackingPing(attr.value)) {
        modified = true;
      } else {
        keptAttrs.push(attr.raw);
      }

      continue;
    }

    if (attr.name === "style") {
      const scrubbedStyle = scrubStyleUrls(attr.value);

      if (scrubbedStyle.changed) {
        modified = true;
        keptAttrs.push(`style="${escapeHtml(scrubbedStyle.value)}"`);
      } else {
        keptAttrs.push(attr.raw);
      }

      continue;
    }

    if (URL_ATTR_NAMES.has(attr.name)) {
      if (handleUrlAttr(tagName, attr, anchor, keptAttrs, publicPagesOrigin)) {
        modified = true;
      }

      continue;
    }

    if (tagName === "a" && (attr.name === "target" || attr.name === "rel")) {
      if (handleAnchorMetaAttr(attr, anchor, keptAttrs)) {
        modified = true;
      }

      continue;
    }

    keptAttrs.push(attr.raw);
  }

  if (tagName === "a" && anchor.hasExternalHref) {
    if (!anchor.hasTargetBlank) {
      modified = true;
      keptAttrs.push('target="_blank"');
    }

    if (!anchor.hasSafeRel) {
      modified = true;
      keptAttrs.push('rel="noopener noreferrer"');
    }
  }

  return { keptAttrs, modified };
};

const shouldDropTag = (tagName: string, attrs: readonly ParsedTagAttr[]) => {
  if (tagName === "meta") {
    return attrs.some(
      (attr) =>
        attr.name === "http-equiv" &&
        stripControlAndSpace(
          decodeHtmlCharRefs(unwrapBackticks(attr.value))
        ).toLowerCase() === "refresh"
    );
  }

  if (tagName === "img") {
    const srcAttr = attrs.find((attr) => attr.name === "src");

    return srcAttr !== undefined && isTrackingOrRecipientUrl(srcAttr.value);
  }

  return false;
};

const isTagBoundary = (char: string | undefined) =>
  char === undefined || isHtmlWhitespace(char) || char === ">" || char === "/";

const skipStrippedBlock = (
  html: string,
  lower: string,
  tagName: string,
  tagEnd: number
) => {
  if (STRIPPED_ARCHIVE_VOID_TAGS.has(tagName)) {
    return tagEnd;
  }

  if (RAW_TEXT_ARCHIVE_TAGS.has(tagName)) {
    return findRawTextElementEnd(html, tagEnd, tagName);
  }

  const closeNeedle = `</${tagName}`;
  const openNeedle = `<${tagName}`;
  const trackNesting = NESTABLE_STRIPPED_ARCHIVE_TAGS.has(tagName);
  let depth = 1;
  let searchFrom = tagEnd;

  while (searchFrom < html.length && depth > 0) {
    const nextClose = lower.indexOf(closeNeedle, searchFrom);

    if (nextClose === -1) {
      return html.length;
    }

    if (trackNesting) {
      const nextOpen = lower.indexOf(openNeedle, searchFrom);

      if (
        nextOpen !== -1 &&
        nextOpen < nextClose &&
        isTagBoundary(lower[nextOpen + openNeedle.length])
      ) {
        depth += 1;
        const innerEnd = html.indexOf(">", nextOpen + openNeedle.length);
        searchFrom = innerEnd === -1 ? html.length : innerEnd + 1;
        continue;
      }
    }

    if (!isTagBoundary(lower[nextClose + closeNeedle.length])) {
      searchFrom = nextClose + closeNeedle.length;
      continue;
    }

    const closeTagEnd = html.indexOf(">", nextClose + closeNeedle.length);

    if (closeTagEnd === -1) {
      return html.length;
    }

    depth -= 1;
    searchFrom = closeTagEnd + 1;
  }

  return searchFrom;
};

const consumeHtml5CommentEnd = (html: string, open: number) => {
  if (html.startsWith("<!-->", open)) {
    return open + 5;
  }

  if (html.startsWith("<!--->", open)) {
    return open + 6;
  }

  const standardClose = html.indexOf("-->", open + 4);
  const bangClose = html.indexOf("--!>", open + 4);

  if (standardClose === -1 && bangClose === -1) {
    return html.length;
  }

  if (standardClose !== -1 && (bangClose === -1 || standardClose < bangClose)) {
    return standardClose + 3;
  }

  return bangClose + 4;
};

const consumeCommentOrDecl = (html: string, open: number) => {
  if (html.startsWith("<!--", open)) {
    return consumeHtml5CommentEnd(html, open);
  }

  const closeDecl = html.indexOf(">", open + 2);

  return closeDecl === -1 ? html.length : closeDecl + 1;
};

const findCloseWithin = (html: string, start: number, limit: number) => {
  for (let i = start; i < limit; i += 1) {
    if (html[i] === ">") {
      return i;
    }
  }

  return -1;
};

const sanitizeNonOpenTag = (html: string, open: number, nextOpen: number) => {
  const limit = nextOpen === -1 ? html.length : nextOpen;
  const close = findCloseWithin(html, open + 1, limit);

  if (close === -1) {
    return { end: limit, output: html.slice(open, limit) };
  }

  const rawTag = html.slice(open, close + 1);
  const closingMatch = CLOSING_TAG_PATTERN.exec(rawTag);
  const closingName = closingMatch?.groups?.name?.toLowerCase() ?? "";

  if (STRIPPED_ARCHIVE_BLOCK_TAGS.has(closingName)) {
    return { end: close + 1, output: "" };
  }

  return { end: close + 1, output: rawTag };
};

const isAsciiLetterAt = (text: string, index: number) => {
  const code = text.codePointAt(index) ?? 0;

  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
};

const sanitizeSingleArchivePass = (
  html: string,
  publicPagesOrigin?: string | null
) => {
  const parts: string[] = [];
  const lower = html.toLowerCase();
  let cursor = 0;

  while (cursor < html.length) {
    const open = html.indexOf("<", cursor);

    if (open === -1) {
      parts.push(html.slice(cursor));
      break;
    }

    if (open > cursor) {
      parts.push(html.slice(cursor, open));
    }

    if (html.startsWith("<!", open) || html.startsWith("<?", open)) {
      const end = consumeCommentOrDecl(html, open);
      parts.push(html.slice(open, end));
      cursor = end;
      continue;
    }

    const nextLt = html.indexOf("<", open + 1);

    if (!isAsciiLetterAt(html, open + 1)) {
      const step = sanitizeNonOpenTag(html, open, nextLt);

      if (step.output.length > 0) {
        parts.push(step.output);
      }

      cursor = step.end;
      continue;
    }

    const limit = nextLt === -1 ? html.length : nextLt;
    const firstTag = scanHtmlOpenTagAt(html, open, limit, false);

    if (firstTag === null) {
      parts.push(`&lt;${html.slice(open + 1, limit)}`);
      cursor = limit;
      continue;
    }

    const tagEnd = firstTag.end;
    const tagName = firstTag.name;

    if (STRIPPED_ARCHIVE_BLOCK_TAGS.has(tagName)) {
      cursor = skipStrippedBlock(html, lower, tagName, tagEnd);
      continue;
    }

    const rawTag = html.slice(open, tagEnd);
    const inner = html.slice(open + 1 + tagName.length, tagEnd - 1);
    const attrs = parseTagAttributes(inner);

    if (shouldDropTag(tagName, attrs)) {
      cursor = tagEnd;
      continue;
    }

    const { keptAttrs, modified } = sanitizeTagAttrs(
      tagName,
      attrs,
      publicPagesOrigin
    );

    if (modified) {
      const attrString = keptAttrs.length > 0 ? ` ${keptAttrs.join(" ")}` : "";
      const closeSuffix = inner.trimEnd().endsWith("/") ? " />" : ">";
      parts.push(`<${tagName}${attrString}${closeSuffix}`);
    } else {
      parts.push(rawTag);
    }

    if (tagName === "style") {
      const styleEnd = findRawTextElementEnd(html, tagEnd, "style");
      parts.push(html.slice(tagEnd, styleEnd));
      cursor = styleEnd;
      continue;
    }

    cursor = tagEnd;
  }

  return parts.join("");
};

/**
 * Defense-in-depth HTML sanitizer for public web archive email bodies (paired
 * with `Content-Security-Policy: sandbox` on the HTTP response). Runs in
 * linear time up to a bounded fixed point, stripping scripts, embedded active
 * elements, inline event handlers, dangerous URL schemes, and Mailquilt
 * subscriber tracking/unsubscribe tokens.
 */
export const scrubArchivedEmailHtml = (
  html: string,
  options?: { readonly publicPagesOrigin?: string | null | undefined }
) => {
  let current = html;

  for (let pass = 0; pass < 5; pass += 1) {
    const next = sanitizeSingleArchivePass(current, options?.publicPagesOrigin);

    if (next === current) {
      break;
    }

    current = next;
  }

  return current;
};

const WHITESPACE_RUN = /\s+/gu;

const extractPlainTextExcerpt = (html: string) => {
  const lower = html.toLowerCase();
  const parts: string[] = [];
  let cursor = 0;

  while (cursor < html.length) {
    const open = html.indexOf("<", cursor);

    if (open === -1) {
      parts.push(html.slice(cursor));
      break;
    }

    if (open > cursor) {
      parts.push(html.slice(cursor, open));
    }

    if (html.startsWith("<!--", open)) {
      cursor = consumeHtml5CommentEnd(html, open);
      continue;
    }

    const close = html.indexOf(">", open + 1);

    if (close === -1) {
      break;
    }

    const tagRaw = html
      .slice(open + 1, close)
      .trim()
      .toLowerCase();

    if (
      tagRaw.startsWith("style") ||
      tagRaw.startsWith("script") ||
      tagRaw.startsWith("title")
    ) {
      const tagName = tagRaw.split(/[\s/>]/u)[0] ?? "";
      const closeStart = lower.indexOf(`</${tagName}`, close + 1);

      if (closeStart === -1) {
        break;
      }

      const closeTagEnd = html.indexOf(">", closeStart + tagName.length + 2);
      cursor = closeTagEnd === -1 ? html.length : closeTagEnd + 1;
      continue;
    }

    parts.push(" ");
    cursor = close + 1;
  }

  const normalized = decodeHtmlCharRefs(parts.join(""))
    .replaceAll(WHITESPACE_RUN, " ")
    .trim();

  if (normalized.length <= MAX_ARCHIVE_EXCERPT_LENGTH) {
    return normalized;
  }

  const cut = normalized.slice(0, MAX_ARCHIVE_EXCERPT_LENGTH - 1);
  const lastSpace = cut.lastIndexOf(" ");

  return `${(lastSpace > 80 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
};

const PUBLIC_ARCHIVE_MERGE_CONTEXT = {
  email: "",
  fields: {},
} as const;

/**
 * Renders an archived Campaign's subject, excerpt, and HTML body using a blank
 * public subscriber context (never exposing recipient PII or merge-tag
 * subscriber attributes) and scrubs scripts, event handlers, and tracking URLs.
 */
export const renderArchivedCampaignContent = (input: {
  readonly html: string;
  readonly preheader: string | null;
  readonly publicPagesOrigin?: string | null | undefined;
  readonly subject: string;
}) => {
  const renderedSubject = renderMergeTagsSubject(
    input.subject,
    PUBLIC_ARCHIVE_MERGE_CONTEXT
  ).trim();

  const renderedHtml = renderMergeTagsHtml(
    input.html,
    PUBLIC_ARCHIVE_MERGE_CONTEXT
  );

  const sanitizedHtml = scrubArchivedEmailHtml(renderedHtml, {
    publicPagesOrigin: input.publicPagesOrigin,
  });

  const preheaderText =
    input.preheader === null
      ? ""
      : renderMergeTagsSubject(
          input.preheader,
          PUBLIC_ARCHIVE_MERGE_CONTEXT
        ).trim();

  const excerpt =
    preheaderText.length > 0
      ? preheaderText.slice(0, MAX_ARCHIVE_EXCERPT_LENGTH)
      : extractPlainTextExcerpt(sanitizedHtml);

  return {
    excerpt,
    html: sanitizedHtml,
    subject: renderedSubject.length > 0 ? renderedSubject : input.subject,
  };
};

/**
 * Strips XML 1.0 illegal control characters and unpaired UTF-16 surrogates,
 * then escapes `&`, `<`, `>`, `"`, and `'`.
 */
export const escapeXml = (value: string) => {
  let out = "";

  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;

    if (code >= 0xd8_00 && code <= 0xdf_ff) {
      continue;
    }

    if (
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d ||
      (code >= 0x20 && code !== 0x7f && code !== 0xff_fe && code !== 0xff_ff)
    ) {
      if (code === 0x26) {
        out += "&amp;";
      } else if (code === 0x3c) {
        out += "&lt;";
      } else if (code === 0x3e) {
        out += "&gt;";
      } else if (code === 0x22) {
        out += "&quot;";
      } else if (code === 0x27) {
        out += "&apos;";
      } else {
        out += ch;
      }
    }
  }

  return out;
};

/** One published issue entry serialized into an Organization's RSS 2.0 feed. */
export interface ArchiveRssItem {
  readonly description: string;
  readonly link: string;
  readonly publishedAt: Date;
  readonly title: string;
}

/** Builds a valid, strictly XML-escaped RSS 2.0 document for a public archive. */
export const buildArchiveRssXml = (input: {
  readonly archiveUrl: string;
  readonly description: string;
  readonly feedUrl: string;
  readonly items: readonly ArchiveRssItem[];
  readonly language?: string | undefined;
  readonly title: string;
}) => {
  const latestDate = input.items[0]?.publishedAt;

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${escapeXml(input.title)}</title>`,
    `    <link>${escapeXml(input.archiveUrl)}</link>`,
    `    <description>${escapeXml(input.description)}</description>`,
    `    <atom:link href="${escapeXml(input.feedUrl)}" rel="self" type="application/rss+xml" />`,
  ];

  if (input.language !== undefined && input.language.length > 0) {
    lines.push(`    <language>${escapeXml(input.language)}</language>`);
  }

  if (latestDate !== undefined) {
    lines.push(
      `    <lastBuildDate>${escapeXml(latestDate.toUTCString())}</lastBuildDate>`
    );
  }

  for (const item of input.items) {
    lines.push(
      "    <item>",
      `      <title>${escapeXml(item.title)}</title>`,
      `      <link>${escapeXml(item.link)}</link>`,
      `      <guid isPermaLink="true">${escapeXml(item.link)}</guid>`,
      `      <pubDate>${escapeXml(item.publishedAt.toUTCString())}</pubDate>`,
      `      <description>${escapeXml(item.description)}</description>`,
      "    </item>"
    );
  }

  lines.push("  </channel>", "</rss>");

  return `${lines.join("\n")}\n`;
};
