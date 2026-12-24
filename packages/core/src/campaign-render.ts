import type {
  CampaignId,
  ContactFields,
  ContactId,
  OrganizationId,
} from "@repo/domain";
import {
  escapeHtml,
  findLastClosingBodyIndex,
  renderMergeTagsHtml,
  renderMergeTagsSubject,
  scanHtmlOpenTags,
  withFooterHtml,
  withFooterText,
} from "@repo/domain";
import { Effect, Option, Schema } from "effect";
import { HttpClientRequest } from "effect/http";

import { plainTextOf } from "./plain-text.ts";
import { PublicPagesUrl } from "./public-pages-url.ts";
import { PublicUrl } from "./public-url.ts";
import {
  clickTrackingUrl,
  injectOpenPixel,
  openTrackingUrl,
  parseTrackableUrl,
  rewriteLinksForTracking,
  trackingOriginFor,
} from "./tracking.ts";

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

const LINE_BREAK_PATTERN = /[\r\n]/u;

const TAG_NAME_DELIMITER = /[\s/]/u;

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
  const parsed = HttpClientRequest.toUrl(HttpClientRequest.get(href));

  if (Option.isNone(parsed)) {
    return false;
  }

  const { origin, pathname } = parsed.value;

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
  readonly tags: readonly string[];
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

const precompileMergeTagPlainText = (html: string) => {
  if (html.includes(PLACEHOLDER_START) || html.includes(PLACEHOLDER_END)) {
    return null;
  }

  const unsafeRanges = collectUnsafeRanges(html);
  const rawTags: string[] = [];
  const replacedParts: string[] = [];
  let cursor = 0;

  while (cursor < html.length) {
    const open = html.indexOf("{{", cursor);

    if (open === -1) {
      replacedParts.push(html.slice(cursor));
      break;
    }

    const close = html.indexOf("}}", open + 2);

    if (close === -1) {
      return null;
    }

    const end = close + 2;

    if (overlapsRanges(open, end, unsafeRanges)) {
      return null;
    }

    if (rawTags.length >= MAX_PRECOMPILED_MERGE_TAGS) {
      return null;
    }

    const rawTag = html.slice(open, end);

    if (LINE_BREAK_PATTERN.test(rawTag) || rawTag.slice(2, -2).includes("{{")) {
      return null;
    }

    const index = rawTags.length;

    rawTags.push(rawTag);
    replacedParts.push(
      html.slice(cursor, open),
      `${PLACEHOLDER_START}${index}${PLACEHOLDER_END}`
    );
    cursor = end;
  }

  if (rawTags.length === 0) {
    return null;
  }

  const converted = plainTextOf(replacedParts.join(""));
  const literals: string[] = [];
  const tags: string[] = [];
  let textCursor = 0;

  for (const match of converted.matchAll(PLACEHOLDER_PATTERN)) {
    const matchIndex = match.index;
    const tagIndex = Number(match.groups?.index);
    const rawTag = rawTags[tagIndex];

    if (rawTag === undefined) {
      return null;
    }

    literals.push(converted.slice(textCursor, matchIndex));
    tags.push(rawTag);
    textCursor = matchIndex + match[0].length;
  }

  literals.push(converted.slice(textCursor));

  return { literals, tags };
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

  const parts: string[] = [template.literals[0] ?? ""];
  let totalSubstituted = 0;

  for (let index = 0; index < template.tags.length; index += 1) {
    const rawTag = template.tags[index] ?? "";
    const resolved = renderMergeTagsSubject(rawTag, context);

    if (resolved.length === 0) {
      return null;
    }

    totalSubstituted += resolved.length;

    if (totalSubstituted > MAX_PRECOMPILED_TEXT_VALUE_BYTES) {
      return null;
    }

    parts.push(resolved, template.literals[index + 1] ?? "");
  }

  return parts.join("").trim();
};

const prescanTrackableLinks = (
  html: string,
  internalOrigins: ReadonlySet<string>
) => {
  const anchorTags = scanHtmlOpenTags(html, "a");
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

/** Pre-compiled per-batch Campaign template state shared across all recipients in one batch. */
export interface CompiledCampaignTemplate {
  readonly canTrack: boolean;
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

/**
 * Compiles a Campaign batch's subject, plain-text template, trackable anchor
 * offsets, and `</body>` insertion index ONCE per batch so every recipient in
 * the batch avoids redundant HTML5 scans and `html-to-text` conversions.
 */
export const compileCampaignTemplate = (input: {
  readonly canTrack: boolean;
  readonly html: string;
  readonly subject: string;
  readonly trackClicks: boolean;
  readonly trackingDomain: string | null;
  readonly trackOpens: boolean;
}) =>
  Effect.gen(function* compileTemplate() {
    const htmlHasMergeTags = input.html.includes("{{");
    const subjectHasMergeTags = input.subject.includes("{{");

    const sharedSubject = subjectHasMergeTags
      ? null
      : renderMergeTagsSubject(input.subject, {});

    const sharedText = htmlHasMergeTags ? null : plainTextOf(input.html);

    const precompiledText = htmlHasMergeTags
      ? precompileMergeTagPlainText(input.html)
      : null;

    let prescannedLinks: readonly PrescannedLink[] | null = null;
    let prescannedClosingBodyIndex: number | undefined;

    if (!htmlHasMergeTags) {
      prescannedClosingBodyIndex = findLastClosingBodyIndex(input.html);

      if (input.canTrack && input.trackClicks) {
        const { origin: publicOrigin } = yield* PublicUrl;
        const { origin: publicPagesOrigin } = yield* PublicPagesUrl;
        const trackingOrigin = yield* trackingOriginFor(input.trackingDomain);

        const internalOrigins = new Set([
          publicOrigin,
          publicPagesOrigin,
          trackingOrigin,
        ]);

        prescannedLinks = prescanTrackableLinks(input.html, internalOrigins);
      }
    }

    return {
      canTrack: input.canTrack,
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
  });

const applyPrescannedLinkRewrites = (
  html: string,
  links: readonly PrescannedLink[],
  closingBodyIndex: number | undefined,
  target: {
    readonly campaignId: CampaignId;
    readonly contactId: ContactId;
    readonly organizationId: OrganizationId;
    readonly trackingDomain: string | null;
  }
) =>
  Effect.gen(function* rewritePrescanned() {
    if (links.length === 0) {
      return { closingBodyIndex, html };
    }

    const parts: string[] = [];
    let cursor = 0;
    let adjustedClosingBodyIndex = closingBodyIndex;

    for (const link of links) {
      const trackedUrl = yield* clickTrackingUrl(
        {
          campaignId: target.campaignId,
          contactId: target.contactId,
          organizationId: target.organizationId,
          url: link.url,
        },
        target.trackingDomain
      ).pipe(Effect.orDie);

      const replacement = `href="${escapeHtml(trackedUrl)}"`;

      if (
        closingBodyIndex !== undefined &&
        adjustedClosingBodyIndex !== undefined &&
        link.end <= closingBodyIndex
      ) {
        adjustedClosingBodyIndex +=
          replacement.length - (link.end - link.start);
      }

      parts.push(html.slice(cursor, link.start), replacement);
      cursor = link.end;
    }

    parts.push(html.slice(cursor));

    return {
      closingBodyIndex: adjustedClosingBodyIndex,
      html: parts.join(""),
    };
  });

/**
 * Renders one recipient's subject, HTML (with click tracking, Campaign footer,
 * and open-tracking pixel), and plain-text body using a pre-compiled batch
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
  Effect.gen(function* renderRecipientEmail() {
    const mergeContext = {
      email: input.email,
      fields: input.fields,
    };

    const subject =
      compiled.sharedSubject ??
      renderMergeTagsSubject(compiled.subject, mergeContext);

    let mergedHtml: string;
    let bodyHtml: string;
    let closingBodyIndex: number | undefined;

    if (compiled.htmlHasMergeTags) {
      mergedHtml = renderMergeTagsHtml(compiled.html, mergeContext);
      bodyHtml = mergedHtml;

      if (compiled.canTrack && compiled.trackClicks) {
        bodyHtml = yield* rewriteLinksForTracking(mergedHtml, {
          campaignId: input.campaignId,
          contactId: input.contactId,
          organizationId: input.organizationId,
          trackingDomain: compiled.trackingDomain,
        });
      }

      closingBodyIndex = findLastClosingBodyIndex(bodyHtml);
    } else if (compiled.prescannedLinks === null) {
      mergedHtml = compiled.html;
      bodyHtml = compiled.html;
      closingBodyIndex = compiled.prescannedClosingBodyIndex;
    } else {
      mergedHtml = compiled.html;

      const rewritten = yield* applyPrescannedLinkRewrites(
        compiled.html,
        compiled.prescannedLinks,
        compiled.prescannedClosingBodyIndex,
        {
          campaignId: input.campaignId,
          contactId: input.contactId,
          organizationId: input.organizationId,
          trackingDomain: compiled.trackingDomain,
        }
      );

      bodyHtml = rewritten.html;
      ({ closingBodyIndex } = rewritten);
    }

    let plainBody: string;

    if (compiled.sharedText !== null) {
      plainBody = compiled.sharedText;
    } else if (compiled.precompiledText === null) {
      plainBody = plainTextOf(mergedHtml);
    } else {
      plainBody =
        renderPrecompiledPlainText(compiled.precompiledText, mergeContext) ??
        plainTextOf(mergedHtml);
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
        {
          campaignId: input.campaignId,
          contactId: input.contactId,
          organizationId: input.organizationId,
        },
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
