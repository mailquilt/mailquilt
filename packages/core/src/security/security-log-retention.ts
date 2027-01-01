import {
  DEFAULT_SECURITY_LOG_RETENTION_DAYS,
  MAX_SECURITY_LOG_RETENTION_DAYS,
  MIN_SECURITY_LOG_RETENTION_DAYS,
} from "@repo/domain";
import { Config, Context, Effect, Layer, Option } from "effect";

const POSITIVE_INTEGER = /^[1-9]\d*$/u;

/**
 * Parses `SECURITY_LOG_RETENTION_DAYS`. Unset or blank uses the DPDPA Rule 6
 * default (`365` days); a whole number from `90` to `3650` sets that many days.
 * Anything else returns `None`.
 */
export const parseSecurityLogRetention = (raw: string | undefined) => {
  const trimmed = raw?.trim() ?? "";

  if (trimmed === "") {
    return Option.some(DEFAULT_SECURITY_LOG_RETENTION_DAYS);
  }

  if (!POSITIVE_INTEGER.test(trimmed)) {
    return Option.none<number>();
  }

  const days = Number(trimmed);

  return days >= MIN_SECURITY_LOG_RETENTION_DAYS &&
    days <= MAX_SECURITY_LOG_RETENTION_DAYS
    ? Option.some(days)
    : Option.none<number>();
};

/** How many days this install keeps `security_events` and consent processing logs (`confirmation_deliveries`). */
export class SecurityLogRetention extends Context.Service<
  SecurityLogRetention,
  { readonly days: number }
>()("@repo/core/SecurityLogRetention") {}

/**
 * Reads `SECURITY_LOG_RETENTION_DAYS` from the environment: default `365` days,
 * integer from `90` to `3650`. A bad value stops startup rather than pruning
 * compliance audit trails on a typo.
 */
export const SecurityLogRetentionFromEnv = Layer.effect(
  SecurityLogRetention,
  Effect.gen(function* securityLogRetentionFromEnv() {
    const raw = yield* Config.option(
      Config.String("SECURITY_LOG_RETENTION_DAYS")
    ).pipe(Effect.orDie);

    const parsed = parseSecurityLogRetention(Option.getOrUndefined(raw));

    if (Option.isNone(parsed)) {
      return yield* Effect.die(
        new Error(
          `SECURITY_LOG_RETENTION_DAYS must be a whole number of days from ${MIN_SECURITY_LOG_RETENTION_DAYS} to ${MAX_SECURITY_LOG_RETENTION_DAYS}.`
        )
      );
    }

    return { days: parsed.value };
  })
);
