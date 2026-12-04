import type { ContactFilter } from "@repo/core";
import { Contacts, currentOrganizationId } from "@repo/core";
import type {
  ContactFieldFilterOperator,
  ContactFieldsPatch,
  ContactFieldValue,
  ListId,
  OrganizationId,
  SubscriptionStatus,
  TypedContactFieldValue,
} from "@repo/domain";
import {
  Contact,
  ContactAlreadyExists,
  ContactFieldNotFound,
  ContactFieldTypeSchema,
  ContactIdSchema,
  ContactNotFound,
  ContactPage,
  InvalidContactFieldValue,
  ListIdSchema,
  ListNotFound,
  newContactId,
  newSubscriptionId,
  parseContactFieldFilterValue,
  SubscriptionStatusSchema,
  validateContactFieldValue,
} from "@repo/domain";
import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "./database.ts";
import { newestFirstPage } from "./newest-first-page.ts";
import { requireLists } from "./require-lists.ts";
import {
  contactEngagement,
  contactFields,
  contactFieldValues,
  contacts,
  lists,
  subscriptions,
} from "./schema.ts";

const decodeContact = Schema.decodeUnknownEffect(Contact);

const decodePage = Schema.decodeUnknownEffect(ContactPage);

const decodeFieldType = Schema.decodeUnknownSync(ContactFieldTypeSchema);

const decodeSubscriptionStatus = Schema.decodeUnknownSync(
  SubscriptionStatusSchema
);

const LIKE_SPECIAL_CHARACTERS = /[\\%_]/gu;

const escapeLikePattern = (value: string) =>
  value.replaceAll(LIKE_SPECIAL_CHARACTERS, "\\$&");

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

interface FieldValueRow {
  readonly contactId: string;
  readonly key: string;
  readonly type: string;
  readonly valueText: string | null;
  readonly valueNumber: number | null;
  readonly valueDate: string | null;
  readonly valueBoolean: boolean | null;
}

interface ResolvedFieldUpsert {
  readonly fieldId: string;
  readonly key: string;
  readonly typed: TypedContactFieldValue;
}

interface ResolvedFieldWrites {
  readonly toDeleteFieldIds: readonly string[];
  readonly toUpsert: readonly ResolvedFieldUpsert[];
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

const fieldValueColumns = {
  contactId: contactFieldValues.contactId,
  key: contactFields.key,
  type: contactFields.type,
  valueBoolean: contactFieldValues.valueBoolean,
  valueDate: contactFieldValues.valueDate,
  valueNumber: contactFieldValues.valueNumber,
  valueText: contactFieldValues.valueText,
};

const optionalDate = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

const extractFieldValue = (row: FieldValueRow) => {
  if (row.type === "text") {
    return row.valueText;
  }

  if (row.type === "number") {
    return row.valueNumber;
  }

  if (row.type === "date") {
    return row.valueDate;
  }

  return row.valueBoolean;
};

const toContact = (
  row: ContactRow & EngagementRow,
  subscriptionRows: readonly SubscriptionRow[],
  fields: Record<string, ContactFieldValue>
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
  fields,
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

const fieldRowValues = (
  organization: OrganizationId,
  contactId: string,
  entry: ResolvedFieldUpsert
) => ({
  contactId,
  fieldId: entry.fieldId,
  organizationId: organization,
  valueBoolean: entry.typed.type === "boolean" ? entry.typed.value : null,
  valueDate: entry.typed.type === "date" ? entry.typed.value : null,
  valueNumber: entry.typed.type === "number" ? entry.typed.value : null,
  valueText: entry.typed.type === "text" ? entry.typed.value : null,
});

const comparisonOperator = (operator: ContactFieldFilterOperator) => {
  if (operator === "gt") {
    return sql.raw(">");
  }

  if (operator === "gte") {
    return sql.raw(">=");
  }

  if (operator === "lt") {
    return sql.raw("<");
  }

  if (operator === "lte") {
    return sql.raw("<=");
  }

  return sql.raw("=");
};

const fieldValueCondition = (
  operator: ContactFieldFilterOperator,
  typed: TypedContactFieldValue | null
) => {
  if (operator === "exists" || typed === null) {
    return;
  }

  if (typed.type === "text") {
    if (operator === "contains") {
      const pattern = `%${escapeLikePattern(typed.value)}%`;

      return sql`lower(${contactFieldValues.valueText}) like lower(${pattern}) escape '\\'`;
    }

    return sql`lower(${contactFieldValues.valueText}) = lower(${typed.value})`;
  }

  if (typed.type === "number") {
    return sql`${contactFieldValues.valueNumber} ${comparisonOperator(operator)} ${typed.value}`;
  }

  if (typed.type === "date") {
    return sql`${contactFieldValues.valueDate} ${comparisonOperator(operator)} ${typed.value}::date`;
  }

  return sql`${contactFieldValues.valueBoolean} = ${typed.value}`;
};

const listPredicate = (organization: OrganizationId, filter: ContactFilter) => {
  if (filter.listId === undefined) {
    return;
  }

  const status =
    filter.status === undefined
      ? sql``
      : sql`and ${subscriptions.status} = ${filter.status}`;

  return sql`exists (select 1 from ${subscriptions} where ${subscriptions.organizationId} = ${organization} and ${subscriptions.contactId} = ${contacts.id} and ${subscriptions.listId} = ${filter.listId} ${status})`;
};

const searchPredicate = (search: string | undefined) => {
  if (search === undefined) {
    return;
  }

  const pattern = `%${escapeLikePattern(search)}%`;

  return sql`lower(${contacts.email}) like lower(${pattern}) escape '\\'`;
};

const fieldPredicate = (
  organization: OrganizationId,
  fieldId: string,
  valueCondition: SQL | undefined
) => {
  const valueClause =
    valueCondition === undefined ? sql`` : sql`and ${valueCondition}`;

  return sql`exists (select 1 from ${contactFieldValues} where ${contactFieldValues.organizationId} = ${organization} and ${contactFieldValues.contactId} = ${contacts.id} and ${contactFieldValues.fieldId} = ${fieldId} ${valueClause})`;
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

    const fieldValuesOf = (
      organization: OrganizationId,
      ids: readonly string[]
    ) =>
      ids.length === 0
        ? Effect.succeed(new Map<string, Record<string, ContactFieldValue>>())
        : db
            .select(fieldValueColumns)
            .from(contactFieldValues)
            .innerJoin(
              contactFields,
              and(
                eq(
                  contactFields.organizationId,
                  contactFieldValues.organizationId
                ),
                eq(contactFields.id, contactFieldValues.fieldId)
              )
            )
            .where(
              and(
                eq(contactFieldValues.organizationId, organization),
                inArray(contactFieldValues.contactId, [...ids])
              )
            )
            .pipe(
              Effect.orDie,
              Effect.map((rows) => {
                const byContact = new Map<
                  string,
                  Record<string, ContactFieldValue>
                >();

                for (const row of rows) {
                  const value = extractFieldValue(row);

                  if (value !== null) {
                    const forContact = byContact.get(row.contactId) ?? {};
                    forContact[row.key] = value;
                    byContact.set(row.contactId, forContact);
                  }
                }

                return byContact;
              })
            );

    const resolveFieldWrites = (
      organization: OrganizationId,
      input: ContactFieldsPatch
    ) =>
      Effect.gen(function* validateFieldPatch() {
        const entries = Object.entries(input);

        if (entries.length === 0) {
          return {
            toDeleteFieldIds: [],
            toUpsert: [],
          } satisfies ResolvedFieldWrites;
        }

        const keys = entries.map(([key]) => key);

        const definitions = yield* db
          .select({
            id: contactFields.id,
            key: contactFields.key,
            type: contactFields.type,
          })
          .from(contactFields)
          .where(
            and(
              eq(contactFields.organizationId, organization),
              inArray(contactFields.key, keys)
            )
          )
          .for("key share")
          .pipe(Effect.orDie);

        const definitionByKey = new Map(
          definitions.map((definition) => [definition.key, definition])
        );

        const toDeleteFieldIds: string[] = [];
        const toUpsert: ResolvedFieldUpsert[] = [];

        for (const [key, rawValue] of entries) {
          const definition = definitionByKey.get(key);

          if (definition === undefined) {
            return yield* new InvalidContactFieldValue({
              detail: "No custom field with this key exists.",
              key,
            });
          }

          if (rawValue === null) {
            toDeleteFieldIds.push(definition.id);
          } else {
            const type = decodeFieldType(definition.type);
            const checked = validateContactFieldValue(type, rawValue);

            if (!checked.ok) {
              return yield* new InvalidContactFieldValue({
                detail: checked.detail,
                key,
              });
            }

            toUpsert.push({
              fieldId: definition.id,
              key,
              typed: checked.value,
            });
          }
        }

        return {
          toDeleteFieldIds,
          toUpsert,
        } satisfies ResolvedFieldWrites;
      });

    const applyFieldWrites = (
      organization: OrganizationId,
      contactId: string,
      writes: ResolvedFieldWrites
    ) =>
      Effect.gen(function* persistFieldWrites() {
        if (writes.toDeleteFieldIds.length > 0) {
          yield* db
            .delete(contactFieldValues)
            .where(
              and(
                eq(contactFieldValues.organizationId, organization),
                eq(contactFieldValues.contactId, contactId),
                inArray(contactFieldValues.fieldId, [
                  ...writes.toDeleteFieldIds,
                ])
              )
            )
            .pipe(Effect.orDie);
        }

        if (writes.toUpsert.length > 0) {
          yield* db
            .insert(contactFieldValues)
            .values(
              writes.toUpsert.map((entry) =>
                fieldRowValues(organization, contactId, entry)
              )
            )
            .onConflictDoUpdate({
              set: {
                updatedAt: sql`now()`,
                valueBoolean: sql`excluded.value_boolean`,
                valueDate: sql`excluded.value_date`,
                valueNumber: sql`excluded.value_number`,
                valueText: sql`excluded.value_text`,
              },
              target: [
                contactFieldValues.contactId,
                contactFieldValues.fieldId,
              ],
            })
            .pipe(Effect.orDie);
        }
      });

    const resolveFilterPredicate = (
      organization: OrganizationId,
      filter: ContactFilter
    ) =>
      Effect.gen(function* buildFilterPredicate() {
        if (filter.listId !== undefined) {
          yield* requireLists(db, organization, [filter.listId]);
        }

        let fieldFilterSql: SQL | undefined;

        if (filter.fieldKey !== undefined) {
          const [definition] = yield* db
            .select({
              id: contactFields.id,
              type: contactFields.type,
            })
            .from(contactFields)
            .where(
              and(
                eq(contactFields.organizationId, organization),
                eq(contactFields.key, filter.fieldKey)
              )
            )
            .pipe(Effect.orDie);

          if (definition === undefined) {
            return yield* new ContactFieldNotFound();
          }

          const fieldType = decodeFieldType(definition.type);
          const operator = filter.fieldOp ?? "eq";

          const parsed = parseContactFieldFilterValue(
            fieldType,
            operator,
            filter.fieldValue
          );

          if (!parsed.ok) {
            return yield* new InvalidContactFieldValue({
              detail: parsed.detail,
              key: filter.fieldKey,
            });
          }

          fieldFilterSql = fieldPredicate(
            organization,
            definition.id,
            fieldValueCondition(operator, parsed.value)
          );
        }

        return and(
          listPredicate(organization, filter),
          searchPredicate(filter.search),
          fieldFilterSql
        );
      });

    return {
      create: (email, listIds, fields, onPending) =>
        Effect.gen(function* createContact() {
          const organization = yield* currentOrganizationId;
          const uniqueListIds = [...new Set<ListId>(listIds)];

          const id = yield* withRandom(newContactId);

          const subscriptionIds = yield* Effect.all(
            uniqueListIds.map(() => withRandom(newSubscriptionId))
          );

          const { contact, savedFields, subscribed } = yield* db
            .transaction(() =>
              Effect.gen(function* insertContact() {
                const writes = yield* resolveFieldWrites(organization, fields);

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

                if (writes.toUpsert.length > 0) {
                  yield* db
                    .insert(contactFieldValues)
                    .values(
                      writes.toUpsert.map((entry) =>
                        fieldRowValues(organization, id, entry)
                      )
                    )
                    .pipe(Effect.orDie);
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

                const valuesMap: Record<string, ContactFieldValue> = {};

                for (const entry of writes.toUpsert) {
                  valuesMap[entry.key] = entry.typed.value;
                }

                return {
                  contact: created,
                  savedFields: valuesMap,
                  subscribed: rows.toSorted((a, b) => (a.id < b.id ? -1 : 1)),
                };
              })
            )
            .pipe(Effect.catchTag("SqlError", (error) => Effect.die(error)));

          return yield* decodeContact(
            toContact({ ...contact, ...NO_ENGAGEMENT }, subscribed, savedFields)
          ).pipe(Effect.orDie);
        }),

      get: (id) =>
        db
          .transaction(
            () =>
              Effect.gen(function* getContact() {
                const organization = yield* currentOrganizationId;

                const [row] = yield* db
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
                  .where(
                    and(
                      eq(contacts.organizationId, organization),
                      eq(contacts.id, id)
                    )
                  )
                  .pipe(Effect.orDie);

                if (row === undefined) {
                  return yield* new ContactNotFound();
                }

                const subscriptionsByContact = yield* subscriptionsOf(
                  organization,
                  [id]
                );

                const fieldsByContact = yield* fieldValuesOf(organization, [
                  id,
                ]);

                return yield* decodeContact(
                  toContact(
                    row,
                    subscriptionsByContact.get(id) ?? [],
                    fieldsByContact.get(id) ?? {}
                  )
                ).pipe(Effect.orDie);
              }),
            { accessMode: "read only", isolationLevel: "repeatable read" }
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      exportBatch: (filter, after, limit) =>
        db
          .transaction(
            () =>
              Effect.gen(function* contactExportBatch() {
                const organization = yield* currentOrganizationId;

                const matching = yield* resolveFilterPredicate(
                  organization,
                  filter.list === undefined
                    ? filter
                    : { ...filter, listId: filter.list }
                );

                const cursorCondition =
                  after === undefined ? undefined : lt(contacts.id, after);

                const fetched = yield* db
                  .select({
                    ...contactColumns,
                    optedOutAt: contacts.optedOutAt,
                  })
                  .from(contacts)
                  .where(
                    and(
                      eq(contacts.organizationId, organization),
                      matching,
                      cursorCondition
                    )
                  )
                  .orderBy(desc(contacts.id))
                  .limit(limit + 1)
                  .pipe(Effect.orDie);

                const hasMore = fetched.length > limit;
                const items = hasMore ? fetched.slice(0, limit) : fetched;
                const ids = items.map((item) => item.id);

                const subscriptionsByContact = yield* subscriptionsOf(
                  organization,
                  ids
                );

                const fieldsByContact = yield* fieldValuesOf(organization, ids);

                const lastItem = items.at(-1);

                const nextCursor =
                  hasMore && lastItem !== undefined
                    ? ContactIdSchema.make(lastItem.id)
                    : null;

                return {
                  nextCursor,
                  rows: items.map((item) => {
                    const statusByList = new Map<ListId, SubscriptionStatus>();

                    for (const subscription of subscriptionsByContact.get(
                      item.id
                    ) ?? []) {
                      statusByList.set(
                        ListIdSchema.make(subscription.listId),
                        decodeSubscriptionStatus(subscription.status)
                      );
                    }

                    return {
                      createdAt: DateTime.fromDateUnsafe(item.createdAt),
                      email: item.email,
                      fields: fieldsByContact.get(item.id) ?? {},
                      optedOutAt: optionalDate(item.optedOutAt),
                      subscriptions: statusByList,
                    };
                  }),
                };
              }),
            { accessMode: "read only", isolationLevel: "repeatable read" }
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      page: (filter) =>
        db
          .transaction(
            () =>
              Effect.gen(function* contactPage() {
                const organization = yield* currentOrganizationId;

                const matching = yield* resolveFilterPredicate(
                  organization,
                  filter
                );

                const { items, next, previous, start, total } =
                  yield* newestFirstPage(db, {
                    cursor: filter,
                    id: contacts.id,
                    matching,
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

                const ids = items.map((item) => item.id);

                const subscriptionsByContact = yield* subscriptionsOf(
                  organization,
                  ids
                );

                const fieldsByContact = yield* fieldValuesOf(organization, ids);

                return yield* decodePage({
                  contacts: items.map((item) =>
                    toContact(
                      item,
                      subscriptionsByContact.get(item.id) ?? [],
                      fieldsByContact.get(item.id) ?? {}
                    )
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

      update: (id, fields) =>
        db
          .transaction(() =>
            Effect.gen(function* updateContact() {
              const organization = yield* currentOrganizationId;

              const [locked] = yield* db
                .select({ id: contacts.id })
                .from(contacts)
                .where(
                  and(
                    eq(contacts.organizationId, organization),
                    eq(contacts.id, id)
                  )
                )
                .for("update")
                .pipe(Effect.orDie);

              if (locked === undefined) {
                return yield* new ContactNotFound();
              }

              const [row] = yield* db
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
                .where(
                  and(
                    eq(contacts.organizationId, organization),
                    eq(contacts.id, id)
                  )
                )
                .pipe(Effect.orDie);

              if (row === undefined) {
                return yield* new ContactNotFound();
              }

              const writes = yield* resolveFieldWrites(organization, fields);

              yield* applyFieldWrites(organization, id, writes);

              if (
                writes.toDeleteFieldIds.length > 0 ||
                writes.toUpsert.length > 0
              ) {
                yield* db
                  .update(contacts)
                  .set({ updatedAt: sql`now()` })
                  .where(
                    and(
                      eq(contacts.organizationId, organization),
                      eq(contacts.id, id)
                    )
                  )
                  .pipe(Effect.orDie);
              }

              const subscriptionsByContact = yield* subscriptionsOf(
                organization,
                [id]
              );

              const fieldsByContact = yield* fieldValuesOf(organization, [id]);

              return yield* decodeContact(
                toContact(
                  row,
                  subscriptionsByContact.get(id) ?? [],
                  fieldsByContact.get(id) ?? {}
                )
              ).pipe(Effect.orDie);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),
    };
  })
);
