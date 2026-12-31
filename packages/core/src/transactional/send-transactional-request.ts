import type {
  ProviderConnection,
  ProviderConnectionId,
  SendTransactionalBatchPayload,
  SendTransactionalMessagePayload,
  TemplateId,
  TransactionalMessageAccepted,
  TransactionalMessageId,
} from "@repo/domain";
import {
  InvalidTemplateContent,
  MAX_TRANSACTIONAL_SCHEDULE_AHEAD_DAYS,
  normalizeSenderName,
  normalizeTransactionalAttachments,
  normalizeTransactionalRecipients,
  ProviderConnectionNotFound,
  RecipientSuppressed,
  renderMergeTagsHtml,
  renderMergeTagsSubject,
  ScheduleInPast,
  TemplateVariablesInvalid,
  TRANSACTIONAL_IDEMPOTENCY_TTL_HOURS,
  TransactionalBatchAccepted,
  TransactionalScheduleTooFar,
  validateTemplateVariables,
} from "@repo/domain";
import { DateTime, Effect, Option, Result } from "effect";

import {
  requireSoftBufferVolumeAvailable,
  requireSoftBufferVolumeAvailableFor,
} from "../billing/billing.ts";
import { currentOrganizationId } from "../organizations/current-organization.ts";
import { requireOrganizationNotSuspended } from "../organizations/organizations.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { Queue } from "../queue/queue.ts";
import { Scheduler } from "../queue/scheduler.ts";
import { requireReadySendingDomainCached } from "../sending-domains/sending-domains.ts";
import { plainTextOf } from "../shared/plain-text.ts";
import { Templates } from "../templates/templates.ts";
import type { TemplateForTransactionalSend } from "../templates/templates.ts";
import { SendTransactionalMessage } from "./send-transactional-message.ts";
import { TransactionalMessages } from "./transactional-messages.ts";
import type { NewTransactionalMessageRecord } from "./transactional-messages.ts";

const validateScheduleTimestamp = (sendAt: DateTime.Utc, now: DateTime.Utc) => {
  if (DateTime.isLessThanOrEqualTo(sendAt, now)) {
    return Effect.fail(new ScheduleInPast());
  }

  const maxAllowed = DateTime.add(now, {
    days: MAX_TRANSACTIONAL_SCHEDULE_AHEAD_DAYS,
  });

  if (DateTime.isGreaterThan(sendAt, maxAllowed)) {
    return Effect.fail(
      new TransactionalScheduleTooFar({
        maxDays: MAX_TRANSACTIONAL_SCHEDULE_AHEAD_DAYS,
      })
    );
  }

  return Effect.void;
};

const checkRecipientsSuppressed = (
  messages: TransactionalMessages["Service"],
  recipients: readonly string[]
) =>
  Effect.gen(function* checkAllRecipients() {
    if (messages.findBlockingSuppressionForAny !== undefined) {
      return yield* messages.findBlockingSuppressionForAny(recipients);
    }

    for (const email of recipients) {
      const found = yield* messages.findBlockingSuppression(email);

      if (Option.isSome(found)) {
        return found;
      }
    }

    return Option.none();
  });

const SUBJECT_LINE_BREAKS = /[\r\n]+/gu;
const SANDBOX_DEFAULT_FROM_EMAIL = "sandbox@mailquilt.invalid";

/**
 * Internal delivery options for `sendTransactionalMessageRequest` when called
 * from non-HTTP submission transports such as the SMTP relay.
 */
export interface SendTransactionalRequestOptions {
  readonly literalContent?: boolean | undefined;
  readonly text?: string | undefined;
}

const renderTransactionalContent = (
  input: SendTransactionalMessagePayload,
  rawSubject: string,
  rawHtml: string,
  options?: SendTransactionalRequestOptions
) => {
  const literalContent =
    options?.literalContent === true && input.templateId === undefined;

  const mergeContext = {
    email: input.to,
    variables: input.variables,
  };

  const subject = literalContent
    ? rawSubject.replaceAll(SUBJECT_LINE_BREAKS, " ").trim()
    : renderMergeTagsSubject(rawSubject, mergeContext).trim();

  if (subject.length === 0) {
    return Effect.fail(
      new InvalidTemplateContent({
        detail: "The rendered subject cannot be empty.",
      })
    );
  }

  const html = literalContent
    ? rawHtml
    : renderMergeTagsHtml(rawHtml, mergeContext);

  const explicitText = options?.text;

  const text =
    explicitText !== undefined && explicitText.trim().length > 0
      ? explicitText
      : plainTextOf(html);

  return Effect.succeed({ html, subject, text });
};

const resolveSenderFields = (
  input: SendTransactionalMessagePayload,
  connection: ProviderConnection | null
) => ({
  fromEmail:
    input.fromEmail ?? connection?.from.email ?? SANDBOX_DEFAULT_FROM_EMAIL,
  fromName:
    input.fromName === undefined
      ? (connection?.from.name ?? null)
      : normalizeSenderName(input.fromName),
  replyTo: input.replyTo ?? null,
});

const resolvePreparedRecord = (
  input: SendTransactionalMessagePayload,
  connection: ProviderConnection | null,
  template: TemplateForTransactionalSend | null,
  acceptedAt: DateTime.Utc,
  idempotencyKey?: string,
  options?: SendTransactionalRequestOptions
) =>
  Effect.gen(function* prepareRecord() {
    const { fromEmail, fromName, replyTo } = resolveSenderFields(
      input,
      connection
    );

    let rawSubject: string;
    let rawHtml: string;
    let templateId: TemplateId | null = null;

    if (input.templateId === undefined) {
      rawSubject = input.subject;
      rawHtml = input.html;
    } else {
      if (template === null) {
        return yield* Effect.die(
          new Error("Expected template lookup result for templateId")
        );
      }

      const variableCheck = validateTemplateVariables(
        template.requiredVariables,
        input.variables
      );

      if (!variableCheck.ok) {
        return yield* new TemplateVariablesInvalid({
          detail: variableCheck.detail,
          invalid: variableCheck.invalid,
          missing: variableCheck.missing,
        });
      }

      const chosenSubject = input.subject ?? template.subject;

      if (chosenSubject === null) {
        return yield* new InvalidTemplateContent({
          detail:
            "Enter a subject for the transactional message, or set a default subject on the template.",
        });
      }

      rawSubject = chosenSubject;
      rawHtml = template.html;
      templateId = template.id;
    }

    const { html, subject, text } = yield* renderTransactionalContent(
      input,
      rawSubject,
      rawHtml,
      options
    );

    const { allRecipients, bcc, cc } = normalizeTransactionalRecipients(
      input.to,
      input.cc,
      input.bcc
    );

    const { metadata, stored } = normalizeTransactionalAttachments(
      input.attachments
    );

    const sandbox = input.sandbox === true;
    const scheduledFor = input.sendAt ?? null;

    const idempotencyExpiresAt =
      idempotencyKey === undefined
        ? null
        : DateTime.add(acceptedAt, {
            hours: TRANSACTIONAL_IDEMPOTENCY_TTL_HOURS,
          });

    return {
      allRecipients,
      fromEmail,
      record: {
        attachmentMetadata: metadata,
        attachments: stored.length > 0 ? stored : null,
        bccEmails: bcc,
        bodyRetentionDays: input.bodyRetentionDays ?? null,
        ccEmails: cc,
        customHeaders: input.headers ?? {},
        fromEmail,
        fromName,
        html,
        idempotencyExpiresAt,
        idempotencyKey: idempotencyKey ?? null,
        now: acceptedAt,
        providerConnectionId: connection?.id ?? null,
        replyTo,
        sandbox,
        scheduledFor,
        subject,
        templateId,
        text,
        toEmail: input.to,
      } satisfies NewTransactionalMessageRecord,
    };
  });

/**
 * Validates a Transactional Message synchronously (suspension, 24h idempotency,
 * schedule window, Provider Connection, Template/inline content + merge-tag
 * rendering, bounce/complaint Suppressions across `to`/`cc`/`bcc`, and
 * 15-minute cached Sending Domain DNS), persists `transactional_messages`, and
 * enqueues (or schedules via `Scheduler`) `SendTransactionalMessage` onto
 * `send-transactional` in one transaction (ADR 0025). Sandbox messages skip
 * Provider dispatch and billing metering.
 */
export const sendTransactionalMessageRequest = (
  input: SendTransactionalMessagePayload,
  idempotencyKey?: string,
  options?: SendTransactionalRequestOptions
) =>
  Effect.gen(function* acceptTransactionalMessage() {
    yield* requireOrganizationNotSuspended;

    const messages = yield* TransactionalMessages;
    const now = yield* DateTime.now;

    if (idempotencyKey !== undefined) {
      const existing = yield* messages.findByIdempotencyKey(
        idempotencyKey,
        now
      );

      if (Option.isSome(existing)) {
        return existing.value;
      }
    }

    if (input.sendAt !== undefined) {
      yield* validateScheduleTimestamp(input.sendAt, now);
    }

    const { allRecipients } = normalizeTransactionalRecipients(
      input.to,
      input.cc,
      input.bcc
    );

    if (input.sandbox !== true) {
      yield* requireSoftBufferVolumeAvailableFor(allRecipients.length);
    }

    const connections = yield* ProviderConnections;
    const templates = yield* Templates;

    const loadConnection =
      input.providerConnectionId === undefined
        ? connections.defaultForTransactional.pipe(
            Effect.flatMap(
              Option.match({
                onNone: () =>
                  input.sandbox === true
                    ? Effect.succeed<ProviderConnection | null>(null)
                    : Effect.fail(new ProviderConnectionNotFound()),
                onSome: (found) =>
                  Effect.succeed<ProviderConnection | null>(found),
              })
            )
          )
        : connections.get(input.providerConnectionId);

    const loadTemplate =
      input.templateId === undefined
        ? Effect.succeed(null)
        : templates.getForTransactionalSend(input.templateId);

    const { connectionResult, suppression, templateResult } = yield* Effect.all(
      {
        connectionResult: Effect.result(loadConnection),
        suppression: checkRecipientsSuppressed(messages, allRecipients),
        templateResult: Effect.result(loadTemplate),
      },
      { concurrency: "unbounded" }
    );

    if (Result.isFailure(connectionResult)) {
      return yield* connectionResult.failure;
    }

    const connection = connectionResult.success;
    let template: TemplateForTransactionalSend | null = null;

    if (input.templateId !== undefined) {
      if (Result.isFailure(templateResult)) {
        return yield* templateResult.failure;
      }

      template = templateResult.success;
    }

    const acceptedAt = yield* DateTime.now;

    const prepared = yield* resolvePreparedRecord(
      input,
      connection,
      template,
      acceptedAt,
      idempotencyKey,
      options
    );

    if (Option.isSome(suppression)) {
      return yield* new RecipientSuppressed({ reason: suppression.value });
    }

    if (!prepared.record.sandbox) {
      yield* requireReadySendingDomainCached(prepared.fromEmail);
    }

    const organizationId = yield* currentOrganizationId;
    const queue = yield* Queue;

    const scheduler =
      prepared.record.scheduledFor !== null && !prepared.record.sandbox
        ? yield* Effect.serviceOption(Scheduler)
        : Option.none();

    return yield* messages.createAndEnqueue(prepared.record, (messageId) => {
      if (prepared.record.sandbox) {
        return Effect.void;
      }

      if (prepared.record.scheduledFor !== null) {
        if (Option.isNone(scheduler)) {
          return Effect.die(
            new Error(
              "Scheduler service is required to schedule a Transactional Message"
            )
          );
        }

        return scheduler.value.schedule(
          new SendTransactionalMessage({
            messageId,
            organizationId,
            scheduledFor: prepared.record.scheduledFor,
          }),
          prepared.record.scheduledFor
        );
      }

      return queue.enqueue([
        new SendTransactionalMessage({ messageId, organizationId }),
      ]);
    });
  });

const resolveBatchResources = (
  items: SendTransactionalBatchPayload["messages"]
) =>
  Effect.gen(function* loadBatchResources() {
    const connections = yield* ProviderConnections;
    const templates = yield* Templates;

    const neededConnectionIds = new Set<ProviderConnectionId>();
    const neededTemplateIds = new Set<TemplateId>();
    let needsDefaultConnection = false;
    let requiresDefaultConnection = false;

    for (const item of items) {
      if (item.providerConnectionId === undefined) {
        needsDefaultConnection = true;

        if (item.sandbox !== true) {
          requiresDefaultConnection = true;
        }
      } else {
        neededConnectionIds.add(item.providerConnectionId);
      }

      if (item.templateId !== undefined) {
        neededTemplateIds.add(item.templateId);
      }
    }

    const defaultConnection = needsDefaultConnection
      ? yield* connections.defaultForTransactional.pipe(
          Effect.flatMap(
            Option.match({
              onNone: () =>
                requiresDefaultConnection
                  ? Effect.fail(new ProviderConnectionNotFound())
                  : Effect.succeed<ProviderConnection | null>(null),
              onSome: (found) =>
                Effect.succeed<ProviderConnection | null>(found),
            })
          )
        )
      : null;

    const connectionById = new Map<ProviderConnectionId, ProviderConnection>();

    for (const connectionId of neededConnectionIds) {
      connectionById.set(connectionId, yield* connections.get(connectionId));
    }

    const templateById = new Map<TemplateId, TemplateForTransactionalSend>();

    for (const templateId of neededTemplateIds) {
      templateById.set(
        templateId,
        yield* templates.getForTransactionalSend(templateId)
      );
    }

    return { connectionById, defaultConnection, templateById };
  });

const checkBatchSendingDomains = (fromEmails: ReadonlySet<string>) =>
  Effect.gen(function* verifyBatchDomains() {
    const checkedDomains = new Set<string>();

    for (const fromEmail of fromEmails) {
      const domain = fromEmail
        .slice(fromEmail.lastIndexOf("@") + 1)
        .toLowerCase();

      if (checkedDomains.has(domain)) {
        continue;
      }

      checkedDomains.add(domain);
      yield* requireReadySendingDomainCached(fromEmail);
    }
  });

const partitionBatchByExistingIdempotency = (
  messages: TransactionalMessages["Service"],
  items: SendTransactionalBatchPayload["messages"],
  now: DateTime.Utc
) =>
  Effect.gen(function* partitionBatch() {
    const existingByKey = new Map<string, TransactionalMessageAccepted>();
    const uniqueKeys = new Set<string>();

    for (const item of items) {
      if (item.idempotencyKey !== undefined) {
        uniqueKeys.add(item.idempotencyKey);
      }
    }

    if (uniqueKeys.size > 0) {
      if (
        Object.hasOwn(messages, "findByIdempotencyKeys") &&
        messages.findByIdempotencyKeys !== undefined
      ) {
        const found = yield* messages.findByIdempotencyKeys(
          [...uniqueKeys],
          now
        );

        for (const [key, accepted] of found) {
          existingByKey.set(key, accepted);
        }
      } else {
        for (const key of uniqueKeys) {
          const found = yield* messages.findByIdempotencyKey(key, now);

          if (Option.isSome(found)) {
            existingByKey.set(key, found.value);
          }
        }
      }
    }

    const pendingItems: {
      readonly index: number;
      readonly item: SendTransactionalBatchPayload["messages"][number];
    }[] = [];

    const results: (TransactionalMessageAccepted | undefined)[] = Array.from({
      length: items.length,
    });

    for (const [index, item] of items.entries()) {
      const existing =
        item.idempotencyKey === undefined
          ? undefined
          : existingByKey.get(item.idempotencyKey);

      if (existing === undefined) {
        pendingItems.push({ index, item });
      } else {
        results[index] = existing;
      }
    }

    return { pendingItems, results };
  });

const resolveBatchItemConnection = (
  item: SendTransactionalBatchPayload["messages"][number],
  defaultConnection: ProviderConnection | null,
  connectionById: ReadonlyMap<ProviderConnectionId, ProviderConnection>
) => {
  const connection =
    item.providerConnectionId === undefined
      ? defaultConnection
      : (connectionById.get(item.providerConnectionId) ?? null);

  if (
    connection === null &&
    (item.sandbox !== true || item.providerConnectionId !== undefined)
  ) {
    return Effect.fail(new ProviderConnectionNotFound());
  }

  return Effect.succeed(connection);
};

/**
 * Synchronously validates 1–100 Transactional Messages, persists all new items
 * in one Postgres transaction with per-item `idempotencyKey` support, and
 * enqueues immediate and scheduled jobs onto `send-transactional`.
 */
export const sendTransactionalBatchRequest = (
  input: SendTransactionalBatchPayload
) =>
  Effect.gen(function* acceptTransactionalBatch() {
    yield* requireOrganizationNotSuspended;

    const messages = yield* TransactionalMessages;

    if (messages.createBatchAndEnqueue === undefined) {
      return yield* Effect.die(
        new Error("TransactionalMessages.createBatchAndEnqueue is unavailable")
      );
    }

    const now = yield* DateTime.now;

    const { pendingItems, results } =
      yield* partitionBatchByExistingIdempotency(messages, input.messages, now);

    if (pendingItems.length === 0) {
      return new TransactionalBatchAccepted({
        messages: results.filter(
          (entry): entry is TransactionalMessageAccepted => entry !== undefined
        ),
      });
    }

    for (const { item } of pendingItems) {
      if (item.sendAt !== undefined) {
        yield* validateScheduleTimestamp(item.sendAt, now);
      }
    }

    let intendedNonSandboxRecipients = 0;

    for (const { item } of pendingItems) {
      if (item.sandbox !== true) {
        intendedNonSandboxRecipients += normalizeTransactionalRecipients(
          item.to,
          item.cc,
          item.bcc
        ).allRecipients.length;
      }
    }

    if (intendedNonSandboxRecipients > 0) {
      yield* requireSoftBufferVolumeAvailableFor(intendedNonSandboxRecipients);
    }

    const { connectionById, defaultConnection, templateById } =
      yield* resolveBatchResources(pendingItems.map(({ item }) => item));

    const acceptedAt = yield* DateTime.now;
    const records: NewTransactionalMessageRecord[] = [];
    const allRecipients = new Set<string>();
    const fromEmails = new Set<string>();

    for (const { item } of pendingItems) {
      const connection = yield* resolveBatchItemConnection(
        item,
        defaultConnection,
        connectionById
      );

      const template =
        item.templateId === undefined
          ? null
          : (templateById.get(item.templateId) ?? null);

      const prepared = yield* resolvePreparedRecord(
        item,
        connection,
        template,
        acceptedAt,
        item.idempotencyKey
      );

      records.push(prepared.record);

      if (!prepared.record.sandbox) {
        fromEmails.add(prepared.fromEmail);
      }

      for (const recipient of prepared.allRecipients) {
        allRecipients.add(recipient.toLowerCase());
      }
    }

    const suppression = yield* checkRecipientsSuppressed(messages, [
      ...allRecipients,
    ]);

    if (Option.isSome(suppression)) {
      return yield* new RecipientSuppressed({ reason: suppression.value });
    }

    yield* checkBatchSendingDomains(fromEmails);

    const organizationId = yield* currentOrganizationId;
    const queue = yield* Queue;

    const hasScheduled = records.some(
      (record) => record.scheduledFor !== null && !record.sandbox
    );

    const scheduler = hasScheduled
      ? yield* Effect.serviceOption(Scheduler)
      : Option.none();

    const createdAccepted = yield* messages.createBatchAndEnqueue(
      records,
      (immediateIds) =>
        immediateIds.length === 0
          ? Effect.void
          : queue.enqueue(
              immediateIds.map(
                (messageId) =>
                  new SendTransactionalMessage({ messageId, organizationId })
              )
            ),
      (scheduledEntries) => {
        if (scheduledEntries.length === 0) {
          return Effect.void;
        }

        if (Option.isNone(scheduler)) {
          return Effect.die(
            new Error(
              "Scheduler service is required to schedule Transactional Messages"
            )
          );
        }

        const jobs = scheduledEntries.map(({ id, scheduledFor }) => ({
          at: scheduledFor,
          message: new SendTransactionalMessage({
            messageId: id,
            organizationId,
            scheduledFor,
          }),
        }));

        if (scheduler.value.scheduleMany !== undefined) {
          return scheduler.value.scheduleMany(jobs);
        }

        return Effect.forEach(
          jobs,
          (entry) => scheduler.value.schedule(entry.message, entry.at),
          { discard: true }
        );
      }
    );

    for (const [offset, pending] of pendingItems.entries()) {
      const acceptedItem = createdAccepted[offset];

      if (acceptedItem !== undefined) {
        results[pending.index] = acceptedItem;
      }
    }

    return new TransactionalBatchAccepted({
      messages: results.filter(
        (entry): entry is TransactionalMessageAccepted => entry !== undefined
      ),
    });
  });

/**
 * Moves a `scheduled` Transactional Message to a new future UTC timestamp (up
 * to 30 days ahead), scheduling a new delayed job so the previous one becomes
 * a no-op (ADR 0017).
 */
export const rescheduleTransactionalMessage = (
  messageId: TransactionalMessageId,
  sendAt: DateTime.Utc
) =>
  Effect.gen(function* rescheduleTransactional() {
    yield* requireOrganizationNotSuspended;

    const now = yield* DateTime.now;

    yield* validateScheduleTimestamp(sendAt, now);

    const messages = yield* TransactionalMessages;

    if (messages.reschedule === undefined) {
      return yield* Effect.die(
        new Error("TransactionalMessages.reschedule is unavailable")
      );
    }

    const organizationId = yield* currentOrganizationId;
    const scheduler = yield* Scheduler;

    return yield* messages.reschedule(messageId, sendAt, now, (at) =>
      scheduler.schedule(
        new SendTransactionalMessage({
          messageId,
          organizationId,
          scheduledFor: at,
        }),
        at
      )
    );
  });

/**
 * Cancels a `scheduled` Transactional Message (`scheduled` → `cancelled`) so
 * its delayed queue job becomes a clean no-op. Idempotent on already-cancelled
 * messages.
 */
export const cancelTransactionalMessage = (messageId: TransactionalMessageId) =>
  Effect.gen(function* cancelTransactional() {
    const messages = yield* TransactionalMessages;

    if (messages.cancel === undefined) {
      return yield* Effect.die(
        new Error("TransactionalMessages.cancel is unavailable")
      );
    }

    const now = yield* DateTime.now;

    return yield* messages.cancel(messageId, now);
  });

const prepareReplayTransactional = (messageId: TransactionalMessageId) =>
  Effect.gen(function* loadAndValidateReplay() {
    yield* requireOrganizationNotSuspended;
    yield* requireSoftBufferVolumeAvailable;

    const messages = yield* TransactionalMessages;

    if (messages.loadForReplay === undefined) {
      return yield* Effect.die(
        new Error("TransactionalMessages.loadForReplay is unavailable")
      );
    }

    const source = yield* messages.loadForReplay(messageId);
    const connections = yield* ProviderConnections;

    const connection =
      source.providerConnectionId === null
        ? yield* connections.defaultForTransactional.pipe(
            Effect.flatMap(
              Option.match({
                onNone: () => Effect.fail(new ProviderConnectionNotFound()),
                onSome: Effect.succeed,
              })
            )
          )
        : yield* connections.get(source.providerConnectionId);

    const { allRecipients } = normalizeTransactionalRecipients(
      source.toEmail,
      source.ccEmails,
      source.bccEmails
    );

    const suppression = yield* checkRecipientsSuppressed(
      messages,
      allRecipients
    );

    if (Option.isSome(suppression)) {
      return yield* new RecipientSuppressed({ reason: suppression.value });
    }

    yield* requireReadySendingDomainCached(source.fromEmail);

    const organizationId = yield* currentOrganizationId;
    const queue = yield* Queue;
    const acceptedAt = yield* DateTime.now;

    const record = {
      attachmentMetadata: source.attachmentMetadata,
      attachments: source.attachments,
      bccEmails: source.bccEmails,
      bodyRetentionDays: source.bodyRetentionDays,
      ccEmails: source.ccEmails,
      customHeaders: source.customHeaders,
      fromEmail: source.fromEmail,
      fromName: source.fromName,
      html: source.html,
      idempotencyExpiresAt: null,
      idempotencyKey: null,
      now: acceptedAt,
      providerConnectionId: connection.id,
      replayedFromMessageId: source.id,
      replyTo: source.replyTo,
      sandbox: false,
      scheduledFor: null,
      subject: source.subject,
      templateId: source.templateId,
      text: source.text,
      toEmail: source.toEmail,
    } satisfies NewTransactionalMessageRecord;

    const enqueue = (newMessageId: TransactionalMessageId) =>
      queue.enqueue([
        new SendTransactionalMessage({
          messageId: newMessageId,
          organizationId,
        }),
      ]);

    return { enqueue, messages, record, sourceId: source.id };
  });

/**
 * Replays a `failed` Transactional Message whose body has not been redacted,
 * creating a new `trx_…` row linked via `replayedFromMessageId` and enqueueing
 * it on `send-transactional`.
 */
export const replayTransactionalMessage = (messageId: TransactionalMessageId) =>
  Effect.gen(function* replayTransactional() {
    const { enqueue, messages, record } =
      yield* prepareReplayTransactional(messageId);

    return yield* messages.createAndEnqueue(record, enqueue);
  });

/**
 * Replays a `failed` Transactional Message at most once from the Failed Jobs
 * queue, using an atomic `FOR UPDATE` check on the source message so already-
 * replayed or concurrent clicks fail with `FailedJobNotRetryable` (HTTP 409)
 * instead of sending duplicate emails.
 */
export const replayTransactionalMessageOnce = (
  messageId: TransactionalMessageId
) =>
  Effect.gen(function* replayTransactionalOnce() {
    const { enqueue, messages, record, sourceId } =
      yield* prepareReplayTransactional(messageId);

    if (messages.replayOnceAndEnqueue !== undefined) {
      return yield* messages.replayOnceAndEnqueue(sourceId, record, enqueue);
    }

    return yield* messages
      .createAndEnqueue(record, enqueue)
      .pipe(Effect.mapError((error) => error));
  });
