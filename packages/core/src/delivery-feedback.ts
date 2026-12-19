import type { AutoPauseReason, CampaignId } from "@repo/domain";
import type { DateTime, Option } from "effect";
import { Context, Effect } from "effect";

import type { CurrentOrganization } from "./current-organization.ts";
import { Organizations } from "./organizations.ts";
import { sendCampaignAutoPausedEmail } from "./system-mailer.ts";

/**
 * What SES said happened to an email: a bounce SES calls `Permanent` is a
 * hard bounce, one it calls `Transient` or `Undetermined` a soft bounce, and
 * a spam report a complaint.
 */
export type SesFeedbackKind = "hard-bounce" | "soft-bounce" | "complaint";

/** One bounce or complaint, about the email SES gave `providerMessageId`. */
export interface SesFeedback {
  readonly kind: SesFeedbackKind;
  readonly providerMessageId: string;
}

/** An SNS message that has been checked, kept until `expiresAt` so a second copy is known. */
export interface ReceivedSnsMessage {
  readonly id: string;
  readonly expiresAt: DateTime.Utc;
}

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
 * Port: records the bounces and complaints a Provider reports, in the
 * Organization its webhook names.
 */
export class DeliveryFeedback extends Context.Service<
  DeliveryFeedback,
  {
    /**
     * Claims an SNS message ID in `sns_messages` (pruning expired rows first)
     * so replays within its lifetime are ignored. Returns `true` if the ID was
     * freshly claimed and `false` if it was already recorded.
     */
    readonly claimMessage: (
      message: ReceivedSnsMessage
    ) => Effect.Effect<boolean, never, CurrentOrganization>;
    /**
     * Releases a previously claimed SNS message ID (for example when confirming
     * a subscription failed transiently so SNS's retry can succeed).
     */
    readonly releaseMessage: (
      messageId: string
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /**
     * Records `feedback` once per SNS message: a message already recorded
     * changes nothing. Feedback about an email this Organization sent
     * records its delivery event, updates Campaign totals, Suppresses the
     * address by the Suppression rules, and evaluates automatic Campaign pause
     * once `sent >= 100`. Returns `Some` only on the single atomic transition
     * that pauses the Campaign.
     */
    readonly record: (
      message: ReceivedSnsMessage,
      feedback: SesFeedback
    ) => Effect.Effect<
      Option.Option<AutoPausedCampaign>,
      never,
      CurrentOrganization
    >;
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
  });
