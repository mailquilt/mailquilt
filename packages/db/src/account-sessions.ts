import { AccountSessions } from "@repo/core";
import { and, eq, isNotNull } from "drizzle-orm";
import { DateTime, Effect, Layer, Option } from "effect";

import { Database } from "./database.ts";
import { accounts, sessions } from "./schema.ts";

/**
 * Postgres repository for step-up re-authentication checks and refreshing
 * active Better Auth sessions' `created_at` timestamps.
 */
export const AccountSessionsLive = Layer.effect(
  AccountSessions,
  Effect.gen(function* accountSessionsRepository() {
    const db = yield* Database;

    return {
      findCredentialPasswordHash: (userId) =>
        db
          .select({ password: accounts.password })
          .from(accounts)
          .where(
            and(
              eq(accounts.userId, userId),
              eq(accounts.providerId, "credential"),
              isNotNull(accounts.password)
            )
          )
          .limit(1)
          .pipe(
            Effect.map(([row]) =>
              row === undefined || row.password === null || row.password === ""
                ? Option.none()
                : Option.some(row.password)
            ),
            Effect.orDie
          ),

      getStepUpAuthMethods: (userId) =>
        db
          .select({
            password: accounts.password,
            providerId: accounts.providerId,
          })
          .from(accounts)
          .where(eq(accounts.userId, userId))
          .pipe(
            Effect.map((rows) => {
              const hasPassword = rows.some(
                (row) =>
                  row.providerId === "credential" &&
                  row.password !== null &&
                  row.password !== ""
              );

              const providers = new Set<"google" | "github">();

              for (const row of rows) {
                if (
                  row.providerId === "google" ||
                  row.providerId === "github"
                ) {
                  providers.add(row.providerId);
                }
              }

              return {
                hasPassword,
                socialProviders: [...providers].toSorted(),
              };
            }),
            Effect.orDie
          ),

      refreshSessionCreatedAt: ({ now, sessionId, userId }) => {
        const nowDate = DateTime.toDateUtc(now);

        return db
          .update(sessions)
          .set({ createdAt: nowDate, updatedAt: nowDate })
          .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
          .returning({ id: sessions.id })
          .pipe(
            Effect.map((rows) => rows.length > 0),
            Effect.orDie
          );
      },
    };
  })
);
