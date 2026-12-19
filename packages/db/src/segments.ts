import { currentOrganizationId, Segments } from "@repo/core";
import type { SegmentContactsFilter } from "@repo/core";
import type {
  OrganizationId,
  SegmentDefinition,
  SegmentId,
} from "@repo/domain";
import {
  ListInUseCampaignSchema,
  newSegmentId,
  Segment,
  SegmentContactPage,
  SegmentDefinitionSchema,
  SegmentInUse,
  SegmentNotFound,
} from "@repo/domain";
import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { loadContactsPageWithWhere } from "./contacts.ts";
import { Database } from "./database.ts";
import { campaigns, campaignSegments, contacts, segments } from "./schema.ts";
import {
  compileSegmentDefinition,
  emailableContactCondition,
  loadFieldsForSegments,
  validateSegmentReferences,
} from "./segment-compiler.ts";
import type { ResolvedSegmentField } from "./segment-compiler.ts";

const ACTIVE_CAMPAIGN_STATUSES = ["scheduled", "sending", "paused"] as const;

const decodeSegment = Schema.decodeUnknownEffect(Segment);
const decodeSegments = Schema.decodeUnknownEffect(Schema.Array(Segment));
const decodeDefinition = Schema.decodeUnknownEffect(SegmentDefinitionSchema);
const decodeContactPage = Schema.decodeUnknownEffect(SegmentContactPage);

const decodeBlockingCampaigns = Schema.decodeUnknownEffect(
  Schema.Array(ListInUseCampaignSchema)
);

const CONTACTS_TABLE_ALIAS = sql.raw('"contacts"');

const segmentColumns = {
  createdAt: segments.createdAt,
  definition: segments.definition,
  id: segments.id,
  name: segments.name,
  updatedAt: segments.updatedAt,
};

interface SegmentRow {
  readonly createdAt: Date;
  readonly definition: unknown;
  readonly id: string;
  readonly name: string;
  readonly updatedAt: Date;
}

const toSegmentPayload = (row: SegmentRow) => ({
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  definition: row.definition,
  id: row.id,
  name: row.name,
  updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
});

const evaluateSegmentContactsPage = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  definition: SegmentDefinition,
  fieldsByKey: ReadonlyMap<string, ResolvedSegmentField>,
  filter: SegmentContactsFilter
) =>
  Effect.gen(function* evaluatePage() {
    const predicate = compileSegmentDefinition(definition, {
      contactAlias: CONTACTS_TABLE_ALIAS,
      fieldsByKey,
      organizationId,
    });

    const page = yield* loadContactsPageWithWhere(
      db,
      organizationId,
      predicate,
      filter
    );

    const [emailableRow] = yield* db
      .select({ emailable: count() })
      .from(contacts)
      .where(
        and(
          eq(contacts.organizationId, organizationId),
          predicate,
          emailableContactCondition(organizationId, CONTACTS_TABLE_ALIAS)
        )
      )
      .pipe(Effect.orDie);

    return yield* decodeContactPage({
      ...page,
      emailable: emailableRow?.emailable ?? 0,
    }).pipe(Effect.orDie);
  });

const findBlockingCampaigns = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  segmentId: SegmentId
) =>
  db
    .select({
      id: campaigns.id,
      status: campaigns.status,
      subject: campaigns.subject,
    })
    .from(campaignSegments)
    .innerJoin(
      campaigns,
      and(
        eq(campaigns.organizationId, campaignSegments.organizationId),
        eq(campaigns.id, campaignSegments.campaignId)
      )
    )
    .where(
      and(
        eq(campaignSegments.organizationId, organizationId),
        eq(campaignSegments.segmentId, segmentId),
        inArray(campaigns.status, [...ACTIVE_CAMPAIGN_STATUSES])
      )
    )
    .orderBy(asc(campaigns.createdAt), asc(campaigns.id))
    .for("share")
    .pipe(
      Effect.orDie,
      Effect.flatMap((rows) => decodeBlockingCampaigns(rows).pipe(Effect.orDie))
    );

/**
 * An Organization's Segments in Postgres, evaluated live in one parameterized
 * SQL query with zero materialized membership cache. Every query is scoped to
 * `CurrentOrganization` (ADR 0007). A failed query is a defect.
 */
export const SegmentsLive = Layer.effect(
  Segments,
  Effect.gen(function* segmentsRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    return {
      all: Effect.gen(function* listOrganizationSegments() {
        const organizationId = yield* currentOrganizationId;

        const rows = yield* db
          .select(segmentColumns)
          .from(segments)
          .where(eq(segments.organizationId, organizationId))
          .orderBy(desc(segments.updatedAt), desc(segments.id))
          .pipe(Effect.orDie);

        return yield* decodeSegments(rows.map(toSegmentPayload)).pipe(
          Effect.orDie
        );
      }),

      contacts: (id, filter) =>
        db
          .transaction(
            () =>
              Effect.gen(function* loadSegmentContacts() {
                const organizationId = yield* currentOrganizationId;

                const [row] = yield* db
                  .select({ definition: segments.definition })
                  .from(segments)
                  .where(
                    and(
                      eq(segments.organizationId, organizationId),
                      eq(segments.id, id)
                    )
                  )
                  .pipe(Effect.orDie);

                if (row === undefined) {
                  return yield* new SegmentNotFound();
                }

                const definition = yield* decodeDefinition(row.definition).pipe(
                  Effect.orDie
                );

                const fieldsByKey = yield* loadFieldsForSegments(
                  db,
                  organizationId,
                  [definition]
                );

                return yield* evaluateSegmentContactsPage(
                  db,
                  organizationId,
                  definition,
                  fieldsByKey,
                  filter
                );
              }),
            { accessMode: "read only", isolationLevel: "repeatable read" }
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      create: (draft) =>
        Effect.gen(function* createOrganizationSegment() {
          const organizationId = yield* currentOrganizationId;

          const id = yield* newSegmentId.pipe(
            Effect.provideService(SecureRandom.SecureRandom, random)
          );

          return yield* db
            .transaction(() =>
              Effect.gen(function* insertSegment() {
                yield* validateSegmentReferences(
                  db,
                  organizationId,
                  draft.definition,
                  { lock: true }
                );

                const [created] = yield* db
                  .insert(segments)
                  .values({
                    definition: draft.definition,
                    id,
                    name: draft.name,
                    organizationId,
                  })
                  .returning(segmentColumns)
                  .pipe(Effect.orDie);

                if (created === undefined) {
                  return yield* Effect.die(
                    new Error("Inserting a segment returned no row")
                  );
                }

                return yield* decodeSegment(toSegmentPayload(created)).pipe(
                  Effect.orDie
                );
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      get: (id) =>
        Effect.gen(function* getOrganizationSegment() {
          const organizationId = yield* currentOrganizationId;

          const [row] = yield* db
            .select(segmentColumns)
            .from(segments)
            .where(
              and(
                eq(segments.organizationId, organizationId),
                eq(segments.id, id)
              )
            )
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new SegmentNotFound();
          }

          return yield* decodeSegment(toSegmentPayload(row)).pipe(Effect.orDie);
        }),

      preview: (definition, filter) =>
        db
          .transaction(
            () =>
              Effect.gen(function* previewOrganizationSegment() {
                const organizationId = yield* currentOrganizationId;

                const fieldsByKey = yield* validateSegmentReferences(
                  db,
                  organizationId,
                  definition
                );

                return yield* evaluateSegmentContactsPage(
                  db,
                  organizationId,
                  definition,
                  fieldsByKey,
                  filter
                );
              }),
            { accessMode: "read only", isolationLevel: "repeatable read" }
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      remove: (id) =>
        db
          .transaction(() =>
            Effect.gen(function* removeOrganizationSegment() {
              const organizationId = yield* currentOrganizationId;

              // WARNING: lock the Segment FOR UPDATE before checking blocking Campaigns so concurrent Campaign create/update/send/schedule (which lock Segments FOR KEY SHARE first) serialize cleanly without deadlocks.
              const [existing] = yield* db
                .select({ id: segments.id })
                .from(segments)
                .where(
                  and(
                    eq(segments.organizationId, organizationId),
                    eq(segments.id, id)
                  )
                )
                .for("update")
                .pipe(Effect.orDie);

              if (existing === undefined) {
                return yield* new SegmentNotFound();
              }

              const blockingCampaigns = yield* findBlockingCampaigns(
                db,
                organizationId,
                id
              );

              if (blockingCampaigns.length > 0) {
                return yield* new SegmentInUse({
                  campaigns: blockingCampaigns,
                });
              }

              yield* db
                .delete(segments)
                .where(
                  and(
                    eq(segments.organizationId, organizationId),
                    eq(segments.id, id)
                  )
                )
                .pipe(Effect.orDie);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      update: (id, draft) =>
        db
          .transaction(() =>
            Effect.gen(function* updateOrganizationSegment() {
              const organizationId = yield* currentOrganizationId;

              yield* validateSegmentReferences(
                db,
                organizationId,
                draft.definition,
                { lock: true }
              );

              const [updated] = yield* db
                .update(segments)
                .set({
                  definition: draft.definition,
                  name: draft.name,
                  updatedAt: sql`now()`,
                })
                .where(
                  and(
                    eq(segments.organizationId, organizationId),
                    eq(segments.id, id)
                  )
                )
                .returning(segmentColumns)
                .pipe(Effect.orDie);

              if (updated === undefined) {
                return yield* new SegmentNotFound();
              }

              return yield* decodeSegment(toSegmentPayload(updated)).pipe(
                Effect.orDie
              );
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),
    };
  })
);
