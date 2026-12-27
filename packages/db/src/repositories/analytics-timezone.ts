import { InvalidGrowthAnalyticsRange } from "@repo/domain";
import { sql } from "drizzle-orm";
import type * as PgDrizzle from "drizzle-orm/effect-postgres";
import { Effect } from "effect";

interface TimeZoneNameRow {
  readonly name: string;
}

/**
 * Validates `requested` against Postgres's `pg_timezone_names` catalog and
 * returns the canonical IANA casing so `at time zone` rejects ICU-only aliases
 * with `InvalidGrowthAnalyticsRange` (400) and normalizes lowercase aliases
 * (for example `asia/kolkata` -> `Asia/Kolkata`).
 */
export const resolvePostgresTimeZone = (
  db: PgDrizzle.EffectPgDatabase,
  requested: string
) =>
  Effect.gen(function* lookupTimeZone() {
    const result = yield* db
      .execute<TimeZoneNameRow>(
        sql`select name from pg_timezone_names where lower(name) = lower(${requested}) limit 1`
      )
      .pipe(Effect.orDie);

    const canonical = result.rows[0]?.name;

    if (canonical === undefined) {
      return yield* new InvalidGrowthAnalyticsRange({
        detail: `Time zone "${requested}" is not supported.`,
      });
    }

    return canonical;
  });
