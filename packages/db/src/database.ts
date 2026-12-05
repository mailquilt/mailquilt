import { DatabaseHealth } from "@repo/core";
import { DatabaseUnreachable } from "@repo/domain";
import { sql } from "drizzle-orm";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import { Cause, Context, Effect, Layer } from "effect";

/** The Drizzle database. Needs a `PgClient`, which each runtime provides. */
export class Database extends Context.Service<
  Database,
  PgDrizzle.EffectPgDatabase
>()("@repo/db/Database") {}

export const DatabaseLive = Layer.effect(
  Database,
  PgDrizzle.makeWithDefaults()
);

const URL_CREDENTIALS_PATTERN =
  /(?<scheme>[a-z][a-z0-9+.-]*:\/\/)(?:[^/\s@]+)@/giu;

const BEARER_TOKEN_PATTERN = /\bBearer\s+\S+/giu;

const API_KEY_PATTERN = /\bmq_[A-Za-z0-9_-]+/gu;

const AWS_CREDENTIAL_PATTERN = /\bCredential=[^\s,/"]+/giu;

const EMAIL_ADDRESS_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;

const scrubLogText = (text: string) =>
  text
    .replaceAll(URL_CREDENTIALS_PATTERN, "$<scheme>[redacted]@")
    .replaceAll(BEARER_TOKEN_PATTERN, "Bearer [redacted]")
    .replaceAll(API_KEY_PATTERN, "[redacted]")
    .replaceAll(AWS_CREDENTIAL_PATTERN, "Credential=[redacted]")
    .replaceAll(EMAIL_ADDRESS_PATTERN, "[redacted-email]");

export const DatabaseHealthLive = Layer.effect(
  DatabaseHealth,
  Effect.gen(function* databaseHealth() {
    const db = yield* Database;

    return {
      check: db.execute(sql`select 1`).pipe(
        Effect.tapCause((cause) =>
          Effect.logWarning(
            "Database health check failed",
            scrubLogText(Cause.pretty(cause))
          )
        ),
        Effect.mapError(() => new DatabaseUnreachable()),
        Effect.asVoid
      ),
    };
  })
);
