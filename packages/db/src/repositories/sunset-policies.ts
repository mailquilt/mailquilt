import {
  currentOrganizationId,
  scrubLogText,
  SunsetPolicies,
} from "@repo/core";
import type {
  ContactSunsettedNotification,
  SunsetWarningEmitted,
} from "@repo/core";
import type {
  EngagementBasis,
  EventId,
  EventPropertiesRecord,
  ListId,
  OrganizationId,
  SunsetAction,
  SunsetPolicyConfigInputValue,
  SunsetPolicyId,
  SunsetPolicyRunId,
  TagId,
} from "@repo/domain";
import {
  computeSunsetBlastRadius,
  ContactIdSchema,
  defaultSunsetPolicy,
  EventIdSchema,
  MAX_TAGS_PER_CONTACT,
  newEventId,
  newSunsetPolicyId,
  newSunsetPolicyRunId,
  OrganizationIdSchema,
  SUNSET_WARNING_EVENT_NAME,
  SunsetBlastRadiusConfirmationRequired,
  SunsetDryRunPreview,
  SunsetExcludedListIds,
  SunsetPolicy,
  SunsetPolicyIdSchema,
  SunsetPolicyRun,
  SunsetPolicyRunIdSchema,
  SunsetPolicyState,
  SunsetTagRequired,
  TagIdSchema,
  TagNotFound,
} from "@repo/domain";
import { and, desc, eq, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { withRepeatableReadReadOnly } from "../helpers/newest-first-page.ts";
import { requireLists } from "../helpers/require-lists.ts";
import {
  billingAccounts,
  contactConsentEvents,
  contactEvents,
  organizations,
  sunsetPolicies,
  sunsetPolicyRuns,
  tags,
} from "../schema.ts";

const SUNSET_BATCH_SIZE = 500;
const RECENT_RUNS_LIMIT = 20;
const MAX_RETAINED_RUNS_PER_ORG = 100;
const DRY_RUN_SAMPLE_LIMIT = 10;
const STALE_RUNNING_RUN_HOURS = 2;

const decodePolicy = Schema.decodeUnknownEffect(SunsetPolicy);
const decodeRun = Schema.decodeUnknownEffect(SunsetPolicyRun);
const decodeRuns = Schema.decodeUnknownEffect(Schema.Array(SunsetPolicyRun));
const decodePreview = Schema.decodeUnknownEffect(SunsetDryRunPreview);
const decodeExcludedListIds = Schema.decodeUnknownEffect(SunsetExcludedListIds);

interface SunsetPolicyRow {
  readonly action: string;
  readonly createdAt: Date;
  readonly enabled: boolean;
  readonly engagementBasis: string;
  readonly excludedListIds: unknown;
  readonly id: string;
  readonly inactivityDays: number;
  readonly lastRunAt: Date | null;
  readonly minEmailsDelivered: number;
  readonly organizationId: string;
  readonly tagId: string | null;
  readonly updatedAt: Date;
  readonly warningDaysBefore: number | null;
}

interface SunsetPolicyRunRow {
  readonly errorDetail: string | null;
  readonly evaluatedCount: number;
  readonly finishedAt: Date | null;
  readonly id: string;
  readonly skippedSnoozedCount: number;
  readonly startedAt: Date;
  readonly status: string;
  readonly sunsettedCount: number;
  readonly warnedCount: number;
}

interface DryRunCountsRow {
  readonly in_win_back_window: number;
  readonly matching_count: number;
  readonly skipped_snoozed: number;
  readonly subscribed_total: number;
}

interface DryRunSampleRow {
  readonly email: string;
  readonly id: string;
  readonly last_engaged_at: Date | null;
  readonly sent_count: number;
  readonly sunset_eligible_at: Date | null;
  readonly warned_at: Date | null;
}

interface LockedCandidateRow {
  readonly email: string;
  readonly id: string;
  readonly sunset_eligible_at: Date | null;
  readonly warned_at: Date | null;
}

interface InsertedWarningRow {
  readonly contact_id: string;
  readonly sunset_eligible_at: Date;
  readonly warned_at: Date;
}

interface UnsubscribedSubscriptionRow {
  readonly contact_id: string;
  readonly list_id: string;
}

const optionalDate = (value: Date | null) =>
  value === null ? null : DateTime.fromDateUnsafe(value);

const toPolicyPayload = (
  row: SunsetPolicyRow,
  excludedListIds: readonly ListId[]
) => ({
  action: row.action,
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  enabled: row.enabled,
  engagementBasis: row.engagementBasis,
  excludedListIds,
  id: row.id,
  inactivityDays: row.inactivityDays,
  lastRunAt: optionalDate(row.lastRunAt),
  minEmailsDelivered: row.minEmailsDelivered,
  organizationId: row.organizationId,
  tagId: row.tagId,
  updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
  warningDaysBefore: row.warningDaysBefore,
});

const decodeStoredPolicy = (row: SunsetPolicyRow) =>
  Effect.gen(function* parsePolicyRow() {
    const excludedListIds = yield* decodeExcludedListIds(
      row.excludedListIds
    ).pipe(Effect.orDie);

    return yield* decodePolicy(toPolicyPayload(row, excludedListIds)).pipe(
      Effect.orDie
    );
  });

const toRunPayload = (row: SunsetPolicyRunRow) => ({
  errorDetail: row.errorDetail,
  evaluatedCount: row.evaluatedCount,
  finishedAt: optionalDate(row.finishedAt),
  id: row.id,
  skippedSnoozedCount: row.skippedSnoozedCount,
  startedAt: DateTime.fromDateUnsafe(row.startedAt),
  status: row.status,
  sunsettedCount: row.sunsettedCount,
  warnedCount: row.warnedCount,
});

const activeSubscriptionFilter = (alias: string) =>
  sql`${sql.raw(alias)}.status = 'subscribed' and (${sql.raw(alias)}.consent_expires_at is null or ${sql.raw(alias)}.consent_expires_at > now())`;

const engagementInactivityPredicate = (
  basis: EngagementBasis,
  inactivityDays: number
) => {
  const cutoff = sql`now() - make_interval(days => ${inactivityDays})`;

  if (basis === "verified_human_clicks") {
    return sql`(ce.last_human_clicked_at is null or ce.last_human_clicked_at <= ${cutoff})`;
  }

  if (basis === "human_clicks_or_non_machine_opens") {
    return sql`((ce.last_human_clicked_at is null or ce.last_human_clicked_at <= ${cutoff}) and (ce.last_human_opened_at is null or ce.last_human_opened_at <= ${cutoff}))`;
  }

  return sql`((ce.last_clicked_at is null or ce.last_clicked_at <= ${cutoff}) and (ce.last_opened_at is null or ce.last_opened_at <= ${cutoff}))`;
};

const lastEngagedAtExpression = (basis: EngagementBasis) => {
  if (basis === "verified_human_clicks") {
    return sql`ce.last_human_clicked_at`;
  }

  if (basis === "human_clicks_or_non_machine_opens") {
    return sql`greatest(ce.last_human_clicked_at, ce.last_human_opened_at)`;
  }

  return sql`greatest(ce.last_clicked_at, ce.last_opened_at)`;
};

const buildBaseInactiveCondition = (
  organization: OrganizationId,
  config: {
    readonly action: SunsetAction;
    readonly engagementBasis: EngagementBasis;
    readonly excludedListIds: readonly ListId[];
    readonly inactivityDays: number;
    readonly minEmailsDelivered: number;
    readonly tagId: TagId | null;
  }
) => {
  const clauses: SQL[] = [
    sql`c.organization_id = ${organization}`,
    sql`c.opted_out_at is null`,
    sql`ce.sent_count >= ${config.minEmailsDelivered}`,
    engagementInactivityPredicate(
      config.engagementBasis,
      config.inactivityDays
    ),
    sql`exists (
      select 1
      from subscriptions s_act
      where s_act.organization_id = ${organization}
        and s_act.contact_id = c.id
        and ${activeSubscriptionFilter("s_act")}
    )`,
    sql`(
      select max(greatest(s_age.created_at, coalesce(s_age.consented_at, s_age.created_at)))
      from subscriptions s_age
      where s_age.organization_id = ${organization}
        and s_age.contact_id = c.id
        and ${activeSubscriptionFilter("s_age")}
    ) <= now() - make_interval(days => ${config.inactivityDays})`,
  ];

  if (config.excludedListIds.length > 0) {
    clauses.push(sql`not exists (
      select 1
      from subscriptions s_excl
      where s_excl.organization_id = ${organization}
        and s_excl.contact_id = c.id
        and s_excl.list_id = any(${sql.param([...config.excludedListIds])}::text[])
        and ${activeSubscriptionFilter("s_excl")}
    )`);
  }

  if (config.action === "tag_only" && config.tagId !== null) {
    clauses.push(
      sql`not exists (
      select 1
      from contact_tags ct_sun
      where ct_sun.organization_id = ${organization}
        and ct_sun.contact_id = c.id
        and ct_sun.tag_id = ${config.tagId}
    )`,
      sql`(
      select count(*)::int
      from contact_tags ct_cap
      where ct_cap.organization_id = ${organization}
        and ct_cap.contact_id = c.id
    ) < ${MAX_TAGS_PER_CONTACT}`
    );
  }

  return sql.join(clauses, sql` and `);
};

const requireTagOwnership = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  tagId: TagId | null,
  options?: { readonly lock?: boolean }
) => {
  if (tagId === null) {
    return Effect.void;
  }

  const query = db
    .select({ id: tags.id })
    .from(tags)
    .where(and(eq(tags.organizationId, organization), eq(tags.id, tagId)));

  const locked = options?.lock === true ? query.for("key share") : query;

  return locked.pipe(
    Effect.orDie,
    Effect.flatMap(([row]) =>
      row === undefined ? Effect.fail(new TagNotFound()) : Effect.void
    )
  );
};

const computeDryRunPreview = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  config: SunsetPolicyConfigInputValue
) =>
  Effect.gen(function* runDryRunQuery() {
    const baseCondition = buildBaseInactiveCondition(organization, config);
    const engagedExpr = lastEngagedAtExpression(config.engagementBasis);

    const [{ rows: countRows }, { rows: sampleRows }] = yield* Effect.all([
      db
        .execute<DryRunCountsRow>(sql`
          select
            (
              select count(*)::int
              from contacts c_sub
              where c_sub.organization_id = ${organization}
                and c_sub.opted_out_at is null
                and exists (
                  select 1
                  from subscriptions s_sub
                  where s_sub.organization_id = ${organization}
                    and s_sub.contact_id = c_sub.id
                    and ${activeSubscriptionFilter("s_sub")}
                )
            ) as subscribed_total,
            (
              select count(*)::int
              from contacts c
              inner join contact_engagement ce
                on ce.organization_id = c.organization_id
                and ce.contact_id = c.id
              where ${baseCondition}
                and (c.snoozed_until is null or c.snoozed_until <= now())
            ) as matching_count,
            (
              select count(*)::int
              from contacts c
              inner join contact_engagement ce
                on ce.organization_id = c.organization_id
                and ce.contact_id = c.id
              where ${baseCondition}
                and c.snoozed_until is not null
                and c.snoozed_until > now()
            ) as skipped_snoozed,
            (
              select count(*)::int
              from contact_sunset_warnings w
              inner join contacts c
                on c.organization_id = w.organization_id
                and c.id = w.contact_id
              inner join contact_engagement ce
                on ce.organization_id = c.organization_id
                and ce.contact_id = c.id
              where w.organization_id = ${organization}
                and w.sunset_eligible_at > now()
                and ${baseCondition}
                and (c.snoozed_until is null or c.snoozed_until <= now())
            ) as in_win_back_window
        `)
        .pipe(Effect.orDie),
      db
        .execute<DryRunSampleRow>(sql`
          select
            c.id,
            c.email,
            ce.sent_count,
            ${engagedExpr} as last_engaged_at,
            w.warned_at,
            w.sunset_eligible_at
          from contacts c
          inner join contact_engagement ce
            on ce.organization_id = c.organization_id
            and ce.contact_id = c.id
          left join contact_sunset_warnings w
            on w.organization_id = c.organization_id
            and w.contact_id = c.id
          where ${baseCondition}
            and (c.snoozed_until is null or c.snoozed_until <= now())
          order by c.id asc
          limit ${DRY_RUN_SAMPLE_LIMIT}
        `)
        .pipe(Effect.orDie),
    ]);

    const counts = countRows[0] ?? {
      in_win_back_window: 0,
      matching_count: 0,
      skipped_snoozed: 0,
      subscribed_total: 0,
    };

    const { percentage, requiresBlastRadiusConfirmation } =
      computeSunsetBlastRadius(counts.matching_count, counts.subscribed_total);

    return yield* decodePreview({
      inWinBackWindow: counts.in_win_back_window,
      matchingCount: counts.matching_count,
      percentage,
      requiresBlastRadiusConfirmation,
      sampleContacts: sampleRows.map((row) => ({
        email: row.email,
        id: row.id,
        lastEngagedAt: optionalDate(row.last_engaged_at),
        sentCount: row.sent_count,
        sunsetEligibleAt: optionalDate(row.sunset_eligible_at),
        warnedAt: optionalDate(row.warned_at),
      })),
      skippedSnoozed: counts.skipped_snoozed,
      subscribedTotal: counts.subscribed_total,
    }).pipe(Effect.orDie);
  });

const recordBatchWarnings = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  policy: SunsetPolicy,
  toWarn: readonly LockedCandidateRow[],
  preallocatedEventIds: readonly EventId[]
) =>
  Effect.gen(function* insertWarningsForBatch() {
    if (toWarn.length === 0 || policy.warningDaysBefore === null) {
      return [] satisfies SunsetWarningEmitted[];
    }

    const warnIds = toWarn.map((row) => row.id);

    const { rows: insertedWarnings } = yield* db
      .execute<InsertedWarningRow>(sql`
        insert into contact_sunset_warnings (
          organization_id,
          contact_id,
          warned_at,
          sunset_eligible_at
        )
        select
          ${organizationId},
          cid,
          now(),
          now() + make_interval(days => ${policy.warningDaysBefore})
        from unnest(${sql.param(warnIds)}::text[]) as cid
        on conflict (organization_id, contact_id) do nothing
        returning contact_id, warned_at, sunset_eligible_at
      `)
      .pipe(Effect.orDie);

    if (insertedWarnings.length === 0) {
      return [] satisfies SunsetWarningEmitted[];
    }

    yield* db
      .insert(contactConsentEvents)
      .values(
        insertedWarnings.map((row) => ({
          action: "sunset_warned",
          contactId: row.contact_id,
          ipAddress: null,
          listId: null,
          organizationId,
          source: "sunset",
          userAgent: null,
        }))
      )
      .pipe(Effect.orDie);

    const notifications: SunsetWarningEmitted[] = [];

    const eventRows = insertedWarnings.map((row, index) => {
      const eventId =
        preallocatedEventIds[index] ??
        EventIdSchema.make(preallocatedEventIds[0] ?? "");

      const properties: EventPropertiesRecord = {
        action: policy.action,
        inactivity_days: policy.inactivityDays,
        sunset_eligible_at: row.sunset_eligible_at.toISOString(),
        warning_days_before: policy.warningDaysBefore,
      };

      notifications.push({
        contactId: ContactIdSchema.make(row.contact_id),
        eventId,
        eventProperties: properties,
      });

      return {
        contactId: row.contact_id,
        id: eventId,
        name: SUNSET_WARNING_EVENT_NAME,
        organizationId,
        properties,
        source: "api" as const,
      };
    });

    yield* db.insert(contactEvents).values(eventRows).pipe(Effect.orDie);

    return notifications;
  });

const applySunsetActionToBatch = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  policy: SunsetPolicy,
  policyId: SunsetPolicyId,
  runId: SunsetPolicyRunId,
  toSunset: readonly LockedCandidateRow[],
  now: DateTime.Utc
) =>
  Effect.gen(function* mutateSunsetTargets() {
    if (toSunset.length === 0) {
      return [] satisfies ContactSunsettedNotification[];
    }

    const sunsetIds = toSunset.map((row) => row.id);
    const emailById = new Map(toSunset.map((row) => [row.id, row.email]));
    const affectedContactIds = new Set<string>();

    if (policy.action === "unsubscribe_all_lists") {
      const { rows: unsubRows } = yield* db
        .execute<UnsubscribedSubscriptionRow>(sql`
          update subscriptions
          set status = 'unsubscribed',
            updated_at = now()
          where organization_id = ${organizationId}
            and contact_id = any(${sql.param(sunsetIds)}::text[])
            and ${activeSubscriptionFilter("subscriptions")}
          returning contact_id, list_id
        `)
        .pipe(Effect.orDie);

      if (unsubRows.length > 0) {
        yield* db
          .insert(contactConsentEvents)
          .values(
            unsubRows.map((row) => {
              affectedContactIds.add(row.contact_id);

              return {
                action: "unsubscribed",
                contactId: row.contact_id,
                ipAddress: null,
                listId: row.list_id,
                organizationId,
                source: "sunset",
                userAgent: null,
              };
            })
          )
          .pipe(Effect.orDie);
      }
    } else if (policy.action === "opt_out") {
      const { rows: optedRows } = yield* db
        .execute<{ readonly id: string }>(sql`
          update contacts
          set opted_out_at = now(),
            updated_at = now()
          where organization_id = ${organizationId}
            and id = any(${sql.param(sunsetIds)}::text[])
            and opted_out_at is null
          returning id
        `)
        .pipe(Effect.orDie);

      if (optedRows.length > 0) {
        yield* db
          .insert(contactConsentEvents)
          .values(
            optedRows.map((row) => {
              affectedContactIds.add(row.id);

              return {
                action: "opted_out",
                contactId: row.id,
                ipAddress: null,
                listId: null,
                organizationId,
                source: "sunset",
                userAgent: null,
              };
            })
          )
          .pipe(Effect.orDie);
      }
    } else if (policy.action === "tag_only" && policy.tagId !== null) {
      const { tagId } = policy;

      const [tagStillExists] = yield* db
        .select({ id: tags.id })
        .from(tags)
        .where(and(eq(tags.organizationId, organizationId), eq(tags.id, tagId)))
        .for("key share")
        .pipe(Effect.orDie);

      if (tagStillExists !== undefined) {
        const { rows: taggedRows } = yield* db
          .execute<{ readonly contact_id: string }>(sql`
            insert into contact_tags (
              organization_id,
              contact_id,
              tag_id
            )
            select
              ${organizationId},
              cid,
              ${tagId}
            from unnest(${sql.param(sunsetIds)}::text[]) as cid
            where (
              select count(*)::int
              from contact_tags ct_cnt
              where ct_cnt.organization_id = ${organizationId}
                and ct_cnt.contact_id = cid
            ) < ${MAX_TAGS_PER_CONTACT}
            on conflict (contact_id, tag_id) do nothing
            returning contact_id
          `)
          .pipe(Effect.orDie);

        if (taggedRows.length > 0) {
          yield* db
            .insert(contactConsentEvents)
            .values(
              taggedRows.map((row) => {
                affectedContactIds.add(row.contact_id);

                return {
                  action: "sunset_tagged",
                  contactId: row.contact_id,
                  ipAddress: null,
                  listId: null,
                  organizationId,
                  source: "sunset",
                  userAgent: null,
                };
              })
            )
            .pipe(Effect.orDie);
        }
      }
    }

    const affectedIds = [...affectedContactIds];

    if (affectedIds.length > 0) {
      yield* db
        .execute(sql`
          delete from contact_sunset_warnings
          where organization_id = ${organizationId}
            and contact_id = any(${sql.param(affectedIds)}::text[])
        `)
        .pipe(Effect.orDie);
    }

    const notifications: ContactSunsettedNotification[] = [];

    for (const contactIdStr of affectedContactIds) {
      const email = emailById.get(contactIdStr);

      if (email !== undefined) {
        notifications.push({
          action: policy.action,
          contactId: ContactIdSchema.make(contactIdStr),
          email,
          inactivityDays: policy.inactivityDays,
          policyId,
          runId,
          sunsettedAt: now,
          tagId:
            policy.action === "tag_only" && policy.tagId !== null
              ? TagIdSchema.make(policy.tagId)
              : null,
        });
      }
    }

    return notifications;
  });

/**
 * Per-Organization Automated Sunset Policies, live dry-run previews, and
 * bounded batched execution in Postgres.
 */
export const SunsetPoliciesLive = Layer.effect(
  SunsetPolicies,
  Effect.gen(function* sunsetPoliciesRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    return {
      executeForOrganization: (organizationId, callbacks) =>
        Effect.gen(function* runSunsetForOrg() {
          const [orgRow] = yield* db
            .select({
              billingStatus: billingAccounts.status,
              id: organizations.id,
              suspendedAt: organizations.suspendedAt,
            })
            .from(organizations)
            .leftJoin(
              billingAccounts,
              eq(billingAccounts.id, organizations.billingAccountId)
            )
            .where(eq(organizations.id, organizationId))
            .limit(1)
            .pipe(Effect.orDie);

          if (
            orgRow === undefined ||
            orgRow.suspendedAt !== null ||
            orgRow.billingStatus === "read_only"
          ) {
            return null;
          }

          const [policyRow] = yield* db
            .select()
            .from(sunsetPolicies)
            .where(eq(sunsetPolicies.organizationId, organizationId))
            .limit(1)
            .pipe(Effect.orDie);

          if (policyRow === undefined || !policyRow.enabled) {
            return null;
          }

          const policy = yield* decodeStoredPolicy(policyRow);

          if (policy.id === null) {
            return null;
          }

          const policyId = SunsetPolicyIdSchema.make(policy.id);

          if (policy.action === "tag_only" && policy.tagId === null) {
            return null;
          }

          const candidateRunId = yield* withRandom(newSunsetPolicyRunId);

          // WARNING: serialize run creation per Organization so concurrent schedules or retries cannot overlap two active sunset runs.
          const startedRun = yield* db
            .transaction(() =>
              Effect.gen(function* claimSunsetRun() {
                yield* db
                  .execute(
                    sql`select pg_advisory_xact_lock(hashtextextended(${`sunset-policy:${organizationId}`}, 0))`
                  )
                  .pipe(Effect.orDie);

                yield* db
                  .execute(sql`
                    update sunset_policy_runs
                    set status = 'failed',
                      finished_at = now(),
                      error_detail = 'Previous run timed out before completion.'
                    where organization_id = ${organizationId}
                      and status = 'running'
                      and started_at < now() - make_interval(hours => ${STALE_RUNNING_RUN_HOURS})
                  `)
                  .pipe(Effect.orDie);

                const [activeRun] = yield* db
                  .select({ id: sunsetPolicyRuns.id })
                  .from(sunsetPolicyRuns)
                  .where(
                    and(
                      eq(sunsetPolicyRuns.organizationId, organizationId),
                      eq(sunsetPolicyRuns.status, "running")
                    )
                  )
                  .limit(1)
                  .pipe(Effect.orDie);

                if (activeRun !== undefined) {
                  return null;
                }

                const [inserted] = yield* db
                  .insert(sunsetPolicyRuns)
                  .values({
                    id: candidateRunId,
                    organizationId,
                    status: "running",
                  })
                  .returning()
                  .pipe(Effect.orDie);

                return inserted ?? null;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          if (startedRun === null) {
            return null;
          }

          const runId = SunsetPolicyRunIdSchema.make(startedRun.id);

          const baseCondition = buildBaseInactiveCondition(organizationId, {
            action: policy.action,
            engagementBasis: policy.engagementBasis,
            excludedListIds: policy.excludedListIds,
            inactivityDays: policy.inactivityDays,
            minEmailsDelivered: policy.minEmailsDelivered,
            tagId: policy.tagId,
          });

          const executeBatches = Effect.gen(function* processAllBatches() {
            // WARNING: defensively prune stale warnings before batching so Contacts who re-engaged under non-click engagement bases never get sunsetted.
            yield* db
              .execute(sql`
                delete from contact_sunset_warnings w
                where w.organization_id = ${organizationId}
                  and not exists (
                    select 1
                    from contacts c
                    inner join contact_engagement ce
                      on ce.organization_id = c.organization_id
                      and ce.contact_id = c.id
                    where c.id = w.contact_id
                      and ${baseCondition}
                  )
              `)
              .pipe(Effect.orDie);

            const { rows: snoozedRows } = yield* db
              .execute<{ readonly count: number }>(sql`
                select count(*)::int as count
                from contacts c
                inner join contact_engagement ce
                  on ce.organization_id = c.organization_id
                  and ce.contact_id = c.id
                where ${baseCondition}
                  and c.snoozed_until is not null
                  and c.snoozed_until > now()
              `)
              .pipe(Effect.orDie);

            const skippedSnoozedCount = snoozedRows[0]?.count ?? 0;

            let evaluatedCount = 0;
            let warnedCount = 0;
            let sunsettedCount = 0;
            let cursorContactId = "";

            for (;;) {
              const { rows: candidateRows } = yield* db
                .execute<{ readonly id: string }>(sql`
                  select c.id
                  from contacts c
                  inner join contact_engagement ce
                    on ce.organization_id = c.organization_id
                    and ce.contact_id = c.id
                  where ${baseCondition}
                    and (c.snoozed_until is null or c.snoozed_until <= now())
                    and (${cursorContactId === "" ? sql`true` : sql`c.id > ${cursorContactId}`})
                  order by c.id asc
                  limit ${SUNSET_BATCH_SIZE}
                `)
                .pipe(Effect.orDie);

              if (candidateRows.length === 0) {
                break;
              }

              const candidateIds = candidateRows.map((row) => row.id);
              cursorContactId = candidateIds.at(-1) ?? cursorContactId;

              const preallocatedEventIds: EventId[] = [];

              for (const _candidateId of candidateIds) {
                preallocatedEventIds.push(yield* withRandom(newEventId));
              }

              const batchResult = yield* db
                .transaction(() =>
                  Effect.gen(function* processOneBatch() {
                    // WARNING: lock matched Contacts in ascending id order first (matching ContactsLive.remove and TagsLive.attachBulk) so concurrent deletes, tag edits, and tracking clicks cannot AB-BA deadlock.
                    const { rows: lockedContacts } = yield* db
                      .execute<LockedCandidateRow>(sql`
                        select
                          c.id,
                          c.email,
                          w.warned_at,
                          w.sunset_eligible_at
                        from contacts c
                        inner join contact_engagement ce
                          on ce.organization_id = c.organization_id
                          and ce.contact_id = c.id
                        left join contact_sunset_warnings w
                          on w.organization_id = c.organization_id
                          and w.contact_id = c.id
                        where c.organization_id = ${organizationId}
                          and c.id = any(${sql.param(candidateIds)}::text[])
                          and ${baseCondition}
                          and (c.snoozed_until is null or c.snoozed_until <= now())
                        order by c.id asc
                        for no key update of c
                      `)
                      .pipe(Effect.orDie);

                    const now = yield* DateTime.now;
                    const nowMillis = DateTime.toEpochMillis(now);

                    const toWarn: LockedCandidateRow[] = [];
                    const toSunset: LockedCandidateRow[] = [];

                    for (const row of lockedContacts) {
                      if (policy.warningDaysBefore === null) {
                        toSunset.push(row);
                      } else if (row.warned_at === null) {
                        toWarn.push(row);
                      } else if (
                        row.sunset_eligible_at !== null &&
                        row.sunset_eligible_at.getTime() <= nowMillis
                      ) {
                        toSunset.push(row);
                      }
                    }

                    const warnedNotifications = yield* recordBatchWarnings(
                      db,
                      organizationId,
                      policy,
                      toWarn,
                      preallocatedEventIds
                    );

                    const sunsettedNotifications =
                      yield* applySunsetActionToBatch(
                        db,
                        organizationId,
                        policy,
                        policyId,
                        runId,
                        toSunset,
                        now
                      );

                    return {
                      evaluated: lockedContacts.length,
                      sunsetted: sunsettedNotifications,
                      warned: warnedNotifications,
                    };
                  })
                )
                .pipe(Effect.catchTag("SqlError", Effect.die));

              evaluatedCount += batchResult.evaluated;
              warnedCount += batchResult.warned.length;
              sunsettedCount += batchResult.sunsetted.length;

              if (
                callbacks?.onBatchCommitted !== undefined &&
                (batchResult.warned.length > 0 ||
                  batchResult.sunsetted.length > 0)
              ) {
                yield* callbacks.onBatchCommitted({
                  sunsetted: batchResult.sunsetted,
                  warned: batchResult.warned,
                });
              }

              if (candidateRows.length < SUNSET_BATCH_SIZE) {
                break;
              }
            }

            const [completedRun] = yield* db
              .transaction(() =>
                Effect.gen(function* finalizeSunsetRun() {
                  const [updatedRun] = yield* db
                    .update(sunsetPolicyRuns)
                    .set({
                      evaluatedCount,
                      finishedAt: sql`now()`,
                      skippedSnoozedCount,
                      status: "completed",
                      sunsettedCount,
                      warnedCount,
                    })
                    .where(
                      and(
                        eq(sunsetPolicyRuns.organizationId, organizationId),
                        eq(sunsetPolicyRuns.id, runId)
                      )
                    )
                    .returning()
                    .pipe(Effect.orDie);

                  yield* db
                    .update(sunsetPolicies)
                    .set({
                      lastRunAt: sql`now()`,
                      updatedAt: sql`now()`,
                    })
                    .where(eq(sunsetPolicies.organizationId, organizationId))
                    .pipe(Effect.orDie);

                  yield* db
                    .execute(sql`
                      delete from sunset_policy_runs
                      where organization_id = ${organizationId}
                        and id in (
                          select id
                          from sunset_policy_runs
                          where organization_id = ${organizationId}
                          order by started_at desc, id desc
                          offset ${MAX_RETAINED_RUNS_PER_ORG}
                        )
                    `)
                    .pipe(Effect.orDie);

                  return [updatedRun];
                })
              )
              .pipe(Effect.catchTag("SqlError", Effect.die));

            if (completedRun === undefined) {
              return yield* Effect.die(
                new Error("Expected finalized sunset_policy_runs row")
              );
            }

            return yield* decodeRun(toRunPayload(completedRun)).pipe(
              Effect.orDie
            );
          });

          return yield* executeBatches.pipe(
            Effect.tapCause((cause) =>
              db
                .update(sunsetPolicyRuns)
                .set({
                  errorDetail: scrubLogText(String(cause)).slice(0, 1000),
                  finishedAt: sql`now()`,
                  status: "failed",
                })
                .where(
                  and(
                    eq(sunsetPolicyRuns.organizationId, organizationId),
                    eq(sunsetPolicyRuns.id, runId)
                  )
                )
                .pipe(Effect.ignore)
            )
          );
        }),

      getState: () =>
        withRepeatableReadReadOnly(db, () =>
          Effect.gen(function* readPolicyState() {
            const organization = yield* currentOrganizationId;

            const [policyRows, runRows] = yield* Effect.all([
              db
                .select()
                .from(sunsetPolicies)
                .where(eq(sunsetPolicies.organizationId, organization))
                .limit(1)
                .pipe(Effect.orDie),
              db
                .select()
                .from(sunsetPolicyRuns)
                .where(eq(sunsetPolicyRuns.organizationId, organization))
                .orderBy(
                  desc(sunsetPolicyRuns.startedAt),
                  desc(sunsetPolicyRuns.id)
                )
                .limit(RECENT_RUNS_LIMIT)
                .pipe(Effect.orDie),
            ]);

            const [policyRow] = policyRows;

            const policy =
              policyRow === undefined
                ? defaultSunsetPolicy(organization)
                : yield* decodeStoredPolicy(policyRow);

            const recentRuns = yield* decodeRuns(
              runRows.map(toRunPayload)
            ).pipe(Effect.orDie);

            return new SunsetPolicyState({
              policy,
              recentRuns,
            });
          })
        ).pipe(Effect.catchTag("SqlError", Effect.die)),

      listEnabledOrganizationIds: () =>
        Effect.gen(function* queryEnabledOrgs() {
          const rows = yield* db
            .select({ organizationId: sunsetPolicies.organizationId })
            .from(sunsetPolicies)
            .innerJoin(
              organizations,
              eq(organizations.id, sunsetPolicies.organizationId)
            )
            .leftJoin(
              billingAccounts,
              eq(billingAccounts.id, organizations.billingAccountId)
            )
            .where(
              and(
                eq(sunsetPolicies.enabled, true),
                sql`${organizations.suspendedAt} is null`,
                sql`${billingAccounts.status} is distinct from 'read_only'`
              )
            )
            .orderBy(sunsetPolicies.organizationId)
            .pipe(Effect.orDie);

          return rows.map((row) =>
            OrganizationIdSchema.make(row.organizationId)
          );
        }),

      preview: (input) =>
        withRepeatableReadReadOnly(db, () =>
          Effect.gen(function* previewPolicy() {
            const organization = yield* currentOrganizationId;

            yield* requireTagOwnership(db, organization, input.tagId);
            yield* requireLists(db, organization, input.excludedListIds);

            return yield* computeDryRunPreview(db, organization, input);
          })
        ).pipe(Effect.catchTag("SqlError", Effect.die)),

      upsert: (input) =>
        Effect.gen(function* upsertPolicy() {
          const organization = yield* currentOrganizationId;

          if (
            input.enabled &&
            input.action === "tag_only" &&
            input.tagId === null
          ) {
            return yield* new SunsetTagRequired();
          }

          const newId = yield* withRandom(newSunsetPolicyId);

          const saved = yield* db
            .transaction(() =>
              Effect.gen(function* saveInTx() {
                yield* requireTagOwnership(db, organization, input.tagId, {
                  lock: true,
                });
                yield* requireLists(db, organization, input.excludedListIds, {
                  lock: true,
                });

                if (input.enabled && input.confirmBlastRadius !== true) {
                  const preview = yield* computeDryRunPreview(
                    db,
                    organization,
                    {
                      action: input.action,
                      engagementBasis: input.engagementBasis,
                      excludedListIds: input.excludedListIds,
                      inactivityDays: input.inactivityDays,
                      minEmailsDelivered: input.minEmailsDelivered,
                      tagId: input.tagId,
                      warningDaysBefore: input.warningDaysBefore,
                    }
                  );

                  if (preview.requiresBlastRadiusConfirmation) {
                    return yield* new SunsetBlastRadiusConfirmationRequired({
                      matchingCount: preview.matchingCount,
                      percentage: preview.percentage,
                      subscribedTotal: preview.subscribedTotal,
                    });
                  }
                }

                const [row] = yield* db
                  .insert(sunsetPolicies)
                  .values({
                    action: input.action,
                    enabled: input.enabled,
                    engagementBasis: input.engagementBasis,
                    excludedListIds: [...input.excludedListIds],
                    id: newId,
                    inactivityDays: input.inactivityDays,
                    minEmailsDelivered: input.minEmailsDelivered,
                    organizationId: organization,
                    tagId: input.tagId,
                    warningDaysBefore: input.warningDaysBefore,
                  })
                  .onConflictDoUpdate({
                    set: {
                      action: input.action,
                      enabled: input.enabled,
                      engagementBasis: input.engagementBasis,
                      excludedListIds: [...input.excludedListIds],
                      inactivityDays: input.inactivityDays,
                      minEmailsDelivered: input.minEmailsDelivered,
                      tagId: input.tagId,
                      updatedAt: sql`now()`,
                      warningDaysBefore: input.warningDaysBefore,
                    },
                    target: sunsetPolicies.organizationId,
                  })
                  .returning()
                  .pipe(Effect.orDie);

                if (row === undefined) {
                  return yield* Effect.die(
                    new Error("Expected upserted sunset_policies row")
                  );
                }

                return row;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          return yield* decodeStoredPolicy(saved);
        }),
    };
  })
);
