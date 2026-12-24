import type {
  AutomationRunId,
  CampaignId,
  CompiledHtmlMergeTag,
  CompiledHtmlMergeTemplate,
  CompiledSubjectMergeTemplate,
  ContactFields,
  ContactId,
  OrganizationId,
  StepId,
} from "@repo/domain";
import {
  compileHtmlMergeTags,
  compileSubjectMergeTags,
  escapeHtml,
  findLastClosingBodyIndex,
  MAX_MERGE_TAG_HTML_LENGTH,
  MAX_MERGE_TAG_SUBSTITUTIONS,
  renderCompiledHtmlMergeTags,
  renderCompiledSubjectMergeTags,
  renderMergeTagsHtml,
  renderMergeTagsSubject,
  resolveCompiledHtmlMergeTag,
  resolveCompiledHtmlMergeTagValue,
  scanHtmlOpenTags,
  withFooterHtml,
  withFooterText,
} from "@repo/domain";
import { Effect, Result, Schema } from "effect";
import { Url } from "effect/http";

import {
  clickTrackingUrl,
  injectOpenPixel,
  openTrackingUrl,
  parseTrackableUrl,
  rewriteLinksForTracking,
  trackingOriginFor,
} from "../delivery/tracking.ts";
import type {
  ClickTrackingTarget,
  OpenTrackingTarget,
} from "../delivery/tracking.ts";
import { PublicPagesUrl } from "../instance/public-pages-url.ts";
import { PublicUrl } from "../instance/public-url.ts";
import { plainTextOf } from "../shared/plain-text.ts";

const INTERNAL_PATHS = new Set([
  "/unsubscribe",
  "/preferences",
  "/confirm",
  "/t/o",
  "/t/c",
]);

const HTML_ENTITY =
  /&(?:#(?<dec>\d+)|#x(?<hex>[0-9a-f]+)|(?<named>amp|quot|lt|gt|apos));/giu;

const HTML_ENTITY_MAP = new Map([
  ["amp", "&"],
  ["apos", "'"],
  ["gt", ">"],
  ["lt", "<"],
  ["quot", '"'],
]);

const PLACEHOLDER_START = "\uE000";

const PLACEHOLDER_END = "\uE001";

const PLACEHOLDER_PATTERN = /\uE000(?<index>\d+)\uE001/gu;

const MAX_PRECOMPILED_MERGE_TAGS = 500;

const MAX_PRECOMPILED_TEXT_VALUE_BYTES = 65_536;

const HTML_TO_TEXT_WORDWRAP = 80;

const TEMPLATE_CACHE_MAX_ENTRIES = 128;

const LINE_BREAK_PATTERN = /[\r\n]/u;

const TAG_NAME_DELIMITER = /[\s/]/u;

const LEADING_HORIZONTAL_SPACE = /^[ \t]+/u;

const CLOSING_BODY_TAG_LENGTH = 7;

const decodeCodePoint = (raw: string, radix: number, fallback: string) => {
  const codePoint = Number.parseInt(raw, radix);

  if (
    !Number.isSafeInteger(codePoint) ||
    codePoint < 0 ||
    codePoint > 0x10_ff_ff ||
    (codePoint >= 0xd8_00 && codePoint <= 0xdf_ff)
  ) {
    return fallback;
  }

  return String.fromCodePoint(codePoint);
};

const decodeHtmlEntities = (text: string) =>
  text.replaceAll(
    HTML_ENTITY,
    (
      match,
      dec: string | undefined,
      hex: string | undefined,
      named: string | undefined
    ) => {
      if (named !== undefined) {
        return HTML_ENTITY_MAP.get(named.toLowerCase()) ?? match;
      }

      if (dec !== undefined) {
        return decodeCodePoint(dec, 10, match);
      }

      if (hex !== undefined) {
        return decodeCodePoint(hex, 16, match);
      }

      return match;
    }
  );

const isInternalMailquiltLink = (
  href: string,
  internalOrigins: ReadonlySet<string>
) => {
  const parsed = Url.fromString(href);

  if (Result.isFailure(parsed)) {
    return false;
  }

  const { origin, pathname } = parsed.success;

  if (!internalOrigins.has(origin)) {
    return false;
  }

  for (const internalPath of INTERNAL_PATHS) {
    if (pathname === internalPath || pathname.startsWith(`${internalPath}/`)) {
      return true;
    }
  }

  return false;
};

interface PrescannedLink {
  readonly end: number;
  readonly start: number;
  readonly url: string;
}

interface PrecompiledTextTemplate {
  readonly literals: readonly string[];
  readonly tags: readonly CompiledHtmlMergeTag[];
}

const UNSAFE_TEXT_TAG_NAMES = new Set([
  "a",
  "iframe",
  "noembed",
  "noframes",
  "pre",
  "script",
  "style",
  "textarea",
  "title",
  "xmp",
]);

const collectUnsafeRanges = (html: string) => {
  const ranges: { readonly end: number; readonly start: number }[] = [];
  const lowerHtml = html.toLowerCase();
  let cursor = 0;

  while (cursor < html.length) {
    const open = html.indexOf("<", cursor);

    if (open === -1) {
      break;
    }

    if (html.startsWith("<!--", open)) {
      const closeComment = html.indexOf("-->", open + 4);
      const end = closeComment === -1 ? html.length : closeComment + 3;

      ranges.push({ end, start: open });
      cursor = end;
      continue;
    }

    const close = html.indexOf(">", open + 1);

    if (close === -1) {
      ranges.push({ end: html.length, start: open });
      break;
    }

    const tagEnd = close + 1;

    ranges.push({ end: tagEnd, start: open });

    const inside = html.slice(open + 1, close).trim();

    if (
      inside.length > 0 &&
      !inside.startsWith("/") &&
      !inside.startsWith("!")
    ) {
      const nameEnd = inside.search(TAG_NAME_DELIMITER);

      const tagName = (
        nameEnd === -1 ? inside : inside.slice(0, nameEnd)
      ).toLowerCase();

      if (UNSAFE_TEXT_TAG_NAMES.has(tagName)) {
        const closePattern = `</${tagName}`;
        const closeStart = lowerHtml.indexOf(closePattern, tagEnd);

        if (closeStart === -1) {
          ranges.push({ end: html.length, start: open });
          break;
        }

        const closeTagEnd = html.indexOf(">", closeStart + closePattern.length);
        const blockEnd = closeTagEnd === -1 ? html.length : closeTagEnd + 1;

        ranges.push({ end: blockEnd, start: open });
        cursor = blockEnd;
        continue;
      }
    }

    cursor = tagEnd;
  }

  return ranges;
};

const overlapsRanges = (
  start: number,
  end: number,
  ranges: readonly { readonly end: number; readonly start: number }[]
) => {
  for (const range of ranges) {
    if (start < range.end && end > range.start) {
      return true;
    }
  }

  return false;
};

const sortedSpansOverlap = (
  left: readonly { readonly end: number; readonly start: number }[],
  right: readonly { readonly end: number; readonly start: number }[]
) => {
  let leftIndex = 0;
  let rightIndex = 0;

  while (leftIndex < left.length && rightIndex < right.length) {
    const a = left[leftIndex];
    const b = right[rightIndex];

    if (a === undefined || b === undefined) {
      break;
    }

    if (a.start < b.end && b.start < a.end) {
      return true;
    }

    if (a.end <= b.start) {
      leftIndex += 1;
    } else {
      rightIndex += 1;
    }
  }

  return false;
};

const precompileMergeTagPlainText = (
  html: string,
  compiledHtmlMerge: CompiledHtmlMergeTemplate
) => {
  if (
    !compiledHtmlMerge.stateInvariant ||
    compiledHtmlMerge.tags.length === 0 ||
    compiledHtmlMerge.tags.length > MAX_PRECOMPILED_MERGE_TAGS ||
    html.includes(PLACEHOLDER_START) ||
    html.includes(PLACEHOLDER_END)
  ) {
    return null;
  }

  const unsafeRanges = collectUnsafeRanges(html);
  const replacedParts: string[] = [];
  let cursor = 0;

  for (let index = 0; index < compiledHtmlMerge.tags.length; index += 1) {
    const tag = compiledHtmlMerge.tags[index];

    if (
      tag === undefined ||
      tag.start < cursor ||
      overlapsRanges(tag.start, tag.end, unsafeRanges)
    ) {
      return null;
    }

    const rawTag = html.slice(tag.start, tag.end);

    if (
      LINE_BREAK_PATTERN.test(rawTag) ||
      (tag.fallback !== null && LINE_BREAK_PATTERN.test(tag.fallback))
    ) {
      return null;
    }

    replacedParts.push(
      html.slice(cursor, tag.start),
      `${PLACEHOLDER_START}${index}${PLACEHOLDER_END}`
    );
    cursor = tag.end;
  }

  replacedParts.push(html.slice(cursor));

  const converted = plainTextOf(replacedParts.join(""));
  const literals: string[] = [];
  const tags: CompiledHtmlMergeTag[] = [];
  let textCursor = 0;

  for (const match of converted.matchAll(PLACEHOLDER_PATTERN)) {
    const matchIndex = match.index;
    const tagIndex = Number(match.groups?.index);
    const compiledTag = compiledHtmlMerge.tags[tagIndex];

    if (compiledTag === undefined) {
      return null;
    }

    literals.push(converted.slice(textCursor, matchIndex));
    tags.push(compiledTag);
    textCursor = matchIndex + match[0].length;
  }

  literals.push(converted.slice(textCursor));

  return { literals, tags } satisfies PrecompiledTextTemplate;
};

const isString = Schema.is(Schema.String);

const hasLineBreaksInContext = (context: {
  readonly email: string;
  readonly fields: ContactFields;
}) => {
  if (LINE_BREAK_PATTERN.test(context.email)) {
    return true;
  }

  for (const value of Object.values(context.fields)) {
    if (isString(value) && LINE_BREAK_PATTERN.test(value)) {
      return true;
    }
  }

  return false;
};

const isListBulletPrefix = (text: string) => {
  if (!text.endsWith("* ")) {
    return false;
  }

  const beforeBullet = text.at(-3);

  return (
    beforeBullet === undefined || beforeBullet === "\n" || beforeBullet === " "
  );
};

const appendNormalizedEmptyTagLiteral = (
  parts: string[],
  rawNextLiteral: string
) => {
  const prev = parts.at(-1) ?? "";
  const prevEndsWithSpace = prev.endsWith(" ") || prev.endsWith("\t");
  const prevAtLineStart = prev.length === 0 || prev.endsWith("\n");

  let nextLiteral = rawNextLiteral;

  const nextStartsWithSpace =
    nextLiteral.startsWith(" ") || nextLiteral.startsWith("\t");

  if ((prevEndsWithSpace || prevAtLineStart) && nextStartsWithSpace) {
    nextLiteral = nextLiteral.replace(LEADING_HORIZONTAL_SPACE, "");
  }

  if (
    prevEndsWithSpace &&
    nextLiteral.startsWith("\n") &&
    !isListBulletPrefix(prev)
  ) {
    let end = prev.length;

    while (end > 0 && (prev[end - 1] === " " || prev[end - 1] === "\t")) {
      end -= 1;
    }

    const trimmedPrev = prev.slice(0, end);

    if (trimmedPrev.length === 0) {
      parts.pop();
    } else {
      parts[parts.length - 1] = trimmedPrev;
    }
  }

  if (nextLiteral.length > 0) {
    parts.push(nextLiteral);
  }
};

const trailingLineLength = (text: string) => {
  const lastNewline = text.lastIndexOf("\n");

  return lastNewline === -1 ? text.length : text.length - lastNewline - 1;
};

const leadingLineLength = (text: string) => {
  const firstNewline = text.indexOf("\n");

  return firstNewline === -1 ? text.length : firstNewline;
};

const renderPrecompiledPlainText = (
  template: PrecompiledTextTemplate,
  context: {
    readonly email: string;
    readonly fields: ContactFields;
  }
) => {
  if (hasLineBreaksInContext(context)) {
    return null;
  }

  const parts: string[] = [];
  const firstLiteral = template.literals[0] ?? "";

  if (firstLiteral.length > 0) {
    parts.push(firstLiteral);
  }

  let currentLineLength = trailingLineLength(firstLiteral);
  let totalSubstituted = 0;

  for (let index = 0; index < template.tags.length; index += 1) {
    const compiledTag = template.tags[index];

    if (compiledTag === undefined) {
      return null;
    }

    const resolved = resolveCompiledHtmlMergeTagValue(compiledTag, context);

    if (LINE_BREAK_PATTERN.test(resolved)) {
      return null;
    }

    const nextLiteral = template.literals[index + 1] ?? "";

    if (resolved.length === 0) {
      appendNormalizedEmptyTagLiteral(parts, nextLiteral);
      currentLineLength = trailingLineLength(parts.at(-1) ?? "");
      continue;
    }

    totalSubstituted += resolved.length;

    if (totalSubstituted > MAX_PRECOMPILED_TEXT_VALUE_BYTES) {
      return null;
    }

    if (
      currentLineLength + resolved.length + leadingLineLength(nextLiteral) >
      HTML_TO_TEXT_WORDWRAP
    ) {
      return null;
    }

    parts.push(resolved);

    if (nextLiteral.length > 0) {
      parts.push(nextLiteral);
      currentLineLength = nextLiteral.includes("\n")
        ? trailingLineLength(nextLiteral)
        : currentLineLength + resolved.length + nextLiteral.length;
    } else {
      currentLineLength += resolved.length;
    }
  }

  return parts.join("").trim();
};

const prescanTrackableLinks = (
  html: string,
  internalOrigins: ReadonlySet<string>,
  mergeTags: readonly CompiledHtmlMergeTag[]
) => {
  const anchorTags = scanHtmlOpenTags(html, "a");

  if (mergeTags.length > 0 && sortedSpansOverlap(mergeTags, anchorTags)) {
    return null;
  }

  const links: PrescannedLink[] = [];

  for (const tag of anchorTags) {
    const hrefAttr = tag.attributes.find((attr) => attr.name === "href");

    if (hrefAttr === undefined || hrefAttr.value === null) {
      continue;
    }

    const decodedHref = decodeHtmlEntities(hrefAttr.value);
    const normalized = parseTrackableUrl(decodedHref);

    if (
      normalized === null ||
      isInternalMailquiltLink(normalized, internalOrigins)
    ) {
      continue;
    }

    links.push({
      end: hrefAttr.end,
      start: hrefAttr.start,
      url: normalized,
    });
  }

  return links satisfies readonly PrescannedLink[];
};

/** Pre-compiled Campaign or Automation Send Step template state shared across deliveries. */
export interface CompiledCampaignTemplate {
  readonly canTrack: boolean;
  readonly compiledHtmlMerge: CompiledHtmlMergeTemplate;
  readonly compiledSubjectMerge: CompiledSubjectMergeTemplate;
  readonly explicitText: string | null;
  readonly html: string;
  readonly htmlHasMergeTags: boolean;
  readonly precompiledText: PrecompiledTextTemplate | null;
  readonly prescannedClosingBodyIndex: number | undefined;
  readonly prescannedLinks: readonly PrescannedLink[] | null;
  readonly sharedSubject: string | null;
  readonly sharedText: string | null;
  readonly subject: string;
  readonly trackClicks: boolean;
  readonly trackingDomain: string | null;
  readonly trackOpens: boolean;
}

interface CachedTemplateEntry {
  readonly publicOrigin: string;
  readonly publicPagesOrigin: string;
  readonly template: CompiledCampaignTemplate;
}

const campaignTemplateCache = new Map<string, CachedTemplateEntry>();

const automationTemplateCache = new Map<string, CachedTemplateEntry>();

const matchesCachedTemplate = (
  entry: CachedTemplateEntry,
  input: {
    readonly canTrack: boolean;
    readonly explicitText: string | null;
    readonly html: string;
    readonly publicOrigin: string;
    readonly publicPagesOrigin: string;
    readonly subject: string;
    readonly trackClicks: boolean;
    readonly trackingDomain: string | null;
    readonly trackOpens: boolean;
  }
) => {
  const { template } = entry;

  return (
    entry.publicOrigin === input.publicOrigin &&
    entry.publicPagesOrigin === input.publicPagesOrigin &&
    template.canTrack === input.canTrack &&
    template.trackClicks === input.trackClicks &&
    template.trackOpens === input.trackOpens &&
    template.trackingDomain === input.trackingDomain &&
    template.explicitText === input.explicitText &&
    template.subject === input.subject &&
    template.html === input.html
  );
};

const getCachedTemplate = (
  cache: Map<string, CachedTemplateEntry>,
  cacheKey: string,
  input: {
    readonly canTrack: boolean;
    readonly explicitText: string | null;
    readonly html: string;
    readonly publicOrigin: string;
    readonly publicPagesOrigin: string;
    readonly subject: string;
    readonly trackClicks: boolean;
    readonly trackingDomain: string | null;
    readonly trackOpens: boolean;
  }
) => {
  const existing = cache.get(cacheKey);

  if (existing === undefined || !matchesCachedTemplate(existing, input)) {
    return null;
  }

  cache.delete(cacheKey);
  cache.set(cacheKey, existing);

  return existing.template;
};

const putCachedTemplate = (
  cache: Map<string, CachedTemplateEntry>,
  cacheKey: string,
  entry: CachedTemplateEntry
) => {
  if (cache.has(cacheKey)) {
    cache.delete(cacheKey);
  } else if (cache.size >= TEMPLATE_CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;

    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }

  cache.set(cacheKey, entry);
};

const compileTemplateWithCache = (
  cache: Map<string, CachedTemplateEntry>,
  input: {
    readonly cacheKey?: string;
    readonly canTrack: boolean;
    readonly explicitText: string | null;
    readonly html: string;
    readonly subject: string;
    readonly trackClicks: boolean;
    readonly trackingDomain: string | null;
    readonly trackOpens: boolean;
  }
) =>
  Effect.gen(function* compileTemplate() {
    let publicOrigin = "";
    let publicPagesOrigin = "";
    let trackingOrigin = "";

    if (input.canTrack && input.trackClicks) {
      ({ origin: publicOrigin } = yield* PublicUrl);
      ({ origin: publicPagesOrigin } = yield* PublicPagesUrl);
      trackingOrigin = yield* trackingOriginFor(input.trackingDomain);
    }

    if (input.cacheKey !== undefined) {
      const hit = getCachedTemplate(cache, input.cacheKey, {
        canTrack: input.canTrack,
        explicitText: input.explicitText,
        html: input.html,
        publicOrigin,
        publicPagesOrigin,
        subject: input.subject,
        trackClicks: input.trackClicks,
        trackingDomain: input.trackingDomain,
        trackOpens: input.trackOpens,
      });

      if (hit !== null) {
        return hit;
      }
    }

    const compiledHtmlMerge = compileHtmlMergeTags(input.html);
    const compiledSubjectMerge = compileSubjectMergeTags(input.subject);

    const htmlHasMergeTags =
      !compiledHtmlMerge.stateInvariant || compiledHtmlMerge.tags.length > 0;

    const sharedSubject =
      compiledSubjectMerge.tags.length === 0
        ? renderMergeTagsSubject(input.subject, {})
        : null;

    let sharedText: string | null = null;
    let precompiledText: PrecompiledTextTemplate | null = null;

    if (input.explicitText !== null) {
      sharedText = input.explicitText;
    } else if (htmlHasMergeTags) {
      precompiledText = precompileMergeTagPlainText(
        input.html,
        compiledHtmlMerge
      );
    } else {
      sharedText = plainTextOf(input.html);
    }

    let prescannedLinks: readonly PrescannedLink[] | null = null;
    let prescannedClosingBodyIndex: number | undefined;

    if (compiledHtmlMerge.stateInvariant) {
      const foundClosingBody = findLastClosingBodyIndex(input.html);

      if (
        foundClosingBody !== undefined &&
        !overlapsRanges(
          foundClosingBody,
          foundClosingBody + CLOSING_BODY_TAG_LENGTH,
          compiledHtmlMerge.tags
        )
      ) {
        prescannedClosingBodyIndex = foundClosingBody;
      }

      if (input.canTrack && input.trackClicks) {
        const internalOrigins = new Set([
          publicOrigin,
          publicPagesOrigin,
          trackingOrigin,
        ]);

        prescannedLinks = prescanTrackableLinks(
          input.html,
          internalOrigins,
          compiledHtmlMerge.tags
        );
      }
    }

    const compiled = {
      canTrack: input.canTrack,
      compiledHtmlMerge,
      compiledSubjectMerge,
      explicitText: input.explicitText,
      html: input.html,
      htmlHasMergeTags,
      precompiledText,
      prescannedClosingBodyIndex,
      prescannedLinks,
      sharedSubject,
      sharedText,
      subject: input.subject,
      trackClicks: input.trackClicks,
      trackingDomain: input.trackingDomain,
      trackOpens: input.trackOpens,
    } satisfies CompiledCampaignTemplate;

    if (input.cacheKey !== undefined) {
      putCachedTemplate(cache, input.cacheKey, {
        publicOrigin,
        publicPagesOrigin,
        template: compiled,
      });
    }

    return compiled;
  });

/**
 * Compiles a Campaign's subject, plain-text template, merge-tag spans,
 * trackable anchor offsets, and `</body>` insertion index ONCE (and caches
 * across batches via a bounded LRU when `cacheKey` is supplied) so recipients
 * avoid redundant HTML5 scans and `html-to-text` conversions.
 */
export const compileCampaignTemplate = (input: {
  readonly cacheKey?: string;
  readonly canTrack: boolean;
  readonly html: string;
  readonly subject: string;
  readonly trackClicks: boolean;
  readonly trackingDomain: string | null;
  readonly trackOpens: boolean;
}) =>
  compileTemplateWithCache(campaignTemplateCache, {
    ...input,
    explicitText: null,
  });

/**
 * Compiles and LRU-caches an immutable Automation Send Step template keyed by
 * `${organizationId}:${versionId}:${stepId}` (ADR 0026).
 */
export const compileAutomationStepTemplate = (input: {
  readonly cacheKey: string;
  readonly canTrack: boolean;
  readonly html: string;
  readonly subject: string;
  readonly text: string | null;
  readonly trackClicks: boolean;
  readonly trackingDomain: string | null;
  readonly trackOpens: boolean;
}) =>
  compileTemplateWithCache(automationTemplateCache, {
    ...input,
    explicitText: input.text,
  });

const clickTargetFor = (target: OpenTrackingTarget, url: string) =>
  ({
    ...target,
    url,
  }) satisfies ClickTrackingTarget;

const nextMergeTagReplacement = (
  tag: CompiledHtmlMergeTag,
  htmlLength: number,
  mergeContext: {
    readonly email: string;
    readonly fields: ContactFields;
  },
  state: {
    expansionLimitReached: boolean;
    mergedDelta: number;
    substitutions: number;
  }
) => {
  if (
    state.expansionLimitReached ||
    state.substitutions >= MAX_MERGE_TAG_SUBSTITUTIONS
  ) {
    state.expansionLimitReached = true;

    return "";
  }

  const candidate = resolveCompiledHtmlMergeTag(tag, mergeContext);

  const projectedLength =
    htmlLength + state.mergedDelta + candidate.length - (tag.end - tag.start);

  if (projectedLength > MAX_MERGE_TAG_HTML_LENGTH) {
    state.expansionLimitReached = true;

    return "";
  }

  state.substitutions += 1;

  return candidate;
};

const adjustClosingBodyIndex = (
  originalClosingBodyIndex: number | undefined,
  currentClosingBodyIndex: number | undefined,
  spanEnd: number,
  delta: number
) => {
  if (
    originalClosingBodyIndex === undefined ||
    currentClosingBodyIndex === undefined ||
    spanEnd > originalClosingBodyIndex
  ) {
    return currentClosingBodyIndex;
  }

  return currentClosingBodyIndex + delta;
};

const renderSinglePassHtml = (
  compiled: CompiledCampaignTemplate,
  mergeContext: {
    readonly email: string;
    readonly fields: ContactFields;
  },
  trackingTarget: OpenTrackingTarget
) =>
  Effect.gen(function* renderSinglePass() {
    const { html } = compiled;
    const { tags } = compiled.compiledHtmlMerge;

    const links =
      compiled.canTrack &&
      compiled.trackClicks &&
      compiled.prescannedLinks !== null
        ? compiled.prescannedLinks
        : [];

    const closingBodyIndex = compiled.prescannedClosingBodyIndex;

    if (tags.length === 0 && links.length === 0) {
      return { closingBodyIndex, html };
    }

    const parts: string[] = [];
    let cursor = 0;
    let tagIndex = 0;
    let linkIndex = 0;
    let adjustedClosingBodyIndex = closingBodyIndex;

    const mergeState = {
      expansionLimitReached: false,
      mergedDelta: 0,
      substitutions: 0,
    };

    while (tagIndex < tags.length || linkIndex < links.length) {
      const nextTag = tags[tagIndex];
      const nextLink = links[linkIndex];

      const useTag =
        nextTag !== undefined &&
        (nextLink === undefined || nextTag.start < nextLink.start);

      if (useTag) {
        tagIndex += 1;

        if (nextTag.start > cursor) {
          parts.push(html.slice(cursor, nextTag.start));
        }

        const replacement = nextMergeTagReplacement(
          nextTag,
          html.length,
          mergeContext,
          mergeState
        );

        if (replacement.length > 0) {
          parts.push(replacement);
        }

        const delta = replacement.length - (nextTag.end - nextTag.start);

        mergeState.mergedDelta += delta;
        adjustedClosingBodyIndex = adjustClosingBodyIndex(
          closingBodyIndex,
          adjustedClosingBodyIndex,
          nextTag.end,
          delta
        );
        cursor = nextTag.end;
      } else if (nextLink !== undefined) {
        linkIndex += 1;

        if (nextLink.start > cursor) {
          parts.push(html.slice(cursor, nextLink.start));
        }

        const trackedUrl = yield* clickTrackingUrl(
          clickTargetFor(trackingTarget, nextLink.url),
          compiled.trackingDomain
        ).pipe(Effect.orDie);

        const replacement = `href="${escapeHtml(trackedUrl)}"`;

        parts.push(replacement);
        adjustedClosingBodyIndex = adjustClosingBodyIndex(
          closingBodyIndex,
          adjustedClosingBodyIndex,
          nextLink.end,
          replacement.length - (nextLink.end - nextLink.start)
        );
        cursor = nextLink.end;
      }
    }

    if (cursor < html.length) {
      parts.push(html.slice(cursor));
    }

    return {
      closingBodyIndex: adjustedClosingBodyIndex,
      html: parts.join(""),
    };
  });

const renderCompiledEmailForTarget = (
  compiled: CompiledCampaignTemplate,
  input: {
    readonly addressLine: string | null;
    readonly email: string;
    readonly fields: ContactFields;
    readonly preferencesUrl: string;
    readonly trackingTarget: OpenTrackingTarget;
    readonly unsubscribeUrl: string;
  }
) =>
  Effect.gen(function* renderRecipientEmail() {
    const mergeContext = {
      email: input.email,
      fields: input.fields,
    };

    const subject =
      compiled.sharedSubject ??
      renderCompiledSubjectMergeTags(
        compiled.subject,
        compiled.compiledSubjectMerge,
        mergeContext
      );

    const canSinglePass =
      compiled.compiledHtmlMerge.stateInvariant &&
      (!(compiled.canTrack && compiled.trackClicks) ||
        compiled.prescannedLinks !== null);

    let mergedHtml: string | null = null;
    let bodyHtml: string;
    let closingBodyIndex: number | undefined;

    if (canSinglePass) {
      const rendered = yield* renderSinglePassHtml(
        compiled,
        mergeContext,
        input.trackingTarget
      );

      bodyHtml = rendered.html;
      ({ closingBodyIndex } = rendered);
    } else {
      mergedHtml = compiled.compiledHtmlMerge.stateInvariant
        ? renderCompiledHtmlMergeTags(
            compiled.html,
            compiled.compiledHtmlMerge,
            mergeContext
          )
        : renderMergeTagsHtml(compiled.html, mergeContext);

      bodyHtml = mergedHtml;

      if (compiled.canTrack && compiled.trackClicks) {
        bodyHtml = yield* rewriteLinksForTracking(mergedHtml, {
          ...input.trackingTarget,
          trackingDomain: compiled.trackingDomain,
        });
      }

      closingBodyIndex = findLastClosingBodyIndex(bodyHtml);
    }

    let plainBody: string;

    if (compiled.sharedText === null) {
      const precompiled =
        compiled.precompiledText === null
          ? null
          : renderPrecompiledPlainText(compiled.precompiledText, mergeContext);

      if (precompiled === null) {
        const plainSource =
          mergedHtml ??
          (compiled.compiledHtmlMerge.stateInvariant
            ? renderCompiledHtmlMergeTags(
                compiled.html,
                compiled.compiledHtmlMerge,
                mergeContext
              )
            : renderMergeTagsHtml(compiled.html, mergeContext));

        plainBody = plainTextOf(plainSource);
      } else {
        plainBody = precompiled;
      }
    } else {
      plainBody = compiled.sharedText;
    }

    const footer = {
      addressLine: input.addressLine,
      preferencesUrl: input.preferencesUrl,
      unsubscribeUrl: input.unsubscribeUrl,
    };

    const footerHtml = withFooterHtml("", footer);

    let pixelHtml = "";

    if (compiled.canTrack && compiled.trackOpens) {
      const openUrl = yield* openTrackingUrl(
        input.trackingTarget,
        compiled.trackingDomain
      );

      pixelHtml = injectOpenPixel("", openUrl);
    }

    const insertion = `${footerHtml}${pixelHtml}`;

    const html =
      closingBodyIndex === undefined
        ? `${bodyHtml}${insertion}`
        : `${bodyHtml.slice(0, closingBodyIndex)}${insertion}${bodyHtml.slice(closingBodyIndex)}`;

    return {
      html,
      subject,
      text: withFooterText(plainBody, footer),
    };
  });

/**
 * Renders one Campaign recipient's subject, HTML (with click tracking, Campaign
 * footer, and open-tracking pixel), and plain-text body using a pre-compiled
 * template.
 */
export const renderCompiledCampaignEmail = (
  compiled: CompiledCampaignTemplate,
  input: {
    readonly addressLine: string | null;
    readonly campaignId: CampaignId;
    readonly contactId: ContactId;
    readonly email: string;
    readonly fields: ContactFields;
    readonly organizationId: OrganizationId;
    readonly preferencesUrl: string;
    readonly unsubscribeUrl: string;
  }
) =>
  renderCompiledEmailForTarget(compiled, {
    addressLine: input.addressLine,
    email: input.email,
    fields: input.fields,
    preferencesUrl: input.preferencesUrl,
    trackingTarget: {
      campaignId: input.campaignId,
      contactId: input.contactId,
      organizationId: input.organizationId,
    },
    unsubscribeUrl: input.unsubscribeUrl,
  });

/**
 * Renders one Automation Send Step delivery's subject, HTML (with click
 * tracking, footer, and open-tracking pixel), and plain-text body using a
 * pre-compiled immutable Send Step template.
 */
export const renderCompiledAutomationEmail = (
  compiled: CompiledCampaignTemplate,
  input: {
    readonly addressLine: string | null;
    readonly automationRunId: AutomationRunId;
    readonly automationStepId: StepId;
    readonly contactId: ContactId;
    readonly email: string;
    readonly fields: ContactFields;
    readonly organizationId: OrganizationId;
    readonly preferencesUrl: string;
    readonly unsubscribeUrl: string;
  }
) =>
  renderCompiledEmailForTarget(compiled, {
    addressLine: input.addressLine,
    email: input.email,
    fields: input.fields,
    preferencesUrl: input.preferencesUrl,
    trackingTarget: {
      automationRunId: input.automationRunId,
      automationStepId: input.automationStepId,
      contactId: input.contactId,
      organizationId: input.organizationId,
    },
    unsubscribeUrl: input.unsubscribeUrl,
  });
