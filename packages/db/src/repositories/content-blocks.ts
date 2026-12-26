import { ContentBlocks, currentOrganizationId } from "@repo/core";
import {
  ContentBlock,
  ContentBlockLimitReached,
  ContentBlockNotFound,
  MAX_CONTENT_BLOCKS_PER_ORG,
  newContentBlockId,
} from "@repo/domain";
import { and, desc, eq, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, pipe, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { contentBlocks, organizations } from "../schema.ts";

const decodeBlock = Schema.decodeUnknownEffect(ContentBlock);

const blockColumns = {
  category: contentBlocks.category,
  content: contentBlocks.content,
  createdAt: contentBlocks.createdAt,
  format: contentBlocks.format,
  id: contentBlocks.id,
  name: contentBlocks.name,
  updatedAt: contentBlocks.updatedAt,
};

const toBlock = (row: {
  readonly category: string;
  readonly content: string;
  readonly createdAt: Date;
  readonly format: string;
  readonly id: string;
  readonly name: string;
  readonly updatedAt: Date;
}) => ({
  category: row.category,
  content: row.content,
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  format: row.format,
  id: row.id,
  name: row.name,
  updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
});

/**
 * Organization-scoped Saved Reusable Content Blocks (`blk_…`) in Postgres.
 * Enforces the 100-block per-Organization ceiling atomically under a parent
 * Organization row lock.
 */
export const ContentBlocksLive = Layer.effect(
  ContentBlocks,
  Effect.gen(function* contentBlocksRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    const nextId = () =>
      newContentBlockId.pipe(
        Effect.provideService(SecureRandom.SecureRandom, random)
      );

    return {
      create: (input) =>
        Effect.gen(function* createBlockTx() {
          const organizationId = yield* currentOrganizationId;

          return yield* db
            .transaction((tx) =>
              Effect.gen(function* createBlockInsideTx() {
                yield* tx
                  .select({ id: organizations.id })
                  .from(organizations)
                  .where(eq(organizations.id, organizationId))
                  .for("no key update")
                  .pipe(Effect.orDie);

                const [countRow] = yield* tx
                  .select({
                    count: sql<number>`count(*)::int`,
                  })
                  .from(contentBlocks)
                  .where(eq(contentBlocks.organizationId, organizationId))
                  .pipe(Effect.orDie);

                if ((countRow?.count ?? 0) >= MAX_CONTENT_BLOCKS_PER_ORG) {
                  return yield* new ContentBlockLimitReached({
                    limit: MAX_CONTENT_BLOCKS_PER_ORG,
                  });
                }

                const id = yield* nextId();

                const [inserted] = yield* tx
                  .insert(contentBlocks)
                  .values({
                    category: input.category,
                    content: input.content,
                    format: input.format,
                    id,
                    name: input.name,
                    organizationId,
                  })
                  .returning(blockColumns)
                  .pipe(Effect.orDie);

                if (inserted === undefined) {
                  return yield* Effect.die(
                    new Error("Inserting a content block returned no row")
                  );
                }

                return yield* decodeBlock(toBlock(inserted)).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      get: (id) =>
        Effect.gen(function* getBlockRow() {
          const organizationId = yield* currentOrganizationId;

          const [row] = yield* db
            .select(blockColumns)
            .from(contentBlocks)
            .where(
              and(
                eq(contentBlocks.organizationId, organizationId),
                eq(contentBlocks.id, id)
              )
            )
            .limit(1)
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new ContentBlockNotFound();
          }

          return yield* decodeBlock(toBlock(row)).pipe(Effect.orDie);
        }),

      list: (filter) =>
        Effect.gen(function* listBlocksRows() {
          const organizationId = yield* currentOrganizationId;

          const whereClause =
            filter?.category === undefined
              ? eq(contentBlocks.organizationId, organizationId)
              : and(
                  eq(contentBlocks.organizationId, organizationId),
                  eq(contentBlocks.category, filter.category)
                );

          const rows = yield* db
            .select(blockColumns)
            .from(contentBlocks)
            .where(whereClause)
            .orderBy(desc(contentBlocks.id))
            .limit(MAX_CONTENT_BLOCKS_PER_ORG)
            .pipe(Effect.orDie);

          return yield* pipe(
            rows,
            Effect.forEach((row) => decodeBlock(toBlock(row)))
          ).pipe(Effect.orDie);
        }),

      remove: (id) =>
        Effect.gen(function* removeBlockRow() {
          const organizationId = yield* currentOrganizationId;

          const [deleted] = yield* db
            .delete(contentBlocks)
            .where(
              and(
                eq(contentBlocks.organizationId, organizationId),
                eq(contentBlocks.id, id)
              )
            )
            .returning({ id: contentBlocks.id })
            .pipe(Effect.orDie);

          if (deleted === undefined) {
            return yield* new ContentBlockNotFound();
          }
        }),

      update: (id, input) =>
        Effect.gen(function* updateBlockRow() {
          const organizationId = yield* currentOrganizationId;

          const [updated] = yield* db
            .update(contentBlocks)
            .set({
              category: input.category,
              content: input.content,
              format: input.format,
              name: input.name,
              updatedAt: sql`now()`,
            })
            .where(
              and(
                eq(contentBlocks.organizationId, organizationId),
                eq(contentBlocks.id, id)
              )
            )
            .returning(blockColumns)
            .pipe(Effect.orDie);

          if (updated === undefined) {
            return yield* new ContentBlockNotFound();
          }

          return yield* decodeBlock(toBlock(updated)).pipe(Effect.orDie);
        }),
    };
  })
);
