import type { ContactFilter } from "@repo/core";
import { Contacts, currentOrganizationId } from "@repo/core";
import type {
  ContactFieldFilterOperator,
  ContactFieldsPatch,
  ContactFieldValue,
  ListId,
  OrganizationId,
  SubscriptionStatus,
  TagId,
  TypedContactFieldValue,
} from "@repo/domain";
import {
  ConsentEvent,
  Contact,
  ContactAlreadyExists,
  ContactFieldNotFound,
  ContactFieldTypeSchema,
  ContactGdprExport,
  ContactIdSchema,
  ContactNotFound,
  ContactPage,
  InvalidContactFieldValue,
  ListIdSchema,
  ListNotFound,
  newContactId,
  newSubscriptionId,
  newSuppressionId,
  parseContactFieldFilterValue,
  SubscriptionStatusSchema,
  TagNotFound,
  validateContactFieldValue,
} from "@repo/domain";
import { and, asc, desc, eq, inArray, lt, ne, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import {
  groupContactFieldValuesByContact,
  toContactFieldValueRow,
} from "./contact-field-values.ts";
import { Database } from "./database.ts";
import { newestFirstPage } from "./newest-first-page.ts";
import { isUniqueConstraintViolation } from "./pg-errors.ts";
import { requireLists } from "./require-lists.ts";
import {
  campaigns,
  contactConsentEvents,
  contactEngagement,
  contactEvents,
  contactFields,
  contactFieldValues,
  contacts,
  contactTags,
  deliveryEvents,
  lists,
  subscriptions,
  suppressions,
  tags,
} from "./schema.ts";

const decodeContact = Schema.decodeUnknownEffect(Contact);

const decodeConsentEvents = Schema.decodeUnknownEffect(
  Schema.Array(ConsentEvent)
);

const decodeContactGdprExport = Schema.decodeUnknownEffect(ContactGdprExport);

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
  readonly listName: string;
  readonly status: string;
  readonly consentSource: string | null;
  readonly consentedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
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

interface SuppressionColumnsRow {
  readonly suppressionId: string | null;
  readonly suppressionReason: string | null;
  readonly suppressionCreatedAt: Date | null;
}

interface ContactRow {
  readonly addressFlags: readonly string[];
  readonly addressVerificationStatus: string | null;
  readonly addressVerifiedAt: Date | null;
  readonly id: string;
  readonly email: string;
  readonly optedOutAt: Date | null;
  readonly createdAt: Date;
}

interface ContactUpdateValues {
  addressFlags?: string[];
  addressVerificationStatus?: null;
  addressVerifiedAt?: null;
  email?: string;
  updatedAt: ReturnType<typeof sql>;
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
  addressFlags: contacts.addressFlags,
  addressVerificationStatus: contacts.addressVerificationStatus,
  addressVerifiedAt: contacts.addressVerifiedAt,
  createdAt: contacts.createdAt,
  email: contacts.email,
  id: contacts.id,
  optedOutAt: contacts.optedOutAt,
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
  suppressionCreatedAt: suppressions.createdAt,
  suppressionId: suppressions.id,
  suppressionReason: suppressions.reason,
  unsubscribedCount: contactEngagement.unsubscribedCount,
};

const subscriptionColumns = {
  consentSource: subscriptions.consentSource,
  consentedAt: subscriptions.consentedAt,
  contactId: subscriptions.contactId,
  createdAt: subscriptions.createdAt,
  listId: subscriptions.listId,
  listName: lists.name,
  status: subscriptions.status,
  updatedAt: subscriptions.updatedAt,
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

interface ContactTagRow {
  readonly contactId: string;
  readonly id: string;
  readonly name: string;
}

const tagColumns = {
  contactId: contactTags.contactId,
  id: tags.id,
  name: tags.name,
};

const optionalDate = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

const toContact = (
  row: ContactRow & EngagementRow & SuppressionColumnsRow,
  subscriptionRows: readonly SubscriptionRow[],
  tagRows: readonly ContactTagRow[],
  fields: Record<string, ContactFieldValue>
) => ({
  addressFlags: row.addressFlags,
  addressVerificationStatus: row.addressVerificationStatus,
  addressVerifiedAt: optionalDate(row.addressVerifiedAt),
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
  optedOutAt: optionalDate(row.optedOutAt),
  subscriptions: subscriptionRows.map((subscription) => ({
    consentSource: subscription.consentSource,
    consentedAt:
      subscription.consentedAt === null
        ? null
        : DateTime.fromDateUnsafe(subscription.consentedAt),
    createdAt: DateTime.fromDateUnsafe(subscription.createdAt),
    listId: subscription.listId,
    listName: subscription.listName,
    status: subscription.status,
    updatedAt: DateTime.fromDateUnsafe(subscription.updatedAt),
  })),
  suppression:
    row.suppressionId !== null &&
    row.suppressionReason !== null &&
    row.suppressionCreatedAt !== null
      ? {
          createdAt: DateTime.fromDateUnsafe(row.suppressionCreatedAt),
          id: row.suppressionId,
          reason: row.suppressionReason,
        }
      : null,
  tags: tagRows.map((tag) => ({
    id: tag.id,
    name: tag.name,
  })),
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

const tagPredicate = (
  organization: OrganizationId,
  tagId: TagId | undefined
) => {
  if (tagId === undefined) {
    return;
  }

  return sql`exists (select 1 from ${contactTags} where ${contactTags.organizationId} = ${organization} and ${contactTags.contactId} = ${contacts.id} and ${contactTags.tagId} = ${tagId})`;
};

const subscriptionsForContacts = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  ids: readonly string[]
) =>
  ids.length === 0
    ? Effect.succeed(new Map<string, SubscriptionRow[]>())
    : db
        .select(subscriptionColumns)
        .from(subscriptions)
        .innerJoin(
          lists,
          and(
            eq(lists.organizationId, subscriptions.organizationId),
            eq(lists.id, subscriptions.listId)
          )
        )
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

const fieldValuesForContacts = (
  db: EffectPgDatabase,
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
            eq(contactFields.organizationId, contactFieldValues.organizationId),
            eq(contactFields.id, contactFieldValues.fieldId)
          )
        )
        .where(
          and(
            eq(contactFieldValues.organizationId, organization),
            inArray(contactFieldValues.contactId, [...ids])
          )
        )
        .pipe(Effect.orDie, Effect.map(groupContactFieldValuesByContact));

const tagsForContacts = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  ids: readonly string[]
) =>
  ids.length === 0
    ? Effect.succeed(new Map<string, ContactTagRow[]>())
    : db
        .select(tagColumns)
        .from(contactTags)
        .innerJoin(
          tags,
          and(
            eq(tags.organizationId, contactTags.organizationId),
            eq(tags.id, contactTags.tagId)
          )
        )
        .where(
          and(
            eq(contactTags.organizationId, organization),
            inArray(contactTags.contactId, [...ids])
          )
        )
        .orderBy(asc(sql`lower(${tags.name})`), asc(tags.id))
        .pipe(
          Effect.orDie,
          Effect.map((rows) => {
            const byContact = new Map<string, ContactTagRow[]>();

            for (const row of rows) {
              const forContact = byContact.get(row.contactId) ?? [];
              forContact.push(row);
              byContact.set(row.contactId, forContact);
            }

            return byContact;
          })
        );

const loadConsentEventsForContact = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  contactId: string
) =>
  db
    .select({
      action: contactConsentEvents.action,
      id: contactConsentEvents.id,
      ipAddress: contactConsentEvents.ipAddress,
      listId: contactConsentEvents.listId,
      listName: lists.name,
      occurredAt: contactConsentEvents.occurredAt,
      source: contactConsentEvents.source,
      userAgent: contactConsentEvents.userAgent,
    })
    .from(contactConsentEvents)
    .leftJoin(
      lists,
      and(
        eq(lists.organizationId, contactConsentEvents.organizationId),
        eq(lists.id, contactConsentEvents.listId)
      )
    )
    .where(
      and(
        eq(contactConsentEvents.organizationId, organization),
        eq(contactConsentEvents.contactId, contactId)
      )
    )
    .orderBy(
      desc(contactConsentEvents.occurredAt),
      desc(contactConsentEvents.id)
    )
    .pipe(
      Effect.orDie,
      Effect.map((rows) =>
        rows.map((row) => ({
          action: row.action,
          id: row.id,
          ipAddress: row.ipAddress,
          listId: row.listId,
          listName: row.listName,
          occurredAt: DateTime.fromDateUnsafe(row.occurredAt),
          source: row.source,
          userAgent: row.userAgent,
        }))
      )
    );

const loadContactEventsForContact = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  contactId: string
) =>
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
    .where(
      and(
        eq(contactEvents.organizationId, organization),
        eq(contactEvents.contactId, contactId)
      )
    )
    .orderBy(desc(contactEvents.occurredAt), desc(contactEvents.id))
    .pipe(
      Effect.orDie,
      Effect.map((rows) =>
        rows.map((row) => ({
          contactId: row.contactId,
          id: row.id,
          name: row.name,
          occurredAt: DateTime.fromDateUnsafe(row.occurredAt),
          properties: row.properties,
          source: row.source,
        }))
      )
    );

const loadDeliveryEventsForContact = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  contactId: string
) =>
  db
    .select({
      automationRunId: deliveryEvents.automationRunId,
      automationStepId: deliveryEvents.automationStepId,
      campaignId: deliveryEvents.campaignId,
      campaignSubject: campaigns.subject,
      id: deliveryEvents.id,
      kind: deliveryEvents.kind,
      occurredAt: deliveryEvents.occurredAt,
      providerMessageId: deliveryEvents.providerMessageId,
    })
    .from(deliveryEvents)
    .leftJoin(
      campaigns,
      and(
        eq(campaigns.organizationId, deliveryEvents.organizationId),
        eq(campaigns.id, deliveryEvents.campaignId)
      )
    )
    .where(
      and(
        eq(deliveryEvents.organizationId, organization),
        eq(deliveryEvents.contactId, contactId)
      )
    )
    .orderBy(desc(deliveryEvents.occurredAt), desc(deliveryEvents.id))
    .pipe(
      Effect.orDie,
      Effect.map((rows) =>
        rows.map((row) => ({
          automationRunId: row.automationRunId,
          automationStepId: row.automationStepId,
          campaignId: row.campaignId,
          campaignSubject: row.campaignSubject,
          id: row.id,
          kind: row.kind,
          occurredAt: DateTime.fromDateUnsafe(row.occurredAt),
          providerMessageId: row.providerMessageId,
        }))
      )
    );

/** Loads one Contact with its Subscriptions, Tags, Suppression, engagement, and custom fields. */
export const loadContactById = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  id: string
) =>
  Effect.gen(function* readContactById() {
    const [row] = yield* db
      .select(contactPageColumns)
      .from(contacts)
      .leftJoin(
        contactEngagement,
        and(
          eq(contactEngagement.organizationId, contacts.organizationId),
          eq(contactEngagement.contactId, contacts.id)
        )
      )
      .leftJoin(
        suppressions,
        and(
          eq(suppressions.organizationId, contacts.organizationId),
          sql`lower(${suppressions.email}) = lower(${contacts.email})`
        )
      )
      .where(
        and(eq(contacts.organizationId, organization), eq(contacts.id, id))
      )
      .pipe(Effect.orDie);

    if (row === undefined) {
      return yield* new ContactNotFound();
    }

    const subscriptionsByContact = yield* subscriptionsForContacts(
      db,
      organization,
      [id]
    );

    const tagsByContact = yield* tagsForContacts(db, organization, [id]);

    const fieldsByContact = yield* fieldValuesForContacts(db, organization, [
      id,
    ]);

    return yield* decodeContact(
      toContact(
        row,
        subscriptionsByContact.get(id) ?? [],
        tagsByContact.get(id) ?? [],
        fieldsByContact.get(id) ?? {}
      )
    ).pipe(Effect.orDie);
  });

/**
 * Hydrates an ordered list of Contact IDs within `organization` with their
 * engagement, Suppression, Subscriptions, Tags, and custom fields, preserving
 * the caller's exact ID order.
 */
export const hydrateContactsByIds = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  ids: readonly string[]
) =>
  Effect.gen(function* readHydratedContacts() {
    if (ids.length === 0) {
      return [];
    }

    const rows = yield* db
      .select(contactPageColumns)
      .from(contacts)
      .leftJoin(
        contactEngagement,
        and(
          eq(contactEngagement.organizationId, contacts.organizationId),
          eq(contactEngagement.contactId, contacts.id)
        )
      )
      .leftJoin(
        suppressions,
        and(
          eq(suppressions.organizationId, contacts.organizationId),
          sql`lower(${suppressions.email}) = lower(${contacts.email})`
        )
      )
      .where(
        and(
          eq(contacts.organizationId, organization),
          inArray(contacts.id, [...ids])
        )
      )
      .pipe(Effect.orDie);

    const rowById = new Map(rows.map((row) => [row.id, row]));

    const subscriptionsByContact = yield* subscriptionsForContacts(
      db,
      organization,
      ids
    );

    const tagsByContact = yield* tagsForContacts(db, organization, ids);

    const fieldsByContact = yield* fieldValuesForContacts(
      db,
      organization,
      ids
    );

    const hydrated: ReturnType<typeof toContact>[] = [];

    for (const id of ids) {
      const row = rowById.get(id);

      if (row !== undefined) {
        hydrated.push(
          toContact(
            row,
            subscriptionsByContact.get(id) ?? [],
            tagsByContact.get(id) ?? [],
            fieldsByContact.get(id) ?? {}
          )
        );
      }
    }

    return hydrated;
  });

const loadContactsPageWithWhere = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  matching: SQL | undefined,
  cursor: {
    readonly after?: string | undefined;
    readonly before?: string | undefined;
  }
) =>
  Effect.gen(function* readContactsPage() {
    const { items, next, previous, start, total, totalCapped } =
      yield* newestFirstPage(db, {
        cursor,
        id: contacts.id,
        matching,
        rows: (where, order, limit) =>
          db
            .select(contactPageColumns)
            .from(contacts)
            .leftJoin(
              contactEngagement,
              and(
                eq(contactEngagement.organizationId, contacts.organizationId),
                eq(contactEngagement.contactId, contacts.id)
              )
            )
            .leftJoin(
              suppressions,
              and(
                eq(suppressions.organizationId, contacts.organizationId),
                sql`lower(${suppressions.email}) = lower(${contacts.email})`
              )
            )
            .where(where)
            .orderBy(order)
            .limit(limit),
        scope: eq(contacts.organizationId, organization),
        table: contacts,
      });

    const ids = items.map((item) => item.id);

    const subscriptionsByContact = yield* subscriptionsForContacts(
      db,
      organization,
      ids
    );

    const tagsByContact = yield* tagsForContacts(db, organization, ids);

    const fieldsByContact = yield* fieldValuesForContacts(
      db,
      organization,
      ids
    );

    return {
      contacts: items.map((item) =>
        toContact(
          item,
          subscriptionsByContact.get(item.id) ?? [],
          tagsByContact.get(item.id) ?? [],
          fieldsByContact.get(item.id) ?? {}
        )
      ),
      next,
      previous,
      start,
      total,
      totalCapped,
    };
  });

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
    ) => subscriptionsForContacts(db, organization, ids);

    const loadOneContact = (organization: OrganizationId, id: string) =>
      loadContactById(db, organization, id);

    const fieldValuesOf = (
      organization: OrganizationId,
      ids: readonly string[]
    ) => fieldValuesForContacts(db, organization, ids);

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
          .orderBy(asc(contactFields.id))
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
          toDeleteFieldIds: toDeleteFieldIds.toSorted(),
          toUpsert: toUpsert.toSorted((a, b) => {
            if (a.fieldId < b.fieldId) {
              return -1;
            }

            if (a.fieldId > b.fieldId) {
              return 1;
            }

            return 0;
          }),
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
                toContactFieldValueRow(
                  organization,
                  contactId,
                  entry.fieldId,
                  entry.typed
                )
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

        if (filter.tagId !== undefined) {
          const [foundTag] = yield* db
            .select({ id: tags.id })
            .from(tags)
            .where(
              and(
                eq(tags.organizationId, organization),
                eq(tags.id, filter.tagId)
              )
            )
            .pipe(Effect.orDie);

          if (foundTag === undefined) {
            return yield* new TagNotFound();
          }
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
          tagPredicate(organization, filter.tagId),
          searchPredicate(filter.search),
          fieldFilterSql
        );
      });

    return {
      consentEvents: (id) =>
        db
          .transaction(
            () =>
              Effect.gen(function* readContactConsentEvents() {
                const organization = yield* currentOrganizationId;

                const [found] = yield* db
                  .select({ id: contacts.id })
                  .from(contacts)
                  .where(
                    and(
                      eq(contacts.organizationId, organization),
                      eq(contacts.id, id)
                    )
                  )
                  .pipe(Effect.orDie);

                if (found === undefined) {
                  return yield* new ContactNotFound();
                }

                const events = yield* loadConsentEventsForContact(
                  db,
                  organization,
                  id
                );

                return yield* decodeConsentEvents(events).pipe(Effect.orDie);
              }),
            { accessMode: "read only", isolationLevel: "repeatable read" }
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      create: (
        email,
        listIds,
        fields,
        addressFlags,
        onPending,
        source = "member"
      ) =>
        Effect.gen(function* createContact() {
          const organization = yield* currentOrganizationId;
          const uniqueListIds = [...new Set<ListId>(listIds)].toSorted();

          const id = yield* withRandom(newContactId);

          const subscriptionIds = yield* Effect.all(
            uniqueListIds.map(() => withRandom(newSubscriptionId))
          );

          const { contact, savedFields, subscribed, suppression } = yield* db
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
                          name: lists.name,
                        })
                        .from(lists)
                        .where(
                          and(
                            eq(lists.organizationId, organization),
                            inArray(lists.id, uniqueListIds)
                          )
                        )
                        .orderBy(asc(lists.id))
                        .for("key share")
                        .pipe(Effect.orDie);

                if (chosenLists.length !== uniqueListIds.length) {
                  return yield* new ListNotFound();
                }

                const listById = new Map(
                  chosenLists.map((list) => [list.id, list])
                );

                const [created] = yield* db
                  .insert(contacts)
                  .values({
                    addressFlags: [...addressFlags],
                    email,
                    id,
                    organizationId: organization,
                  })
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
                        toContactFieldValueRow(
                          organization,
                          id,
                          entry.fieldId,
                          entry.typed
                        )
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
                              listById.get(listId)?.doubleOptIn ?? false;

                            return {
                              consentSource: doubleOptIn ? null : source,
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
                          consentSource: subscriptions.consentSource,
                          consentedAt: subscriptions.consentedAt,
                          contactId: subscriptions.contactId,
                          createdAt: subscriptions.createdAt,
                          id: subscriptions.id,
                          listId: subscriptions.listId,
                          status: subscriptions.status,
                          updatedAt: subscriptions.updatedAt,
                        })
                        .pipe(Effect.orDie);

                if (rows.length > 0) {
                  yield* db
                    .insert(contactConsentEvents)
                    .values(
                      rows.map((row) => ({
                        action: "subscribed",
                        contactId: id,
                        ipAddress: null,
                        listId: row.listId,
                        organizationId: organization,
                        source,
                        userAgent: null,
                      }))
                    )
                    .pipe(Effect.orDie);
                }

                const pending = uniqueListIds.flatMap((listId) =>
                  listById.get(listId)?.doubleOptIn === true
                    ? [{ contactId: id, listId }]
                    : []
                );

                if (pending.length > 0) {
                  yield* onPending(pending);
                }

                const [existingSuppression] = yield* db
                  .select({
                    suppressionCreatedAt: suppressions.createdAt,
                    suppressionId: suppressions.id,
                    suppressionReason: suppressions.reason,
                  })
                  .from(suppressions)
                  .where(
                    and(
                      eq(suppressions.organizationId, organization),
                      sql`lower(${suppressions.email}) = lower(${created.email})`
                    )
                  )
                  .pipe(Effect.orDie);

                const valuesMap: Record<string, ContactFieldValue> = {};

                for (const entry of writes.toUpsert) {
                  valuesMap[entry.key] = entry.typed.value;
                }

                return {
                  contact: created,
                  savedFields: valuesMap,
                  subscribed: rows
                    .toSorted((a, b) => (a.id < b.id ? -1 : 1))
                    .map((row) => ({
                      ...row,
                      listName: listById.get(row.listId)?.name ?? "",
                    })),
                  suppression: existingSuppression ?? {
                    suppressionCreatedAt: null,
                    suppressionId: null,
                    suppressionReason: null,
                  },
                };
              })
            )
            .pipe(Effect.catchTag("SqlError", (error) => Effect.die(error)));

          return yield* decodeContact(
            toContact(
              { ...contact, ...NO_ENGAGEMENT, ...suppression },
              subscribed,
              [],
              savedFields
            )
          ).pipe(Effect.orDie);
        }),

      exportContact: (id) =>
        db
          .transaction(
            () =>
              Effect.gen(function* readContactGdprExport() {
                const organization = yield* currentOrganizationId;
                const contact = yield* loadOneContact(organization, id);

                const [
                  consentEvents,
                  deliveryEventsRows,
                  contactEventsRows,
                  exportedAt,
                ] = yield* Effect.all([
                  loadConsentEventsForContact(db, organization, id),
                  loadDeliveryEventsForContact(db, organization, id),
                  loadContactEventsForContact(db, organization, id),
                  DateTime.now,
                ]);

                return yield* decodeContactGdprExport({
                  consentEvents,
                  contact,
                  deliveryEvents: deliveryEventsRows,
                  events: contactEventsRows,
                  exportedAt,
                  organizationId: organization,
                }).pipe(Effect.orDie);
              }),
            { accessMode: "read only", isolationLevel: "repeatable read" }
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      get: (id) =>
        db
          .transaction(
            () =>
              Effect.gen(function* getContact() {
                const organization = yield* currentOrganizationId;

                return yield* loadOneContact(organization, id);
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

                const page = yield* loadContactsPageWithWhere(
                  db,
                  organization,
                  matching,
                  filter
                );

                return yield* decodePage(page).pipe(Effect.orDie);
              }),
            { accessMode: "read only", isolationLevel: "repeatable read" }
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      remove: (id) =>
        Effect.gen(function* removeContact() {
          const organization = yield* currentOrganizationId;
          const suppressionId = yield* withRandom(newSuppressionId);

          yield* db
            .transaction(() =>
              Effect.gen(function* deleteContactInTransaction() {
                // WARNING: lock the Contact row first to match UnsubscribesLive and PreferencesLive and prevent 40P01 deadlocks.
                const [locked] = yield* db
                  .select({
                    email: contacts.email,
                    id: contacts.id,
                    optedOutAt: contacts.optedOutAt,
                  })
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

                let preserveSuppression = locked.optedOutAt !== null;

                if (!preserveSuppression) {
                  const [unsubscribedRow] = yield* db
                    .select({ id: subscriptions.id })
                    .from(subscriptions)
                    .where(
                      and(
                        eq(subscriptions.organizationId, organization),
                        eq(subscriptions.contactId, id),
                        eq(subscriptions.status, "unsubscribed")
                      )
                    )
                    .limit(1)
                    .pipe(Effect.orDie);

                  preserveSuppression = unsubscribedRow !== undefined;
                }

                if (preserveSuppression) {
                  // WARNING: upgrade a removable `manual` Suppression to non-removable `unsubscribed` so opt-out/unsubscribe consent cannot be undone after deletion, while leaving existing bounce/complaint Suppressions untouched.
                  yield* db
                    .execute(sql`
                      insert into suppressions (id, organization_id, email, reason)
                      values (${suppressionId}, ${organization}, ${locked.email}, 'unsubscribed')
                      on conflict (organization_id, lower(email)) do update
                        set reason = 'unsubscribed'
                        where suppressions.reason = 'manual'
                    `)
                    .pipe(Effect.orDie);
                }

                yield* db
                  .execute(sql`
                    update campaign_recipients
                    set email = null
                    where organization_id = ${organization}
                      and contact_id = ${id}
                      and email is not null
                  `)
                  .pipe(Effect.orDie);

                yield* db
                  .delete(contacts)
                  .where(
                    and(
                      eq(contacts.organizationId, organization),
                      eq(contacts.id, id)
                    )
                  )
                  .pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      unsubscribeFromList: (id, listId, source = "member") =>
        db
          .transaction(() =>
            Effect.gen(function* unsubscribeContactFromList() {
              const organization = yield* currentOrganizationId;

              // WARNING: lock the Contact row before touching Subscriptions to match UnsubscribesLive and PreferencesLive and prevent 40P01 deadlocks.
              const [locked] = yield* db
                .select({ id: contacts.id })
                .from(contacts)
                .where(
                  and(
                    eq(contacts.organizationId, organization),
                    eq(contacts.id, id)
                  )
                )
                .for("no key update")
                .pipe(Effect.orDie);

              if (locked === undefined) {
                return yield* new ContactNotFound();
              }

              const [list] = yield* db
                .select({ id: lists.id })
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

              const updated = yield* db
                .update(subscriptions)
                .set({ status: "unsubscribed", updatedAt: sql`now()` })
                .where(
                  and(
                    eq(subscriptions.organizationId, organization),
                    eq(subscriptions.contactId, id),
                    eq(subscriptions.listId, listId),
                    ne(subscriptions.status, "unsubscribed")
                  )
                )
                .returning({ listId: subscriptions.listId })
                .pipe(Effect.orDie);

              if (updated.length > 0) {
                yield* db
                  .insert(contactConsentEvents)
                  .values({
                    action: "unsubscribed",
                    contactId: id,
                    ipAddress: null,
                    listId,
                    organizationId: organization,
                    source,
                    userAgent: null,
                  })
                  .pipe(Effect.orDie);
              }

              return yield* loadOneContact(organization, id);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      update: (id, changes) =>
        db
          .transaction(() =>
            Effect.gen(function* updateContact() {
              const organization = yield* currentOrganizationId;

              const [locked] = yield* db
                .select({ email: contacts.email, id: contacts.id })
                .from(contacts)
                .where(
                  and(
                    eq(contacts.organizationId, organization),
                    eq(contacts.id, id)
                  )
                )
                .for("no key update")
                .pipe(Effect.orDie);

              if (locked === undefined) {
                return yield* new ContactNotFound();
              }

              const writes =
                changes.fields === undefined
                  ? { toDeleteFieldIds: [], toUpsert: [] }
                  : yield* resolveFieldWrites(organization, changes.fields);

              const emailChanged =
                changes.email !== undefined && changes.email !== locked.email;

              const emailAddressChanged =
                changes.email !== undefined &&
                changes.email.toLowerCase() !== locked.email.toLowerCase();

              const flagsProvided = changes.addressFlags !== undefined;

              const fieldsChanged =
                writes.toDeleteFieldIds.length > 0 ||
                writes.toUpsert.length > 0;

              if (emailChanged || flagsProvided) {
                const contactUpdates: ContactUpdateValues = {
                  updatedAt: sql`now()`,
                };

                if (emailChanged && changes.email !== undefined) {
                  contactUpdates.email = changes.email;
                }

                if (flagsProvided && changes.addressFlags !== undefined) {
                  contactUpdates.addressFlags = [...changes.addressFlags];
                }

                if (emailAddressChanged) {
                  contactUpdates.addressVerificationStatus = null;
                  contactUpdates.addressVerifiedAt = null;
                }

                yield* db
                  .update(contacts)
                  .set(contactUpdates)
                  .where(
                    and(
                      eq(contacts.organizationId, organization),
                      eq(contacts.id, id)
                    )
                  )
                  .pipe(
                    Effect.catch((error) =>
                      isUniqueConstraintViolation(
                        error,
                        "contacts_organization_id_email_key"
                      )
                        ? Effect.fail(new ContactAlreadyExists())
                        : Effect.die(error)
                    )
                  );
              }

              if (fieldsChanged) {
                yield* applyFieldWrites(organization, id, writes);

                if (!emailChanged && !flagsProvided) {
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
              }

              return yield* loadOneContact(organization, id);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),
    };
  })
);
