import type {
  IdentifyContactInput,
  IdentifyContactOutcome,
  PendingSubscription,
} from "@repo/core";
import type {
  ConsentLegalBasis,
  ContactFieldType,
  ContactFieldValue,
  JsonValue,
  ListId,
  OrganizationId,
  TypedContactFieldValue,
} from "@repo/domain";
import {
  ContactFieldTypeSchema,
  ContactIdSchema,
  ContactNotFound,
  isValidIsoDate,
  ListNotFound,
  newContactId,
  newSubscriptionId,
  normalizeRecipientLocale,
  normalizeSegmentTraitKey,
  validateContactFieldValue,
} from "@repo/domain";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Predicate, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { toContactFieldValueRow } from "../../helpers/contact-field-values.ts";
import { computeSuppressionEmailHash } from "../../helpers/suppression-hash.ts";
import {
  contactConsentEvents,
  contactFields,
  contactFieldValues,
  contacts,
  lists,
  subscriptions,
  suppressions,
} from "../../schema.ts";

const decodeFieldType = Schema.decodeUnknownSync(ContactFieldTypeSchema);

const coerceTextTrait = (raw: JsonValue) => {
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

const coerceNumberTrait = (raw: JsonValue) => {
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

const coerceDateTrait = (raw: JsonValue) => {
  if (!Predicate.isString(raw)) {
    return null;
  }

  const trimmed = raw.trim();

  if (trimmed.length < 10) {
    return null;
  }

  const hasValidDateBoundary =
    trimmed.length === 10 ||
    trimmed[10] === "T" ||
    trimmed[10] === "t" ||
    trimmed[10] === " ";

  if (!hasValidDateBoundary) {
    return null;
  }

  const candidate = trimmed.slice(0, 10);

  if (!isValidIsoDate(candidate)) {
    return null;
  }

  const checked = validateContactFieldValue("date", candidate);

  return checked.ok ? checked.value : null;
};

const coerceBooleanTrait = (raw: JsonValue) => {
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

const TRAIT_COERCERS: Record<
  ContactFieldType,
  (raw: JsonValue) => TypedContactFieldValue | null
> = {
  boolean: coerceBooleanTrait,
  date: coerceDateTrait,
  number: coerceNumberTrait,
  text: coerceTextTrait,
};

/**
 * Resolves a Contact ID inside `organization` by its `user_id` text custom
 * field (case-insensitive), using `contact_field_values_text_idx`.
 */
export const findContactIdByUserId = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  userId: string
) =>
  Effect.gen(function* lookupByUserId() {
    const [fieldDef] = yield* db
      .select({ id: contactFields.id })
      .from(contactFields)
      .where(
        and(
          eq(contactFields.organizationId, organization),
          eq(contactFields.key, "user_id"),
          eq(contactFields.type, "text")
        )
      )
      .pipe(Effect.orDie);

    if (fieldDef === undefined) {
      return null;
    }

    const [match] = yield* db
      .select({ contactId: contactFieldValues.contactId })
      .from(contactFieldValues)
      .where(
        and(
          eq(contactFieldValues.organizationId, organization),
          eq(contactFieldValues.fieldId, fieldDef.id),
          sql`lower(${contactFieldValues.valueText}) = lower(${userId})`
        )
      )
      .orderBy(
        desc(contactFieldValues.updatedAt),
        asc(contactFieldValues.contactId)
      )
      .limit(1)
      .pipe(Effect.orDie);

    return match === undefined ? null : ContactIdSchema.make(match.contactId);
  });

const selectContactForIdentify = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  contactId: string
) =>
  db
    .select({
      email: contacts.email,
      id: contacts.id,
      optedOutAt: contacts.optedOutAt,
    })
    .from(contacts)
    .where(
      and(eq(contacts.organizationId, organization), eq(contacts.id, contactId))
    )
    .for("no key update")
    .pipe(Effect.orDie);

const resolveOrCreateIdentifiedContact = (
  db: EffectPgDatabase,
  random: SecureRandom.SecureRandom["Service"],
  organization: OrganizationId,
  orgKey: Uint8Array,
  input: IdentifyContactInput
) =>
  Effect.gen(function* resolveContact() {
    if (input.target.kind === "contactId") {
      const [found] = yield* selectContactForIdentify(
        db,
        organization,
        input.target.contactId
      );

      return found === undefined
        ? undefined
        : { contact: found, created: false };
    }

    if (input.target.kind === "userId") {
      const foundId = yield* findContactIdByUserId(
        db,
        organization,
        input.target.userId
      );

      if (foundId === null) {
        return;
      }

      const [found] = yield* selectContactForIdentify(
        db,
        organization,
        foundId
      );

      return found === undefined
        ? undefined
        : { contact: found, created: false };
    }

    const selectByEmail = db
      .select({
        email: contacts.email,
        id: contacts.id,
        optedOutAt: contacts.optedOutAt,
      })
      .from(contacts)
      .where(
        and(
          eq(contacts.organizationId, organization),
          sql`lower(${contacts.email}) = lower(${input.target.email})`
        )
      )
      .for("no key update")
      .pipe(Effect.orDie);

    const [existing] = yield* selectByEmail;

    if (existing !== undefined) {
      return { contact: existing, created: false };
    }

    const candidateId = yield* Effect.provideService(
      newContactId,
      SecureRandom.SecureRandom,
      random
    );

    const [created] = yield* db
      .insert(contacts)
      .values({
        addressFlags: [...(input.addressFlags ?? [])],
        email: input.target.email,
        emailHash: computeSuppressionEmailHash(orgKey, input.target.email),
        id: candidateId,
        organizationId: organization,
      })
      .onConflictDoNothing()
      .returning({
        email: contacts.email,
        id: contacts.id,
        optedOutAt: contacts.optedOutAt,
      })
      .pipe(Effect.orDie);

    if (created === undefined) {
      const [raced] = yield* selectByEmail;

      return raced === undefined
        ? undefined
        : { contact: raced, created: false };
    }

    return { contact: created, created: true };
  });

const resolveTraitMutations = (
  definedFields: readonly {
    readonly id: string;
    readonly key: string;
    readonly type: string;
  }[],
  traits: Readonly<Record<string, JsonValue>>,
  userId: string | undefined
) => {
  const byKey = new Map(definedFields.map((field) => [field.key, field]));
  const toDeleteById = new Map<string, string>();

  const toUpsertById = new Map<
    string,
    {
      readonly fieldId: string;
      readonly key: string;
      readonly typed: TypedContactFieldValue;
    }
  >();

  const matchedKeys = new Set<string>();

  for (const [rawKey, rawValue] of Object.entries(traits)) {
    const exactKey = rawKey.trim().toLowerCase();

    if (exactKey === "email") {
      continue;
    }

    let definition = byKey.get(exactKey);

    if (definition === undefined) {
      const snakeKey = normalizeSegmentTraitKey(rawKey);

      if (snakeKey !== null && snakeKey !== "email") {
        definition = byKey.get(snakeKey);
      }
    }

    if (definition === undefined) {
      continue;
    }

    if (rawValue === null) {
      toUpsertById.delete(definition.id);
      toDeleteById.set(definition.id, definition.key);
      continue;
    }

    const coerced = TRAIT_COERCERS[decodeFieldType(definition.type)](rawValue);

    if (coerced === null) {
      continue;
    }

    matchedKeys.add(definition.key);
    toDeleteById.delete(definition.id);
    toUpsertById.set(definition.id, {
      fieldId: definition.id,
      key: definition.key,
      typed: coerced,
    });
  }

  if (userId !== undefined && !matchedKeys.has("user_id")) {
    const userIdField = byKey.get("user_id");

    if (userIdField !== undefined && userIdField.type === "text") {
      const coerced = coerceTextTrait(userId);

      if (coerced !== null) {
        toDeleteById.delete(userIdField.id);
        toUpsertById.set(userIdField.id, {
          fieldId: userIdField.id,
          key: userIdField.key,
          typed: coerced,
        });
      }
    }
  }

  return { toDeleteById, toUpsertById };
};

const extractLocaleTrait = (traits: Readonly<Record<string, JsonValue>>) => {
  for (const [rawKey, rawValue] of Object.entries(traits)) {
    if (rawKey.trim().toLowerCase() !== "locale") {
      continue;
    }

    if (rawValue === null) {
      const value: string | null = null;

      return { kind: "set" as const, value };
    }

    if (Predicate.isString(rawValue)) {
      const normalized = normalizeRecipientLocale(rawValue);

      if (normalized !== null) {
        return { kind: "set", value: normalized };
      }
    }
  }

  return { kind: "unchanged" };
};

const extractBooleanTrait = (
  traits: Readonly<Record<string, JsonValue>>,
  names: readonly string[]
) => {
  const lowerNames = new Set(names);

  for (const [rawKey, rawValue] of Object.entries(traits)) {
    if (!lowerNames.has(rawKey.trim().toLowerCase())) {
      continue;
    }

    if (rawValue === null) {
      const value: boolean | null = null;

      return { kind: "set" as const, value };
    }

    if (Predicate.isBoolean(rawValue)) {
      return { kind: "set" as const, value: rawValue };
    }
  }

  return { kind: "unchanged" as const };
};

const applyIdentifyTraits = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  contactId: string,
  traits: Readonly<Record<string, JsonValue>>,
  userId: string | undefined,
  source: NonNullable<IdentifyContactInput["source"]>
) =>
  Effect.gen(function* upsertTraits() {
    const changedFields: {
      readonly key: string;
      readonly value: ContactFieldValue | null;
    }[] = [];

    if (Object.keys(traits).length === 0 && userId === undefined) {
      return changedFields;
    }

    const localeMutation = extractLocaleTrait(traits);

    if (localeMutation.kind === "set") {
      yield* db
        .update(contacts)
        .set({
          locale: localeMutation.value,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(contacts.organizationId, organization),
            eq(contacts.id, contactId),
            sql`${contacts.locale} is distinct from ${localeMutation.value}`
          )
        )
        .pipe(Effect.orDie);
    }

    const openPixelMutation = extractBooleanTrait(traits, [
      "open_pixel_allowed",
      "openpixelallowed",
    ]);

    const clickProfilingMutation = extractBooleanTrait(traits, [
      "click_profiling_allowed",
      "clickprofilingallowed",
    ]);

    if (
      openPixelMutation.kind === "set" ||
      clickProfilingMutation.kind === "set"
    ) {
      const [before] = yield* db
        .select({
          clickProfilingAllowed: contacts.clickProfilingAllowed,
          openPixelAllowed: contacts.openPixelAllowed,
        })
        .from(contacts)
        .where(
          and(
            eq(contacts.organizationId, organization),
            eq(contacts.id, contactId)
          )
        )
        .for("no key update")
        .pipe(Effect.orDie);

      if (before !== undefined) {
        const nextOpen =
          openPixelMutation.kind === "set"
            ? openPixelMutation.value
            : before.openPixelAllowed;

        const nextClick =
          clickProfilingMutation.kind === "set"
            ? clickProfilingMutation.value
            : before.clickProfilingAllowed;

        if (
          nextOpen !== before.openPixelAllowed ||
          nextClick !== before.clickProfilingAllowed
        ) {
          yield* db
            .update(contacts)
            .set({
              clickProfilingAllowed: nextClick,
              openPixelAllowed: nextOpen,
              updatedAt: sql`now()`,
            })
            .where(
              and(
                eq(contacts.organizationId, organization),
                eq(contacts.id, contactId)
              )
            )
            .pipe(Effect.orDie);

          yield* db
            .insert(contactConsentEvents)
            .values({
              action: "tracking_consent_updated",
              contactId,
              ipAddress: null,
              listId: null,
              metadata: {
                clickProfilingAllowed: nextClick,
                openPixelAllowed: nextOpen,
                previousClickProfilingAllowed: before.clickProfilingAllowed,
                previousOpenPixelAllowed: before.openPixelAllowed,
              },
              organizationId: organization,
              source,
              userAgent: null,
            })
            .pipe(Effect.orDie);
        }
      }
    }

    const definedFields = yield* db
      .select({
        id: contactFields.id,
        key: contactFields.key,
        type: contactFields.type,
      })
      .from(contactFields)
      .where(eq(contactFields.organizationId, organization))
      .orderBy(asc(contactFields.id))
      .for("key share")
      .pipe(Effect.orDie);

    const { toDeleteById, toUpsertById } = resolveTraitMutations(
      definedFields,
      traits,
      userId
    );

    const deleteIds = [...toDeleteById.keys()].toSorted();

    if (deleteIds.length > 0) {
      const deleted = yield* db
        .delete(contactFieldValues)
        .where(
          and(
            eq(contactFieldValues.organizationId, organization),
            eq(contactFieldValues.contactId, contactId),
            inArray(contactFieldValues.fieldId, deleteIds)
          )
        )
        .returning({ fieldId: contactFieldValues.fieldId })
        .pipe(Effect.orDie);

      for (const row of deleted) {
        const key = toDeleteById.get(row.fieldId);

        if (key !== undefined) {
          changedFields.push({ key, value: null });
        }
      }
    }

    const upsertList = [...toUpsertById.values()].toSorted((a, b) =>
      a.fieldId < b.fieldId ? -1 : 1
    );

    if (upsertList.length > 0) {
      const upserted = yield* db
        .insert(contactFieldValues)
        .values(
          upsertList.map((entry) =>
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
          target: [contactFieldValues.contactId, contactFieldValues.fieldId],
        })
        .returning({ fieldId: contactFieldValues.fieldId })
        .pipe(Effect.orDie);

      for (const row of upserted) {
        const entry = toUpsertById.get(row.fieldId);

        if (entry !== undefined) {
          changedFields.push({
            key: entry.key,
            value: entry.typed.value,
          });
        }
      }
    }

    if (changedFields.length > 0) {
      yield* db
        .update(contacts)
        .set({ updatedAt: sql`now()` })
        .where(
          and(
            eq(contacts.organizationId, organization),
            eq(contacts.id, contactId)
          )
        )
        .pipe(Effect.orDie);
    }

    return changedFields;
  });

const resolveSubscriptionConsentValues = (
  doubleOptIn: boolean,
  consent?: {
    readonly consentExpiresAt?: DateTime.Utc | null | undefined;
    readonly legalBasis?: ConsentLegalBasis | undefined;
  }
) => {
  if (doubleOptIn) {
    return { consentExpiresAt: null, legalBasis: "express" as const };
  }

  return {
    consentExpiresAt:
      consent?.consentExpiresAt === undefined ||
      consent.consentExpiresAt === null
        ? null
        : DateTime.toDateUtc(consent.consentExpiresAt),
    legalBasis: consent?.legalBasis ?? "express",
  };
};

const isContactSuppressed = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  orgKey: Uint8Array,
  email: string
) =>
  Effect.gen(function* checkSuppressed() {
    const emailHash = computeSuppressionEmailHash(orgKey, email);

    const [suppressed] = yield* db
      .select({ id: suppressions.id })
      .from(suppressions)
      .where(
        and(
          eq(suppressions.organizationId, organization),
          sql`(lower(${suppressions.email}) = lower(${email}) or ${suppressions.emailHash} = ${emailHash})`
        )
      )
      .pipe(Effect.orDie);

    return suppressed !== undefined;
  });

const insertIdentifiedSubscription = (params: {
  readonly consent:
    | {
        readonly consentExpiresAt?: DateTime.Utc | null | undefined;
        readonly legalBasis?: ConsentLegalBasis | undefined;
      }
    | undefined;
  readonly consentManagerRef: IdentifyContactInput["consentManagerRef"];
  readonly contactId: string;
  readonly db: EffectPgDatabase;
  readonly doubleOptIn: boolean;
  readonly listId: ListId;
  readonly organization: OrganizationId;
  readonly random: SecureRandom.SecureRandom["Service"];
  readonly source: NonNullable<IdentifyContactInput["source"]>;
}) =>
  Effect.gen(function* insertOneIdentifiedSubscription() {
    const consentValues = resolveSubscriptionConsentValues(
      params.doubleOptIn,
      params.consent
    );

    const subscriptionId = yield* Effect.provideService(
      newSubscriptionId,
      SecureRandom.SecureRandom,
      params.random
    );

    // WARNING: ON CONFLICT DO NOTHING preserves any existing `unsubscribed`, `pending`, or `subscribed` Subscription so `/identify` never re-subscribes unsubscribed Contacts.
    const [insertedSub] = yield* params.db
      .insert(subscriptions)
      .values({
        consentExpiresAt: consentValues.consentExpiresAt,
        consentSource: params.doubleOptIn ? null : params.source,
        consentedAt: params.doubleOptIn ? null : sql`now()`,
        contactId: params.contactId,
        id: subscriptionId,
        legalBasis: consentValues.legalBasis,
        listId: params.listId,
        organizationId: params.organization,
        status: params.doubleOptIn ? "pending" : "subscribed",
      })
      .onConflictDoNothing({
        target: [subscriptions.listId, subscriptions.contactId],
      })
      .returning({
        isActive: sql<boolean>`(${subscriptions.consentExpiresAt} is null or ${subscriptions.consentExpiresAt} > now())`,
        listId: subscriptions.listId,
      })
      .pipe(Effect.orDie);

    if (insertedSub === undefined) {
      return null;
    }

    yield* params.db
      .insert(contactConsentEvents)
      .values({
        action: "subscribed",
        consentManagerId: params.consentManagerRef?.consentManagerId ?? null,
        contactId: params.contactId,
        externalRef: params.consentManagerRef?.externalRef ?? null,
        ipAddress: null,
        listId: params.listId,
        organizationId: params.organization,
        source: params.source,
        userAgent: null,
      })
      .pipe(Effect.orDie);

    return insertedSub;
  });

const subscribeIdentifiedContact = (
  db: EffectPgDatabase,
  random: SecureRandom.SecureRandom["Service"],
  organization: OrganizationId,
  orgKey: Uint8Array,
  contact: {
    readonly email: string;
    readonly id: string;
    readonly optedOutAt: Date | null;
  },
  listById: ReadonlyMap<string, { readonly doubleOptIn: boolean }>,
  uniqueListIds: readonly ListId[],
  source: NonNullable<IdentifyContactInput["source"]>,
  onPending: IdentifyContactInput["onPending"],
  consentManagerRef: IdentifyContactInput["consentManagerRef"] = null,
  consent?: {
    readonly consentExpiresAt?: DateTime.Utc | null | undefined;
    readonly legalBasis?: ConsentLegalBasis | undefined;
  }
) =>
  Effect.gen(function* subscribeToLists() {
    const joinedListIds: ListId[] = [];

    const recordCmRefLink =
      consentManagerRef === null
        ? Effect.void
        : Effect.gen(function* linkConsentManagerRefOnce() {
            const [existingLink] = yield* db
              .select({ id: contactConsentEvents.id })
              .from(contactConsentEvents)
              .where(
                and(
                  eq(contactConsentEvents.organizationId, organization),
                  eq(contactConsentEvents.contactId, contact.id),
                  eq(
                    contactConsentEvents.consentManagerId,
                    consentManagerRef.consentManagerId
                  ),
                  eq(
                    contactConsentEvents.externalRef,
                    consentManagerRef.externalRef
                  )
                )
              )
              .limit(1)
              .pipe(Effect.orDie);

            if (existingLink !== undefined) {
              return;
            }

            yield* db
              .insert(contactConsentEvents)
              .values({
                action: "consent_manager_linked",
                consentManagerId: consentManagerRef.consentManagerId,
                contactId: contact.id,
                externalRef: consentManagerRef.externalRef,
                ipAddress: null,
                listId: null,
                organizationId: organization,
                source,
                userAgent: null,
              })
              .pipe(Effect.orDie);
          });

    if (
      contact.optedOutAt !== null ||
      (yield* isContactSuppressed(db, organization, orgKey, contact.email))
    ) {
      yield* recordCmRefLink;

      return joinedListIds;
    }

    if (uniqueListIds.length === 0) {
      yield* recordCmRefLink;

      return joinedListIds;
    }

    const pending: PendingSubscription[] = [];
    let recordedConsentManagerRef = false;

    for (const listId of uniqueListIds) {
      const doubleOptIn = listById.get(listId)?.doubleOptIn ?? false;

      const insertedSub = yield* insertIdentifiedSubscription({
        consent,
        consentManagerRef,
        contactId: contact.id,
        db,
        doubleOptIn,
        listId,
        organization,
        random,
        source,
      });

      if (insertedSub === null) {
        continue;
      }

      if (consentManagerRef !== null) {
        recordedConsentManagerRef = true;
      }

      if (doubleOptIn) {
        pending.push({
          contactId: ContactIdSchema.make(contact.id),
          listId,
        });
      } else if (insertedSub.isActive) {
        joinedListIds.push(listId);
      }
    }

    if (!recordedConsentManagerRef) {
      yield* recordCmRefLink;
    }

    if (pending.length > 0) {
      yield* onPending(pending);
    }

    return joinedListIds;
  });

/**
 * Executes a Segment-compatible `/identify` upsert inside one transaction:
 * resolves or creates the Contact, upserts matching custom fields (never
 * failing on extra Segment traits), and subscribes to `listIds` without ever
 * lifting an Opt-out, re-subscribing an unsubscribed Contact, or subscribing
 * a Suppressed address.
 */
export const executeIdentifyContact = (
  db: EffectPgDatabase,
  random: SecureRandom.SecureRandom["Service"],
  organization: OrganizationId,
  orgKey: Uint8Array,
  input: IdentifyContactInput,
  loadContact: (
    organization: OrganizationId,
    id: string
  ) => Effect.Effect<IdentifyContactOutcome["contact"], ContactNotFound>
) => {
  const uniqueListIds = [...new Set<ListId>(input.listIds)].toSorted();
  const source = input.source ?? "api";

  return db
    .transaction(() =>
      Effect.gen(function* identifyInsideTransaction() {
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
                .orderBy(asc(lists.id))
                .for("key share")
                .pipe(Effect.orDie);

        if (chosenLists.length !== uniqueListIds.length) {
          return yield* new ListNotFound();
        }

        const resolved = yield* resolveOrCreateIdentifiedContact(
          db,
          random,
          organization,
          orgKey,
          input
        );

        if (resolved === undefined) {
          return yield* new ContactNotFound();
        }

        const resolvedContact = resolved.contact;

        const changedFields = yield* applyIdentifyTraits(
          db,
          organization,
          resolvedContact.id,
          input.traits,
          input.userId,
          source
        );

        const listById = new Map(chosenLists.map((list) => [list.id, list]));

        const joinedListIds = yield* subscribeIdentifiedContact(
          db,
          random,
          organization,
          orgKey,
          resolvedContact,
          listById,
          uniqueListIds,
          source,
          input.onPending,
          input.consentManagerRef ?? null,
          {
            consentExpiresAt: input.consentExpiresAt,
            legalBasis: input.legalBasis,
          }
        );

        const hydrated = yield* loadContact(organization, resolvedContact.id);

        return {
          changedFields,
          contact: hydrated,
          created: resolved.created,
          joinedListIds,
        } satisfies IdentifyContactOutcome;
      })
    )
    .pipe(Effect.catchTag("SqlError", Effect.die));
};
