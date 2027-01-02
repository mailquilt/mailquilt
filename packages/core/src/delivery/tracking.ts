import {
  AutomationRunIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  escapeHtml,
  findLastClosingBodyIndex,
  OrganizationIdSchema,
  scanHtmlOpenTags,
  StepIdSchema,
} from "@repo/domain";
import type {
  AutomationRunId,
  CampaignId,
  ClickBotReason,
  ClickClassification,
  ClickRequestSignals,
  ContactId,
  OrganizationId,
  StepId,
} from "@repo/domain";
import { Context, Effect, Option, Predicate, Result, Schema } from "effect";
import type { DateTime } from "effect";
import { Url } from "effect/http";

import {
  emitAutomationTrigger,
  wakeAutomationDeliveryWait,
} from "../automations/automation-triggers.ts";
import {
  DeploymentMode,
  PublicPagesUrl,
  PublicUrl,
} from "../instance/instance-config.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import type { CurrentOrganization as CurrentOrganizationTag } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { enqueueOutboundWebhookEvent } from "../outbound-webhooks/outbound-webhooks.ts";
import { InvalidToken, SignedTokens } from "../security/signed-tokens.ts";
import { TrackingDomainCache } from "./tracking-domain-cache.ts";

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
  "/reconfirm",
  "/subscribe",
  "/archive",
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

/** Decodes common named and numeric HTML entities in attribute values. */
export const decodeHtmlEntities = (text: string) =>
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

  const parsed = Url.fromString(trimmed);

  if (Result.isFailure(parsed)) {
    return null;
  }

  const url = parsed.success;

  if (
    !ALLOWED_SCHEMES.has(url.protocol) ||
    url.hostname.length === 0 ||
    url.href.length > MAX_TRACKABLE_URL_LENGTH
  ) {
    return null;
  }

  return url.href;
};

/** Whom an open tracking pixel identifies: a Campaign or Automation delivery for one Contact. */
export type OpenTrackingTarget =
  | {
      readonly organizationId: OrganizationId;
      readonly campaignId: CampaignId;
      readonly contactId: ContactId;
    }
  | {
      readonly organizationId: OrganizationId;
      readonly automationRunId: AutomationRunId;
      readonly automationStepId: StepId;
      readonly contactId: ContactId;
    };

/** Whom a click tracking link identifies, plus the verified destination URL and optional DOM/canary metadata. */
export type ClickTrackingTarget = OpenTrackingTarget & {
  readonly canary?: boolean | undefined;
  readonly linkIndex?: number | undefined;
  readonly url: string;
};

/** Optional request metadata passed when recording an open event. */
export interface OpenTrackingContext {
  readonly receivedAt?: DateTime.Utc;
  readonly userAgent?: string | null;
}

/** Optional request and burst metadata passed when recording a click event (ADR 0034). */
export interface ClickTrackingContext {
  readonly canary?: boolean | undefined;
  readonly canaryCorrelated?: boolean | undefined;
  readonly linkIndex?: number | undefined;
  readonly receivedAt?: DateTime.Utc | undefined;
  readonly recentDistinctLinkCount?: number | undefined;
  readonly sequentialDomOrder?: boolean | undefined;
  readonly signals?: ClickRequestSignals | undefined;
}

/** One verified open or click event ready for immediate or micro-batched persistence. */
export type TrackingEventInput =
  | {
      readonly kind: "open";
      readonly receivedAt: DateTime.Utc;
      readonly target: OpenTrackingTarget;
      readonly userAgent: string | null;
    }
  | {
      readonly canaryCorrelated?: boolean | undefined;
      readonly kind: "click";
      readonly receivedAt: DateTime.Utc;
      readonly recentDistinctLinkCount?: number | undefined;
      readonly sequentialDomOrder?: boolean | undefined;
      readonly signals?: ClickRequestSignals | undefined;
      readonly target: ClickTrackingTarget;
    };

/** One tracking event confirmed persisted against an existing recipient or delivery row. */
export type RecordedTrackingEvent =
  | {
      readonly automationRunId?: AutomationRunId | undefined;
      readonly automationStepId?: StepId | undefined;
      readonly campaignId?: CampaignId | undefined;
      readonly contactId: ContactId;
      readonly deliveryId?: string | null | undefined;
      readonly kind: "open";
      readonly likelyMachineOpen: boolean;
    }
  | {
      readonly automationRunId?: AutomationRunId | undefined;
      readonly automationStepId?: StepId | undefined;
      readonly botReasons: readonly ClickBotReason[];
      readonly botScore: number;
      readonly campaignId?: CampaignId | undefined;
      readonly classification: ClickClassification;
      readonly contactId: ContactId;
      readonly deliveryId?: string | null | undefined;
      readonly kind: "click";
      readonly url: string;
    };

/** Result of recording an open event, carrying whether it matched machine-open heuristics. */
export interface RecordedOpenResult {
  readonly deliveryId?: string | null | undefined;
  readonly likelyMachineOpen: boolean;
  readonly recorded: boolean;
}

/** Result of recording a click event, carrying its per-event NHI classification (ADR 0034). */
export interface RecordedClickResult {
  readonly botReasons: readonly ClickBotReason[];
  readonly botScore: number;
  readonly classification: ClickClassification;
  readonly deliveryId?: string | null | undefined;
  readonly recorded: boolean;
}

/**
 * Port: records open and click tracking events in Postgres, updating
 * `delivery_events`, `campaign_totals`, `campaign_link_clicks`,
 * `campaign_recipient_link_clicks`, `automation_deliveries`, and
 * `contact_engagement` in one transaction scoped to `CurrentOrganization`.
 */
export class TrackingEvents extends Context.Service<
  TrackingEvents,
  {
    readonly recordOpen: (
      campaignId: CampaignId,
      contactId: ContactId,
      context?: OpenTrackingContext
    ) => Effect.Effect<RecordedOpenResult, never, CurrentOrganizationTag>;
    readonly recordClick: (
      campaignId: CampaignId,
      contactId: ContactId,
      url: string,
      context?: ClickTrackingContext
    ) => Effect.Effect<RecordedClickResult, never, CurrentOrganizationTag>;
    readonly recordAutomationOpen?: (
      runId: AutomationRunId,
      stepId: StepId,
      contactId: ContactId,
      context?: OpenTrackingContext
    ) => Effect.Effect<RecordedOpenResult, never, CurrentOrganizationTag>;
    readonly recordAutomationClick?: (
      runId: AutomationRunId,
      stepId: StepId,
      contactId: ContactId,
      url: string,
      context?: ClickTrackingContext
    ) => Effect.Effect<RecordedClickResult, never, CurrentOrganizationTag>;
    readonly recordBatch?: (
      events: readonly TrackingEventInput[]
    ) => Effect.Effect<
      readonly RecordedTrackingEvent[],
      never,
      CurrentOrganizationTag
    >;
  }
>()("@repo/core/TrackingEvents") {}

const CampaignOpenPayload = Schema.Tuple([
  OrganizationIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
]);

const AutomationOpenPayload = Schema.Tuple([
  OrganizationIdSchema,
  AutomationRunIdSchema,
  StepIdSchema,
  ContactIdSchema,
]);

const MAX_CLICK_LINK_INDEX = 10_000;

const ClickMetaSchema = Schema.Struct({
  c: Schema.optionalKey(Schema.Literal(1)),
  i: Schema.optionalKey(
    Schema.Int.check(
      Schema.isBetween({ maximum: MAX_CLICK_LINK_INDEX, minimum: 0 })
    )
  ),
});

const CampaignClickTuple = Schema.Tuple([
  OrganizationIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  Schema.String,
]);

const CampaignClickWithMetaTuple = Schema.Tuple([
  OrganizationIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  Schema.String,
  ClickMetaSchema,
]);

const AutomationClickTuple = Schema.Tuple([
  OrganizationIdSchema,
  AutomationRunIdSchema,
  StepIdSchema,
  ContactIdSchema,
  Schema.String,
]);

const AutomationClickWithMetaTuple = Schema.Tuple([
  OrganizationIdSchema,
  AutomationRunIdSchema,
  StepIdSchema,
  ContactIdSchema,
  Schema.String,
  ClickMetaSchema,
]);

const decodeCampaignOpenPayload =
  Schema.decodeUnknownEffect(CampaignOpenPayload);

const decodeAutomationOpenPayload = Schema.decodeUnknownEffect(
  AutomationOpenPayload
);

const decodeCampaignClickTuple = Schema.decodeUnknownEffect(CampaignClickTuple);

const decodeCampaignClickWithMetaTuple = Schema.decodeUnknownEffect(
  CampaignClickWithMetaTuple
);

const decodeAutomationClickTuple =
  Schema.decodeUnknownEffect(AutomationClickTuple);

const decodeAutomationClickWithMetaTuple = Schema.decodeUnknownEffect(
  AutomationClickWithMetaTuple
);

/** Resolves the origin used for tracking links: `https://<trackingDomain>` if set, else `PublicPagesUrl`. */
export const trackingOriginFor = (trackingDomain: string | null) =>
  Effect.gen(function* resolveTrackingOrigin() {
    if (trackingDomain !== null) {
      return `https://${trackingDomain}`;
    }

    const { origin } = yield* PublicPagesUrl;

    return origin;
  });

/** Signs an open-tracking token for one Contact and Campaign or Automation delivery. */
export const signOpenToken = (target: OpenTrackingTarget) =>
  Effect.gen(function* signOpen() {
    const tokens = yield* SignedTokens;

    const payload =
      "campaignId" in target
        ? [target.organizationId, target.campaignId, target.contactId].join(".")
        : [
            target.organizationId,
            target.automationRunId,
            target.automationStepId,
            target.contactId,
          ].join(".");

    return yield* tokens.sign("track-open", payload);
  });

/** Verifies an open-tracking token and returns its target IDs. */
export const verifyOpenToken = (token: string) =>
  Effect.gen(function* verifyOpen() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("track-open", token);
    const parts = payload.split(".");

    if (parts.length === 4) {
      const [organizationId, automationRunId, automationStepId, contactId] =
        yield* decodeAutomationOpenPayload(parts).pipe(
          Effect.mapError(() => new InvalidToken())
        );

      return {
        automationRunId,
        automationStepId,
        contactId,
        organizationId,
      } satisfies OpenTrackingTarget;
    }

    const [organizationId, campaignId, contactId] =
      yield* decodeCampaignOpenPayload(parts).pipe(
        Effect.mapError(() => new InvalidToken())
      );

    return {
      campaignId,
      contactId,
      organizationId,
    } satisfies OpenTrackingTarget;
  });

const clickTokenMetaOf = (target: ClickTrackingTarget) => {
  const validIndex =
    target.linkIndex !== undefined &&
    Number.isInteger(target.linkIndex) &&
    target.linkIndex >= 0 &&
    target.linkIndex <= MAX_CLICK_LINK_INDEX
      ? target.linkIndex
      : null;

  const isCanary = target.canary === true;

  if (isCanary && validIndex !== null) {
    return { c: 1 as const, i: validIndex };
  }

  if (isCanary) {
    return { c: 1 as const };
  }

  if (validIndex !== null) {
    return { i: validIndex };
  }

  return null;
};

/** Signs a click-tracking token containing the target IDs, validated destination URL, and optional DOM/canary metadata. */
export const signClickToken = (target: ClickTrackingTarget) =>
  Effect.gen(function* signClick() {
    const normalized = parseTrackableUrl(target.url);

    if (normalized === null) {
      return yield* new InvalidToken();
    }

    const tokens = yield* SignedTokens;
    const meta = clickTokenMetaOf(target);

    const items: unknown[] =
      "campaignId" in target
        ? [
            target.organizationId,
            target.campaignId,
            target.contactId,
            normalized,
          ]
        : [
            target.organizationId,
            target.automationRunId,
            target.automationStepId,
            target.contactId,
            normalized,
          ];

    if (meta !== null) {
      items.push(meta);
    }

    return yield* tokens.sign("track-click", JSON.stringify(items));
  });

const asClickTrackingTarget = (target: ClickTrackingTarget) => target;

const applyDecodedClickMeta = (
  base: ClickTrackingTarget,
  meta: { readonly c?: 1; readonly i?: number }
) => {
  if (meta.c === 1 && meta.i !== undefined) {
    return asClickTrackingTarget({ ...base, canary: true, linkIndex: meta.i });
  }

  if (meta.c === 1) {
    return asClickTrackingTarget({ ...base, canary: true });
  }

  if (meta.i !== undefined) {
    return asClickTrackingTarget({ ...base, linkIndex: meta.i });
  }

  return base;
};

/**
 * Verifies a click-tracking token and strictly re-validates that its
 * destination URL is an absolute `http:` or `https:` URL.
 */
export const verifyClickToken = (token: string) =>
  Effect.gen(function* verifyClick() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("track-click", token);

    let parsed: unknown;

    try {
      parsed = JSON.parse(payload);
    } catch {
      return yield* new InvalidToken();
    }

    if (!Array.isArray(parsed)) {
      return yield* new InvalidToken();
    }

    if (parsed.length === 4) {
      const [organizationId, campaignId, contactId, rawUrl] =
        yield* decodeCampaignClickTuple(parsed).pipe(
          Effect.mapError(() => new InvalidToken())
        );

      const normalized = parseTrackableUrl(rawUrl);

      if (normalized === null) {
        return yield* new InvalidToken();
      }

      return asClickTrackingTarget({
        campaignId,
        contactId,
        organizationId,
        url: normalized,
      });
    }

    if (parsed.length === 5 && Predicate.isObject(parsed[4])) {
      const [organizationId, campaignId, contactId, rawUrl, meta] =
        yield* decodeCampaignClickWithMetaTuple(parsed).pipe(
          Effect.mapError(() => new InvalidToken())
        );

      const normalized = parseTrackableUrl(rawUrl);

      if (normalized === null) {
        return yield* new InvalidToken();
      }

      return applyDecodedClickMeta(
        {
          campaignId,
          contactId,
          organizationId,
          url: normalized,
        },
        meta
      );
    }

    if (parsed.length === 5) {
      const [
        organizationId,
        automationRunId,
        automationStepId,
        contactId,
        rawUrl,
      ] = yield* decodeAutomationClickTuple(parsed).pipe(
        Effect.mapError(() => new InvalidToken())
      );

      const normalized = parseTrackableUrl(rawUrl);

      if (normalized === null) {
        return yield* new InvalidToken();
      }

      return asClickTrackingTarget({
        automationRunId,
        automationStepId,
        contactId,
        organizationId,
        url: normalized,
      });
    }

    if (parsed.length === 6) {
      const [
        organizationId,
        automationRunId,
        automationStepId,
        contactId,
        rawUrl,
        meta,
      ] = yield* decodeAutomationClickWithMetaTuple(parsed).pipe(
        Effect.mapError(() => new InvalidToken())
      );

      const normalized = parseTrackableUrl(rawUrl);

      if (normalized === null) {
        return yield* new InvalidToken();
      }

      return applyDecodedClickMeta(
        {
          automationRunId,
          automationStepId,
          contactId,
          organizationId,
          url: normalized,
        },
        meta
      );
    }

    return yield* new InvalidToken();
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

/** Full URL for an optional same-host hidden canary link used to flag automated scanners (ADR 0034). */
export const canaryTrackingUrl = (
  target: OpenTrackingTarget,
  trackingDomain: string | null
) =>
  Effect.gen(function* buildCanaryUrl() {
    const baseOrigin = yield* trackingOriginFor(trackingDomain);

    const token = yield* signClickToken({
      ...target,
      canary: true,
      url: `${baseOrigin}/`,
    });

    return `${baseOrigin}/t/c?token=${token}`;
  });

// WARNING: the link's signature is the only check here (ADR 0007, ADR 0016): only this install can sign one, for one Contact and Campaign.
const inOrganizationOf =
  (target: OpenTrackingTarget) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(CurrentOrganization, { id: target.organizationId })
    );

/**
 * Whether `requestHostname` is allowed to serve open or click tracking for
 * `target`'s Organization. On hosted installs, the Organization must have a
 * verified custom `trackingDomain` matching `requestHostname`. On self-hosted
 * installs, a configured `trackingDomain` accepts only that hostname, while
 * an unset `trackingDomain` accepts the `PublicPagesUrl` hostname.
 */
export const isTrackingHostAllowed = (
  target: OpenTrackingTarget,
  requestHostname: string | null
) =>
  Effect.gen(function* checkTrackingHost() {
    if (requestHostname === null) {
      return false;
    }

    const organizations = yield* Organizations;
    const cache = yield* Effect.serviceOption(TrackingDomainCache);

    const loadTrackingDomain = () =>
      organizations.trackingDomain.pipe(inOrganizationOf(target));

    const trackingState = Option.isSome(cache)
      ? yield* cache.value.getOrLoadOrgTrackingDomain(
          target.organizationId,
          loadTrackingDomain
        )
      : yield* loadTrackingDomain();

    if (Option.isNone(trackingState)) {
      return false;
    }

    const { hosted } = yield* DeploymentMode;

    if (hosted) {
      return (
        trackingState.value.domain !== null &&
        trackingState.value.verifiedAt !== null &&
        requestHostname === trackingState.value.domain
      );
    }

    if (trackingState.value.domain !== null) {
      return requestHostname === trackingState.value.domain;
    }

    const { origin } = yield* PublicPagesUrl;

    const parsedPublicPagesUrl = Url.fromString(origin);

    const publicPagesHostname = Result.isFailure(parsedPublicPagesUrl)
      ? null
      : parsedPublicPagesUrl.success.hostname.toLowerCase();

    return (
      publicPagesHostname !== null && requestHostname === publicPagesHostname
    );
  });

const recordOpenForTarget = (
  target: OpenTrackingTarget,
  context: OpenTrackingContext | undefined
) =>
  Effect.gen(function* recordOpenBranch() {
    const tracking = yield* TrackingEvents;

    if ("campaignId" in target) {
      return yield* tracking
        .recordOpen(target.campaignId, target.contactId, context)
        .pipe(inOrganizationOf(target));
    }

    if (tracking.recordAutomationOpen === undefined) {
      return { likelyMachineOpen: false, recorded: false };
    }

    return yield* tracking
      .recordAutomationOpen(
        target.automationRunId,
        target.automationStepId,
        target.contactId,
        context
      )
      .pipe(inOrganizationOf(target));
  });

/** Records a verified open target in its Organization and evaluates `email_opened` Automation Triggers. */
export const recordVerifiedOpen = (
  target: OpenTrackingTarget,
  context?: OpenTrackingContext
) =>
  Effect.gen(function* recordOpenTarget() {
    const result = yield* recordOpenForTarget(target, context);

    if (result.recorded) {
      if ("automationRunId" in target) {
        yield* wakeAutomationDeliveryWait({
          automationRunId: target.automationRunId,
          automationStepId: target.automationStepId,
          contactId: target.contactId,
          deliveryId: result.deliveryId ?? null,
          kind: "opened_step",
          likelyMachineOpen: result.likelyMachineOpen,
        }).pipe(inOrganizationOf(target));
      }

      yield* emitAutomationTrigger({
        contactId: target.contactId,
        kind: "email_opened",
        likelyMachineOpen: result.likelyMachineOpen,
      }).pipe(inOrganizationOf(target));

      yield* enqueueOutboundWebhookEvent("email.opened", {
        contactId: target.contactId,
        likelyMachineOpen: result.likelyMachineOpen,
        ...("campaignId" in target
          ? { campaignId: target.campaignId }
          : { automationRunId: target.automationRunId }),
      }).pipe(inOrganizationOf(target));
    }
  });

/**
 * Records a verified click target in its Organization and evaluates
 * `link_clicked` Automation Triggers only when the event is classified as
 * `"human"` (ADR 0034).
 */
export const recordVerifiedClick = (
  target: ClickTrackingTarget,
  context?: ClickTrackingContext
) =>
  Effect.gen(function* recordClickTarget() {
    const tracking = yield* TrackingEvents;

    const mergedContext: ClickTrackingContext = {
      ...context,
      canary: context?.canary ?? target.canary,
      linkIndex: context?.linkIndex ?? target.linkIndex,
    };

    let result: RecordedClickResult;

    if ("campaignId" in target) {
      result = yield* tracking
        .recordClick(
          target.campaignId,
          target.contactId,
          target.url,
          mergedContext
        )
        .pipe(inOrganizationOf(target));
    } else if (tracking.recordAutomationClick === undefined) {
      result = {
        botReasons: [],
        botScore: 0,
        classification: "human",
        recorded: false,
      };
    } else {
      result = yield* tracking
        .recordAutomationClick(
          target.automationRunId,
          target.automationStepId,
          target.contactId,
          target.url,
          mergedContext
        )
        .pipe(inOrganizationOf(target));
    }

    if (result.recorded && result.classification === "human") {
      if ("automationRunId" in target) {
        yield* wakeAutomationDeliveryWait({
          automationRunId: target.automationRunId,
          automationStepId: target.automationStepId,
          classification: result.classification,
          contactId: target.contactId,
          deliveryId: result.deliveryId ?? null,
          kind: "clicked_step",
          url: target.url,
        }).pipe(inOrganizationOf(target));
      }

      yield* emitAutomationTrigger({
        contactId: target.contactId,
        kind: "link_clicked",
        url: target.url,
      }).pipe(inOrganizationOf(target));

      yield* enqueueOutboundWebhookEvent("email.clicked", {
        contactId: target.contactId,
        url: target.url,
        ...("campaignId" in target
          ? { campaignId: target.campaignId }
          : { automationRunId: target.automationRunId }),
      }).pipe(inOrganizationOf(target));
    }
  });

/** Whether `href` points to one of Mailquilt's own endpoints on `internalOrigins`. */
export const isInternalMailquiltLink = (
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

/**
 * Rewrites trackable `<a href="...">` links in a Campaign's HTML body to
 * signed click-tracking URLs. Leaves HTML comments, `mailto:`, `tel:`, `#`
 * fragments, non-http/https links, and Mailquilt's own unsubscribe,
 * preferences, confirmation and tracking links untouched.
 */
export const rewriteLinksForTracking = (
  html: string,
  options: OpenTrackingTarget & {
    readonly publicPagesDomain?: string | null | undefined;
    readonly trackingDomain: string | null;
  }
) =>
  Effect.gen(function* rewriteLinks() {
    const { origin: publicOrigin } = yield* PublicUrl;
    const { origin: publicPagesOrigin } = yield* PublicPagesUrl;
    const trackingOrigin = yield* trackingOriginFor(options.trackingDomain);

    const internalOrigins = new Set([
      publicOrigin,
      publicPagesOrigin,
      trackingOrigin,
      ...(options.publicPagesDomain !== undefined &&
      options.publicPagesDomain !== null &&
      options.publicPagesDomain !== ""
        ? [`https://${options.publicPagesDomain}`]
        : []),
    ]);

    const anchorTags = scanHtmlOpenTags(html, "a");

    if (anchorTags.length === 0) {
      return html;
    }

    const parts: string[] = [];
    let cursor = 0;
    let rewrittenIndex = 0;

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

      const clickTarget: ClickTrackingTarget =
        "campaignId" in options
          ? {
              campaignId: options.campaignId,
              contactId: options.contactId,
              linkIndex: rewrittenIndex,
              organizationId: options.organizationId,
              url: normalized,
            }
          : {
              automationRunId: options.automationRunId,
              automationStepId: options.automationStepId,
              contactId: options.contactId,
              linkIndex: rewrittenIndex,
              organizationId: options.organizationId,
              url: normalized,
            };

      rewrittenIndex += 1;

      const trackedUrl = yield* clickTrackingUrl(
        clickTarget,
        options.trackingDomain
      ).pipe(Effect.orDie);

      const escapedTracked = escapeHtml(trackedUrl);

      parts.push(
        html.slice(cursor, hrefAttr.start),
        `href="${escapedTracked}"`
      );
      cursor = hrefAttr.end;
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
  const at = findLastClosingBodyIndex(html);

  return at === undefined
    ? `${html}${pixel}`
    : `${html.slice(0, at)}${pixel}${html.slice(at)}`;
};

/**
 * Injects an optional visually hidden, screen-reader-ignored, non-focusable
 * same-host canary link just before the last `</body>` (or at the end of
 * `html`). Uses `display:none` and empty link text so `plainTextOf` strips it
 * cleanly and it avoids Bayesian hidden-text spam triggers while still
 * catching link-crawling security gateways (ADR 0034).
 */
export const injectCanaryLink = (html: string, canaryUrl: string) => {
  const canary = `<a href="${escapeHtml(canaryUrl)}" data-mailquilt-canary="true" aria-hidden="true" tabindex="-1" style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all"></a>`;
  const at = findLastClosingBodyIndex(html);

  return at === undefined
    ? `${html}${canary}`
    : `${html.slice(0, at)}${canary}${html.slice(at)}`;
};
