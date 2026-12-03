import type { ContactFilter } from "@repo/core";
import { Contacts, currentOrganizationId } from "@repo/core";
import type { ListId, OrganizationId } from "@repo/domain";
import {
  Contact,
  ContactAlreadyExists,
  ContactPage,
  ListNotFound,
  newContactId,
  newSubscriptionId,
} from "@repo/domain";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "./database.ts";
import { newestFirstPage } from "./newest-first-page.ts";
import { requireLists } from "./require-lists.ts";
import { contactEngagement, contacts, lists, subscriptions } from "./schema.ts";

const decodeContact = Schema.decodeUnknownEffect(Contact);

const decodePage = Schema.decodeUnknownEffect(ContactPage);

interface SubscriptionRow {
  readonly contactId: string;
  readonly listId: string;
  readonly status: string;
  readonly consentSource: string | null;
  readonly consentedAt: Date | null;
  readonly createdAt: Date;
}

interface EngagementRow {
  readonly sentCount: number | null;
  readonly bouncedCount: number | null;
  readonly complainedCount: number | null;
  readonly unsubscribedCount: number | null;
  readonly openedCount: number | null;
  readonly clickedCount: number | null;
  readonly lastSentAt: Date | null;
  readonly lastOpenedAt: Date | null;
  readonly lastClickedAt: Date | null;
}

interface ContactRow {
  readonly id: string;
  readonly email: string;
  readonly createdAt: Date;
}

const NO_ENGAGEMENT: EngagementRow = {
  bouncedCount: 0,
  clickedCount: 0,
  complainedCount: 0,
  lastClickedAt: null,
  lastOpenedAt: null,
  lastSentAt: null,
  openedCount: 0,
  sentCount: 0,
  unsubscribedCount: 0,
};

const contactColumns = {
  createdAt: contacts.createdAt,
  email: contacts.email,
  id: contacts.id,
};

const contactPageColumns = {
  ...contactColumns,
  bouncedCount: contactEngagement.bouncedCount,
  clickedCount: contactEngagement.clickedCount,
  complainedCount: contactEngagement.complainedCount,
  lastClickedAt: contactEngagement.lastClickedAt,
  lastOpenedAt: contactEngagement.lastOpenedAt,
  lastSentAt: contactEngagement.lastSentAt,
  openedCount: contactEngagement.openedCount,
  sentCount: contactEngagement.sentCount,
  unsubscribedCount: contactEngagement.unsubscribedCount,
};

const subscriptionColumns = {
  consentSource: subscriptions.consentSource,
  consentedAt: subscriptions.consentedAt,
  contactId: subscriptions.contactId,
  createdAt: subscriptions.createdAt,
  listId: subscriptions.listId,
  status: subscriptions.status,
};

const optionalDate = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

const toContact = (
  row: ContactRow & EngagementRow,
  subscriptionRows: readonly SubscriptionRow[]
) => ({
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  email: row.email,
  engagement: {
    bounced: row.bouncedCount ?? 0,
    clicked: row.clickedCount ?? 0,
    complained: row.complainedCount ?? 0,
    lastClickedAt: optionalDate(row.lastClickedAt),
    lastOpenedAt: optionalDate(row.lastOpenedAt),
    lastSentAt: optionalDate(row.lastSentAt),
    opened: row.openedCount ?? 0,
    sent: row.sentCount ?? 0,
    unsubscribed: row.unsubscribedCount ?? 0,
  },
  id: row.id,
  subscriptions: subscriptionRows.map((subscription) => ({
    consentSource: subscription.consentSource,
    consentedAt:
      subscription.consentedAt === null
        ? null
        : DateTime.fromDateUnsafe(subscription.consentedAt),
    createdAt: DateTime.fromDateUnsafe(subscription.createdAt),
    listId: subscription.listId,
    status: subscription.status,
  })),
});

const contactsMatching = (
  organization: OrganizationId,
  filter: ContactFilter
) => {
  const status =
    filter.status === undefined
      ? sql``
      : sql`and ${subscriptions.status} = ${filter.status}`;

  return filter.list === undefined
    ? undefined
    : sql`exists (select 1 from ${subscriptions} where ${subscriptions.organizationId} = ${organization} and ${subscriptions.contactId} = ${contacts.id} and ${subscriptions.listId} = ${filter.list} ${status})`;
};

/**
 * An Organization's Contacts in Postgres. Every query is scoped to the
 * request's `CurrentOrganization`. A failed query is a defect.
 */
export const ContactsLive = Layer.effect(
  Contacts,
  Effect.gen(function* contactsRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    const subscriptionsOf = (
      organization: OrganizationId,
      ids: readonly string[]
    ) =>
      ids.length === 0
        ? Effect.succeed(new Map<string, SubscriptionRow[]>())
        : db
            .select(subscriptionColumns)
            .from(subscriptions)
            .where(
              and(
                eq(subscriptions.organizationId, organization),
                inArray(subscriptions.contactId, [...ids])
              )
            )
            .orderBy(asc(subscriptions.createdAt), asc(subscriptions.id))
            .pipe(
              Effect.orDie,
              Effect.map((rows) => {
                const byContact = new Map<string, SubscriptionRow[]>();

                for (const row of rows) {
                  const forContact = byContact.get(row.contactId) ?? [];
                  forContact.push(row);
                  byContact.set(row.contactId, forContact);
                }

                return byContact;
              })
            );

    return {
      create: (email, listIds, onPending) =>
        Effect.gen(function* createContact() {
          const organization = yield* currentOrganizationId;
          const uniqueListIds = [...new Set<ListId>(listIds)];

          const id = yield* withRandom(newContactId);

          const subscriptionIds = yield* Effect.all(
            uniqueListIds.map(() => withRandom(newSubscriptionId))
          );

          const { contact, subscribed } = yield* db
            .transaction(() =>
              Effect.gen(function* insertContact() {
                const chosenLists =
                  uniqueListIds.length === 0
                    ? []
                    : yield* db
                        .select({
                          doubleOptIn: lists.doubleOptIn,
                          id: lists.id,
                        })
                        .from(lists)
                        .where(
                          and(
                            eq(lists.organizationId, organization),
                            inArray(lists.id, uniqueListIds)
                          )
                        )
                        .pipe(Effect.orDie);

                if (chosenLists.length !== uniqueListIds.length) {
                  return yield* new ListNotFound();
                }

                const doubleOptInById = new Map(
                  chosenLists.map((list) => [list.id, list.doubleOptIn])
                );

                const [created] = yield* db
                  .insert(contacts)
                  .values({ email, id, organizationId: organization })
                  .onConflictDoNothing()
                  .returning(contactColumns)
                  .pipe(Effect.orDie);

                if (created === undefined) {
                  return yield* new ContactAlreadyExists();
                }

                const rows =
                  uniqueListIds.length === 0
                    ? []
                    : yield* db
                        .insert(subscriptions)
                        .values(
                          uniqueListIds.map((listId, index) => {
                            const doubleOptIn =
                              doubleOptInById.get(listId) ?? false;

                            return {
                              consentSource: doubleOptIn ? null : "member",
                              consentedAt: doubleOptIn ? null : sql`now()`,
                              contactId: id,
                              id: subscriptionIds[index] ?? "",
                              listId,
                              organizationId: organization,
                              status: doubleOptIn ? "pending" : "subscribed",
                            };
                          })
                        )
                        .returning({
                          ...subscriptionColumns,
                          id: subscriptions.id,
                        })
                        .pipe(Effect.orDie);

                const pending = uniqueListIds.flatMap((listId) =>
                  doubleOptInById.get(listId) === true
                    ? [{ contactId: id, listId }]
                    : []
                );

                if (pending.length > 0) {
                  yield* onPending(pending);
                }

                return {
                  contact: created,
                  subscribed: rows.toSorted((a, b) => (a.id < b.id ? -1 : 1)),
                };
              })
            )
            .pipe(Effect.catchTag("SqlError", (error) => Effect.die(error)));

          return yield* decodeContact(
            toContact({ ...contact, ...NO_ENGAGEMENT }, subscribed)
          ).pipe(Effect.orDie);
        }),

      page: (filter) =>
        db
          .transaction(
            () =>
              Effect.gen(function* contactPage() {
                const organization = yield* currentOrganizationId;

                if (filter.list !== undefined) {
                  yield* requireLists(db, organization, [filter.list]);
                }

                const { items, next, previous, start, total } =
                  yield* newestFirstPage(db, {
                    cursor: filter,
                    id: contacts.id,
                    matching: contactsMatching(organization, filter),
                    scope: eq(contacts.organizationId, organization),
                    rows: (where, order, limit) =>
                      db
                        .select(contactPageColumns)
                        .from(contacts)
                        .leftJoin(
                          contactEngagement,
                          and(
                            eq(
                              contactEngagement.organizationId,
                              contacts.organizationId
                            ),
                            eq(contactEngagement.contactId, contacts.id)
                          )
                        )
                        .where(where)
                        .orderBy(order)
                        .limit(limit),
                    table: contacts,
                  });

                const subscriptionsByContact = yield* subscriptionsOf(
                  organization,
                  items.map((item) => item.id)
                );

                return yield* decodePage({
                  contacts: items.map((item) =>
                    toContact(item, subscriptionsByContact.get(item.id) ?? [])
                  ),
                  next,
                  previous,
                  start,
                  total,
                }).pipe(Effect.orDie);
              }),
            { accessMode: "read only", isolationLevel: "repeatable read" }
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),
    };
  })
);
