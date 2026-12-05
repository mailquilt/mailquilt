import {
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
} from "@repo/domain";
import type { CampaignId, ContactId, OrganizationId } from "@repo/domain";
import { Context, Effect, Option, Schema } from "effect";
import { HttpClientRequest } from "effect/http";

import { CurrentOrganization } from "./current-organization.ts";
import type { CurrentOrganization as CurrentOrganizationTag } from "./current-organization.ts";
import { InvalidToken } from "./invalid-token.ts";
import { PublicPagesUrl } from "./public-pages-url.ts";
import { PublicUrl } from "./public-url.ts";
import { SignedTokens } from "./signed-tokens.ts";

/** Maximum length of a trackable destination URL (in characters). */
export const MAX_TRACKABLE_URL_LENGTH = 4096;

const ALLOWED_SCHEMES = new Set(["http:", "https:"]);

const MAX_ASCII_CONTROL = 0x1f;

const ASCII_DELETE = 0x7f;

const hasControlCharacter = (text: string) => {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.codePointAt(index) ?? 0;

    if (code <= MAX_ASCII_CONTROL || code === ASCII_DELETE) {
      return true;
    }
  }

  return false;
};

const HTTP_SCHEME_PREFIX = /^https?:\/\//iu;

const INTERNAL_PATHS = new Set([
  "/unsubscribe",
  "/preferences",
  "/confirm",
  "/t/o",
  "/t/c",
]);

const HTML_ESCAPES = new Map([
  ['"', "&quot;"],
  ["&", "&amp;"],
  ["'", "&#39;"],
  ["<", "&lt;"],
  [">", "&gt;"],
]);

const HTML_SPECIAL = /["&'<>]/gu;

const HTML_ENTITY =
  /&(?:#(?<dec>\d+)|#x(?<hex>[0-9a-f]+)|(?<named>amp|quot|lt|gt|apos));/giu;

const HTML_ENTITY_MAP = new Map([
  ["amp", "&"],
  ["apos", "'"],
  ["gt", ">"],
  ["lt", "<"],
  ["quot", '"'],
]);

const COMMENT = /<!--[\s\S]*?(?:-->|$)/gu;

const ANCHOR_TAG = /<a\b[^>]*>/giu;

const HREF_ATTRIBUTE =
  /(?<prefix>[\s/])href\s*=\s*(?:"(?<dq>[^"]*)"|'(?<sq>[^']*)'|(?<uq>[^\s"'=<>`]+))/iu;

const CLOSING_BODY = /<\/body>/giu;

const escapeHtml = (text: string) =>
  text.replaceAll(
    HTML_SPECIAL,
    (character) => HTML_ESCAPES.get(character) ?? character
  );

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

/**
 * Validates and normalizes a destination URL for click tracking. Accepts only
 * absolute `http:` or `https:` URLs with a non-empty hostname and no control
 * characters; rejects `javascript:`, `data:`, protocol-relative `//`,
 * `mailto:`, `tel:`, `#` fragments, and relative URLs so click redirects can
 * never be abused as open redirects.
 */
export const parseTrackableUrl = (input: string) => {
  const trimmed = input.trim();

  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_TRACKABLE_URL_LENGTH ||
    hasControlCharacter(trimmed) ||
    !HTTP_SCHEME_PREFIX.test(trimmed)
  ) {
    return null;
  }

  const parsed = HttpClientRequest.toUrl(HttpClientRequest.get(trimmed));

  if (Option.isNone(parsed)) {
    return null;
  }

  const url = parsed.value;

  if (
    !ALLOWED_SCHEMES.has(url.protocol) ||
    url.hostname.length === 0 ||
    url.href.length > MAX_TRACKABLE_URL_LENGTH
  ) {
    return null;
  }

  return url.href;
};

/** Whom an open tracking pixel identifies: one Contact, from one Campaign, in one Organization. */
export interface OpenTrackingTarget {
  readonly organizationId: OrganizationId;
  readonly campaignId: CampaignId;
  readonly contactId: ContactId;
}

/** Whom a click tracking link identifies, plus the verified destination URL. */
export interface ClickTrackingTarget extends OpenTrackingTarget {
  readonly url: string;
}

/**
 * Port: records open and click tracking events in Postgres, updating
 * `delivery_events`, `campaign_totals`, and `contact_engagement` in one
 * transaction scoped to `CurrentOrganization`.
 */
export class TrackingEvents extends Context.Service<
  TrackingEvents,
  {
    readonly recordOpen: (
      campaignId: CampaignId,
      contactId: ContactId
    ) => Effect.Effect<void, never, CurrentOrganizationTag>;
    readonly recordClick: (
      campaignId: CampaignId,
      contactId: ContactId
    ) => Effect.Effect<void, never, CurrentOrganizationTag>;
  }
>()("@repo/core/TrackingEvents") {}

const OpenPayload = Schema.Tuple([
  OrganizationIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
]);

const ClickPayload = Schema.fromJsonString(
  Schema.Tuple([
    OrganizationIdSchema,
    CampaignIdSchema,
    ContactIdSchema,
    Schema.String,
  ])
);

const decodeOpenPayload = Schema.decodeUnknownEffect(OpenPayload);

const decodeClickPayload = Schema.decodeUnknownEffect(ClickPayload);

/** Resolves the origin used for tracking links: `https://<trackingDomain>` if set, else `PublicPagesUrl`. */
export const trackingOriginFor = (trackingDomain: string | null) =>
  Effect.gen(function* resolveTrackingOrigin() {
    if (trackingDomain !== null) {
      return `https://${trackingDomain}`;
    }

    const { origin } = yield* PublicPagesUrl;

    return origin;
  });

/** Signs an open-tracking token for one Contact and Campaign. */
export const signOpenToken = (target: OpenTrackingTarget) =>
  Effect.gen(function* signOpen() {
    const tokens = yield* SignedTokens;

    return yield* tokens.sign(
      "track-open",
      [target.organizationId, target.campaignId, target.contactId].join(".")
    );
  });

/** Verifies an open-tracking token and returns its target IDs. */
export const verifyOpenToken = (token: string) =>
  Effect.gen(function* verifyOpen() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("track-open", token);

    const [organizationId, campaignId, contactId] = yield* decodeOpenPayload(
      payload.split(".")
    ).pipe(Effect.mapError(() => new InvalidToken()));

    return {
      campaignId,
      contactId,
      organizationId,
    } satisfies OpenTrackingTarget;
  });

/** Signs a click-tracking token containing the target IDs and validated destination URL. */
export const signClickToken = (target: ClickTrackingTarget) =>
  Effect.gen(function* signClick() {
    const normalized = parseTrackableUrl(target.url);

    if (normalized === null) {
      return yield* new InvalidToken();
    }

    const tokens = yield* SignedTokens;

    return yield* tokens.sign(
      "track-click",
      JSON.stringify([
        target.organizationId,
        target.campaignId,
        target.contactId,
        normalized,
      ])
    );
  });

/**
 * Verifies a click-tracking token and strictly re-validates that its
 * destination URL is an absolute `http:` or `https:` URL.
 */
export const verifyClickToken = (token: string) =>
  Effect.gen(function* verifyClick() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("track-click", token);

    const [organizationId, campaignId, contactId, rawUrl] =
      yield* decodeClickPayload(payload).pipe(
        Effect.mapError(() => new InvalidToken())
      );

    const normalized = parseTrackableUrl(rawUrl);

    if (normalized === null) {
      return yield* new InvalidToken();
    }

    return {
      campaignId,
      contactId,
      organizationId,
      url: normalized,
    } satisfies ClickTrackingTarget;
  });

/** Full URL for a Campaign email's 1x1 open-tracking pixel. */
export const openTrackingUrl = (
  target: OpenTrackingTarget,
  trackingDomain: string | null
) =>
  Effect.gen(function* buildOpenUrl() {
    const baseOrigin = yield* trackingOriginFor(trackingDomain);
    const token = yield* signOpenToken(target);

    return `${baseOrigin}/t/o?token=${token}`;
  });

/** Full URL for a Campaign email's signed click-tracking redirect. */
export const clickTrackingUrl = (
  target: ClickTrackingTarget,
  trackingDomain: string | null
) =>
  Effect.gen(function* buildClickUrl() {
    const baseOrigin = yield* trackingOriginFor(trackingDomain);
    const token = yield* signClickToken(target);

    return `${baseOrigin}/t/c?token=${token}`;
  });

// WARNING: the link's signature is the only check here (ADR 0007, ADR 0016): only this install can sign one, for one Contact and Campaign.
const inOrganizationOf =
  (target: OpenTrackingTarget) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(CurrentOrganization, { id: target.organizationId })
    );

/** Records a verified open target in its Organization. */
export const recordVerifiedOpen = (target: OpenTrackingTarget) =>
  Effect.gen(function* recordOpenTarget() {
    const tracking = yield* TrackingEvents;

    yield* tracking
      .recordOpen(target.campaignId, target.contactId)
      .pipe(inOrganizationOf(target));
  });

/** Verifies an open token and records the `opened` event. */
export const recordOpen = (token: string) =>
  Effect.gen(function* handleOpenToken() {
    const target = yield* verifyOpenToken(token);

    yield* recordVerifiedOpen(target);
  });

/** Records a verified click target in its Organization. */
export const recordVerifiedClick = (target: ClickTrackingTarget) =>
  Effect.gen(function* recordClickTarget() {
    const tracking = yield* TrackingEvents;

    yield* tracking
      .recordClick(target.campaignId, target.contactId)
      .pipe(inOrganizationOf(target));
  });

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

const commentRanges = (html: string) =>
  [...html.matchAll(COMMENT)].map(
    (comment) => [comment.index, comment.index + comment[0].length] as const
  );

const isInsideRanges = (
  index: number,
  ranges: readonly (readonly [number, number])[]
) => ranges.some(([start, end]) => index >= start && index < end);

/**
 * Rewrites trackable `<a href="...">` links in a Campaign's HTML body to
 * signed click-tracking URLs. Leaves HTML comments, `mailto:`, `tel:`, `#`
 * fragments, non-http/https links, and Mailquilt's own unsubscribe,
 * preferences, confirmation and tracking links untouched.
 */
export const rewriteLinksForTracking = (
  html: string,
  options: OpenTrackingTarget & { readonly trackingDomain: string | null }
) =>
  Effect.gen(function* rewriteLinks() {
    const { origin: publicOrigin } = yield* PublicUrl;
    const { origin: publicPagesOrigin } = yield* PublicPagesUrl;
    const trackingOrigin = yield* trackingOriginFor(options.trackingDomain);

    const internalOrigins = new Set([
      publicOrigin,
      publicPagesOrigin,
      trackingOrigin,
    ]);

    const comments = commentRanges(html);

    const matches = [...html.matchAll(ANCHOR_TAG)];

    if (matches.length === 0) {
      return html;
    }

    const parts: string[] = [];
    let cursor = 0;

    for (const match of matches) {
      const tagStart = match.index;
      const [tag] = match;

      if (isInsideRanges(tagStart, comments)) {
        continue;
      }

      const hrefMatch = HREF_ATTRIBUTE.exec(tag);

      if (hrefMatch === null) {
        continue;
      }

      const { groups } = hrefMatch;
      const rawValue = groups?.dq ?? groups?.sq ?? groups?.uq ?? "";
      const decodedHref = decodeHtmlEntities(rawValue);
      const normalized = parseTrackableUrl(decodedHref);

      if (
        normalized === null ||
        isInternalMailquiltLink(normalized, internalOrigins)
      ) {
        continue;
      }

      const trackedUrl = yield* clickTrackingUrl(
        {
          campaignId: options.campaignId,
          contactId: options.contactId,
          organizationId: options.organizationId,
          url: normalized,
        },
        options.trackingDomain
      ).pipe(Effect.orDie);

      const escapedTracked = escapeHtml(trackedUrl);
      const prefix = groups?.prefix ?? "";
      const attrStart = hrefMatch.index;
      const attrEnd = attrStart + hrefMatch[0].length;
      const rewrittenTag = `${tag.slice(0, attrStart)}${prefix}href="${escapedTracked}"${tag.slice(attrEnd)}`;

      parts.push(html.slice(cursor, tagStart), rewrittenTag);
      cursor = tagStart + tag.length;
    }

    if (cursor === 0) {
      return html;
    }

    parts.push(html.slice(cursor));

    return parts.join("");
  });

/**
 * Injects the 1x1 open-tracking pixel `<img>` just before the last `</body>`
 * outside HTML comments, or at the end of `html` when no `</body>` exists.
 */
export const injectOpenPixel = (html: string, pixelUrl: string) => {
  const pixel = `<img src="${escapeHtml(pixelUrl)}" alt="" width="1" height="1" style="display:block;width:1px;height:1px;border:0;margin:0;padding:0;overflow:hidden" />`;
  const comments = commentRanges(html);

  const outside = [...html.matchAll(CLOSING_BODY)].filter(
    (closing) => !isInsideRanges(closing.index, comments)
  );

  const at = outside.at(-1)?.index;

  return at === undefined
    ? `${html}${pixel}`
    : `${html.slice(0, at)}${pixel}${html.slice(at)}`;
};
