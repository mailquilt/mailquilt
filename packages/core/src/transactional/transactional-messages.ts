import type {
  OrganizationSuspended,
  ProviderConnectionId,
  ProviderConnectionNotFound,
  RecipientSuppressed,
  TemplateId,
  TemplateNotFound,
  TransactionalMessage,
  TransactionalMessageAccepted,
  TransactionalMessageId,
  TransactionalMessageNotFound,
  TransactionalMessagePage,
  TransactionalMessageStatus,
  TransactionalSuppressionReason,
} from "@repo/domain";
import { SendFailed } from "@repo/domain";
import { Cause, Context, DateTime, Duration, Effect, Option } from "effect";
import type { Types } from "effect";

import {
  isOrganizationBillingReadOnly,
  recordHostedAcceptedSend,
  requireSoftBufferVolumeAvailable,
} from "../billing/billing.ts";
import {
  BatchDeferred,
  BatchStillSending,
} from "../campaigns/campaign-errors.ts";
import { scrubLogText } from "../observability/log-scrub.ts";
import { captureTelemetry } from "../observability/telemetry-port.ts";
import type { CurrentOrganization } from "../organizations/current-organization.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import type { OutgoingEmail } from "../providers/provider-port.ts";
import {
  CREDENTIAL_RELOAD_WAIT_THRESHOLD,
  sendingRateOf,
  sendThrough,
} from "../providers/provider.ts";
import type { ProviderConnectionWithCredentials } from "../providers/provider.ts";
import type { SyncBounceKind } from "../providers/send-errors.ts";
import {
  signSmtpFeedbackToken,
  SMTP_FEEDBACK_HEADER,
} from "../providers/smtp/smtp-feedback-token.ts";
import { buildSmtpBounceEnvelope } from "../providers/smtp/smtp-verp.ts";
import { asQueuedFor, QUEUE_RETRIES } from "../queue/queue.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import type { SendTransactionalMessage } from "./send-transactional-message.ts";

const MINUTE_MILLIS = 60_000;

const CLAIM_EXPIRY = Duration.minutes(2);

interface NewTransactionalMessageRecord {
  readonly fromEmail: string;
  readonly fromName: string | null;
  readonly html: string;
  readonly idempotencyExpiresAt: DateTime.Utc | null;
  readonly idempotencyKey: string | null;
  readonly now: DateTime.Utc;
  readonly providerConnectionId: ProviderConnectionId;
  readonly replyTo: string | null;
  readonly subject: string;
  readonly templateId: TemplateId | null;
  readonly text: string;
  readonly toEmail: string;
}

/** Stored Transactional Message fields needed by the delivery worker. */
export interface QueuedTransactionalMessage {
  readonly claimedAt: DateTime.Utc | null;
  readonly fromEmail: string;
  readonly fromName: string | null;
  readonly html: string;
  readonly id: TransactionalMessageId;
  readonly providerConnectionId: ProviderConnectionId | null;
  readonly replyTo: string | null;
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
  readonly status: TransactionalMessageStatus;
}

/** Result of atomically claiming a Transactional Message and returning its payload in one statement. */
export interface TransactionalClaimWithPayloadResult {
  readonly message?: QueuedTransactionalMessage | undefined;
  readonly outcome: TransactionalClaimResult;
}

/** Outcome of atomically claiming a queued Transactional Message for delivery. */
export type TransactionalClaimResult =
  | "claimed"
  | "queued"
  | "settled"
  | "suspended"
  | "suppressed"
  | "stale_failed"
  | "still_sending";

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
     * In one transaction: verifies the Organization is not suspended, re-checks
     * bounce/complaint Suppressions, clears any expired row holding the same
     * `idempotencyKey`, validates `providerConnectionId` and optional
     * `templateId`, inserts the `trx_…` row (or returns an existing unexpired
     * idempotent row on race), and calls `enqueue(id)` only when a new row was
     * inserted.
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
    /** Reads one Transactional Message's delivery status and timestamps in the current Organization. */
    readonly get: (
      id: TransactionalMessageId
    ) => Effect.Effect<
      TransactionalMessage,
      TransactionalMessageNotFound,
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
    /** Loads only delivery scheduling metadata without reading TOASTed `html`/`text` columns. */
    readonly loadMetadataForDelivery?: (
      id: TransactionalMessageId
    ) => Effect.Effect<
      Option.Option<QueuedTransactionalMessageMetadata>,
      never,
      CurrentOrganization
    >;
    /**
     * Atomically moves a `queued` message to `sending` (when the Organization
     * is not suspended and the recipient is not bounce/complaint Suppressed),
     * fails a `queued` message if suspended/suppressed, or settles a stale
     * `sending` claim older than `staleBefore`.
     */
    readonly claim: (
      id: TransactionalMessageId,
      now: DateTime.Utc,
      staleBefore: DateTime.Utc,
      options?: { readonly onlyIfSending?: boolean }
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
      options?: { readonly onlyIfSending?: boolean }
    ) => Effect.Effect<
      TransactionalClaimWithPayloadResult,
      never,
      CurrentOrganization
    >;
    /** Marks a claimed message `sent` with the Provider's message ID. */
    readonly recordSent: (
      id: TransactionalMessageId,
      providerMessageId: string,
      at: DateTime.Utc
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /** Marks a queued or claimed message `failed` with its failure reason and detail. */
    readonly recordFailed: (
      id: TransactionalMessageId,
      failure: SendFailed,
      at: DateTime.Utc,
      syncBounce?: SyncBounceKind
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /** Returns a claimed message to `queued` so pg-boss can retry after a transient deferral. */
    readonly putBack: (
      id: TransactionalMessageId
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /** Clears expired `idempotency_key` / `idempotency_expires_at` pairs across Organizations. */
    readonly pruneExpiredIdempotencyKeys: (
      now: DateTime.Utc
    ) => Effect.Effect<number>;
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

const claimAndFail = (messageId: TransactionalMessageId, failure: SendFailed) =>
  Effect.gen(function* claimThenFail() {
    const messages = yield* TransactionalMessages;
    const now = yield* DateTime.now;
    const staleBefore = DateTime.subtractDuration(now, CLAIM_EXPIRY);
    const claimed = yield* messages.claim(messageId, now, staleBefore);

    if (claimed === "still_sending") {
      return yield* new BatchStillSending();
    }

    if (claimed === "claimed") {
      yield* messages.recordFailed(messageId, failure, yield* DateTime.now);
    }
  });

const waitForTransactionalSendSlot = (
  connectionId: ProviderConnectionId,
  rate: Option.Option<number>,
  messageId: TransactionalMessageId
) =>
  Effect.gen(function* waitTransactionalSlot() {
    if (Option.isNone(rate)) {
      return { _tag: "ready" as const, shouldReloadCredentials: false };
    }

    const connections = yield* ProviderConnections;
    const interval = Duration.millis(MINUTE_MILLIS / rate.value);
    const now = yield* DateTime.now;
    const slot = yield* connections.takeSendSlot(connectionId, interval, now);

    if (Option.isNone(slot)) {
      yield* claimAndFail(messageId, CONNECTION_REMOVED_FAILURE);

      return { _tag: "aborted" as const };
    }

    const reserved = yield* DateTime.now;

    if (DateTime.isGreaterThan(slot.value, reserved)) {
      const waitDuration = DateTime.distance(reserved, slot.value);

      yield* Effect.sleep(waitDuration);

      return {
        _tag: "ready" as const,
        shouldReloadCredentials: Duration.isGreaterThanOrEqualTo(
          waitDuration,
          CREDENTIAL_RELOAD_WAIT_THRESHOLD
        ),
      };
    }

    return { _tag: "ready" as const, shouldReloadCredentials: false };
  });

const ensureSoftBufferOrFail = (messageId: TransactionalMessageId) =>
  requireSoftBufferVolumeAvailable.pipe(
    Effect.as(true),
    Effect.catchTag("PlanVolumeLimitReached", () =>
      claimAndFail(messageId, VOLUME_SOFT_BUFFER_FAILURE).pipe(Effect.as(false))
    )
  );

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
      subject: row.subject,
      text: row.text,
      to: row.toEmail,
    };

    if (row.replyTo !== null) {
      email.replyTo = row.replyTo;
    }

    if (active.provider === "smtp") {
      const target = {
        kind: "transactional" as const,
        messageId: row.id,
      };

      email.headers = {
        [SMTP_FEEDBACK_HEADER]: yield* signSmtpFeedbackToken(
          organizationId,
          target
        ),
      };

      const envelopeFrom = yield* buildSmtpBounceEnvelope(
        organizationId,
        active.connection,
        target
      );

      if (envelopeFrom !== undefined) {
        email.envelopeFrom = envelopeFrom;
      }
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
  loadedFull: QueuedTransactionalMessage | undefined
) =>
  Effect.gen(function* claimRow() {
    if (useSlimClaim && messages.claimWithPayload !== undefined) {
      return yield* messages.claimWithPayload(id, claimTime, staleBefore);
    }

    const outcome = yield* messages.claim(id, claimTime, staleBefore);

    return {
      message: loadedFull,
      outcome,
    } satisfies TransactionalClaimWithPayloadResult;
  });

/**
 * Delivers one queued Transactional Message (`trx_…`) through `sendThrough`
 * (ADR 0015), honoring `send_slots` throttling (ADR 0018) and at-most-once
 * claiming (ADR 0014). Retries transient `SendDeferred` responses up to
 * `QUEUE_RETRIES` before recording the message `failed`.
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

    if (rowMeta.status === "sent" || rowMeta.status === "failed") {
      return;
    }

    if (yield* isOrganizationBillingReadOnly) {
      return yield* claimAndFail(rowMeta.id, BILLING_READ_ONLY_FAILURE);
    }

    if (rowMeta.status === "sending") {
      const now = yield* DateTime.now;
      const staleBefore = DateTime.subtractDuration(now, CLAIM_EXPIRY);

      const state = yield* messages.claim(rowMeta.id, now, staleBefore, {
        onlyIfSending: true,
      });

      if (state === "still_sending") {
        return yield* new BatchStillSending();
      }

      if (state !== "queued") {
        return;
      }
    }

    if (rowMeta.providerConnectionId === null) {
      return yield* claimAndFail(rowMeta.id, CONNECTION_REMOVED_FAILURE);
    }

    if (!(yield* ensureSoftBufferOrFail(rowMeta.id))) {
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
      return yield* claimAndFail(rowMeta.id, initial.failure);
    }

    const rate = yield* sendingRateOf(initial.opened);

    const slotOutcome = yield* waitForTransactionalSendSlot(
      initial.opened.connection.id,
      rate,
      rowMeta.id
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
      loadedFull
    );

    if (claimed === "still_sending") {
      return yield* new BatchStillSending();
    }

    if (claimed !== "claimed" || row === undefined) {
      return;
    }

    let active = initial.opened;

    if (shouldReloadCredentials) {
      const reloaded = yield* loadConnection(rowMeta.providerConnectionId);

      if (reloaded._tag === "unavailable") {
        yield* messages.recordFailed(
          row.id,
          reloaded.failure,
          yield* DateTime.now
        );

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
              )
            );
          }

          if (error._tag === "SendBounced") {
            return DateTime.now.pipe(
              Effect.flatMap((at) =>
                messages.recordFailed(row.id, error.failed, at, error.kind)
              )
            );
          }

          return DateTime.now.pipe(
            Effect.flatMap((at) => messages.recordFailed(row.id, error, at))
          );
        },
        onSuccess: (sent) =>
          DateTime.now.pipe(
            Effect.flatMap((at) =>
              messages.recordSent(row.id, sent.messageId, at)
            ),
            Effect.andThen(
              recordHostedAcceptedSend.pipe(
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
            ),
            Effect.andThen(
              captureTelemetry({
                dedupKey: `first-transactional:${message.organizationId}`,
                event: "transactional_message_sent",
                organizationId: message.organizationId,
                properties: { provider: active.provider },
              })
            )
          ),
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
