import type {
  AutomationRunId,
  CampaignId,
  CompiledHtmlMergeTag,
  CompiledHtmlMergeTemplate,
  CompiledSubjectMergeTemplate,
  CompiledTextMergeTemplate,
  ContactFields,
  ContactId,
  MergeTagEventData,
  MergeTagEventValue,
  OrganizationId,
  RecipientLocale,
  StepId,
  UtmConfig,
} from "@repo/domain";
import {
  applyUtmParametersToHtml,
  applyUtmParametersToText,
  compileHtmlMergeTags,
  compileSubjectMergeTags,
  compileTextMergeTags,
  DEFAULT_RECIPIENT_LOCALE,
  escapeHtml,
  findLastClosingBodyIndex,
  MAX_MERGE_TAG_HTML_LENGTH,
  MAX_MERGE_TAG_SUBSTITUTIONS,
  normalizePreheaderText,
  renderCompiledHtmlMergeTags,
  renderCompiledSubjectMergeTags,
  renderCompiledTextMergeTags,
  renderMergeTagsSubject,
  resolveCompiledHtmlMergeTag,
  resolveCompiledHtmlMergeTagValue,
  scanHtmlOpenTags,
  withDocumentLocaleHtml,
  withFooterHtml,
  withFooterText,
  withPreheaderHtml,
} from "@repo/domain";
import { Effect, Schema } from "effect";

import {
  clickTrackingUrl,
  decodeHtmlEntities,
  injectOpenPixel,
  isInternalMailquiltLink,
  openTrackingUrl,
  parseTrackableUrl,
  rewriteLinksForTracking,
  trackingOriginFor,
} from "../delivery/tracking.ts";
import type {
  ClickTrackingTarget,
  OpenTrackingTarget,
} from "../delivery/tracking.ts";
import { PublicPagesUrl, PublicUrl } from "../instance/instance-config.ts";
import { plainTextOf } from "../shared/plain-text.ts";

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
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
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

const isRecordValue = (value: MergeTagEventValue): value is MergeTagEventData =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const hasLineBreaksInRecord = (record: MergeTagEventData, depth = 0) => {
  if (depth > 8) {
    return true;
  }

  for (const value of Object.values(record)) {
    if (isString(value) && LINE_BREAK_PATTERN.test(value)) {
      return true;
    }

    if (isRecordValue(value) && hasLineBreaksInRecord(value, depth + 1)) {
      return true;
    }
  }

  return false;
};

const hasLineBreaksInContext = (context: {
  readonly email: string;
  readonly event?: MergeTagEventData | null | undefined;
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

  if (
    context.event !== undefined &&
    context.event !== null &&
    hasLineBreaksInRecord(context.event)
  ) {
    return true;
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
    readonly event?: MergeTagEventData | null | undefined;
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
  readonly compiledExplicitTextMerge: CompiledTextMergeTemplate | null;
  readonly compiledHtmlMerge: CompiledHtmlMergeTemplate;
  readonly compiledPreheaderMerge: CompiledSubjectMergeTemplate | null;
  readonly compiledSubjectMerge: CompiledSubjectMergeTemplate;
  readonly explicitText: string | null;
  readonly html: string;
  readonly htmlHasMergeTags: boolean;
  readonly internalOrigins: ReadonlySet<string>;
  readonly precompiledText: PrecompiledTextTemplate | null;
  readonly preheader: string | null;
  readonly prescannedClosingBodyIndex: number | undefined;
  readonly prescannedLinks: readonly PrescannedLink[] | null;
  readonly publicPagesDomain: string | null;
  readonly rawHtml: string;
  readonly sharedPreheader: string | null;
  readonly sharedSubject: string | null;
  readonly sharedText: string | null;
  readonly subject: string;
  readonly trackClicks: boolean;
  readonly trackingDomain: string | null;
  readonly trackOpens: boolean;
  readonly utmConfig: UtmConfig | null;
  readonly utmConfigKey: string;
  readonly utmPreApplied: boolean;
}

interface CachedTemplateEntry {
  readonly publicOrigin: string;
  readonly publicPagesOrigin: string;
  readonly template: CompiledCampaignTemplate;
}

const campaignTemplateCache = new Map<string, CachedTemplateEntry>();

const automationTemplateCache = new Map<string, CachedTemplateEntry>();

const utmCacheKeyOf = (utmConfig: UtmConfig | null) =>
  utmConfig === null ? "" : JSON.stringify(utmConfig);

const matchesCachedTemplate = (
  entry: CachedTemplateEntry,
  input: {
    readonly canTrack: boolean;
    readonly explicitText: string | null;
    readonly html: string;
    readonly preheader: string | null;
    readonly publicOrigin: string;
    readonly publicPagesDomain: string | null;
    readonly publicPagesOrigin: string;
    readonly subject: string;
    readonly trackClicks: boolean;
    readonly trackingDomain: string | null;
    readonly trackOpens: boolean;
    readonly utmConfigKey: string;
  }
) => {
  const { template } = entry;

  return (
    entry.publicOrigin === input.publicOrigin &&
    entry.publicPagesOrigin === input.publicPagesOrigin &&
    template.publicPagesDomain === input.publicPagesDomain &&
    template.canTrack === input.canTrack &&
    template.trackClicks === input.trackClicks &&
    template.trackOpens === input.trackOpens &&
    template.trackingDomain === input.trackingDomain &&
    template.explicitText === input.explicitText &&
    template.preheader === input.preheader &&
    template.subject === input.subject &&
    template.rawHtml === input.html &&
    template.utmConfigKey === input.utmConfigKey
  );
};

const getCachedTemplate = (
  cache: Map<string, CachedTemplateEntry>,
  cacheKey: string,
  input: {
    readonly canTrack: boolean;
    readonly explicitText: string | null;
    readonly html: string;
    readonly preheader: string | null;
    readonly publicOrigin: string;
    readonly publicPagesDomain: string | null;
    readonly publicPagesOrigin: string;
    readonly subject: string;
    readonly trackClicks: boolean;
    readonly trackingDomain: string | null;
    readonly trackOpens: boolean;
    readonly utmConfigKey: string;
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

const resolveCompilationOrigins = (
  needsOrigins: boolean,
  trackingDomain: string | null,
  publicPagesDomain: string | null
) =>
  Effect.gen(function* loadOrigins() {
    if (!needsOrigins) {
      return {
        internalOrigins: new Set<string>(),
        publicOrigin: "",
        publicPagesOrigin: "",
        trackingOrigin: "",
      };
    }

    const { origin: publicOrigin } = yield* PublicUrl;
    const { origin: publicPagesOrigin } = yield* PublicPagesUrl;
    const trackingOrigin = yield* trackingOriginFor(trackingDomain);

    const customPublicPagesOrigin =
      publicPagesDomain !== null && publicPagesDomain !== ""
        ? `https://${publicPagesDomain}`
        : "";

    const internalOrigins = new Set(
      [
        publicOrigin,
        publicPagesOrigin,
        trackingOrigin,
        customPublicPagesOrigin,
      ].filter((origin) => origin !== "")
    );

    return { internalOrigins, publicOrigin, publicPagesOrigin, trackingOrigin };
  });

const resolveEffectiveHtmlAndMerge = (
  html: string,
  utmConfig: UtmConfig | null,
  internalOrigins: ReadonlySet<string>
) => {
  const utmEnabled = utmConfig !== null && utmConfig.enabled;
  const initialMerge = compileHtmlMergeTags(html);
  const initialAnchors = utmEnabled ? scanHtmlOpenTags(html, "a") : [];

  const utmCanPreApply =
    utmEnabled &&
    initialMerge.stateInvariant &&
    !(
      initialMerge.tags.length > 0 &&
      sortedSpansOverlap(initialMerge.tags, initialAnchors)
    );

  const effectiveHtml = utmCanPreApply
    ? applyUtmParametersToHtml(html, utmConfig, { internalOrigins })
    : html;

  const compiledHtmlMerge = utmCanPreApply
    ? compileHtmlMergeTags(effectiveHtml)
    : initialMerge;

  return { compiledHtmlMerge, effectiveHtml, utmCanPreApply };
};

const resolveCompiledTextStrategy = (input: {
  readonly compiledHtmlMerge: ReturnType<typeof compileHtmlMergeTags>;
  readonly effectiveHtml: string;
  readonly explicitText: string | null;
  readonly htmlHasMergeTags: boolean;
  readonly internalOrigins: ReadonlySet<string>;
  readonly utmCanPreApply: boolean;
  readonly utmConfig: UtmConfig | null;
}) => {
  const utmEnabled = input.utmConfig !== null && input.utmConfig.enabled;
  let sharedText: string | null = null;
  let precompiledText: PrecompiledTextTemplate | null = null;
  let compiledExplicitTextMerge: CompiledTextMergeTemplate | null = null;

  if (input.explicitText !== null) {
    const compiledText = compileTextMergeTags(input.explicitText);

    if (compiledText.tags.length === 0 && !compiledText.hasLiquid) {
      sharedText = utmEnabled
        ? applyUtmParametersToText(input.explicitText, input.utmConfig, {
            internalOrigins: input.internalOrigins,
          })
        : input.explicitText;
    } else {
      compiledExplicitTextMerge = compiledText;
    }
  } else if (input.htmlHasMergeTags) {
    if (!utmEnabled || input.utmCanPreApply) {
      precompiledText = precompileMergeTagPlainText(
        input.effectiveHtml,
        input.compiledHtmlMerge
      );
    }
  } else {
    sharedText = plainTextOf(input.effectiveHtml);
  }

  return { compiledExplicitTextMerge, precompiledText, sharedText };
};

const resolvePrescannedLayout = (input: {
  readonly canTrack: boolean;
  readonly compiledHtmlMerge: ReturnType<typeof compileHtmlMergeTags>;
  readonly effectiveHtml: string;
  readonly internalOrigins: ReadonlySet<string>;
  readonly trackClicks: boolean;
  readonly utmCanPreApply: boolean;
  readonly utmEnabled: boolean;
}) => {
  let prescannedLinks: readonly PrescannedLink[] | null = null;
  let prescannedClosingBodyIndex: number | undefined;

  if (
    input.compiledHtmlMerge.stateInvariant &&
    (!input.utmEnabled || input.utmCanPreApply)
  ) {
    const foundClosingBody = findLastClosingBodyIndex(input.effectiveHtml);

    if (
      foundClosingBody !== undefined &&
      !overlapsRanges(
        foundClosingBody,
        foundClosingBody + CLOSING_BODY_TAG_LENGTH,
        input.compiledHtmlMerge.tags
      )
    ) {
      prescannedClosingBodyIndex = foundClosingBody;
    }

    if (input.canTrack && input.trackClicks) {
      prescannedLinks = prescanTrackableLinks(
        input.effectiveHtml,
        input.internalOrigins,
        input.compiledHtmlMerge.tags
      );
    }
  }

  return { prescannedClosingBodyIndex, prescannedLinks };
};

const compileTemplateWithCache = (
  cache: Map<string, CachedTemplateEntry>,
  input: {
    readonly cacheKey?: string;
    readonly canTrack: boolean;
    readonly explicitText: string | null;
    readonly html: string;
    readonly preheader?: string | null;
    readonly publicPagesDomain?: string | null | undefined;
    readonly subject: string;
    readonly trackClicks: boolean;
    readonly trackingDomain: string | null;
    readonly trackOpens: boolean;
    readonly utmConfig?: UtmConfig | null | undefined;
  }
) =>
  Effect.gen(function* compileTemplate() {
    const preheader = input.preheader ?? null;
    const publicPagesDomain = input.publicPagesDomain ?? null;
    const utmConfig = input.utmConfig ?? null;
    const utmConfigKey = utmCacheKeyOf(utmConfig);
    const utmEnabled = utmConfig !== null && utmConfig.enabled;

    const { internalOrigins, publicOrigin, publicPagesOrigin } =
      yield* resolveCompilationOrigins(
        (input.canTrack && input.trackClicks) || utmEnabled,
        input.trackingDomain,
        publicPagesDomain
      );

    if (input.cacheKey !== undefined) {
      const hit = getCachedTemplate(cache, input.cacheKey, {
        canTrack: input.canTrack,
        explicitText: input.explicitText,
        html: input.html,
        preheader,
        publicOrigin,
        publicPagesDomain,
        publicPagesOrigin,
        subject: input.subject,
        trackClicks: input.trackClicks,
        trackingDomain: input.trackingDomain,
        trackOpens: input.trackOpens,
        utmConfigKey,
      });

      if (hit !== null) {
        return hit;
      }
    }

    const { compiledHtmlMerge, effectiveHtml, utmCanPreApply } =
      resolveEffectiveHtmlAndMerge(input.html, utmConfig, internalOrigins);

    const compiledSubjectMerge = compileSubjectMergeTags(input.subject);

    const compiledPreheaderMerge =
      preheader === null ? null : compileSubjectMergeTags(preheader);

    const htmlHasMergeTags =
      !compiledHtmlMerge.stateInvariant || compiledHtmlMerge.tags.length > 0;

    const sharedSubject =
      compiledSubjectMerge.tags.length === 0 && !compiledSubjectMerge.hasLiquid
        ? renderMergeTagsSubject(input.subject, {})
        : null;

    const sharedPreheader = resolveStaticPreheader(
      preheader,
      compiledPreheaderMerge
    );

    const { compiledExplicitTextMerge, precompiledText, sharedText } =
      resolveCompiledTextStrategy({
        compiledHtmlMerge,
        effectiveHtml,
        explicitText: input.explicitText,
        htmlHasMergeTags,
        internalOrigins,
        utmCanPreApply,
        utmConfig,
      });

    const { prescannedClosingBodyIndex, prescannedLinks } =
      resolvePrescannedLayout({
        canTrack: input.canTrack,
        compiledHtmlMerge,
        effectiveHtml,
        internalOrigins,
        trackClicks: input.trackClicks,
        utmCanPreApply,
        utmEnabled,
      });

    const compiled = {
      canTrack: input.canTrack,
      compiledExplicitTextMerge,
      compiledHtmlMerge,
      compiledPreheaderMerge,
      compiledSubjectMerge,
      explicitText: input.explicitText,
      html: effectiveHtml,
      htmlHasMergeTags,
      internalOrigins,
      precompiledText,
      preheader,
      prescannedClosingBodyIndex,
      prescannedLinks,
      publicPagesDomain,
      rawHtml: input.html,
      sharedPreheader,
      sharedSubject,
      sharedText,
      subject: input.subject,
      trackClicks: input.trackClicks,
      trackingDomain: input.trackingDomain,
      trackOpens: input.trackOpens,
      utmConfig,
      utmConfigKey,
      utmPreApplied: utmCanPreApply,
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

const resolveStaticPreheader = (
  preheader: string | null,
  compiled: ReturnType<typeof compileSubjectMergeTags> | null
) =>
  preheader !== null &&
  compiled !== null &&
  compiled.tags.length === 0 &&
  !compiled.hasLiquid
    ? normalizePreheaderText(renderMergeTagsSubject(preheader, {}))
    : null;

const resolveRenderedPreheader = (
  compiled: CompiledCampaignTemplate,
  mergeContext: {
    readonly email: string;
    readonly event?: MergeTagEventData | null | undefined;
    readonly fields: ContactFields;
  }
) => {
  if (compiled.sharedPreheader !== null) {
    return compiled.sharedPreheader;
  }

  if (compiled.preheader === null || compiled.compiledPreheaderMerge === null) {
    return null;
  }

  return normalizePreheaderText(
    renderCompiledSubjectMergeTags(
      compiled.preheader,
      compiled.compiledPreheaderMerge,
      mergeContext
    )
  );
};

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
  readonly preheader?: string | null;
  readonly publicPagesDomain?: string | null | undefined;
  readonly subject: string;
  readonly trackClicks: boolean;
  readonly trackingDomain: string | null;
  readonly trackOpens: boolean;
  readonly utmConfig?: UtmConfig | null;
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
  readonly preheader?: string | null;
  readonly publicPagesDomain?: string | null | undefined;
  readonly subject: string;
  readonly text: string | null;
  readonly trackClicks: boolean;
  readonly trackingDomain: string | null;
  readonly trackOpens: boolean;
  readonly utmConfig?: UtmConfig | null;
}) =>
  compileTemplateWithCache(automationTemplateCache, {
    ...input,
    explicitText: input.text,
  });

const clickTargetFor = (
  target: OpenTrackingTarget,
  url: string,
  linkIndex: number
) =>
  ({
    ...target,
    linkIndex,
    url,
  }) satisfies ClickTrackingTarget;

const nextMergeTagReplacement = (
  tag: CompiledHtmlMergeTag,
  htmlLength: number,
  mergeContext: {
    readonly email: string;
    readonly event?: MergeTagEventData | null | undefined;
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
    readonly event?: MergeTagEventData | null | undefined;
    readonly fields: ContactFields;
  },
  trackingTarget: OpenTrackingTarget,
  effectiveTrackClicks: boolean
) =>
  Effect.gen(function* renderSinglePass() {
    const { html } = compiled;
    const { tags } = compiled.compiledHtmlMerge;

    const links =
      effectiveTrackClicks && compiled.prescannedLinks !== null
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
          clickTargetFor(trackingTarget, nextLink.url, linkIndex - 1),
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

const renderRecipientHtmlBody = (
  compiled: CompiledCampaignTemplate,
  mergeContext: {
    readonly email: string;
    readonly event?: MergeTagEventData | null | undefined;
    readonly fields: ContactFields;
  },
  trackingTarget: OpenTrackingTarget,
  clickAllowed: boolean
) =>
  Effect.gen(function* renderBody() {
    const effectiveTrackClicks =
      compiled.canTrack && compiled.trackClicks && clickAllowed;

    const utmNeedsRuntime =
      compiled.utmConfig !== null &&
      compiled.utmConfig.enabled &&
      !compiled.utmPreApplied;

    const canSinglePass =
      !utmNeedsRuntime &&
      compiled.compiledHtmlMerge.stateInvariant &&
      (!effectiveTrackClicks || compiled.prescannedLinks !== null);

    if (canSinglePass) {
      const rendered = yield* renderSinglePassHtml(
        compiled,
        mergeContext,
        trackingTarget,
        effectiveTrackClicks
      );

      const mergedHtml: string | null = null;

      return {
        bodyHtml: rendered.html,
        closingBodyIndex: rendered.closingBodyIndex,
        mergedHtml,
      };
    }

    let mergedHtml = renderCompiledHtmlMergeTags(
      compiled.html,
      compiled.compiledHtmlMerge,
      mergeContext
    );

    if (utmNeedsRuntime) {
      mergedHtml = applyUtmParametersToHtml(mergedHtml, compiled.utmConfig, {
        internalOrigins: compiled.internalOrigins,
      });
    }

    const bodyHtml = effectiveTrackClicks
      ? yield* rewriteLinksForTracking(mergedHtml, {
          ...trackingTarget,
          publicPagesDomain: compiled.publicPagesDomain,
          trackingDomain: compiled.trackingDomain,
        })
      : mergedHtml;

    return {
      bodyHtml,
      closingBodyIndex: findLastClosingBodyIndex(bodyHtml),
      mergedHtml,
    };
  });

const renderCompiledEmailForTarget = (
  compiled: CompiledCampaignTemplate,
  input: {
    readonly addressLine: string | null;
    readonly clickAllowed?: boolean | undefined;
    readonly email: string;
    readonly event?: MergeTagEventData | null | undefined;
    readonly fields: ContactFields;
    readonly legalFooter?: string | null | undefined;
    readonly locale?: RecipientLocale | undefined;
    readonly openAllowed?: boolean | undefined;
    readonly preferencesUrl: string;
    readonly trackingTarget: OpenTrackingTarget;
    readonly unsubscribeUrl: string;
  }
) =>
  Effect.gen(function* renderRecipientEmail() {
    const openAllowed = input.openAllowed ?? true;
    const clickAllowed = input.clickAllowed ?? true;

    const mergeContext = {
      email: input.email,
      event: input.event,
      fields: input.fields,
    };

    const subject =
      compiled.sharedSubject ??
      renderCompiledSubjectMergeTags(
        compiled.subject,
        compiled.compiledSubjectMerge,
        mergeContext
      );

    const { bodyHtml, closingBodyIndex, mergedHtml } =
      yield* renderRecipientHtmlBody(
        compiled,
        mergeContext,
        input.trackingTarget,
        clickAllowed
      );

    let plainBody: string;

    if (compiled.sharedText !== null) {
      plainBody = compiled.sharedText;
    } else if (
      compiled.explicitText !== null &&
      compiled.compiledExplicitTextMerge !== null
    ) {
      const renderedText = renderCompiledTextMergeTags(
        compiled.explicitText,
        compiled.compiledExplicitTextMerge,
        mergeContext
      );

      plainBody =
        compiled.utmConfig !== null && compiled.utmConfig.enabled
          ? applyUtmParametersToText(renderedText, compiled.utmConfig, {
              internalOrigins: compiled.internalOrigins,
            })
          : renderedText;
    } else {
      const precompiled =
        compiled.precompiledText === null
          ? null
          : renderPrecompiledPlainText(compiled.precompiledText, mergeContext);

      if (precompiled === null) {
        const plainSource =
          mergedHtml ??
          renderCompiledHtmlMergeTags(
            compiled.html,
            compiled.compiledHtmlMerge,
            mergeContext
          );

        plainBody = plainTextOf(plainSource);
      } else {
        plainBody = precompiled;
      }
    }

    const locale = input.locale ?? DEFAULT_RECIPIENT_LOCALE;

    const footer = {
      addressLine: input.addressLine,
      legalFooter: input.legalFooter,
      locale,
      preferencesUrl: input.preferencesUrl,
      unsubscribeUrl: input.unsubscribeUrl,
    };

    const footerHtml = withFooterHtml("", footer);

    let pixelHtml = "";

    if (compiled.canTrack && compiled.trackOpens && openAllowed) {
      const openUrl = yield* openTrackingUrl(
        input.trackingTarget,
        compiled.trackingDomain
      );

      pixelHtml = injectOpenPixel("", openUrl);
    }

    const insertion = `${footerHtml}${pixelHtml}`;

    const mergedWithFooter =
      closingBodyIndex === undefined
        ? `${bodyHtml}${insertion}`
        : `${bodyHtml.slice(0, closingBodyIndex)}${insertion}${bodyHtml.slice(closingBodyIndex)}`;

    const renderedPreheader = resolveRenderedPreheader(compiled, mergeContext);

    const html = withDocumentLocaleHtml(
      withPreheaderHtml(mergedWithFooter, renderedPreheader),
      locale
    );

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
    readonly clickAllowed?: boolean | undefined;
    readonly contactId: ContactId;
    readonly email: string;
    readonly fields: ContactFields;
    readonly legalFooter?: string | null | undefined;
    readonly locale?: RecipientLocale | undefined;
    readonly openAllowed?: boolean | undefined;
    readonly organizationId: OrganizationId;
    readonly preferencesUrl: string;
    readonly unsubscribeUrl: string;
  }
) =>
  renderCompiledEmailForTarget(compiled, {
    addressLine: input.addressLine,
    clickAllowed: input.clickAllowed,
    email: input.email,
    fields: input.fields,
    legalFooter: input.legalFooter,
    locale: input.locale,
    openAllowed: input.openAllowed,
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
    readonly clickAllowed?: boolean | undefined;
    readonly contactId: ContactId;
    readonly email: string;
    readonly event?: MergeTagEventData | null | undefined;
    readonly fields: ContactFields;
    readonly legalFooter?: string | null | undefined;
    readonly locale?: RecipientLocale | undefined;
    readonly openAllowed?: boolean | undefined;
    readonly organizationId: OrganizationId;
    readonly preferencesUrl: string;
    readonly unsubscribeUrl: string;
  }
) =>
  renderCompiledEmailForTarget(compiled, {
    addressLine: input.addressLine,
    clickAllowed: input.clickAllowed,
    email: input.email,
    event: input.event,
    fields: input.fields,
    legalFooter: input.legalFooter,
    locale: input.locale,
    openAllowed: input.openAllowed,
    preferencesUrl: input.preferencesUrl,
    trackingTarget: {
      automationRunId: input.automationRunId,
      automationStepId: input.automationStepId,
      contactId: input.contactId,
      organizationId: input.organizationId,
    },
    unsubscribeUrl: input.unsubscribeUrl,
  });
