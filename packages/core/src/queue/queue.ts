import { Context, Effect, Schema } from "effect";

import { AdvanceAutomationRun } from "../automations/advance-automation-run.ts";
import {
  AdvanceCampaignWarmup,
  EvaluateCampaignAbTest,
  EvaluateCampaignSample,
  PrepareCampaignSnapshot,
  SendCampaignBatch,
  StartScheduledCampaign,
} from "../campaigns/campaign-jobs.ts";
import { ProcessContactImport } from "../contacts/process-contact-import.ts";
import { SyncSesTenantSuppressions } from "../contacts/sync-ses-tenant-suppressions-job.ts";
import { ProcessProviderFeedback } from "../delivery/provider-feedback-message.ts";
import {
  SendConfirmationEmail,
  VerifySignupAddress,
} from "../lists/list-jobs.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { PurgeOrganization } from "../organizations/purge-organization-job.ts";
import { DeliverOutboundWebhook } from "../outbound-webhooks/deliver-outbound-webhook.ts";
import { PollSesAccountHealth } from "../providers/ses/ses-health-job.ts";
import { PollSmtpBounceMailbox } from "../providers/smtp/poll-smtp-bounce-mailbox.ts";
import { SyncProviderSuppression } from "../providers/suppression-sync-job.ts";
import { RunSunsetPolicyForOrganization } from "../sunset/run-sunset-policy-job.ts";
import { SendTransactionalMessage } from "../transactional/send-transactional-message.ts";

/**
 * Work the app sends itself to do later, outside the request that asked for
 * it. Every message names the Organization it acts in. Messages are JSON on
 * the wire, so each runtime decodes them with this schema.
 */
export const QueueMessageSchema = Schema.Union([
  AdvanceAutomationRun,
  AdvanceCampaignWarmup,
  DeliverOutboundWebhook,
  EvaluateCampaignAbTest,
  EvaluateCampaignSample,
  PollSesAccountHealth,
  PollSmtpBounceMailbox,
  PrepareCampaignSnapshot,
  ProcessContactImport,
  ProcessProviderFeedback,
  PurgeOrganization,
  RunSunsetPolicyForOrganization,
  SendCampaignBatch,
  SendConfirmationEmail,
  SendTransactionalMessage,
  StartScheduledCampaign,
  SyncProviderSuppression,
  SyncSesTenantSuppressions,
  VerifySignupAddress,
]);

export type QueueMessage = typeof QueueMessageSchema.Type;

/**
 * How many times a message whose work failed is delivered again, such as
 * while Postgres is briefly unreachable, before the queue gives up on it.
 */
export const QUEUE_RETRIES = 5;

/**
 * How long the queue waits before the first retry. Each later retry waits
 * twice as long, so the retries span about 15 minutes of outage. pg-boss
 * adds jitter: each wait falls between this schedule and twice it, capped at
 * the last retry's wait.
 */
export const QUEUE_RETRY_DELAY_SECONDS = 30;

/** How long to wait before delivering a message again after its `attempt`-th delivery failed, counting from 1. */
export const queueRetryDelaySeconds = (attempt: number) =>
  QUEUE_RETRY_DELAY_SECONDS * 2 ** (attempt - 1);

/**
 * Port: hands messages to the runtime's queue, which delivers each at least
 * once to `handleQueueMessage`, possibly in another process. The messages
 * join the database transaction `enqueue` runs in, so they're delivered only
 * if it commits, through pg-boss on Postgres (ADR 0014, ADR 0022). A queue
 * that can't take them is a defect.
 */
export class Queue extends Context.Service<
  Queue,
  {
    readonly enqueue: (
      messages: readonly QueueMessage[]
    ) => Effect.Effect<void>;
  }
>()("@repo/core/Queue") {}

/**
 * Runs `effect` in the Organization a queue message names. Only the app
 * sends queue messages, from work that already acted in that Organization,
 * so the message is trusted as the request that sent it was (ADR 0014).
 */
export const asQueuedFor =
  (message: QueueMessage) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(CurrentOrganization, {
        id: message.organizationId,
      })
    );
