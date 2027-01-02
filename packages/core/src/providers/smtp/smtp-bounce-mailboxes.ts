import type {
  CredentialsRequired,
  ImapCredentials,
  ImapSecurity,
  InsufficientRole,
  OrganizationId,
  OrganizationNotFound,
  OutboundWebhookEvent,
  ProviderConnectionId,
  ProviderConnectionNotFound,
  SmtpBounceMailboxInput,
  SmtpBounceMailboxVerifyInput,
  SmtpConnection,
} from "@repo/domain";
import {
  CredentialsRequired as CredentialsRequiredError,
  DEFAULT_IMAP_FOLDER,
  ProviderConnectionNotFound as ProviderConnectionNotFoundError,
  SendFailed,
  SMTP_BOUNCE_MAILBOX_POLL_LIMIT,
  SMTP_BOUNCE_MAILBOX_VERIFY_LIMIT,
  SmtpBounceMailboxInspection,
  SmtpBouncePollResult,
} from "@repo/domain";
import { Cause, Context, DateTime, Duration, Effect, Option } from "effect";
import type { Types } from "effect";

import { CurrentUser } from "../../account/current-user.ts";
import { checkRecentSignIn } from "../../account/recent-sign-in.ts";
import { isOrganizationBillingReadOnly } from "../../billing/billing.ts";
import {
  MAX_BOUNCE_EMAIL_BYTES,
  parseBounceOrComplaintEmail,
} from "../../delivery/bounce-parser.ts";
import type { ParsedSmtpFeedbackItem } from "../../delivery/bounce-parser.ts";
import {
  DeliveryFeedback,
  notifyOwnersCampaignAutoPaused,
} from "../../delivery/delivery-feedback.ts";
import type {
  AppliedDeliveryFeedbackOutcome,
  DeliveryFeedbackBatchItem,
  ProviderFeedback,
} from "../../delivery/delivery-feedback.ts";
import { sendSecurityAlertEmail } from "../../instance/system-mailer.ts";
import { scrubLogText } from "../../observability/log-scrub.ts";
import { currentOrganizationId } from "../../organizations/current-organization.ts";
import type { CurrentOrganization } from "../../organizations/current-organization.ts";
import { Organizations } from "../../organizations/organizations.ts";
import {
  notifyOrganizationOwners,
  recordSecurityEvent,
  withSecurityEventTransaction,
} from "../../organizations/security-events.ts";
import {
  enqueueOutboundWebhookEvent,
  OutboundWebhooks,
} from "../../outbound-webhooks/outbound-webhooks.ts";
import type { OutboundWebhookPayload } from "../../outbound-webhooks/outbound-webhooks.ts";
import { Queue } from "../../queue/queue.ts";
import { Scheduler } from "../../queue/scheduler.ts";
import type { CredentialsUnreadable } from "../../security/credential-cipher.ts";
import { consumeRateLimit } from "../../security/rate-limiter.ts";
import type { RateLimitInfo } from "../../security/rate-limiter.ts";
import { catchNonInterruptCause } from "../../shared/catch-non-interrupt.ts";
import { ProviderConnections } from "../provider-connections.ts";
import { enqueueProviderSuppressionSyncEntries } from "../suppression-sync-service.ts";
import { ImapClient } from "./imap-client.ts";
import { PollSmtpBounceMailbox } from "./poll-smtp-bounce-mailbox.ts";
import {
  normalizeMessageId,
  verifySmtpFeedbackToken,
} from "./smtp-feedback-token.ts";
import {
  extractVerpTokenFromAddress,
  verifySmtpVerpToken,
} from "./smtp-verp.ts";

const POLL_BATCH_SIZE = 100;

const POLL_INTERVAL_MINUTES = 2;

const MAX_CHAINED_POLLS = 5;

const CHAINED_POLL_DELAY_SECONDS = 15;

const MAX_BACKOFF_MINUTES = 60;

const FAILURE_ALERT_THRESHOLD = 3;

const IMAP_EVENT_DEDUPE_DAYS = 30;

const DUE_POLL_LIMIT = 100;

const DUE_POLL_MAX_PER_TICK = 1000;

const CREDENTIALS_UNREADABLE_POLL_ERROR =
  "Bounce mailbox credentials could not be read. Re-enter the IMAP username and password to resume polling.";

const VERIFY_RULE = {
  max: SMTP_BOUNCE_MAILBOX_VERIFY_LIMIT.max,
  window: Duration.minutes(SMTP_BOUNCE_MAILBOX_VERIFY_LIMIT.minutes),
};

const POLL_RULE = {
  max: SMTP_BOUNCE_MAILBOX_POLL_LIMIT.max,
  window: Duration.minutes(SMTP_BOUNCE_MAILBOX_POLL_LIMIT.minutes),
};

const EMPTY_POLL_RESULT = new SmtpBouncePollResult({
  hasMore: false,
  processed: 0,
  recorded: 0,
  skipped: 0,
});

/** Snapshot of SMTP bounce mailbox connection settings used to guard cursor writes. */
export interface SmtpBounceMailboxConfigFingerprint {
  readonly host: string;
  readonly port: number;
  readonly security: ImapSecurity;
  readonly folder: string;
}

/** Options controlling chained continuation behaviour in `pollSmtpBounceMailbox`. */
export interface PollSmtpBounceMailboxOptions {
  readonly chainedPollCount?: number | undefined;
}

/** Opened IMAP bounce mailbox configuration and cursor state (credentials decrypted). */
export interface OpenedSmtpBounceMailbox {
  readonly host: string;
  readonly port: number;
  readonly security: ImapSecurity;
  readonly folder: string;
  readonly credentials: typeof ImapCredentials.Type;
  readonly returnPath: string | null;
  readonly useVerp: boolean;
  readonly uidValidity: number | null;
  readonly lastUid: number;
  readonly consecutiveFailures: number;
}

/** Input passed to `SmtpBounceMailboxes.upsert`. */
export interface UpsertSmtpBounceMailboxInput {
  readonly providerConnectionId: ProviderConnectionId;
  readonly host: string;
  readonly port: number;
  readonly security: ImapSecurity;
  readonly folder: string;
  readonly credentials?: typeof ImapCredentials.Type;
  readonly returnPath: string | null;
  readonly useVerp: boolean;
  readonly initialCursor?: {
    readonly uidValidity: number;
    readonly lastUid: number;
  };
  readonly now: DateTime.Utc;
}

/** Cursor for keyset-paginated due SMTP bounce mailbox polling. */
export interface DueSmtpBouncePollCursor {
  readonly nextPollAt: DateTime.Utc | null;
  readonly nextPollAtText?: string | null;
  readonly providerConnectionId: ProviderConnectionId;
}

/** One due SMTP bounce mailbox poll reference returned by `listDueForPolling`. */
export interface DueSmtpBouncePoll {
  readonly nextPollAt?: DateTime.Utc | null;
  readonly nextPollAtText?: string | null;
  readonly organizationId: OrganizationId;
  readonly providerConnectionId: ProviderConnectionId;
}

/**
 * Port: persistence for per-SMTP-connection IMAP bounce & ARF complaint
 * mailboxes, scoped to `CurrentOrganization` (except `listDueForPolling`).
 */
export class SmtpBounceMailboxes extends Context.Service<
  SmtpBounceMailboxes,
  {
    readonly upsert: (
      input: UpsertSmtpBounceMailboxInput
    ) => Effect.Effect<
      SmtpConnection,
      | ProviderConnectionNotFound
      | CredentialsRequired
      | OrganizationNotFound
      | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    readonly remove: (
      providerConnectionId: ProviderConnectionId
    ) => Effect.Effect<
      SmtpConnection,
      ProviderConnectionNotFound | OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    readonly loadWithCredentials: (
      providerConnectionId: ProviderConnectionId
    ) => Effect.Effect<
      Option.Option<OpenedSmtpBounceMailbox>,
      CredentialsUnreadable,
      CurrentOrganization
    >;
    readonly recordPollSuccess: (input: {
      readonly expectedConfig?: SmtpBounceMailboxConfigFingerprint | undefined;
      readonly providerConnectionId: ProviderConnectionId;
      readonly uidValidity: number;
      readonly lastUid: number;
      readonly polledAt: DateTime.Utc;
      readonly nextPollAt: DateTime.Utc;
    }) => Effect.Effect<void, never, CurrentOrganization>;
    readonly recordPollFailure: (input: {
      readonly expectedConfig?: SmtpBounceMailboxConfigFingerprint | undefined;
      readonly providerConnectionId: ProviderConnectionId;
      readonly error: string;
      readonly polledAt: DateTime.Utc;
      readonly nextPollAt: DateTime.Utc;
    }) => Effect.Effect<number, never, CurrentOrganization>;
    readonly listDueForPolling: (
      now: DateTime.Utc,
      limit: number,
      after?: DueSmtpBouncePollCursor
    ) => Effect.Effect<readonly DueSmtpBouncePoll[]>;
  }
>()("@repo/core/SmtpBounceMailboxes") {}

const requireSmtpConnection = (providerConnectionId: ProviderConnectionId) =>
  Effect.gen(function* findSmtpConnection() {
    const connections = yield* ProviderConnections;
    const connection = yield* connections.get(providerConnectionId);

    if (connection.provider !== "smtp") {
      return yield* new ProviderConnectionNotFoundError();
    }

    return connection;
  });

const consumeRateLimitWithInfo = (
  key: string,
  rule: { readonly max: number; readonly window: Duration.Duration }
) =>
  Effect.gen(function* captureRateLimit() {
    let captured: RateLimitInfo | undefined;

    yield* consumeRateLimit(key, rule, (info) =>
      Effect.sync(() => {
        captured = info;
      })
    );

    if (captured === undefined) {
      return {
        limit: rule.max,
        remaining: rule.max,
        resetSeconds: Math.max(1, Math.ceil(Duration.toSeconds(rule.window))),
      } satisfies RateLimitInfo;
    }

    return captured;
  });

/**
 * Verifies IMAP bounce mailbox connectivity live without persisting
 * credentials, enforcing per-user rate limits.
 */
export const verifySmtpBounceMailbox = (
  providerConnectionId: ProviderConnectionId,
  input: typeof SmtpBounceMailboxVerifyInput.Type
) =>
  Effect.gen(function* verifyMailbox() {
    const user = yield* CurrentUser;
    yield* requireSmtpConnection(providerConnectionId);

    const rateLimit = yield* consumeRateLimitWithInfo(
      `smtp-bounce-verify:user:${user.id}`,
      VERIFY_RULE
    );

    const folder = input.folder ?? DEFAULT_IMAP_FOLDER;
    const imap = yield* ImapClient;

    const status = yield* imap.inspect({
      credentials: input.credentials,
      folder,
      host: input.host,
      port: input.port,
      security: input.security,
    });

    return {
      inspection: new SmtpBounceMailboxInspection({
        folder,
        messageCount: status.messageCount,
        uidValidity: status.uidValidity,
      }),
      rateLimit,
    };
  });

const resolveSaveCursor = (
  providerConnectionId: ProviderConnectionId,
  input: typeof SmtpBounceMailboxInput.Type,
  folder: string
) =>
  Effect.gen(function* prepareMailboxSave() {
    const imap = yield* ImapClient;

    if (input.credentials !== undefined) {
      const status = yield* imap.inspect({
        credentials: input.credentials,
        folder,
        host: input.host,
        port: input.port,
        security: input.security,
      });

      return {
        initialCursor: {
          lastUid: Math.max(0, status.uidNext - 1),
          uidValidity: status.uidValidity,
        },
      };
    }

    const mailboxes = yield* SmtpBounceMailboxes;

    const existingOption = yield* mailboxes
      .loadWithCredentials(providerConnectionId)
      .pipe(
        Effect.catchTag("CredentialsUnreadable", () =>
          Effect.fail(
            new SendFailed({
              detail:
                "The bounce mailbox credentials couldn't be read. Re-enter them and try again.",
              reason: "failed",
            })
          )
        )
      );

    if (Option.isNone(existingOption)) {
      return yield* new CredentialsRequiredError();
    }

    const existing = existingOption.value;

    if (
      existing.host !== input.host ||
      existing.port !== input.port ||
      existing.security !== input.security
    ) {
      return yield* new CredentialsRequiredError();
    }

    if (existing.folder !== folder) {
      const status = yield* imap.inspect({
        credentials: existing.credentials,
        folder,
        host: input.host,
        port: input.port,
        security: input.security,
      });

      return {
        initialCursor: {
          lastUid: Math.max(0, status.uidNext - 1),
          uidValidity: status.uidValidity,
        },
      };
    }

    return {};
  });

/**
 * Creates or updates an SMTP connection's IMAP bounce mailbox configuration
 * after verifying connectivity live, recording a security event and alerting
 * Organization owners.
 */
export const saveSmtpBounceMailbox = (
  providerConnectionId: ProviderConnectionId,
  input: typeof SmtpBounceMailboxInput.Type
) =>
  Effect.gen(function* saveMailbox() {
    yield* checkRecentSignIn;
    yield* requireSmtpConnection(providerConnectionId);

    const folder = input.folder ?? DEFAULT_IMAP_FOLDER;

    const { initialCursor } = yield* resolveSaveCursor(
      providerConnectionId,
      input,
      folder
    );

    const mailboxes = yield* SmtpBounceMailboxes;
    const now = yield* DateTime.now;

    const upsertInput: Types.Mutable<UpsertSmtpBounceMailboxInput> = {
      folder,
      host: input.host,
      now,
      port: input.port,
      providerConnectionId,
      returnPath: input.returnPath ?? null,
      security: input.security,
      useVerp: input.useVerp ?? false,
    };

    if (input.credentials !== undefined) {
      upsertInput.credentials = input.credentials;
    }

    if (initialCursor !== undefined) {
      upsertInput.initialCursor = initialCursor;
    }

    const { detail, updated } = yield* withSecurityEventTransaction(
      Effect.gen(function* saveAndRecord() {
        const saved = yield* mailboxes.upsert(upsertInput);

        const summary = `Updated IMAP bounce mailbox settings for "${saved.name}".`;
        yield* recordSecurityEvent("provider_connection_updated", summary);

        return { detail: summary, updated: saved };
      })
    );

    yield* notifyOrganizationOwners({
      action: "Provider connection updated",
      detail,
    });

    return updated;
  });

/**
 * Removes an SMTP connection's IMAP bounce mailbox configuration, recording a
 * security event and alerting Organization owners.
 */
export const removeSmtpBounceMailbox = (
  providerConnectionId: ProviderConnectionId
) =>
  Effect.gen(function* removeMailbox() {
    yield* checkRecentSignIn;
    const mailboxes = yield* SmtpBounceMailboxes;

    const { detail, updated } = yield* withSecurityEventTransaction(
      Effect.gen(function* deleteAndRecord() {
        const saved = yield* mailboxes.remove(providerConnectionId);

        const summary = `Removed IMAP bounce mailbox settings for "${saved.name}".`;
        yield* recordSecurityEvent("provider_connection_updated", summary);

        return { detail: summary, updated: saved };
      })
    );

    yield* notifyOrganizationOwners({
      action: "Provider connection updated",
      detail,
    });

    return updated;
  });

const correlateFeedbackItem = (
  organizationId: OrganizationId,
  returnPath: string | null,
  item: ParsedSmtpFeedbackItem
) =>
  Effect.gen(function* correlateItem() {
    if (returnPath !== null) {
      for (const addr of item.envelopeRecipients) {
        const verpToken = extractVerpTokenFromAddress(addr, returnPath);

        if (verpToken === null) {
          continue;
        }

        const verified = yield* verifySmtpVerpToken(
          organizationId,
          verpToken
        ).pipe(Effect.option);

        if (Option.isSome(verified)) {
          return {
            expectedRecipient: item.recipient,
            kind: item.kind,
            target: verified.value,
            unauthenticated: true,
          };
        }
      }
    }

    if (item.feedbackHeaderToken !== null) {
      const verified = yield* verifySmtpFeedbackToken(
        item.feedbackHeaderToken
      ).pipe(Effect.option);

      if (
        Option.isSome(verified) &&
        verified.value.organizationId === organizationId
      ) {
        return {
          expectedRecipient: item.recipient,
          kind: item.kind,
          target: verified.value.target,
          unauthenticated: true,
        };
      }
    }

    if (item.originalMessageId !== null) {
      const normalized = normalizeMessageId(item.originalMessageId);

      if (normalized.length > 0) {
        return {
          expectedRecipient: item.recipient,
          kind: item.kind,
          providerMessageId: normalized,
          unauthenticated: true,
        };
      }
    }

    return null;
  });

const alertOwnersOnRepeatedFailure = (
  providerConnectionId: ProviderConnectionId,
  detail: string
) =>
  Effect.gen(function* alertRepeatedImapFailure() {
    const organizations = yield* Organizations;
    const { organizationName, ownerEmails } = yield* organizations.ownerEmails;
    const seen = new Set<string>();

    for (const email of ownerEmails) {
      const normalized = email.trim().toLowerCase();

      if (!seen.has(normalized)) {
        seen.add(normalized);
        yield* sendSecurityAlertEmail({
          action: "IMAP bounce mailbox polling failing",
          actorEmail: null,
          detail: `Mailquilt failed 3 consecutive times to poll the IMAP bounce mailbox for provider connection ${providerConnectionId}: ${detail}`,
          organizationName,
          to: email,
        });
      }
    }
  });

const IMAP_FEEDBACK_WEBHOOK_EVENTS = [
  "transactional.bounced",
  "transactional.complained",
  "email.bounced",
  "email.complained",
] as const satisfies readonly OutboundWebhookEvent[];

const EMPTY_IMAP_OUTCOMES: readonly AppliedDeliveryFeedbackOutcome[] = [];

const buildImapOutcomePayload = (outcome: AppliedDeliveryFeedbackOutcome) => {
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

const emitImapFeedbackOutboundEvents = (
  outcomes: readonly AppliedDeliveryFeedbackOutcome[]
) =>
  Effect.gen(function* emitImapFeedbackWebhooks() {
    if (outcomes.length === 0) {
      return;
    }

    const webhooksOpt = yield* Effect.serviceOption(OutboundWebhooks);

    if (Option.isNone(webhooksOpt)) {
      return;
    }

    let activeEvents: ReadonlySet<OutboundWebhookEvent> | null = null;

    if (webhooksOpt.value.activeSubscribedEvents !== undefined) {
      activeEvents = yield* webhooksOpt.value.activeSubscribedEvents(
        IMAP_FEEDBACK_WEBHOOK_EVENTS
      );

      if (activeEvents.size === 0) {
        return;
      }
    }

    const shouldEmit = (eventType: OutboundWebhookEvent) =>
      activeEvents === null || activeEvents.has(eventType);

    for (const outcome of outcomes) {
      const isComplaint = outcome.kind === "complaint";
      const payload = buildImapOutcomePayload(outcome);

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
  });

const recordImapFeedbackBatch = (
  deliveryFeedback: DeliveryFeedback["Service"],
  batchItems: readonly DeliveryFeedbackBatchItem[]
) => {
  if (
    Object.hasOwn(deliveryFeedback, "recordBatchWithOutcomes") &&
    deliveryFeedback.recordBatchWithOutcomes !== undefined
  ) {
    return deliveryFeedback.recordBatchWithOutcomes(batchItems);
  }

  if (
    Object.hasOwn(deliveryFeedback, "recordBatchWithCount") &&
    deliveryFeedback.recordBatchWithCount !== undefined
  ) {
    return deliveryFeedback.recordBatchWithCount(batchItems).pipe(
      Effect.map((result) => ({
        ...result,
        outcomes: EMPTY_IMAP_OUTCOMES,
      }))
    );
  }

  return deliveryFeedback.recordBatch(batchItems).pipe(
    Effect.map((autoPaused) => ({
      autoPaused,
      outcomes: EMPTY_IMAP_OUTCOMES,
      recordedCount: batchItems.length,
    }))
  );
};

const processPolledMessages = (input: {
  readonly expiresAt: DateTime.Utc;
  readonly messages: readonly {
    readonly oversized: boolean;
    readonly raw: Uint8Array;
    readonly uid: number;
  }[];
  readonly organizationId: OrganizationId;
  readonly providerConnectionId: ProviderConnectionId;
  readonly returnPath: string | null;
  readonly uidValidity: number;
}) =>
  Effect.gen(function* processBatchMessages() {
    const deliveryFeedback = yield* DeliveryFeedback;
    let processed = 0;
    let recorded = 0;
    let skipped = 0;
    const batchItems: DeliveryFeedbackBatchItem[] = [];

    for (const msg of input.messages) {
      if (msg.oversized) {
        skipped += 1;
        continue;
      }

      const items = parseBounceOrComplaintEmail(msg.raw);

      if (items.length === 0) {
        skipped += 1;
        continue;
      }

      for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
        const item = items[itemIndex];

        if (item === undefined) {
          continue;
        }

        processed += 1;

        const feedback: ProviderFeedback | null = yield* correlateFeedbackItem(
          input.organizationId,
          input.returnPath,
          item
        );

        if (feedback === null) {
          skipped += 1;
          continue;
        }

        batchItems.push({
          feedback,
          message: {
            expiresAt: input.expiresAt,
            id: `smtp-imap:${input.providerConnectionId}:${input.uidValidity}:${msg.uid}:${itemIndex}`,
          },
        });
      }
    }

    if (batchItems.length > 0) {
      const result = yield* recordImapFeedbackBatch(
        deliveryFeedback,
        batchItems
      );

      for (const paused of result.autoPaused) {
        yield* notifyOwnersCampaignAutoPaused(paused);
      }

      yield* emitImapFeedbackOutboundEvents(result.outcomes).pipe(
        catchNonInterruptCause((cause) =>
          Effect.logWarning(
            "Failed to enqueue outbound webhooks for IMAP bounce mailbox feedback",
            {
              cause: scrubLogText(Cause.pretty(cause)),
              organizationId: input.organizationId,
              providerConnectionId: input.providerConnectionId,
            }
          )
        )
      );

      const suppressionSyncEntries: {
        readonly email: string;
        readonly reason: "hard-bounce" | "complaint";
      }[] = [];

      for (const outcome of result.outcomes) {
        if (
          (outcome.kind === "hard-bounce" || outcome.kind === "complaint") &&
          outcome.recipientEmail !== null &&
          outcome.recipientEmail.trim() !== ""
        ) {
          suppressionSyncEntries.push({
            email: outcome.recipientEmail.trim(),
            reason: outcome.kind,
          });
        }
      }

      if (suppressionSyncEntries.length > 0) {
        yield* enqueueProviderSuppressionSyncEntries(
          input.organizationId,
          suppressionSyncEntries
        );
      }

      recorded = result.recordedCount;
    }

    return { processed, recorded, skipped };
  });

const handlePollFailure = (input: {
  readonly consecutiveFailures: number;
  readonly error: string;
  readonly expectedConfig?: SmtpBounceMailboxConfigFingerprint | undefined;
  readonly now: DateTime.Utc;
  readonly providerConnectionId: ProviderConnectionId;
  readonly reason: string;
}) =>
  Effect.gen(function* recordAndAlertPollFailure() {
    const mailboxes = yield* SmtpBounceMailboxes;
    const scrubbedError = scrubLogText(input.error);
    const nextFailureCount = input.consecutiveFailures + 1;

    const backoffMinutes = Math.min(MAX_BACKOFF_MINUTES, 2 ** nextFailureCount);

    const updatedFailures = yield* mailboxes.recordPollFailure({
      error: scrubbedError,
      expectedConfig: input.expectedConfig,
      nextPollAt: DateTime.addDuration(
        input.now,
        Duration.minutes(backoffMinutes)
      ),
      polledAt: input.now,
      providerConnectionId: input.providerConnectionId,
    });

    yield* Effect.logWarning(
      `IMAP bounce mailbox poll failed (${input.reason})`,
      {
        backoffMinutes,
        consecutiveFailures: updatedFailures,
        providerConnectionId: input.providerConnectionId,
      }
    );

    if (updatedFailures === FAILURE_ALERT_THRESHOLD) {
      yield* alertOwnersOnRepeatedFailure(
        input.providerConnectionId,
        scrubbedError
      );
    }

    return EMPTY_POLL_RESULT;
  });

/**
 * Polls one SMTP connection's IMAP bounce mailbox for new RFC 3464 DSN and
 * RFC 5965 ARF messages, correlates feedback across VERP, header token, and
 * `Message-ID`, records events idempotently, and updates the poll cursor.
 */
export const pollSmtpBounceMailbox = (
  providerConnectionId: ProviderConnectionId,
  options?: PollSmtpBounceMailboxOptions
) =>
  Effect.gen(function* pollMailbox() {
    const organizations = yield* Organizations;

    if (
      (yield* organizations.isSuspended) ||
      (yield* isOrganizationBillingReadOnly)
    ) {
      return EMPTY_POLL_RESULT;
    }

    const mailboxes = yield* SmtpBounceMailboxes;
    const now = yield* DateTime.now;
    const chainedPollCount = options?.chainedPollCount ?? 0;

    const loaded = yield* mailboxes
      .loadWithCredentials(providerConnectionId)
      .pipe(
        Effect.map((mailbox) => ({ _tag: "ok" as const, mailbox })),
        Effect.catchTag("CredentialsUnreadable", () =>
          Effect.succeed({ _tag: "unreadable" as const })
        )
      );

    if (loaded._tag === "unreadable") {
      const connections = yield* ProviderConnections;

      const existing = yield* connections
        .get(providerConnectionId)
        .pipe(Effect.option);

      const existingMailbox =
        Option.isSome(existing) && existing.value.provider === "smtp"
          ? existing.value.bounceMailbox
          : null;

      const consecutiveFailures = existingMailbox?.consecutiveFailures ?? 0;

      const expectedConfig =
        existingMailbox === null
          ? undefined
          : {
              folder: existingMailbox.folder,
              host: existingMailbox.host,
              port: existingMailbox.port,
              security: existingMailbox.security,
            };

      return yield* handlePollFailure({
        consecutiveFailures,
        error: CREDENTIALS_UNREADABLE_POLL_ERROR,
        expectedConfig,
        now,
        providerConnectionId,
        reason: "credentials_unreadable",
      });
    }

    if (Option.isNone(loaded.mailbox)) {
      return EMPTY_POLL_RESULT;
    }

    const mailbox = loaded.mailbox.value;

    const expectedConfig: SmtpBounceMailboxConfigFingerprint = {
      folder: mailbox.folder,
      host: mailbox.host,
      port: mailbox.port,
      security: mailbox.security,
    };

    const imap = yield* ImapClient;

    const batchResult = yield* imap
      .fetchNew({
        lastUid: mailbox.lastUid,
        maxMessageBytes: MAX_BOUNCE_EMAIL_BYTES,
        maxMessages: POLL_BATCH_SIZE,
        settings: {
          credentials: mailbox.credentials,
          folder: mailbox.folder,
          host: mailbox.host,
          port: mailbox.port,
          security: mailbox.security,
        },
        uidValidity: mailbox.uidValidity,
      })
      .pipe(
        Effect.map((batch) => ({ _tag: "ok" as const, batch })),
        Effect.catchTag("SendFailed", (error) =>
          Effect.succeed({ _tag: "failed" as const, error })
        )
      );

    if (batchResult._tag === "failed") {
      return yield* handlePollFailure({
        consecutiveFailures: mailbox.consecutiveFailures,
        error: batchResult.error.detail,
        expectedConfig,
        now,
        providerConnectionId,
        reason: batchResult.error.reason,
      });
    }

    const { batch } = batchResult;
    const organizationId = yield* currentOrganizationId;

    const { processed, recorded, skipped } = yield* processPolledMessages({
      expiresAt: DateTime.addDuration(
        now,
        Duration.days(IMAP_EVENT_DEDUPE_DAYS)
      ),
      messages: batch.messages,
      organizationId,
      providerConnectionId,
      returnPath: mailbox.returnPath,
      uidValidity: batch.uidValidity,
    });

    const shouldChainContinuation =
      batch.hasMore && chainedPollCount < MAX_CHAINED_POLLS;

    const nextPollAt = shouldChainContinuation
      ? DateTime.addDuration(now, Duration.seconds(CHAINED_POLL_DELAY_SECONDS))
      : DateTime.addDuration(now, Duration.minutes(POLL_INTERVAL_MINUTES));

    yield* mailboxes.recordPollSuccess({
      expectedConfig,
      lastUid: batch.highestSeenUid,
      nextPollAt,
      polledAt: now,
      providerConnectionId,
      uidValidity: batch.uidValidity,
    });

    if (shouldChainContinuation) {
      const continuation = new PollSmtpBounceMailbox({
        chainedPollCount: chainedPollCount + 1,
        organizationId,
        providerConnectionId,
      });

      const maybeScheduler = yield* Effect.serviceOption(Scheduler);

      if (Option.isSome(maybeScheduler)) {
        yield* maybeScheduler.value.schedule(continuation, nextPollAt);
      } else {
        const queue = yield* Queue;

        yield* queue.enqueue([continuation]);
      }
    }

    return new SmtpBouncePollResult({
      hasMore: batch.hasMore,
      processed,
      recorded,
      skipped,
    });
  });

/**
 * Triggers an immediate manual poll for one SMTP connection's configured IMAP
 * bounce mailbox, enforcing per-user rate limits.
 */
export const triggerSmtpBounceMailboxPoll = (
  providerConnectionId: ProviderConnectionId
) =>
  Effect.gen(function* triggerManualPoll() {
    const user = yield* CurrentUser;

    const rateLimit = yield* consumeRateLimitWithInfo(
      `smtp-bounce-poll:user:${user.id}`,
      POLL_RULE
    );

    const connection = yield* requireSmtpConnection(providerConnectionId);

    if (connection.bounceMailbox === null) {
      return yield* new ProviderConnectionNotFoundError();
    }

    const result = yield* pollSmtpBounceMailbox(providerConnectionId);

    return { rateLimit, result };
  });

/**
 * Finds due SMTP bounce mailboxes across Organizations in bounded pages up to
 * `DUE_POLL_MAX_PER_TICK` and enqueues poll jobs so installs with >100
 * configured mailboxes are never starved.
 */
export const dispatchDueSmtpBouncePolls = Effect.gen(
  function* dispatchDuePolls() {
    const mailboxes = yield* SmtpBounceMailboxes;
    const queue = yield* Queue;
    const now = yield* DateTime.now;
    const seen = new Set<ProviderConnectionId>();
    let totalEnqueued = 0;
    let cursor: DueSmtpBouncePollCursor | undefined;

    while (totalEnqueued < DUE_POLL_MAX_PER_TICK) {
      const remaining = DUE_POLL_MAX_PER_TICK - totalEnqueued;
      const pageLimit = Math.min(DUE_POLL_LIMIT, remaining);
      const due = yield* mailboxes.listDueForPolling(now, pageLimit, cursor);

      if (due.length === 0) {
        break;
      }

      const fresh: DueSmtpBouncePoll[] = [];

      for (const entry of due) {
        if (!seen.has(entry.providerConnectionId)) {
          seen.add(entry.providerConnectionId);
          fresh.push(entry);
        }
      }

      if (fresh.length === 0) {
        break;
      }

      yield* queue.enqueue(
        fresh.map(
          (entry) =>
            new PollSmtpBounceMailbox({
              organizationId: entry.organizationId,
              providerConnectionId: entry.providerConnectionId,
            })
        )
      );

      totalEnqueued += fresh.length;

      if (due.length < pageLimit) {
        break;
      }

      const last = due.at(-1);

      if (last === undefined) {
        break;
      }

      cursor =
        last.nextPollAtText === undefined
          ? {
              nextPollAt: last.nextPollAt ?? null,
              providerConnectionId: last.providerConnectionId,
            }
          : {
              nextPollAt: last.nextPollAt ?? null,
              nextPollAtText: last.nextPollAtText,
              providerConnectionId: last.providerConnectionId,
            };
    }

    return totalEnqueued;
  }
);
