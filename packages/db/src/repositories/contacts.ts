import type { ContactFilter } from "@repo/core";
import { Contacts, CredentialCipher, currentOrganizationId } from "@repo/core";
import type {
  AddressFlag,
  ContactFieldFilterOperator,
  ContactFieldsPatch,
  ContactFieldValue,
  EmailFrequency,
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
  EmailFrequencySchema,
  InvalidContactFieldValue,
  ListIdSchema,
  ListNotFound,
  newContactId,
  newSubscriptionId,
  newSuppressionId,
  normalizeRecipientLocale,
  PAGE_SIZE,
  PAGE_TOTAL_CAP,
  parseContactFieldFilterValue,
  SubscriptionNotFound,
  SubscriptionNotSubscribed,
  SubscriptionStatusSchema,
  SuppressionReasonSchema,
  TagNotFound,
  validateContactFieldValue,
} from "@repo/domain";
import { and, asc, desc, eq, inArray, lt, ne, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import {
  extractContactFieldValue,
  groupContactFieldValuesByContact,
  toContactFieldValueRow,
} from "../helpers/contact-field-values.ts";
import { escapeLikePattern } from "../helpers/like-pattern.ts";
import {
  newestFirstPage,
  withRepeatableReadReadOnly,
} from "../helpers/newest-first-page.ts";
import { isUniqueConstraintViolation } from "../helpers/pg-errors.ts";
import { requireLists } from "../helpers/require-lists.ts";
import {
  computeSuppressionEmailHash,
  getOrCreateOrganizationSuppressionHashKey,
  getOrganizationSuppressionHashKeyIfPresent,
} from "../helpers/suppression-hash.ts";
import {
  SUPPRESSION_REASON_RANK,
  suppressionReasonRankSql,
} from "../helpers/suppression-rules.ts";
import {
  campaigns,
  consentArtifacts,
  contactConsentEvents,
  contactEngagement,
  contactEvents,
  contactFields,
  contactFieldValues,
  contacts,
  contactTags,
  deliveryEvents,
  lists,
  organizations,
  subscriptions,
  suppressions,
  tags,
} from "../schema.ts";
import {
  executeIdentifyContact,
  findContactIdByUserId,
} from "./contacts/identify.ts";
import { loadContactTimeline } from "./contacts/timeline.ts";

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

interface ContactSubscriptionInput {
  readonly listId: string;
  readonly listName: string;
  readonly status: string;
  readonly legalBasis: string;
  readonly consentExpiresAt: Date | string | null;
  readonly consentSource: string | null;
  readonly consentedAt: Date | string | null;
  readonly createdAt: Date | string;
  readonly updatedAt: Date | string;
}

interface SubscriptionRow extends ContactSubscriptionInput {
  readonly contactId: string;
  readonly consentExpiresAt: Date | null;
  readonly consentedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

interface HydratedSubscriptionJson {
  readonly consentExpiresAt: string | null;
  readonly consentSource: string | null;
  readonly consentedAt: string | null;
  readonly createdAt: string;
  readonly legalBasis: string;
  readonly listId: string;
  readonly listName: string;
  readonly status: string;
  readonly updatedAt: string;
}

interface HydratedTagJson {
  readonly id: string;
  readonly name: string;
}

interface HydratedFieldValueJson {
  readonly key: string;
  readonly type: string;
  readonly valueBoolean: boolean | null;
  readonly valueDate: string | null;
  readonly valueNumber: number | null;
  readonly valueText: string | null;
}

interface EngagementRow {
  readonly sentCount: number | null;
  readonly bouncedCount: number | null;
  readonly complainedCount: number | null;
  readonly unsubscribedCount: number | null;
  readonly openedCount: number | null;
  readonly clickedCount: number | null;
  readonly humanOpenedCount: number | null;
  readonly humanClickedCount: number | null;
  readonly lastSentAt: Date | null;
  readonly lastOpenedAt: Date | null;
  readonly lastClickedAt: Date | null;
  readonly lastHumanOpenedAt: Date | null;
  readonly lastHumanClickedAt: Date | null;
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
  readonly clickProfilingAllowed: boolean | null;
  readonly emailFrequency: string;
  readonly id: string;
  readonly email: string;
  readonly locale: string | null;
  readonly openPixelAllowed: boolean | null;
  readonly optedOutAt: Date | null;
  readonly snoozedUntil: Date | null;
  readonly createdAt: Date;
}

const decodeEmailFrequency = Schema.decodeUnknownSync(EmailFrequencySchema);

const hasExplicitTrackingOverride = (
  tracking:
    | {
        readonly clickProfilingAllowed?: boolean | null | undefined;
        readonly openPixelAllowed?: boolean | null | undefined;
      }
    | undefined
) =>
  tracking !== undefined &&
  (tracking.openPixelAllowed === true ||
    tracking.openPixelAllowed === false ||
    tracking.clickProfilingAllowed === true ||
    tracking.clickProfilingAllowed === false);

const applyContactRowUpdates = (
  changes: {
    readonly addressFlags?: readonly AddressFlag[] | undefined;
    readonly clickProfilingAllowed?: boolean | null | undefined;
    readonly email?: string | undefined;
    readonly emailFrequency?: EmailFrequency | undefined;
    readonly locale?: string | null | undefined;
    readonly openPixelAllowed?: boolean | null | undefined;
    readonly snoozedUntil?: DateTime.Utc | null | undefined;
  },
  locked: {
    readonly clickProfilingAllowed: boolean | null;
    readonly email: string;
    readonly emailFrequency: string;
    readonly locale: string | null;
    readonly openPixelAllowed: boolean | null;
    readonly snoozedUntil: Date | null;
  },
  contactUpdates: ContactUpdateValues
) => {
  if (
    changes.openPixelAllowed !== undefined &&
    changes.openPixelAllowed !== locked.openPixelAllowed
  ) {
    contactUpdates.openPixelAllowed = changes.openPixelAllowed;
  }

  if (
    changes.clickProfilingAllowed !== undefined &&
    changes.clickProfilingAllowed !== locked.clickProfilingAllowed
  ) {
    contactUpdates.clickProfilingAllowed = changes.clickProfilingAllowed;
  }

  if (
    changes.emailFrequency !== undefined &&
    changes.emailFrequency !== locked.emailFrequency
  ) {
    contactUpdates.emailFrequency = changes.emailFrequency;
  }

  if (changes.snoozedUntil !== undefined) {
    const nextSnoozedDate =
      changes.snoozedUntil === null
        ? null
        : DateTime.toDateUtc(changes.snoozedUntil);

    if (nextSnoozedDate?.getTime() !== locked.snoozedUntil?.getTime()) {
      contactUpdates.snoozedUntil = nextSnoozedDate;
    }
  }
};

const isSnoozeChanged = (
  lockedSnoozedUntil: Date | null,
  nextSnoozedUntil: DateTime.Utc | null | undefined
) => {
  if (nextSnoozedUntil === undefined) {
    return false;
  }

  if (nextSnoozedUntil === null) {
    return lockedSnoozedUntil !== null;
  }

  return (
    lockedSnoozedUntil?.getTime() !== DateTime.toEpochMillis(nextSnoozedUntil)
  );
};

const isTrackingChanged = (
  locked: {
    readonly clickProfilingAllowed: boolean | null;
    readonly openPixelAllowed: boolean | null;
  },
  changes: {
    readonly clickProfilingAllowed?: boolean | null | undefined;
    readonly openPixelAllowed?: boolean | null | undefined;
  }
) =>
  (changes.openPixelAllowed !== undefined &&
    changes.openPixelAllowed !== locked.openPixelAllowed) ||
  (changes.clickProfilingAllowed !== undefined &&
    changes.clickProfilingAllowed !== locked.clickProfilingAllowed);

const buildContactRowUpdates = (
  locked: {
    readonly clickProfilingAllowed: boolean | null;
    readonly email: string;
    readonly emailFrequency: string;
    readonly locale: string | null;
    readonly openPixelAllowed: boolean | null;
    readonly snoozedUntil: Date | null;
  },
  changes: {
    readonly addressFlags?: readonly AddressFlag[] | undefined;
    readonly clickProfilingAllowed?: boolean | null | undefined;
    readonly email?: string | undefined;
    readonly emailFrequency?: EmailFrequency | undefined;
    readonly locale?: string | null | undefined;
    readonly openPixelAllowed?: boolean | null | undefined;
    readonly snoozedUntil?: DateTime.Utc | null | undefined;
  },
  emailHash?: string
) => {
  const emailChanged =
    changes.email !== undefined && changes.email !== locked.email;

  const emailAddressChanged =
    changes.email !== undefined &&
    changes.email.toLowerCase() !== locked.email.toLowerCase();

  const shouldUpdateFlags =
    emailAddressChanged && changes.addressFlags !== undefined;

  const localeChanged =
    changes.locale !== undefined && changes.locale !== locked.locale;

  const trackingChanged = isTrackingChanged(locked, changes);

  const frequencyChanged =
    changes.emailFrequency !== undefined &&
    changes.emailFrequency !== locked.emailFrequency;

  const snoozeChanged = isSnoozeChanged(
    locked.snoozedUntil,
    changes.snoozedUntil
  );

  if (
    !emailChanged &&
    !shouldUpdateFlags &&
    !localeChanged &&
    !trackingChanged &&
    !frequencyChanged &&
    !snoozeChanged
  ) {
    return null;
  }

  const contactUpdates: ContactUpdateValues = {
    updatedAt: sql`now()`,
  };

  if (emailChanged && changes.email !== undefined) {
    contactUpdates.email = changes.email;

    if (emailHash !== undefined) {
      contactUpdates.emailHash = emailHash;
    }
  }

  if (emailAddressChanged) {
    contactUpdates.addressVerificationStatus = null;
    contactUpdates.addressVerifiedAt = null;
  }

  if (shouldUpdateFlags && changes.addressFlags !== undefined) {
    contactUpdates.addressFlags = [...changes.addressFlags];
  }

  if (localeChanged && changes.locale !== undefined) {
    contactUpdates.locale = changes.locale;
  }

  applyContactRowUpdates(changes, locked, contactUpdates);

  return contactUpdates;
};

interface ContactUpdateValues {
  addressFlags?: string[];
  addressVerificationStatus?: null;
  addressVerifiedAt?: null;
  clickProfilingAllowed?: boolean | null;
  email?: string;
  emailFrequency?: string;
  emailHash?: string;
  locale?: string | null;
  openPixelAllowed?: boolean | null;
  snoozedUntil?: Date | null;
  updatedAt: ReturnType<typeof sql>;
}

interface ResolvedFieldUpsert {
  readonly fieldId: string;
  readonly key: string;
  readonly typed: TypedContactFieldValue;
}

interface ResolvedFieldWrites {
  readonly deletedKeysById: ReadonlyMap<string, string>;
  readonly toDeleteFieldIds: readonly string[];
  readonly toUpsert: readonly ResolvedFieldUpsert[];
}

const NO_ENGAGEMENT: EngagementRow = {
  bouncedCount: 0,
  clickedCount: 0,
  complainedCount: 0,
  humanClickedCount: 0,
  humanOpenedCount: 0,
  lastClickedAt: null,
  lastHumanClickedAt: null,
  lastHumanOpenedAt: null,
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
  clickProfilingAllowed: contacts.clickProfilingAllowed,
  createdAt: contacts.createdAt,
  email: contacts.email,
  emailFrequency: contacts.emailFrequency,
  emailHash: contacts.emailHash,
  id: contacts.id,
  locale: contacts.locale,
  openPixelAllowed: contacts.openPixelAllowed,
  optedOutAt: contacts.optedOutAt,
  snoozedUntil: contacts.snoozedUntil,
};

const hydratedSubscriptionsSql = (organization: OrganizationId) =>
  sql<readonly HydratedSubscriptionJson[]>`coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'listId', s.list_id,
          'listName', l.name,
          'status', s.status,
          'legalBasis', s.legal_basis,
          'consentExpiresAt', s.consent_expires_at,
          'consentSource', s.consent_source,
          'consentedAt', s.consented_at,
          'createdAt', s.created_at,
          'updatedAt', s.updated_at
        )
        order by s.created_at asc, s.id asc
      )
      from (
        select
          id,
          organization_id,
          list_id,
          status,
          legal_basis,
          consent_expires_at,
          consent_source,
          consented_at,
          created_at,
          updated_at
        from ${subscriptions}
        where organization_id = ${organization}
          and contact_id = ${contacts.id}
        offset 0
      ) as s
      inner join ${lists} as l
        on l.organization_id = s.organization_id
       and l.id = s.list_id
    ),
    '[]'::jsonb
  )`;

const hydratedTagsSql = (organization: OrganizationId) =>
  sql<readonly HydratedTagJson[]>`coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'id', t.id,
          'name', t.name
        )
        order by lower(t.name) asc, t.id asc
      )
      from (
        select organization_id, tag_id
        from ${contactTags}
        where organization_id = ${organization}
          and contact_id = ${contacts.id}
        offset 0
      ) as ct
      inner join ${tags} as t
        on t.organization_id = ct.organization_id
       and t.id = ct.tag_id
    ),
    '[]'::jsonb
  )`;

const hydratedFieldValuesSql = (organization: OrganizationId) =>
  sql<readonly HydratedFieldValueJson[]>`coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'key', cf.key,
          'type', cf.type,
          'valueText', cfv.value_text,
          'valueNumber', cfv.value_number,
          'valueDate', cfv.value_date,
          'valueBoolean', cfv.value_boolean
        )
      )
      from (
        select
          organization_id,
          field_id,
          value_text,
          value_number,
          value_date,
          value_boolean
        from ${contactFieldValues}
        where organization_id = ${organization}
          and contact_id = ${contacts.id}
        offset 0
      ) as cfv
      inner join ${contactFields} as cf
        on cf.organization_id = cfv.organization_id
       and cf.id = cfv.field_id
    ),
    '[]'::jsonb
  )`;

const matchedSuppressionSubquery = (
  db: EffectPgDatabase,
  organization: OrganizationId
) =>
  db
    .select({
      createdAt: suppressions.createdAt,
      id: suppressions.id,
      reason: suppressions.reason,
    })
    .from(suppressions)
    .where(
      and(
        eq(suppressions.organizationId, organization),
        sql`(lower(${suppressions.email}) = lower(${contacts.email}) or (${suppressions.emailHash} is not null and ${contacts.emailHash} is not null and ${suppressions.emailHash} = ${contacts.emailHash}))`
      )
    )
    .orderBy(
      sql`${suppressionReasonRankSql(sql`${suppressions.reason}`)} desc`,
      asc(suppressions.id)
    )
    .limit(1)
    .as("sup");

const selectHydratedContacts = (
  db: EffectPgDatabase,
  organization: OrganizationId
) => {
  const matchedSuppression = matchedSuppressionSubquery(db, organization);

  return db
    .select({
      ...contactColumns,
      bouncedCount: contactEngagement.bouncedCount,
      clickedCount: contactEngagement.clickedCount,
      complainedCount: contactEngagement.complainedCount,
      humanClickedCount: contactEngagement.humanClickedCount,
      humanOpenedCount: contactEngagement.humanOpenedCount,
      hydratedFieldValues: hydratedFieldValuesSql(organization),
      hydratedSubscriptions: hydratedSubscriptionsSql(organization),
      hydratedTags: hydratedTagsSql(organization),
      lastClickedAt: contactEngagement.lastClickedAt,
      lastHumanClickedAt: contactEngagement.lastHumanClickedAt,
      lastHumanOpenedAt: contactEngagement.lastHumanOpenedAt,
      lastOpenedAt: contactEngagement.lastOpenedAt,
      lastSentAt: contactEngagement.lastSentAt,
      openedCount: contactEngagement.openedCount,
      sentCount: contactEngagement.sentCount,
      suppressionCreatedAt: matchedSuppression.createdAt,
      suppressionId: matchedSuppression.id,
      suppressionReason: matchedSuppression.reason,
      unsubscribedCount: contactEngagement.unsubscribedCount,
    })
    .from(contacts)
    .leftJoin(
      contactEngagement,
      and(
        eq(contactEngagement.organizationId, contacts.organizationId),
        eq(contactEngagement.contactId, contacts.id)
      )
    )
    .leftJoinLateral(matchedSuppression, sql`true`);
};

const subscriptionColumns = {
  consentExpiresAt: subscriptions.consentExpiresAt,
  consentSource: subscriptions.consentSource,
  consentedAt: subscriptions.consentedAt,
  contactId: subscriptions.contactId,
  createdAt: subscriptions.createdAt,
  legalBasis: subscriptions.legalBasis,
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

const toDateTime = (value: Date | string) =>
  DateTime.fromDateUnsafe(value instanceof Date ? value : new Date(value));

const optionalDate = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

const decodeHydratedFields = (rows: readonly HydratedFieldValueJson[]) => {
  const fields: Record<string, ContactFieldValue> = {};

  for (const row of rows) {
    const value = extractContactFieldValue(row);

    if (value !== null) {
      fields[row.key] = value;
    }
  }

  return fields;
};

const toContact = (
  row: ContactRow & EngagementRow & SuppressionColumnsRow,
  subscriptionRows: readonly ContactSubscriptionInput[],
  tagRows: readonly HydratedTagJson[],
  fields: Record<string, ContactFieldValue>
) => ({
  addressFlags: row.addressFlags,
  addressVerificationStatus: row.addressVerificationStatus,
  addressVerifiedAt: optionalDate(row.addressVerifiedAt),
  clickProfilingAllowed: row.clickProfilingAllowed,
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  email: row.email,
  emailFrequency: row.emailFrequency,
  engagement: {
    bounced: row.bouncedCount ?? 0,
    clicked: row.clickedCount ?? 0,
    complained: row.complainedCount ?? 0,
    humanClicked: row.humanClickedCount ?? 0,
    humanOpened: row.humanOpenedCount ?? 0,
    lastClickedAt: optionalDate(row.lastClickedAt),
    lastHumanClickedAt: optionalDate(row.lastHumanClickedAt),
    lastHumanOpenedAt: optionalDate(row.lastHumanOpenedAt),
    lastOpenedAt: optionalDate(row.lastOpenedAt),
    lastSentAt: optionalDate(row.lastSentAt),
    opened: row.openedCount ?? 0,
    sent: row.sentCount ?? 0,
    unsubscribed: row.unsubscribedCount ?? 0,
  },
  fields,
  id: row.id,
  locale: normalizeRecipientLocale(row.locale),
  openPixelAllowed: row.openPixelAllowed,
  optedOutAt: optionalDate(row.optedOutAt),
  snoozedUntil: optionalDate(row.snoozedUntil),
  subscriptions: subscriptionRows.map((subscription) => ({
    consentExpiresAt:
      subscription.consentExpiresAt === null
        ? null
        : toDateTime(subscription.consentExpiresAt),
    consentSource: subscription.consentSource,
    consentedAt:
      subscription.consentedAt === null
        ? null
        : toDateTime(subscription.consentedAt),
    createdAt: toDateTime(subscription.createdAt),
    legalBasis: subscription.legalBasis,
    listId: subscription.listId,
    listName: subscription.listName,
    status: subscription.status,
    updatedAt: toDateTime(subscription.updatedAt),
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

const toHydratedContact = (
  row: ContactRow &
    EngagementRow &
    SuppressionColumnsRow & {
      readonly hydratedFieldValues: readonly HydratedFieldValueJson[];
      readonly hydratedSubscriptions: readonly HydratedSubscriptionJson[];
      readonly hydratedTags: readonly HydratedTagJson[];
    }
) =>
  toContact(
    row,
    row.hydratedSubscriptions,
    row.hydratedTags,
    decodeHydratedFields(row.hydratedFieldValues)
  );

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

  const status = (() => {
    if (filter.status === undefined) {
      return sql``;
    }

    if (filter.status === "subscribed") {
      return sql`and ${subscriptions.status} = 'subscribed' and (${subscriptions.consentExpiresAt} is null or ${subscriptions.consentExpiresAt} > now())`;
    }

    return sql`and ${subscriptions.status} = ${filter.status}`;
  })();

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

const loadConsentEventsForContact = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  contactId: string
) =>
  db
    .select({
      action: contactConsentEvents.action,
      consentArtifactId: contactConsentEvents.consentArtifactId,
      consentManagerId: contactConsentEvents.consentManagerId,
      externalRef: contactConsentEvents.externalRef,
      id: contactConsentEvents.id,
      ipAddress: contactConsentEvents.ipAddress,
      listId: contactConsentEvents.listId,
      listName: lists.name,
      metadata: contactConsentEvents.metadata,
      occurredAt: contactConsentEvents.occurredAt,
      source: contactConsentEvents.source,
      userAgent: contactConsentEvents.userAgent,
      utm: contactConsentEvents.utm,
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
          consentArtifactId: row.consentArtifactId,
          consentManagerId: row.consentManagerId,
          externalRef: row.externalRef,
          id: row.id,
          ipAddress: row.ipAddress,
          listId: row.listId,
          listName: row.listName,
          metadata: row.metadata ?? null,
          occurredAt: DateTime.fromDateUnsafe(row.occurredAt),
          source: row.source,
          userAgent: row.userAgent,
          utm: row.utm,
        }))
      )
    );

interface ConsentArtifactRow {
  readonly createdAt: DateTime.Utc;
  readonly id: string;
  readonly kind: string;
  readonly payload: unknown;
  readonly sha256: string;
}

const EMPTY_CONSENT_ARTIFACTS: readonly ConsentArtifactRow[] = [];

const loadConsentArtifactsByIds = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  artifactIds: readonly string[]
) => {
  const uniqueIds = [...new Set(artifactIds)];

  if (uniqueIds.length === 0) {
    return Effect.succeed(EMPTY_CONSENT_ARTIFACTS);
  }

  return db
    .select({
      createdAt: consentArtifacts.createdAt,
      id: consentArtifacts.id,
      kind: consentArtifacts.kind,
      payload: consentArtifacts.payload,
      sha256: consentArtifacts.sha256,
    })
    .from(consentArtifacts)
    .where(
      and(
        eq(consentArtifacts.organizationId, organization),
        inArray(consentArtifacts.id, uniqueIds)
      )
    )
    .orderBy(asc(consentArtifacts.createdAt), asc(consentArtifacts.id))
    .pipe(
      Effect.orDie,
      Effect.map((rows) =>
        rows.map((row) => ({
          createdAt: DateTime.fromDateUnsafe(row.createdAt),
          id: row.id,
          kind: row.kind,
          payload: row.payload,
          sha256: row.sha256,
        }))
      )
    );
};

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

const suppressionRankForReason = (reason: string | null) => {
  if (
    reason === "complaint" ||
    reason === "hard-bounce" ||
    reason === "soft-bounce" ||
    reason === "unsubscribed" ||
    reason === "manual"
  ) {
    return SUPPRESSION_REASON_RANK[reason];
  }

  return 0;
};

const shouldPreferMatchedSuppression = (
  existingId: string | null,
  existingReason: string | null,
  matchedId: string,
  matchedReason: string
) => {
  if (existingId === null) {
    return true;
  }

  const matchedRank = suppressionRankForReason(matchedReason);
  const existingRank = suppressionRankForReason(existingReason);

  if (matchedRank !== existingRank) {
    return matchedRank > existingRank;
  }

  return matchedId < existingId;
};

const fillLegacyNullHashSuppressions = <
  Row extends SuppressionColumnsRow & {
    readonly email: string | null;
    readonly emailHash: string | null;
  },
>(
  db: EffectPgDatabase,
  cipher: CredentialCipher["Service"] | undefined,
  organization: OrganizationId,
  rows: readonly Row[]
) =>
  Effect.gen(function* resolveLegacySuppressions() {
    if (cipher === undefined) {
      return rows;
    }

    const candidateEmails = new Set<string>();

    for (const row of rows) {
      if (row.email !== null && row.emailHash === null) {
        candidateEmails.add(row.email);
      }
    }

    if (candidateEmails.size === 0) {
      return rows;
    }

    const orgKey = yield* getOrganizationSuppressionHashKeyIfPresent(
      db,
      cipher,
      organization
    );

    if (orgKey === null) {
      return rows;
    }

    const hashByEmail = new Map<string, string>();
    const uniqueHashes = new Set<string>();

    for (const email of candidateEmails) {
      const hash = computeSuppressionEmailHash(orgKey, email);

      hashByEmail.set(email, hash);
      uniqueHashes.add(hash);
    }

    const hashesParam = sql`${sql.param([...uniqueHashes])}::text[]`;

    const { rows: matchedRows } = yield* db
      .execute<{
        readonly emailHash: string;
        readonly suppressionCreatedAt: Date;
        readonly suppressionId: string;
        readonly suppressionReason: string;
      }>(sql`
        select distinct on (s.email_hash)
          s.email_hash as "emailHash",
          s.id as "suppressionId",
          s.reason as "suppressionReason",
          s.created_at as "suppressionCreatedAt"
        from ${suppressions} as s
        where s.organization_id = ${organization}
          and s.email_hash is not null
          and s.email_hash = any(${hashesParam})
        order by
          s.email_hash asc,
          ${suppressionReasonRankSql(sql`s.reason`)} desc,
          s.id asc
      `)
      .pipe(Effect.orDie);

    if (matchedRows.length === 0) {
      return rows;
    }

    const matchedByHash = new Map(
      matchedRows.map((matched) => [matched.emailHash, matched])
    );

    return rows.map((row) => {
      if (row.email === null || row.emailHash !== null) {
        return row;
      }

      const hash = hashByEmail.get(row.email);
      const matched = hash === undefined ? undefined : matchedByHash.get(hash);

      if (
        matched === undefined ||
        !shouldPreferMatchedSuppression(
          row.suppressionId,
          row.suppressionReason,
          matched.suppressionId,
          matched.suppressionReason
        )
      ) {
        return row;
      }

      return {
        ...row,
        suppressionCreatedAt: matched.suppressionCreatedAt,
        suppressionId: matched.suppressionId,
        suppressionReason: matched.suppressionReason,
      };
    });
  });

/** Loads one Contact with its Subscriptions, Tags, Suppression, engagement, and custom fields. */
export const loadContactById = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  id: string,
  cipher?: CredentialCipher["Service"]
) =>
  Effect.gen(function* readContactById() {
    const [rawRow] = yield* selectHydratedContacts(db, organization)
      .where(
        and(eq(contacts.organizationId, organization), eq(contacts.id, id))
      )
      .pipe(Effect.orDie);

    if (rawRow === undefined) {
      return yield* new ContactNotFound();
    }

    const [row] = yield* fillLegacyNullHashSuppressions(
      db,
      cipher,
      organization,
      [rawRow]
    );

    if (row === undefined) {
      return yield* new ContactNotFound();
    }

    return yield* decodeContact(toHydratedContact(row)).pipe(Effect.orDie);
  });

/**
 * Hydrates an ordered list of Contact IDs within `organization` with their
 * engagement, Suppression, Subscriptions, Tags, and custom fields, preserving
 * the caller's exact ID order.
 */
export const hydrateContactsByIds = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  ids: readonly string[],
  cipher?: CredentialCipher["Service"]
) =>
  Effect.gen(function* readHydratedContacts() {
    if (ids.length === 0) {
      return [];
    }

    const rawRows = yield* selectHydratedContacts(db, organization)
      .where(
        and(
          eq(contacts.organizationId, organization),
          inArray(contacts.id, [...ids])
        )
      )
      .pipe(Effect.orDie);

    const rows = yield* fillLegacyNullHashSuppressions(
      db,
      cipher,
      organization,
      rawRows
    );

    const rowById = new Map(rows.map((row) => [row.id, row]));
    const hydrated: ReturnType<typeof toContact>[] = [];

    for (const id of ids) {
      const row = rowById.get(id);

      if (row !== undefined) {
        hydrated.push(toHydratedContact(row));
      }
    }

    return hydrated;
  });

type HydratedSubscriptionTuple = readonly [
  listId: string,
  listName: string,
  status: string,
  legalBasis: string,
  consentExpiresAtMs: number | null,
  consentSource: string | null,
  consentedAtMs: number | null,
  createdAtMs: number,
  updatedAtMs: number,
];

type HydratedTagTuple = readonly [id: string, name: string];

type HydratedFieldValueTuple = readonly [
  key: string,
  type: string,
  valueText: string | null,
  valueNumber: number | null,
  valueDate: string | null,
  valueBoolean: boolean | null,
];

type FirstPageContactTuple = readonly [
  id: string,
  email: string,
  emailHash: string | null,
  locale: string | null,
  openPixelAllowed: boolean | null,
  clickProfilingAllowed: boolean | null,
  addressFlags: readonly string[],
  addressVerificationStatus: string | null,
  addressVerifiedAtMs: number | null,
  snoozedUntilMs: number | null,
  emailFrequency: string,
  optedOutAtMs: number | null,
  createdAtMs: number,
  sentCount: number | null,
  bouncedCount: number | null,
  complainedCount: number | null,
  unsubscribedCount: number | null,
  openedCount: number | null,
  clickedCount: number | null,
  humanOpenedCount: number | null,
  humanClickedCount: number | null,
  lastSentAtMs: number | null,
  lastOpenedAtMs: number | null,
  lastClickedAtMs: number | null,
  lastHumanOpenedAtMs: number | null,
  lastHumanClickedAtMs: number | null,
  suppressionId: string | null,
  suppressionReason: string | null,
  suppressionCreatedAtMs: number | null,
  subscriptions: readonly HydratedSubscriptionTuple[],
  tags: readonly HydratedTagTuple[],
  fieldValues: readonly HydratedFieldValueTuple[],
];

interface FirstContactsPageEnvelope {
  readonly probeCount: number;
  readonly rawTotal: number;
  readonly rows: readonly FirstPageContactTuple[];
}

const epochMillisSql = (column: SQL) =>
  sql`floor(extract(epoch from ${column}) * 1000)::bigint`;

const optionalEpochDateTime = (ms: number | null) =>
  ms === null ? null : DateTime.makeUnsafe(ms);

const decodeHydratedFieldTuples = (
  rows: readonly HydratedFieldValueTuple[]
) => {
  const fields: Record<string, ContactFieldValue> = {};

  for (const row of rows) {
    const value = extractContactFieldValue({
      type: row[1],
      valueBoolean: row[5],
      valueDate: row[4],
      valueNumber: row[3],
      valueText: row[2],
    });

    if (value !== null) {
      fields[row[0]] = value;
    }
  }

  return fields;
};

const toFirstPageContact = (
  tuple: FirstPageContactTuple,
  suppressionOverride?: SuppressionColumnsRow
) => {
  const suppressionId =
    suppressionOverride === undefined
      ? tuple[26]
      : suppressionOverride.suppressionId;

  const suppressionReason =
    suppressionOverride === undefined
      ? tuple[27]
      : suppressionOverride.suppressionReason;

  const suppressionCreatedAt =
    suppressionOverride === undefined
      ? optionalEpochDateTime(tuple[28])
      : optionalDate(suppressionOverride.suppressionCreatedAt);

  return {
    addressFlags: tuple[6],
    addressVerificationStatus: tuple[7],
    addressVerifiedAt: optionalEpochDateTime(tuple[8]),
    clickProfilingAllowed: tuple[5],
    createdAt: DateTime.makeUnsafe(tuple[12]),
    email: tuple[1],
    emailFrequency: tuple[10],
    engagement: {
      bounced: tuple[14] ?? 0,
      clicked: tuple[18] ?? 0,
      complained: tuple[15] ?? 0,
      humanClicked: tuple[20] ?? 0,
      humanOpened: tuple[19] ?? 0,
      lastClickedAt: optionalEpochDateTime(tuple[23]),
      lastHumanClickedAt: optionalEpochDateTime(tuple[25]),
      lastHumanOpenedAt: optionalEpochDateTime(tuple[24]),
      lastOpenedAt: optionalEpochDateTime(tuple[22]),
      lastSentAt: optionalEpochDateTime(tuple[21]),
      opened: tuple[17] ?? 0,
      sent: tuple[13] ?? 0,
      unsubscribed: tuple[16] ?? 0,
    },
    fields: decodeHydratedFieldTuples(tuple[31]),
    id: tuple[0],
    locale: normalizeRecipientLocale(tuple[3]),
    openPixelAllowed: tuple[4],
    optedOutAt: optionalEpochDateTime(tuple[11]),
    snoozedUntil: optionalEpochDateTime(tuple[9]),
    subscriptions: tuple[29].map((sub) => ({
      consentExpiresAt: optionalEpochDateTime(sub[4]),
      consentSource: sub[5],
      consentedAt: optionalEpochDateTime(sub[6]),
      createdAt: DateTime.makeUnsafe(sub[7]),
      legalBasis: sub[3],
      listId: sub[0],
      listName: sub[1],
      status: sub[2],
      updatedAt: DateTime.makeUnsafe(sub[8]),
    })),
    suppression:
      suppressionId !== null &&
      suppressionReason !== null &&
      suppressionCreatedAt !== null
        ? {
            createdAt: suppressionCreatedAt,
            id: suppressionId,
            reason: suppressionReason,
          }
        : null,
    tags: tuple[30].map((tag) => ({
      id: tag[0],
      name: tag[1],
    })),
  };
};

const PAGE_SIZE_LITERAL = sql.raw(String(PAGE_SIZE));
const PAGE_PROBE_LITERAL = sql.raw(String(PAGE_SIZE + 1));
const PAGE_TOTAL_PROBE_LITERAL = sql.raw(String(PAGE_TOTAL_CAP + 1));

const loadFirstContactsPage = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  matching: SQL | undefined,
  cipher?: CredentialCipher["Service"]
) =>
  Effect.gen(function* readFirstContactsPage() {
    const scope = eq(contacts.organizationId, organization);

    const inScope =
      matching === undefined ? scope : (and(scope, matching) ?? scope);

    // WARNING: keep `offset 0` fences on the three per-Contact child subqueries so Postgres always drives from `(organization_id, contact_id)` indexes even on freshly imported, unanalyzed tables under generic prepared plans.
    const { rows } = yield* db
      .execute<FirstContactsPageEnvelope>(sql`
        with page_probe as materialized (
          select
            ${contacts.id} as id,
            ${contacts.email} as email,
            ${contacts.emailHash} as email_hash,
            ${contacts.locale} as locale,
            ${contacts.openPixelAllowed} as open_pixel_allowed,
            ${contacts.clickProfilingAllowed} as click_profiling_allowed,
            ${contacts.addressFlags} as address_flags,
            ${contacts.addressVerificationStatus} as address_verification_status,
            ${contacts.addressVerifiedAt} as address_verified_at,
            ${contacts.snoozedUntil} as snoozed_until,
            ${contacts.emailFrequency} as email_frequency,
            ${contacts.optedOutAt} as opted_out_at,
            ${contacts.createdAt} as created_at
          from ${contacts}
          where ${inScope}
          order by ${contacts.id} desc
          limit ${PAGE_PROBE_LITERAL}
        ),
        page_rows as materialized (
          select *
          from page_probe
          order by id desc
          limit ${PAGE_SIZE_LITERAL}
        ),
        page_meta as (
          select
            probe_count,
            case
              when probe_count <= ${PAGE_SIZE_LITERAL} then probe_count
              else (
                select count(*)::int
                from (
                  select ${contacts.id}
                  from ${contacts}
                  where ${inScope}
                  limit ${PAGE_TOTAL_PROBE_LITERAL}
                ) as _bt
              )
            end as raw_total
          from (
            select count(*)::int as probe_count
            from page_probe
          ) as _pc
        )
        select
          pm.probe_count as "probeCount",
          pm.raw_total as "rawTotal",
          coalesce(
            (
              select json_agg(t.row_json order by t.pr_id desc)
              from (
                select
                  pr.id as pr_id,
                  json_build_array(
                    pr.id,
                    pr.email,
                    pr.email_hash,
                    pr.locale,
                    pr.open_pixel_allowed,
                    pr.click_profiling_allowed,
                    pr.address_flags,
                    pr.address_verification_status,
                    ${epochMillisSql(sql`pr.address_verified_at`)},
                    ${epochMillisSql(sql`pr.snoozed_until`)},
                    pr.email_frequency,
                    ${epochMillisSql(sql`pr.opted_out_at`)},
                    ${epochMillisSql(sql`pr.created_at`)},
                    ce.sent_count,
                    ce.bounced_count,
                    ce.complained_count,
                    ce.unsubscribed_count,
                    ce.opened_count,
                    ce.clicked_count,
                    ce.human_opened_count,
                    ce.human_clicked_count,
                    ${epochMillisSql(sql`ce.last_sent_at`)},
                    ${epochMillisSql(sql`ce.last_opened_at`)},
                    ${epochMillisSql(sql`ce.last_clicked_at`)},
                    ${epochMillisSql(sql`ce.last_human_opened_at`)},
                    ${epochMillisSql(sql`ce.last_human_clicked_at`)},
                    sup.id,
                    sup.reason,
                    ${epochMillisSql(sql`sup.created_at`)},
                    coalesce(
                      (
                        select json_agg(
                          json_build_array(
                            s.list_id,
                            l.name,
                            s.status,
                            s.legal_basis,
                            ${epochMillisSql(sql`s.consent_expires_at`)},
                            s.consent_source,
                            ${epochMillisSql(sql`s.consented_at`)},
                            ${epochMillisSql(sql`s.created_at`)},
                            ${epochMillisSql(sql`s.updated_at`)}
                          )
                          order by s.created_at asc, s.id asc
                        )
                        from (
                          select
                            id,
                            organization_id,
                            list_id,
                            status,
                            legal_basis,
                            consent_expires_at,
                            consent_source,
                            consented_at,
                            created_at,
                            updated_at
                          from ${subscriptions}
                          where organization_id = ${organization}
                            and contact_id = pr.id
                          offset 0
                        ) as s
                        inner join ${lists} as l
                          on l.organization_id = s.organization_id
                         and l.id = s.list_id
                      ),
                      '[]'::json
                    ),
                    coalesce(
                      (
                        select json_agg(
                          json_build_array(t.id, t.name)
                          order by lower(t.name) asc, t.id asc
                        )
                        from (
                          select organization_id, tag_id
                          from ${contactTags}
                          where organization_id = ${organization}
                            and contact_id = pr.id
                          offset 0
                        ) as ct
                        inner join ${tags} as t
                          on t.organization_id = ct.organization_id
                         and t.id = ct.tag_id
                      ),
                      '[]'::json
                    ),
                    coalesce(
                      (
                        select json_agg(
                          json_build_array(
                            cf.key,
                            cf.type,
                            cfv.value_text,
                            cfv.value_number,
                            cfv.value_date,
                            cfv.value_boolean
                          )
                        )
                        from (
                          select
                            organization_id,
                            field_id,
                            value_text,
                            value_number,
                            value_date,
                            value_boolean
                          from ${contactFieldValues}
                          where organization_id = ${organization}
                            and contact_id = pr.id
                          offset 0
                        ) as cfv
                        inner join ${contactFields} as cf
                          on cf.organization_id = cfv.organization_id
                         and cf.id = cfv.field_id
                      ),
                      '[]'::json
                    )
                  ) as row_json
                from page_rows as pr
                left join ${contactEngagement} as ce
                  on ce.organization_id = ${organization}
                 and ce.contact_id = pr.id
                left join lateral (
                  select s.id, s.reason, s.created_at from ${suppressions} as s
                  where s.organization_id = ${organization}
                  and (lower(s.email) = lower(pr.email) or (s.email_hash is not null and pr.email_hash is not null and s.email_hash = pr.email_hash))
                  order by ${suppressionReasonRankSql(sql`s.reason`)} desc, s.id asc limit 1
                ) as sup on true
              ) as t
            ),
            '[]'::json
          ) as "rows"
        from page_meta as pm
      `)
      .pipe(Effect.orDie);

    const [envelope] = rows;

    if (envelope === undefined || envelope.rows.length === 0) {
      return {
        contacts: [],
        next: null,
        previous: null,
        start: 0,
        total: 0,
        totalCapped: false,
      };
    }

    const rawTuples = envelope.rows;
    let hasNullEmailHash = false;

    if (cipher !== undefined) {
      for (const tuple of rawTuples) {
        if (tuple[2] === null) {
          hasNullEmailHash = true;
          break;
        }
      }
    }

    const legacySuppressions = hasNullEmailHash
      ? yield* fillLegacyNullHashSuppressions(
          db,
          cipher,
          organization,
          rawTuples.map((tuple) => ({
            email: tuple[1],
            emailHash: tuple[2],
            suppressionCreatedAt:
              tuple[28] === null ? null : new Date(tuple[28]),
            suppressionId: tuple[26],
            suppressionReason: tuple[27],
          }))
        )
      : undefined;

    const hydratedContacts: ReturnType<typeof toFirstPageContact>[] = [];

    for (let index = 0; index < rawTuples.length; index += 1) {
      const tuple = rawTuples[index];

      if (tuple === undefined) {
        continue;
      }

      hydratedContacts.push(
        toFirstPageContact(tuple, legacySuppressions?.[index])
      );
    }

    const hasMore = Number(envelope.probeCount) > PAGE_SIZE;
    const rawTotal = Number(envelope.rawTotal);

    return {
      contacts: hydratedContacts,
      next: hasMore ? (hydratedContacts.at(-1)?.id ?? null) : null,
      previous: null,
      start: 0,
      total: Math.min(rawTotal, PAGE_TOTAL_CAP),
      totalCapped: rawTotal > PAGE_TOTAL_CAP,
    };
  });

const loadContactsPageWithWhere = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  matching: SQL | undefined,
  cursor: {
    readonly after?: string | undefined;
    readonly before?: string | undefined;
  },
  cipher?: CredentialCipher["Service"]
) =>
  Effect.gen(function* readContactsPage() {
    const { items, next, previous, start, total, totalCapped } =
      yield* newestFirstPage(db, {
        cursor,
        id: contacts.id,
        matching,
        rows: (where, order, limit) =>
          db
            .select({ id: contacts.id })
            .from(contacts)
            .where(where)
            .orderBy(order)
            .limit(limit),
        scope: eq(contacts.organizationId, organization),
        table: contacts,
      });

    const hydratedContacts = yield* hydrateContactsByIds(
      db,
      organization,
      items.map((item) => item.id),
      cipher
    );

    return {
      contacts: hydratedContacts,
      next,
      previous,
      start,
      total,
      totalCapped,
    };
  });

const initialConsentEvents = (input: {
  readonly consentManagerRef: {
    readonly consentManagerId: string;
    readonly externalRef: string;
  } | null;
  readonly contactId: string;
  readonly organizationId: string;
  readonly rows: readonly { readonly listId: string }[];
  readonly source: string;
}) => {
  if (input.rows.length > 0) {
    return input.rows.map((row) => ({
      action: "subscribed" as const,
      consentManagerId: input.consentManagerRef?.consentManagerId ?? null,
      contactId: input.contactId,
      externalRef: input.consentManagerRef?.externalRef ?? null,
      ipAddress: null,
      listId: row.listId,
      organizationId: input.organizationId,
      source: input.source,
      userAgent: null,
    }));
  }

  if (input.consentManagerRef === null) {
    return [];
  }

  return [
    {
      action: "consent_manager_linked" as const,
      consentManagerId: input.consentManagerRef.consentManagerId,
      contactId: input.contactId,
      externalRef: input.consentManagerRef.externalRef,
      ipAddress: null,
      listId: null,
      organizationId: input.organizationId,
      source: input.source,
      userAgent: null,
    },
  ];
};

const recordContactPreferenceEvents = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  contactId: string,
  locked: {
    readonly clickProfilingAllowed: boolean | null;
    readonly emailFrequency: string;
    readonly openPixelAllowed: boolean | null;
    readonly snoozedUntil: Date | null;
  },
  changes: {
    readonly clickProfilingAllowed?: boolean | null | undefined;
    readonly emailFrequency?: EmailFrequency | undefined;
    readonly openPixelAllowed?: boolean | null | undefined;
    readonly snoozedUntil?: DateTime.Utc | null | undefined;
    readonly source?: "api" | "member" | undefined;
  }
) =>
  Effect.gen(function* insertContactPreferenceAuditEvents() {
    const source = changes.source ?? "member";

    const nextOpenPixel =
      changes.openPixelAllowed === undefined
        ? locked.openPixelAllowed
        : changes.openPixelAllowed;

    const nextClickProfiling =
      changes.clickProfilingAllowed === undefined
        ? locked.clickProfilingAllowed
        : changes.clickProfilingAllowed;

    if (
      nextOpenPixel !== locked.openPixelAllowed ||
      nextClickProfiling !== locked.clickProfilingAllowed
    ) {
      yield* db
        .insert(contactConsentEvents)
        .values({
          action: "tracking_consent_updated",
          contactId,
          ipAddress: null,
          listId: null,
          metadata: {
            clickProfilingAllowed: nextClickProfiling,
            openPixelAllowed: nextOpenPixel,
            previousClickProfilingAllowed: locked.clickProfilingAllowed,
            previousOpenPixelAllowed: locked.openPixelAllowed,
          },
          organizationId: organization,
          source,
          userAgent: null,
        })
        .pipe(Effect.orDie);
    }

    if (
      changes.emailFrequency !== undefined &&
      changes.emailFrequency !== locked.emailFrequency
    ) {
      yield* db
        .insert(contactConsentEvents)
        .values({
          action: "frequency_updated",
          contactId,
          ipAddress: null,
          listId: null,
          metadata: {
            emailFrequency: changes.emailFrequency,
            previousEmailFrequency: locked.emailFrequency,
          },
          organizationId: organization,
          source,
          userAgent: null,
        })
        .pipe(Effect.orDie);
    }

    if (changes.snoozedUntil === undefined) {
      return;
    }

    const nextIso =
      changes.snoozedUntil === null
        ? null
        : DateTime.formatIso(changes.snoozedUntil);

    const previousIso =
      locked.snoozedUntil === null ? null : locked.snoozedUntil.toISOString();

    if (nextIso !== previousIso) {
      yield* db
        .insert(contactConsentEvents)
        .values({
          action: changes.snoozedUntil === null ? "snooze_resumed" : "snoozed",
          contactId,
          ipAddress: null,
          listId: null,
          metadata: {
            previousSnoozedUntil: previousIso,
            snoozedUntil: nextIso,
          },
          organizationId: organization,
          source,
          userAgent: null,
        })
        .pipe(Effect.orDie);
    }
  });

/**
 * An Organization's Contacts in Postgres. Every query is scoped to the
 * request's `CurrentOrganization`. A failed query is a defect.
 */
export const ContactsLive = Layer.effect(
  Contacts,
  Effect.gen(function* contactsRepository() {
    const db = yield* Database;
    const cipher = yield* CredentialCipher;
    const random = yield* SecureRandom.SecureRandom;

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    const subscriptionsOf = (
      organization: OrganizationId,
      ids: readonly string[]
    ) => subscriptionsForContacts(db, organization, ids);

    const loadOneContact = (organization: OrganizationId, id: string) =>
      loadContactById(db, organization, id, cipher);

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
            deletedKeysById: new Map(),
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

        const deletedKeysById = new Map<string, string>();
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
            deletedKeysById.set(definition.id, key);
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
          deletedKeysById,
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
        const changed: {
          readonly key: string;
          readonly value: ContactFieldValue | null;
        }[] = [];

        if (writes.toDeleteFieldIds.length > 0) {
          const deleted = yield* db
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
            .returning({ fieldId: contactFieldValues.fieldId })
            .pipe(Effect.orDie);

          for (const row of deleted) {
            const key = writes.deletedKeysById.get(row.fieldId);

            if (key !== undefined) {
              changed.push({ key, value: null });
            }
          }
        }

        if (writes.toUpsert.length > 0) {
          const upsertByFieldId = new Map(
            writes.toUpsert.map((entry) => [entry.fieldId, entry])
          );

          const upserted = yield* db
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
              setWhere: sql`${contactFieldValues.valueText} is distinct from excluded.value_text or ${contactFieldValues.valueNumber} is distinct from excluded.value_number or ${contactFieldValues.valueDate} is distinct from excluded.value_date or ${contactFieldValues.valueBoolean} is distinct from excluded.value_boolean`,
              target: [
                contactFieldValues.contactId,
                contactFieldValues.fieldId,
              ],
            })
            .returning({ fieldId: contactFieldValues.fieldId })
            .pipe(Effect.orDie);

          for (const row of upserted) {
            const entry = upsertByFieldId.get(row.fieldId);

            if (entry !== undefined) {
              changed.push({ key: entry.key, value: entry.typed.value });
            }
          }
        }

        return changed;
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
        withRepeatableReadReadOnly(db, () =>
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
          })
        ).pipe(Effect.catchTag("SqlError", Effect.die)),

      create: (
        email,
        listIds,
        fields,
        addressFlags,
        onPending,
        rawSource,
        rawLocale,
        tracking,
        consentManagerRef = null
      ) =>
        Effect.gen(function* createContact() {
          const source = rawSource ?? "member";
          const locale = rawLocale ?? null;
          const organization = yield* currentOrganizationId;
          const uniqueListIds = [...new Set<ListId>(listIds)].toSorted();

          const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
            db,
            cipher,
            random,
            organization
          );

          const emailHash = computeSuppressionEmailHash(orgKey, email);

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
                    clickProfilingAllowed:
                      tracking?.clickProfilingAllowed ?? null,
                    email,
                    emailHash,
                    id,
                    locale,
                    openPixelAllowed: tracking?.openPixelAllowed ?? null,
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

                            const legalBasis = doubleOptIn
                              ? "express"
                              : (tracking?.legalBasis ?? "express");

                            const consentExpiresAt =
                              doubleOptIn ||
                              tracking?.consentExpiresAt === undefined ||
                              tracking.consentExpiresAt === null
                                ? null
                                : DateTime.toDateUtc(tracking.consentExpiresAt);

                            return {
                              consentExpiresAt,
                              consentSource: doubleOptIn ? null : source,
                              consentedAt: doubleOptIn ? null : sql`now()`,
                              contactId: id,
                              id: subscriptionIds[index] ?? "",
                              legalBasis,
                              listId,
                              organizationId: organization,
                              status: doubleOptIn ? "pending" : "subscribed",
                            };
                          })
                        )
                        .returning({
                          consentExpiresAt: subscriptions.consentExpiresAt,
                          consentSource: subscriptions.consentSource,
                          consentedAt: subscriptions.consentedAt,
                          contactId: subscriptions.contactId,
                          createdAt: subscriptions.createdAt,
                          id: subscriptions.id,
                          legalBasis: subscriptions.legalBasis,
                          listId: subscriptions.listId,
                          status: subscriptions.status,
                          updatedAt: subscriptions.updatedAt,
                        })
                        .pipe(Effect.orDie);

                const consentEventsToInsert = initialConsentEvents({
                  consentManagerRef,
                  contactId: id,
                  organizationId: organization,
                  rows,
                  source,
                });

                if (consentEventsToInsert.length > 0) {
                  yield* db
                    .insert(contactConsentEvents)
                    .values(consentEventsToInsert)
                    .pipe(Effect.orDie);
                }

                if (hasExplicitTrackingOverride(tracking)) {
                  yield* db
                    .insert(contactConsentEvents)
                    .values({
                      action: "tracking_consent_updated",
                      contactId: id,
                      ipAddress: null,
                      listId: null,
                      metadata: {
                        clickProfilingAllowed:
                          tracking?.clickProfilingAllowed ?? null,
                        openPixelAllowed: tracking?.openPixelAllowed ?? null,
                        previousClickProfilingAllowed: null,
                        previousOpenPixelAllowed: null,
                      },
                      organizationId: organization,
                      source,
                      userAgent: null,
                    })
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
                      sql`(lower(${suppressions.email}) = lower(${created.email}) or (${suppressions.emailHash} is not null and ${suppressions.emailHash} = ${emailHash}))`
                    )
                  )
                  .orderBy(
                    sql`${suppressionReasonRankSql(sql`${suppressions.reason}`)} desc`,
                    asc(suppressions.id)
                  )
                  .limit(1)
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
        withRepeatableReadReadOnly(db, () =>
          Effect.gen(function* readContactGdprExport() {
            const organization = yield* currentOrganizationId;
            const contact = yield* loadOneContact(organization, id);

            const [
              consentEvents,
              deliveryEventsRows,
              contactEventsRows,
              orgNoticeRows,
              exportedAt,
            ] = yield* Effect.all([
              loadConsentEventsForContact(db, organization, id),
              loadDeliveryEventsForContact(db, organization, id),
              loadContactEventsForContact(db, organization, id),
              db
                .select({
                  grievanceOfficerContact:
                    organizations.grievanceOfficerContact,
                  privacyNoticeUrl: organizations.privacyNoticeUrl,
                })
                .from(organizations)
                .where(eq(organizations.id, organization))
                .limit(1)
                .pipe(Effect.orDie),
              DateTime.now,
            ]);

            const [orgNotice] = orgNoticeRows;

            const artifactIds = consentEvents
              .map((event) => event.consentArtifactId)
              .filter(
                (artifactId): artifactId is string => artifactId !== null
              );

            const artifacts = yield* loadConsentArtifactsByIds(
              db,
              organization,
              artifactIds
            );

            return yield* decodeContactGdprExport({
              consentArtifacts: artifacts,
              consentEvents,
              contact,
              deliveryEvents: deliveryEventsRows,
              events: contactEventsRows,
              exportedAt,
              grievanceOfficerContact:
                orgNotice?.grievanceOfficerContact ?? null,
              organizationId: organization,
              privacyNoticeUrl: orgNotice?.privacyNoticeUrl ?? null,
            }).pipe(Effect.orDie);
          })
        ).pipe(Effect.catchTag("SqlError", Effect.die)),

      findIdByUserId: (userId) =>
        Effect.gen(function* lookupContactIdByUserId() {
          const organization = yield* currentOrganizationId;

          return yield* findContactIdByUserId(db, organization, userId);
        }),

      findIdByEmail: (email) =>
        Effect.gen(function* lookupContactIdByEmail() {
          const organization = yield* currentOrganizationId;

          const [found] = yield* db
            .select({ id: contacts.id })
            .from(contacts)
            .where(
              and(
                eq(contacts.organizationId, organization),
                sql`lower(${contacts.email}) = lower(${email})`
              )
            )
            .limit(1)
            .pipe(Effect.orDie);

          return found === undefined ? null : ContactIdSchema.make(found.id);
        }),

      get: (id) =>
        Effect.gen(function* getContact() {
          const organization = yield* currentOrganizationId;

          return yield* loadOneContact(organization, id);
        }),

      identify: (input) =>
        Effect.gen(function* identifyContact() {
          const organization = yield* currentOrganizationId;

          const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
            db,
            cipher,
            random,
            organization
          );

          return yield* executeIdentifyContact(
            db,
            random,
            organization,
            orgKey,
            input,
            loadOneContact
          );
        }),

      timeline: (id, filter) =>
        Effect.gen(function* contactTimeline() {
          const organization = yield* currentOrganizationId;

          return yield* loadContactTimeline(db, organization, id, filter);
        }),

      exportBatch: (filter, after, limit) =>
        withRepeatableReadReadOnly(db, () =>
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
                  emailFrequency: decodeEmailFrequency(item.emailFrequency),
                  fields: fieldsByContact.get(item.id) ?? {},
                  optedOutAt: optionalDate(item.optedOutAt),
                  snoozedUntil: optionalDate(item.snoozedUntil),
                  subscriptions: statusByList,
                };
              }),
            };
          })
        ).pipe(Effect.catchTag("SqlError", Effect.die)),

      page: (filter) =>
        Effect.gen(function* contactPage() {
          const organization = yield* currentOrganizationId;

          const isFirstPage =
            filter.after === undefined && filter.before === undefined;

          const needsLookup =
            filter.listId !== undefined ||
            filter.tagId !== undefined ||
            filter.fieldKey !== undefined;

          if (isFirstPage && !needsLookup) {
            const page = yield* loadFirstContactsPage(
              db,
              organization,
              searchPredicate(filter.search),
              cipher
            );

            return yield* decodePage(page).pipe(Effect.orDie);
          }

          return yield* withRepeatableReadReadOnly(db, () =>
            Effect.gen(function* contactPageInTx() {
              const matching = yield* resolveFilterPredicate(
                organization,
                filter
              );

              const page = isFirstPage
                ? yield* loadFirstContactsPage(
                    db,
                    organization,
                    matching,
                    cipher
                  )
                : yield* loadContactsPageWithWhere(
                    db,
                    organization,
                    matching,
                    filter,
                    cipher
                  );

              return yield* decodePage(page).pipe(Effect.orDie);
            })
          ).pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      remove: (id) =>
        Effect.gen(function* removeContact() {
          const organization = yield* currentOrganizationId;

          // WARNING: provision/open the Organization key before opening the transaction so we never lock `organizations` after `contacts` FOR UPDATE.
          const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
            db,
            cipher,
            random,
            organization
          );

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

                const emailHash = computeSuppressionEmailHash(
                  orgKey,
                  locked.email
                );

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

                // WARNING: erase plaintext email from any matching Suppression row and retain a non-removable keyed-hash Suppression (ADR 0049). Consolidate legacy plaintext + hashed duplicates onto the highest-ranked reason.
                const matchingSuppressions = yield* db
                  .select({
                    id: suppressions.id,
                    reason: suppressions.reason,
                  })
                  .from(suppressions)
                  .where(
                    and(
                      eq(suppressions.organizationId, organization),
                      sql`(lower(${suppressions.email}) = lower(${locked.email}) or ${suppressions.emailHash} = ${emailHash})`
                    )
                  )
                  .orderBy(asc(suppressions.id))
                  .for("update")
                  .pipe(Effect.orDie);

                if (matchingSuppressions.length > 0 || preserveSuppression) {
                  let winningReason: keyof typeof SUPPRESSION_REASON_RANK =
                    preserveSuppression ? "unsubscribed" : "manual";

                  for (const row of matchingSuppressions) {
                    const candidateReason = Schema.decodeUnknownSync(
                      SuppressionReasonSchema
                    )(row.reason);

                    if (
                      SUPPRESSION_REASON_RANK[candidateReason] >
                      SUPPRESSION_REASON_RANK[winningReason]
                    ) {
                      winningReason = candidateReason;
                    }
                  }

                  const [keeper, ...duplicates] = matchingSuppressions;

                  if (keeper === undefined) {
                    const newId = yield* withRandom(newSuppressionId);

                    yield* db
                      .execute(sql`
                        insert into suppressions (id, organization_id, email, email_hash, reason)
                        values (${newId}, ${organization}, null, ${emailHash}, ${winningReason})
                        on conflict (organization_id, email_hash) where email_hash is not null do update
                          set email = null,
                            reason = case when ${suppressionReasonRankSql(sql`excluded.reason`)} > ${suppressionReasonRankSql(sql`suppressions.reason`)} then excluded.reason else suppressions.reason end
                      `)
                      .pipe(Effect.orDie);
                  } else {
                    if (duplicates.length > 0) {
                      yield* db
                        .delete(suppressions)
                        .where(
                          and(
                            eq(suppressions.organizationId, organization),
                            inArray(
                              suppressions.id,
                              duplicates.map((row) => row.id)
                            )
                          )
                        )
                        .pipe(Effect.orDie);
                    }

                    yield* db
                      .update(suppressions)
                      .set({
                        email: null,
                        emailHash,
                        reason: winningReason,
                      })
                      .where(
                        and(
                          eq(suppressions.organizationId, organization),
                          eq(suppressions.id, keeper.id)
                        )
                      )
                      .pipe(Effect.orDie);
                  }
                }

                // WARNING: backfill `campaign_recipients.email_hash` for any distinct non-null recipient email before nulling `email` so delayed provider bounces/complaints can still match via HMAC and create a keyed-hash Suppression without restoring plaintext PII (ADR 0049).
                const unhashedRecipientEmails = yield* db
                  .execute<{ readonly email: string }>(sql`
select distinct email from campaign_recipients
where organization_id = ${organization} and contact_id = ${id} and email is not null and email_hash is null`)
                  .pipe(
                    Effect.map((result) => result.rows),
                    Effect.orDie
                  );

                if (unhashedRecipientEmails.length > 0) {
                  const recipientHashPayload = JSON.stringify(
                    unhashedRecipientEmails.map((row) => ({
                      email: row.email,
                      email_hash: computeSuppressionEmailHash(
                        orgKey,
                        row.email
                      ),
                    }))
                  );

                  yield* db
                    .execute(sql`
update campaign_recipients as r set email_hash = m.email_hash
from jsonb_to_recordset(${recipientHashPayload}::jsonb) as m(email text, email_hash text)
where r.organization_id = ${organization} and r.contact_id = ${id} and r.email = m.email and r.email_hash is null`)
                    .pipe(Effect.orDie);
                }

                yield* db
                  .execute(sql`
update campaign_recipients set email = null
where organization_id = ${organization} and contact_id = ${id} and email is not null`)
                  .pipe(Effect.orDie);

                yield* db
                  .execute(sql`
                    update contact_import_skipped_rows
                    set email = null
                    where organization_id = ${organization}
                      and email is not null
                      and lower(email) = lower(${locked.email})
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

              return {
                changed: updated.length > 0,
                contact: yield* loadOneContact(organization, id),
              };
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      updateSubscriptionConsent: (id, listId, consent, source = "member") =>
        db
          .transaction(() =>
            Effect.gen(function* updateContactSubscriptionConsent() {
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

              const [existing] = yield* db
                .select({
                  consentExpiresAt: subscriptions.consentExpiresAt,
                  legalBasis: subscriptions.legalBasis,
                  status: subscriptions.status,
                })
                .from(subscriptions)
                .where(
                  and(
                    eq(subscriptions.organizationId, organization),
                    eq(subscriptions.contactId, id),
                    eq(subscriptions.listId, listId)
                  )
                )
                .pipe(Effect.orDie);

              if (existing === undefined) {
                return yield* new SubscriptionNotFound();
              }

              if (existing.status !== "subscribed") {
                return yield* new SubscriptionNotSubscribed({
                  detail:
                    "Only an actively subscribed list membership can update its consent legal basis.",
                });
              }

              const nextExpiresAt =
                consent.consentExpiresAt === null
                  ? null
                  : DateTime.toDateUtc(consent.consentExpiresAt);

              const upgradedToExpress =
                existing.legalBasis !== "express" &&
                consent.legalBasis === "express";

              const changed =
                existing.legalBasis !== consent.legalBasis ||
                (existing.consentExpiresAt?.getTime() ?? null) !==
                  (nextExpiresAt?.getTime() ?? null);

              const clearExpiredWatermark =
                nextExpiresAt === null || nextExpiresAt.getTime() > Date.now();

              if (changed) {
                const whereSubscription = and(
                  eq(subscriptions.organizationId, organization),
                  eq(subscriptions.contactId, id),
                  eq(subscriptions.listId, listId)
                );

                yield* (
                  upgradedToExpress
                    ? db.update(subscriptions).set({
                        consentExpiredRecordedAt: null,
                        consentExpiresAt: nextExpiresAt,
                        consentSource: source,
                        consentedAt: sql`now()`,
                        legalBasis: consent.legalBasis,
                        updatedAt: sql`now()`,
                      })
                    : db.update(subscriptions).set({
                        consentExpiredRecordedAt: clearExpiredWatermark
                          ? null
                          : undefined,
                        consentExpiresAt: nextExpiresAt,
                        legalBasis: consent.legalBasis,
                        updatedAt: sql`now()`,
                      })
                )
                  .where(whereSubscription)
                  .pipe(Effect.orDie);

                if (upgradedToExpress) {
                  yield* db
                    .insert(contactConsentEvents)
                    .values({
                      action: "reconfirmed",
                      contactId: id,
                      ipAddress: null,
                      listId,
                      organizationId: organization,
                      source,
                      userAgent: null,
                    })
                    .pipe(Effect.orDie);
                }
              }

              return yield* loadOneContact(organization, id);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      update: (id, changes, onFieldsChanged) =>
        Effect.gen(function* updateContactOuter() {
          const organization = yield* currentOrganizationId;

          const nextEmailHash =
            changes.email === undefined
              ? undefined
              : computeSuppressionEmailHash(
                  yield* getOrCreateOrganizationSuppressionHashKey(
                    db,
                    cipher,
                    random,
                    organization
                  ),
                  changes.email
                );

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateContact() {
                const [locked] = yield* db
                  .select({
                    clickProfilingAllowed: contacts.clickProfilingAllowed,
                    email: contacts.email,
                    emailFrequency: contacts.emailFrequency,
                    id: contacts.id,
                    locale: contacts.locale,
                    openPixelAllowed: contacts.openPixelAllowed,
                    snoozedUntil: contacts.snoozedUntil,
                  })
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
                    ? {
                        deletedKeysById: new Map<string, string>(),
                        toDeleteFieldIds: [],
                        toUpsert: [],
                      }
                    : yield* resolveFieldWrites(organization, changes.fields);

                const fieldsChanged =
                  writes.toDeleteFieldIds.length > 0 ||
                  writes.toUpsert.length > 0;

                const contactUpdates = buildContactRowUpdates(
                  locked,
                  changes,
                  nextEmailHash
                );

                if (contactUpdates !== null) {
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

                  yield* recordContactPreferenceEvents(
                    db,
                    organization,
                    id,
                    locked,
                    changes
                  );
                }

                if (fieldsChanged) {
                  const changed = yield* applyFieldWrites(
                    organization,
                    id,
                    writes
                  );

                  if (onFieldsChanged !== undefined && changed.length > 0) {
                    yield* onFieldsChanged(changed);
                  }

                  if (contactUpdates === null) {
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
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),
    };
  })
);
