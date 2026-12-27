import { currentOrganizationId, TransactionalAnalyticsPort } from "@repo/core";
import { addCalendarDays, TransactionalAnalytics } from "@repo/domain";
import { sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Schema } from "effect";

import { Database } from "../database.ts";
import { templates, transactionalMessages } from "../schema.ts";
import { resolvePostgresTimeZone } from "./analytics-timezone.ts";

const decodeTransactionalAnalytics = Schema.decodeUnknownEffect(
  TransactionalAnalytics
);

const ROLLING_WINDOW_LOOKBACK_DAYS = 6;

interface TransactionalDailyRow {
  readonly date: string;
  readonly delivered: number;
  readonly failed: number;
  readonly hard_bounced: number;
  readonly rolling_average_7d: number;
  readonly sent: number;
}

interface TransactionalTemplateRow {
  readonly delivered: number;
  readonly failed: number;
  readonly hard_bounced: number;
  readonly sent: number;
  readonly template_id: string | null;
  readonly template_name: string | null;
}

const roundRate = (numerator: number, denominator: number) => {
  if (denominator <= 0 || numerator <= 0) {
    return 0;
  }

  return Math.min(1, Math.round((numerator / denominator) * 10_000) / 10_000);
};

const roundOneDecimal = (value: number) => Math.round(value * 10) / 10;

const resolveLookbackStartUtc = (
  lookbackFrom: string,
  timeZone: string,
  fallbackStart: Date
) =>
  DateTime.makeZoned(`${lookbackFrom}T00:00:00`, {
    adjustForTimeZone: true,
    disambiguation: "compatible",
    timeZone,
  }).pipe(
    Option.map((zoned) => DateTime.toDateUtc(DateTime.toUtc(zoned))),
    Option.getOrElse(() => fallbackStart)
  );

const summarizeDailyRows = (
  rows: readonly TransactionalDailyRow[],
  windowDays: number
) => {
  let sent = 0;
  let delivered = 0;
  let failed = 0;
  let hardBounced = 0;
  let zeroIssueDays = 0;

  const daily = rows.map((row) => {
    sent += row.sent;
    delivered += row.delivered;
    failed += row.failed;
    hardBounced += row.hard_bounced;

    if (row.failed === 0 && row.hard_bounced === 0) {
      zeroIssueDays += 1;
    }

    return {
      date: row.date,
      delivered: row.delivered,
      failed: row.failed,
      hardBounced: row.hard_bounced,
      rollingAverage7d: roundOneDecimal(Number(row.rolling_average_7d)),
      sent: row.sent,
    };
  });

  return {
    daily,
    summary: {
      averagePerDay: windowDays > 0 ? roundOneDecimal(sent / windowDays) : 0,
      delivered,
      deliveryRate: roundRate(delivered, sent),
      failed,
      hardBounced,
      sent,
      zeroIssueDays,
    },
  };
};

/**
 * Postgres implementation of `TransactionalAnalyticsPort`. Every query is
 * strictly scoped to `CurrentOrganization`, excludes sandbox dry-runs and
 * scheduled/queued/sending/cancelled messages, bounds timestamps by half-open
 * `[startInstantUtc, endExclusiveInstantUtc)` instants, and buckets daily in
 * `range.timeZone`.
 */
export const TransactionalAnalyticsLive = Layer.effect(
  TransactionalAnalyticsPort,
  Effect.gen(function* transactionalAnalyticsRepository() {
    const db = yield* Database;

    return {
      getTransactionalAnalytics: ({ range }) =>
        Effect.gen(function* queryTransactionalAnalytics() {
          const organizationId = yield* currentOrganizationId;
          const timeZone = yield* resolvePostgresTimeZone(db, range.timeZone);
          const startTimestampIso = range.startInstantUtc.toISOString();

          const endExclusiveTimestampIso =
            range.endExclusiveInstantUtc.toISOString();

          const lookbackFrom = addCalendarDays(
            range.from,
            -ROLLING_WINDOW_LOOKBACK_DAYS
          );

          const lookbackStartIso = resolveLookbackStartUtc(
            lookbackFrom,
            timeZone,
            range.startInstantUtc
          ).toISOString();

          const startDateStr = range.from;
          const endDateStr = range.to;

          const dailyQuery = sql`
            with days as (
              select generate_series(${lookbackFrom}::date, ${endDateStr}::date, interval '1 day')::date as day
            ),
            bucketed as (
              select
                (coalesce(tm.sent_at, tm.failed_at) at time zone ${timeZone}::text)::date as day,
                count(*)::int as sent,
                count(*) filter (where tm.status = 'sent' and tm.hard_bounced_at is null)::int as delivered,
                count(*) filter (where tm.status = 'failed')::int as failed,
                count(*) filter (where tm.status = 'sent' and tm.hard_bounced_at is not null)::int as hard_bounced
              from ${transactionalMessages} tm
              where tm.organization_id = ${organizationId}
                and tm.sandbox = false
                and (
                  (
                    tm.status = 'sent'
                    and tm.sent_at >= ${lookbackStartIso}::timestamptz
                    and tm.sent_at < ${endExclusiveTimestampIso}::timestamptz
                  )
                  or (
                    tm.status = 'failed'
                    and tm.failed_at >= ${lookbackStartIso}::timestamptz
                    and tm.failed_at < ${endExclusiveTimestampIso}::timestamptz
                  )
                )
              group by 1
            ),
            daily_with_rolling as (
              select
                d.day,
                coalesce(b.sent, 0)::int as sent,
                coalesce(b.delivered, 0)::int as delivered,
                coalesce(b.failed, 0)::int as failed,
                coalesce(b.hard_bounced, 0)::int as hard_bounced,
                round(
                  avg(coalesce(b.sent, 0)) over (
                    order by d.day asc
                    rows between 6 preceding and current row
                  ),
                  1
                )::double precision as rolling_average_7d
              from days d
              left join bucketed b on b.day = d.day
            )
            select
              to_char(day, 'YYYY-MM-DD') as date,
              sent,
              delivered,
              failed,
              hard_bounced,
              rolling_average_7d
            from daily_with_rolling
            where day >= ${startDateStr}::date
            order by day asc
          `;

          const topTemplatesQuery = sql`
            select
              tm.template_id,
              t.name as template_name,
              count(*)::int as sent,
              count(*) filter (where tm.status = 'sent' and tm.hard_bounced_at is null)::int as delivered,
              count(*) filter (where tm.status = 'failed')::int as failed,
              count(*) filter (where tm.status = 'sent' and tm.hard_bounced_at is not null)::int as hard_bounced
            from ${transactionalMessages} tm
            left join ${templates} t
              on t.organization_id = tm.organization_id
              and t.id = tm.template_id
            where tm.organization_id = ${organizationId}
              and tm.sandbox = false
              and (
                (
                  tm.status = 'sent'
                  and tm.sent_at >= ${startTimestampIso}::timestamptz
                  and tm.sent_at < ${endExclusiveTimestampIso}::timestamptz
                )
                or (
                  tm.status = 'failed'
                  and tm.failed_at >= ${startTimestampIso}::timestamptz
                  and tm.failed_at < ${endExclusiveTimestampIso}::timestamptz
                )
              )
            group by tm.template_id, t.name
            order by sent desc, delivered desc, tm.template_id asc nulls last
            limit 10
          `;

          const [dailyResult, topTemplatesResult] = yield* Effect.all(
            [
              db.execute<TransactionalDailyRow>(dailyQuery).pipe(Effect.orDie),
              db
                .execute<TransactionalTemplateRow>(topTemplatesQuery)
                .pipe(Effect.orDie),
            ],
            { concurrency: "unbounded" }
          );

          const { daily, summary } = summarizeDailyRows(
            dailyResult.rows,
            range.windowDays
          );

          const topTemplates = topTemplatesResult.rows.map((row) => ({
            delivered: row.delivered,
            failed: row.failed,
            hardBounced: row.hard_bounced,
            sent: row.sent,
            templateId: row.template_id,
            templateName: row.template_name,
          }));

          return yield* decodeTransactionalAnalytics({
            daily,
            from: range.from,
            summary,
            timeZone,
            to: range.to,
            topTemplates,
            windowDays: range.windowDays,
          }).pipe(Effect.orDie);
        }),
    };
  })
);
