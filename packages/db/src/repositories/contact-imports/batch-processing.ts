import { currentOrganizationId } from "@repo/core";
import type {
  ContactImports,
  ImportEmailEvaluationOutcome,
  PendingSubscription,
  ProviderSuppressionReason,
} from "@repo/core";
import type {
  AddressCheckSettings,
  AddressFlag,
  ContactImportId,
  ContactImportMapping,
  ListId,
  OrganizationId,
} from "@repo/domain";
import {
  ContactIdSchema,
  ListIdSchema,
  MAX_TAGS_PER_CONTACT,
  MAX_TAGS_PER_ORGANIZATION,
  newContactId,
  newSubscriptionId,
  newTagId,
  resolveConsentExpiryInput,
} from "@repo/domain";
import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import { DateTime, Effect } from "effect";
import { SecureRandom } from "effect/crypto";

import { toContactFieldValueRow } from "../../helpers/contact-field-values.ts";
import {
  computeSuppressionEmailHash,
  getOrCreateOrganizationSuppressionHashKey,
} from "../../helpers/suppression-hash.ts";
import { upsertSuppressionsBatchDetailed } from "../../helpers/suppression-rules.ts";
import {
  contactConsentEvents,
  contactFields,
  contactImportRows,
  contactImports,
  contacts,
  contactTags,
  lists,
  organizations,
  suppressions,
  tags,
} from "../../schema.ts";
import {
  extractCandidateEmails,
  mergeBuiltInWithExistingVendorFlags,
  sameFlags,
  validateBatchRows,
} from "./row-validation.ts";
import {
  decodeAddressCheckSettings,
  decodeFieldType,
  decodeListIds,
  decodeMapping,
  decodeSourcePlatform,
  deleteStagedRowsForImports,
  EMAIL_TRIM_CHARS,
  emptyBatchOutcome,
  FIELD_UPSERT_CHUNK_SIZE,
  importColumns,
  NO_IMPORTED_LISTS,
  NO_OPTED_OUT_EMAILS,
  NO_SUPPRESSED_ENTRIES,
  normalizeStoredMapping,
  skippedBatchOutcome,
  sliceIntoChunks,
  SUBSCRIPTION_INSERT_CHUNK_SIZE,
  SUPPRESSION_INSERT_CHUNK_SIZE,
  TAG_ATTACH_CHUNK_SIZE,
} from "./shared.ts";
import type {
  ContactImportDeps,
  FieldDefinition,
  MergedImportContact,
  MergedSuppressionEntry,
  SkippedRowRecord,
} from "./shared.ts";

const CONFIRMATION_ENQUEUE_CHUNK_SIZE = 2000;

const collectLocaleUpdates = (
  existingContacts: readonly {
    readonly id: string;
    readonly locale: string | null;
    readonly lowerEmail: string;
  }[],
  mergedByLowerEmail: ReadonlyMap<string, MergedImportContact>
) => {
  const updates: { readonly id: string; readonly locale: string }[] = [];

  for (const row of existingContacts) {
    const entry = mergedByLowerEmail.get(row.lowerEmail);

    if (
      entry?.locale !== undefined &&
      entry.locale !== null &&
      entry.locale !== row.locale
    ) {
      updates.push({ id: row.id, locale: entry.locale });
    }
  }

  return updates;
};

const applyContactLocaleUpdates = (
  db: ContactImportDeps["db"],
  organization: OrganizationId,
  updates: readonly { readonly id: string; readonly locale: string }[]
) =>
  Effect.gen(function* updateContactLocales() {
    if (updates.length === 0) {
      return;
    }

    const ids = updates.map((item) => item.id);
    const locales = updates.map((item) => item.locale);

    yield* db
      .execute(sql`
        update contacts as c
        set locale = v.locale,
            updated_at = now()
        from unnest(
          ${sql.param(ids)}::text[],
          ${sql.param(locales)}::text[]
        ) as v(id, locale)
        where c.organization_id = ${organization}
          and c.id = v.id
          and c.locale is distinct from v.locale
      `)
      .pipe(Effect.orDie);
  });

const resolveImportedTrackingConsent = (
  existing: boolean | null,
  incoming: boolean | null | undefined
) => {
  if (existing === false) {
    return false;
  }

  return incoming === undefined ? existing : incoming;
};

const collectTrackingConsentUpdates = (
  existingContacts: readonly {
    readonly clickProfilingAllowed: boolean | null;
    readonly id: string;
    readonly lowerEmail: string;
    readonly openPixelAllowed: boolean | null;
  }[],
  mergedByLowerEmail: ReadonlyMap<string, MergedImportContact>
) => {
  const updates: {
    readonly clickProfilingAllowed: boolean | null;
    readonly id: string;
    readonly openPixelAllowed: boolean | null;
    readonly previousClickProfilingAllowed: boolean | null;
    readonly previousOpenPixelAllowed: boolean | null;
  }[] = [];

  for (const row of existingContacts) {
    const entry = mergedByLowerEmail.get(row.lowerEmail);

    if (entry === undefined) {
      continue;
    }

    const nextOpen = resolveImportedTrackingConsent(
      row.openPixelAllowed,
      entry.openPixelAllowed
    );

    const nextClick = resolveImportedTrackingConsent(
      row.clickProfilingAllowed,
      entry.clickProfilingAllowed
    );

    if (
      nextOpen !== row.openPixelAllowed ||
      nextClick !== row.clickProfilingAllowed
    ) {
      updates.push({
        clickProfilingAllowed: nextClick,
        id: row.id,
        openPixelAllowed: nextOpen,
        previousClickProfilingAllowed: row.clickProfilingAllowed,
        previousOpenPixelAllowed: row.openPixelAllowed,
      });
    }
  }

  return updates;
};

const applyContactTrackingConsentUpdates = (
  db: ContactImportDeps["db"],
  organization: OrganizationId,
  updates: readonly {
    readonly clickProfilingAllowed: boolean | null;
    readonly id: string;
    readonly openPixelAllowed: boolean | null;
    readonly previousClickProfilingAllowed: boolean | null;
    readonly previousOpenPixelAllowed: boolean | null;
  }[]
) =>
  Effect.gen(function* updateContactTrackingConsent() {
    if (updates.length === 0) {
      return;
    }

    const ids = updates.map((item) => item.id);
    const openValues = updates.map((item) => item.openPixelAllowed);
    const clickValues = updates.map((item) => item.clickProfilingAllowed);

    const metadataValues = updates.map((item) =>
      JSON.stringify({
        clickProfilingAllowed: item.clickProfilingAllowed,
        openPixelAllowed: item.openPixelAllowed,
        previousClickProfilingAllowed: item.previousClickProfilingAllowed,
        previousOpenPixelAllowed: item.previousOpenPixelAllowed,
      })
    );

    yield* db
      .execute(sql`
        update contacts as c
        set open_pixel_allowed = v.open_pixel_allowed,
            click_profiling_allowed = v.click_profiling_allowed,
            updated_at = now()
        from unnest(
          ${sql.param(ids)}::text[],
          ${sql.param(openValues)}::boolean[],
          ${sql.param(clickValues)}::boolean[]
        ) as v(id, open_pixel_allowed, click_profiling_allowed)
        where c.organization_id = ${organization}
          and c.id = v.id
          and (
            c.open_pixel_allowed is distinct from v.open_pixel_allowed
            or c.click_profiling_allowed is distinct from v.click_profiling_allowed
          )
      `)
      .pipe(Effect.orDie);

    yield* db
      .execute(sql`
        insert into contact_consent_events (
          organization_id,
          contact_id,
          list_id,
          action,
          source,
          ip_address,
          user_agent,
          metadata
        )
        select
          ${organization},
          v.id,
          null,
          'tracking_consent_updated',
          'import',
          null,
          null,
          v.metadata::jsonb
        from unnest(
          ${sql.param(ids)}::text[],
          ${sql.param(metadataValues)}::text[]
        ) as v(id, metadata)
      `)
      .pipe(Effect.orDie);
  });

const insertTrackingEventsForNewContacts = (
  db: ContactImportDeps["db"],
  organization: OrganizationId,
  inserted: readonly { readonly id: string; readonly lowerEmail: string }[],
  mergedByLowerEmail: ReadonlyMap<string, MergedImportContact>
) =>
  Effect.gen(function* insertImportedTrackingEvents() {
    const events = inserted.flatMap((row) => {
      const entry = mergedByLowerEmail.get(row.lowerEmail);

      if (
        entry === undefined ||
        (entry.openPixelAllowed !== true &&
          entry.openPixelAllowed !== false &&
          entry.clickProfilingAllowed !== true &&
          entry.clickProfilingAllowed !== false)
      ) {
        return [];
      }

      return [
        {
          id: row.id,
          metadata: JSON.stringify({
            clickProfilingAllowed: entry.clickProfilingAllowed ?? null,
            openPixelAllowed: entry.openPixelAllowed ?? null,
            previousClickProfilingAllowed: null,
            previousOpenPixelAllowed: null,
          }),
        },
      ];
    });

    if (events.length === 0) {
      return;
    }

    const eventIds = events.map((item) => item.id);
    const eventMetadata = events.map((item) => item.metadata);

    yield* db
      .execute(sql`
        insert into contact_consent_events (
          organization_id,
          contact_id,
          list_id,
          action,
          source,
          ip_address,
          user_agent,
          metadata
        )
        select
          ${organization},
          v.id,
          null,
          'tracking_consent_updated',
          'import',
          null,
          null,
          v.metadata::jsonb
        from unnest(
          ${sql.param(eventIds)}::text[],
          ${sql.param(eventMetadata)}::text[]
        ) as v(id, metadata)
      `)
      .pipe(Effect.orDie);
  });

const buildConsentByContactId = (
  mergedByLowerEmail: ReadonlyMap<
    string,
    {
      readonly consentExpiresAt?: DateTime.Utc | null | undefined;
      readonly disposition: string;
      readonly legalBasis?:
        | "express"
        | "implied_inquiry"
        | "implied_purchase"
        | "legitimate_interest"
        | null
        | undefined;
      readonly lowerEmail: string;
    }
  >,
  contactByLowerEmail: ReadonlyMap<
    string,
    { readonly id: string; optedOut: boolean }
  >,
  suppressionsByLowerEmail: ReadonlyMap<string, unknown>,
  now: DateTime.Utc
) => {
  const consentByContactId = new Map<
    string,
    {
      readonly consentExpiresAt: string | null;
      readonly hasExplicitBasis: boolean;
      readonly hasExplicitExpiry: boolean;
      readonly legalBasis: string;
    }
  >();

  for (const entry of mergedByLowerEmail.values()) {
    if (
      entry.disposition !== "subscribed" ||
      suppressionsByLowerEmail.has(entry.lowerEmail)
    ) {
      continue;
    }

    const resolvedContact = contactByLowerEmail.get(entry.lowerEmail);

    if (resolvedContact === undefined || resolvedContact.optedOut) {
      continue;
    }

    const hasExplicitBasis =
      entry.legalBasis !== undefined && entry.legalBasis !== null;

    const hasExplicitExpiry =
      entry.consentExpiresAt !== undefined && entry.consentExpiresAt !== null;

    const resolvedConsent = resolveConsentExpiryInput(
      entry.legalBasis ?? "express",
      entry.consentExpiresAt,
      now
    );

    if (!resolvedConsent.ok) {
      continue;
    }

    consentByContactId.set(resolvedContact.id, {
      consentExpiresAt:
        resolvedConsent.consentExpiresAt === null
          ? null
          : DateTime.formatIso(resolvedConsent.consentExpiresAt),
      hasExplicitBasis,
      hasExplicitExpiry,
      legalBasis: resolvedConsent.legalBasis,
    });
  }

  return consentByContactId;
};

export const makeBatchProcessingMethods = ({
  cipher,
  db,
  random,
}: ContactImportDeps) => {
  const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

  const resolveBatchContacts = (
    organization: OrganizationId,
    orgKey: Uint8Array,
    mergedByLowerEmail: ReadonlyMap<string, MergedImportContact>
  ) =>
    Effect.gen(function* upsertContacts() {
      const lowerEmails = [...mergedByLowerEmail.keys()];

      const existingContacts = yield* db
        .select({
          addressFlags: contacts.addressFlags,
          addressVerificationStatus: contacts.addressVerificationStatus,
          addressVerifiedAt: contacts.addressVerifiedAt,
          clickProfilingAllowed: contacts.clickProfilingAllowed,
          id: contacts.id,
          locale: contacts.locale,
          lowerEmail: sql<string>`lower(${contacts.email})`,
          openPixelAllowed: contacts.openPixelAllowed,
          optedOutAt: contacts.optedOutAt,
        })
        .from(contacts)
        .where(
          and(
            eq(contacts.organizationId, organization),
            inArray(sql`lower(${contacts.email})`, lowerEmails)
          )
        )
        .orderBy(asc(contacts.id))
        .for("no key update")
        .pipe(Effect.orDie);

      const existingIdsByFlagKey = new Map<
        string,
        { readonly flags: readonly AddressFlag[]; readonly ids: string[] }
      >();

      const verificationUpdates: {
        readonly flags: readonly AddressFlag[];
        readonly id: string;
        readonly status: string;
        readonly verifiedAt: Date;
      }[] = [];

      const localeUpdates = collectLocaleUpdates(
        existingContacts,
        mergedByLowerEmail
      );

      const trackingUpdates = collectTrackingConsentUpdates(
        existingContacts,
        mergedByLowerEmail
      );

      for (const row of existingContacts) {
        const entry = mergedByLowerEmail.get(row.lowerEmail);

        if (entry === undefined) {
          continue;
        }

        if (entry.verification !== undefined) {
          const nextVerifiedAt = DateTime.toDateUtc(
            entry.verification.verifiedAt
          );

          const verificationChanged =
            row.addressVerificationStatus !== entry.verification.status ||
            row.addressVerifiedAt?.getTime() !== nextVerifiedAt.getTime();

          if (
            verificationChanged ||
            !sameFlags(row.addressFlags, entry.addressFlags)
          ) {
            verificationUpdates.push({
              flags: entry.addressFlags,
              id: row.id,
              status: entry.verification.status,
              verifiedAt: nextVerifiedAt,
            });
          }

          continue;
        }

        if (!entry.hasAddressCheck) {
          continue;
        }

        const mergedFlags = mergeBuiltInWithExistingVendorFlags(
          entry.addressFlags,
          row.addressFlags
        );

        if (!sameFlags(row.addressFlags, mergedFlags)) {
          const key = mergedFlags.join(",");
          const group = existingIdsByFlagKey.get(key);

          if (group === undefined) {
            existingIdsByFlagKey.set(key, {
              flags: mergedFlags,
              ids: [row.id],
            });
          } else {
            group.ids.push(row.id);
          }
        }
      }

      for (const group of existingIdsByFlagKey.values()) {
        yield* db
          .update(contacts)
          .set({
            addressFlags: [...group.flags],
            updatedAt: sql`now()`,
          })
          .where(
            and(
              eq(contacts.organizationId, organization),
              inArray(contacts.id, group.ids),
              sql`${contacts.addressFlags} is distinct from ${sql.param([...group.flags])}::text[]`
            )
          )
          .pipe(Effect.orDie);
      }

      if (verificationUpdates.length > 0) {
        const ids = verificationUpdates.map((item) => item.id);

        const flagsJson = verificationUpdates.map((item) =>
          JSON.stringify(item.flags)
        );

        const statuses = verificationUpdates.map((item) => item.status);

        const verifiedAts = verificationUpdates.map((item) =>
          item.verifiedAt.toISOString()
        );

        yield* db
          .execute(sql`
            update contacts as c
            set address_flags = v.flags,
                address_verification_status = v.status,
                address_verified_at = v.verified_at,
                updated_at = now()
            from (
              select
                u.id,
                array(select jsonb_array_elements_text(u.flags_json)) as flags,
                u.status,
                u.verified_at
              from unnest(
                ${sql.param(ids)}::text[],
                ${sql.param(flagsJson)}::jsonb[],
                ${sql.param(statuses)}::text[],
                ${sql.param(verifiedAts)}::timestamptz[]
              ) as u(id, flags_json, status, verified_at)
            ) as v
            where c.organization_id = ${organization}
              and c.id = v.id
              and (
                c.address_flags is distinct from v.flags
                or c.address_verification_status is distinct from v.status
                or c.address_verified_at is distinct from v.verified_at
              )
          `)
          .pipe(Effect.orDie);
      }

      yield* applyContactLocaleUpdates(db, organization, localeUpdates);
      yield* applyContactTrackingConsentUpdates(
        db,
        organization,
        trackingUpdates
      );

      const contactByLowerEmail = new Map<
        string,
        { readonly id: string; optedOut: boolean }
      >(
        existingContacts.map((row) => [
          row.lowerEmail,
          { id: row.id, optedOut: row.optedOutAt !== null },
        ])
      );

      const toInsert = [...mergedByLowerEmail.values()]
        .filter((entry) => !contactByLowerEmail.has(entry.lowerEmail))
        .toSorted((a, b) => {
          if (a.lowerEmail < b.lowerEmail) {
            return -1;
          }

          if (a.lowerEmail > b.lowerEmail) {
            return 1;
          }

          return 0;
        });

      if (toInsert.length === 0) {
        return { batchCreated: 0, contactByLowerEmail };
      }

      const newIds = yield* Effect.all(
        toInsert.map(() => withRandom(newContactId))
      );

      const insertEmails = toInsert.map((entry) => entry.email);

      const insertEmailHashes = toInsert.map((entry) =>
        computeSuppressionEmailHash(orgKey, entry.email)
      );

      const insertLocales = toInsert.map((entry) => entry.locale ?? null);

      const insertOpenPixelAllowed = toInsert.map(
        (entry) => entry.openPixelAllowed ?? null
      );

      const insertClickProfilingAllowed = toInsert.map(
        (entry) => entry.clickProfilingAllowed ?? null
      );

      const insertFlagsJson = toInsert.map((entry) =>
        JSON.stringify(entry.addressFlags)
      );

      const insertStatuses = toInsert.map(
        (entry) => entry.verification?.status ?? null
      );

      const insertVerifiedAts = toInsert.map((entry) =>
        entry.verification === undefined
          ? null
          : DateTime.formatIso(entry.verification.verifiedAt)
      );

      const { rows: inserted } = yield* db
        .execute<{ readonly id: string; readonly lowerEmail: string }>(sql`
          insert into contacts (
            id,
            organization_id,
            email,
            email_hash,
            locale,
            open_pixel_allowed,
            click_profiling_allowed,
            address_flags,
            address_verification_status,
            address_verified_at
          )
          select
            u.id,
            ${organization},
            u.email,
            u.email_hash,
            u.locale,
            u.open_pixel_allowed,
            u.click_profiling_allowed,
            array(select jsonb_array_elements_text(u.flags_json)),
            u.status,
            u.verified_at
          from unnest(
            ${sql.param(newIds)}::text[],
            ${sql.param(insertEmails)}::text[],
            ${sql.param(insertEmailHashes)}::text[],
            ${sql.param(insertLocales)}::text[],
            ${sql.param(insertOpenPixelAllowed)}::boolean[],
            ${sql.param(insertClickProfilingAllowed)}::boolean[],
            ${sql.param(insertFlagsJson)}::jsonb[],
            ${sql.param(insertStatuses)}::text[],
            ${sql.param(insertVerifiedAts)}::timestamptz[]
          ) as u(id, email, email_hash, locale, open_pixel_allowed, click_profiling_allowed, flags_json, status, verified_at)
          on conflict do nothing
          returning id, lower(email) as "lowerEmail"
        `)
        .pipe(Effect.orDie);

      yield* insertTrackingEventsForNewContacts(
        db,
        organization,
        inserted,
        mergedByLowerEmail
      );

      for (const row of inserted) {
        contactByLowerEmail.set(row.lowerEmail, {
          id: row.id,
          optedOut: false,
        });
      }

      if (inserted.length < toInsert.length) {
        const missingLowerEmails: string[] = [];

        for (const entry of toInsert) {
          if (!contactByLowerEmail.has(entry.lowerEmail)) {
            missingLowerEmails.push(entry.lowerEmail);
          }
        }

        if (missingLowerEmails.length > 0) {
          const raced = yield* db
            .select({
              id: contacts.id,
              lowerEmail: sql<string>`lower(${contacts.email})`,
              optedOutAt: contacts.optedOutAt,
            })
            .from(contacts)
            .where(
              and(
                eq(contacts.organizationId, organization),
                inArray(sql`lower(${contacts.email})`, missingLowerEmails)
              )
            )
            .orderBy(asc(contacts.id))
            .for("key share")
            .pipe(Effect.orDie);

          for (const row of raced) {
            contactByLowerEmail.set(row.lowerEmail, {
              id: row.id,
              optedOut: row.optedOutAt !== null,
            });
          }
        }
      }

      return { batchCreated: inserted.length, contactByLowerEmail };
    });

  const upsertBatchFieldValues = (
    organization: OrganizationId,
    mergedByLowerEmail: ReadonlyMap<string, MergedImportContact>,
    contactByLowerEmail: ReadonlyMap<
      string,
      { readonly id: string; optedOut: boolean }
    >,
    fieldDefinitionsByKey: ReadonlyMap<string, FieldDefinition>
  ) =>
    Effect.gen(function* upsertFields() {
      const fieldValuesToUpsert: {
        readonly contactId: string;
        readonly fieldId: string;
        readonly organizationId: OrganizationId;
        readonly valueBoolean: boolean | null;
        readonly valueDate: string | null;
        readonly valueNumber: number | null;
        readonly valueText: string | null;
      }[] = [];

      for (const entry of mergedByLowerEmail.values()) {
        const resolved = contactByLowerEmail.get(entry.lowerEmail);

        if (resolved === undefined || entry.fields.size === 0) {
          continue;
        }

        for (const [key, typed] of entry.fields) {
          const definition = fieldDefinitionsByKey.get(key);

          if (definition === undefined) {
            continue;
          }

          fieldValuesToUpsert.push(
            toContactFieldValueRow(
              organization,
              resolved.id,
              definition.id,
              typed
            )
          );
        }
      }

      fieldValuesToUpsert.sort((a, b) => {
        if (a.contactId !== b.contactId) {
          return a.contactId < b.contactId ? -1 : 1;
        }

        if (a.fieldId !== b.fieldId) {
          return a.fieldId < b.fieldId ? -1 : 1;
        }

        return 0;
      });

      for (const chunk of sliceIntoChunks(
        fieldValuesToUpsert,
        FIELD_UPSERT_CHUNK_SIZE
      )) {
        const contactIds = chunk.map((row) => row.contactId);
        const fieldIds = chunk.map((row) => row.fieldId);
        const textValues = chunk.map((row) => row.valueText);

        const numberValues = chunk.map((row) =>
          row.valueNumber === null ? null : String(row.valueNumber)
        );

        const dateValues = chunk.map((row) => row.valueDate);

        const booleanValues = chunk.map((row) =>
          row.valueBoolean === null ? null : String(row.valueBoolean)
        );

        yield* db
          .execute(sql`
            insert into contact_field_values (
              organization_id,
              contact_id,
              field_id,
              value_text,
              value_number,
              value_date,
              value_boolean
            )
            select
              ${organization},
              u.contact_id,
              u.field_id,
              u.value_text,
              u.value_number,
              u.value_date,
              u.value_boolean
            from unnest(
              ${sql.param(contactIds)}::text[],
              ${sql.param(fieldIds)}::text[],
              ${sql.param(textValues)}::text[],
              ${sql.param(numberValues)}::double precision[],
              ${sql.param(dateValues)}::date[],
              ${sql.param(booleanValues)}::boolean[]
            ) as u(contact_id, field_id, value_text, value_number, value_date, value_boolean)
            on conflict (contact_id, field_id) do update
              set value_text = excluded.value_text,
                  value_number = excluded.value_number,
                  value_date = excluded.value_date,
                  value_boolean = excluded.value_boolean,
                  updated_at = now()
              where contact_field_values.value_text is distinct from excluded.value_text
                 or contact_field_values.value_number is distinct from excluded.value_number
                 or contact_field_values.value_date is distinct from excluded.value_date
                 or contact_field_values.value_boolean is distinct from excluded.value_boolean
          `)
          .pipe(Effect.orDie);
      }
    });

  const insertBatchSuppressions = (
    organization: OrganizationId,
    orgKey: Uint8Array,
    suppressionsByLowerEmail: ReadonlyMap<string, MergedSuppressionEntry>
  ) =>
    Effect.gen(function* insertSuppressions() {
      if (suppressionsByLowerEmail.size === 0) {
        return {
          count: 0,
          entries: NO_SUPPRESSED_ENTRIES,
        };
      }

      const entries = [...suppressionsByLowerEmail.values()].toSorted(
        (left, right) => {
          if (left.lowerEmail < right.lowerEmail) {
            return -1;
          }

          if (left.lowerEmail > right.lowerEmail) {
            return 1;
          }

          return 0;
        }
      );

      let insertedCount = 0;

      const syncedEntries: {
        readonly email: string;
        readonly reason: ProviderSuppressionReason;
      }[] = [];

      for (const chunk of sliceIntoChunks(
        entries,
        SUPPRESSION_INSERT_CHUNK_SIZE
      )) {
        const upserted = yield* upsertSuppressionsBatchDetailed(
          db,
          orgKey,
          random,
          organization,
          chunk
        ).pipe(Effect.orDie);

        insertedCount += upserted.length;

        for (const row of upserted) {
          if (row.email === "") {
            continue;
          }

          if (
            row.reason === "complaint" ||
            row.reason === "hard-bounce" ||
            row.reason === "manual"
          ) {
            syncedEntries.push({ email: row.email, reason: row.reason });
          } else if (row.reason === "unsubscribed") {
            syncedEntries.push({ email: row.email, reason: "unsubscribe" });
          }
        }
      }

      return {
        count: insertedCount,
        entries: syncedEntries,
      };
    });

  const lockOrganizationForBatchTags = (
    organization: OrganizationId,
    mayCreateBatchTags: boolean
  ) => {
    if (!mayCreateBatchTags) {
      return Effect.void;
    }

    // WARNING: preserve parent-first lock order (`organizations` -> `contact_imports` -> `contact_fields`/`lists` -> `contacts` -> `suppressions` -> `subscriptions`) so concurrent `OrganizationsLive.remove` or `ContactsLive.remove` cannot AB-BA 40P01 deadlock with a CSV import batch (F2-02).
    return db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.id, organization))
      .for("no key update")
      .pipe(Effect.asVoid, Effect.orDie);
  };

  const resolveBatchTags = (
    organization: OrganizationId,
    mergedByLowerEmail: ReadonlyMap<string, MergedImportContact>,
    organizationLocked: boolean
  ) =>
    Effect.gen(function* ensureBatchTags() {
      const neededByLower = new Map<string, string>();

      for (const contact of mergedByLowerEmail.values()) {
        for (const [lower, displayName] of contact.tags) {
          if (!neededByLower.has(lower)) {
            neededByLower.set(lower, displayName);
          }
        }
      }

      const tagIdByLowerName = new Map<string, string>();

      if (neededByLower.size === 0) {
        return tagIdByLowerName;
      }

      const existingTags = yield* db
        .select({ id: tags.id, name: tags.name })
        .from(tags)
        .where(eq(tags.organizationId, organization))
        .pipe(Effect.orDie);

      for (const row of existingTags) {
        tagIdByLowerName.set(row.name.toLowerCase(), row.id);
      }

      const hasMissing = [...neededByLower.keys()].some(
        (lower) => !tagIdByLowerName.has(lower)
      );

      if (!hasMissing || existingTags.length >= MAX_TAGS_PER_ORGANIZATION) {
        return tagIdByLowerName;
      }

      // WARNING: lock the Organization row so concurrent tag creation during imports cannot bypass MAX_TAGS_PER_ORGANIZATION.
      if (!organizationLocked) {
        yield* db
          .select({ id: organizations.id })
          .from(organizations)
          .where(eq(organizations.id, organization))
          .for("no key update")
          .pipe(Effect.orDie);
      }

      const refreshedTags = yield* db
        .select({ id: tags.id, name: tags.name })
        .from(tags)
        .where(eq(tags.organizationId, organization))
        .pipe(Effect.orDie);

      tagIdByLowerName.clear();

      for (const row of refreshedTags) {
        tagIdByLowerName.set(row.name.toLowerCase(), row.id);
      }

      const capacity = Math.max(
        0,
        MAX_TAGS_PER_ORGANIZATION - refreshedTags.length
      );

      if (capacity === 0) {
        return tagIdByLowerName;
      }

      const toCreate = [...neededByLower.entries()]
        .filter(([lower]) => !tagIdByLowerName.has(lower))
        .toSorted(([left], [right]) => {
          if (left < right) {
            return -1;
          }

          if (left > right) {
            return 1;
          }

          return 0;
        })
        .slice(0, capacity);

      if (toCreate.length === 0) {
        return tagIdByLowerName;
      }

      const tagIds = yield* Effect.all(
        toCreate.map(() => withRandom(newTagId))
      );

      const created = yield* db
        .insert(tags)
        .values(
          toCreate.map(([, displayName], index) => ({
            id: tagIds[index] ?? "",
            name: displayName,
            organizationId: organization,
          }))
        )
        .onConflictDoNothing()
        .returning({ id: tags.id, name: tags.name })
        .pipe(Effect.orDie);

      for (const row of created) {
        tagIdByLowerName.set(row.name.toLowerCase(), row.id);
      }

      return tagIdByLowerName;
    });

  const attachBatchTags = (
    organization: OrganizationId,
    mergedByLowerEmail: ReadonlyMap<string, MergedImportContact>,
    contactByLowerEmail: ReadonlyMap<
      string,
      { readonly id: string; optedOut: boolean }
    >,
    tagIdByLowerName: ReadonlyMap<string, string>
  ) =>
    Effect.gen(function* insertContactTags() {
      if (tagIdByLowerName.size === 0) {
        return 0;
      }

      const candidateContactIds: string[] = [];

      for (const entry of mergedByLowerEmail.values()) {
        if (entry.tags.size === 0) {
          continue;
        }

        const resolved = contactByLowerEmail.get(entry.lowerEmail);

        if (resolved !== undefined) {
          candidateContactIds.push(resolved.id);
        }
      }

      if (candidateContactIds.length === 0) {
        return 0;
      }

      const existingLinks = yield* db
        .select({
          contactId: contactTags.contactId,
          tagId: contactTags.tagId,
        })
        .from(contactTags)
        .where(
          and(
            eq(contactTags.organizationId, organization),
            inArray(contactTags.contactId, candidateContactIds)
          )
        )
        .pipe(Effect.orDie);

      const existingByContact = new Map<string, Set<string>>();

      for (const link of existingLinks) {
        const set = existingByContact.get(link.contactId);

        if (set === undefined) {
          existingByContact.set(link.contactId, new Set([link.tagId]));
        } else {
          set.add(link.tagId);
        }
      }

      const pairs: {
        readonly contactId: string;
        readonly organizationId: OrganizationId;
        readonly tagId: string;
      }[] = [];

      for (const entry of mergedByLowerEmail.values()) {
        if (entry.tags.size === 0) {
          continue;
        }

        const resolved = contactByLowerEmail.get(entry.lowerEmail);

        if (resolved === undefined) {
          continue;
        }

        const attachedSet = existingByContact.get(resolved.id) ?? new Set();
        let remaining = Math.max(0, MAX_TAGS_PER_CONTACT - attachedSet.size);

        for (const lowerTag of entry.tags.keys()) {
          if (remaining <= 0) {
            break;
          }

          const tagId = tagIdByLowerName.get(lowerTag);

          if (tagId === undefined || attachedSet.has(tagId)) {
            continue;
          }

          attachedSet.add(tagId);
          remaining -= 1;
          pairs.push({
            contactId: resolved.id,
            organizationId: organization,
            tagId,
          });
        }
      }

      if (pairs.length === 0) {
        return 0;
      }

      pairs.sort((left, right) => {
        if (left.contactId !== right.contactId) {
          return left.contactId < right.contactId ? -1 : 1;
        }

        if (left.tagId !== right.tagId) {
          return left.tagId < right.tagId ? -1 : 1;
        }

        return 0;
      });

      const taggedContactIds = new Set<string>();

      for (const chunk of sliceIntoChunks(pairs, TAG_ATTACH_CHUNK_SIZE)) {
        const contactIds = chunk.map((pair) => pair.contactId);
        const tagIds = chunk.map((pair) => pair.tagId);

        const { rows: inserted } = yield* db
          .execute<{ readonly contactId: string }>(sql`
            insert into contact_tags (organization_id, contact_id, tag_id)
            select
              ${organization},
              u.contact_id,
              u.tag_id
            from unnest(
              ${sql.param(contactIds)}::text[],
              ${sql.param(tagIds)}::text[]
            ) as u(contact_id, tag_id)
            on conflict (contact_id, tag_id) do nothing
            returning contact_id as "contactId"
          `)
          .pipe(Effect.orDie);

        for (const row of inserted) {
          taggedContactIds.add(row.contactId);
        }
      }

      return taggedContactIds.size;
    });

  const applyBatchOptOuts = (
    organization: OrganizationId,
    mergedByLowerEmail: ReadonlyMap<string, MergedImportContact>,
    contactByLowerEmail: Map<
      string,
      { readonly id: string; optedOut: boolean }
    >,
    optOutUnsubscribed: boolean
  ) =>
    Effect.gen(function* optOutBatchContacts() {
      const optOutIds: string[] = [];

      for (const entry of mergedByLowerEmail.values()) {
        const shouldOptOut =
          entry.disposition === "opted_out" ||
          (optOutUnsubscribed && entry.disposition === "unsubscribed");

        if (!shouldOptOut) {
          continue;
        }

        const resolved = contactByLowerEmail.get(entry.lowerEmail);

        if (resolved !== undefined && !resolved.optedOut) {
          optOutIds.push(resolved.id);
        }
      }

      if (optOutIds.length === 0) {
        return {
          count: 0,
          emails: NO_OPTED_OUT_EMAILS,
        };
      }

      optOutIds.sort();

      const updated = yield* db
        .update(contacts)
        .set({
          optedOutAt: sql`now()`,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(contacts.organizationId, organization),
            inArray(contacts.id, optOutIds),
            isNull(contacts.optedOutAt)
          )
        )
        .returning({ email: contacts.email, id: contacts.id })
        .pipe(Effect.orDie);

      if (updated.length > 0) {
        yield* db
          .insert(contactConsentEvents)
          .values(
            updated.map((row) => ({
              action: "opted_out",
              contactId: row.id,
              ipAddress: null,
              listId: null,
              organizationId: organization,
              source: "import",
              userAgent: null,
            }))
          )
          .pipe(Effect.orDie);

        const newlyOptedOutSet = new Set(updated.map((row) => row.id));

        for (const state of contactByLowerEmail.values()) {
          if (newlyOptedOutSet.has(state.id)) {
            state.optedOut = true;
          }
        }
      }

      return {
        count: updated.length,
        emails: updated.map((row) => row.email),
      };
    });

  const applyBatchUnsubscribes = (
    organization: OrganizationId,
    targetLists: readonly {
      readonly doubleOptIn: boolean;
      readonly id: string;
    }[],
    mergedByLowerEmail: ReadonlyMap<string, MergedImportContact>,
    contactByLowerEmail: ReadonlyMap<
      string,
      { readonly id: string; optedOut: boolean }
    >
  ) =>
    Effect.gen(function* upsertUnsubscribedSubscriptions() {
      if (targetLists.length === 0) {
        return 0;
      }

      const unsubContactIds: string[] = [];

      for (const entry of mergedByLowerEmail.values()) {
        if (entry.disposition !== "unsubscribed") {
          continue;
        }

        const resolved = contactByLowerEmail.get(entry.lowerEmail);

        if (resolved !== undefined) {
          unsubContactIds.push(resolved.id);
        }
      }

      if (unsubContactIds.length === 0) {
        return 0;
      }

      const pairs: { readonly contactId: string; readonly listId: string }[] =
        [];

      for (const list of targetLists) {
        for (const contactId of unsubContactIds) {
          pairs.push({ contactId, listId: list.id });
        }
      }

      pairs.sort((left, right) => {
        if (left.listId !== right.listId) {
          return left.listId < right.listId ? -1 : 1;
        }

        if (left.contactId !== right.contactId) {
          return left.contactId < right.contactId ? -1 : 1;
        }

        return 0;
      });

      const unsubscribedContacts = new Set<string>();

      for (const chunk of sliceIntoChunks(
        pairs,
        SUBSCRIPTION_INSERT_CHUNK_SIZE
      )) {
        const subIds = yield* Effect.all(
          chunk.map(() => withRandom(newSubscriptionId))
        );

        const listIds = chunk.map((pair) => pair.listId);
        const contactIds = chunk.map((pair) => pair.contactId);

        const { rows: changed } = yield* db
          .execute<{ readonly contactId: string; readonly listId: string }>(
            sql`
              insert into subscriptions (
                id,
                organization_id,
                list_id,
                contact_id,
                status,
                consent_source,
                consented_at
              )
              select
                u.id,
                ${organization},
                u.list_id,
                u.contact_id,
                'unsubscribed',
                null,
                null
              from unnest(
                ${sql.param(subIds)}::text[],
                ${sql.param(listIds)}::text[],
                ${sql.param(contactIds)}::text[]
              ) as u(id, list_id, contact_id)
              on conflict (list_id, contact_id) do update
                set status = 'unsubscribed',
                    updated_at = now()
                where subscriptions.status is distinct from 'unsubscribed'
              returning contact_id as "contactId", list_id as "listId"
            `
          )
          .pipe(Effect.orDie);

        if (changed.length > 0) {
          const changedContactIds = changed.map((row) => row.contactId);
          const changedListIds = changed.map((row) => row.listId);

          yield* db
            .execute(sql`
              insert into contact_consent_events (
                organization_id,
                contact_id,
                list_id,
                action,
                source,
                ip_address,
                user_agent
              )
              select
                ${organization},
                u.contact_id,
                u.list_id,
                'unsubscribed',
                'import',
                null,
                null
              from unnest(
                ${sql.param(changedContactIds)}::text[],
                ${sql.param(changedListIds)}::text[]
              ) as u(contact_id, list_id)
            `)
            .pipe(Effect.orDie);

          for (const row of changed) {
            unsubscribedContacts.add(row.contactId);
          }
        }
      }

      return unsubscribedContacts.size;
    });

  const resolveEligibleSubscribedContactIds = (
    organization: OrganizationId,
    orgKey: Uint8Array,
    importId: ContactImportId,
    mapping: ContactImportMapping,
    mergedByLowerEmail: ReadonlyMap<string, MergedImportContact>,
    contactByLowerEmail: ReadonlyMap<
      string,
      { readonly id: string; optedOut: boolean }
    >,
    suppressionsByLowerEmail: ReadonlyMap<string, MergedSuppressionEntry>
  ) =>
    Effect.gen(function* filterSubscribedCandidates() {
      const candidateLowerEmails: string[] = [];

      for (const entry of mergedByLowerEmail.values()) {
        if (
          entry.disposition !== "subscribed" ||
          suppressionsByLowerEmail.has(entry.lowerEmail)
        ) {
          continue;
        }

        const resolved = contactByLowerEmail.get(entry.lowerEmail);

        if (resolved !== undefined && !resolved.optedOut) {
          candidateLowerEmails.push(entry.lowerEmail);
        }
      }

      if (candidateLowerEmails.length === 0) {
        return [];
      }

      // WARNING: enforce cross-batch monotonic precedence so Contacts with any persisted suppression (including manual and GDPR-erased keyed-hash rows) are never re-subscribed or queued for confirmation emails.
      const lowerByHash = new Map<string, string>();
      const candidateHashes: string[] = [];

      for (const lowerEmail of candidateLowerEmails) {
        const hash = computeSuppressionEmailHash(orgKey, lowerEmail);
        lowerByHash.set(hash, lowerEmail);
        candidateHashes.push(hash);
      }

      const persistedSuppressions = yield* db
        .select({
          emailHash: suppressions.emailHash,
          lowerEmail: sql<string | null>`lower(${suppressions.email})`,
        })
        .from(suppressions)
        .where(
          and(
            eq(suppressions.organizationId, organization),
            or(
              inArray(sql`lower(${suppressions.email})`, candidateLowerEmails),
              inArray(suppressions.emailHash, candidateHashes)
            )
          )
        )
        .pipe(Effect.orDie);

      const suppressedLowerEmails = new Set<string>();

      for (const row of persistedSuppressions) {
        if (row.lowerEmail !== null) {
          suppressedLowerEmails.add(row.lowerEmail);
        }

        if (row.emailHash !== null) {
          const matchedLower = lowerByHash.get(row.emailHash);

          if (matchedLower !== undefined) {
            suppressedLowerEmails.add(matchedLower);
          }
        }
      }

      const { rows: priorDisqualifiedRows } = yield* db
        .execute<{ readonly lowerEmail: string }>(sql`
          select distinct lower(trim(${EMAIL_TRIM_CHARS} from (r.values ->> (${mapping.emailColumn}::int)))) as "lowerEmail"
          from contact_import_rows as r
          where r.organization_id = ${organization}
            and r.import_id = ${importId}
            and r.disposition in ('non_subscribed', 'unsubscribed', 'opted_out', 'hard_bounce', 'complaint')
            and lower(trim(${EMAIL_TRIM_CHARS} from (r.values ->> (${mapping.emailColumn}::int)))) in (${sql.join(
              candidateLowerEmails.map((email) => sql`${email}`),
              sql`, `
            )})
        `)
        .pipe(Effect.orDie);

      for (const row of priorDisqualifiedRows) {
        suppressedLowerEmails.add(row.lowerEmail);
      }

      const eligibleContactIds: string[] = [];

      for (const lowerEmail of candidateLowerEmails) {
        if (suppressedLowerEmails.has(lowerEmail)) {
          continue;
        }

        const resolved = contactByLowerEmail.get(lowerEmail);

        if (resolved !== undefined) {
          eligibleContactIds.push(resolved.id);
        }
      }

      return eligibleContactIds;
    });

  const subscribeBatchContacts = (
    organization: OrganizationId,
    orgKey: Uint8Array,
    importId: ContactImportId,
    mapping: ContactImportMapping,
    targetLists: readonly {
      readonly doubleOptIn: boolean;
      readonly id: string;
    }[],
    mergedByLowerEmail: ReadonlyMap<string, MergedImportContact>,
    contactByLowerEmail: ReadonlyMap<
      string,
      { readonly id: string; optedOut: boolean }
    >,
    suppressionsByLowerEmail: ReadonlyMap<string, MergedSuppressionEntry>
  ) =>
    Effect.gen(function* insertBatchSubscriptions() {
      const emptyPending: readonly PendingSubscription[] = [];

      if (targetLists.length === 0) {
        return { pendingCount: 0, pendingToEnqueue: emptyPending };
      }

      // WARNING: Opted-out Contacts, non-subscribed/unsubscribed/suppressed rows are never subscribed by an import; existing Subscriptions (including unsubscribed) are preserved by ON CONFLICT DO NOTHING.
      const eligibleContactIds = yield* resolveEligibleSubscribedContactIds(
        organization,
        orgKey,
        importId,
        mapping,
        mergedByLowerEmail,
        contactByLowerEmail,
        suppressionsByLowerEmail
      );

      if (eligibleContactIds.length === 0) {
        return { pendingCount: 0, pendingToEnqueue: emptyPending };
      }

      const now = yield* DateTime.now;

      const consentByContactId = buildConsentByContactId(
        mergedByLowerEmail,
        contactByLowerEmail,
        suppressionsByLowerEmail,
        now
      );

      const doubleOptInListIds = new Set<string>();

      for (const list of targetLists) {
        if (list.doubleOptIn) {
          doubleOptInListIds.add(list.id);
        }
      }

      const subscriptionPairs: {
        readonly contactId: string;
        readonly doubleOptIn: boolean;
        readonly listId: string;
      }[] = [];

      for (const list of targetLists) {
        for (const contactId of eligibleContactIds) {
          subscriptionPairs.push({
            contactId,
            doubleOptIn: list.doubleOptIn,
            listId: list.id,
          });
        }
      }

      subscriptionPairs.sort((a, b) => {
        if (a.listId !== b.listId) {
          return a.listId < b.listId ? -1 : 1;
        }

        if (a.contactId !== b.contactId) {
          return a.contactId < b.contactId ? -1 : 1;
        }

        return 0;
      });

      const pendingToEnqueue: PendingSubscription[] = [];

      for (const chunk of sliceIntoChunks(
        subscriptionPairs,
        SUBSCRIPTION_INSERT_CHUNK_SIZE
      )) {
        const subIds = yield* Effect.all(
          chunk.map(() => withRandom(newSubscriptionId))
        );

        const listIds = chunk.map((pair) => pair.listId);
        const contactIds = chunk.map((pair) => pair.contactId);

        const statuses = chunk.map((pair) =>
          pair.doubleOptIn ? "pending" : "subscribed"
        );

        const consentSources = chunk.map((pair) =>
          pair.doubleOptIn ? null : "import"
        );

        const hasConsents = chunk.map((pair) =>
          pair.doubleOptIn ? "false" : "true"
        );

        const legalBases = chunk.map((pair) => {
          if (pair.doubleOptIn) {
            return "express";
          }

          return (
            consentByContactId.get(pair.contactId)?.legalBasis ?? "express"
          );
        });

        const consentExpiries = chunk.map((pair) => {
          if (pair.doubleOptIn) {
            return null;
          }

          return (
            consentByContactId.get(pair.contactId)?.consentExpiresAt ?? null
          );
        });

        const { rows: insertedSubs } = yield* db
          .execute<{
            readonly contactId: string;
            readonly listId: string;
          }>(
            sql`
              insert into subscriptions (
                id,
                organization_id,
                list_id,
                contact_id,
                status,
                legal_basis,
                consent_expires_at,
                consent_source,
                consented_at
              )
              select
                u.id,
                ${organization},
                u.list_id,
                u.contact_id,
                u.status,
                u.legal_basis,
                u.consent_expires_at,
                u.consent_source,
                case when u.has_consent then now() else null end
              from unnest(
                ${sql.param(subIds)}::text[],
                ${sql.param(listIds)}::text[],
                ${sql.param(contactIds)}::text[],
                ${sql.param(statuses)}::text[],
                ${sql.param(legalBases)}::text[],
                ${sql.param(consentExpiries)}::timestamptz[],
                ${sql.param(consentSources)}::text[],
                ${sql.param(hasConsents)}::boolean[]
              ) as u(
                id,
                list_id,
                contact_id,
                status,
                legal_basis,
                consent_expires_at,
                consent_source,
                has_consent
              )
              on conflict (list_id, contact_id) do nothing
              returning
                contact_id as "contactId",
                list_id as "listId"
            `
          )
          .pipe(Effect.orDie);

        const insertedKeys = new Set(
          insertedSubs.map((row) => `${row.listId}:${row.contactId}`)
        );

        const upgradePairs = chunk.filter(
          (pair) =>
            !pair.doubleOptIn &&
            !insertedKeys.has(`${pair.listId}:${pair.contactId}`) &&
            consentByContactId.get(pair.contactId)?.hasExplicitBasis === true
        );

        let upgradedSubs: readonly {
          readonly contactId: string;
          readonly listId: string;
        }[] = [];

        if (upgradePairs.length > 0) {
          const upListIds = upgradePairs.map((pair) => pair.listId);
          const upContactIds = upgradePairs.map((pair) => pair.contactId);

          const upLegalBases = upgradePairs.map(
            (pair) =>
              consentByContactId.get(pair.contactId)?.legalBasis ?? "express"
          );

          const upConsentExpiries = upgradePairs.map(
            (pair) =>
              consentByContactId.get(pair.contactId)?.consentExpiresAt ?? null
          );

          const upHasExplicitExpiries = upgradePairs.map(
            (pair) =>
              consentByContactId.get(pair.contactId)?.hasExplicitExpiry ?? false
          );

          const { rows: updatedRows } = yield* db
            .execute<{
              readonly contactId: string;
              readonly listId: string;
            }>(
              sql`
                update subscriptions as s
                set legal_basis = u.legal_basis,
                    consent_expires_at = u.consent_expires_at,
                    consent_expired_recorded_at = case
                      when u.legal_basis = 'express'
                        or u.consent_expires_at is null
                        or u.consent_expires_at > now()
                      then null
                      else s.consent_expired_recorded_at
                    end,
                    consent_source = case
                      when u.legal_basis = 'express' then 'import'
                      else s.consent_source
                    end,
                    consented_at = case
                      when u.legal_basis = 'express' then now()
                      else s.consented_at
                    end,
                    updated_at = now()
                from unnest(
                  ${sql.param(upListIds)}::text[],
                  ${sql.param(upContactIds)}::text[],
                  ${sql.param(upLegalBases)}::text[],
                  ${sql.param(upConsentExpiries)}::timestamptz[],
                  ${sql.param(upHasExplicitExpiries)}::boolean[]
                ) as u(
                  list_id,
                  contact_id,
                  legal_basis,
                  consent_expires_at,
                  has_explicit_expiry
                )
                where s.organization_id = ${organization}
                  and s.list_id = u.list_id
                  and s.contact_id = u.contact_id
                  and s.status = 'subscribed'
                  and (
                    (
                      case u.legal_basis
                        when 'express' then 3
                        when 'legitimate_interest' then 2
                        when 'implied_purchase' then 1
                        else 0
                      end
                    ) > (
                      case s.legal_basis
                        when 'express' then 3
                        when 'legitimate_interest' then 2
                        when 'implied_purchase' then 1
                        else 0
                      end
                    )
                    or (
                      u.legal_basis = s.legal_basis
                      and u.legal_basis in ('implied_purchase', 'implied_inquiry')
                      and u.has_explicit_expiry = true
                      and u.consent_expires_at is not null
                      and (
                        s.consent_expires_at is null
                        or u.consent_expires_at > s.consent_expires_at
                      )
                    )
                  )
                returning
                  s.contact_id as "contactId",
                  s.list_id as "listId"
              `
            )
            .pipe(Effect.orDie);

          upgradedSubs = updatedRows;
        }

        const eventRows = [
          ...insertedSubs.map((row) => ({
            contactId: row.contactId,
            eventAction: "subscribed" as const,
            listId: row.listId,
          })),
          ...upgradedSubs
            .filter(
              (row) =>
                consentByContactId.get(row.contactId)?.legalBasis === "express"
            )
            .map((row) => ({
              contactId: row.contactId,
              eventAction: "reconfirmed" as const,
              listId: row.listId,
            })),
        ];

        if (eventRows.length > 0) {
          const eventContactIds = eventRows.map((row) => row.contactId);
          const eventListIds = eventRows.map((row) => row.listId);
          const eventActions = eventRows.map((row) => row.eventAction);

          yield* db
            .execute(sql`
              insert into contact_consent_events (
                organization_id,
                contact_id,
                list_id,
                action,
                source,
                ip_address,
                user_agent
              )
              select
                ${organization},
                u.contact_id,
                u.list_id,
                u.action,
                'import',
                null,
                null
              from unnest(
                ${sql.param(eventContactIds)}::text[],
                ${sql.param(eventListIds)}::text[],
                ${sql.param(eventActions)}::text[]
              ) as u(contact_id, list_id, action)
            `)
            .pipe(Effect.orDie);
        }

        for (const row of insertedSubs) {
          if (doubleOptInListIds.has(row.listId)) {
            pendingToEnqueue.push({
              contactId: ContactIdSchema.make(row.contactId),
              listId: ListIdSchema.make(row.listId),
            });
          }
        }
      }

      const pendingContactIds = new Set<string>();

      for (const item of pendingToEnqueue) {
        pendingContactIds.add(item.contactId);
      }

      return {
        pendingCount: pendingContactIds.size,
        pendingToEnqueue,
      };
    });

  const collectSurvivingPendingSubscriptions = (
    organization: OrganizationId,
    importId: ContactImportId,
    mapping: ContactImportMapping,
    listIds: readonly string[],
    createdSince: Date
  ) =>
    Effect.gen(function* loadSurvivingPending() {
      if (listIds.length === 0) {
        const emptyPending: readonly PendingSubscription[] = [];

        return emptyPending;
      }

      const SURVIVING_PENDING_SCAN_CHUNK_SIZE = 2000;

      const listIdList = sql.join(
        listIds.map((listId) => sql`${listId}`),
        sql`, `
      );

      const createdSinceIso = createdSince.toISOString();
      const seenPairs = new Set<string>();
      const surviving: PendingSubscription[] = [];
      let afterRowNumber = 0;

      for (;;) {
        const { rows } = yield* db
          .execute<{
            readonly matches: readonly {
              readonly contactId: string;
              readonly listId: string;
            }[];
            readonly maxRowNumber: number | null;
            readonly scannedCount: number;
          }>(sql`
            with scanned as (
              select r.row_number, r.disposition, r.values
              from contact_import_rows as r
              where r.organization_id = ${organization}
                and r.import_id = ${importId}
                and r.row_number > ${afterRowNumber}
              order by r.row_number asc
              limit ${SURVIVING_PENDING_SCAN_CHUNK_SIZE}
            ),
            bounds as (
              select count(*)::int as "scannedCount", max(row_number)::int as "maxRowNumber"
              from scanned
            ),
            matches as (
              select distinct
                s.contact_id as "contactId",
                s.list_id as "listId"
              from scanned as r
              inner join contacts as c
                on c.organization_id = ${organization}
               and lower(c.email) = lower(trim(${EMAIL_TRIM_CHARS} from (r.values ->> (${mapping.emailColumn}::int))))
              inner join subscriptions as s
                on s.organization_id = ${organization}
               and s.contact_id = c.id
               and s.list_id in (${listIdList})
               and s.status = 'pending'
               and s.consent_source is null
               and s.created_at >= ${createdSinceIso}::timestamptz
              where r.disposition = 'subscribed'
                and not exists (
                  select 1 from contact_import_skipped_rows as sr
                  where sr.organization_id = ${organization}
                    and sr.import_id = ${importId}
                    and sr.row_number = r.row_number
                )
                and exists (
                  select 1 from contact_consent_events as e
                  where e.organization_id = s.organization_id
                    and e.contact_id = s.contact_id
                    and e.list_id = s.list_id
                    and e.action = 'subscribed'
                    and e.source = 'import'
                    and e.occurred_at >= ${createdSinceIso}::timestamptz
                )
                and c.opted_out_at is null
                and not exists (
                  select 1 from suppressions as x
                  where x.organization_id = ${organization}
                    and (
                      lower(x.email) = lower(c.email)
                      or (
                        x.email_hash is not null
                        and c.email_hash is not null
                        and x.email_hash = c.email_hash
                      )
                    )
                )
            )
            select
              b."scannedCount",
              b."maxRowNumber",
              coalesce(
                (
                  select jsonb_agg(
                    jsonb_build_object(
                      'contactId', m."contactId",
                      'listId', m."listId"
                    )
                  )
                  from matches as m
                ),
                '[]'::jsonb
              ) as matches
            from bounds as b
          `)
          .pipe(Effect.orDie);

        const [chunk] = rows;

        if (chunk === undefined || chunk.maxRowNumber === null) {
          break;
        }

        for (const match of chunk.matches) {
          const pairKey = `${match.listId}\0${match.contactId}`;

          if (seenPairs.has(pairKey)) {
            continue;
          }

          seenPairs.add(pairKey);
          surviving.push({
            contactId: ContactIdSchema.make(match.contactId),
            listId: ListIdSchema.make(match.listId),
          });
        }

        afterRowNumber = chunk.maxRowNumber;

        if (chunk.scannedCount < SURVIVING_PENDING_SCAN_CHUNK_SIZE) {
          break;
        }
      }

      surviving.sort((a, b) => {
        if (a.listId !== b.listId) {
          return a.listId < b.listId ? -1 : 1;
        }

        if (a.contactId !== b.contactId) {
          return a.contactId < b.contactId ? -1 : 1;
        }

        return 0;
      });

      return surviving;
    });

  const enqueueFinalBatchConfirmations = (params: {
    readonly batchPending: number;
    readonly batchPendingToEnqueue: readonly PendingSubscription[];
    readonly createdSince: Date;
    readonly importId: ContactImportId;
    readonly listIds: readonly string[];
    readonly mapping: ContactImportMapping;
    readonly onPending: (
      pending: readonly PendingSubscription[]
    ) => Effect.Effect<void>;
    readonly organization: OrganizationId;
    readonly priorPendingCount: number;
    readonly priorProcessedRows: number;
  }) =>
    Effect.gen(function* enqueueConfirmations() {
      // WARNING: defer SendConfirmationEmail until the final batch commits so a later batch in the same import marking the address unsubscribed, opted_out, hard_bounce, or complaint prevents sending a confirmation email.
      if (params.priorProcessedRows === 0) {
        for (const chunk of sliceIntoChunks(
          params.batchPendingToEnqueue,
          CONFIRMATION_ENQUEUE_CHUNK_SIZE
        )) {
          yield* params.onPending(chunk);
        }

        return;
      }

      if (params.priorPendingCount + params.batchPending === 0) {
        return;
      }

      const survivingPending = yield* collectSurvivingPendingSubscriptions(
        params.organization,
        params.importId,
        params.mapping,
        params.listIds,
        params.createdSince
      );

      for (const chunk of sliceIntoChunks(
        survivingPending,
        CONFIRMATION_ENQUEUE_CHUNK_SIZE
      )) {
        yield* params.onPending(chunk);
      }
    });

  const completeEmptyImportBatch = (params: {
    readonly createdCount: number;
    readonly createdSince: Date;
    readonly importId: ContactImportId;
    readonly listIds: readonly ListId[];
    readonly mapping: ContactImportMapping;
    readonly onPending: (
      pending: readonly PendingSubscription[]
    ) => Effect.Effect<void>;
    readonly organization: OrganizationId;
    readonly pendingCount: number;
    readonly processedRows: number;
    readonly updatedCount: number;
  }) =>
    Effect.gen(function* finalizeEmptyBatch() {
      if (params.pendingCount > 0 && params.listIds.length > 0) {
        yield* enqueueFinalBatchConfirmations({
          batchPending: 0,
          batchPendingToEnqueue: [],
          createdSince: params.createdSince,
          importId: params.importId,
          listIds: params.listIds,
          mapping: params.mapping,
          onPending: params.onPending,
          organization: params.organization,
          priorPendingCount: params.pendingCount,
          priorProcessedRows: params.processedRows,
        });
      }

      yield* db
        .update(contactImports)
        .set({
          completedAt: sql`now()`,
          status: "completed",
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(contactImports.organizationId, params.organization),
            eq(contactImports.id, params.importId)
          )
        )
        .pipe(Effect.orDie);

      return {
        cleanupStagedRows: true,
        hasMore: false,
        importedListIds:
          params.createdCount + params.updatedCount > 0
            ? params.listIds
            : NO_IMPORTED_LISTS,
        optedOutEmails: NO_OPTED_OUT_EMAILS,
        retry: false,
        suppressedEntries: NO_SUPPRESSED_ENTRIES,
      };
    });

  const insertSkippedBatchRows = (
    organization: OrganizationId,
    importId: ContactImportId,
    skipped: readonly SkippedRowRecord[]
  ) =>
    Effect.gen(function* persistSkippedRows() {
      if (skipped.length === 0) {
        return;
      }

      const skippedRowNumbers = skipped.map((entry) => entry.rowNumber);
      const skippedEmails = skipped.map((entry) => entry.email);
      const skippedReasons = skipped.map((entry) => entry.reason);

      yield* db
        .execute(sql`
          insert into contact_import_skipped_rows (
            organization_id,
            import_id,
            row_number,
            email,
            reason
          )
          select
            ${organization},
            ${importId},
            u.row_number,
            u.email,
            u.reason
          from unnest(
            ${sql.param(skippedRowNumbers)}::int[],
            ${sql.param(skippedEmails)}::text[],
            ${sql.param(skippedReasons)}::text[]
          ) as u(row_number, email, reason)
          on conflict (import_id, row_number) do nothing
        `)
        .pipe(Effect.orDie);
    });

  const loadBatchFieldDefinitions = (
    organization: OrganizationId,
    mapping: ContactImportMapping
  ) =>
    Effect.gen(function* queryFieldDefinitions() {
      const mappedKeys = Object.keys(mapping.fields);
      const loadAllFields = mapping.attributesColumn !== null;

      const fieldRows =
        !loadAllFields && mappedKeys.length === 0
          ? []
          : yield* db
              .select({
                id: contactFields.id,
                key: contactFields.key,
                type: contactFields.type,
              })
              .from(contactFields)
              .where(
                and(
                  eq(contactFields.organizationId, organization),
                  loadAllFields
                    ? undefined
                    : inArray(contactFields.key, mappedKeys)
                )
              )
              .orderBy(asc(contactFields.id))
              .for("key share")
              .pipe(Effect.orDie);

      return new Map<string, FieldDefinition>(
        fieldRows.map((row) => [
          row.key,
          {
            id: row.id,
            key: row.key,
            type: decodeFieldType(row.type),
          },
        ])
      );
    });

  return {
    processNextBatch: (
      id: ContactImportId,
      batchSize: number,
      evaluateEmails: (
        emails: readonly string[],
        settings: AddressCheckSettings,
        skipAddressVerification: boolean
      ) => Effect.Effect<ReadonlyMap<string, ImportEmailEvaluationOutcome>>,
      onPending: (
        pending: readonly PendingSubscription[]
      ) => Effect.Effect<void>,
      onContinue?: () => Effect.Effect<void>
    ) =>
      Effect.gen(function* runBatchAndCleanup() {
        const organization = yield* currentOrganizationId;

        let outcome: {
          readonly cleanupStagedRows: boolean;
          readonly hasMore: boolean;
          readonly importedListIds: readonly string[];
          readonly optedOutEmails: readonly string[];
          readonly suppressedEntries: readonly {
            readonly email: string;
            readonly reason: ProviderSuppressionReason;
          }[];
        };

        for (;;) {
          // WARNING: evaluate DNS/MX and optional third-party address verification outside the Postgres transaction so slow network calls never hold row locks or hit statement_timeout.
          const [peekImport] = yield* db
            .select({
              addressCheckSettings: organizations.addressCheckSettings,
              mapping: contactImports.mapping,
              processedRows: contactImports.processedRows,
              skipAddressVerification: contactImports.skipAddressVerification,
              status: contactImports.status,
            })
            .from(contactImports)
            .innerJoin(
              organizations,
              eq(organizations.id, contactImports.organizationId)
            )
            .where(
              and(
                eq(contactImports.organizationId, organization),
                eq(contactImports.id, id),
                isNotNull(contactImports.stagedAt),
                isNull(organizations.deletingAt),
                isNull(organizations.suspendedAt)
              )
            )
            .pipe(Effect.orDie);

          if (
            peekImport === undefined ||
            (peekImport.status !== "queued" &&
              peekImport.status !== "processing") ||
            peekImport.mapping === null
          ) {
            outcome = emptyBatchOutcome(peekImport?.status === "completed");
            break;
          }

          const peekedProcessedRows = peekImport.processedRows;

          const peekMapping = decodeMapping(normalizeStoredMapping(peekImport));

          const settings = decodeAddressCheckSettings(
            peekImport.addressCheckSettings
          );

          const peekRows = yield* db
            .select({
              disposition: contactImportRows.disposition,
              rowNumber: contactImportRows.rowNumber,
              values: contactImportRows.values,
            })
            .from(contactImportRows)
            .where(
              and(
                eq(contactImportRows.organizationId, organization),
                eq(contactImportRows.importId, id),
                gt(contactImportRows.rowNumber, peekImport.processedRows)
              )
            )
            .orderBy(asc(contactImportRows.rowNumber))
            .limit(batchSize)
            .pipe(Effect.orDie);

          const peekedStagedRows = peekRows;

          let addressOutcomes: ReadonlyMap<
            string,
            ImportEmailEvaluationOutcome
          > = new Map();

          if (peekRows.length > 0) {
            const candidateEmails = extractCandidateEmails(
              peekRows,
              peekMapping
            );

            if (candidateEmails.length > 0) {
              addressOutcomes = yield* evaluateEmails(
                candidateEmails,
                settings,
                peekImport.skipAddressVerification
              );
            }
          }

          const preloadedOrgKey =
            yield* getOrCreateOrganizationSuppressionHashKey(
              db,
              cipher,
              random,
              organization
            );

          const mayCreateBatchTags =
            peekMapping.tagsColumn !== null && peekedStagedRows.length > 0;

          const attempt = yield* db
            .transaction(() =>
              Effect.gen(function* runBatch() {
                yield* lockOrganizationForBatchTags(
                  organization,
                  mayCreateBatchTags
                );

                const [importRow] = yield* db
                  .select(importColumns)
                  .from(contactImports)
                  .where(
                    and(
                      eq(contactImports.organizationId, organization),
                      eq(contactImports.id, id),
                      isNotNull(contactImports.stagedAt)
                    )
                  )
                  .for("no key update")
                  .pipe(Effect.orDie);

                const earlyOutcome = skippedBatchOutcome(
                  importRow,
                  peekedProcessedRows
                );

                if (earlyOutcome !== null) {
                  return earlyOutcome;
                }

                if (importRow === undefined || importRow.mapping === null) {
                  return emptyBatchOutcome(false);
                }

                const mapping = decodeMapping(
                  normalizeStoredMapping(importRow)
                );

                const listIds = decodeListIds(importRow.listIds);

                const sourcePlatform = decodeSourcePlatform(
                  importRow.sourcePlatform
                );

                // WARNING: `contact_import_rows` is immutable once `staged_at IS NOT NULL`, and `skippedBatchOutcome` already verified `importRow.processedRows === peekedProcessedRows` under `FOR NO KEY UPDATE`, so reusing `peekedStagedRows` avoids a duplicate JSONB scan.
                const stagedRows = peekedStagedRows;

                if (stagedRows.length === 0) {
                  return yield* completeEmptyImportBatch({
                    createdCount: importRow.createdCount,
                    createdSince: importRow.startedAt ?? importRow.createdAt,
                    importId: id,
                    listIds,
                    mapping,
                    onPending,
                    organization,
                    pendingCount: importRow.pendingCount,
                    processedRows: importRow.processedRows,
                    updatedCount: importRow.updatedCount,
                  });
                }

                const fieldDefinitionsByKey = yield* loadBatchFieldDefinitions(
                  organization,
                  mapping
                );

                const targetLists =
                  listIds.length === 0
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
                            inArray(lists.id, [...listIds])
                          )
                        )
                        .orderBy(asc(lists.id))
                        .for("key share")
                        .pipe(Effect.orDie);

                const {
                  mergedByLowerEmail,
                  skipped,
                  suppressionsByLowerEmail,
                } = validateBatchRows(
                  stagedRows,
                  mapping,
                  sourcePlatform,
                  fieldDefinitionsByKey,
                  addressOutcomes
                );

                let batchCreated = 0;
                let batchUpdated = 0;
                let batchTagged = 0;
                let batchOptedOut = 0;

                let batchOptedOutEmails: readonly string[] =
                  NO_OPTED_OUT_EMAILS;

                let batchUnsubscribed = 0;
                let batchPending = 0;
                let batchPendingToEnqueue: readonly PendingSubscription[] = [];

                let contactByLowerEmail = new Map<
                  string,
                  { readonly id: string; optedOut: boolean }
                >();

                if (mergedByLowerEmail.size > 0) {
                  const tagIdByLowerName = yield* resolveBatchTags(
                    organization,
                    mergedByLowerEmail,
                    mayCreateBatchTags
                  );

                  const resolvedContacts = yield* resolveBatchContacts(
                    organization,
                    preloadedOrgKey,
                    mergedByLowerEmail
                  );

                  ({ batchCreated, contactByLowerEmail } = resolvedContacts);
                  batchUpdated = mergedByLowerEmail.size - batchCreated;

                  yield* upsertBatchFieldValues(
                    organization,
                    mergedByLowerEmail,
                    contactByLowerEmail,
                    fieldDefinitionsByKey
                  );

                  batchTagged = yield* attachBatchTags(
                    organization,
                    mergedByLowerEmail,
                    contactByLowerEmail,
                    tagIdByLowerName
                  );

                  const batchOptOutResult = yield* applyBatchOptOuts(
                    organization,
                    mergedByLowerEmail,
                    contactByLowerEmail,
                    importRow.optOutUnsubscribed
                  );

                  batchOptedOut = batchOptOutResult.count;
                  batchOptedOutEmails = batchOptOutResult.emails;

                  batchUnsubscribed = yield* applyBatchUnsubscribes(
                    organization,
                    targetLists,
                    mergedByLowerEmail,
                    contactByLowerEmail
                  );
                }

                // WARNING: upsert suppressions AFTER locking `organizations` and `contacts` (matching `ContactsLive.remove` / `OrganizationsLive.remove`) and BEFORE `subscribeBatchContacts` reads `suppressions` (F2-02).
                const batchSuppressionResult = yield* insertBatchSuppressions(
                  organization,
                  preloadedOrgKey,
                  suppressionsByLowerEmail
                );

                const batchSuppressed = batchSuppressionResult.count;

                if (mergedByLowerEmail.size > 0) {
                  const subscribed = yield* subscribeBatchContacts(
                    organization,
                    preloadedOrgKey,
                    id,
                    mapping,
                    targetLists,
                    mergedByLowerEmail,
                    contactByLowerEmail,
                    suppressionsByLowerEmail
                  );

                  batchPending = subscribed.pendingCount;
                  batchPendingToEnqueue = subscribed.pendingToEnqueue;
                }

                yield* insertSkippedBatchRows(organization, id, skipped);

                const lastRowNumber =
                  stagedRows.at(-1)?.rowNumber ?? importRow.processedRows;

                const isFinalBatch =
                  stagedRows.length < batchSize ||
                  lastRowNumber >= importRow.totalRows;

                yield* db
                  .update(contactImports)
                  .set({
                    completedAt: isFinalBatch ? sql`now()` : null,
                    createdCount: sql`${contactImports.createdCount} + ${batchCreated}`,
                    optedOutCount: sql`${contactImports.optedOutCount} + ${batchOptedOut}`,
                    pendingCount: sql`${contactImports.pendingCount} + ${batchPending}`,
                    processedRows: lastRowNumber,
                    skippedCount: sql`${contactImports.skippedCount} + ${skipped.length}`,
                    status: isFinalBatch ? "completed" : "processing",
                    suppressedCount: sql`${contactImports.suppressedCount} + ${batchSuppressed}`,
                    taggedCount: sql`${contactImports.taggedCount} + ${batchTagged}`,
                    unsubscribedCount: sql`${contactImports.unsubscribedCount} + ${batchUnsubscribed}`,
                    updatedAt: sql`now()`,
                    updatedCount: sql`${contactImports.updatedCount} + ${batchUpdated}`,
                  })
                  .where(
                    and(
                      eq(contactImports.organizationId, organization),
                      eq(contactImports.id, id)
                    )
                  )
                  .pipe(Effect.orDie);

                if (isFinalBatch) {
                  yield* enqueueFinalBatchConfirmations({
                    batchPending,
                    batchPendingToEnqueue,
                    createdSince: importRow.startedAt ?? importRow.createdAt,
                    importId: id,
                    listIds: targetLists.map((list) => list.id),
                    mapping,
                    onPending,
                    organization,
                    priorPendingCount: importRow.pendingCount,
                    priorProcessedRows: importRow.processedRows,
                  });
                }

                if (!isFinalBatch && onContinue !== undefined) {
                  yield* onContinue();
                }

                const importedCount =
                  importRow.createdCount +
                  importRow.updatedCount +
                  batchCreated +
                  batchUpdated;

                return {
                  cleanupStagedRows: isFinalBatch,
                  hasMore: !isFinalBatch,
                  importedListIds:
                    isFinalBatch && importedCount > 0
                      ? targetLists.map((list) => list.id)
                      : NO_IMPORTED_LISTS,
                  optedOutEmails: batchOptedOutEmails,
                  retry: false,
                  suppressedEntries: batchSuppressionResult.entries,
                };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          if (!attempt.retry) {
            outcome = attempt;
            break;
          }
        }

        if (outcome.importedListIds.length > 0) {
          yield* db
            .update(lists)
            .set({
              lastImportedAt: sql`greatest(coalesce(${lists.lastImportedAt}, now()), now())`,
              updatedAt: sql`now()`,
            })
            .where(
              and(
                eq(lists.organizationId, organization),
                inArray(lists.id, [...outcome.importedListIds])
              )
            )
            .pipe(Effect.orDie);
        }

        // WARNING: delete staged rows outside the batch transaction in bounded batches so a 100,000-row import completion never exceeds the 30s statement_timeout; retries and daily pruning sweep any rows left if cleanup is interrupted after commit.
        if (outcome.cleanupStagedRows) {
          yield* deleteStagedRowsForImports(db, [id]);
        }

        return {
          hasMore: outcome.hasMore,
          optedOutEmails: outcome.optedOutEmails,
          suppressedEntries: outcome.suppressedEntries,
        };
      }),
  } satisfies Pick<ContactImports["Service"], "processNextBatch">;
};
