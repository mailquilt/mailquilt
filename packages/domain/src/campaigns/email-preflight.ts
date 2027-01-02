import { Result, Schema } from "effect";
import { Url } from "effect/http";

import {
  LocalePreflightBreakdownEntry,
  LocalePreflightReadinessEntry,
} from "../i18n/locale-variants.ts";
import { RecipientLocaleSchema } from "../i18n/recipient-locales.ts";
import type { RecipientLocale } from "../i18n/recipient-locales.ts";
import { Count } from "../shared/count.ts";
import {
  decodeHtmlCharRefs,
  findRawTextElementEnd,
  scanHtmlOpenTags,
  skipHtmlComment,
} from "../shared/html-scan.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";
import {
  findClosingTagEnd,
  findTagClose,
  isElementHidden,
  nextHiddenDepth,
  parseAttributes,
  parseTagToken,
  SKIPPED_SUBTREE_TAGS,
} from "./apple-intelligence-lint.ts";
import { AbVariantIdSchema } from "./campaign-ab-test.ts";
import {
  campaignHtmlBytes,
  CampaignPreheader,
  CampaignSubject,
  MAX_CAMPAIGN_HTML_BYTES,
  MAX_CAMPAIGN_MARKDOWN_BYTES,
} from "./campaign-content.ts";
import {
  estimateDeliveredEmailSize,
  GMAIL_CLIP_LIMIT_BYTES,
  GMAIL_CLIP_WARNING_BYTES,
} from "./email-clip-meter.ts";
import { validateLiquidSyntax } from "./liquid-parser.ts";

const PREFLIGHT_CATEGORIES = [
  "size",
  "links",
  "images",
  "spam",
  "liquid",
  "readability",
] as const;

const PreflightCategorySchema = Schema.Literals(PREFLIGHT_CATEGORIES);

export type PreflightCategory = typeof PreflightCategorySchema.Type;

const PREFLIGHT_SEVERITIES = ["error", "warning", "info"] as const;

const PreflightSeveritySchema = Schema.Literals(PREFLIGHT_SEVERITIES);

const EmailPreflightIssueSchema = Schema.Struct({
  category: PreflightCategorySchema,
  code: Schema.String,
  detail: Schema.String,
  sample: Schema.NullOr(Schema.String),
  severity: PreflightSeveritySchema,
  title: Schema.String,
});

export type EmailPreflightIssue = typeof EmailPreflightIssueSchema.Type;

const PreflightStatusSchema = Schema.Literals(["pass", "warning", "fail"]);

/** Deterministic preflight report for a Campaign or email draft. */
export class EmailPreflightReport extends Schema.Class<EmailPreflightReport>(
  "EmailPreflightReport"
)({
  issues: Schema.Array(EmailPreflightIssueSchema),
  localeBreakdown: Schema.optionalKey(
    Schema.Array(LocalePreflightBreakdownEntry)
  ),
  localeChecks: Schema.optionalKey(Schema.Array(LocalePreflightReadinessEntry)),
  score: Schema.Int.check(Schema.isBetween({ maximum: 100, minimum: 0 })),
  snoozedExcluded: Schema.optionalKey(Count),
  size: Schema.Struct({
    estimatedDeliveredBytes: Schema.Int,
    htmlBytes: Schema.Int,
    limitBytes: Schema.Int,
    status: Schema.Literals(["ok", "warning", "clipping"]),
    warningBytes: Schema.Int,
  }),
  status: PreflightStatusSchema,
  summary: Schema.Struct({
    errorCount: Schema.Int,
    imageCount: Schema.Int,
    imagesMissingAlt: Schema.Int,
    infoCount: Schema.Int,
    linkCount: Schema.Int,
    warningCount: Schema.Int,
  }),
}) {}

const PreflightHtmlOverride = Schema.String.check(
  noNulCharacters,
  Schema.makeFilter(
    (html) => campaignHtmlBytes(html) <= MAX_CAMPAIGN_HTML_BYTES,
    { message: "The HTML is too large to check. Keep it under 256 KB." }
  )
);

const PreflightMarkdownOverride = Schema.String.check(
  noNulCharacters,
  Schema.makeFilter(
    (markdown) => campaignHtmlBytes(markdown) <= MAX_CAMPAIGN_MARKDOWN_BYTES,
    { message: "The Markdown is too large to check. Keep it under 512 KB." }
  )
);

/** Optional draft overrides accepted by `POST .../campaigns/:campaignId/preflight`. */
export const CampaignPreflightRequest = Schema.Struct({
  html: Schema.optionalKey(PreflightHtmlOverride),
  locale: Schema.optionalKey(RecipientLocaleSchema),
  markdown: Schema.optionalKey(Schema.NullOr(PreflightMarkdownOverride)),
  preheader: Schema.optionalKey(Schema.NullOr(CampaignPreheader)),
  subject: Schema.optionalKey(CampaignSubject),
  trackClicks: Schema.optionalKey(Schema.Boolean),
  trackOpens: Schema.optionalKey(Schema.Boolean),
  variantId: Schema.optionalKey(AbVariantIdSchema),
});

export interface AnalyzeEmailPreflightInput {
  readonly addressLine?: string | null | undefined;
  readonly hasSystemUnsubscribeFooter?: boolean | undefined;
  readonly html: string;
  readonly legalFooter?: string | null | undefined;
  readonly locale?: RecipientLocale | undefined;
  readonly preheader?: string | null | undefined;
  readonly publicPagesOrigin?: string | null | undefined;
  readonly subject: string;
  readonly text?: string | null | undefined;
  readonly trackClicks?: boolean | undefined;
  readonly trackingDomain?: string | null | undefined;
  readonly trackOpens?: boolean | undefined;
}

const MAX_RECOMMENDED_LINKS = 25;

const MAX_RECOMMENDED_PARAGRAPH_WORDS = 90;

const VAGUE_LINK_TEXTS = new Set([
  "click here",
  "here",
  "learn more",
  "link",
  "more",
  "read more",
  "see more",
  "this link",
]);

const TRAILING_LINK_PUNCTUATION = new Set([".", "!", ":", "»", "→"]);

const URL_SHORTENER_HOSTS = new Set([
  "bit.ly",
  "buff.ly",
  "cutt.ly",
  "goo.gl",
  "is.gd",
  "ow.ly",
  "rb.gy",
  "rebrand.ly",
  "shorturl.at",
  "t.co",
  "tiny.cc",
  "tinyurl.com",
]);

const SPAM_TRIGGER_PHRASES = [
  "100% free",
  "act now",
  "buy direct",
  "cash bonus",
  "click here immediately",
  "double your income",
  "earn extra cash",
  "free money",
  "guaranteed winner",
  "limited time offer",
  "no credit check",
  "risk-free",
  "urgent action required",
  "winner selected",
  "wire transfer",
] as const;

const UNSUBSCRIBE_HINT = /unsubscribe|opt[-_\s]?out|manage\s+preferences/iu;

const DANGEROUS_PROTOCOLS = new Set([
  ["java", "script:"].join(""),
  "vbscript:",
  "data:",
]);

const RAW_TEXT_SKIPPED_TAGS = new Set(["noscript", "script", "style", "title"]);

const normalizeDecodedVisibleText = (parts: readonly string[]) =>
  decodeHtmlCharRefs(parts.join(" ")).replaceAll(/\s+/gu, " ").trim();

const normalizeLinkText = (visibleText: string) => {
  const lower = visibleText.toLowerCase();
  let end = lower.length;

  while (end > 0) {
    const ch = lower[end - 1] ?? "";

    if (TRAILING_LINK_PUNCTUATION.has(ch) || /\s/u.test(ch)) {
      end -= 1;
    } else {
      break;
    }
  }

  return lower.slice(0, end);
};

interface ScannedParagraph {
  readonly raw: string;
  readonly text: string;
}

interface ScannedVisibleContent {
  readonly anchorTexts: readonly string[];
  readonly paragraphs: readonly ScannedParagraph[];
  readonly visibleText: string;
}

const flushParagraph = (
  html: string,
  parts: readonly string[] | null,
  rawStart: number | null,
  rawEnd: number,
  paragraphs: ScannedParagraph[]
) => {
  if (parts === null || rawStart === null) {
    return;
  }

  const text = normalizeDecodedVisibleText(parts);

  if (text !== "") {
    paragraphs.push({ raw: html.slice(rawStart, rawEnd), text });
  }
};

const flushAnchor = (
  parts: readonly string[] | null,
  anchorTexts: string[]
) => {
  if (parts === null) {
    return;
  }

  const text = normalizeDecodedVisibleText(parts);

  if (text !== "") {
    anchorTexts.push(text);
  }
};

const handleHiddenTag = (
  tag: {
    readonly isClosing: boolean;
    readonly isSelfClosing: boolean;
    readonly tagName: string;
  },
  state: { hiddenDepth: number; hiddenTag: string | null }
) => {
  if (state.hiddenTag === null) {
    return false;
  }

  state.hiddenDepth = nextHiddenDepth(state.hiddenTag, state.hiddenDepth, {
    ...tag,
    attrsText: "",
  });

  if (state.hiddenDepth <= 0) {
    state.hiddenTag = null;
    state.hiddenDepth = 0;
  }

  return true;
};

interface VisibleScanState {
  anchorParts: string[] | null;
  readonly anchorTexts: string[];
  hiddenDepth: number;
  hiddenTag: string | null;
  paragraphParts: string[] | null;
  paragraphRawStart: number | null;
  readonly paragraphs: ScannedParagraph[];
}

const handleClosingVisibleTag = (
  html: string,
  tagName: string,
  openIndex: number,
  state: VisibleScanState
) => {
  if (tagName === "a") {
    flushAnchor(state.anchorParts, state.anchorTexts);
    state.anchorParts = null;
  } else if (tagName === "p") {
    flushParagraph(
      html,
      state.paragraphParts,
      state.paragraphRawStart,
      openIndex,
      state.paragraphs
    );
    state.paragraphParts = null;
    state.paragraphRawStart = null;
  }
};

const handleOpeningVisibleTag = (
  html: string,
  tag: {
    readonly attrsText: string;
    readonly isSelfClosing: boolean;
    readonly tagName: string;
  },
  openIndex: number,
  afterCloseIndex: number,
  state: VisibleScanState
) => {
  const attrs = parseAttributes(tag.attrsText);

  if (isElementHidden(attrs)) {
    if (!tag.isSelfClosing) {
      state.hiddenTag = tag.tagName;
      state.hiddenDepth = 1;
    }

    return;
  }

  if (tag.tagName === "a" && !attrs.has("data-mailquilt-canary")) {
    flushAnchor(state.anchorParts, state.anchorTexts);
    state.anchorParts = [];
  } else if (tag.tagName === "p") {
    flushParagraph(
      html,
      state.paragraphParts,
      state.paragraphRawStart,
      openIndex,
      state.paragraphs
    );
    state.paragraphParts = [];
    state.paragraphRawStart = afterCloseIndex;
  }
};

const scanVisibleContent = (html: string) => {
  const parts: string[] = [];

  const state: VisibleScanState = {
    anchorParts: null,
    anchorTexts: [],
    hiddenDepth: 0,
    hiddenTag: null,
    paragraphParts: null,
    paragraphRawStart: null,
    paragraphs: [],
  };

  let index = 0;

  const pushVisibleText = (chunk: string) => {
    parts.push(chunk);
    state.anchorParts?.push(chunk);
    state.paragraphParts?.push(chunk);
  };

  while (index < html.length) {
    const open = html.indexOf("<", index);

    if (open === -1) {
      if (state.hiddenTag === null) {
        pushVisibleText(html.slice(index));
      }

      break;
    }

    if (state.hiddenTag === null && open > index) {
      pushVisibleText(html.slice(index, open));
    }

    if (html.startsWith("<!--", open)) {
      index = skipHtmlComment(html, open + 4);
      continue;
    }

    const close = findTagClose(html, open);

    if (close === -1) {
      break;
    }

    const tag = parseTagToken(html.slice(open + 1, close).trim());
    index = close + 1;

    if (tag === null || handleHiddenTag(tag, state)) {
      continue;
    }

    if (tag.isClosing) {
      handleClosingVisibleTag(html, tag.tagName, open, state);
      continue;
    }

    if (SKIPPED_SUBTREE_TAGS.has(tag.tagName)) {
      index = RAW_TEXT_SKIPPED_TAGS.has(tag.tagName)
        ? findRawTextElementEnd(html, index, tag.tagName)
        : findClosingTagEnd(html, index, tag.tagName);
      continue;
    }

    handleOpeningVisibleTag(html, tag, open, index, state);
  }

  flushAnchor(state.anchorParts, state.anchorTexts);
  flushParagraph(
    html,
    state.paragraphParts,
    state.paragraphRawStart,
    html.length,
    state.paragraphs
  );

  return {
    anchorTexts: state.anchorTexts,
    paragraphs: state.paragraphs,
    visibleText: normalizeDecodedVisibleText(parts),
  } satisfies ScannedVisibleContent;
};

const isTrackingOrSpacerImage = (
  attrs: readonly { readonly name: string; readonly value: string | null }[]
) => {
  const width = attrs.find((a) => a.name === "width")?.value?.trim();
  const height = attrs.find((a) => a.name === "height")?.value?.trim();

  return (
    (width === "1" || width === "0" || width === "1px") &&
    (height === "1" || height === "0" || height === "1px")
  );
};

const analyzeSize = (
  input: AnalyzeEmailPreflightInput,
  issues: EmailPreflightIssue[]
) => {
  const estimate = estimateDeliveredEmailSize({
    addressLine: input.addressLine,
    html: input.html,
    legalFooter: input.legalFooter,
    locale: input.locale,
    preheader: input.preheader,
    publicPagesOrigin: input.publicPagesOrigin,
    trackClicks: input.trackClicks,
    trackingDomain: input.trackingDomain,
    trackOpens: input.trackOpens,
  });

  if (estimate.status === "clipping") {
    issues.push({
      category: "size",
      code: "gmail_clip_exceeded",
      detail: `Estimated delivered HTML is ${(estimate.totalBytes / 1024).toFixed(1)} KiB, which exceeds Gmail's 102 KiB clipping limit and will hide footers and tracking pixels.`,
      sample: `${estimate.totalBytes} bytes`,
      severity: "error",
      title: "Exceeds Gmail 102 KiB clipping threshold",
    });
  } else if (estimate.status === "warning") {
    issues.push({
      category: "size",
      code: "gmail_clip_warning",
      detail: `Estimated delivered HTML is ${(estimate.totalBytes / 1024).toFixed(1)} KiB (approaching Gmail's 102 KiB clipping threshold). Trim unused markup or styles.`,
      sample: `${estimate.totalBytes} bytes`,
      severity: "warning",
      title: "Approaching Gmail 102 KiB clipping threshold",
    });
  }

  return {
    estimatedDeliveredBytes: estimate.totalBytes,
    htmlBytes: estimate.htmlBytes,
    limitBytes: GMAIL_CLIP_LIMIT_BYTES,
    status: estimate.status,
    warningBytes: GMAIL_CLIP_WARNING_BYTES,
  };
};

interface LinkAuditAccumulator {
  emptyHrefCount: number;
  hasInlineUnsubscribe: boolean;
  insecureHttpCount: number;
  insecureHttpSample: string | null;
  malformedCount: number;
  malformedSample: string | null;
  shortenerCount: number;
  shortenerSample: string | null;
  unsafeProtocolSample: string | null;
}

const inspectParsedLinkUrl = (
  url: { readonly hostname: string; readonly protocol: string },
  rawHref: string,
  acc: LinkAuditAccumulator
) => {
  const protocol = url.protocol.toLowerCase();

  if (DANGEROUS_PROTOCOLS.has(protocol)) {
    acc.unsafeProtocolSample ??= rawHref;

    return;
  }

  if (protocol === "http:") {
    acc.insecureHttpCount += 1;
    acc.insecureHttpSample ??= rawHref;
  } else if (protocol !== "https:") {
    acc.malformedCount += 1;
    acc.malformedSample ??= rawHref;

    return;
  }

  if (url.hostname === "") {
    acc.malformedCount += 1;
    acc.malformedSample ??= rawHref;

    return;
  }

  if (URL_SHORTENER_HOSTS.has(url.hostname.toLowerCase())) {
    acc.shortenerCount += 1;
    acc.shortenerSample ??= rawHref;
  }
};

const stripAsciiControlsAndSpace = (value: string) => {
  let out = "";

  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index) ?? 0;

    if (code > 0x20 && code !== 0x7f) {
      out += value[index] ?? "";
    }
  }

  return out;
};

const inspectLinkHref = (rawHref: string, acc: LinkAuditAccumulator) => {
  if (rawHref === "" || rawHref === "#") {
    acc.emptyHrefCount += 1;

    return;
  }

  if (UNSUBSCRIBE_HINT.test(rawHref)) {
    acc.hasInlineUnsubscribe = true;
  }

  const lowerHref = rawHref.toLowerCase();
  const normalizedProtocolCheck = stripAsciiControlsAndSpace(lowerHref);

  for (const dangerous of DANGEROUS_PROTOCOLS) {
    if (normalizedProtocolCheck.startsWith(dangerous)) {
      acc.unsafeProtocolSample ??= rawHref;

      return;
    }
  }

  if (
    rawHref.startsWith("#") ||
    lowerHref.startsWith("mailto:") ||
    lowerHref.startsWith("tel:")
  ) {
    return;
  }

  if (
    (rawHref.includes("{{") && rawHref.includes("}}")) ||
    (rawHref.includes("{%") && rawHref.includes("%}"))
  ) {
    if (lowerHref.startsWith("http://")) {
      acc.insecureHttpCount += 1;
      acc.insecureHttpSample ??= rawHref;
    }

    return;
  }

  const parsed = Url.fromString(rawHref);

  if (Result.isFailure(parsed)) {
    acc.malformedCount += 1;
    acc.malformedSample ??= rawHref;

    return;
  }

  inspectParsedLinkUrl(parsed.success, rawHref, acc);
};

const checkVagueLinkTexts = (
  anchorTexts: readonly string[],
  issues: EmailPreflightIssue[]
) => {
  let vagueCount = 0;
  let vagueSample: string | null = null;

  for (const label of anchorTexts) {
    if (VAGUE_LINK_TEXTS.has(normalizeLinkText(label))) {
      vagueCount += 1;
      vagueSample ??= label;
    }
  }

  if (vagueCount > 0 && vagueSample !== null) {
    issues.push({
      category: "links",
      code: "vague_link_text",
      detail: `${vagueCount} ${vagueCount === 1 ? "link uses" : "links use"} generic text like "${vagueSample}". Descriptive link labels improve screen-reader accessibility and click clarity.`,
      sample: vagueSample,
      severity: "info",
      title: "Generic link text detected",
    });
  }
};

const analyzeLinks = (
  html: string,
  hasSystemUnsubscribeFooter: boolean,
  anchorTexts: readonly string[],
  issues: EmailPreflightIssue[]
) => {
  const anchors = scanHtmlOpenTags(html, "a");
  let linkCount = 0;

  const acc: LinkAuditAccumulator = {
    emptyHrefCount: 0,
    hasInlineUnsubscribe: false,
    insecureHttpCount: 0,
    insecureHttpSample: null,
    malformedCount: 0,
    malformedSample: null,
    shortenerCount: 0,
    shortenerSample: null,
    unsafeProtocolSample: null,
  };

  for (const tag of anchors) {
    if (tag.attributes.some((a) => a.name === "data-mailquilt-canary")) {
      continue;
    }

    linkCount += 1;

    const hrefAttr = tag.attributes.find((a) => a.name === "href");

    const rawHref =
      hrefAttr === undefined || hrefAttr.value === null
        ? ""
        : decodeHtmlCharRefs(hrefAttr.value).trim();

    inspectLinkHref(rawHref, acc);
  }

  const {
    emptyHrefCount,
    hasInlineUnsubscribe,
    insecureHttpCount,
    insecureHttpSample,
    malformedCount,
    malformedSample,
    shortenerCount,
    shortenerSample,
    unsafeProtocolSample,
  } = acc;

  if (emptyHrefCount > 0) {
    issues.push({
      category: "links",
      code: "empty_href",
      detail: `${emptyHrefCount} ${emptyHrefCount === 1 ? "link has" : "links have"} a missing, empty, or placeholder "#" href.`,
      sample: null,
      severity: "error",
      title: "Missing or empty link destination",
    });
  }

  if (unsafeProtocolSample !== null) {
    issues.push({
      category: "links",
      code: "unsafe_link_protocol",
      detail:
        "One or more links use a disallowed protocol (javascript:, vbscript:, or data:). Replace with https:// URLs.",
      sample: unsafeProtocolSample,
      severity: "error",
      title: "Unsafe link protocol detected",
    });
  }

  if (malformedCount > 0) {
    issues.push({
      category: "links",
      code: "malformed_url",
      detail: `${malformedCount} ${malformedCount === 1 ? "link has" : "links have"} a malformed or relative URL that email clients cannot open reliably.`,
      sample: malformedSample,
      severity: "error",
      title: "Broken or malformed link URL",
    });
  }

  if (insecureHttpCount > 0) {
    issues.push({
      category: "links",
      code: "insecure_http_link",
      detail: `${insecureHttpCount} ${insecureHttpCount === 1 ? "link uses" : "links use"} unencrypted http:// instead of https://.`,
      sample: insecureHttpSample,
      severity: "warning",
      title: "Non-HTTPS (http://) link detected",
    });
  }

  if (shortenerCount > 0) {
    issues.push({
      category: "links",
      code: "url_shortener",
      detail: `${shortenerCount} ${shortenerCount === 1 ? "link uses" : "links use"} a public URL shortener, which triggers spam filters at major mailbox providers.`,
      sample: shortenerSample,
      severity: "warning",
      title: "URL shortener detected",
    });
  }

  if (linkCount > MAX_RECOMMENDED_LINKS) {
    issues.push({
      category: "links",
      code: "excessive_links",
      detail: `This email contains ${linkCount} links (recommended maximum: ${MAX_RECOMMENDED_LINKS}). Too many links can hurt deliverability and inflate click-tracking size.`,
      sample: `${linkCount} links`,
      severity: "warning",
      title: "High link count",
    });
  }

  if (!hasInlineUnsubscribe && !UNSUBSCRIBE_HINT.test(html)) {
    issues.push({
      category: "links",
      code: "missing_unsubscribe_link",
      detail: hasSystemUnsubscribeFooter
        ? "No inline unsubscribe link was found in the body HTML. Mailquilt automatically appends a compliant unsubscribe footer to Campaigns on send."
        : "No unsubscribe link was found in the HTML. Marketing emails require a clear unsubscribe link.",
      sample: null,
      severity: hasSystemUnsubscribeFooter ? "info" : "warning",
      title: hasSystemUnsubscribeFooter
        ? "Unsubscribe link provided by system footer"
        : "Missing unsubscribe link",
    });
  }

  checkVagueLinkTexts(anchorTexts, issues);

  return linkCount;
};

const analyzeReadability = (
  paragraphs: readonly ScannedParagraph[],
  issues: EmailPreflightIssue[]
) => {
  let longCount = 0;
  let maxWords = 0;

  for (const paragraph of paragraphs) {
    if (
      UNSUBSCRIBE_HINT.test(paragraph.text) ||
      UNSUBSCRIBE_HINT.test(paragraph.raw)
    ) {
      continue;
    }

    const wordCount = paragraph.text.split(" ").length;

    if (wordCount > MAX_RECOMMENDED_PARAGRAPH_WORDS) {
      longCount += 1;

      if (wordCount > maxWords) {
        maxWords = wordCount;
      }
    }
  }

  if (longCount > 0) {
    issues.push({
      category: "readability",
      code: "long_paragraph",
      detail: `${longCount} ${longCount === 1 ? "paragraph exceeds" : "paragraphs exceed"} ${MAX_RECOMMENDED_PARAGRAPH_WORDS} words (longest: ${maxWords} words). Breaking dense blocks into shorter 2–3 sentence paragraphs makes emails easier to scan on phones.`,
      sample: `${maxWords} words`,
      severity: "info",
      title: "Long paragraph may hurt scannability",
    });
  }
};

const analyzeImages = (
  html: string,
  visibleTextLength: number,
  issues: EmailPreflightIssue[]
) => {
  const images = scanHtmlOpenTags(html, "img");
  let contentImages = 0;
  let missingAlt = 0;
  let missingAltSample: string | null = null;

  for (const tag of images) {
    if (isTrackingOrSpacerImage(tag.attributes)) {
      continue;
    }

    contentImages += 1;

    const altAttr = tag.attributes.find((a) => a.name === "alt");

    if (altAttr === undefined || altAttr.value === null) {
      missingAlt += 1;
      const src = tag.attributes.find((a) => a.name === "src")?.value ?? null;
      missingAltSample ??= src;
    }
  }

  if (missingAlt > 0) {
    issues.push({
      category: "images",
      code: "missing_image_alt",
      detail: `${missingAlt} ${missingAlt === 1 ? "image is" : "images are"} missing an alt attribute. Add descriptive alt text (or alt="" for purely decorative images) for accessibility and image-blocked inboxes.`,
      sample: missingAltSample,
      severity: "warning",
      title: "Images missing alt attribute",
    });
  }

  if (
    contentImages > 0 &&
    (visibleTextLength < 80 || (contentImages >= 3 && visibleTextLength < 150))
  ) {
    issues.push({
      category: "images",
      code: "image_heavy_ratio",
      detail:
        "This email is heavily image-based with very little live text. Image-only emails are frequently clipped or flagged by spam filters and screen readers.",
      sample: `${contentImages} images, ${visibleTextLength} text chars`,
      severity: "warning",
      title: "Low text-to-image ratio",
    });
  }

  return { imageCount: contentImages, imagesMissingAlt: missingAlt };
};

const isAllCapsSubject = (subject: string) => {
  let letters = 0;
  let upper = 0;

  for (const ch of subject) {
    if (/[a-zA-Z]/u.test(ch)) {
      letters += 1;

      if (ch === ch.toUpperCase() && ch !== ch.toLowerCase()) {
        upper += 1;
      }
    }
  }

  return letters >= 6 && upper / letters >= 0.75;
};

const analyzeSpamAndParity = (
  input: AnalyzeEmailPreflightInput,
  visibleText: string,
  issues: EmailPreflightIssue[]
) => {
  const subject = input.subject.trim();

  if (isAllCapsSubject(subject)) {
    issues.push({
      category: "spam",
      code: "all_caps_subject",
      detail:
        "Most letters in the subject line are uppercase, which can trigger spam filters and reduce open rates.",
      sample: subject,
      severity: "warning",
      title: "ALL-CAPS subject line",
    });
  }

  const exclamationCount = (subject.match(/!/gu) ?? []).length;

  if (
    exclamationCount >= 2 ||
    /\?{3,}/u.test(subject) ||
    /!{3,}/u.test(visibleText)
  ) {
    issues.push({
      category: "spam",
      code: "excessive_punctuation",
      detail:
        "Repeated exclamation or question marks in the subject or body are common spam heuristics.",
      sample: subject,
      severity: "warning",
      title: "Excessive punctuation",
    });
  }

  const combinedLower = `${subject}\n${visibleText}`.toLowerCase();
  const matchedPhrases: string[] = [];

  for (const phrase of SPAM_TRIGGER_PHRASES) {
    if (combinedLower.includes(phrase)) {
      matchedPhrases.push(phrase);
    }
  }

  if (matchedPhrases.length > 0) {
    issues.push({
      category: "spam",
      code: "spam_trigger_phrases",
      detail: `Contains common spam-trigger phrasing (${matchedPhrases.slice(0, 4).join(", ")}). Rewriting in plain language improves inbox placement.`,
      sample: matchedPhrases.slice(0, 4).join(", "),
      severity: "warning",
      title: "Spam-trigger phrases detected",
    });
  }

  if (
    input.preheader === undefined ||
    input.preheader === null ||
    input.preheader.trim() === ""
  ) {
    issues.push({
      category: "spam",
      code: "missing_preheader",
      detail:
        "No preview text (preheader) is set. Inboxes will pull the first visible text from the body instead.",
      sample: null,
      severity: "info",
      title: "No preview text set",
    });
  }

  if (input.text !== undefined && input.text !== null) {
    const trimmedText = input.text.trim();

    if (visibleText.length >= 40 && trimmedText.length === 0) {
      issues.push({
        category: "spam",
        code: "plain_text_parity",
        detail:
          "The explicit plain-text part is empty while the HTML body has content. Keep plain text aligned with HTML to avoid spam penalties.",
        sample: null,
        severity: "warning",
        title: "Plain-text body is empty",
      });
    } else if (
      visibleText.length >= 120 &&
      trimmedText.length > 0 &&
      trimmedText.length < visibleText.length * 0.25
    ) {
      issues.push({
        category: "spam",
        code: "plain_text_parity",
        detail:
          "The plain-text version is much shorter than the HTML body, which can look suspicious to spam filters.",
        sample: `${trimmedText.length} plain chars vs ${visibleText.length} HTML text chars`,
        severity: "warning",
        title: "Plain-text parity mismatch",
      });
    }
  }
};

const analyzeLiquid = (
  input: AnalyzeEmailPreflightInput,
  issues: EmailPreflightIssue[]
) => {
  const targets: readonly (readonly [string, string])[] = [
    ["subject", input.subject],
    ...(input.preheader !== null && input.preheader !== undefined
      ? ([["preheader", input.preheader]] as const)
      : []),
    ["HTML body", input.html],
  ];

  for (const [label, source] of targets) {
    const validation = validateLiquidSyntax(source);

    if (!validation.valid) {
      for (const diag of validation.diagnostics.slice(0, 3)) {
        issues.push({
          category: "liquid",
          code: "liquid_syntax_error",
          detail: `Liquid syntax error in ${label} (line ${diag.line}, col ${diag.column}): ${diag.message}`,
          sample: diag.code,
          severity: "error",
          title: `Invalid Liquid syntax in ${label}`,
        });
      }
    }
  }
};

/**
 * Deterministic, zero-external-fetch preflight analyzer checking email size
 * against Gmail's 102 KiB clipping limit, link hygiene, image alt text & ratio,
 * spam heuristics, plain-text parity, and Liquid template syntax.
 */
export const analyzeEmailPreflight = (input: AnalyzeEmailPreflightInput) => {
  const issues: EmailPreflightIssue[] = [];
  const size = analyzeSize(input, issues);

  const { anchorTexts, paragraphs, visibleText } = scanVisibleContent(
    input.html
  );

  const linkCount = analyzeLinks(
    input.html,
    input.hasSystemUnsubscribeFooter === true,
    anchorTexts,
    issues
  );

  const { imageCount, imagesMissingAlt } = analyzeImages(
    input.html,
    visibleText.length,
    issues
  );

  analyzeSpamAndParity(input, visibleText, issues);
  analyzeReadability(paragraphs, issues);
  analyzeLiquid(input, issues);

  let errorCount = 0;
  let warningCount = 0;
  let infoCount = 0;

  for (const issue of issues) {
    if (issue.severity === "error") {
      errorCount += 1;
    } else if (issue.severity === "warning") {
      warningCount += 1;
    } else {
      infoCount += 1;
    }
  }

  const score = Math.max(0, 100 - errorCount * 20 - warningCount * 8);

  let status: "pass" | "warning" | "fail" = "pass";

  if (errorCount > 0) {
    status = "fail";
  } else if (warningCount > 0) {
    status = "warning";
  }

  return new EmailPreflightReport({
    issues,
    score,
    size,
    status,
    summary: {
      errorCount,
      imageCount,
      imagesMissingAlt,
      infoCount,
      linkCount,
      warningCount,
    },
  });
};
