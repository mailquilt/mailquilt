import type { AutoPauseReason, CampaignId } from "@repo/domain";
import type { Option } from "effect";
import { Context, DateTime, Effect } from "effect";

import { sendCampaignAutoPausedEmail } from "../instance/system-mailer.ts";
import type { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { enqueueOutboundWebhookEvent } from "../outbound-webhooks/outbound-webhooks.ts";
import type { DeliveryFeedbackTarget } from "../providers/smtp/smtp-feedback-token.ts";

/**
 * What a sending Provider said happened to an email: a permanent bounce is a
 * hard bounce, a transient or undetermined bounce is a soft bounce, and a spam
 * report is a complaint.
 */
export type ProviderFeedbackKind = "hard-bounce" | "soft-bounce" | "complaint";

/** One bounce or complaint matched by the Provider's message ID. */
interface ProviderMessageFeedback {
  readonly kind: ProviderFeedbackKind;
  readonly providerMessageId: string;
  readonly expectedRecipient?: string;
  readonly unauthenticated?: boolean;
}

/** One unsubscribe reported by a Provider, optionally tied to `providerMessageId`. */
export interface ProviderUnsubscribe {
  readonly providerMessageId: string | null;
  readonly recipient: string;
}

/** One bounce or complaint matched directly by a verified signed feedback target. */
interface TargetedProviderFeedback {
  readonly kind: ProviderFeedbackKind;
  readonly target: DeliveryFeedbackTarget;
  readonly expectedRecipient: string;
  readonly unauthenticated?: boolean;
}

/** One bounce or complaint, matched by Provider message ID or signed feedback target. */
export type ProviderFeedback =
  | ProviderMessageFeedback
  | TargetedProviderFeedback;

/** A webhook event that has been checked, kept until `expiresAt` so a second copy is known. */
interface ReceivedWebhookEvent {
  readonly id: string;
  readonly expiresAt: DateTime.Utc;
}

/** One webhook event paired with the delivery feedback payload it carries. */
export interface DeliveryFeedbackBatchItem {
  readonly message: ReceivedWebhookEvent;
  readonly feedback: ProviderFeedback;
}

/** Alias retained for Amazon SES SNS consumers. */
export type SesFeedbackKind = ProviderFeedbackKind;

/** Alias retained for Amazon SES SNS consumers. */
export type SesFeedback = ProviderMessageFeedback;

/**
 * Returned once when an automatic deliverability guardrail atomically moves a
 * `sending` Campaign to `paused`, so Organization owners receive one alert.
 */
export interface AutoPausedCampaign {
  readonly campaignId: CampaignId;
  readonly campaignSubject: string;
  readonly detail: string;
  readonly reason: AutoPauseReason;
  readonly remaining: number;
}

/**
 * One delivery feedback event that matched an Organization delivery row and
 * applied a new monotonic transition (never emitted for replays or unmatched IDs).
 */
export type AppliedDeliveryFeedbackOutcome =
  | {
      readonly campaignId: string;
      readonly contactId: string;
      readonly kind: ProviderFeedbackKind;
      readonly recipientEmail: string | null;
      readonly source: "campaign";
    }
  | {
      readonly kind: ProviderFeedbackKind;
      readonly messageId: string;
      readonly recipientEmail: string;
      readonly source: "transactional";
    }
  | {
      readonly contactId: string;
      readonly kind: ProviderFeedbackKind;
      readonly recipientEmail: string;
      readonly runId: string;
      readonly source: "automation";
      readonly stepId: string;
    }
  | {
      readonly kind: ProviderFeedbackKind;
      readonly providerMessageId: string;
      readonly recipientEmail: string;
      readonly source: "confirmation";
    };

/** Result of recording one provider-reported unsubscribe event. */
export interface AppliedUnsubscribeOutcome {
  readonly optedOut: boolean;
  readonly recipientEmail: string;
}

/**
 * Port: records the bounces and complaints a Provider reports, in the
 * Organization its webhook names.
 */
export class DeliveryFeedback extends Context.Service<
  DeliveryFeedback,
  {
    /**
     * Claims a webhook message ID in `sns_messages` so replays within its
     * lifetime are ignored, reclaiming any expired unpruned row atomically.
     * Returns `true` if the ID was freshly claimed and `false` if an active
     * unexpired entry already existed.
     */
    readonly claimMessage: (
      message: ReceivedWebhookEvent
    ) => Effect.Effect<boolean, never, CurrentOrganization>;
    /**
     * Releases a previously claimed SNS message ID (for example when confirming
     * a subscription failed transiently so SNS's retry can succeed).
     */
    readonly releaseMessage: (
      messageId: string
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /**
     * Records `feedback` once per webhook event: an event already recorded
     * changes nothing. Feedback about an email this Organization sent
     * records its delivery event, updates Campaign totals, Suppresses the
     * address by the Suppression rules, and evaluates automatic Campaign pause
     * once `sent >= 100`. Optional `additionalClaims` (such as a Mailgun
     * signature token replay ID) are claimed atomically inside the same
     * transaction, returning `None` without recording if any claim already
     * exists. Returns `Some` only on the single atomic transition that pauses
     * the Campaign.
     */
    readonly record: (
      message: ReceivedWebhookEvent,
      feedback: ProviderFeedback,
      additionalClaims?: readonly ReceivedWebhookEvent[]
    ) => Effect.Effect<
      Option.Option<AutoPausedCampaign>,
      never,
      CurrentOrganization
    >;
    /**
     * Same as `record`, also returning the matched, newly applied delivery
     * feedback outcome (empty when replayed, unmatched, or already recorded).
     */
    readonly recordWithOutcomes?: (
      message: ReceivedWebhookEvent,
      feedback: ProviderFeedback,
      additionalClaims?: readonly ReceivedWebhookEvent[]
    ) => Effect.Effect<
      {
        readonly autoPaused: Option.Option<AutoPausedCampaign>;
        readonly outcomes: readonly AppliedDeliveryFeedbackOutcome[];
      },
      never,
      CurrentOrganization
    >;
    /**
     * Records a batch of webhook feedback events in a single Postgres
     * transaction, claiming fresh message IDs in bulk, resolving matching
     * deliveries, applying aggregated Campaign totals and auto-pause checks
     * once per affected Campaign, and applying Contact engagement and
     * Suppression rules. Returns each Campaign atomically auto-paused by this
     * batch.
     */
    readonly recordBatch: (
      items: readonly DeliveryFeedbackBatchItem[],
      additionalClaims?: readonly ReceivedWebhookEvent[]
    ) => Effect.Effect<
      readonly AutoPausedCampaign[],
      never,
      CurrentOrganization
    >;
    /**
     * Same as `recordBatch`, also returning how many items were newly matched
     * and recorded (excluding deduplicated or unmatched items).
     */
    readonly recordBatchWithCount?: (
      items: readonly DeliveryFeedbackBatchItem[],
      additionalClaims?: readonly ReceivedWebhookEvent[]
    ) => Effect.Effect<
      {
        readonly autoPaused: readonly AutoPausedCampaign[];
        readonly recordedCount: number;
      },
      never,
      CurrentOrganization
    >;
    /**
     * Same as `recordBatchWithCount`, also returning the matched, newly applied
     * delivery feedback outcomes for downstream outbound webhook emission.
     */
    readonly recordBatchWithOutcomes?: (
      items: readonly DeliveryFeedbackBatchItem[],
      additionalClaims?: readonly ReceivedWebhookEvent[]
    ) => Effect.Effect<
      {
        readonly autoPaused: readonly AutoPausedCampaign[];
        readonly outcomes: readonly AppliedDeliveryFeedbackOutcome[];
        readonly recordedCount: number;
      },
      never,
      CurrentOrganization
    >;
    /**
     * Records a provider-reported unsubscribe once per webhook event. Opts out
     * existing Contacts (including re-created Contacts) without inserting an
     * `'unsubscribed'` Suppression so they can re-subscribe via `/preferences`.
     * When a matched delivery's Contact was deleted and no Contact exists for
     * the address, inserts an `'unsubscribed'` Suppression without downgrading
     * existing bounce/complaint Suppressions. Ignores unknown addresses with
     * no matching delivery and Postmark webhook verification probes.
     */
    readonly recordUnsubscribe: (
      message: ReceivedWebhookEvent,
      unsubscribe: ProviderUnsubscribe
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /**
     * Same as `recordUnsubscribe`, returning whether a Contact was newly opted
     * out or an unsubscribed Suppression was recorded (false on replays, test
     * probes, unknown addresses, or already-opted-out Contacts).
     */
    readonly recordUnsubscribeWithOutcome?: (
      message: ReceivedWebhookEvent,
      unsubscribe: ProviderUnsubscribe
    ) => Effect.Effect<AppliedUnsubscribeOutcome, never, CurrentOrganization>;
    /**
     * Prunes expired replay-deduplication rows from `sns_messages` across all
     * Organizations in bounded batches.
     */
    readonly pruneExpiredMessages: (now: DateTime.Utc) => Effect.Effect<number>;
  }
>()("@repo/core/DeliveryFeedback") {}

/**
 * Alerts every owner of the current Organization through the System Mailer
 * when a Campaign is automatically paused for bounce or complaint spikes.
 */
export const notifyOwnersCampaignAutoPaused = (paused: AutoPausedCampaign) =>
  Effect.gen(function* alertOwnersCampaignAutoPaused() {
    const organizations = yield* Organizations;
    const { organizationName, ownerEmails } = yield* organizations.ownerEmails;
    const seen = new Set<string>();

    for (const email of ownerEmails) {
      const normalized = email.trim().toLowerCase();

      if (!seen.has(normalized)) {
        seen.add(normalized);
        yield* sendCampaignAutoPausedEmail({
          campaignId: paused.campaignId,
          campaignSubject: paused.campaignSubject,
          detail: paused.detail,
          organizationName,
          reason: paused.reason,
          remaining: paused.remaining,
          to: email,
        });
      }
    }

    yield* enqueueOutboundWebhookEvent("campaign.paused", {
      campaignId: paused.campaignId,
      detail: paused.detail,
      reason: paused.reason,
      remaining: paused.remaining,
      subject: paused.campaignSubject,
    });
  });

/** Prunes expired webhook replay-deduplication rows from `sns_messages`. */
export const pruneExpiredSnsMessages = Effect.gen(function* pruneSnsMessages() {
  const feedback = yield* DeliveryFeedback;
  const now = yield* DateTime.now;

  return yield* feedback.pruneExpiredMessages(now);
});
