import { currentOrganizationId, Suppressions } from "@repo/core";
import type {
  OrganizationId,
  SuppressionId,
  SuppressionReason,
} from "@repo/domain";
import {
  newSuppressionId,
  SuppressionIdSchema,
  SuppressionNotFound,
  SuppressionNotRemovable,
  SuppressionPage,
  SuppressionReasonSchema,
  SuppressionsAdded,
} from "@repo/domain";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { escapeLikePattern } from "../helpers/like-pattern.ts";
import {
  newestFirstPage,
  withRepeatableReadReadOnly,
} from "../helpers/newest-first-page.ts";
import { suppressions } from "../schema.ts";

const decodePage = Schema.decodeUnknownEffect(SuppressionPage);

const decodeAdded = Schema.decodeUnknownEffect(SuppressionsAdded);

const decodeReason = Schema.decodeUnknownSync(SuppressionReasonSchema);

const suppressionColumns = {
  createdAt: suppressions.createdAt,
  email: suppressions.email,
  id: suppressions.id,
  reason: suppressions.reason,
};

const searchPredicate = (search: string | undefined) => {
  if (search === undefined) {
    return;
  }

  const pattern = `%${escapeLikePattern(search)}%`;

  return sql`lower(${suppressions.email}) like lower(${pattern}) escape '\\'`;
};

const reasonPredicate = (reason: SuppressionReason | undefined) =>
  reason === undefined ? undefined : eq(suppressions.reason, reason);

const inOrganization = (organization: OrganizationId, id: SuppressionId) =>
  and(eq(suppressions.organizationId, organization), eq(suppressions.id, id));

const firstSpellingOfEachAddress = (emails: readonly string[]) => {
  const byLowerCase = new Map<string, string>();

  for (const email of emails) {
    const key = email.toLowerCase();

    if (!byLowerCase.has(key)) {
      byLowerCase.set(key, email);
    }
  }

  return [...byLowerCase.values()];
};

/**
 * An Organization's Suppressions in Postgres. Every query is scoped to the
 * request's `CurrentOrganization`. A failed query is a defect.
 */
export const SuppressionsLive = Layer.effect(
  Suppressions,
  Effect.gen(function* suppressionsRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    return {
      add: (emails) =>
        Effect.gen(function* addSuppressions() {
          const organization = yield* currentOrganizationId;
          const addresses = firstSpellingOfEachAddress(emails);

          const ids = yield* Effect.all(
            addresses.map(() => newSuppressionId)
          ).pipe(Effect.provideService(SecureRandom.SecureRandom, random));

          const added = yield* db
            .insert(suppressions)
            .values(
              addresses.map((email, index) => ({
                email,
                id: ids[index] ?? "",
                organizationId: organization,
                reason: "manual",
              }))
            )
            .onConflictDoNothing()
            .returning({ email: suppressions.email });

          const result = yield* decodeAdded({
            added: added.length,
            alreadySuppressed: addresses.length - added.length,
          });

          return {
            addedEmails: added.map((row) => row.email),
            result,
          };
        }).pipe(Effect.orDie),

      exportBatch: (filter, after, limit) =>
        withRepeatableReadReadOnly(db, () =>
          Effect.gen(function* suppressionExportBatch() {
            const organization = yield* currentOrganizationId;

            const fetched = yield* db
              .select(suppressionColumns)
              .from(suppressions)
              .where(
                and(
                  eq(suppressions.organizationId, organization),
                  searchPredicate(filter.search),
                  reasonPredicate(filter.reason),
                  after === undefined ? undefined : lt(suppressions.id, after)
                )
              )
              .orderBy(desc(suppressions.id))
              .limit(limit + 1)
              .pipe(Effect.orDie);

            const hasMore = fetched.length > limit;
            const items = hasMore ? fetched.slice(0, limit) : fetched;
            const lastItem = items.at(-1);

            const nextCursor =
              hasMore && lastItem !== undefined
                ? SuppressionIdSchema.make(lastItem.id)
                : null;

            return {
              nextCursor,
              rows: items.map((row) => ({
                createdAt: DateTime.fromDateUnsafe(row.createdAt),
                email: row.email,
                reason: decodeReason(row.reason),
              })),
            };
          })
        ).pipe(Effect.catchTag("SqlError", Effect.die)),

      page: (filter) =>
        withRepeatableReadReadOnly(db, () =>
          Effect.gen(function* suppressionPage() {
            const organization = yield* currentOrganizationId;

            const { items, ...page } = yield* newestFirstPage(db, {
              cursor: filter,
              id: suppressions.id,
              matching: and(
                searchPredicate(filter.search),
                reasonPredicate(filter.reason)
              ),
              scope: eq(suppressions.organizationId, organization),
              rows: (where, order, limit) =>
                db
                  .select(suppressionColumns)
                  .from(suppressions)
                  .where(where)
                  .orderBy(order)
                  .limit(limit),
              table: suppressions,
            });

            return yield* decodePage({
              ...page,
              suppressions: items.map((row) => ({
                ...row,
                createdAt: DateTime.fromDateUnsafe(row.createdAt),
              })),
            }).pipe(Effect.orDie);
          })
        ).pipe(Effect.catchTag("SqlError", Effect.die)),

      remove: (id) =>
        Effect.gen(function* removeSuppression() {
          const organization = yield* currentOrganizationId;

          const removed = yield* db
            .delete(suppressions)
            .where(
              and(
                inOrganization(organization, id),
                eq(suppressions.reason, "manual")
              )
            )
            .returning({ id: suppressions.id })
            .pipe(Effect.orDie);

          if (removed.length > 0) {
            return;
          }

          const [kept] = yield* db
            .select({ id: suppressions.id })
            .from(suppressions)
            .where(inOrganization(organization, id))
            .pipe(Effect.orDie);

          return yield* kept === undefined
            ? new SuppressionNotFound()
            : new SuppressionNotRemovable();
        }),

      removeReturningEmail: (id) =>
        Effect.gen(function* removeSuppressionReturningEmail() {
          const organization = yield* currentOrganizationId;

          const [removed] = yield* db
            .delete(suppressions)
            .where(
              and(
                inOrganization(organization, id),
                eq(suppressions.reason, "manual")
              )
            )
            .returning({ email: suppressions.email, id: suppressions.id })
            .pipe(Effect.orDie);

          if (removed !== undefined) {
            return removed.email;
          }

          const [kept] = yield* db
            .select({ id: suppressions.id })
            .from(suppressions)
            .where(inOrganization(organization, id))
            .pipe(Effect.orDie);

          return yield* kept === undefined
            ? new SuppressionNotFound()
            : new SuppressionNotRemovable();
        }),
    };
  })
);
