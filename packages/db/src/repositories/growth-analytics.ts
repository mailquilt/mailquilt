import { currentOrganizationId, GrowthAnalyticsPort } from "@repo/core";
import { GrowthAnalytics, ListNotFound } from "@repo/domain";
import { and, eq, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Schema } from "effect";

import { Database } from "../database.ts";
import {
  campaignLists,
  campaigns,
  campaignTotals,
  contacts,
  deliveryEvents,
  lists,
  subscriptions,
  suppressions,
} from "../schema.ts";
import { resolvePostgresTimeZone } from "./analytics-timezone.ts";

const decodeGrowthAnalytics = Schema.decodeUnknownEffect(GrowthAnalytics);

interface GrowthBucketRow {
  readonly bounced: number;
  readonly churned: number;
  readonly complained: number;
  readonly date: string;
  readonly new_contacts: number;
  readonly opted_out: number;
  readonly unsubscribed: number;
}

interface WindowChurnRow {
  readonly churned_count: number;
}

interface BaselineActiveRow {
  readonly baseline_active: number;
}

interface CtrRow {
  readonly delivered_sends: number;
  readonly human_clicked_sends: number;
}

interface EngagementBucketRow {
  readonly bot_clicked: number;
  readonly bounced: number;
  readonly date: string;
  readonly human_clicked: number;
  readonly opened: number;
  readonly sent: number;
}

interface ActiveCountRow {
  readonly active_count: number;
}

interface TopCampaignRow {
  readonly bot_clicks: number;
  readonly bounced: number;
  readonly clicked: number;
  readonly human_clicked: number;
  readonly id: string;
  readonly opened: number;
  readonly review_clicks: number;
  readonly sent_at: Date | string | null;
  readonly sent_count: number;
  readonly subject: string;
  readonly sync_bounced: number;
}

const roundRate = (numerator: number, denominator: number) => {
  if (denominator <= 0 || numerator <= 0) {
    return 0;
  }

  return Math.min(1, Math.round((numerator / denominator) * 10_000) / 10_000);
};

const roundSignedRate = (numerator: number, denominator: number) => {
  if (denominator <= 0) {
    return numerator > 0 ? 1 : 0;
  }

  return Math.round((numerator / denominator) * 10_000) / 10_000;
};

const toNullableDateTime = (value: Date | string | null) => {
  if (value === null) {
    return null;
  }

  return value instanceof Date
    ? DateTime.fromDateUnsafe(value)
    : DateTime.fromDateUnsafe(new Date(value));
};

const buildActiveCountQuery = ({
  listId,
  organizationId,
}: {
  readonly listId: string | undefined;
  readonly organizationId: string;
}) =>
  listId === undefined
    ? sql`
        select count(*)::int as active_count
        from ${contacts} c
        where c.organization_id = ${organizationId}
          and c.opted_out_at is null
          and exists (
            select 1
            from ${subscriptions} s
            where s.organization_id = ${organizationId}
              and s.contact_id = c.id
              and s.status = 'subscribed'
              and (s.consent_expires_at is null or s.consent_expires_at > now())
          )
          and not exists (
            select 1
            from ${suppressions} sup
            where sup.organization_id = ${organizationId}
              and (
                lower(sup.email) = lower(c.email)
                or (
                  sup.email_hash is not null
                  and c.email_hash is not null
                  and sup.email_hash = c.email_hash
                )
              )
          )
      `
    : sql`
        select count(*)::int as active_count
        from ${subscriptions} s
        join ${contacts} c
          on c.organization_id = s.organization_id
          and c.id = s.contact_id
        where s.organization_id = ${organizationId}
          and s.list_id = ${listId}
          and s.status = 'subscribed'
          and (s.consent_expires_at is null or s.consent_expires_at > now())
          and c.opted_out_at is null
          and not exists (
            select 1
            from ${suppressions} sup
            where sup.organization_id = ${organizationId}
              and (
                lower(sup.email) = lower(c.email)
                or (
                  sup.email_hash is not null
                  and c.email_hash is not null
                  and sup.email_hash = c.email_hash
                )
              )
          )
      `;

const buildBaselineActiveQuery = ({
  listId,
  organizationId,
  startTimestampIso,
}: {
  readonly listId: string | undefined;
  readonly organizationId: string;
  readonly startTimestampIso: string;
}) =>
  listId === undefined
    ? sql`
        select count(*)::int as baseline_active
        from ${contacts} c
        where c.organization_id = ${organizationId}
          and c.created_at < ${startTimestampIso}::timestamptz
          and (
            c.opted_out_at is null
            or c.opted_out_at >= ${startTimestampIso}::timestamptz
          )
          and exists (
            select 1
            from ${subscriptions} s
            where s.organization_id = ${organizationId}
              and s.contact_id = c.id
              and s.created_at < ${startTimestampIso}::timestamptz
              and (
                (
                  s.status = 'subscribed'
                  and (
                    s.consent_expires_at is null
                    or s.consent_expires_at >= ${startTimestampIso}::timestamptz
                  )
                )
                or (
                  s.status = 'unsubscribed'
                  and s.updated_at >= ${startTimestampIso}::timestamptz
                )
              )
          )
          and not exists (
            select 1
            from ${suppressions} sup
            where sup.organization_id = ${organizationId}
              and (
                lower(sup.email) = lower(c.email)
                or (
                  sup.email_hash is not null
                  and c.email_hash is not null
                  and sup.email_hash = c.email_hash
                )
              )
              and sup.created_at < ${startTimestampIso}::timestamptz
          )
      `
    : sql`
        select count(*)::int as baseline_active
        from ${subscriptions} s
        join ${contacts} c
          on c.organization_id = s.organization_id
          and c.id = s.contact_id
        where s.organization_id = ${organizationId}
          and s.list_id = ${listId}
          and s.created_at < ${startTimestampIso}::timestamptz
          and (
            (
              s.status = 'subscribed'
              and (
                s.consent_expires_at is null
                or s.consent_expires_at >= ${startTimestampIso}::timestamptz
              )
            )
            or (
              s.status = 'unsubscribed'
              and s.updated_at >= ${startTimestampIso}::timestamptz
            )
          )
          and (
            c.opted_out_at is null
            or c.opted_out_at >= ${startTimestampIso}::timestamptz
          )
          and not exists (
            select 1
            from ${suppressions} sup
            where sup.organization_id = ${organizationId}
              and (
                lower(sup.email) = lower(c.email)
                or (
                  sup.email_hash is not null
                  and c.email_hash is not null
                  and sup.email_hash = c.email_hash
                )
              )
              and sup.created_at < ${startTimestampIso}::timestamptz
          )
      `;

const summarizeGrowthRows = (rows: readonly GrowthBucketRow[]) => {
  let newContacts = 0;
  let unsubscribed = 0;
  let optedOut = 0;
  let bounced = 0;
  let complained = 0;

  const series = rows.map((row) => {
    const netGrowth = row.new_contacts - row.churned;

    newContacts += row.new_contacts;
    unsubscribed += row.unsubscribed;
    optedOut += row.opted_out;
    bounced += row.bounced;
    complained += row.complained;

    return {
      bounced: row.bounced,
      complained: row.complained,
      date: row.date,
      netGrowth,
      newContacts: row.new_contacts,
      optedOut: row.opted_out,
      unsubscribed: row.unsubscribed,
    };
  });

  return { bounced, complained, newContacts, optedOut, series, unsubscribed };
};

const summarizeEngagementRows = (rows: readonly EngagementBucketRow[]) => {
  let totalSent = 0;
  let totalOpened = 0;
  let totalHumanClicked = 0;
  let totalBotClicked = 0;

  const series = rows.map((row) => {
    totalSent += row.sent;
    totalOpened += row.opened;
    totalHumanClicked += row.human_clicked;
    totalBotClicked += row.bot_clicked;

    return {
      botClicked: row.bot_clicked,
      bounced: row.bounced,
      date: row.date,
      humanClicked: row.human_clicked,
      opened: row.opened,
      sent: row.sent,
    };
  });

  return { series, totalBotClicked, totalHumanClicked, totalOpened, totalSent };
};

const buildTopCampaignsQuery = ({
  endExclusiveTimestampIso,
  listId,
  organizationId,
  startTimestampIso,
}: {
  readonly endExclusiveTimestampIso: string;
  readonly listId: string | undefined;
  readonly organizationId: string;
  readonly startTimestampIso: string;
}) =>
  listId === undefined
    ? sql`
        select
          c.id,
          c.subject,
          c.sent_at,
          coalesce(ct.sent, c.recipients_sent)::int as sent_count,
          coalesce(ct.bounced, 0)::int as bounced,
          coalesce(ct.sync_bounced, 0)::int as sync_bounced,
          coalesce(ct.opened, 0)::int as opened,
          coalesce(ct.clicked, 0)::int as clicked,
          coalesce(ct.human_clicked, 0)::int as human_clicked,
          coalesce(ct.bot_clicks, 0)::int as bot_clicks,
          coalesce(ct.review_clicks, 0)::int as review_clicks
        from ${campaigns} c
        left join ${campaignTotals} ct
          on ct.organization_id = c.organization_id
          and ct.campaign_id = c.id
        where c.organization_id = ${organizationId}
          and c.status = 'sent'
          and c.sent_at >= ${startTimestampIso}::timestamptz
          and c.sent_at < ${endExclusiveTimestampIso}::timestamptz
        order by
          case
            when greatest(0, coalesce(ct.sent, c.recipients_sent) - greatest(0, coalesce(ct.bounced, 0) - coalesce(ct.sync_bounced, 0))) > 0
              then (
                case
                  when coalesce(ct.human_clicked, 0) = 0
                    and coalesce(ct.bot_clicks, 0) = 0
                    and coalesce(ct.review_clicks, 0) = 0
                    and coalesce(ct.clicked, 0) > 0
                    then coalesce(ct.clicked, 0)
                  else coalesce(ct.human_clicked, 0)
                end
              )::double precision
              / greatest(0, coalesce(ct.sent, c.recipients_sent) - greatest(0, coalesce(ct.bounced, 0) - coalesce(ct.sync_bounced, 0)))::double precision
            else 0
          end desc,
          coalesce(ct.sent, c.recipients_sent) desc,
          c.sent_at desc nulls last,
          c.id desc
        limit 10
      `
    : sql`
        select
          c.id,
          c.subject,
          c.sent_at,
          coalesce(ct.sent, c.recipients_sent)::int as sent_count,
          coalesce(ct.bounced, 0)::int as bounced,
          coalesce(ct.sync_bounced, 0)::int as sync_bounced,
          coalesce(ct.opened, 0)::int as opened,
          coalesce(ct.clicked, 0)::int as clicked,
          coalesce(ct.human_clicked, 0)::int as human_clicked,
          coalesce(ct.bot_clicks, 0)::int as bot_clicks,
          coalesce(ct.review_clicks, 0)::int as review_clicks
        from ${campaigns} c
        left join ${campaignTotals} ct
          on ct.organization_id = c.organization_id
          and ct.campaign_id = c.id
        where c.organization_id = ${organizationId}
          and c.status = 'sent'
          and c.sent_at >= ${startTimestampIso}::timestamptz
          and c.sent_at < ${endExclusiveTimestampIso}::timestamptz
          and exists (
            select 1
            from ${campaignLists} cl
            where cl.organization_id = ${organizationId}
              and cl.campaign_id = c.id
              and cl.list_id = ${listId}
              and not cl.excluded
          )
        order by
          case
            when greatest(0, coalesce(ct.sent, c.recipients_sent) - greatest(0, coalesce(ct.bounced, 0) - coalesce(ct.sync_bounced, 0))) > 0
              then (
                case
                  when coalesce(ct.human_clicked, 0) = 0
                    and coalesce(ct.bot_clicks, 0) = 0
                    and coalesce(ct.review_clicks, 0) = 0
                    and coalesce(ct.clicked, 0) > 0
                    then coalesce(ct.clicked, 0)
                  else coalesce(ct.human_clicked, 0)
                end
              )::double precision
              / greatest(0, coalesce(ct.sent, c.recipients_sent) - greatest(0, coalesce(ct.bounced, 0) - coalesce(ct.sync_bounced, 0)))::double precision
            else 0
          end desc,
          coalesce(ct.sent, c.recipients_sent) desc,
          c.sent_at desc nulls last,
          c.id desc
        limit 10
      `;

const mapTopCampaignRow = (row: TopCampaignRow) => {
  const asyncBounced = Math.max(0, row.bounced - row.sync_bounced);
  const delivered = Math.max(0, row.sent_count - asyncBounced);

  const effectiveHumanClicked =
    row.human_clicked === 0 &&
    row.bot_clicks === 0 &&
    row.review_clicks === 0 &&
    row.clicked > 0
      ? row.clicked
      : row.human_clicked;

  return {
    humanClickRate: roundRate(effectiveHumanClicked, delivered),
    id: row.id,
    name: row.subject,
    openRate: roundRate(row.opened, delivered),
    sentAt: toNullableDateTime(row.sent_at),
    sentCount: row.sent_count,
  };
};

/**
 * Postgres implementation of `GrowthAnalyticsPort`. Every query is scoped
 * strictly to `CurrentOrganization` with half-open `[startInstantUtc, endExclusiveInstantUtc)`
 * `timestamptz` bounds (preserving index scans and `delivery_events` partition
 * pruning) and timezone-aware `generate_series` daily bucketing.
 */
export const GrowthAnalyticsLive = Layer.effect(
  GrowthAnalyticsPort,
  Effect.gen(function* growthAnalyticsRepository() {
    const db = yield* Database;

    return {
      getGrowthAnalytics: ({ listId, range }) =>
        Effect.gen(function* queryGrowthAnalytics() {
          const organizationId = yield* currentOrganizationId;
          const timeZone = yield* resolvePostgresTimeZone(db, range.timeZone);

          if (listId !== undefined) {
            const [listRow] = yield* db
              .select({ id: lists.id })
              .from(lists)
              .where(
                and(
                  eq(lists.organizationId, organizationId),
                  eq(lists.id, listId)
                )
              )
              .limit(1)
              .pipe(Effect.orDie);

            if (listRow === undefined) {
              return yield* new ListNotFound();
            }
          }

          const startTimestampIso = range.startInstantUtc.toISOString();

          const endExclusiveTimestampIso =
            range.endExclusiveInstantUtc.toISOString();

          const startDateStr = range.from;
          const endDateStr = range.to;

          const activeCountQuery = buildActiveCountQuery({
            listId,
            organizationId,
          });

          const growthSeriesQuery =
            listId === undefined
              ? sql`
                  with days as (
                    select generate_series(${startDateStr}::date, ${endDateStr}::date, interval '1 day')::date as day
                  ),
                  new_contacts as (
                    select
                      (c.created_at at time zone ${timeZone}::text)::date as day,
                      count(*)::int as total
                    from ${contacts} c
                    where c.organization_id = ${organizationId}
                      and c.created_at >= ${startTimestampIso}::timestamptz
                      and c.created_at < ${endExclusiveTimestampIso}::timestamptz
                    group by 1
                  ),
                  unsub_rows as (
                    select distinct
                      (s.updated_at at time zone ${timeZone}::text)::date as day,
                      s.contact_id
                    from ${subscriptions} s
                    where s.organization_id = ${organizationId}
                      and s.status = 'unsubscribed'
                      and s.updated_at >= ${startTimestampIso}::timestamptz
                      and s.updated_at < ${endExclusiveTimestampIso}::timestamptz
                  ),
                  unsubs as (
                    select day, count(*)::int as total
                    from unsub_rows
                    group by 1
                  ),
                  opt_out_rows as (
                    select distinct
                      (c.opted_out_at at time zone ${timeZone}::text)::date as day,
                      c.id as contact_id
                    from ${contacts} c
                    where c.organization_id = ${organizationId}
                      and c.opted_out_at is not null
                      and c.opted_out_at >= ${startTimestampIso}::timestamptz
                      and c.opted_out_at < ${endExclusiveTimestampIso}::timestamptz
                  ),
                  opt_outs as (
                    select day, count(*)::int as total
                    from opt_out_rows
                    group by 1
                  ),
                  sup_rows as (
                    select distinct
                      (sup.created_at at time zone ${timeZone}::text)::date as day,
                      coalesce(c.id, 'email:' || lower(sup.email), 'hash:' || sup.email_hash) as subject_key,
                      sup.reason
                    from ${suppressions} sup
                    left join ${contacts} c
                      on c.organization_id = sup.organization_id
                      and (
                        lower(c.email) = lower(sup.email)
                        or (
                          sup.email_hash is not null
                          and c.email_hash is not null
                          and sup.email_hash = c.email_hash
                        )
                      )
                    where sup.organization_id = ${organizationId}
                      and sup.reason in ('hard-bounce', 'soft-bounce', 'complaint')
                      and sup.created_at >= ${startTimestampIso}::timestamptz
                      and sup.created_at < ${endExclusiveTimestampIso}::timestamptz
                  ),
                  sups as (
                    select
                      day,
                      count(distinct subject_key) filter (where reason in ('hard-bounce', 'soft-bounce'))::int as bounced,
                      count(distinct subject_key) filter (where reason = 'complaint')::int as complained
                    from sup_rows
                    group by 1
                  ),
                  daily_churn as (
                    select day, count(distinct subject_key)::int as churned
                    from (
                      select day, contact_id as subject_key from unsub_rows
                      union
                      select day, contact_id as subject_key from opt_out_rows
                      union
                      select day, subject_key from sup_rows
                    ) ch
                    group by 1
                  )
                  select
                    to_char(d.day, 'YYYY-MM-DD') as date,
                    coalesce(nc.total, 0)::int as new_contacts,
                    coalesce(u.total, 0)::int as unsubscribed,
                    coalesce(o.total, 0)::int as opted_out,
                    coalesce(sp.bounced, 0)::int as bounced,
                    coalesce(sp.complained, 0)::int as complained,
                    coalesce(dc.churned, 0)::int as churned
                  from days d
                  left join new_contacts nc on nc.day = d.day
                  left join unsubs u on u.day = d.day
                  left join opt_outs o on o.day = d.day
                  left join sups sp on sp.day = d.day
                  left join daily_churn dc on dc.day = d.day
                  order by d.day asc
                `
              : sql`
                  with days as (
                    select generate_series(${startDateStr}::date, ${endDateStr}::date, interval '1 day')::date as day
                  ),
                  new_contacts as (
                    select
                      (s.created_at at time zone ${timeZone}::text)::date as day,
                      count(*)::int as total
                    from ${subscriptions} s
                    where s.organization_id = ${organizationId}
                      and s.list_id = ${listId}
                      and s.status in ('subscribed', 'unsubscribed')
                      and s.created_at >= ${startTimestampIso}::timestamptz
                      and s.created_at < ${endExclusiveTimestampIso}::timestamptz
                    group by 1
                  ),
                  unsub_rows as (
                    select distinct
                      (s.updated_at at time zone ${timeZone}::text)::date as day,
                      s.contact_id
                    from ${subscriptions} s
                    where s.organization_id = ${organizationId}
                      and s.list_id = ${listId}
                      and s.status = 'unsubscribed'
                      and s.updated_at >= ${startTimestampIso}::timestamptz
                      and s.updated_at < ${endExclusiveTimestampIso}::timestamptz
                  ),
                  unsubs as (
                    select day, count(*)::int as total
                    from unsub_rows
                    group by 1
                  ),
                  opt_out_rows as (
                    select distinct
                      (c.opted_out_at at time zone ${timeZone}::text)::date as day,
                      c.id as contact_id
                    from ${contacts} c
                    join ${subscriptions} s
                      on s.organization_id = c.organization_id
                      and s.contact_id = c.id
                    where c.organization_id = ${organizationId}
                      and s.list_id = ${listId}
                      and c.opted_out_at is not null
                      and c.opted_out_at >= ${startTimestampIso}::timestamptz
                      and c.opted_out_at < ${endExclusiveTimestampIso}::timestamptz
                  ),
                  opt_outs as (
                    select day, count(*)::int as total
                    from opt_out_rows
                    group by 1
                  ),
                  sup_rows as (
                    select distinct
                      (sup.created_at at time zone ${timeZone}::text)::date as day,
                      c.id as contact_id,
                      sup.reason
                    from ${suppressions} sup
                    join ${contacts} c
                      on c.organization_id = sup.organization_id
                      and (
                        lower(c.email) = lower(sup.email)
                        or (
                          sup.email_hash is not null
                          and c.email_hash is not null
                          and sup.email_hash = c.email_hash
                        )
                      )
                    join ${subscriptions} s
                      on s.organization_id = c.organization_id
                      and s.contact_id = c.id
                    where sup.organization_id = ${organizationId}
                      and s.list_id = ${listId}
                      and sup.reason in ('hard-bounce', 'soft-bounce', 'complaint')
                      and sup.created_at >= ${startTimestampIso}::timestamptz
                      and sup.created_at < ${endExclusiveTimestampIso}::timestamptz
                  ),
                  sups as (
                    select
                      day,
                      count(distinct contact_id) filter (where reason in ('hard-bounce', 'soft-bounce'))::int as bounced,
                      count(distinct contact_id) filter (where reason = 'complaint')::int as complained
                    from sup_rows
                    group by 1
                  ),
                  daily_churn as (
                    select day, count(distinct contact_id)::int as churned
                    from (
                      select day, contact_id from unsub_rows
                      union
                      select day, contact_id from opt_out_rows
                      union
                      select day, contact_id from sup_rows
                    ) ch
                    group by 1
                  )
                  select
                    to_char(d.day, 'YYYY-MM-DD') as date,
                    coalesce(nc.total, 0)::int as new_contacts,
                    coalesce(u.total, 0)::int as unsubscribed,
                    coalesce(o.total, 0)::int as opted_out,
                    coalesce(sp.bounced, 0)::int as bounced,
                    coalesce(sp.complained, 0)::int as complained,
                    coalesce(dc.churned, 0)::int as churned
                  from days d
                  left join new_contacts nc on nc.day = d.day
                  left join unsubs u on u.day = d.day
                  left join opt_outs o on o.day = d.day
                  left join sups sp on sp.day = d.day
                  left join daily_churn dc on dc.day = d.day
                  order by d.day asc
                `;

          const windowChurnQuery =
            listId === undefined
              ? sql`
                  select count(distinct subject_key)::int as churned_count
                  from (
                    select s.contact_id as subject_key
                    from ${subscriptions} s
                    where s.organization_id = ${organizationId}
                      and s.status = 'unsubscribed'
                      and s.updated_at >= ${startTimestampIso}::timestamptz
                      and s.updated_at < ${endExclusiveTimestampIso}::timestamptz
                    union
                    select c.id as subject_key
                    from ${contacts} c
                    where c.organization_id = ${organizationId}
                      and c.opted_out_at is not null
                      and c.opted_out_at >= ${startTimestampIso}::timestamptz
                      and c.opted_out_at < ${endExclusiveTimestampIso}::timestamptz
                    union
                    select coalesce(c.id, 'email:' || lower(sup.email), 'hash:' || sup.email_hash) as subject_key
                    from ${suppressions} sup
                    left join ${contacts} c
                      on c.organization_id = sup.organization_id
                      and (
                        lower(c.email) = lower(sup.email)
                        or (
                          sup.email_hash is not null
                          and c.email_hash is not null
                          and sup.email_hash = c.email_hash
                        )
                      )
                    where sup.organization_id = ${organizationId}
                      and sup.reason in ('hard-bounce', 'soft-bounce', 'complaint')
                      and sup.created_at >= ${startTimestampIso}::timestamptz
                      and sup.created_at < ${endExclusiveTimestampIso}::timestamptz
                  ) ch
                `
              : sql`
                  select count(distinct contact_id)::int as churned_count
                  from (
                    select s.contact_id
                    from ${subscriptions} s
                    where s.organization_id = ${organizationId}
                      and s.list_id = ${listId}
                      and s.status = 'unsubscribed'
                      and s.updated_at >= ${startTimestampIso}::timestamptz
                      and s.updated_at < ${endExclusiveTimestampIso}::timestamptz
                    union
                    select c.id as contact_id
                    from ${contacts} c
                    join ${subscriptions} s
                      on s.organization_id = c.organization_id
                      and s.contact_id = c.id
                    where c.organization_id = ${organizationId}
                      and s.list_id = ${listId}
                      and c.opted_out_at is not null
                      and c.opted_out_at >= ${startTimestampIso}::timestamptz
                      and c.opted_out_at < ${endExclusiveTimestampIso}::timestamptz
                    union
                    select c.id as contact_id
                    from ${suppressions} sup
                    join ${contacts} c
                      on c.organization_id = sup.organization_id
                      and (
                        lower(c.email) = lower(sup.email)
                        or (
                          sup.email_hash is not null
                          and c.email_hash is not null
                          and sup.email_hash = c.email_hash
                        )
                      )
                    join ${subscriptions} s
                      on s.organization_id = c.organization_id
                      and s.contact_id = c.id
                    where sup.organization_id = ${organizationId}
                      and s.list_id = ${listId}
                      and sup.reason in ('hard-bounce', 'soft-bounce', 'complaint')
                      and sup.created_at >= ${startTimestampIso}::timestamptz
                      and sup.created_at < ${endExclusiveTimestampIso}::timestamptz
                  ) ch
                `;

          const baselineActiveQuery = buildBaselineActiveQuery({
            listId,
            organizationId,
            startTimestampIso,
          });

          const ctrQuery =
            listId === undefined
              ? sql`
                  with sent_targets as (
                    select distinct
                      coalesce(de.campaign_id, '') as campaign_id,
                      coalesce(de.automation_run_id, '') as automation_run_id,
                      coalesce(de.automation_step_id, '') as automation_step_id,
                      de.contact_id
                    from ${deliveryEvents} de
                    where de.organization_id = ${organizationId}
                      and de.occurred_at >= ${startTimestampIso}::timestamptz
                      and de.occurred_at < ${endExclusiveTimestampIso}::timestamptz
                      and de.kind = 'sent'
                  ),
                  bounced_targets as (
                    select distinct
                      coalesce(de.campaign_id, '') as campaign_id,
                      coalesce(de.automation_run_id, '') as automation_run_id,
                      coalesce(de.automation_step_id, '') as automation_step_id,
                      de.contact_id
                    from ${deliveryEvents} de
                    where de.organization_id = ${organizationId}
                      and de.occurred_at >= ${startTimestampIso}::timestamptz
                      and de.occurred_at < ${endExclusiveTimestampIso}::timestamptz
                      and de.kind in ('bounced', 'soft-bounced')
                  ),
                  delivered_targets as (
                    select st.*
                    from sent_targets st
                    left join bounced_targets bt
                      on bt.campaign_id = st.campaign_id
                      and bt.automation_run_id = st.automation_run_id
                      and bt.automation_step_id = st.automation_step_id
                      and bt.contact_id = st.contact_id
                    where bt.contact_id is null
                  ),
                  human_clicked_targets as (
                    select distinct
                      coalesce(de.campaign_id, '') as campaign_id,
                      coalesce(de.automation_run_id, '') as automation_run_id,
                      coalesce(de.automation_step_id, '') as automation_step_id,
                      de.contact_id
                    from ${deliveryEvents} de
                    where de.organization_id = ${organizationId}
                      and de.occurred_at >= ${startTimestampIso}::timestamptz
                      and de.occurred_at < ${endExclusiveTimestampIso}::timestamptz
                      and de.kind = 'clicked'
                      and (de.click_classification = 'human' or de.click_classification is null)
                  )
                  select
                    (select count(*)::int from delivered_targets) as delivered_sends,
                    (
                      select count(*)::int
                      from delivered_targets dt
                      inner join human_clicked_targets hc
                        on hc.campaign_id = dt.campaign_id
                        and hc.automation_run_id = dt.automation_run_id
                        and hc.automation_step_id = dt.automation_step_id
                        and hc.contact_id = dt.contact_id
                    ) as human_clicked_sends
                `
              : sql`
                  with sent_targets as (
                    select distinct
                      coalesce(de.campaign_id, '') as campaign_id,
                      coalesce(de.automation_run_id, '') as automation_run_id,
                      coalesce(de.automation_step_id, '') as automation_step_id,
                      de.contact_id
                    from ${deliveryEvents} de
                    where de.organization_id = ${organizationId}
                      and de.occurred_at >= ${startTimestampIso}::timestamptz
                      and de.occurred_at < ${endExclusiveTimestampIso}::timestamptz
                      and de.kind = 'sent'
                      and exists (
                        select 1
                        from ${subscriptions} s
                        where s.organization_id = ${organizationId}
                          and s.list_id = ${listId}
                          and s.contact_id = de.contact_id
                      )
                  ),
                  bounced_targets as (
                    select distinct
                      coalesce(de.campaign_id, '') as campaign_id,
                      coalesce(de.automation_run_id, '') as automation_run_id,
                      coalesce(de.automation_step_id, '') as automation_step_id,
                      de.contact_id
                    from ${deliveryEvents} de
                    where de.organization_id = ${organizationId}
                      and de.occurred_at >= ${startTimestampIso}::timestamptz
                      and de.occurred_at < ${endExclusiveTimestampIso}::timestamptz
                      and de.kind in ('bounced', 'soft-bounced')
                      and exists (
                        select 1
                        from ${subscriptions} s
                        where s.organization_id = ${organizationId}
                          and s.list_id = ${listId}
                          and s.contact_id = de.contact_id
                      )
                  ),
                  delivered_targets as (
                    select st.*
                    from sent_targets st
                    left join bounced_targets bt
                      on bt.campaign_id = st.campaign_id
                      and bt.automation_run_id = st.automation_run_id
                      and bt.automation_step_id = st.automation_step_id
                      and bt.contact_id = st.contact_id
                    where bt.contact_id is null
                  ),
                  human_clicked_targets as (
                    select distinct
                      coalesce(de.campaign_id, '') as campaign_id,
                      coalesce(de.automation_run_id, '') as automation_run_id,
                      coalesce(de.automation_step_id, '') as automation_step_id,
                      de.contact_id
                    from ${deliveryEvents} de
                    where de.organization_id = ${organizationId}
                      and de.occurred_at >= ${startTimestampIso}::timestamptz
                      and de.occurred_at < ${endExclusiveTimestampIso}::timestamptz
                      and de.kind = 'clicked'
                      and (de.click_classification = 'human' or de.click_classification is null)
                      and exists (
                        select 1
                        from ${subscriptions} s
                        where s.organization_id = ${organizationId}
                          and s.list_id = ${listId}
                          and s.contact_id = de.contact_id
                      )
                  )
                  select
                    (select count(*)::int from delivered_targets) as delivered_sends,
                    (
                      select count(*)::int
                      from delivered_targets dt
                      inner join human_clicked_targets hc
                        on hc.campaign_id = dt.campaign_id
                        and hc.automation_run_id = dt.automation_run_id
                        and hc.automation_step_id = dt.automation_step_id
                        and hc.contact_id = dt.contact_id
                    ) as human_clicked_sends
                `;

          const engagementSeriesQuery =
            listId === undefined
              ? sql`
                  with days as (
                    select generate_series(${startDateStr}::date, ${endDateStr}::date, interval '1 day')::date as day
                  ),
                  events as (
                    select
                      (de.occurred_at at time zone ${timeZone}::text)::date as day,
                      count(*) filter (where de.kind = 'sent')::int as sent,
                      count(*) filter (where de.kind = 'opened')::int as opened,
                      count(*) filter (where de.kind = 'clicked' and (de.click_classification = 'human' or de.click_classification is null))::int as human_clicked,
                      count(*) filter (where de.kind = 'clicked' and de.click_classification in ('bot', 'review'))::int as bot_clicked,
                      count(*) filter (where de.kind in ('bounced', 'soft-bounced'))::int as bounced
                    from ${deliveryEvents} de
                    where de.organization_id = ${organizationId}
                      and de.occurred_at >= ${startTimestampIso}::timestamptz
                      and de.occurred_at < ${endExclusiveTimestampIso}::timestamptz
                    group by 1
                  )
                  select
                    to_char(d.day, 'YYYY-MM-DD') as date,
                    coalesce(e.sent, 0)::int as sent,
                    coalesce(e.opened, 0)::int as opened,
                    coalesce(e.human_clicked, 0)::int as human_clicked,
                    coalesce(e.bot_clicked, 0)::int as bot_clicked,
                    coalesce(e.bounced, 0)::int as bounced
                  from days d
                  left join events e on e.day = d.day
                  order by d.day asc
                `
              : sql`
                  with days as (
                    select generate_series(${startDateStr}::date, ${endDateStr}::date, interval '1 day')::date as day
                  ),
                  events as (
                    select
                      (de.occurred_at at time zone ${timeZone}::text)::date as day,
                      count(*) filter (where de.kind = 'sent')::int as sent,
                      count(*) filter (where de.kind = 'opened')::int as opened,
                      count(*) filter (where de.kind = 'clicked' and (de.click_classification = 'human' or de.click_classification is null))::int as human_clicked,
                      count(*) filter (where de.kind = 'clicked' and de.click_classification in ('bot', 'review'))::int as bot_clicked,
                      count(*) filter (where de.kind in ('bounced', 'soft-bounced'))::int as bounced
                    from ${deliveryEvents} de
                    where de.organization_id = ${organizationId}
                      and de.occurred_at >= ${startTimestampIso}::timestamptz
                      and de.occurred_at < ${endExclusiveTimestampIso}::timestamptz
                      and exists (
                        select 1
                        from ${subscriptions} s
                        where s.organization_id = ${organizationId}
                          and s.list_id = ${listId}
                          and s.contact_id = de.contact_id
                      )
                    group by 1
                  )
                  select
                    to_char(d.day, 'YYYY-MM-DD') as date,
                    coalesce(e.sent, 0)::int as sent,
                    coalesce(e.opened, 0)::int as opened,
                    coalesce(e.human_clicked, 0)::int as human_clicked,
                    coalesce(e.bot_clicked, 0)::int as bot_clicked,
                    coalesce(e.bounced, 0)::int as bounced
                  from days d
                  left join events e on e.day = d.day
                  order by d.day asc
                `;

          const topCampaignsQuery = buildTopCampaignsQuery({
            endExclusiveTimestampIso,
            listId,
            organizationId,
            startTimestampIso,
          });

          const [
            activeResult,
            growthResult,
            engagementResult,
            topResult,
            windowChurnResult,
            ctrResult,
            baselineActiveResult,
          ] = yield* Effect.all([
            db.execute<ActiveCountRow>(activeCountQuery).pipe(Effect.orDie),
            db.execute<GrowthBucketRow>(growthSeriesQuery).pipe(Effect.orDie),
            db
              .execute<EngagementBucketRow>(engagementSeriesQuery)
              .pipe(Effect.orDie),
            db.execute<TopCampaignRow>(topCampaignsQuery).pipe(Effect.orDie),
            db.execute<WindowChurnRow>(windowChurnQuery).pipe(Effect.orDie),
            db.execute<CtrRow>(ctrQuery).pipe(Effect.orDie),
            range.isHistorical
              ? db
                  .execute<BaselineActiveRow>(baselineActiveQuery)
                  .pipe(Effect.orDie)
              : Effect.succeed(null),
          ]);

          const activeSubscribedContacts =
            activeResult.rows[0]?.active_count ?? 0;

          const windowChurned = windowChurnResult.rows[0]?.churned_count ?? 0;
          const deliveredSends = ctrResult.rows[0]?.delivered_sends ?? 0;
          const humanClickedSends = ctrResult.rows[0]?.human_clicked_sends ?? 0;

          const {
            bounced: bouncedTotal,
            complained: complainedTotal,
            newContacts: newContactsTotal,
            optedOut: optedOutTotal,
            series: growthSeries,
            unsubscribed: unsubscribedTotal,
          } = summarizeGrowthRows(growthResult.rows);

          const {
            series: engagementSeries,
            totalBotClicked,
            totalHumanClicked,
            totalOpened,
            totalSent,
          } = summarizeEngagementRows(engagementResult.rows);

          const netDelta = newContactsTotal - windowChurned;

          const baselineActive =
            baselineActiveResult === null
              ? Math.max(0, activeSubscribedContacts - netDelta)
              : (baselineActiveResult.rows[0]?.baseline_active ?? 0);

          const topCampaigns = topResult.rows.map(mapTopCampaignRow);

          return yield* decodeGrowthAnalytics({
            engagementSeries,
            from: range.from,
            growthSeries,
            listId: listId ?? null,
            summary: {
              activeSubscribedContacts,
              bounced: bouncedTotal,
              complained: complainedTotal,
              growthRate: roundSignedRate(netDelta, baselineActive),
              netDelta,
              newContacts: newContactsTotal,
              optedOut: optedOutTotal,
              totalBotClicked,
              totalHumanClicked,
              totalOpened,
              totalSent,
              unsubscribed: unsubscribedTotal,
              verifiedHumanCtr: roundRate(humanClickedSends, deliveredSends),
            },
            timeZone,
            to: range.to,
            topCampaigns,
            windowDays: range.windowDays,
          }).pipe(Effect.orDie);
        }),
    };
  })
);
