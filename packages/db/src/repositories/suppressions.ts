import {
  CredentialCipher,
  currentOrganizationId,
  Suppressions,
} from "@repo/core";
import type {
  OrganizationId,
  SuppressionId,
  SuppressionReason,
} from "@repo/domain";
import {
  formatKeyedHashDisplayPrefix,
  newSuppressionId,
  SuppressionIdSchema,
  SuppressionNotFound,
  SuppressionNotRemovable,
  SuppressionPage,
  SuppressionReasonSchema,
  SuppressionsAdded,
} from "@repo/domain";
import { and, desc, eq, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { escapeLikePattern } from "../helpers/like-pattern.ts";
import {
  newestFirstPage,
  withRepeatableReadReadOnly,
} from "../helpers/newest-first-page.ts";
import {
  computeSuppressionEmailHash,
  getOrCreateOrganizationSuppressionHashKey,
  getOrganizationSuppressionHashKeyIfPresent,
  normalizeSuppressionEmail,
} from "../helpers/suppression-hash.ts";
import { suppressions } from "../schema.ts";

const decodePage = Schema.decodeUnknownEffect(SuppressionPage);

const decodeAdded = Schema.decodeUnknownEffect(SuppressionsAdded);

const decodeReason = Schema.decodeUnknownSync(SuppressionReasonSchema);

const suppressionColumns = {
  createdAt: suppressions.createdAt,
  email: suppressions.email,
  emailHash: suppressions.emailHash,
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
  const byNormalized = new Map<string, string>();

  for (const email of emails) {
    const key = normalizeSuppressionEmail(email);

    if (!byNormalized.has(key)) {
      byNormalized.set(key, email);
    }
  }

  return [...byNormalized.values()];
};

const toKeyedHashPrefix = (row: {
  readonly email: string | null;
  readonly emailHash: string | null;
}) =>
  row.email === null && row.emailHash !== null
    ? formatKeyedHashDisplayPrefix(row.emailHash)
    : null;

/**
 * An Organization's Suppressions in Postgres. Every query is scoped to the
 * request's `CurrentOrganization`. A failed query is a defect.
 */
export const SuppressionsLive = Layer.effect(
  Suppressions,
  Effect.gen(function* suppressionsRepository() {
    const db = yield* Database;
    const cipher = yield* CredentialCipher;
    const random = yield* SecureRandom.SecureRandom;

    return {
      add: (emails) =>
        Effect.gen(function* addSuppressions() {
          const organization = yield* currentOrganizationId;
          const addresses = firstSpellingOfEachAddress(emails);

          const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
            db,
            cipher,
            random,
            organization
          );

          const prepared = addresses.map((email) => ({
            email,
            emailHash: computeSuppressionEmailHash(orgKey, email),
          }));

          const existingByHash = yield* db
            .select({ emailHash: suppressions.emailHash })
            .from(suppressions)
            .where(
              and(
                eq(suppressions.organizationId, organization),
                inArray(
                  suppressions.emailHash,
                  prepared.map((entry) => entry.emailHash)
                )
              )
            );

          const blockedHashes = new Set<string>();

          for (const row of existingByHash) {
            if (row.emailHash !== null) {
              blockedHashes.add(row.emailHash);
            }
          }

          const toInsert = prepared.filter(
            (entry) => !blockedHashes.has(entry.emailHash)
          );

          if (toInsert.length === 0) {
            const result = yield* decodeAdded({
              added: 0,
              alreadySuppressed: addresses.length,
            });

            return {
              addedEmails: [],
              result,
            };
          }

          const ids = yield* Effect.all(
            toInsert.map(() => newSuppressionId)
          ).pipe(Effect.provideService(SecureRandom.SecureRandom, random));

          const added = yield* db
            .insert(suppressions)
            .values(
              toInsert.map((entry, index) => ({
                email: entry.email,
                emailHash: entry.emailHash,
                id: ids[index] ?? "",
                organizationId: organization,
                reason: "manual",
              }))
            )
            .onConflictDoNothing()
            .returning({ email: suppressions.email });

          const addedEmails: string[] = [];

          for (const row of added) {
            if (row.email !== null) {
              addedEmails.push(row.email);
            }
          }

          const result = yield* decodeAdded({
            added: addedEmails.length,
            alreadySuppressed: addresses.length - addedEmails.length,
          });

          return {
            addedEmails,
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
                keyedHashPrefix: toKeyedHashPrefix(row),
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
                createdAt: DateTime.fromDateUnsafe(row.createdAt),
                email: row.email,
                erased: row.email === null,
                id: row.id,
                keyedHashPrefix: toKeyedHashPrefix(row),
                reason: row.reason,
              })),
            }).pipe(Effect.orDie);
          })
        ).pipe(Effect.catchTag("SqlError", Effect.die)),

      reasonByEmail: (email) =>
        Effect.gen(function* lookupSuppressionReasonByEmail() {
          const organization = yield* currentOrganizationId;
          const normalized = normalizeSuppressionEmail(email);

          const orgKey = yield* getOrganizationSuppressionHashKeyIfPresent(
            db,
            cipher,
            organization
          );

          const emailHash =
            orgKey === null
              ? null
              : computeSuppressionEmailHash(orgKey, normalized);

          const match =
            emailHash === null
              ? sql`lower(${suppressions.email}) = ${normalized}`
              : or(
                  eq(suppressions.emailHash, emailHash),
                  sql`lower(${suppressions.email}) = ${normalized}`
                );

          const [row] = yield* db
            .select({ reason: suppressions.reason })
            .from(suppressions)
            .where(and(eq(suppressions.organizationId, organization), match))
            .limit(1)
            .pipe(Effect.orDie);

          return row === undefined ? null : decodeReason(row.reason);
        }),

      remove: (id) =>
        Effect.gen(function* removeSuppression() {
          const organization = yield* currentOrganizationId;

          const removed = yield* db
            .delete(suppressions)
            .where(
              and(
                inOrganization(organization, id),
                eq(suppressions.reason, "manual"),
                isNotNull(suppressions.email)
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
                eq(suppressions.reason, "manual"),
                isNotNull(suppressions.email)
              )
            )
            .returning({ email: suppressions.email, id: suppressions.id })
            .pipe(Effect.orDie);

          if (removed !== undefined && removed.email !== null) {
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
