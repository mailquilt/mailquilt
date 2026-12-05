import { currentOrganizationId, Lists } from "@repo/core";
import type {
  ListId,
  OrganizationId,
  ProviderConnectionId,
} from "@repo/domain";
import {
  AddedToList,
  ContactIdSchema,
  ContactNotFound,
  DEFAULT_CONFIRMATION_BODY,
  DEFAULT_CONFIRMATION_BUTTON_LABEL,
  DEFAULT_CONFIRMATION_SUBJECT,
  List,
  ListNotFound,
  newListId,
  newSubscriptionId,
  ProviderConnectionNotFound,
} from "@repo/domain";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "./database.ts";
import {
  contacts,
  lists,
  providerConnections,
  subscriptions,
} from "./schema.ts";

const decodeList = Schema.decodeUnknownEffect(List);

const decodeLists = Schema.decodeUnknownEffect(Schema.Array(List));

const decodeAddedToList = Schema.decodeUnknownEffect(AddedToList);

const countWithStatus = (status: string) =>
  sql<number>`(count(${subscriptions.id}) filter (where ${subscriptions.status} = ${status}))::int`;

const listColumns = {
  confirmationBody: lists.confirmationBody,
  confirmationButtonLabel: lists.confirmationButtonLabel,
  confirmationProviderConnectionId: lists.confirmationProviderConnectionId,
  confirmationSubject: lists.confirmationSubject,
  createdAt: lists.createdAt,
  doubleOptIn: lists.doubleOptIn,
  id: lists.id,
  name: lists.name,
  pending: countWithStatus("pending"),
  subscribed: countWithStatus("subscribed"),
  unsubscribed: countWithStatus("unsubscribed"),
};

interface ListRow {
  readonly id: string;
  readonly name: string;
  readonly doubleOptIn: boolean;
  readonly confirmationSubject: string;
  readonly confirmationBody: string;
  readonly confirmationButtonLabel: string;
  readonly confirmationProviderConnectionId: string | null;
  readonly createdAt: Date;
  readonly subscribed: number;
  readonly pending: number;
  readonly unsubscribed: number;
}

interface ListUpdateValues {
  confirmationBody?: string;
  confirmationButtonLabel?: string;
  confirmationProviderConnectionId?: string | null;
  confirmationSubject?: string;
  doubleOptIn: boolean;
  name: string;
  updatedAt: ReturnType<typeof sql>;
}

const toList = (row: ListRow) => ({
  confirmationEmail: {
    body: row.confirmationBody,
    buttonLabel: row.confirmationButtonLabel,
    providerConnectionId: row.confirmationProviderConnectionId,
    subject: row.confirmationSubject,
  },
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  doubleOptIn: row.doubleOptIn,
  id: row.id,
  name: row.name,
  subscriptions: {
    pending: row.pending,
    subscribed: row.subscribed,
    unsubscribed: row.unsubscribed,
  },
});

const requireProviderConnection = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  id: ProviderConnectionId | null | undefined
) =>
  id === null || id === undefined
    ? Effect.void
    : db
        .select({ id: providerConnections.id })
        .from(providerConnections)
        .where(
          and(
            eq(providerConnections.organizationId, organization),
            eq(providerConnections.id, id)
          )
        )
        .for("key share")
        .pipe(
          Effect.orDie,
          Effect.flatMap(([row]) =>
            row === undefined
              ? Effect.fail(new ProviderConnectionNotFound())
              : Effect.void
          )
        );

/**
 * An Organization's Lists in Postgres, each with its double opt-in settings
 * and how many of its Subscriptions have each status. Every query is scoped
 * to the request's `CurrentOrganization`. A failed query is a defect.
 */
export const ListsLive = Layer.effect(
  Lists,
  Effect.gen(function* listsRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    const listsWithCounts = (organization: OrganizationId, id?: ListId) =>
      db
        .select(listColumns)
        .from(lists)
        .leftJoin(
          subscriptions,
          and(
            eq(subscriptions.organizationId, lists.organizationId),
            eq(subscriptions.listId, lists.id)
          )
        )
        .where(
          and(
            eq(lists.organizationId, organization),
            id === undefined ? undefined : eq(lists.id, id)
          )
        )
        .groupBy(lists.id)
        .orderBy(asc(lists.createdAt), asc(lists.id))
        .pipe(Effect.orDie);

    return {
      addContacts: (listId, contactIds, onPending) =>
        db
          .transaction(() =>
            Effect.gen(function* addContacts() {
              const organization = yield* currentOrganizationId;
              const unique = [...new Set(contactIds)].toSorted();

              const [list] = yield* db
                .select({ doubleOptIn: lists.doubleOptIn, id: lists.id })
                .from(lists)
                .where(
                  and(
                    eq(lists.organizationId, organization),
                    eq(lists.id, listId)
                  )
                )
                .for("key share")
                .pipe(Effect.orDie);

              if (list === undefined) {
                return yield* new ListNotFound();
              }

              const found = yield* db
                .select({ id: contacts.id })
                .from(contacts)
                .where(
                  and(
                    eq(contacts.organizationId, organization),
                    inArray(contacts.id, unique)
                  )
                )
                .orderBy(asc(contacts.id))
                .for("key share")
                .pipe(Effect.orDie);

              if (found.length !== unique.length) {
                return yield* new ContactNotFound();
              }

              const existing = yield* db
                .select({
                  contactId: subscriptions.contactId,
                  status: subscriptions.status,
                })
                .from(subscriptions)
                .where(
                  and(
                    eq(subscriptions.organizationId, organization),
                    eq(subscriptions.listId, listId),
                    inArray(subscriptions.contactId, unique)
                  )
                )
                .pipe(Effect.orDie);

              const onList = new Set(existing.map((row) => row.contactId));
              const toAdd = unique.filter((id) => !onList.has(id));

              const ids = yield* Effect.all(
                toAdd.map(() => withRandom(newSubscriptionId))
              );

              const added =
                toAdd.length === 0
                  ? []
                  : yield* db
                      .insert(subscriptions)
                      .values(
                        toAdd.map((contactId, index) => ({
                          consentSource: list.doubleOptIn ? null : "member",
                          consentedAt: list.doubleOptIn ? null : sql`now()`,
                          contactId,
                          id: ids[index] ?? "",
                          listId,
                          organizationId: organization,
                          status: list.doubleOptIn ? "pending" : "subscribed",
                        }))
                      )
                      .onConflictDoNothing({
                        target: [subscriptions.listId, subscriptions.contactId],
                      })
                      .returning({ contactId: subscriptions.contactId })
                      .pipe(Effect.orDie);

              if (list.doubleOptIn && added.length > 0) {
                yield* onPending(
                  added.map((row) => ContactIdSchema.make(row.contactId))
                );
              }

              const withStatus = (status: string) =>
                existing.filter((row) => row.status === status).length;

              const raced = toAdd.length - added.length;

              return yield* decodeAddedToList({
                added: added.length,
                alreadySubscribed:
                  withStatus("subscribed") + (list.doubleOptIn ? 0 : raced),
                leftPending:
                  withStatus("pending") + (list.doubleOptIn ? raced : 0),
                leftUnsubscribed: withStatus("unsubscribed"),
              }).pipe(Effect.orDie);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      all: Effect.gen(function* allLists() {
        const organization = yield* currentOrganizationId;
        const rows = yield* listsWithCounts(organization);

        return yield* decodeLists(rows.map(toList));
      }).pipe(Effect.orDie),

      create: (input) =>
        db
          .transaction(() =>
            Effect.gen(function* createList() {
              const organization = yield* currentOrganizationId;
              const confirmation = input.confirmationEmail;

              yield* requireProviderConnection(
                db,
                organization,
                confirmation?.providerConnectionId
              );

              const id = yield* withRandom(newListId);
              const doubleOptIn = input.doubleOptIn ?? false;

              const confirmationSubject =
                confirmation?.subject ?? DEFAULT_CONFIRMATION_SUBJECT;

              const confirmationBody =
                confirmation?.body ?? DEFAULT_CONFIRMATION_BODY;

              const confirmationButtonLabel =
                confirmation?.buttonLabel ?? DEFAULT_CONFIRMATION_BUTTON_LABEL;

              const confirmationProviderConnectionId =
                confirmation?.providerConnectionId ?? null;

              const [created] = yield* db
                .insert(lists)
                .values({
                  confirmationBody,
                  confirmationButtonLabel,
                  confirmationProviderConnectionId,
                  confirmationSubject,
                  doubleOptIn,
                  id,
                  name: input.name,
                  organizationId: organization,
                })
                .returning({ createdAt: lists.createdAt })
                .pipe(Effect.orDie);

              return yield* decodeList(
                toList({
                  confirmationBody,
                  confirmationButtonLabel,
                  confirmationProviderConnectionId,
                  confirmationSubject,
                  createdAt: created?.createdAt ?? new Date(Number.NaN),
                  doubleOptIn,
                  id,
                  name: input.name,
                  pending: 0,
                  subscribed: 0,
                  unsubscribed: 0,
                })
              ).pipe(Effect.orDie);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      get: (id) =>
        Effect.gen(function* getList() {
          const organization = yield* currentOrganizationId;
          const [row] = yield* listsWithCounts(organization, id);

          if (row === undefined) {
            return yield* new ListNotFound();
          }

          return yield* decodeList(toList(row)).pipe(Effect.orDie);
        }),

      update: (id, changes) =>
        db
          .transaction(() =>
            Effect.gen(function* updateList() {
              const organization = yield* currentOrganizationId;
              const confirmation = changes.confirmationEmail;

              yield* requireProviderConnection(
                db,
                organization,
                confirmation?.providerConnectionId
              );

              const values: ListUpdateValues = {
                doubleOptIn: changes.doubleOptIn,
                name: changes.name,
                updatedAt: sql`now()`,
              };

              if (confirmation?.subject !== undefined) {
                values.confirmationSubject = confirmation.subject;
              }

              if (confirmation?.body !== undefined) {
                values.confirmationBody = confirmation.body;
              }

              if (confirmation?.buttonLabel !== undefined) {
                values.confirmationButtonLabel = confirmation.buttonLabel;
              }

              if (confirmation?.providerConnectionId !== undefined) {
                values.confirmationProviderConnectionId =
                  confirmation.providerConnectionId;
              }

              const [updated] = yield* db
                .update(lists)
                .set(values)
                .where(
                  and(eq(lists.organizationId, organization), eq(lists.id, id))
                )
                .returning({ id: lists.id })
                .pipe(Effect.orDie);

              if (updated === undefined) {
                return yield* new ListNotFound();
              }

              const [row] = yield* listsWithCounts(organization, id);

              if (row === undefined) {
                return yield* new ListNotFound();
              }

              return yield* decodeList(toList(row)).pipe(Effect.orDie);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),
    };
  })
);
