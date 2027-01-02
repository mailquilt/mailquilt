import { AccountPreferences } from "@repo/core";
import { normalizeDashboardUiLocale } from "@repo/domain";
import { eq } from "drizzle-orm";
import { DateTime, Effect, Layer, Option } from "effect";

import { Database } from "../database.ts";
import { users } from "../schema.ts";

/**
 * Postgres repository for per-user dashboard UI preferences stored on `users`.
 */
export const AccountPreferencesLive = Layer.effect(
  AccountPreferences,
  Effect.gen(function* accountPreferencesRepository() {
    const db = yield* Database;

    return {
      getUiLocale: (userId) =>
        db
          .select({ uiLocale: users.uiLocale })
          .from(users)
          .where(eq(users.id, userId))
          .limit(1)
          .pipe(
            Effect.map(([row]) =>
              row === undefined
                ? Option.none()
                : Option.some(normalizeDashboardUiLocale(row.uiLocale))
            ),
            Effect.orDie
          ),

      setUiLocale: ({ now, uiLocale, userId }) =>
        db
          .update(users)
          .set({
            uiLocale,
            updatedAt: DateTime.toDateUtc(now),
          })
          .where(eq(users.id, userId))
          .returning({ id: users.id })
          .pipe(
            Effect.map((rows) => rows.length > 0),
            Effect.orDie
          ),
    };
  })
);
