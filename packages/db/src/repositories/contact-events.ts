import {
  ContactEvents,
  CredentialCipher,
  currentOrganizationId,
} from "@repo/core";
import type { RecordContactEventTarget } from "@repo/core";
import {
  ContactEvent,
  ContactEventPage,
  ContactNotFound,
  EVENT_IDEMPOTENCY_TTL_HOURS,
  EventNameSummary,
  newContactId,
  newEventId,
} from "@repo/domain";
import type { OrganizationId } from "@repo/domain";
import { and, eq, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import {
  newestFirstPage,
  withRepeatableReadReadOnly,
} from "../helpers/newest-first-page.ts";
import {
  computeSuppressionEmailHash,
  getOrCreateOrganizationSuppressionHashKey,
} from "../helpers/suppression-hash.ts";
import { contactEventIdempotency, contactEvents, contacts } from "../schema.ts";

const PRUNE_BATCH_SIZE = 5000;

const MAX_PRUNE_CHUNKS_PER_RUN = 200;

const MAX_EVENT_NAMES = 200;

const MAX_PROPERTY_KEYS_PER_EVENT = 25;

const RECENT_EVENTS_FOR_KEYS = 50;

const decodeContactEvent = Schema.decodeUnknownEffect(ContactEvent);

const decodeContactEventPage = Schema.decodeUnknownEffect(ContactEventPage);

const decodeEventNameSummaries = Schema.decodeUnknownEffect(
  Schema.Array(EventNameSummary)
);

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
    const cipher = yield* CredentialCipher;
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
      orgKey: Uint8Array,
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

        const emailHash = computeSuppressionEmailHash(orgKey, target.email);

        const { rows: inserted } = yield* db
          .execute<{ readonly id: string }>(sql`
            insert into contacts (id, organization_id, email, email_hash)
            values (${candidateContactId}, ${organization}, ${target.email}, ${emailHash})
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
      listNames: () =>
        withRepeatableReadReadOnly(db, () =>
          Effect.gen(function* readEventNames() {
            const organization = yield* currentOrganizationId;

            const { rows: eventRows } = yield* db
              .execute<{
                readonly last_occurred_at: Date;
                readonly name: string;
                readonly property_keys: string[] | null;
              }>(sql`
                with recursive distinct_names(name) as (
                  (
                    select ce.name
                    from contact_events ce
                    where ce.organization_id = ${organization}
                    order by ce.name asc
                    limit 1
                  )
                  union all
                  (
                    select next_name.name
                    from distinct_names dn
                    cross join lateral (
                      select ce.name
                      from contact_events ce
                      where ce.organization_id = ${organization}
                        and ce.name > dn.name
                      order by ce.name asc
                      limit 1
                    ) as next_name
                  )
                ),
                event_latest as (
                  select
                    dn.name,
                    latest.occurred_at as last_occurred_at
                  from distinct_names dn
                  cross join lateral (
                    select ce.occurred_at
                    from contact_events ce
                    where ce.organization_id = ${organization}
                      and ce.name = dn.name
                    order by ce.occurred_at desc
                    limit 1
                  ) as latest
                ),
                top_events as (
                  select name, last_occurred_at
                  from event_latest
                  order by last_occurred_at desc, name asc
                  limit ${MAX_EVENT_NAMES}
                ),
                recent_keys as (
                  select
                    te.name,
                    array_agg(distinct k.key order by k.key) as property_keys
                  from top_events te
                  left join lateral (
                    select ce.properties
                    from contact_events ce
                    where ce.organization_id = ${organization}
                      and ce.name = te.name
                    order by ce.occurred_at desc
                    limit ${RECENT_EVENTS_FOR_KEYS}
                  ) recent on true
                  left join lateral jsonb_object_keys(recent.properties) as k(key) on true
                  where k.key is not null
                  group by te.name
                )
                select
                  te.name,
                  te.last_occurred_at,
                  coalesce(rk.property_keys, '{}'::text[]) as property_keys
                from top_events te
                left join recent_keys rk on rk.name = te.name
                order by te.last_occurred_at desc, te.name asc
              `)
              .pipe(Effect.orDie);

            const { rows: webhookRows } = yield* db
              .execute<{
                readonly name: string | null;
                readonly property_keys: string[] | null;
              }>(sql`
                    select
                      iw.mapping->'event'->>'name' as name,
                      coalesce(
                        (
                          select array_agg(k.key order by k.key)
                          from jsonb_object_keys(
                            case
                              when jsonb_typeof(iw.mapping->'event'->'properties') = 'object'
                                then iw.mapping->'event'->'properties'
                              else '{}'::jsonb
                            end
                          ) as k(key)
                        ),
                        '{}'::text[]
                      ) as property_keys
                    from incoming_webhooks iw
                    where iw.organization_id = ${organization}
                      and iw.mapping->'event' is not null
                      and jsonb_typeof(iw.mapping->'event') = 'object'
                  `)
              .pipe(Effect.orDie);

            const byName = new Map<
              string,
              { lastOccurredAt: Date | null; propertyKeys: Set<string> }
            >();

            for (const row of eventRows) {
              const keys = new Set<string>(
                Array.isArray(row.property_keys) ? row.property_keys : []
              );

              byName.set(row.name, {
                lastOccurredAt: row.last_occurred_at,
                propertyKeys: keys,
              });
            }

            for (const row of webhookRows) {
              if (row.name === null || row.name === "") {
                continue;
              }

              let entry = byName.get(row.name);

              if (entry === undefined) {
                entry = {
                  lastOccurredAt: null,
                  propertyKeys: new Set<string>(),
                };
                byName.set(row.name, entry);
              }

              if (Array.isArray(row.property_keys)) {
                for (const key of row.property_keys) {
                  entry.propertyKeys.add(key);
                }
              }
            }

            const sorted = [...byName.entries()]
              .toSorted(([nameA, a], [nameB, b]) => {
                if (a.lastOccurredAt === null && b.lastOccurredAt !== null) {
                  return 1;
                }

                if (a.lastOccurredAt !== null && b.lastOccurredAt === null) {
                  return -1;
                }

                if (a.lastOccurredAt !== null && b.lastOccurredAt !== null) {
                  const diff =
                    b.lastOccurredAt.getTime() - a.lastOccurredAt.getTime();

                  if (diff !== 0) {
                    return diff;
                  }
                }

                return nameA.localeCompare(nameB);
              })
              .slice(0, MAX_EVENT_NAMES)
              .map(([name, entry]) => ({
                lastOccurredAt:
                  entry.lastOccurredAt === null
                    ? null
                    : DateTime.fromDateUnsafe(entry.lastOccurredAt),
                name,
                propertyKeys: [...entry.propertyKeys]
                  .toSorted()
                  .slice(0, MAX_PROPERTY_KEYS_PER_EVENT),
              }));

            return yield* decodeEventNameSummaries(sorted).pipe(Effect.orDie);
          })
        ).pipe(Effect.catchTag("SqlError", Effect.die)),

      pageForContact: (contactId, filter) =>
        withRepeatableReadReadOnly(db, () =>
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
              totalCapped: page.totalCapped,
            }).pipe(Effect.orDie);
          })
        ).pipe(Effect.catchTag("SqlError", Effect.die)),

      pruneExpiredIdempotencyKeys: (now) =>
        Effect.gen(function* pruneKeys() {
          const cutoffDate = DateTime.toDateUtc(now);
          let totalDeleted = 0;

          for (let chunk = 0; chunk < MAX_PRUNE_CHUNKS_PER_RUN; chunk += 1) {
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
              break;
            }
          }

          return totalDeleted;
        }),

      record: (input) =>
        Effect.gen(function* recordEvent() {
          const organization = yield* currentOrganizationId;

          const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
            db,
            cipher,
            random,
            organization
          );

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
                  orgKey,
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
