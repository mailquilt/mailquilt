import { currentOrganizationId, Images } from "@repo/core";
import type { ImageRecord } from "@repo/core";
import {
  ImageContentTypeSchema,
  ImageIdSchema,
  ImageNotFound,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
import { and, eq, isNull } from "drizzle-orm";
import { DateTime, Effect, Layer, Schema } from "effect";

import { Database } from "../database.ts";
import {
  newestFirstPage,
  withRepeatableReadReadOnly,
} from "../helpers/newest-first-page.ts";
import { images, organizations } from "../schema.ts";

const decodeImageId = Schema.decodeUnknownEffect(ImageIdSchema);
const decodeOrganizationId = Schema.decodeUnknownEffect(OrganizationIdSchema);
const decodeContentType = Schema.decodeUnknownEffect(ImageContentTypeSchema);
const decodeUserId = Schema.decodeUnknownEffect(Schema.NullOr(UserIdSchema));

const imageColumns = {
  byteSize: images.byteSize,
  contentType: images.contentType,
  createdAt: images.createdAt,
  filename: images.filename,
  id: images.id,
  organizationId: images.organizationId,
  storageKey: images.storageKey,
  uploadedByUserId: images.uploadedByUserId,
};

interface RawImageRow {
  readonly id: string;
  readonly organizationId: string;
  readonly storageKey: string;
  readonly contentType: string;
  readonly byteSize: number;
  readonly filename: string;
  readonly uploadedByUserId: string | null;
  readonly createdAt: Date;
}

const decodeRow = (row: RawImageRow) =>
  Effect.gen(function* decodeImageRow() {
    const id = yield* decodeImageId(row.id);
    const organizationId = yield* decodeOrganizationId(row.organizationId);
    const contentType = yield* decodeContentType(row.contentType);
    const uploadedByUserId = yield* decodeUserId(row.uploadedByUserId);

    return {
      byteSize: row.byteSize,
      contentType,
      createdAt: DateTime.fromDateUnsafe(row.createdAt),
      filename: row.filename,
      id,
      organizationId,
      storageKey: row.storageKey,
      uploadedByUserId,
    } satisfies ImageRecord;
  }).pipe(Effect.orDie);

/**
 * Uploaded image metadata in Postgres. Every operation is scoped to
 * `CurrentOrganization` (ADR 0007). A failed query is a defect.
 */
export const ImagesLive = Layer.effect(
  Images,
  Effect.gen(function* imagesRepository() {
    const db = yield* Database;

    return {
      create: (input) =>
        Effect.gen(function* createImageRow() {
          const organizationId = yield* currentOrganizationId;

          const [inserted] = yield* db
            .insert(images)
            .values({
              byteSize: input.byteSize,
              contentType: input.contentType,
              filename: input.filename,
              id: input.id,
              organizationId,
              storageKey: input.storageKey,
              uploadedByUserId: input.uploadedByUserId,
            })
            .returning(imageColumns)
            .pipe(Effect.orDie);

          if (inserted === undefined) {
            return yield* Effect.die(
              new Error("Inserting an image returned no row")
            );
          }

          return yield* decodeRow(inserted);
        }),

      get: (id) =>
        Effect.gen(function* getImageRow() {
          const organizationId = yield* currentOrganizationId;

          const [row] = yield* db
            .select(imageColumns)
            .from(images)
            .innerJoin(
              organizations,
              and(
                eq(organizations.id, images.organizationId),
                isNull(organizations.deletingAt)
              )
            )
            .where(
              and(eq(images.organizationId, organizationId), eq(images.id, id))
            )
            .limit(1)
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new ImageNotFound({ id });
          }

          return yield* decodeRow(row);
        }),

      page: (filter) =>
        withRepeatableReadReadOnly(db, () =>
          Effect.gen(function* imagePage() {
            const organizationId = yield* currentOrganizationId;

            const { items, next, previous, start, total, totalCapped } =
              yield* newestFirstPage(db, {
                cursor: filter,
                id: images.id,
                rows: (where, order, limit) =>
                  db
                    .select(imageColumns)
                    .from(images)
                    .where(where)
                    .orderBy(order)
                    .limit(limit),
                scope: eq(images.organizationId, organizationId),
                table: images,
              });

            const decodedItems = yield* Effect.all(
              items.map((row) => decodeRow(row))
            );

            const decodedNext =
              next === null
                ? null
                : yield* decodeImageId(next).pipe(Effect.orDie);

            const decodedPrevious =
              previous === null
                ? null
                : yield* decodeImageId(previous).pipe(Effect.orDie);

            return {
              items: decodedItems,
              next: decodedNext,
              previous: decodedPrevious,
              start,
              total,
              totalCapped,
            };
          })
        ).pipe(Effect.catchTag("SqlError", Effect.die)),

      remove: (id) =>
        Effect.gen(function* removeImageRow() {
          const organizationId = yield* currentOrganizationId;

          const [deleted] = yield* db
            .delete(images)
            .where(
              and(eq(images.organizationId, organizationId), eq(images.id, id))
            )
            .returning(imageColumns)
            .pipe(Effect.orDie);

          if (deleted === undefined) {
            return yield* new ImageNotFound({ id });
          }

          return yield* decodeRow(deleted);
        }),
    };
  })
);
