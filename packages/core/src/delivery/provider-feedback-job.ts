import type { OutboundWebhookEvent } from "@repo/domain";
import { Cause, Effect, Option } from "effect";

import { scrubLogText } from "../observability/log-scrub.ts";
import {
  enqueueOutboundWebhookEvent,
  markIncomingProviderWebhookFailed,
  markIncomingProviderWebhookProcessed,
  OutboundWebhooks,
} from "../outbound-webhooks/outbound-webhooks.ts";
import type { OutboundWebhookPayload } from "../outbound-webhooks/outbound-webhooks.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { notifyOwnersSesTenantDisabled } from "../providers/ses/ses-health.ts";
import { SesProvider } from "../providers/ses/ses-provider.ts";
import type { SesSuppressionReason } from "../providers/ses/ses-provider.ts";
import { QUEUE_RETRIES } from "../queue/queue.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import {
  DeliveryFeedback,
  notifyOwnersCampaignAutoPaused,
} from "./delivery-feedback.ts";
import type {
  AppliedDeliveryFeedbackOutcome,
  AppliedUnsubscribeOutcome,
} from "./delivery-feedback.ts";
import type { ProcessProviderFeedback } from "./provider-feedback-message.ts";

export {
  ProcessProviderFeedback,
  ProcessProviderFeedbackJson,
} from "./provider-feedback-message.ts";

const FEEDBACK_WEBHOOK_EVENTS = [
  "transactional.bounced",
  "transactional.complained",
  "email.bounced",
  "email.complained",
  "contact.opted_out",
] as const satisfies readonly OutboundWebhookEvent[];

const buildOutcomePayload = (outcome: AppliedDeliveryFeedbackOutcome) => {
  if (outcome.source === "transactional") {
    return {
      kind: outcome.kind,
      messageId: outcome.messageId,
      recipient: outcome.recipientEmail,
      source: outcome.source,
    } satisfies OutboundWebhookPayload;
  }

  if (outcome.source === "campaign") {
    return {
      campaignId: outcome.campaignId,
      contactId: outcome.contactId,
      kind: outcome.kind,
      recipient: outcome.recipientEmail,
      source: outcome.source,
    } satisfies OutboundWebhookPayload;
  }

  if (outcome.source === "automation") {
    return {
      automationRunId: outcome.runId,
      automationStepId: outcome.stepId,
      contactId: outcome.contactId,
      kind: outcome.kind,
      recipient: outcome.recipientEmail,
      source: outcome.source,
    } satisfies OutboundWebhookPayload;
  }

  return {
    kind: outcome.kind,
    providerMessageId: outcome.providerMessageId,
    recipient: outcome.recipientEmail,
    source: outcome.source,
  } satisfies OutboundWebhookPayload;
};

const emitFeedbackOutboundEvents = (
  outcomes: readonly AppliedDeliveryFeedbackOutcome[],
  unsubscribeOutcome: AppliedUnsubscribeOutcome | undefined
) =>
  Effect.gen(function* emitProviderFeedbackWebhooks() {
    const hasUnsubscribe = unsubscribeOutcome?.optedOut === true;

    if (outcomes.length === 0 && !hasUnsubscribe) {
      return;
    }

    const webhooksOpt = yield* Effect.serviceOption(OutboundWebhooks);

    if (Option.isNone(webhooksOpt)) {
      return;
    }

    let activeEvents: ReadonlySet<OutboundWebhookEvent> | null = null;

    if (webhooksOpt.value.activeSubscribedEvents !== undefined) {
      activeEvents = yield* webhooksOpt.value.activeSubscribedEvents(
        FEEDBACK_WEBHOOK_EVENTS
      );

      if (activeEvents.size === 0) {
        return;
      }
    }

    const shouldEmit = (eventType: OutboundWebhookEvent) =>
      activeEvents === null || activeEvents.has(eventType);

    for (const outcome of outcomes) {
      const isComplaint = outcome.kind === "complaint";
      const payload = buildOutcomePayload(outcome);

      if (outcome.source === "transactional") {
        const transactionalEvent: OutboundWebhookEvent = isComplaint
          ? "transactional.complained"
          : "transactional.bounced";

        if (shouldEmit(transactionalEvent)) {
          yield* enqueueOutboundWebhookEvent(transactionalEvent, payload);
        }
      }

      const emailEvent: OutboundWebhookEvent = isComplaint
        ? "email.complained"
        : "email.bounced";

      if (shouldEmit(emailEvent)) {
        yield* enqueueOutboundWebhookEvent(emailEvent, payload);
      }
    }

    if (hasUnsubscribe && shouldEmit("contact.opted_out")) {
      yield* enqueueOutboundWebhookEvent("contact.opted_out", {
        recipient: unsubscribeOutcome.recipientEmail,
        source: "provider-webhook",
      });
    }
  }).pipe(
    catchNonInterruptCause((cause) =>
      Effect.logWarning(
        "Best-effort provider feedback outbound webhook emission failed; primary operation unaffected"
      ).pipe(
        Effect.annotateLogs({
          reason: scrubLogText(Cause.pretty(cause)),
        })
      )
    )
  );

const recordUnsubscribe = (
  feedback: DeliveryFeedback["Service"],
  entry: NonNullable<ProcessProviderFeedback["unsubscribe"]>
) => {
  if (
    Object.hasOwn(feedback, "recordUnsubscribeWithOutcome") &&
    feedback.recordUnsubscribeWithOutcome !== undefined
  ) {
    return feedback.recordUnsubscribeWithOutcome(
      entry.message,
      entry.unsubscribe
    );
  }

  return feedback
    .recordUnsubscribe(entry.message, entry.unsubscribe)
    .pipe(Effect.as(undefined));
};

const EMPTY_FEEDBACK_OUTCOMES: readonly AppliedDeliveryFeedbackOutcome[] = [];

const recordSingleWithClaims = (
  feedback: DeliveryFeedback["Service"],
  item: ProcessProviderFeedback["items"][number],
  additionalClaims: NonNullable<ProcessProviderFeedback["additionalClaims"]>
) => {
  if (
    Object.hasOwn(feedback, "recordWithOutcomes") &&
    feedback.recordWithOutcomes !== undefined
  ) {
    return feedback.recordWithOutcomes(
      item.message,
      item.feedback,
      additionalClaims
    );
  }

  return feedback.record(item.message, item.feedback, additionalClaims).pipe(
    Effect.map((autoPaused) => ({
      autoPaused,
      outcomes: EMPTY_FEEDBACK_OUTCOMES,
    }))
  );
};

const recordBatchItems = (
  feedback: DeliveryFeedback["Service"],
  items: ProcessProviderFeedback["items"],
  additionalClaims: readonly NonNullable<
    ProcessProviderFeedback["additionalClaims"]
  >[number][]
) => {
  const claims = additionalClaims.length > 0 ? additionalClaims : undefined;

  if (
    Object.hasOwn(feedback, "recordBatchWithOutcomes") &&
    feedback.recordBatchWithOutcomes !== undefined
  ) {
    return feedback.recordBatchWithOutcomes(items, claims);
  }

  return feedback.recordBatch(items, claims).pipe(
    Effect.map((autoPaused) => ({
      autoPaused,
      outcomes: EMPTY_FEEDBACK_OUTCOMES,
    }))
  );
};

const SES_SUPPRESSION_SYNC_CONCURRENCY = 5;

const syncSesTenantSuppressionsForOutcomes = (
  outcomes: readonly AppliedDeliveryFeedbackOutcome[]
) =>
  Effect.gen(function* syncTenantSuppressions() {
    if (outcomes.length === 0) {
      return;
    }

    const toSync = new Map<
      string,
      { readonly emailAddress: string; readonly reason: SesSuppressionReason }
    >();

    for (const outcome of outcomes) {
      if (
        (outcome.kind !== "hard-bounce" && outcome.kind !== "complaint") ||
        outcome.recipientEmail === null
      ) {
        continue;
      }

      const trimmed = outcome.recipientEmail.trim();

      if (trimmed === "") {
        continue;
      }

      const key = trimmed.toLowerCase();

      const reason: SesSuppressionReason =
        outcome.kind === "complaint" ? "COMPLAINT" : "BOUNCE";

      const existing = toSync.get(key);

      if (existing === undefined || reason === "COMPLAINT") {
        toSync.set(key, { emailAddress: trimmed, reason });
      }
    }

    if (toSync.size === 0) {
      return;
    }

    const connectionsOpt = yield* Effect.serviceOption(ProviderConnections);
    const sesOpt = yield* Effect.serviceOption(SesProvider);

    if (
      Option.isNone(connectionsOpt) ||
      Option.isNone(sesOpt) ||
      sesOpt.value.putSuppressedDestination === undefined
    ) {
      return;
    }

    const { putSuppressedDestination } = sesOpt.value;
    const allConnections = yield* connectionsOpt.value.all;

    const tenantSesConnections = allConnections.filter(
      (connection) =>
        connection.provider === "ses" && connection.ses.tenantName !== null
    );

    if (tenantSesConnections.length === 0) {
      return;
    }

    const entries = [...toSync.values()];

    for (const connection of tenantSesConnections) {
      const opened = yield* connectionsOpt.value
        .withCredentials(connection.id)
        .pipe(Effect.option);

      if (
        Option.isNone(opened) ||
        opened.value.provider !== "ses" ||
        opened.value.connection.ses.tenantName === null
      ) {
        continue;
      }

      const settings = {
        account: opened.value.connection.ses,
        credentials: opened.value.credentials,
      };

      yield* Effect.forEach(
        entries,
        (entry) =>
          putSuppressedDestination(settings, entry).pipe(
            Effect.catchTag("SendFailed", (error) =>
              Effect.logWarning(
                "Best-effort SES tenant suppression sync skipped",
                {
                  detail: scrubLogText(error.detail),
                  providerConnectionId: connection.id,
                  reason: entry.reason,
                }
              )
            )
          ),
        { concurrency: SES_SUPPRESSION_SYNC_CONCURRENCY, discard: true }
      );
    }
  }).pipe(
    catchNonInterruptCause((cause) =>
      Effect.logWarning(
        "Best-effort SES tenant suppression sync failed; primary operation unaffected"
      ).pipe(
        Effect.annotateLogs({
          reason: scrubLogText(Cause.pretty(cause)),
        })
      )
    )
  );

const processSesTenantStatus = (
  entry: NonNullable<ProcessProviderFeedback["sesTenantStatus"]>
) =>
  Effect.gen(function* handleSesTenantStatus() {
    const connectionsOpt = yield* Effect.serviceOption(ProviderConnections);

    if (
      Option.isNone(connectionsOpt) ||
      connectionsOpt.value.recordSesTenantStatus === undefined
    ) {
      return "Ignored SES tenant status event (tenant persistence unavailable).";
    }

    const outcome = yield* connectionsOpt.value.recordSesTenantStatus(
      entry.providerConnectionId,
      {
        cause: entry.cause,
        origin: entry.origin,
        region: entry.region ?? null,
        replayMessage: entry.message,
        status: entry.status,
        tenantName: entry.tenantName,
        updatedAt: entry.updatedAt,
      }
    );

    if (Option.isNone(outcome)) {
      return "Ignored duplicate, non-matching, or stale SES tenant status event.";
    }

    if (outcome.value.shouldAlert) {
      yield* notifyOwnersSesTenantDisabled({
        cause: entry.cause,
        connectionName: outcome.value.connectionName,
        origin: entry.origin,
        region: outcome.value.region,
        tenantName: outcome.value.tenantName,
      });
    }

    for (const paused of outcome.value.pausedCampaigns) {
      yield* notifyOwnersCampaignAutoPaused(paused);
    }

    return `Processed SES tenant status event (${entry.status}).`;
  });

/**
 * Processes one queued `ProcessProviderFeedback` job inside
 * `CurrentOrganization`: applies replay claims, records delivery feedback
 * idempotently with monotonic state transitions, handles provider-reported
 * unsubscribes and SES EventBridge tenant status notifications, best-effort
 * syncs bounce/complaint suppressions to configured SES tenants, emits
 * outbound webhooks strictly for newly matched/applied transitions, and alerts
 * Organization owners once if a Campaign auto-pauses.
 */
export const processProviderFeedback = (
  message: ProcessProviderFeedback,
  attempt = 1
) =>
  Effect.gen(function* handleProviderFeedback() {
    const feedback = yield* DeliveryFeedback;

    if (message.sesTenantStatus !== undefined) {
      const detail = yield* processSesTenantStatus(message.sesTenantStatus);

      if (message.providerWebhookDeliveryId !== undefined) {
        yield* markIncomingProviderWebhookProcessed(
          message.providerWebhookDeliveryId,
          detail
        );
      }

      return;
    }

    const unsubscribeOutcome =
      message.unsubscribe === undefined
        ? undefined
        : yield* recordUnsubscribe(feedback, message.unsubscribe);

    const additionalClaims = message.additionalClaims ?? [];

    if (message.items.length === 0) {
      for (const claim of additionalClaims) {
        const fresh = yield* feedback.claimMessage(claim);

        if (!fresh) {
          yield* Effect.logWarning(
            "Provider webhook signature replay claim was already used; ignoring replay"
          );
        }
      }

      if (message.providerWebhookDeliveryId !== undefined) {
        yield* markIncomingProviderWebhookProcessed(
          message.providerWebhookDeliveryId,
          message.unsubscribe === undefined
            ? "Processed provider webhook verification claim."
            : "Processed provider unsubscribe feedback."
        );
      }

      yield* emitFeedbackOutboundEvents([], unsubscribeOutcome);

      return;
    }

    const [singleItem] = message.items;

    if (
      message.items.length === 1 &&
      singleItem !== undefined &&
      additionalClaims.length > 0
    ) {
      const { autoPaused, outcomes } = yield* recordSingleWithClaims(
        feedback,
        singleItem,
        additionalClaims
      );

      if (Option.isSome(autoPaused)) {
        yield* notifyOwnersCampaignAutoPaused(autoPaused.value);
      }

      yield* syncSesTenantSuppressionsForOutcomes(outcomes);

      if (message.providerWebhookDeliveryId !== undefined) {
        yield* markIncomingProviderWebhookProcessed(
          message.providerWebhookDeliveryId,
          "Processed 1 feedback event."
        );
      }

      yield* emitFeedbackOutboundEvents(outcomes, unsubscribeOutcome);

      return;
    }

    const { autoPaused: autoPausedCampaigns, outcomes } =
      yield* recordBatchItems(feedback, message.items, additionalClaims);

    for (const paused of autoPausedCampaigns) {
      yield* notifyOwnersCampaignAutoPaused(paused);
    }

    yield* syncSesTenantSuppressionsForOutcomes(outcomes);

    if (message.providerWebhookDeliveryId !== undefined) {
      const count = message.items.length;

      yield* markIncomingProviderWebhookProcessed(
        message.providerWebhookDeliveryId,
        `Processed ${count} feedback ${count === 1 ? "event" : "events"}.`
      );
    }

    yield* emitFeedbackOutboundEvents(outcomes, unsubscribeOutcome);
  }).pipe(
    Effect.tapCause((cause) => {
      if (
        message.providerWebhookDeliveryId === undefined ||
        attempt <= QUEUE_RETRIES ||
        Cause.hasInterruptsOnly(cause)
      ) {
        return Effect.void;
      }

      return markIncomingProviderWebhookFailed(
        message.providerWebhookDeliveryId,
        `Feedback processing failed after ${attempt} attempts.`
      );
    })
  );
