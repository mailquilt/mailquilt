import { ContactEvents, currentOrganizationId } from "@repo/core";
import type { RecordContactEventTarget } from "@repo/core";
import {
  ContactEvent,
  ContactEventPage,
  ContactNotFound,
  EVENT_IDEMPOTENCY_TTL_HOURS,
  newContactId,
  newEventId,
} from "@repo/domain";
import type { OrganizationId } from "@repo/domain";
import { and, eq, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "./database.ts";
import { newestFirstPage } from "./newest-first-page.ts";
import { contactEventIdempotency, contactEvents, contacts } from "./schema.ts";

const PRUNE_BATCH_SIZE = 5000;

const decodeContactEvent = Schema.decodeUnknownEffect(ContactEvent);

const decodeContactEventPage = Schema.decodeUnknownEffect(ContactEventPage);

interface ContactEventRow {
  readonly contactId: string;
  readonly id: string;
  readonly name: string;
  readonly occurredAt: Date;
  readonly properties: Readonly<
    Record<string, string | number | boolean | null>
  >;
  readonly source: string;
}

const toContactEventValue = (row: ContactEventRow) => ({
  contactId: row.contactId,
  id: row.id,
  name: row.name,
  occurredAt: DateTime.fromDateUnsafe(row.occurredAt),
  properties: row.properties,
  source: row.source,
});

/** Contact Events and their 24-hour idempotency ledger in Postgres. */
export const ContactEventsLive = Layer.effect(
  ContactEvents,
  Effect.gen(function* contactEventsRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    const claimIdempotencyKey = (
      organization: OrganizationId,
      idempotencyKey: string,
      candidateEventId: string
    ) =>
      db
        .execute<{
          readonly event_id: string;
          readonly event_occurred_at: Date;
        }>(sql`
          insert into contact_event_idempotency (
            organization_id,
            idempotency_key,
            event_id,
            event_occurred_at,
            expires_at
          )
          values (
            ${organization},
            ${idempotencyKey},
            ${candidateEventId},
            date_trunc('milliseconds', now()),
            now() + make_interval(hours => ${EVENT_IDEMPOTENCY_TTL_HOURS})
          )
          on conflict (organization_id, idempotency_key) do update
            set event_id = excluded.event_id,
                event_occurred_at = excluded.event_occurred_at,
                expires_at = excluded.expires_at
            where contact_event_idempotency.expires_at <= now()
          returning event_id, event_occurred_at
        `)
        .pipe(
          Effect.map(({ rows }) => rows[0]),
          Effect.orDie
        );

    const loadReplayedEvent = (
      organization: OrganizationId,
      idempotencyKey: string
    ) =>
      Effect.gen(function* findReplayedEvent() {
        const [ledger] = yield* db
          .select({
            eventId: contactEventIdempotency.eventId,
            eventOccurredAt: contactEventIdempotency.eventOccurredAt,
          })
          .from(contactEventIdempotency)
          .where(
            and(
              eq(contactEventIdempotency.organizationId, organization),
              eq(contactEventIdempotency.idempotencyKey, idempotencyKey)
            )
          )
          .pipe(Effect.orDie);

        if (ledger === undefined) {
          return;
        }

        const [eventRow] = yield* db
          .select({
            contactId: contactEvents.contactId,
            id: contactEvents.id,
            name: contactEvents.name,
            occurredAt: contactEvents.occurredAt,
            properties: contactEvents.properties,
            source: contactEvents.source,
          })
          .from(contactEvents)
          .where(
            and(
              eq(contactEvents.organizationId, organization),
              eq(contactEvents.occurredAt, ledger.eventOccurredAt),
              eq(contactEvents.id, ledger.eventId)
            )
          )
          .pipe(Effect.orDie);

        return { event: eventRow, ledgerEventId: ledger.eventId };
      });

    const resolveOrCreateContact = (
      organization: OrganizationId,
      target: RecordContactEventTarget
    ) =>
      Effect.gen(function* resolveTargetContact() {
        if ("contactId" in target) {
          const [found] = yield* db
            .select({ id: contacts.id })
            .from(contacts)
            .where(
              and(
                eq(contacts.organizationId, organization),
                eq(contacts.id, target.contactId)
              )
            )
            .for("key share")
            .pipe(Effect.orDie);

          if (found === undefined) {
            return yield* new ContactNotFound();
          }

          return found.id;
        }

        const findByEmail = db
          .select({ id: contacts.id })
          .from(contacts)
          .where(
            and(
              eq(contacts.organizationId, organization),
              sql`lower(${contacts.email}) = lower(${target.email})`
            )
          )
          .for("key share")
          .pipe(Effect.orDie);

        const [existing] = yield* findByEmail;

        if (existing !== undefined) {
          return existing.id;
        }

        const candidateContactId = yield* withRandom(newContactId);

        const { rows: inserted } = yield* db
          .execute<{ readonly id: string }>(sql`
            insert into contacts (id, organization_id, email)
            values (${candidateContactId}, ${organization}, ${target.email})
            on conflict (organization_id, lower(email)) do nothing
            returning id
          `)
          .pipe(Effect.orDie);

        const [created] = inserted;

        if (created !== undefined) {
          return created.id;
        }

        const [raced] = yield* findByEmail;

        if (raced === undefined) {
          return yield* new ContactNotFound();
        }

        return raced.id;
      });

    return {
      pageForContact: (contactId, filter) =>
        db
          .transaction(
            () =>
              Effect.gen(function* readContactEventsPage() {
                const organization = yield* currentOrganizationId;

                const [found] = yield* db
                  .select({ id: contacts.id })
                  .from(contacts)
                  .where(
                    and(
                      eq(contacts.organizationId, organization),
                      eq(contacts.id, contactId)
                    )
                  )
                  .pipe(Effect.orDie);

                if (found === undefined) {
                  return yield* new ContactNotFound();
                }

                const scope = and(
                  eq(contactEvents.organizationId, organization),
                  eq(contactEvents.contactId, contactId)
                );

                if (scope === undefined) {
                  return yield* Effect.die(
                    new Error("Expected non-empty contact_events scope")
                  );
                }

                const page = yield* newestFirstPage(db, {
                  cursor: filter,
                  id: contactEvents.id,
                  rows: (where, order, limit) =>
                    db
                      .select({
                        contactId: contactEvents.contactId,
                        id: contactEvents.id,
                        name: contactEvents.name,
                        occurredAt: contactEvents.occurredAt,
                        properties: contactEvents.properties,
                        source: contactEvents.source,
                      })
                      .from(contactEvents)
                      .where(where)
                      .orderBy(order)
                      .limit(limit),
                  scope,
                  table: contactEvents,
                });

                return yield* decodeContactEventPage({
                  events: page.items.map(toContactEventValue),
                  next: page.next,
                  previous: page.previous,
                  start: page.start,
                  total: page.total,
                }).pipe(Effect.orDie);
              }),
            { accessMode: "read only", isolationLevel: "repeatable read" }
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      pruneExpiredIdempotencyKeys: (now) =>
        Effect.gen(function* pruneKeys() {
          const cutoffDate = DateTime.toDateUtc(now);
          let totalDeleted = 0;

          for (;;) {
            const { rows } = yield* db
              .execute<{ readonly deleted: number }>(sql`
                with doomed as (
                  select organization_id, idempotency_key
                  from contact_event_idempotency
                  where expires_at <= ${cutoffDate}
                  order by expires_at asc, organization_id asc, idempotency_key asc
                  limit ${PRUNE_BATCH_SIZE}
                  for update skip locked
                ),
                removed as (
                  delete from contact_event_idempotency as cei
                  using doomed as d
                  where cei.organization_id = d.organization_id
                    and cei.idempotency_key = d.idempotency_key
                  returning 1
                )
                select count(*)::int as deleted from removed
              `)
              .pipe(Effect.orDie);

            const deleted = rows[0]?.deleted ?? 0;
            totalDeleted += deleted;

            if (deleted < PRUNE_BATCH_SIZE) {
              return totalDeleted;
            }
          }
        }),

      record: (input) =>
        Effect.gen(function* recordEvent() {
          const organization = yield* currentOrganizationId;
          const candidateEventId = yield* withRandom(newEventId);
          const properties = input.properties ?? {};

          return yield* db
            .transaction(() =>
              Effect.gen(function* recordInsideTransaction() {
                let occurredAt: Date | undefined;

                if (input.idempotencyKey !== undefined) {
                  for (;;) {
                    const claimed = yield* claimIdempotencyKey(
                      organization,
                      input.idempotencyKey,
                      candidateEventId
                    );

                    if (claimed !== undefined) {
                      occurredAt = claimed.event_occurred_at;
                      break;
                    }

                    const existing = yield* loadReplayedEvent(
                      organization,
                      input.idempotencyKey
                    );

                    if (existing === undefined) {
                      continue;
                    }

                    if (existing.event !== undefined) {
                      const event = yield* decodeContactEvent(
                        toContactEventValue(existing.event)
                      ).pipe(Effect.orDie);

                      return { deduplicated: true, event } as const;
                    }

                    yield* db
                      .delete(contactEventIdempotency)
                      .where(
                        and(
                          eq(
                            contactEventIdempotency.organizationId,
                            organization
                          ),
                          eq(
                            contactEventIdempotency.idempotencyKey,
                            input.idempotencyKey
                          ),
                          eq(
                            contactEventIdempotency.eventId,
                            existing.ledgerEventId
                          )
                        )
                      )
                      .pipe(Effect.orDie);
                  }
                }

                const contactId = yield* resolveOrCreateContact(
                  organization,
                  input.target
                );

                const eventValues =
                  occurredAt === undefined
                    ? {
                        contactId,
                        id: candidateEventId,
                        name: input.name,
                        organizationId: organization,
                        properties,
                        source: input.source,
                      }
                    : {
                        contactId,
                        id: candidateEventId,
                        name: input.name,
                        occurredAt,
                        organizationId: organization,
                        properties,
                        source: input.source,
                      };

                const [inserted] = yield* db
                  .insert(contactEvents)
                  .values(eventValues)
                  .returning({
                    contactId: contactEvents.contactId,
                    id: contactEvents.id,
                    name: contactEvents.name,
                    occurredAt: contactEvents.occurredAt,
                    properties: contactEvents.properties,
                    source: contactEvents.source,
                  })
                  .pipe(Effect.orDie);

                if (inserted === undefined) {
                  return yield* Effect.die(
                    new Error("Expected inserted contact_events row")
                  );
                }

                const event = yield* decodeContactEvent(
                  toContactEventValue(inserted)
                ).pipe(Effect.orDie);

                return { deduplicated: false, event } as const;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),
    };
  })
);
