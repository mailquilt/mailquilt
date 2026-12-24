import { Config, Context, DateTime, Effect, Layer, Option } from "effect";

/** How many months of raw delivery events are kept by default before their partitions drop. */
export const DEFAULT_EVENT_RETENTION_MONTHS = 13;

/** Shortest allowed raw delivery event retention window, in months. */
export const MIN_EVENT_RETENTION_MONTHS = 1;

/** Longest allowed finite raw delivery event retention window, in months (100 years). */
export const MAX_EVENT_RETENTION_MONTHS = 1200;

/** How long raw delivery events are kept: a whole number of months, or `"forever"`. */
export type EventRetentionWindow = number | "forever";

const POSITIVE_INTEGER = /^[1-9]\d*$/u;

/**
 * Parses `EVENT_RETENTION_MONTHS`. Unset or blank uses the default (13
 * months); `"forever"` (any case) keeps every partition; a whole number from
 * 1 to 1200 sets that many months. Anything else, including `"0"`, is `None`.
 */
export const parseEventRetention = (raw: string | undefined) => {
  const trimmed = raw?.trim() ?? "";

  if (trimmed === "") {
    return Option.some<EventRetentionWindow>(DEFAULT_EVENT_RETENTION_MONTHS);
  }

  if (trimmed.toLowerCase() === "forever") {
    return Option.some<EventRetentionWindow>("forever");
  }

  if (!POSITIVE_INTEGER.test(trimmed)) {
    return Option.none<EventRetentionWindow>();
  }

  const months = Number(trimmed);

  return months >= MIN_EVENT_RETENTION_MONTHS &&
    months <= MAX_EVENT_RETENTION_MONTHS
    ? Option.some<EventRetentionWindow>(months)
    : Option.none<EventRetentionWindow>();
};

/**
 * Computes the UTC start-of-month cutoff matching `monthly-partitions.ts`:
 * `date_trunc('month', now AT TIME ZONE 'UTC') - make_interval(months => months)`.
 * Rows strictly older than this instant fall outside the configured retention window.
 */
export const eventRetentionCutoff = (now: DateTime.Utc, months: number) => {
  const utc = DateTime.toDateUtc(now);

  return DateTime.makeUnsafe(
    Date.UTC(utc.getUTCFullYear(), utc.getUTCMonth() - months, 1, 0, 0, 0, 0)
  );
};

/** How long this install keeps raw delivery event partitions and per-recipient campaign rows. */
export class EventRetention extends Context.Service<
  EventRetention,
  { readonly window: EventRetentionWindow }
>()("@repo/core/EventRetention") {}

/**
 * Reads `EVENT_RETENTION_MONTHS` from the environment: default 13 months, a
 * whole number from 1 to 1200, or `"forever"`. A bad value stops the app
 * rather than dropping partitions on a typo.
 */
export const EventRetentionFromEnv = Layer.effect(
  EventRetention,
  Effect.gen(function* eventRetentionFromEnv() {
    const raw = yield* Config.option(
      Config.String("EVENT_RETENTION_MONTHS")
    ).pipe(Effect.orDie);

    const parsed = parseEventRetention(Option.getOrUndefined(raw));

    if (Option.isNone(parsed)) {
      return yield* Effect.die(
        new Error(
          `EVENT_RETENTION_MONTHS must be a whole number of months from ${MIN_EVENT_RETENTION_MONTHS} to ${MAX_EVENT_RETENTION_MONTHS}, or "forever".`
        )
      );
    }

    return { window: parsed.value };
  })
);
