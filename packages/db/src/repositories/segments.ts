import { CredentialCipher, currentOrganizationId, Segments } from "@repo/core";
import type { SegmentContactsFilter } from "@repo/core";
import type {
  OrganizationId,
  SegmentDefinition,
  SegmentId,
} from "@repo/domain";
import {
  ListInUseCampaignSchema,
  newSegmentId,
  PAGE_SIZE,
  PAGE_TOTAL_CAP,
  Segment,
  SegmentContactPage,
  SegmentDefinitionSchema,
  SegmentInUse,
  SegmentNotFound,
} from "@repo/domain";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { withRepeatableReadReadOnly } from "../helpers/newest-first-page.ts";
import {
  compileSegmentDefinition,
  emailableContactCondition,
  loadFieldsForSegments,
  validateSegmentReferences,
} from "../helpers/segment-compiler.ts";
import type { ResolvedSegmentField } from "../helpers/segment-compiler.ts";
import { campaigns, campaignSegments, segments } from "../schema.ts";
import { hydrateContactsByIds } from "./contacts.ts";

const ACTIVE_CAMPAIGN_STATUSES = [
  "scheduled",
  "preparing",
  "sending",
  "paused",
] as const;

const decodeSegment = Schema.decodeUnknownEffect(Segment);
const decodeSegments = Schema.decodeUnknownEffect(Schema.Array(Segment));

const decodeDefinition = Schema.decodeUnknownEffect(SegmentDefinitionSchema);

const decodeContactPage = Schema.decodeUnknownEffect(SegmentContactPage);

const decodeBlockingCampaigns = Schema.decodeUnknownEffect(
  Schema.Array(ListInUseCampaignSchema)
);

const CONTACTS_CTE_ALIAS = sql.raw("c");
const BOUNDED_CTE_ALIAS = sql.raw("b");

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

interface SegmentCteSummaryRow {
  readonly fallback_ids: readonly string[];
  readonly min_bounded_id: string | null;
  readonly raw_emailable: number;
  readonly raw_total: number;
  readonly window_ids: readonly string[];
  readonly window_positions: readonly number[];
}

interface ResolvedSegmentWindow {
  readonly hasNext: boolean;
  readonly hasPrevious: boolean;
  readonly pageIds: readonly string[];
  readonly start: number;
}

const resolveFallbackWindow = (fallbackIds: readonly string[]) => {
  const hasNext = fallbackIds.length > PAGE_SIZE;

  return {
    hasNext,
    hasPrevious: false,
    pageIds: hasNext ? fallbackIds.slice(0, PAGE_SIZE) : fallbackIds,
    start: 0,
  } satisfies ResolvedSegmentWindow;
};

const loadDeepSegmentCursorWindow = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  predicate: SQL,
  filter: SegmentContactsFilter,
  fallbackIds: readonly string[],
  knownStart?: number
) =>
  Effect.gen(function* readDeepCursor() {
    const pageProbe = PAGE_SIZE + 1;

    if (filter.before !== undefined) {
      const { rows } = yield* db
        .execute<{ readonly id: string }>(sql`
          select c.id
          from contacts c
          where c.organization_id = ${organizationId}
            and ${predicate}
            and c.id > ${filter.before}
          order by c.id asc
          limit ${pageProbe}
        `)
        .pipe(Effect.orDie);

      if (rows.length === 0) {
        return resolveFallbackWindow(fallbackIds);
      }

      const hasPrevious = rows.length > PAGE_SIZE;

      const pageIds = (hasPrevious ? rows.slice(0, PAGE_SIZE) : rows)
        .map((row) => row.id)
        .toReversed();

      const lastId = pageIds.at(-1) ?? "";

      const { rows: nextCheck } = yield* db
        .execute<{ readonly has_next: boolean }>(sql`
          select exists (
            select 1
            from contacts c
            where c.organization_id = ${organizationId}
              and ${predicate}
              and c.id < ${lastId}
          ) as has_next
        `)
        .pipe(Effect.orDie);

      return {
        hasNext: nextCheck[0]?.has_next ?? false,
        hasPrevious,
        pageIds,
        start: hasPrevious ? PAGE_TOTAL_CAP : 0,
      } satisfies ResolvedSegmentWindow;
    }

    const { rows } = yield* db
      .execute<{ readonly id: string }>(sql`
        select c.id
        from contacts c
        where c.organization_id = ${organizationId}
          and ${predicate}
          and c.id < ${filter.after ?? ""}
        order by c.id desc
        limit ${pageProbe}
      `)
      .pipe(Effect.orDie);

    if (rows.length === 0) {
      return resolveFallbackWindow(fallbackIds);
    }

    const hasNext = rows.length > PAGE_SIZE;

    const pageIds = (hasNext ? rows.slice(0, PAGE_SIZE) : rows).map(
      (row) => row.id
    );

    return {
      hasNext,
      hasPrevious: true,
      pageIds,
      start: knownStart ?? PAGE_TOTAL_CAP,
    } satisfies ResolvedSegmentWindow;
  });

const resolveSegmentWindow = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  predicate: SQL,
  filter: SegmentContactsFilter,
  summary: SegmentCteSummaryRow,
  total: number,
  totalCapped: boolean
) => {
  const { fallback_ids, min_bounded_id, window_ids, window_positions } =
    summary;

  if (filter.after === undefined && filter.before === undefined) {
    return Effect.succeed(resolveFallbackWindow(window_ids));
  }

  if (filter.before !== undefined) {
    const canServeFromBounded =
      !totalCapped ||
      (min_bounded_id !== null && filter.before >= min_bounded_id);

    if (!canServeFromBounded) {
      return loadDeepSegmentCursorWindow(
        db,
        organizationId,
        predicate,
        filter,
        fallback_ids
      );
    }

    if (window_ids.length === 0) {
      return Effect.succeed(resolveFallbackWindow(fallback_ids));
    }

    const hasPrevious = window_ids.length > PAGE_SIZE;

    const pageIds = (
      hasPrevious ? window_ids.slice(0, PAGE_SIZE) : window_ids
    ).toReversed();

    const positions = (
      hasPrevious ? window_positions.slice(0, PAGE_SIZE) : window_positions
    ).toReversed();

    const firstPos = positions[0] ?? 0;
    const start = Math.min(firstPos, PAGE_TOTAL_CAP);

    return Effect.succeed({
      hasNext: totalCapped ? true : start + pageIds.length < total,
      hasPrevious,
      pageIds,
      start,
    } satisfies ResolvedSegmentWindow);
  }

  const canServeFromBounded = !totalCapped || window_ids.length > PAGE_SIZE;

  if (!canServeFromBounded) {
    const knownStart =
      window_positions.length > 0
        ? Math.min(window_positions[0] ?? PAGE_TOTAL_CAP, PAGE_TOTAL_CAP)
        : undefined;

    return loadDeepSegmentCursorWindow(
      db,
      organizationId,
      predicate,
      filter,
      fallback_ids,
      knownStart
    );
  }

  if (window_ids.length === 0) {
    return Effect.succeed(resolveFallbackWindow(fallback_ids));
  }

  const hasNext = window_ids.length > PAGE_SIZE;
  const pageIds = hasNext ? window_ids.slice(0, PAGE_SIZE) : window_ids;
  const firstPos = window_positions[0] ?? 0;

  return Effect.succeed({
    hasNext,
    hasPrevious: firstPos > 0,
    pageIds,
    start: Math.min(firstPos, PAGE_TOTAL_CAP),
  } satisfies ResolvedSegmentWindow);
};

const buildSegmentWindowQuery = (
  filter: SegmentContactsFilter,
  pageProbe: number
) => {
  if (filter.before !== undefined) {
    return sql`
      select id, pos
      from bounded
      where id > ${filter.before}
      order by id asc
      limit ${pageProbe}
    `;
  }

  if (filter.after !== undefined) {
    return sql`
      select id, pos
      from bounded
      where id < ${filter.after}
      order by id desc
      limit ${pageProbe}
    `;
  }

  return sql`
    select id, pos
    from bounded
    order by id desc
    limit ${pageProbe}
  `;
};

const evaluateSegmentContactsPage = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  definition: SegmentDefinition,
  fieldsByKey: ReadonlyMap<string, ResolvedSegmentField>,
  filter: SegmentContactsFilter,
  cipher?: CredentialCipher["Service"]
) =>
  Effect.gen(function* evaluatePage() {
    const predicate = compileSegmentDefinition(definition, {
      contactAlias: CONTACTS_CTE_ALIAS,
      fieldsByKey,
      organizationId,
    });

    const probeCap = PAGE_TOTAL_CAP + 1;
    const pageProbe = PAGE_SIZE + 1;
    const windowQuery = buildSegmentWindowQuery(filter, pageProbe);

    const windowAggOrder =
      filter.before === undefined
        ? sql`order by id desc`
        : sql`order by id asc`;

    const { rows } = yield* db
      .execute<SegmentCteSummaryRow>(sql`
        with bounded as materialized (
          select
            c.id,
            c.email,
            c.email_hash,
            c.snoozed_until,
            c.opted_out_at,
            (row_number() over (order by c.id desc) - 1)::int as pos
          from contacts c
          where c.organization_id = ${organizationId}
            and ${predicate}
          order by c.id desc
          limit ${probeCap}
        ),
        counts as (
          select
            count(*)::int as raw_total,
            count(*) filter (
              where ${emailableContactCondition(organizationId, BOUNDED_CTE_ALIAS)}
            )::int as raw_emailable,
            min(b.id) as min_bounded_id
          from bounded b
        ),
        window_rows as (
          ${windowQuery}
        ),
        fallback_rows as (
          select id
          from bounded
          order by id desc
          limit ${pageProbe}
        )
        select
          counts.raw_total,
          counts.raw_emailable,
          counts.min_bounded_id,
          coalesce(
            (select array_agg(id ${windowAggOrder}) from window_rows),
            array[]::text[]
          ) as window_ids,
          coalesce(
            (select array_agg(pos ${windowAggOrder}) from window_rows),
            array[]::int[]
          ) as window_positions,
          coalesce(
            (select array_agg(id order by id desc) from fallback_rows),
            array[]::text[]
          ) as fallback_ids
        from counts
      `)
      .pipe(Effect.orDie);

    const summary: SegmentCteSummaryRow = rows[0] ?? {
      fallback_ids: [],
      min_bounded_id: null,
      raw_emailable: 0,
      raw_total: 0,
      window_ids: [],
      window_positions: [],
    };

    const totalCapped = summary.raw_total > PAGE_TOTAL_CAP;
    const total = Math.min(summary.raw_total, PAGE_TOTAL_CAP);
    const emailable = Math.min(summary.raw_emailable, PAGE_TOTAL_CAP);

    const resolved = yield* resolveSegmentWindow(
      db,
      organizationId,
      predicate,
      filter,
      summary,
      total,
      totalCapped
    );

    const hydratedContacts = yield* hydrateContactsByIds(
      db,
      organizationId,
      resolved.pageIds,
      cipher
    );

    return yield* decodeContactPage({
      contacts: hydratedContacts,
      emailable,
      next: resolved.hasNext ? (resolved.pageIds.at(-1) ?? null) : null,
      previous: resolved.hasPrevious ? (resolved.pageIds[0] ?? null) : null,
      start: resolved.start,
      total,
      totalCapped,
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

    const cipher = Option.getOrUndefined(
      yield* Effect.serviceOption(CredentialCipher)
    );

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
        withRepeatableReadReadOnly(db, () =>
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
              filter,
              cipher
            );
          })
        ).pipe(Effect.catchTag("SqlError", Effect.die)),

      create: (draft, options) =>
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
                  {
                    allowUnresolved: options?.allowUnresolved,
                    lock: true,
                  }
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
        withRepeatableReadReadOnly(db, () =>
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
              filter,
              cipher
            );
          })
        ).pipe(Effect.catchTag("SqlError", Effect.die)),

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
