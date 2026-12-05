import { currentOrganizationId, SecurityEvents } from "@repo/core";
import { newSecurityEventId, SecurityEventPage } from "@repo/domain";
import { eq, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "./database.ts";
import { newestFirstPage } from "./newest-first-page.ts";
import { members, securityEvents, users } from "./schema.ts";

const decodePage = Schema.decodeUnknownEffect(SecurityEventPage);

const PRUNE_BATCH_SIZE = 5000;

const securityEventColumns = {
  actorEmail: securityEvents.actorEmail,
  actorUserId: securityEvents.actorUserId,
  id: securityEvents.id,
  ipAddress: securityEvents.ipAddress,
  kind: securityEvents.kind,
  occurredAt: securityEvents.occurredAt,
  summary: securityEvents.summary,
};

/**
 * An Organization's 90-day security event log in Postgres. Scoped reads and
 * writes require `CurrentOrganization`; account-level auth events fan out to
 * every Organization the user belongs to. A failed query is a defect.
 */
export const SecurityEventsLive = Layer.effect(
  SecurityEvents,
  Effect.gen(function* securityEventsRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;
    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    return {
      page: (filter) =>
        db
          .transaction(
            () =>
              Effect.gen(function* securityEventPage() {
                const organization = yield* currentOrganizationId;

                const { items, ...page } = yield* newestFirstPage(db, {
                  cursor: filter,
                  id: securityEvents.id,
                  matching:
                    filter.kind === undefined
                      ? undefined
                      : eq(securityEvents.kind, filter.kind),
                  rows: (where, order, limit) =>
                    db
                      .select(securityEventColumns)
                      .from(securityEvents)
                      .where(where)
                      .orderBy(order)
                      .limit(limit),
                  scope: eq(securityEvents.organizationId, organization),
                  table: securityEvents,
                });

                return yield* decodePage({
                  ...page,
                  events: items.map((row) => ({
                    ...row,
                    occurredAt: DateTime.fromDateUnsafe(row.occurredAt),
                  })),
                }).pipe(Effect.orDie);
              }),
            { accessMode: "read only", isolationLevel: "repeatable read" }
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      pruneOlderThan: (cutoff) =>
        Effect.gen(function* pruneSecurityEvents() {
          const cutoffDate = DateTime.toDateUtc(cutoff);
          let totalDeleted = 0;

          while (true) {
            const { rows } = yield* db.execute<{
              readonly deleted: number;
            }>(sql`
              with doomed as (
                select id
                from security_events
                where occurred_at < ${cutoffDate}
                order by occurred_at asc, id asc
                limit ${PRUNE_BATCH_SIZE}
                for update skip locked
              ),
              removed as (
                delete from security_events
                where id in (select id from doomed)
                returning 1
              )
              select count(*)::int as deleted from removed
            `);

            const deleted = rows[0]?.deleted ?? 0;
            totalDeleted += deleted;

            if (deleted < PRUNE_BATCH_SIZE) {
              return totalDeleted;
            }
          }
        }).pipe(Effect.orDie),

      record: (event) =>
        Effect.gen(function* recordOrganizationSecurityEvent() {
          const organizationId = yield* currentOrganizationId;
          const id = yield* withRandom(newSecurityEventId);

          yield* db.insert(securityEvents).values({
            actorEmail: event.actorEmail,
            actorUserId: event.actorUserId,
            id,
            ipAddress: event.ipAddress,
            kind: event.kind,
            organizationId,
            summary: event.summary,
          });
        }).pipe(Effect.orDie),

      withTransaction: (effect) =>
        db
          .transaction(() => effect)
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      recordForEmailOrganizations: (email, event) =>
        Effect.gen(function* recordEmailSecurityEvents() {
          const memberships = yield* db
            .select({
              organizationId: members.organizationId,
              userId: users.id,
            })
            .from(users)
            .innerJoin(members, eq(members.userId, users.id))
            .where(sql`lower(${users.email}) = lower(${email})`);

          if (memberships.length === 0) {
            return;
          }

          const ids = yield* Effect.all(
            memberships.map(() => withRandom(newSecurityEventId))
          );

          yield* db.insert(securityEvents).values(
            memberships.map((membership, index) => ({
              actorEmail: event.actorEmail,
              actorUserId: membership.userId,
              id: ids[index] ?? "",
              ipAddress: event.ipAddress,
              kind: event.kind,
              organizationId: membership.organizationId,
              summary: event.summary,
            }))
          );
        }).pipe(Effect.orDie),

      recordForUserOrganizations: (userId, event) =>
        Effect.gen(function* recordUserSecurityEvents() {
          const memberships = yield* db
            .select({ organizationId: members.organizationId })
            .from(members)
            .where(eq(members.userId, userId));

          if (memberships.length === 0) {
            return;
          }

          const ids = yield* Effect.all(
            memberships.map(() => withRandom(newSecurityEventId))
          );

          yield* db.insert(securityEvents).values(
            memberships.map((membership, index) => ({
              actorEmail: event.actorEmail,
              actorUserId: event.actorUserId,
              id: ids[index] ?? "",
              ipAddress: event.ipAddress,
              kind: event.kind,
              organizationId: membership.organizationId,
              summary: event.summary,
            }))
          );
        }).pipe(Effect.orDie),
    };
  })
);
