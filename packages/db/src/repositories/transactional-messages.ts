import {
  CredentialCipher,
  currentOrganizationId,
  TransactionalMessages,
} from "@repo/core";
import type {
  NewTransactionalMessageRecord,
  QueuedTransactionalMessage,
  QueuedTransactionalMessageMetadata,
  RejectedRecipient,
  ReplayableTransactionalMessage,
  SyncBounceKind,
  TransactionalClaimResult,
  TransactionalClaimWithPayloadResult,
} from "@repo/core";
import type {
  OrganizationId,
  TemplateId,
  TransactionalMessageId,
  TransactionalMessageStatus,
} from "@repo/domain";
import {
  FailedJobNotRetryable,
  newTransactionalMessageId,
  normalizeSenderName,
  OrganizationSuspended,
  ProviderConnectionIdSchema,
  ProviderConnectionNotFound,
  RecipientSuppressed,
  StoredTransactionalAttachment,
  TemplateIdSchema,
  TemplateNotFound,
  TransactionalAttachmentMetadata,
  TransactionalBodyRedacted,
  TransactionalCustomHeaders,
  TransactionalMessage,
  TransactionalMessageAccepted,
  TransactionalMessageIdSchema,
  TransactionalMessageNotFailed,
  TransactionalMessageNotFound,
  TransactionalMessageNotScheduled,
  TransactionalMessagePage,
  TransactionalMessageStatusSchema,
  TransactionalSuppressionReasonSchema,
} from "@repo/domain";
import { and, eq, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { compareAscii } from "../helpers/compare-ascii.ts";
import { escapeLikePattern } from "../helpers/like-pattern.ts";
import { newestFirstPage } from "../helpers/newest-first-page.ts";
import {
  computeSuppressionEmailHashes,
  getOrCreateOrganizationSuppressionHashKey,
  getOrganizationSuppressionHashKeyIfPresent,
} from "../helpers/suppression-hash.ts";
import { suppressAddressesForFeedbackBatch } from "../helpers/suppression-rules.ts";
import { transactionalMessages } from "../schema.ts";

const PRUNE_BATCH_SIZE = 5000;

const MAX_PRUNE_CHUNKS_PER_RUN = 200;

const decodeAccepted = Schema.decodeUnknownEffect(TransactionalMessageAccepted);

const decodeMessage = Schema.decodeUnknownEffect(TransactionalMessage);

const decodePage = Schema.decodeUnknownEffect(TransactionalMessagePage);

const decodeStatus = Schema.decodeUnknownEffect(
  TransactionalMessageStatusSchema
);

const decodeBlockingSuppressionReason = Schema.decodeUnknownEffect(
  TransactionalSuppressionReasonSchema
);

const decodeCustomHeaders = Schema.decodeUnknownEffect(
  TransactionalCustomHeaders
);

const decodeAttachmentMetadata = Schema.decodeUnknownEffect(
  Schema.Array(TransactionalAttachmentMetadata)
);

const decodeStoredAttachments = Schema.decodeUnknownEffect(
  Schema.NullOr(Schema.Array(StoredTransactionalAttachment))
);

const sqlTextArray = (values: readonly string[]) =>
  values.length === 0
    ? sql`'{}'::text[]`
    : sql`array[${sql.join(
        values.map((value) => sql`${value}`),
        sql`, `
      )}]::text[]`;

const toNullableUtc = (value: Date | null) =>
  value === null ? null : DateTime.fromDateUnsafe(value);

const searchPredicate = (search: string | undefined) => {
  if (search === undefined) {
    return;
  }

  const pattern = `%${escapeLikePattern(search)}%`;

  return sql`(lower(${transactionalMessages.toEmail}) like lower(${pattern}) escape '\\' or lower(${transactionalMessages.subject}) like lower(${pattern}) escape '\\' or lower(${transactionalMessages.id}) like lower(${pattern}) escape '\\')`;
};

const statusPredicate = (status: TransactionalMessageStatus | undefined) =>
  status === undefined ? undefined : eq(transactionalMessages.status, status);

const templatePredicate = (templateId: TemplateId | undefined) =>
  templateId === undefined
    ? undefined
    : eq(transactionalMessages.templateId, templateId);

const transactionalMetadataColumns = {
  attachmentMetadata: transactionalMessages.attachmentMetadata,
  bccEmails: transactionalMessages.bccEmails,
  bodyRedactedAt: transactionalMessages.bodyRedactedAt,
  bodyRetentionDays: transactionalMessages.bodyRetentionDays,
  cancelledAt: transactionalMessages.cancelledAt,
  ccEmails: transactionalMessages.ccEmails,
  complainedAt: transactionalMessages.complainedAt,
  createdAt: transactionalMessages.createdAt,
  customHeaders: transactionalMessages.customHeaders,
  failedAt: transactionalMessages.failedAt,
  failureDetail: transactionalMessages.failureDetail,
  failureReason: transactionalMessages.failureReason,
  fromEmail: transactionalMessages.fromEmail,
  fromName: transactionalMessages.fromName,
  hardBouncedAt: transactionalMessages.hardBouncedAt,
  id: transactionalMessages.id,
  providerConnectionId: transactionalMessages.providerConnectionId,
  providerMessageId: transactionalMessages.providerMessageId,
  replayedFromMessageId: transactionalMessages.replayedFromMessageId,
  replyTo: transactionalMessages.replyTo,
  sandbox: transactionalMessages.sandbox,
  scheduledFor: transactionalMessages.scheduledFor,
  sentAt: transactionalMessages.sentAt,
  softBouncedAt: transactionalMessages.softBouncedAt,
  status: transactionalMessages.status,
  subject: transactionalMessages.subject,
  templateId: transactionalMessages.templateId,
  toEmail: transactionalMessages.toEmail,
  updatedAt: transactionalMessages.updatedAt,
};

type TransactionalRow = typeof transactionalMessages.$inferSelect;

type TransactionalMetadataRow = Pick<
  TransactionalRow,
  keyof typeof transactionalMetadataColumns
>;

const inOrganization = (
  organization: OrganizationId,
  id: TransactionalMessageId
) =>
  and(
    eq(transactionalMessages.organizationId, organization),
    eq(transactionalMessages.id, id)
  );

const toMessageFields = (row: TransactionalMetadataRow) => ({
  attachments: row.attachmentMetadata,
  bcc: row.bccEmails,
  bodyRedactedAt: toNullableUtc(row.bodyRedactedAt),
  bodyRetentionDays: row.bodyRetentionDays,
  cancelledAt: toNullableUtc(row.cancelledAt),
  cc: row.ccEmails,
  complainedAt: toNullableUtc(row.complainedAt),
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  failedAt: toNullableUtc(row.failedAt),
  failureDetail: row.failureDetail,
  failureReason: row.failureReason,
  from: {
    email: row.fromEmail,
    name: normalizeSenderName(row.fromName),
  },
  hardBouncedAt: toNullableUtc(row.hardBouncedAt),
  headers: row.customHeaders,
  id: row.id,
  providerConnectionId: row.providerConnectionId,
  providerMessageId: row.providerMessageId,
  replayedFromMessageId: row.replayedFromMessageId,
  replyTo: row.replyTo,
  sandbox: row.sandbox,
  scheduledFor: toNullableUtc(row.scheduledFor),
  sentAt: toNullableUtc(row.sentAt),
  softBouncedAt: toNullableUtc(row.softBouncedAt),
  status: row.status,
  subject: row.subject,
  templateId: row.templateId,
  to: row.toEmail,
  updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
});

const toDomainMessage = (row: TransactionalMetadataRow) =>
  decodeMessage(toMessageFields(row)).pipe(Effect.orDie);

const toAcceptedFields = (row: {
  readonly id: string;
  readonly sandbox: boolean;
  readonly scheduled_for: Date | null;
  readonly status: string;
}) => ({
  id: row.id,
  sandbox: row.sandbox,
  scheduledFor: toNullableUtc(row.scheduled_for),
  status: row.status,
});

const toQueuedMessage = (row: TransactionalRow) =>
  Effect.gen(function* decodeQueued() {
    const status = yield* decodeStatus(row.status);
    const customHeaders = yield* decodeCustomHeaders(row.customHeaders);
    const attachments = yield* decodeStoredAttachments(row.attachments);

    return {
      attachments,
      bccEmails: row.bccEmails,
      ccEmails: row.ccEmails,
      claimedAt: toNullableUtc(row.claimedAt),
      customHeaders,
      fromEmail: row.fromEmail,
      fromName: normalizeSenderName(row.fromName),
      html: row.html ?? "",
      id: TransactionalMessageIdSchema.make(row.id),
      providerConnectionId:
        row.providerConnectionId === null
          ? null
          : ProviderConnectionIdSchema.make(row.providerConnectionId),
      replyTo: row.replyTo,
      sandbox: row.sandbox,
      scheduledFor: toNullableUtc(row.scheduledFor),
      status,
      subject: row.subject,
      text: row.text ?? "",
      toEmail: row.toEmail,
    } satisfies QueuedTransactionalMessage;
  }).pipe(Effect.orDie);

const decodeClaimedPayload = (
  outcome: TransactionalClaimResult,
  includePayload: boolean,
  row:
    | {
        readonly attachments: unknown;
        readonly bcc_emails: readonly string[] | null;
        readonly cc_emails: readonly string[] | null;
        readonly claimed_at: Date | null;
        readonly custom_headers: unknown;
        readonly from_email: string | null;
        readonly from_name: string | null;
        readonly html: string | null;
        readonly id: string | null;
        readonly outcome: TransactionalClaimResult;
        readonly provider_connection_id: string | null;
        readonly reply_to: string | null;
        readonly sandbox: boolean | null;
        readonly scheduled_for: Date | null;
        readonly status: string | null;
        readonly subject: string | null;
        readonly text: string | null;
        readonly to_email: string | null;
      }
    | undefined
) =>
  Effect.gen(function* decodeClaimedRow() {
    if (!includePayload || outcome !== "claimed" || row === undefined) {
      return { outcome } satisfies TransactionalClaimWithPayloadResult;
    }

    const {
      from_email,
      html,
      id,
      status: rawStatus,
      subject,
      text,
      to_email,
    } = row;

    if (
      id === null ||
      rawStatus === null ||
      from_email === null ||
      subject === null ||
      to_email === null ||
      html === null ||
      text === null
    ) {
      return { outcome } satisfies TransactionalClaimWithPayloadResult;
    }

    const status = yield* decodeStatus(rawStatus);

    const customHeaders = yield* decodeCustomHeaders(row.custom_headers ?? {});

    const attachments = yield* decodeStoredAttachments(row.attachments);

    return {
      message: {
        attachments,
        bccEmails: row.bcc_emails ?? [],
        ccEmails: row.cc_emails ?? [],
        claimedAt: toNullableUtc(row.claimed_at),
        customHeaders,
        fromEmail: from_email,
        fromName: normalizeSenderName(row.from_name),
        html,
        id: TransactionalMessageIdSchema.make(id),
        providerConnectionId:
          row.provider_connection_id === null
            ? null
            : ProviderConnectionIdSchema.make(row.provider_connection_id),
        replyTo: row.reply_to,
        sandbox: row.sandbox === true,
        scheduledFor: toNullableUtc(row.scheduled_for),
        status,
        subject,
        text,
        toEmail: to_email,
      },
      outcome,
    } satisfies TransactionalClaimWithPayloadResult;
  });

const prepareTransactionalInsertValues = (
  record: NewTransactionalMessageRecord,
  orgRetentionDays: number
) => {
  const nowDate = DateTime.toDateUtc(record.now);
  const scheduledFor = record.scheduledFor ?? null;
  const sandbox = record.sandbox === true;
  const effectiveRetentionDays = record.bodyRetentionDays ?? orgRetentionDays;

  let status: TransactionalMessageStatus = "queued";

  if (sandbox) {
    status = "sandbox";
  } else if (scheduledFor !== null) {
    status = "scheduled";
  }

  const redactImmediately = sandbox && effectiveRetentionDays === 0;

  return {
    attachmentMetadataJson: JSON.stringify(record.attachmentMetadata ?? []),
    bccEmails: record.bccEmails ?? [],
    bodyRedactAfter:
      sandbox && effectiveRetentionDays > 0
        ? DateTime.toDateUtc(
            DateTime.add(record.now, { days: effectiveRetentionDays })
          )
        : null,
    bodyRedactedAt: redactImmediately ? nowDate : null,
    ccEmails: record.ccEmails ?? [],
    customHeadersJson: JSON.stringify(record.customHeaders ?? {}),
    effectiveRetentionDays,
    expiresAt:
      record.idempotencyExpiresAt === null
        ? null
        : DateTime.toDateUtc(record.idempotencyExpiresAt),
    nowDate,
    sandbox,
    scheduledForDate:
      scheduledFor === null ? null : DateTime.toDateUtc(scheduledFor),
    status,
    storedAttachmentsJson:
      redactImmediately ||
      record.attachments === undefined ||
      record.attachments === null
        ? null
        : JSON.stringify(record.attachments),
    storedHtml: redactImmediately ? null : record.html,
    storedText: redactImmediately ? null : record.text,
  };
};

const toBouncedEntries = (
  rejectedRecipients: readonly RejectedRecipient[] | undefined
) => {
  const entries: {
    readonly email: string;
    readonly kind: SyncBounceKind;
  }[] = [];

  for (const item of rejectedRecipients ?? []) {
    if (item.bounceKind !== null) {
      entries.push({ email: item.email, kind: item.bounceKind });
    }
  }

  return entries;
};

const upsertTransactionalRecipientBounces = (
  db: Database["Service"],
  organization: OrganizationId,
  messageId: TransactionalMessageId,
  atDate: Date,
  entries: readonly {
    readonly email: string;
    readonly kind: SyncBounceKind;
  }[]
) => {
  if (entries.length === 0) {
    return Effect.void;
  }

  const byLower = new Map<string, SyncBounceKind>();

  for (const entry of entries) {
    const lower = entry.email.toLowerCase();
    const existing = byLower.get(lower);

    if (existing === undefined || entry.kind === "hard-bounce") {
      byLower.set(lower, entry.kind);
    }
  }

  const rows = [...byLower.entries()]
    .toSorted(([a], [b]) => compareAscii(a, b))
    .map(([emailLower, kind]) => ({
      email_lower: emailLower,
      set_hard: kind === "hard-bounce",
      set_soft: kind === "soft-bounce",
    }));

  return db.execute(sql`
    insert into transactional_recipient_feedback (
      organization_id,
      message_id,
      email_lower,
      hard_bounced_at,
      soft_bounced_at
    )
    select
      ${organization},
      ${messageId},
      u.email_lower,
      case when u.set_hard then ${atDate}::timestamptz else null end,
      case when u.set_soft then ${atDate}::timestamptz else null end
    from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as u(
      email_lower text,
      set_hard boolean,
      set_soft boolean
    )
    order by u.email_lower asc
    on conflict (organization_id, message_id, email_lower) do update
      set
        hard_bounced_at = case
          when excluded.hard_bounced_at is not null
            then coalesce(transactional_recipient_feedback.hard_bounced_at, excluded.hard_bounced_at)
          else transactional_recipient_feedback.hard_bounced_at
        end,
        soft_bounced_at = case
          when excluded.soft_bounced_at is not null
            then coalesce(transactional_recipient_feedback.soft_bounced_at, excluded.soft_bounced_at)
          else transactional_recipient_feedback.soft_bounced_at
        end
  `);
};

/**
 * Transactional Messages in Postgres (ADR 0025). Every tenant query is scoped
 * to `CurrentOrganization`. A failed query is a defect.
 */
export const TransactionalMessagesLive = Layer.effect(
  TransactionalMessages,
  Effect.gen(function* transactionalMessagesRepository() {
    const db = yield* Database;
    const cipher = yield* CredentialCipher;
    const random = yield* SecureRandom.SecureRandom;

    const suppressionHashesForEmails = (
      organization: OrganizationId,
      loweredEmails: readonly string[]
    ) =>
      Effect.gen(function* computeRecipientHashes() {
        if (loweredEmails.length === 0) {
          return [] as const;
        }

        const orgKey = yield* getOrganizationSuppressionHashKeyIfPresent(
          db,
          cipher,
          organization
        );

        if (orgKey === null) {
          return [] as const;
        }

        return computeSuppressionEmailHashes(orgKey, loweredEmails);
      });

    const findBlockingSuppressionInOrg = (
      organization: OrganizationId,
      emails: readonly string[]
    ) =>
      Effect.gen(function* queryBlockingSuppression() {
        if (emails.length === 0) {
          return Option.none();
        }

        const lowered = [
          ...new Set(emails.map((email) => email.toLowerCase())),
        ];

        const hashes = yield* suppressionHashesForEmails(organization, lowered);

        const hashClause =
          hashes.length === 0
            ? sql`false`
            : sql`(email_hash is not null and email_hash = any(${sqlTextArray(hashes)}))`;

        const { rows } = yield* db.execute<{ readonly reason: string }>(sql`
          select reason
          from suppressions
          where organization_id = ${organization}
            and (lower(email) = any(${sqlTextArray(lowered)}) or ${hashClause})
            and reason in ('hard-bounce', 'soft-bounce', 'complaint')
          limit 1
        `);

        const [row] = rows;

        if (row === undefined) {
          return Option.none();
        }

        return Option.some(
          yield* decodeBlockingSuppressionReason(row.reason).pipe(Effect.orDie)
        );
      });

    const insertSingleRecord = (
      organization: OrganizationId,
      orgRetentionDays: number,
      record: NewTransactionalMessageRecord
    ) =>
      Effect.gen(function* insertRow() {
        const prepared = prepareTransactionalInsertValues(
          record,
          orgRetentionDays
        );

        if (record.idempotencyKey !== null) {
          yield* db
            .execute(sql`
              update transactional_messages
              set idempotency_key = null,
                  idempotency_expires_at = null,
                  updated_at = ${prepared.nowDate}
              where organization_id = ${organization}
                and idempotency_key = ${record.idempotencyKey}
                and idempotency_expires_at <= ${prepared.nowDate}
            `)
            .pipe(Effect.orDie);
        }

        const id = yield* newTransactionalMessageId.pipe(
          Effect.provideService(SecureRandom.SecureRandom, random)
        );

        for (let attempt = 0; attempt < 2; attempt += 1) {
          const { rows: insertedRows } = yield* db
            .execute<{
              readonly id: string;
              readonly sandbox: boolean;
              readonly scheduled_for: Date | null;
              readonly status: string;
            }>(sql`
              insert into transactional_messages (
                id,
                organization_id,
                to_email,
                cc_emails,
                bcc_emails,
                from_name,
                from_email,
                reply_to,
                subject,
                html,
                text,
                custom_headers,
                attachments,
                attachment_metadata,
                template_id,
                provider_connection_id,
                replayed_from_message_id,
                status,
                sandbox,
                scheduled_for,
                body_retention_days,
                body_redact_after,
                body_redacted_at,
                idempotency_key,
                idempotency_expires_at
              )
              values (
                ${id},
                ${organization},
                ${record.toEmail},
                ${sqlTextArray(prepared.ccEmails)},
                ${sqlTextArray(prepared.bccEmails)},
                ${record.fromName},
                ${record.fromEmail},
                ${record.replyTo},
                ${record.subject},
                ${prepared.storedHtml},
                ${prepared.storedText},
                ${prepared.customHeadersJson}::jsonb,
                ${prepared.storedAttachmentsJson}::jsonb,
                ${prepared.attachmentMetadataJson}::jsonb,
                ${record.templateId},
                ${record.providerConnectionId},
                ${record.replayedFromMessageId ?? null},
                ${prepared.status},
                ${prepared.sandbox},
                ${prepared.scheduledForDate},
                ${prepared.effectiveRetentionDays},
                ${prepared.bodyRedactAfter},
                ${prepared.bodyRedactedAt},
                ${record.idempotencyKey},
                ${prepared.expiresAt}
              )
              on conflict (organization_id, idempotency_key)
                where idempotency_key is not null
                do nothing
              returning id, status, sandbox, scheduled_for
            `)
            .pipe(Effect.orDie);

          const [inserted] = insertedRows;

          if (inserted !== undefined) {
            return {
              accepted: yield* decodeAccepted(toAcceptedFields(inserted)).pipe(
                Effect.orDie
              ),
              created: true,
            };
          }

          if (record.idempotencyKey === null) {
            return yield* Effect.die(
              new Error("Inserting a Transactional Message returned no row")
            );
          }

          const { rows: existingRows } = yield* db
            .execute<{
              readonly id: string;
              readonly sandbox: boolean;
              readonly scheduled_for: Date | null;
              readonly status: string;
            }>(sql`
              select id, status, sandbox, scheduled_for
              from transactional_messages
              where organization_id = ${organization}
                and idempotency_key = ${record.idempotencyKey}
              limit 1
            `)
            .pipe(Effect.orDie);

          const [existing] = existingRows;

          if (existing !== undefined) {
            return {
              accepted: yield* decodeAccepted(toAcceptedFields(existing)).pipe(
                Effect.orDie
              ),
              created: false,
            };
          }
        }

        return yield* Effect.die(
          new Error(
            "Idempotent Transactional Message lookup returned no row after conflict"
          )
        );
      });

    const executeClaim = (
      id: TransactionalMessageId,
      now: DateTime.Utc,
      staleBefore: DateTime.Utc,
      options?: {
        readonly expectedScheduledFor?: DateTime.Utc | undefined;
        readonly includePayload?: boolean | undefined;
        readonly onlyIfSending?: boolean | undefined;
      }
    ) =>
      Effect.gen(function* claimTransactionalMessage() {
        const organization = yield* currentOrganizationId;
        const nowIso = DateTime.formatIso(now);
        const staleIso = DateTime.formatIso(staleBefore);

        const expectedScheduledIso =
          options?.expectedScheduledFor === undefined
            ? null
            : DateTime.formatIso(options.expectedScheduledFor);

        const onlyIfSending = options?.onlyIfSending === true;
        const includePayload = options?.includePayload === true;

        const [claimRecipients] = yield* db
          .select({
            bccEmails: transactionalMessages.bccEmails,
            ccEmails: transactionalMessages.ccEmails,
            toEmail: transactionalMessages.toEmail,
          })
          .from(transactionalMessages)
          .where(inOrganization(organization, id))
          .pipe(Effect.orDie);

        const claimHashes =
          claimRecipients === undefined
            ? ([] as const)
            : yield* suppressionHashesForEmails(organization, [
                claimRecipients.toEmail.toLowerCase(),
                ...claimRecipients.ccEmails.map((email) => email.toLowerCase()),
                ...claimRecipients.bccEmails.map((email) =>
                  email.toLowerCase()
                ),
              ]);

        const claimHashClause =
          claimHashes.length === 0
            ? sql`false`
            : sql`(s.email_hash is not null and s.email_hash = any(${sqlTextArray(claimHashes)}))`;

        // WARNING: `target` locks the row `for no key update` so concurrent deliveries serialize and EvalPlanQual re-evaluates the committed status, collapsing status, schedule-timestamp, org, and suppression checks (across to/cc/bcc) into one atomic statement while applying 0-day immediate redaction or scheduling retention redaction on terminal failure.
        const { rows } = yield* db.execute<{
          readonly attachments: unknown;
          readonly bcc_emails: readonly string[] | null;
          readonly cc_emails: readonly string[] | null;
          readonly claimed_at: Date | null;
          readonly custom_headers: unknown;
          readonly from_email: string | null;
          readonly from_name: string | null;
          readonly html: string | null;
          readonly id: string | null;
          readonly outcome: TransactionalClaimResult;
          readonly provider_connection_id: string | null;
          readonly reply_to: string | null;
          readonly sandbox: boolean | null;
          readonly scheduled_for: Date | null;
          readonly status: string | null;
          readonly subject: string | null;
          readonly text: string | null;
          readonly to_email: string | null;
        }>(sql`
          with target as (
            select
              tm.id,
              tm.status,
              tm.claimed_at,
              tm.scheduled_for,
              tm.to_email,
              tm.cc_emails,
              tm.bcc_emails
            from transactional_messages tm
            where tm.organization_id = ${organization}
              and tm.id = ${id}
            for no key update of tm
          ),
          checks as (
            select
              t.id,
              t.status,
              t.claimed_at,
              t.scheduled_for,
              exists (
                select 1 from organizations o where o.id = ${organization}
              ) as org_exists,
              (
                select o.suspended_at
                from organizations o
                where o.id = ${organization}
              ) as suspended_at,
              (
                select s.reason
                from suppressions s
                where s.organization_id = ${organization}
                  and (
                    lower(s.email) = any(
                      select lower(addr)
                      from unnest(array_prepend(t.to_email, t.cc_emails || t.bcc_emails)) as addr
                    )
                    or ${claimHashClause}
                  )
                  and s.reason in ('hard-bounce', 'soft-bounce', 'complaint')
                limit 1
              ) as suppression_reason
            from target t
          ),
          decision as (
            select
              c.id,
              case
                when c.status in ('sent', 'failed', 'cancelled', 'sandbox') then 'settled'
                when c.status = 'scheduled' and (${expectedScheduledIso}::timestamptz is null or c.scheduled_for is distinct from ${expectedScheduledIso}::timestamptz) then 'settled'
                when c.status = 'queued' and ${expectedScheduledIso}::timestamptz is not null and c.scheduled_for is distinct from ${expectedScheduledIso}::timestamptz then 'settled'
                when c.status = 'sending' and c.claimed_at is not null and c.claimed_at < ${staleIso}::timestamptz then 'stale_failed'
                when c.status = 'sending' then 'still_sending'
                when ${onlyIfSending}::boolean then 'queued'
                when (not c.org_exists) or c.suspended_at is not null then 'suspended'
                when c.suppression_reason is not null then 'suppressed'
                else 'claimed'
              end as outcome,
              c.suppression_reason
            from checks c
          ),
          applied as (
            update transactional_messages tm
            set
              attachments = case
                when d.outcome in ('stale_failed', 'suspended', 'suppressed') and tm.body_retention_days = 0 then null
                else tm.attachments
              end,
              body_redact_after = case
                when d.outcome in ('stale_failed', 'suspended', 'suppressed') and tm.body_retention_days > 0 then ${nowIso}::timestamptz + make_interval(days => tm.body_retention_days)
                when d.outcome in ('stale_failed', 'suspended', 'suppressed') and tm.body_retention_days = 0 then null
                else tm.body_redact_after
              end,
              body_redacted_at = case
                when d.outcome in ('stale_failed', 'suspended', 'suppressed') and tm.body_retention_days = 0 then ${nowIso}::timestamptz
                else tm.body_redacted_at
              end,
              claimed_at = case
                when d.outcome = 'claimed' then ${nowIso}::timestamptz
                else null
              end,
              failed_at = case
                when d.outcome in ('stale_failed', 'suspended', 'suppressed') then ${nowIso}::timestamptz
                else tm.failed_at
              end,
              failure_detail = case
                when d.outcome = 'stale_failed' then 'The previous delivery attempt stopped before the provider answered.'
                when d.outcome = 'suspended' then 'The organization is suspended.'
                when d.outcome = 'suppressed' then 'The recipient address is suppressed (' || d.suppression_reason || ').'
                else tm.failure_detail
              end,
              failure_reason = case
                when d.outcome = 'stale_failed' then 'failed'
                when d.outcome in ('suspended', 'suppressed') then 'blocked'
                else tm.failure_reason
              end,
              html = case
                when d.outcome in ('stale_failed', 'suspended', 'suppressed') and tm.body_retention_days = 0 then null
                else tm.html
              end,
              status = case
                when d.outcome = 'claimed' then 'sending'
                when d.outcome in ('stale_failed', 'suspended', 'suppressed') then 'failed'
                else tm.status
              end,
              text = case
                when d.outcome in ('stale_failed', 'suspended', 'suppressed') and tm.body_retention_days = 0 then null
                else tm.text
              end,
              updated_at = ${nowIso}::timestamptz
            from decision d
            where tm.organization_id = ${organization}
              and tm.id = d.id
              and d.outcome in ('claimed', 'stale_failed', 'suspended', 'suppressed')
            returning
              d.outcome,
              tm.id,
              tm.status,
              tm.sandbox,
              tm.scheduled_for,
              tm.claimed_at,
              tm.from_email,
              tm.from_name,
              tm.reply_to,
              tm.subject,
              tm.to_email,
              tm.cc_emails,
              tm.bcc_emails,
              tm.provider_connection_id,
              case when ${includePayload}::boolean and d.outcome = 'claimed' then tm.html else null end as html,
              case when ${includePayload}::boolean and d.outcome = 'claimed' then tm.text else null end as text,
              case when ${includePayload}::boolean and d.outcome = 'claimed' then tm.custom_headers else null end as custom_headers,
              case when ${includePayload}::boolean and d.outcome = 'claimed' then tm.attachments else null end as attachments
          )
          select
            coalesce(
              (select outcome from applied),
              (select outcome from decision),
              'settled'
            ) as outcome,
            (select id from applied) as id,
            (select status from applied) as status,
            (select sandbox from applied) as sandbox,
            (select scheduled_for from applied) as scheduled_for,
            (select claimed_at from applied) as claimed_at,
            (select from_email from applied) as from_email,
            (select from_name from applied) as from_name,
            (select reply_to from applied) as reply_to,
            (select subject from applied) as subject,
            (select to_email from applied) as to_email,
            (select cc_emails from applied) as cc_emails,
            (select bcc_emails from applied) as bcc_emails,
            (select provider_connection_id from applied) as provider_connection_id,
            (select html from applied) as html,
            (select text from applied) as text,
            (select custom_headers from applied) as custom_headers,
            (select attachments from applied) as attachments
        `);

        const [row] = rows;

        const outcome =
          row?.outcome ?? ("settled" satisfies TransactionalClaimResult);

        return yield* decodeClaimedPayload(outcome, includePayload, row);
      }).pipe(Effect.orDie);

    return {
      cancel: (id, now) =>
        db
          .transaction(() =>
            Effect.gen(function* cancelScheduledTransactional() {
              const organization = yield* currentOrganizationId;
              const nowDate = DateTime.toDateUtc(now);

              const [locked] = yield* db
                .select(transactionalMetadataColumns)
                .from(transactionalMessages)
                .where(inOrganization(organization, id))
                .for("no key update")
                .pipe(Effect.orDie);

              if (locked === undefined) {
                return yield* new TransactionalMessageNotFound();
              }

              if (locked.status === "cancelled") {
                return yield* toDomainMessage(locked);
              }

              if (locked.status !== "scheduled") {
                return yield* new TransactionalMessageNotScheduled();
              }

              const redactImmediately = locked.bodyRetentionDays === 0;

              const bodyRedactAfter = redactImmediately
                ? null
                : DateTime.toDateUtc(
                    DateTime.add(now, { days: locked.bodyRetentionDays })
                  );

              const [updated] = yield* db
                .update(transactionalMessages)
                .set({
                  ...(redactImmediately
                    ? {
                        attachments: null,
                        bodyRedactAfter: null,
                        bodyRedactedAt: nowDate,
                        html: null,
                        text: null,
                      }
                    : { bodyRedactAfter }),
                  cancelledAt: nowDate,
                  status: "cancelled",
                  updatedAt: nowDate,
                })
                .where(inOrganization(organization, id))
                .returning(transactionalMetadataColumns)
                .pipe(Effect.orDie);

              if (updated === undefined) {
                return yield* new TransactionalMessageNotFound();
              }

              return yield* toDomainMessage(updated);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      claim: (id, now, staleBefore, options) =>
        executeClaim(id, now, staleBefore, {
          expectedScheduledFor: options?.expectedScheduledFor,
          includePayload: false,
          onlyIfSending: options?.onlyIfSending,
        }).pipe(Effect.map((result) => result.outcome)),

      claimWithPayload: (id, now, staleBefore, options) =>
        executeClaim(id, now, staleBefore, {
          expectedScheduledFor: options?.expectedScheduledFor,
          includePayload: true,
          onlyIfSending: options?.onlyIfSending,
        }),

      createAndEnqueue: (record, enqueue) =>
        db
          .transaction(() =>
            Effect.gen(function* insertAndEnqueueTransactional() {
              const organization = yield* currentOrganizationId;

              const allRecipients = [
                record.toEmail,
                ...(record.ccEmails ?? []),
                ...(record.bccEmails ?? []),
              ];

              const loweredRecipients = [
                ...new Set(allRecipients.map((addr) => addr.toLowerCase())),
              ];

              // WARNING: locks organizations -> provider_connections -> templates in deterministic order with `for key share` while checking suppressions across to/cc/bcc in one round-trip.
              const guardHashes = yield* suppressionHashesForEmails(
                organization,
                loweredRecipients
              );

              const guardHashClause =
                guardHashes.length === 0
                  ? sql`false`
                  : sql`(s.email_hash is not null and s.email_hash = any(${sqlTextArray(guardHashes)}))`;

              const { rows: guardRows } = yield* db
                .execute<{
                  readonly has_connection: boolean;
                  readonly has_template: boolean;
                  readonly suspended_at: Date | null;
                  readonly suppression_reason: string | null;
                  readonly transactional_body_retention_days: number | null;
                }>(sql`
                  with locked_org as materialized (
                    select suspended_at, transactional_body_retention_days
                    from organizations
                    where id = ${organization}
                    for key share
                  ),
                  locked_connection as materialized (
                    select id
                    from provider_connections
                    where organization_id = ${organization}
                      and id = ${record.providerConnectionId}
                    for key share
                  ),
                  locked_template as materialized (
                    select id
                    from templates
                    where organization_id = ${organization}
                      and id = ${record.templateId}
                    for key share
                  )
                  select
                    (select suspended_at from locked_org limit 1) as suspended_at,
                    (select transactional_body_retention_days from locked_org limit 1) as transactional_body_retention_days,
                    (
                      select s.reason
                      from suppressions s
                      where s.organization_id = ${organization}
                        and (lower(s.email) = any(${sqlTextArray(loweredRecipients)}) or ${guardHashClause})
                        and s.reason in ('hard-bounce', 'soft-bounce', 'complaint')
                      limit 1
                    ) as suppression_reason,
                    case
                      when ${record.providerConnectionId}::text is null then true
                      else exists (select 1 from locked_connection)
                    end as has_connection,
                    case
                      when ${record.templateId}::text is null then true
                      else exists (select 1 from locked_template)
                    end as has_template
                `)
                .pipe(Effect.orDie);

              const [guard] = guardRows;

              if (guard !== undefined && guard.suspended_at !== null) {
                return yield* new OrganizationSuspended();
              }

              if (guard !== undefined && guard.suppression_reason !== null) {
                return yield* new RecipientSuppressed({
                  reason: yield* decodeBlockingSuppressionReason(
                    guard.suppression_reason
                  ).pipe(Effect.orDie),
                });
              }

              if (
                guard === undefined ||
                (record.providerConnectionId === null &&
                  record.sandbox !== true) ||
                !guard.has_connection
              ) {
                return yield* new ProviderConnectionNotFound();
              }

              if (record.templateId !== null && !guard.has_template) {
                return yield* new TemplateNotFound();
              }

              const orgRetentionDays =
                guard.transactional_body_retention_days ?? 30;

              const { accepted, created } = yield* insertSingleRecord(
                organization,
                orgRetentionDays,
                record
              );

              if (created && record.sandbox !== true) {
                yield* enqueue(accepted.id);
              }

              return accepted;
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      replayOnceAndEnqueue: (sourceMessageId, record, enqueue) =>
        db
          .transaction(() =>
            Effect.gen(function* insertReplayOnceTransactional() {
              const organization = yield* currentOrganizationId;

              const allRecipients = [
                record.toEmail,
                ...(record.ccEmails ?? []),
                ...(record.bccEmails ?? []),
              ];

              const loweredRecipients = [
                ...new Set(allRecipients.map((addr) => addr.toLowerCase())),
              ];

              // WARNING: locks organizations -> provider_connections -> templates -> source transactional_messages row `for update` so concurrent failed-job replay clicks serialize and never send duplicate emails.
              const guardHashes = yield* suppressionHashesForEmails(
                organization,
                loweredRecipients
              );

              const guardHashClause =
                guardHashes.length === 0
                  ? sql`false`
                  : sql`(s.email_hash is not null and s.email_hash = any(${sqlTextArray(guardHashes)}))`;

              const { rows: guardRows } = yield* db
                .execute<{
                  readonly has_connection: boolean;
                  readonly has_template: boolean;
                  readonly suspended_at: Date | null;
                  readonly suppression_reason: string | null;
                  readonly transactional_body_retention_days: number | null;
                }>(sql`
                  with locked_org as materialized (
                    select suspended_at, transactional_body_retention_days
                    from organizations
                    where id = ${organization}
                    for key share
                  ),
                  locked_connection as materialized (
                    select id
                    from provider_connections
                    where organization_id = ${organization}
                      and id = ${record.providerConnectionId}
                    for key share
                  ),
                  locked_template as materialized (
                    select id
                    from templates
                    where organization_id = ${organization}
                      and id = ${record.templateId}
                    for key share
                  )
                  select
                    (select suspended_at from locked_org limit 1) as suspended_at,
                    (select transactional_body_retention_days from locked_org limit 1) as transactional_body_retention_days,
                    (
                      select s.reason
                      from suppressions s
                      where s.organization_id = ${organization}
                        and (lower(s.email) = any(${sqlTextArray(loweredRecipients)}) or ${guardHashClause})
                        and s.reason in ('hard-bounce', 'soft-bounce', 'complaint')
                      limit 1
                    ) as suppression_reason,
                    exists (select 1 from locked_connection) as has_connection,
                    case
                      when ${record.templateId}::text is null then true
                      else exists (select 1 from locked_template)
                    end as has_template
                `)
                .pipe(Effect.orDie);

              const [guard] = guardRows;

              if (guard !== undefined && guard.suspended_at !== null) {
                return yield* new OrganizationSuspended();
              }

              if (guard !== undefined && guard.suppression_reason !== null) {
                return yield* new RecipientSuppressed({
                  reason: yield* decodeBlockingSuppressionReason(
                    guard.suppression_reason
                  ).pipe(Effect.orDie),
                });
              }

              if (guard === undefined || !guard.has_connection) {
                return yield* new ProviderConnectionNotFound();
              }

              if (record.templateId !== null && !guard.has_template) {
                return yield* new TemplateNotFound();
              }

              const { rows: sourceRows } = yield* db
                .execute<{
                  readonly body_redacted_at: Date | null;
                  readonly status: string;
                }>(sql`
                  select status, body_redacted_at
                  from transactional_messages
                  where organization_id = ${organization}
                    and id = ${sourceMessageId}
                  for update
                `)
                .pipe(Effect.orDie);

              const [sourceRow] = sourceRows;

              if (sourceRow === undefined || sourceRow.status !== "failed") {
                return yield* new FailedJobNotRetryable({
                  detail:
                    "Only failed transactional messages can be replayed from the failed jobs queue.",
                });
              }

              if (sourceRow.body_redacted_at !== null) {
                return yield* new TransactionalBodyRedacted();
              }

              const { rows: existingReplays } = yield* db
                .execute<{ readonly id: string }>(sql`
                  select id
                  from transactional_messages
                  where organization_id = ${organization}
                    and replayed_from_message_id = ${sourceMessageId}
                  limit 1
                `)
                .pipe(Effect.orDie);

              if (existingReplays.length > 0) {
                return yield* new FailedJobNotRetryable({
                  detail:
                    "This failed transactional message has already been replayed.",
                });
              }

              const orgRetentionDays =
                guard.transactional_body_retention_days ?? 30;

              const { accepted, created } = yield* insertSingleRecord(
                organization,
                orgRetentionDays,
                record
              );

              if (created && record.sandbox !== true) {
                yield* enqueue(accepted.id);
              }

              return accepted;
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      createBatchAndEnqueue: (records, enqueueImmediate, scheduleDelayed) =>
        db
          .transaction(() =>
            Effect.gen(function* insertBatchTransactional() {
              const organization = yield* currentOrganizationId;

              if (
                records.some(
                  (item) =>
                    item.providerConnectionId === null && item.sandbox !== true
                )
              ) {
                return yield* new ProviderConnectionNotFound();
              }

              const connectionIds = [
                ...new Set(
                  records.flatMap((item) =>
                    item.providerConnectionId === null
                      ? []
                      : [item.providerConnectionId]
                  )
                ),
              ].toSorted();

              const templateIds = [
                ...new Set(
                  records.flatMap((item) =>
                    item.templateId === null ? [] : [item.templateId]
                  )
                ),
              ].toSorted();

              const loweredRecipients = [
                ...new Set(
                  records.flatMap((item) =>
                    [
                      item.toEmail,
                      ...(item.ccEmails ?? []),
                      ...(item.bccEmails ?? []),
                    ].map((addr) => addr.toLowerCase())
                  )
                ),
              ];

              const guardHashes = yield* suppressionHashesForEmails(
                organization,
                loweredRecipients
              );

              const guardHashClause =
                guardHashes.length === 0
                  ? sql`false`
                  : sql`(s.email_hash is not null and s.email_hash = any(${sqlTextArray(guardHashes)}))`;

              const { rows: guardRows } = yield* db
                .execute<{
                  readonly found_connections: number;
                  readonly found_templates: number;
                  readonly suspended_at: Date | null;
                  readonly suppression_reason: string | null;
                  readonly transactional_body_retention_days: number | null;
                }>(sql`
                  with locked_org as materialized (
                    select suspended_at, transactional_body_retention_days
                    from organizations
                    where id = ${organization}
                    for key share
                  ),
                  locked_connections as materialized (
                    select id
                    from provider_connections
                    where organization_id = ${organization}
                      and id = any(${sqlTextArray(connectionIds)})
                    order by id asc
                    for key share
                  ),
                  locked_templates as materialized (
                    select id
                    from templates
                    where organization_id = ${organization}
                      and id = any(${sqlTextArray(templateIds)})
                    order by id asc
                    for key share
                  )
                  select
                    (select suspended_at from locked_org limit 1) as suspended_at,
                    (select transactional_body_retention_days from locked_org limit 1) as transactional_body_retention_days,
                    (
                      select s.reason
                      from suppressions s
                      where s.organization_id = ${organization}
                        and (lower(s.email) = any(${sqlTextArray(loweredRecipients)}) or ${guardHashClause})
                        and s.reason in ('hard-bounce', 'soft-bounce', 'complaint')
                      limit 1
                    ) as suppression_reason,
                    (select count(*)::int from locked_connections) as found_connections,
                    (select count(*)::int from locked_templates) as found_templates
                `)
                .pipe(Effect.orDie);

              const [guard] = guardRows;

              if (guard !== undefined && guard.suspended_at !== null) {
                return yield* new OrganizationSuspended();
              }

              if (guard !== undefined && guard.suppression_reason !== null) {
                return yield* new RecipientSuppressed({
                  reason: yield* decodeBlockingSuppressionReason(
                    guard.suppression_reason
                  ).pipe(Effect.orDie),
                });
              }

              if (
                guard === undefined ||
                guard.found_connections < connectionIds.length
              ) {
                return yield* new ProviderConnectionNotFound();
              }

              if (guard.found_templates < templateIds.length) {
                return yield* new TemplateNotFound();
              }

              const orgRetentionDays =
                guard.transactional_body_retention_days ?? 30;

              const results: TransactionalMessageAccepted[] = [];
              const immediateIds: TransactionalMessageId[] = [];

              const scheduledEntries: {
                readonly id: TransactionalMessageId;
                readonly scheduledFor: DateTime.Utc;
              }[] = [];

              for (const record of records) {
                const { accepted, created } = yield* insertSingleRecord(
                  organization,
                  orgRetentionDays,
                  record
                );

                results.push(accepted);

                if (created && record.sandbox !== true) {
                  const scheduledFor = record.scheduledFor ?? null;

                  if (scheduledFor === null) {
                    immediateIds.push(accepted.id);
                  } else {
                    scheduledEntries.push({
                      id: accepted.id,
                      scheduledFor,
                    });
                  }
                }
              }

              if (immediateIds.length > 0) {
                yield* enqueueImmediate(immediateIds);
              }

              if (scheduledEntries.length > 0) {
                yield* scheduleDelayed(scheduledEntries);
              }

              return results satisfies readonly TransactionalMessageAccepted[];
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      findBlockingSuppression: (email) =>
        Effect.gen(function* findSuppression() {
          const organization = yield* currentOrganizationId;

          return yield* findBlockingSuppressionInOrg(organization, [email]);
        }).pipe(Effect.orDie),

      findBlockingSuppressionForAny: (emails) =>
        Effect.gen(function* findAnySuppression() {
          const organization = yield* currentOrganizationId;

          return yield* findBlockingSuppressionInOrg(organization, emails);
        }).pipe(Effect.orDie),

      findByIdempotencyKey: (idempotencyKey, now) =>
        Effect.gen(function* findIdempotent() {
          const organization = yield* currentOrganizationId;
          const nowDate = DateTime.toDateUtc(now);

          const { rows } = yield* db.execute<{
            readonly id: string;
            readonly sandbox: boolean;
            readonly scheduled_for: Date | null;
            readonly status: string;
          }>(sql`
            select id, status, sandbox, scheduled_for
            from transactional_messages
            where organization_id = ${organization}
              and idempotency_key = ${idempotencyKey}
              and idempotency_expires_at > ${nowDate}
            limit 1
          `);

          const [row] = rows;

          if (row === undefined) {
            return Option.none();
          }

          return Option.some(yield* decodeAccepted(toAcceptedFields(row)));
        }).pipe(Effect.orDie),

      findByIdempotencyKeys: (idempotencyKeys, now) =>
        Effect.gen(function* findIdempotentBatch() {
          const found = new Map<string, TransactionalMessageAccepted>();

          if (idempotencyKeys.length === 0) {
            return found;
          }

          const organization = yield* currentOrganizationId;
          const nowDate = DateTime.toDateUtc(now);

          const { rows } = yield* db.execute<{
            readonly id: string;
            readonly idempotency_key: string;
            readonly sandbox: boolean;
            readonly scheduled_for: Date | null;
            readonly status: string;
          }>(sql`
            select id, idempotency_key, status, sandbox, scheduled_for
            from transactional_messages
            where organization_id = ${organization}
              and idempotency_key = any(${sqlTextArray(idempotencyKeys)})
              and idempotency_expires_at > ${nowDate}
          `);

          for (const row of rows) {
            found.set(
              row.idempotency_key,
              yield* decodeAccepted(toAcceptedFields(row))
            );
          }

          return found;
        }).pipe(Effect.orDie),

      get: (id) =>
        Effect.gen(function* getTransactionalMessageRow() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select(transactionalMetadataColumns)
            .from(transactionalMessages)
            .where(inOrganization(organization, id))
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new TransactionalMessageNotFound();
          }

          return yield* toDomainMessage(row);
        }),

      loadForDelivery: (id) =>
        Effect.gen(function* loadTransactionalMessageRow() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select()
            .from(transactionalMessages)
            .where(inOrganization(organization, id));

          if (row === undefined) {
            return Option.none();
          }

          return Option.some(yield* toQueuedMessage(row));
        }).pipe(Effect.orDie),

      loadForReplay: (id) =>
        Effect.gen(function* loadReplaySource() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select()
            .from(transactionalMessages)
            .where(inOrganization(organization, id))
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new TransactionalMessageNotFound();
          }

          if (row.status !== "failed") {
            return yield* new TransactionalMessageNotFailed();
          }

          if (
            row.bodyRedactedAt !== null ||
            row.html === null ||
            row.text === null ||
            (row.html === "" && row.text === "")
          ) {
            return yield* new TransactionalBodyRedacted();
          }

          const customHeaders = yield* decodeCustomHeaders(
            row.customHeaders
          ).pipe(Effect.orDie);

          const attachmentMetadata = yield* decodeAttachmentMetadata(
            row.attachmentMetadata
          ).pipe(Effect.orDie);

          const attachments = yield* decodeStoredAttachments(
            row.attachments
          ).pipe(Effect.orDie);

          return {
            attachmentMetadata,
            attachments,
            bccEmails: row.bccEmails,
            bodyRetentionDays: row.bodyRetentionDays,
            ccEmails: row.ccEmails,
            customHeaders,
            fromEmail: row.fromEmail,
            fromName: normalizeSenderName(row.fromName),
            html: row.html,
            id: TransactionalMessageIdSchema.make(row.id),
            providerConnectionId:
              row.providerConnectionId === null
                ? null
                : ProviderConnectionIdSchema.make(row.providerConnectionId),
            replyTo: row.replyTo,
            subject: row.subject,
            templateId:
              row.templateId === null
                ? null
                : TemplateIdSchema.make(row.templateId),
            text: row.text,
            toEmail: row.toEmail,
          } satisfies ReplayableTransactionalMessage;
        }),

      loadMetadataForDelivery: (id) =>
        Effect.gen(function* loadTransactionalMessageMetadata() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select({
              claimedAt: transactionalMessages.claimedAt,
              id: transactionalMessages.id,
              providerConnectionId: transactionalMessages.providerConnectionId,
              sandbox: transactionalMessages.sandbox,
              scheduledFor: transactionalMessages.scheduledFor,
              status: transactionalMessages.status,
            })
            .from(transactionalMessages)
            .where(inOrganization(organization, id));

          if (row === undefined) {
            return Option.none();
          }

          const status = yield* decodeStatus(row.status);

          return Option.some({
            claimedAt: toNullableUtc(row.claimedAt),
            id: TransactionalMessageIdSchema.make(row.id),
            providerConnectionId:
              row.providerConnectionId === null
                ? null
                : ProviderConnectionIdSchema.make(row.providerConnectionId),
            sandbox: row.sandbox,
            scheduledFor: toNullableUtc(row.scheduledFor),
            status,
          } satisfies QueuedTransactionalMessageMetadata);
        }).pipe(Effect.orDie),

      page: (filter) =>
        db
          .transaction(
            () =>
              Effect.gen(function* transactionalMessagePage() {
                const organization = yield* currentOrganizationId;

                const { items, ...page } = yield* newestFirstPage(db, {
                  cursor: filter,
                  id: transactionalMessages.id,
                  matching: and(
                    searchPredicate(filter.search),
                    statusPredicate(filter.status),
                    templatePredicate(filter.templateId)
                  ),
                  rows: (where, order, limit) =>
                    db
                      .select(transactionalMetadataColumns)
                      .from(transactionalMessages)
                      .where(where)
                      .orderBy(order)
                      .limit(limit),
                  scope: eq(transactionalMessages.organizationId, organization),
                  table: transactionalMessages,
                });

                return yield* decodePage({
                  ...page,
                  messages: items.map(toMessageFields),
                }).pipe(Effect.orDie);
              }),
            { accessMode: "read only", isolationLevel: "repeatable read" }
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      pruneExpiredIdempotencyKeys: (now) =>
        Effect.gen(function* pruneExpiredKeys() {
          const cutoffDate = DateTime.toDateUtc(now);
          let totalCleared = 0;

          for (let chunk = 0; chunk < MAX_PRUNE_CHUNKS_PER_RUN; chunk += 1) {
            const { rows } = yield* db.execute<{
              readonly cleared: number;
            }>(sql`
              with expired as (
                select id
                from transactional_messages
                where idempotency_expires_at is not null
                  and idempotency_expires_at <= ${cutoffDate}
                order by idempotency_expires_at asc, id asc
                limit ${PRUNE_BATCH_SIZE}
                for update skip locked
              ),
              updated as (
                update transactional_messages
                set idempotency_key = null,
                    idempotency_expires_at = null,
                    updated_at = now()
                where id in (select id from expired)
                returning 1
              )
              select count(*)::int as cleared from updated
            `);

            const cleared = rows[0]?.cleared ?? 0;
            totalCleared += cleared;

            if (cleared < PRUNE_BATCH_SIZE) {
              break;
            }
          }

          return totalCleared;
        }).pipe(Effect.orDie),

      putBack: (id) =>
        Effect.gen(function* putBackTransactionalMessage() {
          const organization = yield* currentOrganizationId;

          yield* db
            .update(transactionalMessages)
            .set({
              claimedAt: null,
              status: "queued",
              updatedAt: sql`now()`,
            })
            .where(
              and(
                inOrganization(organization, id),
                eq(transactionalMessages.status, "sending")
              )
            );
        }).pipe(Effect.orDie),

      recordFailed: (id, failure, at, syncBounce, rejectedRecipients) => {
        const atDate = DateTime.toDateUtc(at);

        const bodyRetentionSet = {
          attachments: sql`case when ${transactionalMessages.bodyRetentionDays} = 0 then null else ${transactionalMessages.attachments} end`,
          bodyRedactAfter: sql`case when ${transactionalMessages.bodyRetentionDays} > 0 then ${atDate}::timestamptz + make_interval(days => ${transactionalMessages.bodyRetentionDays}) else null end`,
          bodyRedactedAt: sql`case when ${transactionalMessages.bodyRetentionDays} = 0 then ${atDate}::timestamptz else null end`,
          html: sql`case when ${transactionalMessages.bodyRetentionDays} = 0 then null else ${transactionalMessages.html} end`,
          text: sql`case when ${transactionalMessages.bodyRetentionDays} = 0 then null else ${transactionalMessages.text} end`,
        };

        if (syncBounce === undefined) {
          return Effect.gen(function* recordTransactionalFailed() {
            const organization = yield* currentOrganizationId;

            const updated = yield* db
              .update(transactionalMessages)
              .set({
                ...bodyRetentionSet,
                claimedAt: null,
                failedAt: atDate,
                failureDetail: failure.detail,
                failureReason: failure.reason,
                status: "failed",
                updatedAt: atDate,
              })
              .where(
                and(
                  inOrganization(organization, id),
                  eq(transactionalMessages.status, "sending")
                )
              )
              .returning({ id: transactionalMessages.id });

            return updated.length > 0;
          }).pipe(Effect.orDie);
        }

        const rejectedBounces = toBouncedEntries(rejectedRecipients);

        return Effect.gen(function* recordTransactionalSyncBounceOuter() {
          const organization = yield* currentOrganizationId;

          const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
            db,
            cipher,
            random,
            organization
          );

          return yield* db
            .transaction(() =>
              Effect.gen(function* recordTransactionalSyncBounce() {
                const hasHardBounce =
                  syncBounce === "hard-bounce" ||
                  rejectedBounces.some((entry) => entry.kind === "hard-bounce");

                const hasSoftBounce =
                  syncBounce === "soft-bounce" ||
                  rejectedBounces.some((entry) => entry.kind === "soft-bounce");

                const [updated] = yield* db
                  .update(transactionalMessages)
                  .set({
                    ...bodyRetentionSet,
                    claimedAt: null,
                    failedAt: atDate,
                    failureDetail: failure.detail,
                    failureReason: failure.reason,
                    hardBouncedAt: hasHardBounce
                      ? atDate
                      : transactionalMessages.hardBouncedAt,
                    softBouncedAt: hasSoftBounce
                      ? atDate
                      : transactionalMessages.softBouncedAt,
                    status: "failed",
                    updatedAt: atDate,
                  })
                  .where(
                    and(
                      inOrganization(organization, id),
                      eq(transactionalMessages.status, "sending")
                    )
                  )
                  .returning({
                    bccEmails: transactionalMessages.bccEmails,
                    ccEmails: transactionalMessages.ccEmails,
                    toEmail: transactionalMessages.toEmail,
                  });

                if (updated === undefined) {
                  return false;
                }

                const isSingleRecipient =
                  updated.ccEmails.length === 0 &&
                  updated.bccEmails.length === 0;

                let targetEntries: readonly {
                  readonly email: string;
                  readonly kind: SyncBounceKind;
                }[] = [];

                if (rejectedBounces.length > 0) {
                  targetEntries = rejectedBounces;
                } else if (isSingleRecipient) {
                  targetEntries = [
                    { email: updated.toEmail, kind: syncBounce },
                  ];
                }

                if (targetEntries.length > 0) {
                  yield* upsertTransactionalRecipientBounces(
                    db,
                    organization,
                    id,
                    atDate,
                    targetEntries
                  );

                  yield* suppressAddressesForFeedbackBatch(
                    db,
                    orgKey,
                    random,
                    organization,
                    targetEntries
                  );
                }

                return true;
              })
            )
            .pipe(Effect.orDie);
        });
      },

      recordSent: (id, providerMessageId, at, rejectedRecipients) => {
        const atDate = DateTime.toDateUtc(at);
        const bouncedEntries = toBouncedEntries(rejectedRecipients);

        const baseSet = {
          attachments: sql`case when ${transactionalMessages.bodyRetentionDays} = 0 then null else ${transactionalMessages.attachments} end`,
          bodyRedactAfter: sql`case when ${transactionalMessages.bodyRetentionDays} > 0 then ${atDate}::timestamptz + make_interval(days => ${transactionalMessages.bodyRetentionDays}) else null end`,
          bodyRedactedAt: sql`case when ${transactionalMessages.bodyRetentionDays} = 0 then ${atDate}::timestamptz else null end`,
          claimedAt: null,
          html: sql`case when ${transactionalMessages.bodyRetentionDays} = 0 then null else ${transactionalMessages.html} end`,
          providerMessageId:
            providerMessageId.length > 0 ? providerMessageId : null,
          sentAt: atDate,
          status: "sent",
          text: sql`case when ${transactionalMessages.bodyRetentionDays} = 0 then null else ${transactionalMessages.text} end`,
          updatedAt: atDate,
        };

        if (bouncedEntries.length === 0) {
          return Effect.gen(function* recordTransactionalSent() {
            const organization = yield* currentOrganizationId;

            // WARNING: when `body_retention_days = 0`, immediately wipes `html`, `text`, and `attachments` to `null` and stamps `body_redacted_at` in the same transaction; otherwise schedules `body_redact_after` while keeping all delivery metadata intact.
            const updated = yield* db
              .update(transactionalMessages)
              .set(baseSet)
              .where(
                and(
                  inOrganization(organization, id),
                  eq(transactionalMessages.status, "sending")
                )
              )
              .returning({ id: transactionalMessages.id });

            return updated.length > 0;
          }).pipe(Effect.orDie);
        }

        const hasHardBounce = bouncedEntries.some(
          (entry) => entry.kind === "hard-bounce"
        );

        const hasSoftBounce = bouncedEntries.some(
          (entry) => entry.kind === "soft-bounce"
        );

        return Effect.gen(function* recordTransactionalSentWithBouncesOuter() {
          const organization = yield* currentOrganizationId;

          const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
            db,
            cipher,
            random,
            organization
          );

          return yield* db
            .transaction(() =>
              Effect.gen(function* recordTransactionalSentWithBounces() {
                const [updated] = yield* db
                  .update(transactionalMessages)
                  .set({
                    ...baseSet,
                    hardBouncedAt: hasHardBounce
                      ? atDate
                      : transactionalMessages.hardBouncedAt,
                    softBouncedAt: hasSoftBounce
                      ? atDate
                      : transactionalMessages.softBouncedAt,
                  })
                  .where(
                    and(
                      inOrganization(organization, id),
                      eq(transactionalMessages.status, "sending")
                    )
                  )
                  .returning({ id: transactionalMessages.id });

                if (updated === undefined) {
                  return false;
                }

                yield* upsertTransactionalRecipientBounces(
                  db,
                  organization,
                  id,
                  atDate,
                  bouncedEntries
                );

                yield* suppressAddressesForFeedbackBatch(
                  db,
                  orgKey,
                  random,
                  organization,
                  bouncedEntries
                );

                return true;
              })
            )
            .pipe(Effect.orDie);
        });
      },

      redactExpiredBodies: (now) =>
        Effect.gen(function* redactExpiredBodiesChunks() {
          const nowDate = DateTime.toDateUtc(now);
          let totalRedacted = 0;

          for (let chunk = 0; chunk < MAX_PRUNE_CHUNKS_PER_RUN; chunk += 1) {
            const { rows } = yield* db.execute<{
              readonly redacted: number;
            }>(sql`
              with expired as (
                select id
                from transactional_messages
                where body_redacted_at is null
                  and body_redact_after is not null
                  and body_redact_after <= ${nowDate}
                order by body_redact_after asc, id asc
                limit ${PRUNE_BATCH_SIZE}
                for update skip locked
              ),
              updated as (
                update transactional_messages
                set html = null,
                    text = null,
                    attachments = null,
                    body_redacted_at = ${nowDate},
                    updated_at = ${nowDate}
                where id in (select id from expired)
                returning 1
              )
              select count(*)::int as redacted from updated
            `);

            const redacted = rows[0]?.redacted ?? 0;
            totalRedacted += redacted;

            if (redacted < PRUNE_BATCH_SIZE) {
              break;
            }
          }

          return totalRedacted;
        }).pipe(Effect.orDie),

      reschedule: (id, sendAt, now, schedule) =>
        db
          .transaction(() =>
            Effect.gen(function* rescheduleScheduledTransactional() {
              const organization = yield* currentOrganizationId;
              const sendAtDate = DateTime.toDateUtc(sendAt);
              const nowDate = DateTime.toDateUtc(now);

              const [locked] = yield* db
                .select(transactionalMetadataColumns)
                .from(transactionalMessages)
                .where(inOrganization(organization, id))
                .for("no key update")
                .pipe(Effect.orDie);

              if (locked === undefined) {
                return yield* new TransactionalMessageNotFound();
              }

              if (locked.status !== "scheduled") {
                return yield* new TransactionalMessageNotScheduled();
              }

              const [updated] = yield* db
                .update(transactionalMessages)
                .set({
                  scheduledFor: sendAtDate,
                  updatedAt: nowDate,
                })
                .where(inOrganization(organization, id))
                .returning(transactionalMetadataColumns)
                .pipe(Effect.orDie);

              if (updated === undefined) {
                return yield* new TransactionalMessageNotFound();
              }

              yield* schedule(sendAt);

              return yield* toDomainMessage(updated);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),
    };
  })
);
