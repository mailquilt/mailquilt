import { Result } from "effect";
import { Url } from "effect/http";

import type { RecipientLocale } from "../i18n/recipient-locales.ts";
import { scanHtmlOpenTags } from "../shared/html-scan.ts";
import { utf8ByteLength } from "./campaign-content.ts";
import { withFooterHtml } from "./campaign-footer.ts";
import { renderPreheaderHtmlBlock } from "./campaign-preheader.ts";

/** Gmail clip warning threshold: 90 KiB (92,160 bytes). */
export const GMAIL_CLIP_WARNING_BYTES = 90 * 1024;

/** Gmail clipping threshold: 102 KiB (104,448 bytes). */
export const GMAIL_CLIP_LIMIT_BYTES = 102 * 1024;

type GmailClipStatus = "ok" | "warning" | "clipping";

interface EstimateDeliveredEmailSizeInput {
  readonly addressLine?: string | null | undefined;
  readonly html: string;
  readonly legalFooter?: string | null | undefined;
  readonly locale?: RecipientLocale | undefined;
  readonly preheader?: string | null | undefined;
  readonly publicPagesOrigin?: string | null | undefined;
  readonly targetKind?: "automation" | "campaign" | undefined;
  readonly trackClicks?: boolean | undefined;
  readonly trackingDomain?: string | null | undefined;
  readonly trackOpens?: boolean | undefined;
}

interface DeliveredEmailSizeEstimate {
  readonly clickTrackingDeltaBytes: number;
  readonly footerBytes: number;
  readonly htmlBytes: number;
  readonly limitBytes: number;
  readonly openPixelBytes: number;
  readonly preheaderBytes: number;
  readonly status: GmailClipStatus;
  readonly totalBytes: number;
  readonly trackedLinkCount: number;
  readonly warningBytes: number;
}

const DEFAULT_PUBLIC_ORIGIN = "https://mail.example.com";

const MAX_TRACKABLE_URL_LENGTH = 4096;

const HTTP_SCHEME_PREFIX = /^https?:\/\//iu;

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

const SIGNED_TOKEN_OVERHEAD_CHARS = 46;
const CAMPAIGN_TARGET_PAYLOAD_BYTES = 92;
const AUTOMATION_TARGET_PAYLOAD_BYTES = 113;
const PREFERENCES_PAYLOAD_BYTES = 61;
const CAMPAIGN_CLICK_JSON_BASE_BYTES = 101;
const AUTOMATION_CLICK_JSON_BASE_BYTES = 123;

const OPEN_PIXEL_STATIC_BYTES = utf8ByteLength(
  '<img src="" alt="" width="1" height="1" style="display:block;width:1px;height:1px;border:0;margin:0;padding:0;overflow:hidden" />'
);

const HREF_ATTR_STATIC_BYTES = utf8ByteLength('href=""');

const CLICK_PATH_QUERY_BYTES = utf8ByteLength("/t/c?token=");

const OPEN_PATH_QUERY_BYTES = utf8ByteLength("/t/o?token=");

const SAMPLE_ADDRESS_LINE = "Your Organization, 123 Main St, City, ST 12345";

const signedTokenLength = (payloadBytes: number) =>
  SIGNED_TOKEN_OVERHEAD_CHARS + Math.ceil(((1 + payloadBytes) * 4) / 3);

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

const decodeBasicEntities = (text: string) =>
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

const hasAsciiControlChar = (text: string) => {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.codePointAt(index) ?? 0;

    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }

  return false;
};

const normalizeTrackableUrl = (rawHref: string) => {
  const trimmed = decodeBasicEntities(rawHref).trim();

  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_TRACKABLE_URL_LENGTH ||
    hasAsciiControlChar(trimmed) ||
    !HTTP_SCHEME_PREFIX.test(trimmed)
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
    url.href.length > MAX_TRACKABLE_URL_LENGTH
  ) {
    return null;
  }

  return url;
};

const isInternalLink = (
  url: { readonly origin: string; readonly pathname: string },
  internalOrigins: ReadonlySet<string>
) => {
  if (!internalOrigins.has(url.origin)) {
    return false;
  }

  for (const internalPath of INTERNAL_PATHS) {
    if (
      url.pathname === internalPath ||
      url.pathname.startsWith(`${internalPath}/`)
    ) {
      return true;
    }
  }

  return false;
};

const resolveOrigin = (rawOrigin: string | null | undefined) => {
  if (
    rawOrigin === null ||
    rawOrigin === undefined ||
    rawOrigin.trim() === ""
  ) {
    return DEFAULT_PUBLIC_ORIGIN;
  }

  const parsed = Url.fromString(rawOrigin.trim());

  return Result.isFailure(parsed)
    ? DEFAULT_PUBLIC_ORIGIN
    : parsed.success.origin;
};

const resolveTrackingOrigin = (
  trackingDomain: string | null | undefined,
  publicOrigin: string
) => {
  if (
    trackingDomain !== null &&
    trackingDomain !== undefined &&
    trackingDomain.trim() !== ""
  ) {
    return `https://${trackingDomain.trim()}`;
  }

  return publicOrigin;
};

const estimateClickTrackingDelta = (
  html: string,
  trackingOrigin: string,
  internalOrigins: ReadonlySet<string>,
  targetKind: "automation" | "campaign"
) => {
  const anchors = scanHtmlOpenTags(html, "a");

  if (anchors.length === 0) {
    return { deltaBytes: 0, trackedLinkCount: 0 };
  }

  const originBytes = utf8ByteLength(trackingOrigin);

  const clickJsonBaseBytes =
    targetKind === "automation"
      ? AUTOMATION_CLICK_JSON_BASE_BYTES
      : CAMPAIGN_CLICK_JSON_BASE_BYTES;

  let deltaBytes = 0;
  let trackedLinkCount = 0;

  for (const tag of anchors) {
    const hrefAttr = tag.attributes.find((attr) => attr.name === "href");

    if (hrefAttr === undefined || hrefAttr.value === null) {
      continue;
    }

    const parsed = normalizeTrackableUrl(hrefAttr.value);

    if (parsed === null || isInternalLink(parsed, internalOrigins)) {
      continue;
    }

    trackedLinkCount += 1;

    const originalAttrBytes = utf8ByteLength(
      html.slice(hrefAttr.start, hrefAttr.end)
    );

    const encodedUrlBytes = utf8ByteLength(JSON.stringify(parsed.href));

    const encodedMetaBytes = utf8ByteLength(`,{"i":${trackedLinkCount - 1}}`);

    const tokenLength = signedTokenLength(
      clickJsonBaseBytes + encodedUrlBytes + encodedMetaBytes
    );

    const rewrittenAttrBytes =
      HREF_ATTR_STATIC_BYTES +
      originBytes +
      CLICK_PATH_QUERY_BYTES +
      tokenLength;

    deltaBytes += rewrittenAttrBytes - originalAttrBytes;
  }

  return { deltaBytes, trackedLinkCount };
};

const statusForTotalBytes = (totalBytes: number) => {
  if (totalBytes >= GMAIL_CLIP_LIMIT_BYTES) {
    return "clipping" as const;
  }

  if (totalBytes >= GMAIL_CLIP_WARNING_BYTES) {
    return "warning" as const;
  }

  return "ok" as const;
};

/**
 * Estimates the final delivered UTF-8 HTML byte size of a Campaign or
 * Automation email after preheader injection, unsubscribe/preferences/postal
 * footer injection, open-tracking pixel injection, and click-tracking link
 * rewrite expansion, and compares it against Gmail's 102 KiB clipping limit.
 */
export const estimateDeliveredEmailSize = (
  input: EstimateDeliveredEmailSizeInput
) => {
  const targetKind = input.targetKind ?? "campaign";
  const publicOrigin = resolveOrigin(input.publicPagesOrigin);

  const trackingOrigin = resolveTrackingOrigin(
    input.trackingDomain,
    publicOrigin
  );

  const htmlBytes = utf8ByteLength(input.html);

  const preheaderBytes = utf8ByteLength(
    renderPreheaderHtmlBlock(input.preheader)
  );

  const targetPayloadBytes =
    targetKind === "automation"
      ? AUTOMATION_TARGET_PAYLOAD_BYTES
      : CAMPAIGN_TARGET_PAYLOAD_BYTES;

  const unsubscribeUrl = `${publicOrigin}/unsubscribe?token=${"x".repeat(signedTokenLength(targetPayloadBytes))}`;

  const preferencesUrl = `${publicOrigin}/preferences?token=${"x".repeat(signedTokenLength(PREFERENCES_PAYLOAD_BYTES))}`;

  const effectiveAddressLine =
    input.addressLine === undefined ? SAMPLE_ADDRESS_LINE : input.addressLine;

  const footerBytes = utf8ByteLength(
    withFooterHtml("", {
      addressLine: effectiveAddressLine,
      legalFooter: input.legalFooter,
      locale: input.locale,
      preferencesUrl,
      unsubscribeUrl,
    })
  );

  const openPixelBytes =
    input.trackOpens === true
      ? OPEN_PIXEL_STATIC_BYTES +
        utf8ByteLength(trackingOrigin) +
        OPEN_PATH_QUERY_BYTES +
        signedTokenLength(targetPayloadBytes)
      : 0;

  let clickTrackingDeltaBytes = 0;
  let trackedLinkCount = 0;

  if (input.trackClicks === true) {
    const internalOrigins = new Set([publicOrigin, trackingOrigin]);

    const clickResult = estimateClickTrackingDelta(
      input.html,
      trackingOrigin,
      internalOrigins,
      targetKind
    );

    clickTrackingDeltaBytes = clickResult.deltaBytes;
    ({ trackedLinkCount } = clickResult);
  }

  const totalBytes = Math.max(
    0,
    htmlBytes +
      preheaderBytes +
      footerBytes +
      openPixelBytes +
      clickTrackingDeltaBytes
  );

  return {
    clickTrackingDeltaBytes,
    footerBytes,
    htmlBytes,
    limitBytes: GMAIL_CLIP_LIMIT_BYTES,
    openPixelBytes,
    preheaderBytes,
    status: statusForTotalBytes(totalBytes),
    totalBytes,
    trackedLinkCount,
    warningBytes: GMAIL_CLIP_WARNING_BYTES,
  } satisfies DeliveredEmailSizeEstimate;
};
