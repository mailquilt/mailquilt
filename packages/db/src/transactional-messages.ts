import { currentOrganizationId, TransactionalMessages } from "@repo/core";
import type {
  QueuedTransactionalMessage,
  TransactionalClaimResult,
} from "@repo/core";
import type {
  OrganizationId,
  TemplateId,
  TransactionalMessageId,
  TransactionalMessageStatus,
} from "@repo/domain";
import {
  newTransactionalMessageId,
  normalizeSenderName,
  OrganizationSuspended,
  ProviderConnectionIdSchema,
  ProviderConnectionNotFound,
  RecipientSuppressed,
  TemplateNotFound,
  TransactionalMessage,
  TransactionalMessageAccepted,
  TransactionalMessageIdSchema,
  TransactionalMessageNotFound,
  TransactionalMessagePage,
  TransactionalMessageStatusSchema,
  TransactionalSuppressionReasonSchema,
} from "@repo/domain";
import { and, eq, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "./database.ts";
import { newestFirstPage } from "./newest-first-page.ts";
import {
  organizations,
  providerConnections,
  templates,
  transactionalMessages,
} from "./schema.ts";
import { suppressAddressForFeedback } from "./suppression-rules.ts";

const PRUNE_BATCH_SIZE = 5000;

const decodeAccepted = Schema.decodeUnknownEffect(TransactionalMessageAccepted);

const decodeMessage = Schema.decodeUnknownEffect(TransactionalMessage);

const decodePage = Schema.decodeUnknownEffect(TransactionalMessagePage);

const LIKE_SPECIAL_CHARACTERS = /[\\%_]/gu;

const escapeLikePattern = (value: string) =>
  value.replaceAll(LIKE_SPECIAL_CHARACTERS, "\\$&");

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

const decodeStatus = Schema.decodeUnknownEffect(
  TransactionalMessageStatusSchema
);

const decodeBlockingSuppressionReason = Schema.decodeUnknownEffect(
  TransactionalSuppressionReasonSchema
);

const transactionalMetadataColumns = {
  complainedAt: transactionalMessages.complainedAt,
  createdAt: transactionalMessages.createdAt,
  failedAt: transactionalMessages.failedAt,
  failureDetail: transactionalMessages.failureDetail,
  failureReason: transactionalMessages.failureReason,
  fromEmail: transactionalMessages.fromEmail,
  fromName: transactionalMessages.fromName,
  hardBouncedAt: transactionalMessages.hardBouncedAt,
  id: transactionalMessages.id,
  providerConnectionId: transactionalMessages.providerConnectionId,
  providerMessageId: transactionalMessages.providerMessageId,
  replyTo: transactionalMessages.replyTo,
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
  complainedAt:
    row.complainedAt === null
      ? null
      : DateTime.fromDateUnsafe(row.complainedAt),
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  failedAt:
    row.failedAt === null ? null : DateTime.fromDateUnsafe(row.failedAt),
  failureDetail: row.failureDetail,
  failureReason: row.failureReason,
  from: {
    email: row.fromEmail,
    name: normalizeSenderName(row.fromName),
  },
  hardBouncedAt:
    row.hardBouncedAt === null
      ? null
      : DateTime.fromDateUnsafe(row.hardBouncedAt),
  id: row.id,
  providerConnectionId: row.providerConnectionId,
  providerMessageId: row.providerMessageId,
  replyTo: row.replyTo,
  sentAt: row.sentAt === null ? null : DateTime.fromDateUnsafe(row.sentAt),
  softBouncedAt:
    row.softBouncedAt === null
      ? null
      : DateTime.fromDateUnsafe(row.softBouncedAt),
  status: row.status,
  subject: row.subject,
  templateId: row.templateId,
  to: row.toEmail,
  updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
});

const toDomainMessage = (row: TransactionalMetadataRow) =>
  decodeMessage(toMessageFields(row)).pipe(Effect.orDie);

const toQueuedMessage = (row: TransactionalRow) =>
  Effect.gen(function* decodeQueued() {
    const status = yield* decodeStatus(row.status);

    return {
      claimedAt:
        row.claimedAt === null ? null : DateTime.fromDateUnsafe(row.claimedAt),
      fromEmail: row.fromEmail,
      fromName: normalizeSenderName(row.fromName),
      html: row.html,
      id: TransactionalMessageIdSchema.make(row.id),
      providerConnectionId:
        row.providerConnectionId === null
          ? null
          : ProviderConnectionIdSchema.make(row.providerConnectionId),
      replyTo: row.replyTo,
      status,
      subject: row.subject,
      text: row.text,
      toEmail: row.toEmail,
    } satisfies QueuedTransactionalMessage;
  }).pipe(Effect.orDie);

/**
 * Transactional Messages in Postgres (ADR 0025). Every tenant query is scoped
 * to `CurrentOrganization`. A failed query is a defect.
 */
export const TransactionalMessagesLive = Layer.effect(
  TransactionalMessages,
  Effect.gen(function* transactionalMessagesRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    const findBlockingSuppressionInOrg = (
      organization: OrganizationId,
      email: string
    ) =>
      Effect.gen(function* queryBlockingSuppression() {
        const { rows } = yield* db.execute<{ readonly reason: string }>(sql`
          select reason
          from suppressions
          where organization_id = ${organization}
            and lower(email) = lower(${email})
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

    return {
      claim: (id, now, staleBefore, options) =>
        Effect.gen(function* claimTransactionalMessage() {
          const organization = yield* currentOrganizationId;
          const nowIso = DateTime.formatIso(now);
          const staleIso = DateTime.formatIso(staleBefore);
          const onlyIfSending = options?.onlyIfSending === true;

          // WARNING: `target` locks the row `for no key update` so concurrent deliveries serialize and EvalPlanQual re-evaluates the committed status, collapsing the status/org/suppression checks and state transition into one atomic statement.
          const { rows } = yield* db.execute<{
            readonly outcome: TransactionalClaimResult;
          }>(sql`
            with target as (
              select
                tm.id,
                tm.status,
                tm.claimed_at,
                tm.to_email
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
                    and lower(s.email) = lower(t.to_email)
                    and s.reason in ('hard-bounce', 'soft-bounce', 'complaint')
                  limit 1
                ) as suppression_reason
              from target t
            ),
            decision as (
              select
                c.id,
                case
                  when c.status in ('sent', 'failed') then 'settled'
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
                status = case
                  when d.outcome = 'claimed' then 'sending'
                  when d.outcome in ('stale_failed', 'suspended', 'suppressed') then 'failed'
                  else tm.status
                end,
                updated_at = ${nowIso}::timestamptz
              from decision d
              where tm.organization_id = ${organization}
                and tm.id = d.id
                and d.outcome in ('claimed', 'stale_failed', 'suspended', 'suppressed')
              returning d.outcome
            )
            select
              coalesce(
                (select outcome from applied),
                (select outcome from decision),
                'settled'
              ) as outcome
          `);

          return (
            rows[0]?.outcome ?? ("settled" satisfies TransactionalClaimResult)
          );
        }).pipe(Effect.orDie),

      createAndEnqueue: (record, enqueue) =>
        db
          .transaction(() =>
            Effect.gen(function* insertAndEnqueueTransactional() {
              const organization = yield* currentOrganizationId;

              const [org] = yield* db
                .select({ suspendedAt: organizations.suspendedAt })
                .from(organizations)
                .where(eq(organizations.id, organization))
                .for("key share")
                .pipe(Effect.orDie);

              if (org !== undefined && org.suspendedAt !== null) {
                return yield* new OrganizationSuspended();
              }

              const suppressed = yield* findBlockingSuppressionInOrg(
                organization,
                record.toEmail
              ).pipe(Effect.orDie);

              if (Option.isSome(suppressed)) {
                return yield* new RecipientSuppressed({
                  reason: suppressed.value,
                });
              }

              const nowDate = DateTime.toDateUtc(record.now);

              if (record.idempotencyKey !== null) {
                yield* db
                  .execute(sql`
                  update transactional_messages
                  set idempotency_key = null,
                      idempotency_expires_at = null,
                      updated_at = ${nowDate}
                  where organization_id = ${organization}
                    and idempotency_key = ${record.idempotencyKey}
                    and idempotency_expires_at <= ${nowDate}
                `)
                  .pipe(Effect.orDie);
              }

              const [connection] = yield* db
                .select({ id: providerConnections.id })
                .from(providerConnections)
                .where(
                  and(
                    eq(providerConnections.organizationId, organization),
                    eq(providerConnections.id, record.providerConnectionId)
                  )
                )
                .for("key share")
                .pipe(Effect.orDie);

              if (connection === undefined) {
                return yield* new ProviderConnectionNotFound();
              }

              if (record.templateId !== null) {
                const [template] = yield* db
                  .select({ id: templates.id })
                  .from(templates)
                  .where(
                    and(
                      eq(templates.organizationId, organization),
                      eq(templates.id, record.templateId)
                    )
                  )
                  .for("key share")
                  .pipe(Effect.orDie);

                if (template === undefined) {
                  return yield* new TemplateNotFound();
                }
              }

              const id = yield* newTransactionalMessageId.pipe(
                Effect.provideService(SecureRandom.SecureRandom, random)
              );

              const expiresAt =
                record.idempotencyExpiresAt === null
                  ? null
                  : DateTime.toDateUtc(record.idempotencyExpiresAt);

              for (let attempt = 0; attempt < 2; attempt += 1) {
                const { rows: insertedRows } = yield* db
                  .execute<{
                    readonly id: string;
                    readonly status: string;
                  }>(sql`
                    insert into transactional_messages (
                      id,
                      organization_id,
                      to_email,
                      from_name,
                      from_email,
                      reply_to,
                      subject,
                      html,
                      text,
                      template_id,
                      provider_connection_id,
                      status,
                      idempotency_key,
                      idempotency_expires_at
                    )
                    values (
                      ${id},
                      ${organization},
                      ${record.toEmail},
                      ${record.fromName},
                      ${record.fromEmail},
                      ${record.replyTo},
                      ${record.subject},
                      ${record.html},
                      ${record.text},
                      ${record.templateId},
                      ${record.providerConnectionId},
                      'queued',
                      ${record.idempotencyKey},
                      ${expiresAt}
                    )
                    on conflict (organization_id, idempotency_key)
                      where idempotency_key is not null
                      do nothing
                    returning id, status
                  `)
                  .pipe(Effect.orDie);

                const [inserted] = insertedRows;

                if (inserted !== undefined) {
                  yield* enqueue(
                    TransactionalMessageIdSchema.make(inserted.id)
                  );

                  return yield* decodeAccepted(inserted).pipe(Effect.orDie);
                }

                if (record.idempotencyKey === null) {
                  return yield* Effect.die(
                    new Error(
                      "Inserting a Transactional Message returned no row"
                    )
                  );
                }

                const { rows: existingRows } = yield* db
                  .execute<{
                    readonly id: string;
                    readonly status: string;
                  }>(sql`
                    select id, status
                    from transactional_messages
                    where organization_id = ${organization}
                      and idempotency_key = ${record.idempotencyKey}
                    limit 1
                  `)
                  .pipe(Effect.orDie);

                const [existing] = existingRows;

                if (existing !== undefined) {
                  return yield* decodeAccepted(existing).pipe(Effect.orDie);
                }
              }

              return yield* Effect.die(
                new Error(
                  "Idempotent Transactional Message lookup returned no row after conflict"
                )
              );
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      findBlockingSuppression: (email) =>
        Effect.gen(function* findSuppression() {
          const organization = yield* currentOrganizationId;

          return yield* findBlockingSuppressionInOrg(organization, email);
        }).pipe(Effect.orDie),

      findByIdempotencyKey: (idempotencyKey, now) =>
        Effect.gen(function* findIdempotent() {
          const organization = yield* currentOrganizationId;
          const nowDate = DateTime.toDateUtc(now);

          const { rows } = yield* db.execute<{
            readonly id: string;
            readonly status: string;
          }>(sql`
            select id, status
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

          return Option.some(yield* decodeAccepted(row));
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

          for (;;) {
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
              return totalCleared;
            }
          }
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

      recordFailed: (id, failure, at, syncBounce) => {
        if (syncBounce === undefined) {
          return Effect.gen(function* recordTransactionalFailed() {
            const organization = yield* currentOrganizationId;
            const atDate = DateTime.toDateUtc(at);

            yield* db
              .update(transactionalMessages)
              .set({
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
              );
          }).pipe(Effect.orDie);
        }

        return db
          .transaction(() =>
            Effect.gen(function* recordTransactionalSyncBounce() {
              const organization = yield* currentOrganizationId;
              const atDate = DateTime.toDateUtc(at);

              const bounceTimestamps =
                syncBounce === "hard-bounce"
                  ? { hardBouncedAt: atDate }
                  : { softBouncedAt: atDate };

              const [updated] = yield* db
                .update(transactionalMessages)
                .set({
                  claimedAt: null,
                  failedAt: atDate,
                  failureDetail: failure.detail,
                  failureReason: failure.reason,
                  status: "failed",
                  updatedAt: atDate,
                  ...bounceTimestamps,
                })
                .where(
                  and(
                    inOrganization(organization, id),
                    eq(transactionalMessages.status, "sending")
                  )
                )
                .returning({ toEmail: transactionalMessages.toEmail });

              if (updated !== undefined) {
                yield* suppressAddressForFeedback(
                  db,
                  random,
                  organization,
                  updated.toEmail,
                  syncBounce
                );
              }
            })
          )
          .pipe(Effect.orDie);
      },

      recordSent: (id, providerMessageId, at) =>
        Effect.gen(function* recordTransactionalSent() {
          const organization = yield* currentOrganizationId;
          const atDate = DateTime.toDateUtc(at);

          yield* db
            .update(transactionalMessages)
            .set({
              claimedAt: null,
              providerMessageId:
                providerMessageId.length > 0 ? providerMessageId : null,
              sentAt: atDate,
              status: "sent",
              updatedAt: atDate,
            })
            .where(
              and(
                inOrganization(organization, id),
                eq(transactionalMessages.status, "sending")
              )
            );
        }).pipe(Effect.orDie),
    };
  })
);
