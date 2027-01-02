import {
  confirmationEmailHtml,
  confirmationEmailText,
  ContactIdSchema,
  DEFAULT_RECIPIENT_LOCALE,
  EMPTY_CONSENT_PROOF,
  ListIdSchema,
  OrganizationIdSchema,
  postalAddressLine,
  privacyNoticeLabelsFor,
  resolveConfirmationEmailCopy,
} from "@repo/domain";
import type {
  ConsentProof,
  ContactId,
  ListId,
  OrganizationId,
  ProviderConnectionId,
  RecipientLocale,
  SubscriptionStatus,
  TypedContactFieldValue,
} from "@repo/domain";
import {
  Cause,
  Context,
  DateTime,
  Duration,
  Effect,
  Option,
  Schema,
} from "effect";
import type { Types } from "effect";

import { emitAutomationTrigger } from "../automations/automation-triggers.ts";
import {
  isOrganizationBillingReadOnly,
  isOrganizationIdBillingReadOnly,
  recordHostedAcceptedSend,
  requireSoftBufferVolumeAvailable,
} from "../billing/billing.ts";
import { BatchDeferred } from "../campaigns/campaign-errors.ts";
import { PublicPagesUrl } from "../instance/instance-config.ts";
import { scrubLogText } from "../observability/log-scrub.ts";
import {
  CurrentOrganization,
  currentOrganizationId,
} from "../organizations/current-organization.ts";
import type { CurrentOrganization as CurrentOrganizationTag } from "../organizations/current-organization.ts";
import { resolvePublicPagesOrigin } from "../organizations/public-pages-domain.ts";
import { enqueueOutboundWebhookEvent } from "../outbound-webhooks/outbound-webhooks.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import type { OutgoingEmail } from "../providers/provider-port.ts";
import {
  CREDENTIAL_RELOAD_WAIT_THRESHOLD,
  sendingRateOf,
  sendThrough,
} from "../providers/provider.ts";
import type { SyncBounceKind } from "../providers/send-errors.ts";
import {
  signSmtpFeedbackToken,
  SMTP_FEEDBACK_HEADER,
} from "../providers/smtp/smtp-feedback-token.ts";
import { buildSmtpBounceEnvelope } from "../providers/smtp/smtp-verp.ts";
import { enqueueProviderSuppressionSync } from "../providers/suppression-sync-service.ts";
import { asQueuedFor, QUEUE_RETRIES } from "../queue/queue.ts";
import { InvalidToken, SignedTokens } from "../security/signed-tokens.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import type { SendConfirmationEmail } from "./list-jobs.ts";
import { preferencesPath } from "./preferences-link.ts";

/** How many days a signed double opt-in confirmation link stays valid. */
export const CONFIRMATION_TOKEN_LIFETIME_DAYS = 7;

const MINUTE_MILLIS = 60_000;

/** Whose pending Subscription a confirmation link acts on. */
export interface ConfirmationTarget {
  readonly organizationId: OrganizationId;
  readonly listId: ListId;
  readonly contactId: ContactId;
}

/** What the confirmation page shows a Contact who opened their link. */
export interface SubscriptionConfirmation {
  readonly brandLogoUrl?: string | null | undefined;
  readonly grievanceOfficerContact?: string | null | undefined;
  readonly organizationName: string;
  readonly listName: string;
  readonly email: string;
  readonly privacyNoticeUrl?: string | null | undefined;
  readonly status: SubscriptionStatus;
  readonly optedOut: boolean;
  readonly pendingUpgrade?: boolean | undefined;
  readonly recipientLocale?: RecipientLocale | undefined;
}

/** What the confirmation page shows, with the path of the Contact's preferences page. */
export interface ConfirmationPage extends SubscriptionConfirmation {
  readonly preferencesPath: string;
}

/** Everything needed to send one double opt-in confirmation email. */
export interface PendingConfirmation {
  readonly email: string;
  readonly organizationName: string;
  readonly postalAddress: string | null;
  readonly legalFooter?: string | null | undefined;
  readonly privacyNoticeUrl?: string | null | undefined;
  readonly grievanceOfficerContact?: string | null | undefined;
  readonly recipientLocale?: RecipientLocale | undefined;
  readonly listName: string;
  readonly subject: string;
  readonly body: string;
  readonly buttonLabel: string;
  /** The List's Provider Connection, or the Organization's default, or `null` if the Organization has none. */
  readonly providerConnectionId: ProviderConnectionId | null;
  readonly publicPagesDomain?: string | null | undefined;
  readonly publicPagesDomainVerifiedAt?: DateTime.Utc | null | undefined;
}

/** One sent confirmation email recorded so bounce/complaint webhooks can match it. */
export interface ConfirmationDelivery {
  readonly contactId: ContactId;
  readonly email: string;
  readonly providerMessageId: string;
}

/** Post-commit Contact activity deferred from a double opt-in signup and applied during `/confirm`. */
export interface ConfirmedSignupActivity {
  readonly contactCreated: boolean;
  readonly email: string;
  readonly upgradedFromSubscribed: boolean;
  readonly writtenFields: readonly {
    readonly key: string;
    readonly value: TypedContactFieldValue;
  }[];
}

/** Outcome of attempting to confirm a Subscription in one transaction. */
export type ConfirmSubscriptionOutcome = "confirmed" | "notFound" | "unchanged";

/**
 * Port: double opt-in confirmation reads and transitions, scoped to the
 * Organization the token or queue message names.
 */
export class Confirmations extends Context.Service<
  Confirmations,
  {
    /** The Subscription as the confirmation page shows it, or none when gone. */
    readonly confirmationOf: (
      listId: ListId,
      contactId: ContactId
    ) => Effect.Effect<
      Option.Option<SubscriptionConfirmation>,
      never,
      CurrentOrganizationTag
    >;
    /**
     * Moves a `pending` Subscription to `subscribed` (or upgrades an existing
     * non-express `subscribed` Subscription with a pending double opt-in
     * upgrade request), recording `double-opt-in` express consent, applying
     * any deferred `pending_signup_state` mutations atomically, and lifting
     * an Opt-out when present. Leaves other Subscriptions untouched, and
     * returns `"notFound"` when the Contact or Subscription does not exist.
     */
    readonly confirm: (
      listId: ListId,
      contactId: ContactId,
      proof?: ConsentProof,
      onConfirmed?: (activity?: ConfirmedSignupActivity) => Effect.Effect<void>
    ) => Effect.Effect<
      ConfirmSubscriptionOutcome,
      never,
      CurrentOrganizationTag
    >;
    /**
     * Loads what's needed to send a confirmation email, or none when the
     * Subscription is no longer `pending`, the Contact has an Opt-out, or
     * their address is Suppressed.
     */
    readonly pendingFor: (
      listId: ListId,
      contactId: ContactId
    ) => Effect.Effect<
      Option.Option<PendingConfirmation>,
      never,
      CurrentOrganizationTag
    >;
    /**
     * Atomically claims a queued double opt-in confirmation send by its
     * `claimId` before invoking the Provider so retries of the same job never
     * deliver duplicates while an explicit resend gets a fresh `claimId`
     * (ADR 0014). Returns `true` if claimed, or `false` if already claimed.
     */
    readonly claimDelivery: (claim: {
      readonly claimId: string;
    }) => Effect.Effect<boolean, never, CurrentOrganizationTag>;
    /**
     * Releases a confirmation send claim after a deferred or permanently failed
     * Provider refusal so a retry may attempt delivery again.
     */
    readonly releaseClaim: (claim: {
      readonly claimId: string;
    }) => Effect.Effect<void, never, CurrentOrganizationTag>;
    /**
     * Records a sent confirmation email's Provider message ID so SES bounces
     * and complaints can match it back to the address and apply Suppression
     * rules. Duplicate message IDs are ignored.
     */
    readonly recordDelivery: (
      delivery: ConfirmationDelivery
    ) => Effect.Effect<void, never, CurrentOrganizationTag>;
    /**
     * Records a synchronous SMTP recipient bounce for a confirmation email in
     * `confirmation_deliveries` and applies Suppression rules without an
     * accepted Provider message ID.
     */
    readonly recordSyncBounce: (bounce: {
      readonly contactId: ContactId;
      readonly email: string;
      readonly kind: SyncBounceKind;
    }) => Effect.Effect<void, never, CurrentOrganizationTag>;
  }
>()("@repo/core/Confirmations") {}

const Target = Schema.Tuple([
  OrganizationIdSchema,
  ListIdSchema,
  ContactIdSchema,
]);

const decodeTarget = Schema.decodeUnknownEffect(Target);

const confirmationUrl = (target: ConfirmationTarget, customOrigin?: string) =>
  Effect.gen(function* confirmationLink() {
    const tokens = yield* SignedTokens;
    const origin = customOrigin ?? (yield* PublicPagesUrl).origin;
    const now = yield* DateTime.now;

    const token = yield* tokens.sign(
      "confirmation",
      [target.organizationId, target.listId, target.contactId].join("."),
      {
        expiresAt: DateTime.add(now, {
          days: CONFIRMATION_TOKEN_LIFETIME_DAYS,
        }),
      }
    );

    return `${origin}/confirm?token=${token}`;
  });

const targetOf = (token: string) =>
  Effect.gen(function* target() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("confirmation", token);

    const [organizationId, listId, contactId] = yield* decodeTarget(
      payload.split(".")
    ).pipe(Effect.mapError(() => new InvalidToken()));

    return {
      contactId,
      listId,
      organizationId,
    } satisfies ConfirmationTarget;
  });

// WARNING: the link's signature is the only check here, as an unsubscribe link's is (ADR 0016): only this install can sign one, for one Contact and List.
const inOrganizationOf =
  (target: ConfirmationTarget) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(CurrentOrganization, { id: target.organizationId })
    );

const foundFor = (target: ConfirmationTarget) =>
  Effect.gen(function* findConfirmation() {
    const confirmations = yield* Confirmations;

    const found = yield* confirmations
      .confirmationOf(target.listId, target.contactId)
      .pipe(inOrganizationOf(target));

    if (Option.isNone(found)) {
      return yield* new InvalidToken();
    }

    return found.value;
  });

/** What the confirmation page shows for a link. Changes nothing. */
export const confirmationPage = (token: string) =>
  Effect.gen(function* readConfirmationPage() {
    const target = yield* targetOf(token);

    if (yield* isOrganizationIdBillingReadOnly(target.organizationId)) {
      return yield* new InvalidToken();
    }

    const confirmation = yield* foundFor(target);

    return {
      ...confirmation,
      preferencesPath: yield* preferencesPath(target),
    } satisfies ConfirmationPage;
  });

/** Confirms a pending Subscription through its signed link. */
export const confirmSubscription = (
  token: string,
  proof: ConsentProof = EMPTY_CONSENT_PROOF
) =>
  Effect.gen(function* confirmPendingSubscription() {
    const target = yield* targetOf(token);

    if (yield* isOrganizationIdBillingReadOnly(target.organizationId)) {
      return yield* new InvalidToken();
    }

    const confirmations = yield* Confirmations;

    let confirmedActivity: ConfirmedSignupActivity | undefined;

    const outcome = yield* confirmations
      .confirm(target.listId, target.contactId, proof, (activity) =>
        Effect.sync(() => {
          confirmedActivity = activity;
        })
      )
      .pipe(inOrganizationOf(target));

    if (outcome === "notFound") {
      return yield* new InvalidToken();
    }

    if (outcome === "confirmed") {
      if (confirmedActivity?.contactCreated === true) {
        yield* enqueueOutboundWebhookEvent("contact.created", {
          contactId: target.contactId,
          email: confirmedActivity.email,
          listIds: [target.listId],
        }).pipe(inOrganizationOf(target));
      }

      for (const field of confirmedActivity?.writtenFields ?? []) {
        yield* emitAutomationTrigger({
          contactId: target.contactId,
          fieldKey: field.key,
          kind: "field_changed",
          value: field.value.value,
        }).pipe(inOrganizationOf(target));
      }

      if (confirmedActivity?.upgradedFromSubscribed !== true) {
        yield* emitAutomationTrigger({
          contactId: target.contactId,
          kind: "list_joined",
          listId: target.listId,
        }).pipe(inOrganizationOf(target));
      }
    }
  });

const sendConfirmationWithClaim = (params: {
  readonly active: Parameters<typeof sendThrough>[0];
  readonly attempt: number;
  readonly claimId: string | undefined;
  readonly confirmations: Confirmations["Service"];
  readonly contactId: ContactId;
  readonly email: OutgoingEmail;
}) =>
  Effect.gen(function* deliverWithClaim() {
    const claimKey =
      params.claimId === undefined ? undefined : { claimId: params.claimId };

    if (claimKey !== undefined) {
      const claimed = yield* params.confirmations.claimDelivery(claimKey);

      if (!claimed) {
        return Option.none();
      }
    }

    const releaseClaimIfSet = () =>
      claimKey === undefined
        ? Effect.void
        : params.confirmations.releaseClaim(claimKey);

    return yield* sendThrough(params.active, params.email).pipe(
      Effect.map(Option.some),
      Effect.catchTag("SendDeferred", (deferred) => {
        if (params.attempt <= QUEUE_RETRIES) {
          return releaseClaimIfSet().pipe(
            Effect.andThen(Effect.fail(new BatchDeferred()))
          );
        }

        // WARNING: never log the recipient's email address or message content (docs/security.md).
        return Effect.logWarning(
          `Confirmation email couldn't be sent after retries (${deferred.failed.reason})`
        ).pipe(Effect.as(Option.none()));
      }),
      Effect.catchTag("SendBounced", (bounced) =>
        params.confirmations
          .recordSyncBounce({
            contactId: params.contactId,
            email: params.email.to,
            kind: bounced.kind,
          })
          .pipe(
            Effect.andThen(
              enqueueOutboundWebhookEvent("email.bounced", {
                kind: bounced.kind,
                providerMessageId: null,
                recipient: params.email.to,
                source: "confirmation",
              })
            ),
            Effect.andThen(
              bounced.kind === "hard-bounce"
                ? currentOrganizationId.pipe(
                    Effect.flatMap((organizationId) =>
                      enqueueProviderSuppressionSync(
                        organizationId,
                        "hard-bounce",
                        [params.email.to]
                      )
                    )
                  )
                : Effect.void
            ),
            Effect.andThen(
              // WARNING: never log the recipient's email address or message content (docs/security.md).
              Effect.logWarning(
                `Confirmation email bounced synchronously (${bounced.kind})`
              )
            ),
            Effect.as(Option.none())
          )
      ),
      Effect.catchTag("SendFailed", (failed) =>
        // WARNING: never log the recipient's email address or message content (docs/security.md); keep the delivery claim row because SendFailed includes unanswered requests that may already have been sent.
        Effect.logWarning(
          `Confirmation email couldn't be sent (${failed.reason})`
        ).pipe(Effect.as(Option.none()))
      )
    );
  });

/**
 * Sends one double opt-in confirmation email through the Organization's
 * Provider Connection (never the System Mailer). Skips Subscriptions that are
 * no longer pending, opted-out Contacts, and Suppressed addresses. Retries
 * deferred sends through the queue up to `QUEUE_RETRIES`.
 */
export const sendConfirmationEmail = (
  message: SendConfirmationEmail,
  attempt: number
) =>
  Effect.gen(function* sendConfirmation() {
    if (yield* isOrganizationBillingReadOnly) {
      return;
    }

    const volumeAllowed = yield* requireSoftBufferVolumeAvailable.pipe(
      Effect.as(true),
      Effect.catchTag("PlanVolumeLimitReached", () =>
        Effect.logWarning(
          "Confirmation email skipped: monthly plan send volume soft buffer (110%) reached"
        ).pipe(Effect.as(false))
      )
    );

    if (!volumeAllowed) {
      return;
    }

    const confirmations = yield* Confirmations;

    const found = yield* confirmations.pendingFor(
      message.listId,
      message.contactId
    );

    if (Option.isNone(found)) {
      return;
    }

    const pending = found.value;

    if (pending.providerConnectionId === null) {
      return yield* Effect.logWarning(
        "Confirmation email couldn't be sent: the organization has no provider connection"
      );
    }

    const connections = yield* ProviderConnections;

    const loadConnection = (id: ProviderConnectionId) =>
      connections.withCredentials(id).pipe(
        Effect.map(Option.some),
        Effect.catchTags({
          CredentialsUnreadable: () =>
            Effect.logWarning(
              "Confirmation email couldn't be sent: the provider connection's credentials couldn't be read"
            ).pipe(Effect.as(Option.none())),
          ProviderConnectionNotFound: () =>
            Effect.logWarning(
              "Confirmation email couldn't be sent: the provider connection was removed"
            ).pipe(Effect.as(Option.none())),
        })
      );

    const opened = yield* loadConnection(pending.providerConnectionId);

    if (Option.isNone(opened)) {
      return;
    }

    const queriedRemoteRate =
      opened.value.provider === "ses" &&
      opened.value.connection.emailsPerMinute === null;

    const rate = yield* sendingRateOf(opened.value);

    let waited = false;
    let shouldReloadCredentials = false;

    if (Option.isSome(rate)) {
      const interval = Duration.millis(MINUTE_MILLIS / rate.value);
      const now = yield* DateTime.now;

      const slot = yield* connections.takeSendSlot(
        opened.value.connection.id,
        interval,
        now
      );

      if (Option.isNone(slot)) {
        return yield* Effect.logWarning(
          "Confirmation email couldn't be sent: the provider connection was removed"
        );
      }

      const reserved = yield* DateTime.now;

      if (DateTime.isGreaterThan(slot.value, reserved)) {
        const waitDuration = DateTime.distance(reserved, slot.value);

        if (Duration.toMillis(waitDuration) > 0) {
          yield* Effect.sleep(waitDuration);
          waited = true;
          shouldReloadCredentials = Duration.isGreaterThanOrEqualTo(
            waitDuration,
            CREDENTIAL_RELOAD_WAIT_THRESHOLD
          );
        }
      }
    }

    const recheckPending = Effect.gen(function* recheckPendingConfirmation() {
      if (yield* isOrganizationBillingReadOnly) {
        return Option.none();
      }

      const recheckedVolumeAllowed =
        yield* requireSoftBufferVolumeAvailable.pipe(
          Effect.as(true),
          Effect.catchTag("PlanVolumeLimitReached", () =>
            Effect.logWarning(
              "Confirmation email skipped: monthly plan send volume soft buffer (110%) reached"
            ).pipe(Effect.as(false))
          )
        );

      if (!recheckedVolumeAllowed) {
        return Option.none();
      }

      const rechecked = yield* confirmations.pendingFor(
        message.listId,
        message.contactId
      );

      if (Option.isNone(rechecked)) {
        return Option.none();
      }

      if (rechecked.value.providerConnectionId === null) {
        yield* Effect.logWarning(
          "Confirmation email couldn't be sent: the organization has no provider connection"
        );

        return Option.none();
      }

      if (
        !shouldReloadCredentials &&
        rechecked.value.providerConnectionId === opened.value.connection.id
      ) {
        return Option.some({
          active: opened.value,
          current: rechecked.value,
        });
      }

      const reloaded = yield* loadConnection(
        rechecked.value.providerConnectionId
      );

      if (Option.isNone(reloaded)) {
        return Option.none();
      }

      return Option.some({
        active: reloaded.value,
        current: rechecked.value,
      });
    });

    const refreshed =
      waited || queriedRemoteRate
        ? yield* recheckPending
        : Option.some({ active: opened.value, current: pending });

    if (Option.isNone(refreshed)) {
      return;
    }

    const { active, current } = refreshed.value;
    const defaultPublicOrigin = (yield* PublicPagesUrl).origin;

    const confirmUrl = yield* confirmationUrl(
      {
        contactId: message.contactId,
        listId: message.listId,
        organizationId: message.organizationId,
      },
      resolvePublicPagesOrigin(defaultPublicOrigin, current)
    );

    const addressLine =
      current.postalAddress === null
        ? null
        : postalAddressLine(current.organizationName, current.postalAddress);

    const locale = current.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE;

    const localizedCopy = resolveConfirmationEmailCopy(
      {
        body: current.body,
        buttonLabel: current.buttonLabel,
        subject: current.subject,
      },
      locale
    );

    const noticeLabels = privacyNoticeLabelsFor(locale);

    const content = {
      addressLine,
      body: localizedCopy.body,
      buttonLabel: localizedCopy.buttonLabel,
      confirmUrl,
      grievanceOfficerContact: current.grievanceOfficerContact,
      grievanceOfficerLabel: noticeLabels.grievanceOfficer,
      legalFooter: current.legalFooter,
      listName: current.listName,
      locale,
      organizationName: current.organizationName,
      privacyNoticeLabel: noticeLabels.privacyNotice,
      privacyNoticeUrl: current.privacyNoticeUrl,
    };

    const email: Types.Mutable<OutgoingEmail> = {
      from: active.connection.from,
      html: confirmationEmailHtml(content),
      stream: "transactional",
      subject: localizedCopy.subject,
      text: confirmationEmailText(content),
      to: current.email,
    };

    if (active.provider === "smtp") {
      const target = {
        contactId: message.contactId,
        kind: "confirmation" as const,
      };

      email.headers = {
        [SMTP_FEEDBACK_HEADER]: yield* signSmtpFeedbackToken(
          message.organizationId,
          target
        ),
      };

      const envelopeFrom = yield* buildSmtpBounceEnvelope(
        message.organizationId,
        active.connection,
        target
      );

      if (envelopeFrom !== undefined) {
        email.envelopeFrom = envelopeFrom;
      }
    }

    const sent = yield* sendConfirmationWithClaim({
      active,
      attempt,
      claimId: message.claimId,
      confirmations,
      contactId: message.contactId,
      email,
    });

    if (Option.isSome(sent)) {
      if (sent.value.messageId.length > 0) {
        yield* confirmations.recordDelivery({
          contactId: message.contactId,
          email: current.email,
          providerMessageId: sent.value.messageId,
        });
      }

      yield* recordHostedAcceptedSend.pipe(
        catchNonInterruptCause((cause) =>
          Effect.logWarning(
            "Failed to record hosted send usage after confirmation email committed",
            {
              cause: scrubLogText(Cause.pretty(cause)),
              contactId: message.contactId,
              organizationId: message.organizationId,
            }
          )
        )
      );
    }
  }).pipe(asQueuedFor(message));
