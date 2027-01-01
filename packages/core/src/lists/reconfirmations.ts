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
  reconfirmEmailCopy,
  reconfirmEmailHtml,
  reconfirmEmailText,
  SubscriptionNotFound,
  SubscriptionNotSubscribed,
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
import { InvalidToken, SignedTokens } from "../security/signed-tokens.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import { preferencesPath } from "./preferences-link.ts";

const RECONFIRMATION_TOKEN_LIFETIME_DAYS = 30;

const MINUTE_MILLIS = 60_000;

/** Target Subscription named inside a signed re-confirmation token. */
export interface ReconfirmationTarget {
  readonly contactId: ContactId;
  readonly listId: ListId;
  readonly organizationId: OrganizationId;
}

/** Public-page state rendered by `GET /reconfirm` and `POST /reconfirm`. */
export interface SubscriptionReconfirmation {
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
  readonly recipientLocale: RecipientLocale;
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
      contactId: ContactId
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
      proof?: ConsentProof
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

const reconfirmationUrl = (target: ReconfirmationTarget) =>
  Effect.gen(function* buildReconfirmUrl() {
    const tokens = yield* SignedTokens;
    const { origin } = yield* PublicPagesUrl;
    const now = yield* DateTime.now;

    const token = yield* tokens.sign(
      "reconfirmation",
      [target.organizationId, target.listId, target.contactId].join("."),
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

    const [organizationId, listId, contactId] = yield* decodeTarget(
      payload.split(".")
    ).pipe(Effect.mapError(() => new InvalidToken()));

    return {
      contactId,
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
      .reconfirmationOf(target.listId, target.contactId)
      .pipe(inOrganizationOf(target));

    if (Option.isNone(found)) {
      return yield* new InvalidToken();
    }

    const { value } = found;

    if (
      value.status !== "subscribed" ||
      value.legalBasis === "express" ||
      value.optedOut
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
      .reconfirm(target.listId, target.contactId, proof)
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

/**
 * Member-triggered action to send a cookieless HMAC-signed CASL
 * re-confirmation email for one implied-consent Subscription.
 */
export const sendReconfirmationEmail = (contactId: ContactId, listId: ListId) =>
  Effect.gen(function* sendReconfirmEmail() {
    yield* requireOrganizationNotSuspended;

    if (yield* isOrganizationBillingReadOnly) {
      return yield* new BillingAccountReadOnly();
    }

    yield* requireSoftBufferVolumeAvailable;

    const organizationId = yield* currentOrganizationId;
    const reconfirmations = yield* Reconfirmations;
    const found = yield* reconfirmations.targetForSend(listId, contactId);

    if (Option.isNone(found)) {
      return yield* new SubscriptionNotFound();
    }

    const target = found.value;

    if (target.optedOut === true) {
      return yield* new SubscriptionNotSubscribed({
        detail: "This contact has opted out of marketing emails.",
      });
    }

    if (target.suppressed === true) {
      return yield* new SubscriptionNotSubscribed({
        detail: "This contact's address is suppressed.",
      });
    }

    if (target.status !== "subscribed") {
      return yield* new SubscriptionNotSubscribed({
        detail:
          "Only an actively subscribed implied-consent contact can receive a re-confirmation email.",
      });
    }

    if (!legalBasisSupportsExpiry(target.legalBasis)) {
      return yield* new SubscriptionNotSubscribed({
        detail:
          "Only an implied-consent subscription can receive a re-confirmation email.",
      });
    }

    const now = yield* DateTime.now;

    if (isSubscriptionConsentExpired(target, now)) {
      return yield* new SubscriptionNotSubscribed({
        detail:
          "Implied consent has already expired; send a new opt-in invitation or record express consent instead.",
      });
    }

    if (target.providerConnectionId === null) {
      return yield* new SubscriptionNotSubscribed({
        detail:
          "Connect a sending provider before sending a re-confirmation email.",
      });
    }

    const connections = yield* ProviderConnections;

    let active = yield* connections.withCredentials(
      target.providerConnectionId
    );

    const rate = yield* sendingRateOf(active);

    if (Option.isSome(rate)) {
      const interval = Duration.millis(MINUTE_MILLIS / rate.value);
      const slotNow = yield* DateTime.now;

      const slot = yield* connections.takeSendSlot(
        active.connection.id,
        interval,
        slotNow
      );

      if (Option.isSome(slot)) {
        const reserved = yield* DateTime.now;

        if (DateTime.isGreaterThan(slot.value, reserved)) {
          const waitDuration = DateTime.distance(reserved, slot.value);

          if (Duration.toMillis(waitDuration) > 0) {
            yield* Effect.sleep(waitDuration);

            if (
              Duration.isGreaterThanOrEqualTo(
                waitDuration,
                CREDENTIAL_RELOAD_WAIT_THRESHOLD
              )
            ) {
              active = yield* connections.withCredentials(
                target.providerConnectionId
              );
            }
          }
        }
      }
    }

    const reconfirmUrl = yield* reconfirmationUrl({
      contactId,
      listId,
      organizationId,
    });

    const addressLine =
      target.postalAddress === null
        ? null
        : postalAddressLine(target.organizationName, target.postalAddress);

    const locale = target.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE;
    const copy = reconfirmEmailCopy(locale);
    const noticeLabels = privacyNoticeLabelsFor(locale);

    const content = {
      addressLine,
      expiresDateLabel: formatExpiryDateLabel(target.consentExpiresAt, locale),
      grievanceOfficerContact: target.grievanceOfficerContact,
      grievanceOfficerLabel: noticeLabels.grievanceOfficer,
      legalFooter: target.legalFooter,
      listName: target.listName,
      locale,
      organizationName: target.organizationName,
      privacyNoticeLabel: noticeLabels.privacyNotice,
      privacyNoticeUrl: target.privacyNoticeUrl,
      reconfirmUrl,
    };

    const email: Types.Mutable<OutgoingEmail> = {
      from: active.connection.from,
      html: reconfirmEmailHtml(content),
      stream: "transactional",
      subject: copy.subject(target.listName),
      text: reconfirmEmailText(content),
      to: target.email,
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

    yield* sendThrough(active, email);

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
