import {
  BillingAccountReadOnly,
  ContactIdSchema,
  DEFAULT_RECIPIENT_LOCALE,
  EMPTY_CONSENT_PROOF,
  isSubscriptionConsentExpired,
  legalBasisSupportsExpiry,
  ListIdSchema,
  OrganizationIdSchema,
  postalAddressLine,
  privacyNoticeLabelsFor,
  ProviderConnectionNotFound,
  RateLimited,
  reconfirmEmailCopy,
  reconfirmEmailHtml,
  reconfirmEmailText,
  SubscriptionNotFound,
  SubscriptionNotSubscribed,
  TEST_EMAIL_LIMIT,
} from "@repo/domain";
import type {
  ConsentLegalBasis,
  ConsentProof,
  ContactId,
  ListId,
  OrganizationId,
  ProviderConnectionId,
  RecipientLocale,
  SubscriptionStatus,
} from "@repo/domain";
import { Context, DateTime, Duration, Effect, Option, Schema } from "effect";
import type { Types } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import {
  isOrganizationBillingReadOnly,
  isOrganizationIdBillingReadOnly,
  recordHostedAcceptedSend,
  requireSoftBufferVolumeAvailable,
} from "../billing/billing.ts";
import { PublicPagesUrl } from "../instance/instance-config.ts";
import { scrubLogText } from "../observability/log-scrub.ts";
import {
  CurrentOrganization,
  currentOrganizationId,
} from "../organizations/current-organization.ts";
import type { CurrentOrganization as CurrentOrganizationTag } from "../organizations/current-organization.ts";
import { requireOrganizationNotSuspended } from "../organizations/organizations.ts";
import { resolvePublicPagesOrigin } from "../organizations/public-pages-domain.ts";
import { enqueueOutboundWebhookEvent } from "../outbound-webhooks/outbound-webhooks.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import type { OutgoingEmail } from "../providers/provider-port.ts";
import {
  CREDENTIAL_RELOAD_WAIT_THRESHOLD,
  sendingRateOf,
  sendThrough,
} from "../providers/provider.ts";
import {
  signSmtpFeedbackToken,
  SMTP_FEEDBACK_HEADER,
} from "../providers/smtp/smtp-feedback-token.ts";
import { buildSmtpBounceEnvelope } from "../providers/smtp/smtp-verp.ts";
import { enqueueProviderSuppressionSync } from "../providers/suppression-sync-service.ts";
import { consumeRateLimit } from "../security/rate-limiter.ts";
import type { RateLimitInfo } from "../security/rate-limiter.ts";
import { InvalidToken, SignedTokens } from "../security/signed-tokens.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import { Confirmations } from "./confirmations.ts";
import { preferencesPath } from "./preferences-link.ts";

const RECONFIRMATION_TOKEN_LIFETIME_DAYS = 30;

const MINUTE_MILLIS = 60_000;

const ISSUED_AT_DIGITS = /^\d{1,19}$/u;

const MAX_EPOCH_MICROS = 8_640_000_000_000_000_000n;

const LEGACY_MILLIS_MAX_DIGITS = 14;

const MICROS_PER_MILLI = 1000n;

const RECONFIRM_ACTOR_LIMIT = {
  max: TEST_EMAIL_LIMIT.max,
  window: Duration.minutes(TEST_EMAIL_LIMIT.minutes),
} as const;

const RECONFIRM_SUBSCRIPTION_LIMIT = {
  max: 3,
  window: Duration.minutes(10),
} as const;

const MAX_RECONFIRM_SYNC_SLOT_WAIT = Duration.seconds(10);

/** Target Subscription named inside a signed re-confirmation token. */
export interface ReconfirmationTarget {
  readonly contactId: ContactId;
  readonly issuedAtMicros?: bigint | undefined;
  readonly listId: ListId;
  readonly organizationId: OrganizationId;
}

/** Public-page state rendered by `GET /reconfirm` and `POST /reconfirm`. */
export interface SubscriptionReconfirmation {
  readonly alreadyReconfirmed?: boolean | undefined;
  readonly consentExpiresAt: DateTime.Utc | null;
  readonly email: string;
  readonly grievanceOfficerContact?: string | null | undefined;
  readonly legalBasis: ConsentLegalBasis;
  readonly listName: string;
  readonly optedOut: boolean;
  readonly organizationName: string;
  readonly privacyNoticeUrl?: string | null | undefined;
  readonly recipientLocale?: RecipientLocale | undefined;
  readonly status: SubscriptionStatus;
  readonly suppressed?: boolean | undefined;
}

/** Public-page state including a signed preferences-center return path. */
export interface ReconfirmationPage extends SubscriptionReconfirmation {
  readonly preferencesPath: string;
}

/** Data needed to send one CASL implied-to-express re-confirmation email. */
export interface ReconfirmationEmailData {
  readonly consentExpiresAt: DateTime.Utc | null;
  readonly email: string;
  readonly grievanceOfficerContact?: string | null | undefined;
  readonly legalBasis: ConsentLegalBasis;
  readonly legalFooter: string | null;
  readonly listName: string;
  readonly optedOut?: boolean | undefined;
  readonly organizationName: string;
  readonly postalAddress: string | null;
  readonly privacyNoticeUrl?: string | null | undefined;
  readonly providerConnectionId: ProviderConnectionId | null;
  readonly publicPagesDomain?: string | null | undefined;
  readonly publicPagesDomainVerifiedAt?: DateTime.Utc | null | undefined;
  readonly recipientLocale: RecipientLocale;
  readonly serverNowMicros?: bigint | undefined;
  readonly status: SubscriptionStatus;
  readonly suppressed?: boolean | undefined;
}

/** Outcome of atomically upgrading a Subscription via `/reconfirm`. */
export type ReconfirmSubscriptionOutcome =
  | "notFound"
  | "reconfirmed"
  | "alreadyExpress"
  | "notEligible";

/**
 * Port: cookieless CASL implied-to-express consent re-confirmation reads and
 * atomic upgrade transitions, scoped to the Organization named by the token
 * or authenticated request.
 */
export class Reconfirmations extends Context.Service<
  Reconfirmations,
  {
    readonly reconfirmationOf: (
      listId: ListId,
      contactId: ContactId,
      tokenIssuedAtMicros?: bigint
    ) => Effect.Effect<
      Option.Option<SubscriptionReconfirmation>,
      never,
      CurrentOrganizationTag
    >;
    readonly targetForSend: (
      listId: ListId,
      contactId: ContactId
    ) => Effect.Effect<
      Option.Option<ReconfirmationEmailData>,
      never,
      CurrentOrganizationTag
    >;
    readonly reconfirm: (
      listId: ListId,
      contactId: ContactId,
      proof?: ConsentProof,
      tokenIssuedAtMicros?: bigint
    ) => Effect.Effect<
      ReconfirmSubscriptionOutcome,
      never,
      CurrentOrganizationTag
    >;
  }
>()("@repo/core/Reconfirmations") {}

const Target = Schema.Tuple([
  OrganizationIdSchema,
  ListIdSchema,
  ContactIdSchema,
]);

const decodeTarget = Schema.decodeUnknownEffect(Target);

const reconfirmationUrl = (
  target: ReconfirmationTarget,
  customOrigin?: string
) =>
  Effect.gen(function* buildReconfirmUrl() {
    const tokens = yield* SignedTokens;
    const origin = customOrigin ?? (yield* PublicPagesUrl).origin;
    const now = yield* DateTime.now;

    const issuedAtMicros =
      target.issuedAtMicros ??
      BigInt(DateTime.toEpochMillis(now)) * MICROS_PER_MILLI;

    const token = yield* tokens.sign(
      "reconfirmation",
      [
        target.organizationId,
        target.listId,
        target.contactId,
        issuedAtMicros.toString(),
      ].join("."),
      {
        expiresAt: DateTime.add(now, {
          days: RECONFIRMATION_TOKEN_LIFETIME_DAYS,
        }),
      }
    );

    return `${origin}/reconfirm?token=${token}`;
  });

const targetOf = (token: string) =>
  Effect.gen(function* parseReconfirmToken() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("reconfirmation", token);
    const parts = payload.split(".");

    if (parts.length !== 3 && parts.length !== 4) {
      return yield* new InvalidToken();
    }

    const [organizationId, listId, contactId] = yield* decodeTarget(
      parts.slice(0, 3)
    ).pipe(Effect.mapError(() => new InvalidToken()));

    let issuedAtMicros: bigint | undefined;

    if (parts.length === 4) {
      const rawIssuedAt = parts[3] ?? "";

      if (!ISSUED_AT_DIGITS.test(rawIssuedAt)) {
        return yield* new InvalidToken();
      }

      const rawNumber = BigInt(rawIssuedAt);

      issuedAtMicros =
        rawIssuedAt.length <= LEGACY_MILLIS_MAX_DIGITS
          ? rawNumber * MICROS_PER_MILLI
          : rawNumber;

      if (issuedAtMicros > MAX_EPOCH_MICROS) {
        return yield* new InvalidToken();
      }
    }

    return {
      contactId,
      issuedAtMicros,
      listId,
      organizationId,
    } satisfies ReconfirmationTarget;
  });

const inOrganizationOf =
  (target: ReconfirmationTarget) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(CurrentOrganization, { id: target.organizationId })
    );

const formatExpiryDateLabel = (
  expiresAt: DateTime.Utc | null,
  locale: RecipientLocale
) => {
  if (expiresAt === null) {
    return null;
  }

  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(DateTime.toDateUtc(expiresAt));
};

/** Loads read-only state for `GET /reconfirm?token=...`. Changes nothing. */
export const reconfirmationPage = (token: string) =>
  Effect.gen(function* readReconfirmationPage() {
    const target = yield* targetOf(token);

    if (yield* isOrganizationIdBillingReadOnly(target.organizationId)) {
      return yield* new InvalidToken();
    }

    const reconfirmations = yield* Reconfirmations;

    const found = yield* reconfirmations
      .reconfirmationOf(target.listId, target.contactId, target.issuedAtMicros)
      .pipe(inOrganizationOf(target));

    if (Option.isNone(found)) {
      return yield* new InvalidToken();
    }

    const { value } = found;

    if (
      value.status !== "subscribed" ||
      value.legalBasis === "express" ||
      value.optedOut ||
      value.suppressed === true ||
      value.alreadyReconfirmed === true
    ) {
      return yield* new InvalidToken();
    }

    return {
      ...value,
      preferencesPath: yield* preferencesPath(target),
    } satisfies ReconfirmationPage;
  });

/** Atomically upgrades an implied Subscription to express consent via `POST /reconfirm`. */
export const reconfirmSubscription = (
  token: string,
  proof: ConsentProof = EMPTY_CONSENT_PROOF
) =>
  Effect.gen(function* submitReconfirmation() {
    const target = yield* targetOf(token);

    if (yield* isOrganizationIdBillingReadOnly(target.organizationId)) {
      return yield* new InvalidToken();
    }

    const reconfirmations = yield* Reconfirmations;

    const outcome = yield* reconfirmations
      .reconfirm(target.listId, target.contactId, proof, target.issuedAtMicros)
      .pipe(inOrganizationOf(target));

    if (outcome !== "reconfirmed") {
      return yield* new InvalidToken();
    }

    const found = yield* reconfirmations
      .reconfirmationOf(target.listId, target.contactId)
      .pipe(inOrganizationOf(target));

    if (Option.isNone(found)) {
      return yield* new InvalidToken();
    }

    return {
      ...found.value,
      preferencesPath: yield* preferencesPath(target),
    } satisfies ReconfirmationPage;
  });

const validateReconfirmationTarget = (
  target: ReconfirmationEmailData,
  now: DateTime.Utc
) => {
  if (target.optedOut === true) {
    return Effect.fail(
      new SubscriptionNotSubscribed({
        detail: "This contact has opted out of marketing emails.",
      })
    );
  }

  if (target.suppressed === true) {
    return Effect.fail(
      new SubscriptionNotSubscribed({
        detail: "This contact's address is suppressed.",
      })
    );
  }

  if (target.status !== "subscribed") {
    return Effect.fail(
      new SubscriptionNotSubscribed({
        detail:
          "Only an actively subscribed implied-consent contact can receive a re-confirmation email.",
      })
    );
  }

  if (!legalBasisSupportsExpiry(target.legalBasis)) {
    return Effect.fail(
      new SubscriptionNotSubscribed({
        detail:
          "Only an implied-consent subscription can receive a re-confirmation email.",
      })
    );
  }

  if (isSubscriptionConsentExpired(target, now)) {
    return Effect.fail(
      new SubscriptionNotSubscribed({
        detail:
          "Implied consent has already expired; send a new opt-in invitation or record express consent instead.",
      })
    );
  }

  if (target.providerConnectionId === null) {
    return Effect.fail(
      new SubscriptionNotSubscribed({
        detail:
          "Connect a sending provider before sending a re-confirmation email.",
      })
    );
  }

  return Effect.succeed(target.providerConnectionId);
};

/**
 * Member-triggered action to send a cookieless HMAC-signed CASL
 * re-confirmation email for one implied-consent Subscription.
 */
export const sendReconfirmationEmail = <R = never>(
  contactId: ContactId,
  listId: ListId,
  options?: {
    readonly onRateLimit?:
      | ((info: RateLimitInfo) => Effect.Effect<void, never, R>)
      | undefined;
  }
) =>
  Effect.gen(function* sendReconfirmEmail() {
    yield* requireOrganizationNotSuspended;

    if (yield* isOrganizationBillingReadOnly) {
      return yield* new BillingAccountReadOnly();
    }

    yield* requireSoftBufferVolumeAvailable;

    const organizationId = yield* currentOrganizationId;
    const userOption = yield* Effect.serviceOption(CurrentUser);

    const actorRateKey = Option.isSome(userOption)
      ? `reconfirm-send:user:${userOption.value.id}`
      : `reconfirm-send:org:${organizationId}`;

    let actorRateLimit: RateLimitInfo | undefined;

    yield* consumeRateLimit(actorRateKey, RECONFIRM_ACTOR_LIMIT, (info) =>
      Effect.gen(function* recordActorRateLimit() {
        actorRateLimit = info;

        if (options?.onRateLimit !== undefined) {
          yield* options.onRateLimit(info);
        }
      })
    );

    const reconfirmations = yield* Reconfirmations;
    const found = yield* reconfirmations.targetForSend(listId, contactId);

    if (Option.isNone(found)) {
      return yield* new SubscriptionNotFound();
    }

    const target = found.value;
    const now = yield* DateTime.now;

    const providerConnectionId = yield* validateReconfirmationTarget(
      target,
      now
    );

    yield* consumeRateLimit(
      `reconfirm-send:sub:${organizationId}:${contactId}:${listId}`,
      RECONFIRM_SUBSCRIPTION_LIMIT,
      (info) => {
        if (options?.onRateLimit === undefined) {
          return Effect.void;
        }

        if (
          info.retryAfterSeconds !== undefined ||
          actorRateLimit === undefined ||
          info.remaining < actorRateLimit.remaining
        ) {
          return options.onRateLimit(info);
        }

        return Effect.void;
      }
    );

    const connections = yield* ProviderConnections;
    const opened = yield* connections.withCredentials(providerConnectionId);

    const queriedRemoteRate =
      opened.provider === "ses" && opened.connection.emailsPerMinute === null;

    const rate = yield* sendingRateOf(opened);

    let waited = false;
    let shouldReloadCredentials = false;

    if (Option.isSome(rate)) {
      const interval = Duration.millis(MINUTE_MILLIS / rate.value);
      const slotNow = yield* DateTime.now;

      const slot = yield* connections.takeSendSlot(
        opened.connection.id,
        interval,
        slotNow
      );

      if (Option.isNone(slot)) {
        return yield* new ProviderConnectionNotFound();
      }

      const reserved = yield* DateTime.now;

      if (DateTime.isGreaterThan(slot.value, reserved)) {
        const waitDuration = DateTime.distance(reserved, slot.value);

        if (Duration.toMillis(waitDuration) > 0) {
          if (
            Duration.isGreaterThan(waitDuration, MAX_RECONFIRM_SYNC_SLOT_WAIT)
          ) {
            const retryAfterSeconds = Math.max(
              1,
              Math.ceil(Duration.toSeconds(waitDuration))
            );

            if (options?.onRateLimit !== undefined) {
              yield* options.onRateLimit({
                limit: 1,
                remaining: 0,
                resetSeconds: retryAfterSeconds,
                retryAfterSeconds,
              });
            }

            return yield* new RateLimited({ retryAfterSeconds });
          }

          yield* Effect.sleep(waitDuration);
          waited = true;
          shouldReloadCredentials = Duration.isGreaterThanOrEqualTo(
            waitDuration,
            CREDENTIAL_RELOAD_WAIT_THRESHOLD
          );
        }
      }
    }

    const recheckTarget = Effect.gen(function* recheckReconfirmationTarget() {
      yield* requireOrganizationNotSuspended;

      if (yield* isOrganizationIdBillingReadOnly(organizationId)) {
        return yield* new BillingAccountReadOnly();
      }

      yield* requireSoftBufferVolumeAvailable;

      const rechecked = yield* reconfirmations.targetForSend(listId, contactId);

      if (Option.isNone(rechecked)) {
        return yield* new SubscriptionNotFound();
      }

      const recheckedNow = yield* DateTime.now;

      const recheckedConnectionId = yield* validateReconfirmationTarget(
        rechecked.value,
        recheckedNow
      );

      if (
        !shouldReloadCredentials &&
        recheckedConnectionId === opened.connection.id
      ) {
        return {
          active: opened,
          current: rechecked.value,
        };
      }

      const reloaded = yield* connections.withCredentials(
        recheckedConnectionId
      );

      return {
        active: reloaded,
        current: rechecked.value,
      };
    });

    const { active, current } =
      waited || queriedRemoteRate
        ? yield* recheckTarget
        : { active: opened, current: target };

    const defaultPublicOrigin = (yield* PublicPagesUrl).origin;

    const reconfirmUrl = yield* reconfirmationUrl(
      {
        contactId,
        issuedAtMicros: current.serverNowMicros,
        listId,
        organizationId,
      },
      resolvePublicPagesOrigin(defaultPublicOrigin, current)
    );

    const addressLine =
      current.postalAddress === null
        ? null
        : postalAddressLine(current.organizationName, current.postalAddress);

    const locale = current.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE;
    const copy = reconfirmEmailCopy(locale);
    const noticeLabels = privacyNoticeLabelsFor(locale);

    const content = {
      addressLine,
      expiresDateLabel: formatExpiryDateLabel(current.consentExpiresAt, locale),
      grievanceOfficerContact: current.grievanceOfficerContact,
      grievanceOfficerLabel: noticeLabels.grievanceOfficer,
      legalFooter: current.legalFooter,
      listName: current.listName,
      locale,
      organizationName: current.organizationName,
      privacyNoticeLabel: noticeLabels.privacyNotice,
      privacyNoticeUrl: current.privacyNoticeUrl,
      reconfirmUrl,
    };

    const email: Types.Mutable<OutgoingEmail> = {
      from: active.connection.from,
      html: reconfirmEmailHtml(content),
      stream: "transactional",
      subject: copy.subject(current.listName),
      text: reconfirmEmailText(content),
      to: current.email,
    };

    if (active.provider === "smtp") {
      const feedbackTarget = {
        contactId,
        kind: "confirmation" as const,
      };

      email.headers = {
        [SMTP_FEEDBACK_HEADER]: yield* signSmtpFeedbackToken(
          organizationId,
          feedbackTarget
        ),
      };

      const envelopeFrom = yield* buildSmtpBounceEnvelope(
        organizationId,
        active.connection,
        feedbackTarget
      );

      if (envelopeFrom !== undefined) {
        email.envelopeFrom = envelopeFrom;
      }
    }

    const confirmations = yield* Confirmations;

    const sent = yield* sendThrough(active, email).pipe(
      Effect.tapErrorTag("SendBounced", (bounced) =>
        confirmations
          .recordSyncBounce({
            contactId,
            email: current.email,
            kind: bounced.kind,
          })
          .pipe(
            catchNonInterruptCause((cause) =>
              Effect.logWarning(
                "Failed to record sync bounce after re-confirmation email",
                {
                  cause: scrubLogText(String(cause)),
                  contactId,
                  organizationId,
                }
              )
            ),
            Effect.andThen(
              enqueueOutboundWebhookEvent("email.bounced", {
                kind: bounced.kind,
                providerMessageId: null,
                recipient: current.email,
                source: "confirmation",
              })
            ),
            Effect.andThen(
              bounced.kind === "hard-bounce"
                ? enqueueProviderSuppressionSync(
                    organizationId,
                    "hard-bounce",
                    [current.email]
                  )
                : Effect.void
            ),
            Effect.andThen(
              // WARNING: never log the recipient's email address or message content (docs/security.md).
              Effect.logWarning(
                `Re-confirmation email bounced synchronously (${bounced.kind})`
              )
            )
          )
      )
    );

    if (sent.messageId.length > 0) {
      yield* confirmations
        .recordDelivery({
          contactId,
          email: current.email,
          providerMessageId: sent.messageId,
        })
        .pipe(
          catchNonInterruptCause((cause) =>
            Effect.logWarning(
              "Failed to record delivery after re-confirmation email",
              {
                cause: scrubLogText(String(cause)),
                contactId,
                organizationId,
              }
            )
          )
        );
    }

    yield* recordHostedAcceptedSend.pipe(
      catchNonInterruptCause((cause) =>
        Effect.logWarning(
          "Failed to record hosted send usage after re-confirmation email",
          {
            cause: scrubLogText(String(cause)),
            contactId,
            organizationId,
          }
        )
      )
    );
  });
