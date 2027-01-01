import {
  CredentialCipher,
  currentOrganizationId,
  currentUserId,
  IncomingWebhooks,
} from "@repo/core";
import type {
  AppliedIncomingWebhookOutcome,
  ApplyIncomingWebhookResult,
  IncomingWebhookWithSecret,
  StoredIncomingWebhook,
} from "@repo/core";
import {
  ContactFieldTypeSchema,
  ContactIdSchema,
  hasNoAuthHeaderConflict,
  INCOMING_WEBHOOK_DEDUP_TTL_DAYS,
  INCOMING_WEBHOOK_SAMPLE_TTL_HOURS,
  IncomingWebhookAuthModeSchema,
  IncomingWebhookDelivery,
  IncomingWebhookIdSchema,
  IncomingWebhookMappingInputSchema,
  IncomingWebhookMappingRequired,
  IncomingWebhookNotFound,
  IncomingWebhookSample,
  isValidIsoDate,
  ListNotFound,
  MAX_INCOMING_WEBHOOK_DELIVERIES,
  MAX_INCOMING_WEBHOOK_DELIVERY_DETAIL_LENGTH,
  MAX_INCOMING_WEBHOOK_SAMPLES,
  MAX_TAGS_PER_CONTACT,
  MAX_TAGS_PER_ORGANIZATION,
  newContactId,
  newEventId,
  newIncomingWebhookDeliveryId,
  newIncomingWebhookId,
  newIncomingWebhookSampleId,
  newSubscriptionId,
  newTagId,
  normalizeIncomingWebhookMapping,
  TagIdSchema,
  TagName,
  TagNotFound,
  validateContactFieldValue,
} from "@repo/domain";
import type {
  ContactFieldType,
  ContactFieldValue,
  IncomingWebhookMapping,
  JsonValue,
  ListId,
  OrganizationId,
  TagId,
  TypedContactFieldValue,
} from "@repo/domain";
import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { Redacted } from "effect";
import {
  Clock,
  DateTime,
  Effect,
  Layer,
  Option,
  pipe,
  Predicate,
  Schema,
} from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { toContactFieldValueRow } from "../helpers/contact-field-values.ts";
import { requireActingRole } from "../helpers/require-acting-role.ts";
import {
  computeSuppressionEmailHash,
  getOrCreateOrganizationSuppressionHashKey,
} from "../helpers/suppression-hash.ts";
import {
  contactConsentEvents,
  contactEvents,
  contactFields,
  contactFieldValues,
  contacts,
  contactTags,
  incomingWebhookDeliveries,
  incomingWebhooks,
  incomingWebhookSamples,
  lists,
  organizations,
  subscriptions,
  suppressions,
  tags,
} from "../schema.ts";

const PRUNE_BATCH_SIZE = 5000;

const MAX_PRUNE_CHUNKS_PER_RUN = 200;

const LAST_RECEIVED_THROTTLE_SECONDS = 60;

const MAX_CONTACT_RESOLUTION_ATTEMPTS = 3;

const SECRET_CACHE_TTL_MS = 15_000;

const MAX_CACHED_SECRETS = 256;

const lastReceivedNeedsUpdate = () =>
  or(
    isNull(incomingWebhooks.lastReceivedAt),
    sql`${incomingWebhooks.lastReceivedAt} < now() - make_interval(secs => ${LAST_RECEIVED_THROTTLE_SECONDS})`
  );

const decodeAuthMode = Schema.decodeUnknownEffect(
  IncomingWebhookAuthModeSchema
);

const decodeMappingInput = Schema.decodeUnknownEffect(
  IncomingWebhookMappingInputSchema
);

/** Decodes stored `incoming_webhooks.mapping` JSONB, normalizing legacy v1 rows. */
export const decodeStoredIncomingWebhookMapping = (
  raw: IncomingWebhookMapping | Schema.Json
) => decodeMappingInput(raw).pipe(Effect.map(normalizeIncomingWebhookMapping));

const decodeSample = Schema.decodeUnknownEffect(IncomingWebhookSample);

const decodeDelivery = Schema.decodeUnknownEffect(IncomingWebhookDelivery);

const decodeFieldType = Schema.decodeUnknownSync(ContactFieldTypeSchema);

const decodeTagName = Schema.decodeUnknownOption(TagName);

const sealedFor = (organization: OrganizationId, id: string) =>
  `incoming_webhooks:${organization}:${id}`;

const optionalUtc = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

const coerceTextFieldValue = (raw: JsonValue) => {
  if (
    !Predicate.isString(raw) &&
    !Predicate.isNumber(raw) &&
    !Predicate.isBoolean(raw)
  ) {
    return null;
  }

  const checked = validateContactFieldValue("text", String(raw));

  return checked.ok ? checked.value : null;
};

const coerceNumberFieldValue = (raw: JsonValue) => {
  let candidate: number | null = null;

  if (Predicate.isNumber(raw)) {
    candidate = raw;
  } else if (Predicate.isString(raw) && raw.trim().length > 0) {
    candidate = Number(raw.trim());
  }

  if (candidate === null) {
    return null;
  }

  const checked = validateContactFieldValue("number", candidate);

  return checked.ok ? checked.value : null;
};

const coerceDateFieldValue = (raw: JsonValue) => {
  if (!Predicate.isString(raw)) {
    return null;
  }

  const trimmed = raw.trim();
  let candidate: string | null = null;

  if (isValidIsoDate(trimmed)) {
    candidate = trimmed;
  } else if (trimmed.length >= 10 && isValidIsoDate(trimmed.slice(0, 10))) {
    candidate = trimmed.slice(0, 10);
  }

  if (candidate === null) {
    return null;
  }

  const checked = validateContactFieldValue("date", candidate);

  return checked.ok ? checked.value : null;
};

const coerceBooleanFieldValue = (raw: JsonValue) => {
  if (Predicate.isBoolean(raw)) {
    return { type: "boolean", value: raw } satisfies TypedContactFieldValue;
  }

  if (!Predicate.isString(raw)) {
    return null;
  }

  const normalized = raw.trim().toLowerCase();

  if (normalized === "true") {
    return { type: "boolean", value: true } satisfies TypedContactFieldValue;
  }

  if (normalized === "false") {
    return { type: "boolean", value: false } satisfies TypedContactFieldValue;
  }

  return null;
};

const FIELD_COERCERS: Record<
  ContactFieldType,
  (raw: JsonValue) => TypedContactFieldValue | null
> = {
  boolean: coerceBooleanFieldValue,
  date: coerceDateFieldValue,
  number: coerceNumberFieldValue,
  text: coerceTextFieldValue,
};

const coerceWebhookFieldValue = (type: ContactFieldType, raw: JsonValue) => {
  if (raw === null) {
    return null;
  }

  return FIELD_COERCERS[type](raw);
};

const resolveNextEnabled = (
  requestedEnabled: boolean | undefined,
  existingEnabled: boolean,
  nextMapping: IncomingWebhookMapping
) => {
  if (requestedEnabled !== undefined) {
    return requestedEnabled;
  }

  return nextMapping.emailPath === null ? false : existingEnabled;
};

const resolveNextCaptureMode = (
  requestedCaptureMode: boolean | undefined,
  requestedEnabled: boolean | undefined,
  existingCaptureMode: boolean
) => {
  if (requestedCaptureMode !== undefined) {
    return requestedCaptureMode;
  }

  return requestedEnabled === false ? false : existingCaptureMode;
};

const resolveNextAuthHeader = (
  nextAuthMode: string,
  requestedAuthHeader: string | null | undefined,
  existingAuthHeader: string | null
) => {
  if (nextAuthMode !== "hmac-custom" && nextAuthMode !== "shared-secret") {
    return null;
  }

  return requestedAuthHeader === undefined
    ? existingAuthHeader
    : requestedAuthHeader;
};

interface WebhookRow {
  readonly authHeader: string | null;
  readonly authMode: string;
  readonly captureMode: boolean;
  readonly createdAt: Date;
  readonly enabled: boolean;
  readonly id: string;
  readonly lastReceivedAt: Date | null;
  readonly mapping: IncomingWebhookMapping;
  readonly name: string;
  readonly updatedAt: Date;
}

const toStoredWebhook = (row: WebhookRow, sampleCount: number) =>
  Effect.gen(function* decodeStoredWebhook() {
    const authMode = yield* decodeAuthMode(row.authMode).pipe(Effect.orDie);

    const mapping = yield* decodeStoredIncomingWebhookMapping(row.mapping).pipe(
      Effect.orDie
    );

    return {
      authHeader: row.authHeader,
      authMode,
      captureMode: row.captureMode,
      createdAt: DateTime.fromDateUnsafe(row.createdAt),
      enabled: row.enabled,
      id: IncomingWebhookIdSchema.make(row.id),
      lastReceivedAt: optionalUtc(row.lastReceivedAt),
      mapping,
      name: row.name,
      sampleCount,
      updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
    } satisfies StoredIncomingWebhook;
  });

const webhookPublicColumns = {
  authHeader: incomingWebhooks.authHeader,
  authMode: incomingWebhooks.authMode,
  captureMode: incomingWebhooks.captureMode,
  createdAt: incomingWebhooks.createdAt,
  enabled: incomingWebhooks.enabled,
  id: incomingWebhooks.id,
  lastReceivedAt: incomingWebhooks.lastReceivedAt,
  mapping: incomingWebhooks.mapping,
  name: incomingWebhooks.name,
  updatedAt: incomingWebhooks.updatedAt,
};

/**
 * Organization-scoped Incoming Webhooks and rolling 5-sample capture buffer
 * in Postgres. Signing secrets are sealed under `CredentialCipher` bound to
 * `incoming_webhooks:<organization>:<id>` (ADR 0009).
 */
export const IncomingWebhooksLive = Layer.effect(
  IncomingWebhooks,
  Effect.gen(function* incomingWebhooksRepository() {
    const db = yield* Database;
    const cipher = yield* CredentialCipher;
    const random = yield* SecureRandom.SecureRandom;

    const openedSecretCache = new Map<
      string,
      {
        readonly expiresAtMs: number;
        readonly secret: Redacted.Redacted<string>;
      }
    >();

    const invalidateWebhookSecrets = (
      organization: OrganizationId,
      id: string
    ) => {
      const prefix = `${organization}:${id}:`;

      for (const key of openedSecretCache.keys()) {
        if (key.startsWith(prefix)) {
          openedSecretCache.delete(key);
        }
      }
    };

    const openWebhookSecretCached = (
      organization: OrganizationId,
      id: string,
      keyVersion: number,
      sealedValue: string
    ) =>
      Effect.gen(function* openCachedSecret() {
        const cacheKey = `${organization}:${id}:${keyVersion}:${sealedValue}`;
        const nowMs = yield* Clock.currentTimeMillis;
        const cached = openedSecretCache.get(cacheKey);

        if (cached !== undefined) {
          if (nowMs < cached.expiresAtMs) {
            openedSecretCache.delete(cacheKey);
            openedSecretCache.set(cacheKey, cached);

            return Option.some(cached.secret);
          }

          openedSecretCache.delete(cacheKey);
        }

        const opened = yield* cipher
          .open(
            {
              keyVersion,
              value: sealedValue,
            },
            sealedFor(organization, id)
          )
          .pipe(
            Effect.map(Option.some),
            Effect.catchTag("CredentialsUnreadable", () =>
              Effect.logWarning(
                "An incoming webhook signing secret could not be opened"
              ).pipe(Effect.as(Option.none<Redacted.Redacted<string>>()))
            )
          );

        if (Option.isSome(opened)) {
          if (openedSecretCache.size >= MAX_CACHED_SECRETS) {
            const oldest = openedSecretCache.keys().next().value;

            if (oldest !== undefined) {
              openedSecretCache.delete(oldest);
            }
          }

          openedSecretCache.set(cacheKey, {
            expiresAtMs: nowMs + SECRET_CACHE_TTL_MS,
            secret: opened.value,
          });
        }

        return opened;
      });

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    const verifyMappingReferences = (
      organization: OrganizationId,
      listId: string | null,
      tagIds: readonly string[]
    ) =>
      Effect.gen(function* checkReferences() {
        // WARNING: lock referenced Lists and Tags FOR KEY SHARE in sorted order so concurrent `ListsLive.remove` / `TagsLive.remove` (which lock FOR UPDATE first then read incoming_webhooks FOR SHARE) serialize without deadlocks.
        if (listId !== null) {
          const [foundList] = yield* db
            .select({ id: lists.id })
            .from(lists)
            .where(
              and(eq(lists.organizationId, organization), eq(lists.id, listId))
            )
            .for("key share")
            .pipe(Effect.orDie);

          if (foundList === undefined) {
            return yield* new ListNotFound();
          }
        }

        if (tagIds.length > 0) {
          const uniqueSortedTagIds = [...new Set(tagIds)].toSorted();

          const foundTags = yield* db
            .select({ id: tags.id })
            .from(tags)
            .where(
              and(
                eq(tags.organizationId, organization),
                inArray(tags.id, uniqueSortedTagIds)
              )
            )
            .orderBy(asc(tags.id))
            .for("key share")
            .pipe(Effect.orDie);

          if (foundTags.length !== uniqueSortedTagIds.length) {
            return yield* new TagNotFound();
          }
        }
      });

    const loadSampleCounts = (
      organization: OrganizationId,
      webhookIds: readonly string[]
    ) =>
      Effect.gen(function* countActiveSamples() {
        const counts = new Map<string, number>();

        if (webhookIds.length === 0) {
          return counts;
        }

        const rows = yield* db
          .select({
            count: sql<number>`count(*)::int`,
            webhookId: incomingWebhookSamples.webhookId,
          })
          .from(incomingWebhookSamples)
          .where(
            and(
              eq(incomingWebhookSamples.organizationId, organization),
              inArray(incomingWebhookSamples.webhookId, [...webhookIds]),
              gt(incomingWebhookSamples.expiresAt, sql`now()`)
            )
          )
          .groupBy(incomingWebhookSamples.webhookId)
          .pipe(Effect.orDie);

        for (const row of rows) {
          counts.set(row.webhookId, row.count);
        }

        return counts;
      });

    const upsertContactFields = (
      organization: OrganizationId,
      contactId: string,
      customFields: Readonly<Record<string, JsonValue>>
    ) =>
      Effect.gen(function* upsertMappedFields() {
        const emptyChanged: readonly {
          readonly key: string;
          readonly value: ContactFieldValue;
        }[] = [];

        const customFieldEntries = Object.entries(customFields);

        if (customFieldEntries.length === 0) {
          return emptyChanged;
        }

        const fieldKeys = customFieldEntries.map(([key]) => key);

        const definedFields = yield* db
          .select({
            id: contactFields.id,
            key: contactFields.key,
            type: contactFields.type,
          })
          .from(contactFields)
          .where(
            and(
              eq(contactFields.organizationId, organization),
              inArray(contactFields.key, fieldKeys)
            )
          )
          .orderBy(asc(contactFields.id))
          .for("key share")
          .pipe(Effect.orDie);

        const byKey = new Map(definedFields.map((field) => [field.key, field]));
        const valueRows = [];

        const entryByFieldId = new Map<
          string,
          { readonly key: string; readonly value: ContactFieldValue }
        >();

        for (const [key, rawValue] of customFieldEntries) {
          const definition = byKey.get(key);

          if (definition === undefined) {
            continue;
          }

          const coerced = coerceWebhookFieldValue(
            decodeFieldType(definition.type),
            rawValue
          );

          if (coerced === null) {
            continue;
          }

          entryByFieldId.set(definition.id, { key, value: coerced.value });
          valueRows.push(
            toContactFieldValueRow(
              organization,
              contactId,
              definition.id,
              coerced
            )
          );
        }

        if (valueRows.length === 0) {
          return emptyChanged;
        }

        const upserted = yield* db
          .insert(contactFieldValues)
          .values(valueRows)
          .onConflictDoUpdate({
            set: {
              updatedAt: sql`now()`,
              valueBoolean: sql`excluded.value_boolean`,
              valueDate: sql`excluded.value_date`,
              valueNumber: sql`excluded.value_number`,
              valueText: sql`excluded.value_text`,
            },
            setWhere: sql`${contactFieldValues.valueText} is distinct from excluded.value_text or ${contactFieldValues.valueNumber} is distinct from excluded.value_number or ${contactFieldValues.valueDate} is distinct from excluded.value_date or ${contactFieldValues.valueBoolean} is distinct from excluded.value_boolean`,
            target: [contactFieldValues.contactId, contactFieldValues.fieldId],
          })
          .returning({ fieldId: contactFieldValues.fieldId })
          .pipe(Effect.orDie);

        const changed: {
          readonly key: string;
          readonly value: ContactFieldValue;
        }[] = [];

        for (const row of upserted) {
          const entry = entryByFieldId.get(row.fieldId);

          if (entry !== undefined) {
            changed.push(entry);
          }
        }

        return changed;
      });

    const subscribeContactToMappedList = (input: {
      readonly contactId: string;
      readonly email: string;
      readonly emailHash: string;
      readonly listId: IncomingWebhookMapping["listId"];
      readonly onPending: (pending: {
        readonly contactId: ReturnType<typeof ContactIdSchema.make>;
        readonly listId: NonNullable<IncomingWebhookMapping["listId"]>;
        readonly organizationId: OrganizationId;
      }) => Effect.Effect<void>;
      readonly optedOutAt: Date | null;
      readonly organization: OrganizationId;
    }) =>
      Effect.gen(function* subscribeMappedContact() {
        if (input.listId === null || input.optedOutAt !== null) {
          return null;
        }

        const [targetList] = yield* db
          .select({
            doubleOptIn: lists.doubleOptIn,
            id: lists.id,
          })
          .from(lists)
          .where(
            and(
              eq(lists.organizationId, input.organization),
              eq(lists.id, input.listId)
            )
          )
          .for("key share")
          .pipe(Effect.orDie);

        if (targetList === undefined) {
          return null;
        }

        const [suppressed] = yield* db
          .select({ id: suppressions.id })
          .from(suppressions)
          .where(
            and(
              eq(suppressions.organizationId, input.organization),
              sql`(lower(${suppressions.email}) = lower(${input.email}) or ${suppressions.emailHash} = ${input.emailHash})`
            )
          )
          .pipe(Effect.orDie);

        if (suppressed !== undefined) {
          return null;
        }

        const subscriptionId = yield* withRandom(newSubscriptionId);

        const [insertedSub] = yield* db
          .insert(subscriptions)
          .values({
            consentSource: targetList.doubleOptIn ? null : "incoming-webhook",
            consentedAt: targetList.doubleOptIn ? null : sql`now()`,
            contactId: input.contactId,
            id: subscriptionId,
            listId: input.listId,
            organizationId: input.organization,
            status: targetList.doubleOptIn ? "pending" : "subscribed",
          })
          .onConflictDoNothing({
            target: [subscriptions.listId, subscriptions.contactId],
          })
          .returning({ contactId: subscriptions.contactId })
          .pipe(Effect.orDie);

        if (insertedSub === undefined) {
          return null;
        }

        yield* db
          .insert(contactConsentEvents)
          .values({
            action: "subscribed",
            contactId: insertedSub.contactId,
            ipAddress: null,
            listId: input.listId,
            organizationId: input.organization,
            source: "incoming-webhook",
            userAgent: null,
          })
          .pipe(Effect.orDie);

        if (targetList.doubleOptIn) {
          yield* input.onPending({
            contactId: ContactIdSchema.make(insertedSub.contactId),
            listId: input.listId,
            organizationId: input.organization,
          });

          return null;
        }

        return input.listId satisfies ListId;
      });

    const lockOrganizationForDynamicTag = (
      organization: OrganizationId,
      dynamicTagName: string | null
    ) =>
      Effect.gen(function* maybeLockOrgForTag() {
        if (dynamicTagName === null) {
          return;
        }

        const validTagName = decodeTagName(dynamicTagName);

        if (Option.isNone(validTagName)) {
          return;
        }

        // WARNING: lock the Organization row unconditionally before inserting Contacts or Tags so concurrent dynamic-tag webhooks serialize with `TagsLive.create` and imports without a TOCTOU pre-check race, bypassing MAX_TAGS_PER_ORGANIZATION, or upgrading a KEY SHARE lock into NO KEY UPDATE.
        yield* db
          .select({ id: organizations.id })
          .from(organizations)
          .where(eq(organizations.id, organization))
          .for("no key update")
          .pipe(Effect.orDie);
      });

    const resolveDynamicTagId = (
      organization: OrganizationId,
      dynamicTagName: string | null
    ) =>
      Effect.gen(function* findOrCreateDynamicTag() {
        if (dynamicTagName === null) {
          return null;
        }

        const validTagName = decodeTagName(dynamicTagName);

        if (Option.isNone(validTagName)) {
          return null;
        }

        const [existingDynamic] = yield* db
          .select({ id: tags.id })
          .from(tags)
          .where(
            and(
              eq(tags.organizationId, organization),
              sql`lower(${tags.name}) = lower(${validTagName.value})`
            )
          )
          .orderBy(asc(tags.id))
          .for("key share")
          .pipe(Effect.orDie);

        if (existingDynamic !== undefined) {
          return existingDynamic.id;
        }

        const [orgTagCount] = yield* db
          .select({ count: sql<number>`count(*)::int` })
          .from(tags)
          .where(eq(tags.organizationId, organization))
          .pipe(Effect.orDie);

        if ((orgTagCount?.count ?? 0) >= MAX_TAGS_PER_ORGANIZATION) {
          return null;
        }

        const candidateTagId = yield* withRandom(newTagId);

        const { rows: insertedTag } = yield* db
          .execute<{ readonly id: string }>(sql`
            insert into tags (id, organization_id, name)
            values (${candidateTagId}, ${organization}, ${validTagName.value})
            on conflict (organization_id, lower(name)) do nothing
            returning id
          `)
          .pipe(Effect.orDie);

        if (insertedTag[0] !== undefined) {
          return insertedTag[0].id;
        }

        const [raced] = yield* db
          .select({ id: tags.id })
          .from(tags)
          .where(
            and(
              eq(tags.organizationId, organization),
              sql`lower(${tags.name}) = lower(${validTagName.value})`
            )
          )
          .orderBy(asc(tags.id))
          .for("key share")
          .pipe(Effect.orDie);

        return raced?.id ?? null;
      });

    const attachMappedTags = (
      organization: OrganizationId,
      contactId: string,
      tagIds: readonly string[],
      dynamicTagName: string | null
    ) =>
      Effect.gen(function* attachTagsToContact() {
        const tagsToAttach = new Set<string>();

        if (tagIds.length > 0) {
          const existingFixed = yield* db
            .select({ id: tags.id })
            .from(tags)
            .where(
              and(
                eq(tags.organizationId, organization),
                inArray(tags.id, [...tagIds])
              )
            )
            .orderBy(asc(tags.id))
            .for("key share")
            .pipe(Effect.orDie);

          for (const row of existingFixed) {
            tagsToAttach.add(row.id);
          }
        }

        const existingContactTags = yield* db
          .select({ tagId: contactTags.tagId })
          .from(contactTags)
          .where(
            and(
              eq(contactTags.organizationId, organization),
              eq(contactTags.contactId, contactId)
            )
          )
          .pipe(Effect.orDie);

        const alreadyAttached = new Set(
          existingContactTags.map((row) => row.tagId)
        );

        const remainingSlots = Math.max(
          0,
          MAX_TAGS_PER_CONTACT - alreadyAttached.size
        );

        const unattachedFixedCount = [...tagsToAttach].filter(
          (tagId) => !alreadyAttached.has(tagId)
        ).length;

        if (remainingSlots > unattachedFixedCount) {
          const dynamicTagId = yield* resolveDynamicTagId(
            organization,
            dynamicTagName
          );

          if (dynamicTagId !== null) {
            tagsToAttach.add(dynamicTagId);
          }
        }

        if (tagsToAttach.size === 0 || remainingSlots === 0) {
          return [] satisfies readonly TagId[];
        }

        const newTagRows = [...tagsToAttach]
          .filter((tagId) => !alreadyAttached.has(tagId))
          .slice(0, remainingSlots)
          .map((tagId) => ({
            contactId,
            organizationId: organization,
            tagId,
          }));

        if (newTagRows.length === 0) {
          return [] satisfies readonly TagId[];
        }

        const inserted = yield* db
          .insert(contactTags)
          .values(newTagRows)
          .onConflictDoNothing()
          .returning({ tagId: contactTags.tagId })
          .pipe(Effect.orDie);

        return inserted.map((row) => TagIdSchema.make(row.tagId));
      });

    return {
      applyMapping: (input) =>
        Effect.gen(function* applyWebhookMapping() {
          const organization = yield* currentOrganizationId;

          const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
            db,
            cipher,
            random,
            organization
          );

          const contactEmailHash = computeSuppressionEmailHash(
            orgKey,
            input.email
          );

          const deliveryId =
            input.delivery === undefined
              ? undefined
              : yield* withRandom(newIncomingWebhookDeliveryId);

          const deduplicationId = input.deduplicationId ?? null;

          return yield* db
            .transaction(() =>
              Effect.gen(function* applyInsideTransaction() {
                yield* lockOrganizationForDynamicTag(
                  organization,
                  input.dynamicTagName
                );

                if (deduplicationId !== null) {
                  const { rows: claimed } = yield* db
                    .execute<{ readonly deduplication_id: string }>(sql`
                      insert into incoming_webhook_deduplications (
                        organization_id,
                        webhook_id,
                        deduplication_id,
                        expires_at
                      )
                      values (
                        ${organization},
                        ${input.webhookId},
                        ${deduplicationId},
                        now() + make_interval(days => ${INCOMING_WEBHOOK_DEDUP_TTL_DAYS})
                      )
                      on conflict (organization_id, webhook_id, deduplication_id)
                      do update set
                        received_at = now(),
                        expires_at = excluded.expires_at
                      where incoming_webhook_deduplications.expires_at <= now()
                      returning deduplication_id
                    `)
                    .pipe(Effect.orDie);

                  if (claimed.length === 0) {
                    if (deliveryId !== undefined) {
                      yield* db
                        .insert(incomingWebhookDeliveries)
                        .values({
                          detail: "Duplicate delivery ID already processed.",
                          httpStatus: 200,
                          id: deliveryId,
                          organizationId: organization,
                          outcome: "duplicate",
                          webhookId: input.webhookId,
                        })
                        .pipe(Effect.orDie);
                    }

                    yield* db
                      .update(incomingWebhooks)
                      .set({ lastReceivedAt: sql`now()` })
                      .where(
                        and(
                          eq(incomingWebhooks.organizationId, organization),
                          eq(incomingWebhooks.id, input.webhookId),
                          lastReceivedNeedsUpdate()
                        )
                      )
                      .pipe(Effect.orDie);

                    return {
                      duplicate: true,
                      outcome: null,
                    } satisfies ApplyIncomingWebhookResult;
                  }
                }

                let contact:
                  | { readonly id: string; readonly optedOutAt: Date | null }
                  | undefined;

                for (
                  let attempt = 0;
                  attempt < MAX_CONTACT_RESOLUTION_ATTEMPTS &&
                  contact === undefined;
                  attempt += 1
                ) {
                  const candidateContactId = yield* withRandom(newContactId);

                  yield* db
                    .insert(contacts)
                    .values({
                      email: input.email,
                      emailHash: contactEmailHash,
                      id: candidateContactId,
                      organizationId: organization,
                    })
                    .onConflictDoNothing()
                    .pipe(Effect.orDie);

                  const [found] = yield* db
                    .select({
                      id: contacts.id,
                      optedOutAt: contacts.optedOutAt,
                    })
                    .from(contacts)
                    .where(
                      and(
                        eq(contacts.organizationId, organization),
                        sql`lower(${contacts.email}) = lower(${input.email})`
                      )
                    )
                    .for("no key update")
                    .pipe(Effect.orDie);

                  contact = found;
                }

                if (contact === undefined) {
                  return yield* Effect.die(
                    new Error(
                      "Incoming webhook contact could not be resolved after concurrent deletes"
                    )
                  );
                }

                const changedFields = yield* upsertContactFields(
                  organization,
                  contact.id,
                  input.customFields
                );

                const joinedListId = yield* subscribeContactToMappedList({
                  contactId: contact.id,
                  email: input.email,
                  emailHash: contactEmailHash,
                  listId: input.listId,
                  onPending: input.onPending,
                  optedOutAt: contact.optedOutAt,
                  organization,
                });

                const addedTagIds = yield* attachMappedTags(
                  organization,
                  contact.id,
                  input.tagIds,
                  input.dynamicTagName
                );

                let recordedEvent: AppliedIncomingWebhookOutcome["event"] =
                  null;

                if (input.event !== null) {
                  const eventId = yield* withRandom(newEventId);

                  yield* db
                    .insert(contactEvents)
                    .values({
                      contactId: contact.id,
                      id: eventId,
                      name: input.event.name,
                      organizationId: organization,
                      properties: input.event.properties,
                      source: "incoming-webhook",
                    })
                    .pipe(Effect.orDie);

                  recordedEvent = {
                    id: eventId,
                    name: input.event.name,
                    properties: input.event.properties,
                  };
                }

                const outcome: AppliedIncomingWebhookOutcome = {
                  addedTagIds,
                  changedFields,
                  contactId: ContactIdSchema.make(contact.id),
                  event: recordedEvent,
                  joinedListId,
                };

                if (input.delivery !== undefined && deliveryId !== undefined) {
                  yield* db
                    .insert(incomingWebhookDeliveries)
                    .values({
                      detail: input.delivery.detail.slice(
                        0,
                        MAX_INCOMING_WEBHOOK_DELIVERY_DETAIL_LENGTH
                      ),
                      httpStatus: input.delivery.httpStatus,
                      id: deliveryId,
                      organizationId: organization,
                      outcome: input.delivery.outcome,
                      webhookId: input.webhookId,
                    })
                    .pipe(Effect.orDie);
                }

                // WARNING: update incoming_webhooks.last_received_at after lists/tags FK checks so locks are always acquired in lists/tags -> incoming_webhooks order (matching ListsLive.remove / TagsLive.remove).
                yield* db
                  .update(incomingWebhooks)
                  .set({ lastReceivedAt: sql`now()` })
                  .where(
                    and(
                      eq(incomingWebhooks.organizationId, organization),
                      eq(incomingWebhooks.id, input.webhookId),
                      lastReceivedNeedsUpdate()
                    )
                  )
                  .pipe(Effect.orDie);

                return {
                  duplicate: false,
                  outcome,
                } satisfies ApplyIncomingWebhookResult;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      create: (input) =>
        Effect.gen(function* createWebhook() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* createInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "no key update"
                );

                yield* verifyMappingReferences(
                  organization,
                  input.mapping.listId,
                  input.mapping.tagIds
                );

                const id = yield* withRandom(newIncomingWebhookId);

                const sealed = yield* cipher.seal(
                  input.secret,
                  sealedFor(organization, id)
                );

                const [created] = yield* db
                  .insert(incomingWebhooks)
                  .values({
                    authHeader: input.authHeader,
                    authMode: input.authMode,
                    captureMode: input.captureMode,
                    enabled: input.enabled,
                    id,
                    mapping: input.mapping,
                    name: input.name,
                    organizationId: organization,
                    secretKeyVersion: sealed.keyVersion,
                    secretSealed: sealed.value,
                  })
                  .returning(webhookPublicColumns)
                  .pipe(Effect.orDie);

                if (created === undefined) {
                  return yield* Effect.die(
                    new Error("Inserting incoming webhook returned no row")
                  );
                }

                return yield* toStoredWebhook(created, 0);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      get: (id) =>
        Effect.gen(function* getWebhook() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select(webhookPublicColumns)
            .from(incomingWebhooks)
            .where(
              and(
                eq(incomingWebhooks.organizationId, organization),
                eq(incomingWebhooks.id, id)
              )
            )
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new IncomingWebhookNotFound();
          }

          const counts = yield* loadSampleCounts(organization, [row.id]);

          return yield* toStoredWebhook(row, counts.get(row.id) ?? 0);
        }),

      list: Effect.gen(function* listWebhooks() {
        const organization = yield* currentOrganizationId;

        const rows = yield* db
          .select(webhookPublicColumns)
          .from(incomingWebhooks)
          .where(eq(incomingWebhooks.organizationId, organization))
          .orderBy(desc(incomingWebhooks.id))
          .pipe(Effect.orDie);

        const counts = yield* loadSampleCounts(
          organization,
          rows.map((row) => row.id)
        );

        return yield* pipe(
          rows,
          Effect.forEach((row) => toStoredWebhook(row, counts.get(row.id) ?? 0))
        );
      }),

      listDeliveries: (id) =>
        Effect.gen(function* listWebhookDeliveries() {
          const organization = yield* currentOrganizationId;

          const [found] = yield* db
            .select({ id: incomingWebhooks.id })
            .from(incomingWebhooks)
            .where(
              and(
                eq(incomingWebhooks.organizationId, organization),
                eq(incomingWebhooks.id, id)
              )
            )
            .pipe(Effect.orDie);

          if (found === undefined) {
            return yield* new IncomingWebhookNotFound();
          }

          const rows = yield* db
            .select({
              detail: incomingWebhookDeliveries.detail,
              httpStatus: incomingWebhookDeliveries.httpStatus,
              id: incomingWebhookDeliveries.id,
              outcome: incomingWebhookDeliveries.outcome,
              receivedAt: incomingWebhookDeliveries.receivedAt,
              webhookId: incomingWebhookDeliveries.webhookId,
            })
            .from(incomingWebhookDeliveries)
            .where(
              and(
                eq(incomingWebhookDeliveries.organizationId, organization),
                eq(incomingWebhookDeliveries.webhookId, id)
              )
            )
            .orderBy(
              desc(incomingWebhookDeliveries.receivedAt),
              desc(incomingWebhookDeliveries.id)
            )
            .limit(MAX_INCOMING_WEBHOOK_DELIVERIES)
            .pipe(Effect.orDie);

          return yield* pipe(
            rows,
            Effect.forEach((row) =>
              decodeDelivery({
                detail: row.detail,
                httpStatus: row.httpStatus,
                id: row.id,
                outcome: row.outcome,
                receivedAt: DateTime.fromDateUnsafe(row.receivedAt),
                webhookId: row.webhookId,
              }).pipe(Effect.orDie)
            )
          );
        }),

      listSamples: (id) =>
        Effect.gen(function* listWebhookSamples() {
          const organization = yield* currentOrganizationId;

          const [found] = yield* db
            .select({ id: incomingWebhooks.id })
            .from(incomingWebhooks)
            .where(
              and(
                eq(incomingWebhooks.organizationId, organization),
                eq(incomingWebhooks.id, id)
              )
            )
            .pipe(Effect.orDie);

          if (found === undefined) {
            return yield* new IncomingWebhookNotFound();
          }

          const rows = yield* db
            .select({
              expiresAt: incomingWebhookSamples.expiresAt,
              id: incomingWebhookSamples.id,
              payload: incomingWebhookSamples.payload,
              receivedAt: incomingWebhookSamples.receivedAt,
              sizeBytes: incomingWebhookSamples.sizeBytes,
              webhookId: incomingWebhookSamples.webhookId,
            })
            .from(incomingWebhookSamples)
            .where(
              and(
                eq(incomingWebhookSamples.organizationId, organization),
                eq(incomingWebhookSamples.webhookId, id),
                gt(incomingWebhookSamples.expiresAt, sql`now()`)
              )
            )
            .orderBy(
              desc(incomingWebhookSamples.receivedAt),
              desc(incomingWebhookSamples.id)
            )
            .limit(MAX_INCOMING_WEBHOOK_SAMPLES)
            .pipe(Effect.orDie);

          return yield* pipe(
            rows,
            Effect.forEach((row) =>
              decodeSample({
                expiresAt: DateTime.fromDateUnsafe(row.expiresAt),
                id: row.id,
                payload: row.payload,
                receivedAt: DateTime.fromDateUnsafe(row.receivedAt),
                sizeBytes: row.sizeBytes,
                webhookId: row.webhookId,
              }).pipe(Effect.orDie)
            )
          );
        }),

      loadForIngestion: (id) =>
        Effect.gen(function* loadWebhookForIngestion() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select({
              authHeader: incomingWebhooks.authHeader,
              authMode: incomingWebhooks.authMode,
              captureMode: incomingWebhooks.captureMode,
              enabled: incomingWebhooks.enabled,
              id: incomingWebhooks.id,
              mapping: incomingWebhooks.mapping,
              secretKeyVersion: incomingWebhooks.secretKeyVersion,
              secretSealed: incomingWebhooks.secretSealed,
            })
            .from(incomingWebhooks)
            .innerJoin(
              organizations,
              eq(organizations.id, incomingWebhooks.organizationId)
            )
            .where(
              and(
                eq(incomingWebhooks.organizationId, organization),
                eq(incomingWebhooks.id, id),
                isNull(organizations.suspendedAt)
              )
            )
            .pipe(Effect.orDie);

          if (row === undefined) {
            return Option.none<IncomingWebhookWithSecret>();
          }

          const opened = yield* openWebhookSecretCached(
            organization,
            row.id,
            row.secretKeyVersion,
            row.secretSealed
          );

          if (Option.isNone(opened)) {
            return Option.none<IncomingWebhookWithSecret>();
          }

          const authMode = yield* decodeAuthMode(row.authMode).pipe(
            Effect.orDie
          );

          const mapping = yield* decodeStoredIncomingWebhookMapping(
            row.mapping
          ).pipe(Effect.orDie);

          return Option.some<IncomingWebhookWithSecret>({
            authHeader: row.authHeader,
            authMode,
            captureMode: row.captureMode,
            enabled: row.enabled,
            id: IncomingWebhookIdSchema.make(row.id),
            mapping,
            secret: opened.value,
          });
        }),

      pruneExpiredSamples: (now) =>
        Effect.gen(function* pruneSamples() {
          const cutoffDate = DateTime.toDateUtc(now);
          let totalDeleted = 0;

          for (let chunk = 0; chunk < MAX_PRUNE_CHUNKS_PER_RUN; chunk += 1) {
            const { rows } = yield* db
              .execute<{ readonly deleted: number }>(sql`
                with doomed as (
                  select id
                  from incoming_webhook_samples
                  where expires_at <= ${cutoffDate}
                  order by expires_at asc, id asc
                  limit ${PRUNE_BATCH_SIZE}
                  for update skip locked
                ),
                removed as (
                  delete from incoming_webhook_samples as s
                  using doomed as d
                  where s.id = d.id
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

          for (let chunk = 0; chunk < MAX_PRUNE_CHUNKS_PER_RUN; chunk += 1) {
            const { rows } = yield* db
              .execute<{ readonly deleted: number }>(sql`
                with doomed as (
                  select organization_id, webhook_id, deduplication_id
                  from incoming_webhook_deduplications
                  where expires_at <= ${cutoffDate}
                  order by expires_at asc
                  limit ${PRUNE_BATCH_SIZE}
                  for update skip locked
                ),
                removed as (
                  delete from incoming_webhook_deduplications as d
                  using doomed
                  where d.organization_id = doomed.organization_id
                    and d.webhook_id = doomed.webhook_id
                    and d.deduplication_id = doomed.deduplication_id
                  returning 1
                )
                select count(*)::int as deleted from removed
              `)
              .pipe(Effect.orDie);

            const deleted = rows[0]?.deleted ?? 0;

            if (deleted < PRUNE_BATCH_SIZE) {
              break;
            }
          }

          return totalDeleted;
        }),

      pruneOverflowDeliveries: Effect.gen(function* pruneDeliveries() {
        let totalDeleted = 0;

        for (let chunk = 0; chunk < MAX_PRUNE_CHUNKS_PER_RUN; chunk += 1) {
          const { rows } = yield* db
            .execute<{ readonly deleted: number }>(sql`
              with overflowing_webhooks as (
                select organization_id, webhook_id
                from incoming_webhook_deliveries
                group by organization_id, webhook_id
                having count(*) > ${MAX_INCOMING_WEBHOOK_DELIVERIES}
              ),
              ranked as (
                select
                  d.id,
                  row_number() over (
                    partition by d.organization_id, d.webhook_id
                    order by d.received_at desc, d.id desc
                  ) as rn
                from incoming_webhook_deliveries as d
                inner join overflowing_webhooks as o
                  on d.organization_id = o.organization_id
                 and d.webhook_id = o.webhook_id
              ),
              doomed as (
                select id
                from ranked
                where rn > ${MAX_INCOMING_WEBHOOK_DELIVERIES}
                limit ${PRUNE_BATCH_SIZE}
              ),
              removed as (
                delete from incoming_webhook_deliveries as d
                using doomed
                where d.id = doomed.id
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

      recordDelivery: (input) =>
        Effect.gen(function* recordWebhookDelivery() {
          const organization = yield* currentOrganizationId;
          const deliveryId = yield* withRandom(newIncomingWebhookDeliveryId);

          yield* db
            .insert(incomingWebhookDeliveries)
            .values({
              detail: input.detail.slice(
                0,
                MAX_INCOMING_WEBHOOK_DELIVERY_DETAIL_LENGTH
              ),
              httpStatus: input.httpStatus,
              id: deliveryId,
              organizationId: organization,
              outcome: input.outcome,
              webhookId: input.webhookId,
            })
            .pipe(Effect.orDie);
        }),

      recordSample: (input) =>
        Effect.gen(function* recordWebhookSample() {
          const organization = yield* currentOrganizationId;
          const sampleId = yield* withRandom(newIncomingWebhookSampleId);

          yield* db
            .transaction(() =>
              Effect.gen(function* insertAndCapInsideTransaction() {
                if (input.updateLastReceived) {
                  yield* db
                    .update(incomingWebhooks)
                    .set({ lastReceivedAt: sql`now()` })
                    .where(
                      and(
                        eq(incomingWebhooks.organizationId, organization),
                        eq(incomingWebhooks.id, input.webhookId),
                        lastReceivedNeedsUpdate()
                      )
                    )
                    .pipe(Effect.orDie);
                }

                yield* db
                  .insert(incomingWebhookSamples)
                  .values({
                    expiresAt: sql`now() + make_interval(hours => ${INCOMING_WEBHOOK_SAMPLE_TTL_HOURS})`,
                    headersScrubbed: { ...input.headersScrubbed },
                    id: sampleId,
                    organizationId: organization,
                    payload: input.payload,
                    sizeBytes: input.sizeBytes,
                    webhookId: input.webhookId,
                  })
                  .pipe(Effect.orDie);

                yield* db
                  .execute(sql`
                    with overflow as (
                      select id
                      from incoming_webhook_samples
                      where organization_id = ${organization}
                        and webhook_id = ${input.webhookId}
                      order by received_at desc, id desc
                      offset ${MAX_INCOMING_WEBHOOK_SAMPLES}
                    )
                    delete from incoming_webhook_samples
                    where id in (select id from overflow)
                  `)
                  .pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      remove: (id) =>
        Effect.gen(function* removeWebhook() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* removeInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [deleted] = yield* db
                  .delete(incomingWebhooks)
                  .where(
                    and(
                      eq(incomingWebhooks.organizationId, organization),
                      eq(incomingWebhooks.id, id)
                    )
                  )
                  .returning(webhookPublicColumns)
                  .pipe(Effect.orDie);

                if (deleted === undefined) {
                  return yield* new IncomingWebhookNotFound();
                }

                invalidateWebhookSecrets(organization, id);

                return yield* toStoredWebhook(deleted, 0);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      rotateSecret: (id, secret) =>
        Effect.gen(function* rotateWebhookSecret() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* rotateInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [existing] = yield* db
                  .select({ id: incomingWebhooks.id })
                  .from(incomingWebhooks)
                  .where(
                    and(
                      eq(incomingWebhooks.organizationId, organization),
                      eq(incomingWebhooks.id, id)
                    )
                  )
                  .for("no key update")
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new IncomingWebhookNotFound();
                }

                const sealed = yield* cipher.seal(
                  secret,
                  sealedFor(organization, id)
                );

                const [updated] = yield* db
                  .update(incomingWebhooks)
                  .set({
                    secretKeyVersion: sealed.keyVersion,
                    secretSealed: sealed.value,
                    updatedAt: sql`now()`,
                  })
                  .where(
                    and(
                      eq(incomingWebhooks.organizationId, organization),
                      eq(incomingWebhooks.id, id)
                    )
                  )
                  .returning(webhookPublicColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new IncomingWebhookNotFound();
                }

                invalidateWebhookSecrets(organization, id);

                const counts = yield* loadSampleCounts(organization, [
                  updated.id,
                ]);

                return yield* toStoredWebhook(
                  updated,
                  counts.get(updated.id) ?? 0
                );
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      update: (id, changes) =>
        Effect.gen(function* updateWebhook() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "no key update"
                );

                // WARNING: lock referenced Lists and Tags BEFORE locking incoming_webhooks FOR NO KEY UPDATE so concurrent ListsLive.remove / TagsLive.remove (lists/tags -> incoming_webhooks) never AB-BA deadlock.
                if (changes.mapping !== undefined) {
                  yield* verifyMappingReferences(
                    organization,
                    changes.mapping.listId,
                    changes.mapping.tagIds
                  );
                }

                const [existing] = yield* db
                  .select(webhookPublicColumns)
                  .from(incomingWebhooks)
                  .where(
                    and(
                      eq(incomingWebhooks.organizationId, organization),
                      eq(incomingWebhooks.id, id)
                    )
                  )
                  .for("no key update")
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new IncomingWebhookNotFound();
                }

                const existingMapping =
                  yield* decodeStoredIncomingWebhookMapping(
                    existing.mapping
                  ).pipe(Effect.orDie);

                const nextMapping = changes.mapping ?? existingMapping;

                const nextAuthMode =
                  changes.authMode ??
                  (yield* decodeAuthMode(existing.authMode).pipe(Effect.orDie));

                const nextEnabled = resolveNextEnabled(
                  changes.enabled,
                  existing.enabled,
                  nextMapping
                );

                if (nextEnabled && nextMapping.emailPath === null) {
                  return yield* new IncomingWebhookMappingRequired();
                }

                const nextCaptureMode = resolveNextCaptureMode(
                  changes.captureMode,
                  changes.enabled,
                  existing.captureMode
                );

                const nextAuthHeader = resolveNextAuthHeader(
                  nextAuthMode,
                  changes.authHeader,
                  existing.authHeader
                );

                if (
                  !hasNoAuthHeaderConflict({
                    authHeader: nextAuthHeader,
                    mapping: nextMapping,
                  })
                ) {
                  return yield* new IncomingWebhookMappingRequired();
                }

                const [updated] = yield* db
                  .update(incomingWebhooks)
                  .set({
                    authHeader: nextAuthHeader,
                    authMode: nextAuthMode,
                    captureMode: nextCaptureMode,
                    enabled: nextEnabled,
                    mapping: nextMapping,
                    name: changes.name ?? existing.name,
                    updatedAt: sql`now()`,
                  })
                  .where(
                    and(
                      eq(incomingWebhooks.organizationId, organization),
                      eq(incomingWebhooks.id, id)
                    )
                  )
                  .returning(webhookPublicColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new IncomingWebhookNotFound();
                }

                invalidateWebhookSecrets(organization, id);

                const counts = yield* loadSampleCounts(organization, [
                  updated.id,
                ]);

                return yield* toStoredWebhook(
                  updated,
                  counts.get(updated.id) ?? 0
                );
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),
    };
  })
);
