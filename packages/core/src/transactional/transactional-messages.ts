import type {
  FailedJobNotRetryable,
  OrganizationSuspended,
  ProviderConnectionId,
  ProviderConnectionNotFound,
  RecipientSuppressed,
  StoredTransactionalAttachmentValue,
  TemplateId,
  TemplateNotFound,
  TransactionalAttachmentMetadataValue,
  TransactionalBodyRedacted,
  TransactionalMessage,
  TransactionalMessageAccepted,
  TransactionalMessageId,
  TransactionalMessageNotFailed,
  TransactionalMessageNotFound,
  TransactionalMessageNotScheduled,
  TransactionalMessagePage,
  TransactionalMessageStatus,
  TransactionalSuppressionReason,
} from "@repo/domain";
import { SendFailed } from "@repo/domain";
import { Cause, Context, DateTime, Duration, Effect, Option } from "effect";
import type { Types } from "effect";

import {
  isOrganizationBillingReadOnly,
  recordHostedAcceptedSends,
  requireSoftBufferVolumeAvailable,
} from "../billing/billing.ts";
import {
  BatchDeferred,
  BatchStillSending,
} from "../campaigns/campaign-errors.ts";
import { scrubLogText } from "../observability/log-scrub.ts";
import { captureTelemetry } from "../observability/telemetry-port.ts";
import type { CurrentOrganization } from "../organizations/current-organization.ts";
import {
  enqueueOutboundWebhookEvent,
  OutboundWebhooks,
} from "../outbound-webhooks/outbound-webhooks.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import type {
  OutgoingAttachment,
  OutgoingEmail,
} from "../providers/provider-port.ts";
import {
  CREDENTIAL_RELOAD_WAIT_THRESHOLD,
  sendingRateOf,
  sendThrough,
} from "../providers/provider.ts";
import type { ProviderConnectionWithCredentials } from "../providers/provider.ts";
import type {
  RejectedRecipient,
  SendBounced,
  SyncBounceKind,
} from "../providers/send-errors.ts";
import {
  signSmtpFeedbackToken,
  SMTP_FEEDBACK_HEADER,
} from "../providers/smtp/smtp-feedback-token.ts";
import { buildSmtpBounceEnvelope } from "../providers/smtp/smtp-verp.ts";
import { enqueueProviderSuppressionSync } from "../providers/suppression-sync-service.ts";
import { asQueuedFor, QUEUE_RETRIES } from "../queue/queue.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import type { SendTransactionalMessage } from "./send-transactional-message.ts";

const MINUTE_MILLIS = 60_000;

const CLAIM_EXPIRY = Duration.minutes(2);

/** Fields persisted when creating one new Transactional Message row. */
export interface NewTransactionalMessageRecord {
  readonly attachmentMetadata?: readonly TransactionalAttachmentMetadataValue[];
  readonly attachments?: readonly StoredTransactionalAttachmentValue[] | null;
  readonly bccEmails?: readonly string[];
  readonly bodyRetentionDays?: number | null;
  readonly ccEmails?: readonly string[];
  readonly customHeaders?: Readonly<Record<string, string>>;
  readonly fromEmail: string;
  readonly fromName: string | null;
  readonly html: string;
  readonly idempotencyExpiresAt: DateTime.Utc | null;
  readonly idempotencyKey: string | null;
  readonly now: DateTime.Utc;
  readonly providerConnectionId: ProviderConnectionId | null;
  readonly replayedFromMessageId?: TransactionalMessageId | null;
  readonly replyTo: string | null;
  readonly sandbox?: boolean;
  readonly scheduledFor?: DateTime.Utc | null;
  readonly subject: string;
  readonly templateId: TemplateId | null;
  readonly text: string;
  readonly toEmail: string;
}

/** Stored Transactional Message fields needed by the delivery worker. */
export interface QueuedTransactionalMessage {
  readonly attachments: readonly StoredTransactionalAttachmentValue[] | null;
  readonly bccEmails: readonly string[];
  readonly ccEmails: readonly string[];
  readonly claimedAt: DateTime.Utc | null;
  readonly customHeaders: Readonly<Record<string, string>>;
  readonly fromEmail: string;
  readonly fromName: string | null;
  readonly html: string;
  readonly id: TransactionalMessageId;
  readonly providerConnectionId: ProviderConnectionId | null;
  readonly replyTo: string | null;
  readonly sandbox: boolean;
  readonly scheduledFor: DateTime.Utc | null;
  readonly status: TransactionalMessageStatus;
  readonly subject: string;
  readonly text: string;
  readonly toEmail: string;
}

/** Lightweight Transactional Message metadata loaded before slot wait and claim. */
export interface QueuedTransactionalMessageMetadata {
  readonly claimedAt: DateTime.Utc | null;
  readonly id: TransactionalMessageId;
  readonly providerConnectionId: ProviderConnectionId | null;
  readonly sandbox: boolean;
  readonly scheduledFor: DateTime.Utc | null;
  readonly status: TransactionalMessageStatus;
}

/** Stored failed Transactional Message fields loaded for 1-click replay. */
export interface ReplayableTransactionalMessage {
  readonly attachmentMetadata: readonly TransactionalAttachmentMetadataValue[];
  readonly attachments: readonly StoredTransactionalAttachmentValue[] | null;
  readonly bccEmails: readonly string[];
  readonly bodyRetentionDays: number;
  readonly ccEmails: readonly string[];
  readonly customHeaders: Readonly<Record<string, string>>;
  readonly fromEmail: string;
  readonly fromName: string | null;
  readonly html: string;
  readonly id: TransactionalMessageId;
  readonly providerConnectionId: ProviderConnectionId | null;
  readonly replyTo: string | null;
  readonly subject: string;
  readonly templateId: TemplateId | null;
  readonly text: string;
  readonly toEmail: string;
}

/** Result of atomically claiming a Transactional Message and returning its payload in one statement. */
export interface TransactionalClaimWithPayloadResult {
  readonly message?: QueuedTransactionalMessage | undefined;
  readonly outcome: TransactionalClaimResult;
}

/** Outcome of atomically claiming a queued or scheduled Transactional Message for delivery. */
export type TransactionalClaimResult =
  | "claimed"
  | "queued"
  | "settled"
  | "suspended"
  | "suppressed"
  | "stale_failed"
  | "still_sending";

/** Options passed when claiming a Transactional Message for delivery. */
export interface TransactionalClaimOptions {
  readonly expectedScheduledFor?: DateTime.Utc | undefined;
  readonly onlyIfSending?: boolean | undefined;
}

/** Which page of Transactional Messages to list (ADR 0008, ADR 0025). */
export interface TransactionalMessageFilter {
  readonly after?: TransactionalMessageId;
  readonly before?: TransactionalMessageId;
  readonly search?: string;
  readonly status?: TransactionalMessageStatus;
  readonly templateId?: TemplateId;
}

/**
 * Port: Transactional Messages persisted in Postgres, scoped to the request
 * or queue message's `CurrentOrganization` (ADR 0007, ADR 0014, ADR 0025).
 */
export class TransactionalMessages extends Context.Service<
  TransactionalMessages,
  {
    /** One page of the current Organization's Transactional Messages, newest first. */
    readonly page: (
      filter: TransactionalMessageFilter
    ) => Effect.Effect<TransactionalMessagePage, never, CurrentOrganization>;
    /**
     * Looks up an unexpired Transactional Message matching `idempotencyKey`
     * in the current Organization (`idempotency_expires_at > now`).
     */
    readonly findByIdempotencyKey: (
      idempotencyKey: string,
      now: DateTime.Utc
    ) => Effect.Effect<
      Option.Option<TransactionalMessageAccepted>,
      never,
      CurrentOrganization
    >;
    /**
     * Looks up all unexpired Transactional Messages matching any key in
     * `idempotencyKeys` in the current Organization (`idempotency_expires_at > now`).
     */
    readonly findByIdempotencyKeys?: (
      idempotencyKeys: readonly string[],
      now: DateTime.Utc
    ) => Effect.Effect<
      ReadonlyMap<string, TransactionalMessageAccepted>,
      never,
      CurrentOrganization
    >;
    /**
     * Checks whether `email` (case-insensitive) has a bounce or complaint
     * Suppression (`hard-bounce`, `soft-bounce`, or `complaint`) in the
     * current Organization. Explicitly ignores `manual` and `unsubscribed`
     * Suppressions, Opt-outs, and List Subscriptions (ADR 0025).
     */
    readonly findBlockingSuppression: (
      email: string
    ) => Effect.Effect<
      Option.Option<TransactionalSuppressionReason>,
      never,
      CurrentOrganization
    >;
    /**
     * Checks whether any address in `emails` (case-insensitive) has a bounce
     * or complaint Suppression in the current Organization.
     */
    readonly findBlockingSuppressionForAny?: (
      emails: readonly string[]
    ) => Effect.Effect<
      Option.Option<TransactionalSuppressionReason>,
      never,
      CurrentOrganization
    >;
    /**
     * In one transaction: verifies the Organization is not suspended, re-checks
     * bounce/complaint Suppressions across `to`, `cc`, and `bcc`, clears any
     * expired row holding the same `idempotencyKey`, validates
     * `providerConnectionId` and optional `templateId`, resolves effective body
     * retention days, inserts the `trx_…` row (or returns an existing unexpired
     * idempotent row on race), and calls `enqueue(id)` only when a new
     * non-sandbox row was inserted.
     */
    readonly createAndEnqueue: (
      record: NewTransactionalMessageRecord,
      enqueue: (id: TransactionalMessageId) => Effect.Effect<void>
    ) => Effect.Effect<
      TransactionalMessageAccepted,
      | OrganizationSuspended
      | ProviderConnectionNotFound
      | TemplateNotFound
      | RecipientSuppressed,
      CurrentOrganization
    >;
    /**
     * Atomically locks `sourceMessageId` `FOR UPDATE`, verifies it is still
     * `failed` and has not already been replayed, then inserts and enqueues
     * the single replay row inside one Postgres transaction.
     */
    readonly replayOnceAndEnqueue?: (
      sourceMessageId: TransactionalMessageId,
      record: NewTransactionalMessageRecord,
      enqueue: (id: TransactionalMessageId) => Effect.Effect<void>
    ) => Effect.Effect<
      TransactionalMessageAccepted,
      | OrganizationSuspended
      | ProviderConnectionNotFound
      | TemplateNotFound
      | RecipientSuppressed
      | FailedJobNotRetryable
      | TransactionalBodyRedacted,
      CurrentOrganization
    >;
    /**
     * Atomically validates and persists a batch of 1–100 Transactional Messages
     * in one Postgres transaction, calling `enqueueImmediate` for newly created
     * immediate messages and `scheduleDelayed` for newly created scheduled
     * messages (never enqueueing sandbox messages or idempotent replays).
     */
    readonly createBatchAndEnqueue?: (
      records: readonly NewTransactionalMessageRecord[],
      enqueueImmediate: (
        ids: readonly TransactionalMessageId[]
      ) => Effect.Effect<void>,
      scheduleDelayed: (
        entries: readonly {
          readonly id: TransactionalMessageId;
          readonly scheduledFor: DateTime.Utc;
        }[]
      ) => Effect.Effect<void>
    ) => Effect.Effect<
      readonly TransactionalMessageAccepted[],
      | OrganizationSuspended
      | ProviderConnectionNotFound
      | TemplateNotFound
      | RecipientSuppressed,
      CurrentOrganization
    >;
    /** Reads one Transactional Message's delivery status and timestamps in the current Organization. */
    readonly get: (
      id: TransactionalMessageId
    ) => Effect.Effect<
      TransactionalMessage,
      TransactionalMessageNotFound,
      CurrentOrganization
    >;
    /**
     * Updates a `scheduled` Transactional Message's `scheduled_for` timestamp
     * and schedules a new delayed queue job in one transaction (ADR 0017).
     */
    readonly reschedule?: (
      id: TransactionalMessageId,
      sendAt: DateTime.Utc,
      now: DateTime.Utc,
      schedule: (at: DateTime.Utc) => Effect.Effect<void>
    ) => Effect.Effect<
      TransactionalMessage,
      TransactionalMessageNotFound | TransactionalMessageNotScheduled,
      CurrentOrganization
    >;
    /**
     * Transitions a `scheduled` Transactional Message to `cancelled`
     * (idempotently returning an already-cancelled message), applying 0-day
     * immediate redaction or scheduling retention redaction.
     */
    readonly cancel?: (
      id: TransactionalMessageId,
      now: DateTime.Utc
    ) => Effect.Effect<
      TransactionalMessage,
      TransactionalMessageNotFound | TransactionalMessageNotScheduled,
      CurrentOrganization
    >;
    /**
     * Loads a `failed` Transactional Message's unredacted payload for 1-click
     * replay, rejecting non-failed messages (`TransactionalMessageNotFailed`)
     * and redacted bodies (`TransactionalBodyRedacted`).
     */
    readonly loadForReplay?: (
      id: TransactionalMessageId
    ) => Effect.Effect<
      ReplayableTransactionalMessage,
      | TransactionalMessageNotFound
      | TransactionalMessageNotFailed
      | TransactionalBodyRedacted,
      CurrentOrganization
    >;
    /** Loads one Transactional Message's rendered payload for background delivery. */
    readonly loadForDelivery: (
      id: TransactionalMessageId
    ) => Effect.Effect<
      Option.Option<QueuedTransactionalMessage>,
      never,
      CurrentOrganization
    >;
    /** Loads only delivery scheduling metadata without reading TOASTed `html`/`text`/`attachments` columns. */
    readonly loadMetadataForDelivery?: (
      id: TransactionalMessageId
    ) => Effect.Effect<
      Option.Option<QueuedTransactionalMessageMetadata>,
      never,
      CurrentOrganization
    >;
    /**
     * Atomically moves a `queued` or matching `scheduled` message to `sending`
     * (when the Organization is not suspended and no recipient is
     * bounce/complaint Suppressed), fails it if suspended/suppressed, or
     * settles a stale `sending` claim older than `staleBefore`.
     */
    readonly claim: (
      id: TransactionalMessageId,
      now: DateTime.Utc,
      staleBefore: DateTime.Utc,
      options?: TransactionalClaimOptions
    ) => Effect.Effect<TransactionalClaimResult, never, CurrentOrganization>;
    /**
     * Same as `claim`, returning the claimed message's delivery payload via
     * `UPDATE ... RETURNING` so the worker avoids reading TOASTed bodies until
     * a send claim actually succeeds.
     */
    readonly claimWithPayload?: (
      id: TransactionalMessageId,
      now: DateTime.Utc,
      staleBefore: DateTime.Utc,
      options?: TransactionalClaimOptions
    ) => Effect.Effect<
      TransactionalClaimWithPayloadResult,
      never,
      CurrentOrganization
    >;
    /** Marks a claimed message `sent` with the Provider's message ID, immediately redacting bodies when `body_retention_days = 0`, and recording any partial SMTP recipient rejections. Returns `false` if the claim was no longer held. */
    readonly recordSent: (
      id: TransactionalMessageId,
      providerMessageId: string,
      at: DateTime.Utc,
      rejectedRecipients?: readonly RejectedRecipient[]
    ) => Effect.Effect<boolean, never, CurrentOrganization>;
    /** Marks a queued or claimed message `failed` with its failure reason and detail, applying `body_retention_days`. Returns `false` if the claim was no longer held. */
    readonly recordFailed: (
      id: TransactionalMessageId,
      failure: SendFailed,
      at: DateTime.Utc,
      syncBounce?: SyncBounceKind,
      rejectedRecipients?: readonly RejectedRecipient[]
    ) => Effect.Effect<boolean, never, CurrentOrganization>;
    /** Returns a claimed message to `queued` so pg-boss can retry after a transient deferral. */
    readonly putBack: (
      id: TransactionalMessageId
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /** Clears expired `idempotency_key` / `idempotency_expires_at` pairs across Organizations. */
    readonly pruneExpiredIdempotencyKeys: (
      now: DateTime.Utc
    ) => Effect.Effect<number>;
    /**
     * Redacts `html`, `text`, and `attachments` on terminal Transactional
     * Messages whose `body_redact_after <= now` in bounded chunks while
     * preserving delivery metadata and bounce/complaint correlation.
     */
    readonly redactExpiredBodies?: (now: DateTime.Utc) => Effect.Effect<number>;
  }
>()("@repo/core/TransactionalMessages") {}

const CONNECTION_REMOVED_FAILURE = new SendFailed({
  detail: "The provider connection was removed.",
  reason: "failed",
});

const CREDENTIALS_UNREADABLE_FAILURE = new SendFailed({
  detail: "The provider connection's credentials couldn't be read.",
  reason: "failed",
});

const VOLUME_SOFT_BUFFER_FAILURE = new SendFailed({
  detail:
    "Monthly plan send volume soft buffer (110%) reached. Upgrade your plan or wait for the next billing period.",
  reason: "failed",
});

const ORG_HARD_QUOTA_FAILURE = new SendFailed({
  detail:
    "This organization's monthly hard send cap was reached. Ask the billing account owner to adjust the cap in Billing, or wait for the next billing period.",
  reason: "failed",
});

const BILLING_READ_ONLY_FAILURE = new SendFailed({
  detail:
    "This billing account is read-only. Update billing to resume sending.",
  reason: "failed",
});

/** One page of the Organization's Transactional Messages, newest first. */
export const listTransactionalMessages = (filter: TransactionalMessageFilter) =>
  Effect.gen(function* listOrganizationTransactionalMessages() {
    const messages = yield* TransactionalMessages;

    return yield* messages.page(filter);
  });

/** Returns one Transactional Message's delivery status, timestamps, and failure/feedback details. */
export const getTransactionalMessage = (id: TransactionalMessageId) =>
  Effect.gen(function* readTransactionalMessage() {
    const messages = yield* TransactionalMessages;

    return yield* messages.get(id);
  });

const emitTransactionalFailedWebhook = (
  messageId: TransactionalMessageId,
  reason: SendFailed["reason"]
) =>
  Effect.gen(function* enqueueTerminalFailureWebhook() {
    const messages = yield* TransactionalMessages;
    const webhooksOpt = yield* Effect.serviceOption(OutboundWebhooks);

    if (
      Option.isSome(webhooksOpt) &&
      Object.hasOwn(messages, "get") &&
      messages.get !== undefined
    ) {
      const stored = yield* messages
        .get(messageId)
        .pipe(
          Effect.catchTag("TransactionalMessageNotFound", () => Effect.void)
        );

      if (stored !== undefined) {
        yield* enqueueOutboundWebhookEvent("transactional.failed", {
          messageId: stored.id,
          reason,
          subject: stored.subject,
          to: stored.to,
        });
      }
    }
  });

const emitClaimTerminalFailure = (
  messageId: TransactionalMessageId,
  outcome: string
) => {
  if (
    outcome !== "stale_failed" &&
    outcome !== "suspended" &&
    outcome !== "suppressed"
  ) {
    return Effect.void;
  }

  return emitTransactionalFailedWebhook(
    messageId,
    outcome === "stale_failed" ? "failed" : "blocked"
  );
};

const claimAndFail = (
  messageId: TransactionalMessageId,
  failure: SendFailed,
  expectedScheduledFor?: DateTime.Utc
) =>
  Effect.gen(function* claimThenFail() {
    const messages = yield* TransactionalMessages;
    const now = yield* DateTime.now;
    const staleBefore = DateTime.subtractDuration(now, CLAIM_EXPIRY);

    const claimed = yield* messages.claim(messageId, now, staleBefore, {
      expectedScheduledFor,
    });

    if (claimed === "still_sending") {
      return yield* new BatchStillSending();
    }

    if (claimed === "claimed") {
      const recorded = yield* messages.recordFailed(
        messageId,
        failure,
        yield* DateTime.now
      );

      if (recorded) {
        yield* emitTransactionalFailedWebhook(messageId, failure.reason);
      }

      return;
    }

    yield* emitClaimTerminalFailure(messageId, claimed);
  });

const ensureSoftBufferOrFail = (
  messageId: TransactionalMessageId,
  expectedScheduledFor?: DateTime.Utc
) =>
  requireSoftBufferVolumeAvailable.pipe(
    Effect.as(true),
    Effect.catchTag("PlanVolumeLimitReached", (failure) =>
      claimAndFail(
        messageId,
        failure.scope === "organization" &&
          failure.limit !== null &&
          failure.limit === failure.allowance
          ? ORG_HARD_QUOTA_FAILURE
          : VOLUME_SOFT_BUFFER_FAILURE,
        expectedScheduledFor
      ).pipe(Effect.as(false))
    )
  );

const recheckBillingAfterSlotWait = (
  messageId: TransactionalMessageId,
  expectedScheduledFor: DateTime.Utc | undefined
) =>
  Effect.gen(function* recheckAfterWait() {
    if (yield* isOrganizationBillingReadOnly) {
      yield* claimAndFail(
        messageId,
        BILLING_READ_ONLY_FAILURE,
        expectedScheduledFor
      );

      return false;
    }

    return yield* ensureSoftBufferOrFail(messageId, expectedScheduledFor);
  });

const waitForTransactionalSendSlot = (
  connectionId: ProviderConnectionId,
  rate: Option.Option<number>,
  messageId: TransactionalMessageId,
  expectedScheduledFor?: DateTime.Utc
) =>
  Effect.gen(function* waitTransactionalSlot() {
    if (Option.isNone(rate)) {
      return {
        _tag: "ready" as const,
        shouldReloadCredentials: false,
      };
    }

    const connections = yield* ProviderConnections;
    const interval = Duration.millis(MINUTE_MILLIS / rate.value);
    const now = yield* DateTime.now;
    const slot = yield* connections.takeSendSlot(connectionId, interval, now);

    if (Option.isNone(slot)) {
      yield* claimAndFail(
        messageId,
        CONNECTION_REMOVED_FAILURE,
        expectedScheduledFor
      );

      return { _tag: "aborted" as const };
    }

    const reserved = yield* DateTime.now;

    if (DateTime.isGreaterThan(slot.value, reserved)) {
      const waitDuration = DateTime.distance(reserved, slot.value);

      if (Duration.toMillis(waitDuration) > 0) {
        yield* Effect.sleep(waitDuration);

        if (
          !(yield* recheckBillingAfterSlotWait(messageId, expectedScheduledFor))
        ) {
          return { _tag: "aborted" as const };
        }

        return {
          _tag: "ready" as const,
          shouldReloadCredentials: Duration.isGreaterThanOrEqualTo(
            waitDuration,
            CREDENTIAL_RELOAD_WAIT_THRESHOLD
          ),
        };
      }
    }

    return {
      _tag: "ready" as const,
      shouldReloadCredentials: false,
    };
  });

const resolveSyncBounceRecipients = (
  row: Pick<QueuedTransactionalMessage, "bccEmails" | "ccEmails" | "toEmail">,
  error: SendBounced
) => {
  const rejectedBounces: {
    readonly email: string;
    readonly kind: SyncBounceKind;
  }[] = [];

  for (const item of error.rejectedRecipients ?? []) {
    if (item.bounceKind !== null) {
      rejectedBounces.push({ email: item.email, kind: item.bounceKind });
    }
  }

  if (rejectedBounces.length > 0) {
    return rejectedBounces;
  }

  if (row.ccEmails.length === 0 && row.bccEmails.length === 0) {
    return [{ email: row.toEmail, kind: error.kind }] as const;
  }

  return [] as const;
};

const emitTransactionalSyncBounceWebhooks = (
  messageId: TransactionalMessageId,
  bouncedTargets: readonly {
    readonly email: string;
    readonly kind: SyncBounceKind;
  }[]
) =>
  Effect.gen(function* emitSyncBounces() {
    for (const bounced of bouncedTargets) {
      const payload = {
        kind: bounced.kind,
        messageId,
        recipient: bounced.email,
        source: "transactional",
      } as const;

      yield* enqueueOutboundWebhookEvent("transactional.bounced", payload);
      yield* enqueueOutboundWebhookEvent("email.bounced", payload);
    }
  });

const toOutgoingAttachments = (
  stored: readonly StoredTransactionalAttachmentValue[] | null
) => {
  if (stored === null || stored.length === 0) {
    return;
  }

  return stored.map((attachment) => {
    const mapped: Types.Mutable<OutgoingAttachment> = {
      contentBase64: attachment.contentBase64,
      contentType: attachment.contentType,
      disposition: attachment.disposition,
      filename: attachment.filename,
    };

    if (attachment.contentId !== null) {
      mapped.contentId = attachment.contentId;
    }

    return mapped;
  });
};

const buildOutgoingTransactionalEmail = (
  organizationId: SendTransactionalMessage["organizationId"],
  row: QueuedTransactionalMessage,
  active: ProviderConnectionWithCredentials
) =>
  Effect.gen(function* buildTransactionalEmail() {
    const email: Types.Mutable<OutgoingEmail> = {
      from: {
        email: row.fromEmail,
        name: row.fromName,
      },
      html: row.html,
      stream: "transactional",
      subject: row.subject,
      text: row.text,
      to: row.toEmail,
    };

    if (row.ccEmails.length > 0) {
      email.cc = row.ccEmails;
    }

    if (row.bccEmails.length > 0) {
      email.bcc = row.bccEmails;
    }

    if (row.replyTo !== null) {
      email.replyTo = row.replyTo;
    }

    const attachments = toOutgoingAttachments(row.attachments);

    if (attachments !== undefined) {
      email.attachments = attachments;
    }

    const headers = new Map<string, string>(Object.entries(row.customHeaders));

    if (active.provider === "smtp") {
      const target = {
        kind: "transactional" as const,
        messageId: row.id,
      };

      headers.set(
        SMTP_FEEDBACK_HEADER,
        yield* signSmtpFeedbackToken(organizationId, target)
      );

      const envelopeFrom = yield* buildSmtpBounceEnvelope(
        organizationId,
        active.connection,
        target
      );

      if (envelopeFrom !== undefined) {
        email.envelopeFrom = envelopeFrom;
      }
    }

    if (headers.size > 0) {
      email.headers = Object.fromEntries(headers);
    }

    return email;
  });

const supportsSlimTransactionalClaim = (
  messages: TransactionalMessages["Service"]
) =>
  Object.hasOwn(messages, "loadMetadataForDelivery") &&
  Object.hasOwn(messages, "claimWithPayload") &&
  messages.loadMetadataForDelivery !== undefined &&
  messages.claimWithPayload !== undefined;

interface DeliveryTarget {
  readonly loadedFull: QueuedTransactionalMessage | undefined;
  readonly meta: QueuedTransactionalMessageMetadata;
}

const loadDeliveryTarget = (
  messages: TransactionalMessages["Service"],
  messageId: TransactionalMessageId,
  useSlimClaim: boolean
) =>
  Effect.gen(function* loadTarget() {
    if (useSlimClaim && messages.loadMetadataForDelivery !== undefined) {
      const loaded = yield* messages.loadMetadataForDelivery(messageId);

      if (Option.isNone(loaded)) {
        return Option.none<DeliveryTarget>();
      }

      return Option.some<DeliveryTarget>({
        loadedFull: undefined,
        meta: loaded.value,
      });
    }

    const loaded = yield* messages.loadForDelivery(messageId);

    if (Option.isNone(loaded)) {
      return Option.none<DeliveryTarget>();
    }

    return Option.some<DeliveryTarget>({
      loadedFull: loaded.value,
      meta: loaded.value,
    });
  });

const claimDeliveryRow = (
  messages: TransactionalMessages["Service"],
  id: TransactionalMessageId,
  claimTime: DateTime.Utc,
  staleBefore: DateTime.Utc,
  useSlimClaim: boolean,
  loadedFull: QueuedTransactionalMessage | undefined,
  expectedScheduledFor?: DateTime.Utc
) =>
  Effect.gen(function* claimRow() {
    if (useSlimClaim && messages.claimWithPayload !== undefined) {
      return yield* messages.claimWithPayload(id, claimTime, staleBefore, {
        expectedScheduledFor,
      });
    }

    const outcome = yield* messages.claim(id, claimTime, staleBefore, {
      expectedScheduledFor,
    });

    return {
      message: loadedFull,
      outcome,
    } satisfies TransactionalClaimWithPayloadResult;
  });

const isTerminalTransactionalStatus = (status: TransactionalMessageStatus) =>
  status === "sent" ||
  status === "failed" ||
  status === "cancelled" ||
  status === "sandbox";

const matchesScheduledTarget = (
  rowScheduledFor: DateTime.Utc | null,
  expectedScheduledFor: DateTime.Utc | undefined
) =>
  rowScheduledFor !== null &&
  expectedScheduledFor !== undefined &&
  DateTime.toEpochMillis(rowScheduledFor) ===
    DateTime.toEpochMillis(expectedScheduledFor);

/**
 * Delivers one queued or scheduled Transactional Message (`trx_…`) through
 * `sendThrough` (ADR 0015), honoring `send_slots` throttling (ADR 0018),
 * schedule-timestamp verification (ADR 0017), and at-most-once claiming
 * (ADR 0014). Retries transient `SendDeferred` responses up to `QUEUE_RETRIES`
 * before recording the message `failed`.
 */
export const deliverTransactionalMessage = (
  message: SendTransactionalMessage,
  attempt: number
) =>
  Effect.gen(function* deliverTransactional() {
    const messages = yield* TransactionalMessages;
    const useSlimClaim = supportsSlimTransactionalClaim(messages);

    const target = yield* loadDeliveryTarget(
      messages,
      message.messageId,
      useSlimClaim
    );

    if (Option.isNone(target)) {
      return;
    }

    const { loadedFull, meta: rowMeta } = target.value;

    if (isTerminalTransactionalStatus(rowMeta.status) || rowMeta.sandbox) {
      return;
    }

    if (
      rowMeta.status === "scheduled" &&
      !matchesScheduledTarget(rowMeta.scheduledFor, message.scheduledFor)
    ) {
      return;
    }

    if (yield* isOrganizationBillingReadOnly) {
      return yield* claimAndFail(
        rowMeta.id,
        BILLING_READ_ONLY_FAILURE,
        message.scheduledFor
      );
    }

    if (rowMeta.status === "sending") {
      const now = yield* DateTime.now;
      const staleBefore = DateTime.subtractDuration(now, CLAIM_EXPIRY);

      const state = yield* messages.claim(rowMeta.id, now, staleBefore, {
        expectedScheduledFor: message.scheduledFor,
        onlyIfSending: true,
      });

      if (state === "still_sending") {
        return yield* new BatchStillSending();
      }

      if (state !== "queued") {
        yield* emitClaimTerminalFailure(rowMeta.id, state);

        return;
      }
    }

    if (rowMeta.providerConnectionId === null) {
      return yield* claimAndFail(
        rowMeta.id,
        CONNECTION_REMOVED_FAILURE,
        message.scheduledFor
      );
    }

    if (!(yield* ensureSoftBufferOrFail(rowMeta.id, message.scheduledFor))) {
      return;
    }

    const connections = yield* ProviderConnections;

    const loadConnection = (id: ProviderConnectionId) =>
      connections.withCredentials(id).pipe(
        Effect.map((opened) => ({ _tag: "ready" as const, opened })),
        Effect.catchTags({
          CredentialsUnreadable: () =>
            Effect.succeed({
              _tag: "unavailable" as const,
              failure: CREDENTIALS_UNREADABLE_FAILURE,
            }),
          ProviderConnectionNotFound: () =>
            Effect.succeed({
              _tag: "unavailable" as const,
              failure: CONNECTION_REMOVED_FAILURE,
            }),
        })
      );

    const initial = yield* loadConnection(rowMeta.providerConnectionId);

    if (initial._tag === "unavailable") {
      return yield* claimAndFail(
        rowMeta.id,
        initial.failure,
        message.scheduledFor
      );
    }

    const rate = yield* sendingRateOf(initial.opened);

    const slotOutcome = yield* waitForTransactionalSendSlot(
      initial.opened.connection.id,
      rate,
      rowMeta.id,
      message.scheduledFor
    );

    if (slotOutcome._tag === "aborted") {
      return;
    }

    const { shouldReloadCredentials } = slotOutcome;

    const claimTime = yield* DateTime.now;
    const staleBefore = DateTime.subtractDuration(claimTime, CLAIM_EXPIRY);

    const { message: row, outcome: claimed } = yield* claimDeliveryRow(
      messages,
      rowMeta.id,
      claimTime,
      staleBefore,
      useSlimClaim,
      loadedFull,
      message.scheduledFor
    );

    if (claimed === "still_sending") {
      return yield* new BatchStillSending();
    }

    if (claimed !== "claimed" || row === undefined) {
      yield* emitClaimTerminalFailure(rowMeta.id, claimed);

      return;
    }

    let active = initial.opened;

    if (shouldReloadCredentials) {
      const reloaded = yield* loadConnection(rowMeta.providerConnectionId);

      if (reloaded._tag === "unavailable") {
        const recorded = yield* messages.recordFailed(
          row.id,
          reloaded.failure,
          yield* DateTime.now
        );

        if (recorded) {
          yield* enqueueOutboundWebhookEvent("transactional.failed", {
            messageId: row.id,
            reason: reloaded.failure.reason,
            subject: row.subject,
            to: row.toEmail,
          });
        }

        return;
      }

      active = reloaded.opened;
    }

    const email = yield* buildOutgoingTransactionalEmail(
      message.organizationId,
      row,
      active
    );

    yield* sendThrough(active, email).pipe(
      Effect.matchEffect({
        onFailure: (error) => {
          if (error._tag === "SendDeferred") {
            if (attempt <= QUEUE_RETRIES) {
              return messages
                .putBack(row.id)
                .pipe(Effect.andThen(Effect.fail(new BatchDeferred())));
            }

            return DateTime.now.pipe(
              Effect.flatMap((at) =>
                messages.recordFailed(row.id, error.failed, at)
              ),
              Effect.flatMap((recorded) =>
                recorded
                  ? enqueueOutboundWebhookEvent("transactional.failed", {
                      messageId: row.id,
                      reason: error.failed.reason,
                      subject: row.subject,
                      to: row.toEmail,
                    })
                  : Effect.void
              )
            );
          }

          if (error._tag === "SendBounced") {
            return DateTime.now.pipe(
              Effect.flatMap((at) =>
                messages.recordFailed(
                  row.id,
                  error.failed,
                  at,
                  error.kind,
                  error.rejectedRecipients
                )
              ),
              Effect.flatMap((recorded) => {
                if (!recorded) {
                  return Effect.void;
                }

                const bouncedTargets = resolveSyncBounceRecipients(row, error);

                const hardBounceEmails = bouncedTargets.flatMap((bounced) =>
                  bounced.kind === "hard-bounce" ? [bounced.email] : []
                );

                return enqueueOutboundWebhookEvent("transactional.failed", {
                  messageId: row.id,
                  reason: error.failed.reason,
                  subject: row.subject,
                  to: row.toEmail,
                }).pipe(
                  Effect.andThen(
                    emitTransactionalSyncBounceWebhooks(row.id, bouncedTargets)
                  ),
                  Effect.andThen(
                    enqueueProviderSuppressionSync(
                      message.organizationId,
                      "hard-bounce",
                      hardBounceEmails
                    )
                  )
                );
              })
            );
          }

          return DateTime.now.pipe(
            Effect.flatMap((at) => messages.recordFailed(row.id, error, at)),
            Effect.flatMap((recorded) =>
              recorded
                ? enqueueOutboundWebhookEvent("transactional.failed", {
                    messageId: row.id,
                    reason: error.reason,
                    subject: row.subject,
                    to: row.toEmail,
                  })
                : Effect.void
            )
          );
        },
        onSuccess: (sent) => {
          const rejectedRecipients = sent.rejectedRecipients ?? [];

          const bouncedRejections = rejectedRecipients.filter(
            (
              item
            ): item is RejectedRecipient & {
              readonly bounceKind: SyncBounceKind;
            } => item.bounceKind !== null
          );

          const acceptedCount = Math.max(
            0,
            1 +
              row.ccEmails.length +
              row.bccEmails.length -
              rejectedRecipients.length
          );

          return DateTime.now.pipe(
            Effect.flatMap((at) =>
              messages.recordSent(
                row.id,
                sent.messageId,
                at,
                rejectedRecipients.length > 0 ? rejectedRecipients : undefined
              )
            ),
            Effect.flatMap((recorded) => {
              if (!recorded) {
                return Effect.void;
              }

              return enqueueOutboundWebhookEvent("transactional.sent", {
                messageId: row.id,
                provider: active.provider,
                providerMessageId: sent.messageId,
                subject: row.subject,
                to: row.toEmail,
              }).pipe(
                Effect.andThen(
                  Effect.gen(function* emitBouncedRejections() {
                    for (const rejected of bouncedRejections) {
                      const payload = {
                        kind: rejected.bounceKind,
                        messageId: row.id,
                        recipient: rejected.email,
                        source: "transactional",
                      } as const;

                      yield* enqueueOutboundWebhookEvent(
                        "transactional.bounced",
                        payload
                      );
                      yield* enqueueOutboundWebhookEvent(
                        "email.bounced",
                        payload
                      );
                    }

                    const hardBounceEmails = bouncedRejections.flatMap(
                      (rejected) =>
                        rejected.bounceKind === "hard-bounce"
                          ? [rejected.email]
                          : []
                    );

                    yield* enqueueProviderSuppressionSync(
                      message.organizationId,
                      "hard-bounce",
                      hardBounceEmails
                    );
                  })
                ),
                Effect.andThen(
                  acceptedCount > 0
                    ? recordHostedAcceptedSends(acceptedCount).pipe(
                        catchNonInterruptCause((cause) =>
                          Effect.logWarning(
                            "Failed to record hosted send usage after transactional message committed",
                            {
                              cause: scrubLogText(Cause.pretty(cause)),
                              messageId: row.id,
                              organizationId: message.organizationId,
                            }
                          )
                        )
                      )
                    : Effect.void
                ),
                Effect.andThen(
                  captureTelemetry({
                    dedupKey: `first-transactional:${message.organizationId}`,
                    event: "transactional_message_sent",
                    organizationId: message.organizationId,
                    properties: { provider: active.provider },
                  })
                )
              );
            })
          );
        },
      })
    );
  }).pipe(asQueuedFor(message));

/** Clears expired Transactional Message idempotency keys past their 24h TTL. */
export const pruneExpiredTransactionalIdempotencyKeys = Effect.gen(
  function* pruneTransactionalIdempotencyKeys() {
    const messages = yield* TransactionalMessages;
    const now = yield* DateTime.now;

    return yield* messages.pruneExpiredIdempotencyKeys(now);
  }
);

/**
 * Redacts expired rendered bodies and attachments on terminal Transactional
 * Messages whose retention window (`1–365` days) has elapsed, preserving
 * delivery metadata and bounce/complaint correlation.
 */
export const redactExpiredTransactionalBodies = Effect.gen(
  function* redactExpiredBodiesJob() {
    const messages = yield* TransactionalMessages;

    if (messages.redactExpiredBodies === undefined) {
      return 0;
    }

    const now = yield* DateTime.now;

    return yield* messages.redactExpiredBodies(now);
  }
);
