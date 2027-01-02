import {
  CredentialCipher,
  currentOrganizationId,
  SignupForms,
} from "@repo/core";
import type {
  PendingSignupSubscription,
  PublicSignupForm,
  PublicSignupFormAdditionalList,
  PublicSignupFormField,
  SavedSignupForm,
  SignupAddressVerificationJob,
  SignupFormChanges,
} from "@repo/core";
import {
  AddressCheckSettingsSchema,
  ContactFieldTypeSchema,
  ContactIdSchema,
  EMPTY_CONSENT_PROOF,
  ListIdSchema,
  ListNotFound,
  newContactId,
  newSubscriptionId,
  OrganizationIdSchema,
  resolveRecipientLocale,
  SignupFormAdditionalListIdsSchema,
  SignupFormFieldsSchema,
  SignupFormInvalidAdditionalList,
  SignupFormInvalidField,
  SignupFormSlugTaken,
  SignupFormSpamProtectionSchema,
} from "@repo/domain";
import type {
  AddressFlag,
  ConsentArtifactPayload,
  ConsentProof,
  ContactId,
  ListId,
  OrganizationId,
  SignupFormEmbedAdditionalList,
  SignupFormEmbedField,
  SignupFormFieldConfig,
  SignupFormSpamProtection,
  TypedContactFieldValue,
} from "@repo/domain";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import {
  buildListConsentArtifactPayload,
  recordConsentArtifact,
} from "../helpers/consent-artifacts.ts";
import { insertMissingContactFieldValues } from "../helpers/contact-field-values.ts";
import { buildPendingSignupState } from "../helpers/pending-signup-state.ts";
import type { StoredPendingSignupState } from "../helpers/pending-signup-state.ts";
import { isUniqueConstraintViolation } from "../helpers/pg-errors.ts";
import {
  computeSuppressionEmailHash,
  getOrCreateOrganizationSuppressionHashKey,
} from "../helpers/suppression-hash.ts";
import {
  altchaConsumedChallenges,
  contactConsentEvents,
  contactFields,
  contacts,
  integrations,
  lists,
  organizations,
  subscriptions,
  suppressions,
} from "../schema.ts";

interface SignupFormUpdateValues {
  signupFormAdditionalListIds?: readonly ListId[];
  signupFormButtonLabel?: string;
  signupFormCaptureUtm?: boolean;
  signupFormConsentText?: string | null;
  signupFormDescription?: string | null;
  signupFormEnabled: boolean;
  signupFormFields?: readonly SignupFormFieldConfig[];
  signupFormHeading?: string | null;
  signupFormRedirectUrl?: string | null;
  signupFormShowTrackingOptIn?: boolean;
  signupFormSlug: string | null;
  signupFormSpamProtection?: SignupFormSpamProtection;
  signupFormSuccessMessage?: string | null;
  updatedAt: ReturnType<typeof sql>;
}

const signupFormColumns = {
  additionalListIds: lists.signupFormAdditionalListIds,
  buttonLabel: lists.signupFormButtonLabel,
  captureUtm: lists.signupFormCaptureUtm,
  consentText: lists.signupFormConsentText,
  description: lists.signupFormDescription,
  enabled: lists.signupFormEnabled,
  fields: lists.signupFormFields,
  heading: lists.signupFormHeading,
  listId: lists.id,
  redirectUrl: lists.signupFormRedirectUrl,
  showTrackingOptIn: lists.signupFormShowTrackingOptIn,
  slug: lists.signupFormSlug,
  spamProtection: lists.signupFormSpamProtection,
  successMessage: lists.signupFormSuccessMessage,
};

const decodeAddressCheckSettings = Schema.decodeUnknownSync(
  AddressCheckSettingsSchema
);

const decodeFieldType = Schema.decodeUnknownSync(ContactFieldTypeSchema);

const decodeFieldsOption = Schema.decodeUnknownOption(SignupFormFieldsSchema);

const decodeAdditionalListsOption = Schema.decodeUnknownOption(
  SignupFormAdditionalListIdsSchema
);

const decodeSpamProtectionOption = Schema.decodeUnknownOption(
  SignupFormSpamProtectionSchema
);

const EMPTY_FIELDS: readonly SignupFormFieldConfig[] = [];
const EMPTY_LIST_IDS: readonly ListId[] = [];

const resolveConfiguredFieldsOnly = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  configuredFields: readonly SignupFormFieldConfig[]
) =>
  Effect.gen(function* resolveFormFields() {
    const fieldKeys = configuredFields.map((field) => field.fieldKey);

    const fieldRows =
      fieldKeys.length === 0
        ? []
        : yield* db
            .select({
              id: contactFields.id,
              key: contactFields.key,
              name: contactFields.name,
              type: contactFields.type,
            })
            .from(contactFields)
            .where(
              and(
                eq(contactFields.organizationId, organizationId),
                inArray(contactFields.key, fieldKeys)
              )
            )
            .pipe(Effect.orDie);

    const fieldByKey = new Map(fieldRows.map((row) => [row.key, row]));
    const resolvedFields: PublicSignupFormField[] = [];
    const survivingFields: SignupFormFieldConfig[] = [];

    for (const configured of configuredFields) {
      const definition = fieldByKey.get(configured.fieldKey);

      if (definition === undefined) {
        continue;
      }

      survivingFields.push(configured);
      resolvedFields.push({
        fieldKey: definition.key,
        label: configured.label ?? definition.name,
        required: configured.required,
        type: decodeFieldType(definition.type),
      });
    }

    return { fieldByKey, resolvedFields, survivingFields };
  });

const resolveConfiguredFieldsAndLists = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  primaryListId: ListId,
  configuredFields: readonly SignupFormFieldConfig[],
  configuredAdditionalListIds: readonly ListId[]
) =>
  Effect.gen(function* resolveFormReferences() {
    const { fieldByKey, resolvedFields, survivingFields } =
      yield* resolveConfiguredFieldsOnly(db, organizationId, configuredFields);

    const candidateListIds = configuredAdditionalListIds.filter(
      (id) => id !== primaryListId
    );

    const additionalRows =
      candidateListIds.length === 0
        ? []
        : yield* db
            .select({
              confirmationBody: lists.confirmationBody,
              confirmationButtonLabel: lists.confirmationButtonLabel,
              confirmationSubject: lists.confirmationSubject,
              doubleOptIn: lists.doubleOptIn,
              id: lists.id,
              name: lists.name,
            })
            .from(lists)
            .where(
              and(
                eq(lists.organizationId, organizationId),
                inArray(lists.id, candidateListIds)
              )
            )
            .pipe(Effect.orDie);

    const listById = new Map(additionalRows.map((row) => [row.id, row]));
    const resolvedAdditionalLists: PublicSignupFormAdditionalList[] = [];
    const survivingAdditionalListIds: ListId[] = [];

    for (const candidateId of candidateListIds) {
      const target = listById.get(candidateId);

      if (target === undefined) {
        continue;
      }

      const id = ListIdSchema.make(target.id);
      survivingAdditionalListIds.push(id);
      resolvedAdditionalLists.push({
        doubleOptIn: target.doubleOptIn,
        id,
        name: target.name,
      });
    }

    return {
      additionalListById: listById,
      fieldByKey,
      resolvedAdditionalLists,
      resolvedFields,
      survivingAdditionalListIds,
      survivingFields,
    };
  });

const toSavedSignupForm = (
  row: {
    readonly additionalListIds: unknown;
    readonly buttonLabel: string;
    readonly captureUtm: boolean;
    readonly consentText: string | null;
    readonly description: string | null;
    readonly enabled: boolean;
    readonly fields: unknown;
    readonly heading: string | null;
    readonly listId: string;
    readonly redirectUrl: string | null;
    readonly showTrackingOptIn: boolean;
    readonly slug: string | null;
    readonly spamProtection: string;
    readonly successMessage: string | null;
  },
  resolved: {
    readonly resolvedAdditionalLists: readonly SignupFormEmbedAdditionalList[];
    readonly resolvedFields: readonly SignupFormEmbedField[];
    readonly survivingAdditionalListIds: readonly ListId[];
    readonly survivingFields: readonly SignupFormFieldConfig[];
  }
) =>
  ({
    additionalListIds: resolved.survivingAdditionalListIds,
    buttonLabel: row.buttonLabel,
    captureUtm: row.captureUtm,
    consentText: row.consentText,
    description: row.description,
    enabled: row.enabled,
    fields: resolved.survivingFields,
    heading: row.heading,
    listId: ListIdSchema.make(row.listId),
    redirectUrl: row.redirectUrl,
    resolvedAdditionalLists: resolved.resolvedAdditionalLists,
    resolvedFields: resolved.resolvedFields,
    showTrackingOptIn: row.showTrackingOptIn,
    slug: row.slug,
    spamProtection: Option.getOrElse(
      decodeSpamProtectionOption(row.spamProtection),
      () => "none" as const
    ),
    successMessage: row.successMessage,
  }) satisfies SavedSignupForm;

const insertMissingSubmittedContactFields = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  contactId: string,
  submittedFields: Readonly<Record<string, TypedContactFieldValue>>,
  fieldByKey: ReadonlyMap<string, { readonly id: string }>
) => {
  const entries: {
    readonly fieldId: string;
    readonly key: string;
    readonly value: TypedContactFieldValue;
  }[] = [];

  for (const [fieldKey, typedValue] of Object.entries(submittedFields)) {
    const definition = fieldByKey.get(fieldKey);

    if (definition !== undefined) {
      entries.push({
        fieldId: definition.id,
        key: fieldKey,
        value: typedValue,
      });
    }
  }

  return insertMissingContactFieldValues(
    db,
    organizationId,
    contactId,
    entries
  );
};

const validateSignupFormChanges = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  listId: ListId,
  changes: SignupFormChanges
) =>
  Effect.gen(function* checkChanges() {
    if (changes.fields !== undefined && changes.fields.length > 0) {
      const requestedKeys = changes.fields.map((field) => field.fieldKey);

      const existingFields = yield* db
        .select({ key: contactFields.key })
        .from(contactFields)
        .where(
          and(
            eq(contactFields.organizationId, organization),
            inArray(contactFields.key, requestedKeys)
          )
        )
        .for("key share")
        .pipe(Effect.orDie);

      const existingKeySet = new Set(existingFields.map((field) => field.key));

      for (const key of requestedKeys) {
        if (!existingKeySet.has(key)) {
          return yield* new SignupFormInvalidField({ fieldKey: key });
        }
      }
    }

    if (
      changes.additionalListIds !== undefined &&
      changes.additionalListIds.length > 0
    ) {
      if (changes.additionalListIds.includes(listId)) {
        return yield* new SignupFormInvalidAdditionalList({
          detail:
            "A list cannot include itself as an additional opt-in checkbox.",
        });
      }

      const requiredIds = [listId, ...changes.additionalListIds];

      const existingLists = yield* db
        .select({ id: lists.id })
        .from(lists)
        .where(
          and(
            eq(lists.organizationId, organization),
            inArray(lists.id, requiredIds)
          )
        )
        .orderBy(asc(lists.id))
        .for("key share")
        .pipe(Effect.orDie);

      const additionalIds = new Set<string>(changes.additionalListIds);

      const matchedAdditional = existingLists.filter((row) =>
        additionalIds.has(row.id)
      );

      if (matchedAdditional.length !== additionalIds.size) {
        return yield* new SignupFormInvalidAdditionalList({
          detail:
            "One or more additional lists do not exist in this organization.",
        });
      }
    }

    if (changes.enabled && changes.slug !== null) {
      const [conflict] = yield* db
        .select({ id: lists.id })
        .from(lists)
        .where(
          and(
            ne(lists.id, listId),
            eq(lists.signupFormEnabled, true),
            sql`lower(${lists.signupFormSlug}) = lower(${changes.slug})`
          )
        )
        .pipe(Effect.orDie);

      if (conflict !== undefined) {
        return yield* new SignupFormSlugTaken();
      }
    }
  });

const buildSignupFormUpdateValues = (changes: SignupFormChanges) => {
  const values: SignupFormUpdateValues = {
    signupFormEnabled: changes.enabled,
    signupFormSlug: changes.slug,
    updatedAt: sql`now()`,
  };

  if (changes.heading !== undefined) {
    values.signupFormHeading = changes.heading;
  }

  if (changes.description !== undefined) {
    values.signupFormDescription = changes.description;
  }

  if (changes.buttonLabel !== undefined) {
    values.signupFormButtonLabel = changes.buttonLabel;
  }

  if (changes.successMessage !== undefined) {
    values.signupFormSuccessMessage = changes.successMessage;
  }

  if (changes.fields !== undefined) {
    values.signupFormFields = changes.fields;
  }

  if (changes.redirectUrl !== undefined) {
    values.signupFormRedirectUrl = changes.redirectUrl;
  }

  if (changes.additionalListIds !== undefined) {
    values.signupFormAdditionalListIds = changes.additionalListIds;
  }

  if (changes.captureUtm !== undefined) {
    values.signupFormCaptureUtm = changes.captureUtm;
  }

  if (changes.spamProtection !== undefined) {
    values.signupFormSpamProtection = changes.spamProtection;
  }

  if (changes.consentText !== undefined) {
    values.signupFormConsentText = changes.consentText;
  }

  if (changes.showTrackingOptIn !== undefined) {
    values.signupFormShowTrackingOptIn = changes.showTrackingOptIn;
  }

  return values;
};

const applySignupTrackingOptIn = (input: {
  readonly artifactIdByListId: ReadonlyMap<string, string>;
  readonly contact: {
    readonly clickProfilingAllowed: boolean | null;
    readonly id: string;
    readonly openPixelAllowed: boolean | null;
  };
  readonly db: EffectPgDatabase;
  readonly insertedSingleOptInListIds: readonly ListId[];
  readonly isNewContact: boolean;
  readonly listId: ListId;
  readonly optedInToTracking: boolean;
  readonly organizationId: OrganizationId;
  readonly resolvedProof: ConsentProof;
}) =>
  Effect.gen(function* recordSignupTrackingOptIn() {
    // WARNING: never apply tracking opt-in on unauthenticated /subscribe/:slug for existing Contacts or double-opt-in-only signups; existing Contacts and double opt-in lists defer tracking opt-in via pending_signup_state until /confirm verifies mailbox ownership.
    if (
      !input.optedInToTracking ||
      !input.isNewContact ||
      input.insertedSingleOptInListIds.length === 0
    ) {
      return;
    }

    const nextOpenPixelAllowed =
      input.contact.openPixelAllowed === null
        ? true
        : input.contact.openPixelAllowed;

    const nextClickProfilingAllowed =
      input.contact.clickProfilingAllowed === null
        ? true
        : input.contact.clickProfilingAllowed;

    if (
      nextOpenPixelAllowed === input.contact.openPixelAllowed &&
      nextClickProfilingAllowed === input.contact.clickProfilingAllowed
    ) {
      return;
    }

    const trackingListId = input.insertedSingleOptInListIds[0] ?? input.listId;

    const primaryArtifactId =
      input.artifactIdByListId.get(trackingListId) ??
      input.artifactIdByListId.get(input.listId) ??
      input.artifactIdByListId.values().next().value ??
      null;

    yield* input.db
      .update(contacts)
      .set({
        clickProfilingAllowed: nextClickProfilingAllowed,
        openPixelAllowed: nextOpenPixelAllowed,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(contacts.organizationId, input.organizationId),
          eq(contacts.id, input.contact.id)
        )
      )
      .pipe(Effect.orDie);

    yield* input.db
      .insert(contactConsentEvents)
      .values({
        action: "tracking_consent_updated",
        consentArtifactId: primaryArtifactId,
        contactId: input.contact.id,
        ipAddress: input.resolvedProof.ipAddress,
        listId: trackingListId,
        metadata: {
          clickProfilingAllowed: nextClickProfilingAllowed,
          openPixelAllowed: nextOpenPixelAllowed,
          previousClickProfilingAllowed: input.contact.clickProfilingAllowed,
          previousOpenPixelAllowed: input.contact.openPixelAllowed,
        },
        organizationId: input.organizationId,
        source: "signup-form",
        userAgent: input.resolvedProof.userAgent,
      })
      .pipe(Effect.orDie);
  });

const subscribeTargetsWithArtifact = (input: {
  readonly artifactPayloadByListId: ReadonlyMap<string, ConsentArtifactPayload>;
  readonly contactId: string;
  readonly db: EffectPgDatabase;
  readonly defaultArtifactPayload: ConsentArtifactPayload;
  readonly onPending: (
    pending: PendingSignupSubscription
  ) => Effect.Effect<void>;
  readonly onSubscribed:
    | ((subscribed: PendingSignupSubscription) => Effect.Effect<void>)
    | undefined;
  readonly organizationId: OrganizationId;
  readonly pendingStateForNewDoi: StoredPendingSignupState | null;
  readonly pendingStateForUpgradeDoi: StoredPendingSignupState;
  readonly random: SecureRandom.SecureRandom["Service"];
  readonly resolvedProof: ConsentProof;
  readonly targetLists: readonly {
    readonly doubleOptIn: boolean;
    readonly id: ListId;
  }[];
}) =>
  Effect.gen(function* insertTargetSubscriptions() {
    const withRandom = Effect.provideService(
      SecureRandom.SecureRandom,
      input.random
    );

    const artifactIdByListId = new Map<string, string>();
    const insertedListIds: ListId[] = [];
    const insertedSingleOptInListIds: ListId[] = [];
    let insertedAny = false;

    for (const target of input.targetLists) {
      const subscriptionId = yield* withRandom(newSubscriptionId);

      const pendingSignupStateValue =
        target.doubleOptIn && input.pendingStateForNewDoi !== null
          ? sql`${JSON.stringify(input.pendingStateForNewDoi)}::jsonb`
          : null;

      const [inserted] = yield* input.db
        .insert(subscriptions)
        .values({
          consentSource: target.doubleOptIn ? null : "signup-form",
          consentedAt: target.doubleOptIn ? null : sql`now()`,
          contactId: input.contactId,
          id: subscriptionId,
          listId: target.id,
          organizationId: input.organizationId,
          pendingSignupState: pendingSignupStateValue,
          status: target.doubleOptIn ? "pending" : "subscribed",
        })
        .onConflictDoNothing({
          target: [subscriptions.listId, subscriptions.contactId],
        })
        .returning({ contactId: subscriptions.contactId })
        .pipe(Effect.orDie);

      if (inserted === undefined) {
        if (!target.doubleOptIn) {
          continue;
        }

        const { rows: upgradable } = yield* input.db
          .execute<{ readonly contactId: string }>(sql`
            update subscriptions
            set pending_signup_state = ${JSON.stringify(input.pendingStateForUpgradeDoi)}::jsonb,
                updated_at = now()
            where organization_id = ${input.organizationId}
              and list_id = ${target.id}
              and contact_id = ${input.contactId}
              and status = 'subscribed'
              and legal_basis <> 'express'
              and coalesce((pending_signup_state->>'upgradeToExpress')::boolean, false) = false
            returning contact_id as "contactId"
          `)
          .pipe(Effect.orDie);

        const [upgradableRow] = upgradable;

        if (upgradableRow !== undefined) {
          yield* input.onPending({
            contactId: ContactIdSchema.make(upgradableRow.contactId),
            listId: target.id,
            organizationId: input.organizationId,
          });
        }

        continue;
      }

      insertedAny = true;
      insertedListIds.push(target.id);

      if (!target.doubleOptIn) {
        insertedSingleOptInListIds.push(target.id);
      }

      let artifactId = artifactIdByListId.get(target.id);

      if (artifactId === undefined) {
        artifactId = yield* recordConsentArtifact(
          input.db,
          input.random,
          input.organizationId,
          input.artifactPayloadByListId.get(target.id) ??
            input.defaultArtifactPayload
        );
        artifactIdByListId.set(target.id, artifactId);
      }

      yield* input.db
        .insert(contactConsentEvents)
        .values({
          action: "subscribed",
          consentArtifactId: artifactId,
          contactId: inserted.contactId,
          ipAddress: input.resolvedProof.ipAddress,
          listId: target.id,
          organizationId: input.organizationId,
          source: "signup-form",
          userAgent: input.resolvedProof.userAgent,
          utm: input.resolvedProof.utm ?? null,
        })
        .pipe(Effect.orDie);

      if (target.doubleOptIn) {
        yield* input.onPending({
          contactId: ContactIdSchema.make(inserted.contactId),
          listId: target.id,
          organizationId: input.organizationId,
        });
      } else if (input.onSubscribed !== undefined) {
        yield* input.onSubscribed({
          contactId: ContactIdSchema.make(inserted.contactId),
          listId: target.id,
          organizationId: input.organizationId,
        });
      }
    }

    return {
      artifactIdByListId,
      insertedAny,
      insertedListIds,
      insertedSingleOptInListIds,
    };
  });

const recordSignupFieldsAndNotify = (input: {
  readonly contactId: string;
  readonly db: EffectPgDatabase;
  readonly email: string;
  readonly extras:
    | {
        readonly customFields?:
          | Readonly<Record<string, TypedContactFieldValue>>
          | undefined;
        readonly onContactActivity?:
          | ((activity: {
              readonly contactId: ContactId;
              readonly created: boolean;
              readonly email: string;
              readonly listIds: readonly ListId[];
              readonly organizationId: OrganizationId;
              readonly writtenFields: readonly {
                readonly key: string;
                readonly value: TypedContactFieldValue;
              }[];
            }) => Effect.Effect<void>)
          | undefined;
      }
    | undefined;
  readonly fieldByKey: ReadonlyMap<string, { readonly id: string }>;
  readonly insertedSingleOptInListIds: readonly ListId[];
  readonly isNewContact: boolean;
  readonly organizationId: OrganizationId;
}) =>
  Effect.gen(function* saveFieldsAndEmitActivity() {
    // WARNING: only apply submitted custom fields and emit contact.created/field_changed immediately for brand-new Contacts with an immediate single-opt-in subscription; double-opt-in-only signups defer these mutations in pending_signup_state until /confirm, and existing Contacts are never mutated on unauthenticated single-opt-in POST.
    if (!input.isNewContact || input.insertedSingleOptInListIds.length === 0) {
      return;
    }

    const writtenFields =
      input.extras?.customFields === undefined
        ? []
        : yield* insertMissingSubmittedContactFields(
            input.db,
            input.organizationId,
            input.contactId,
            input.extras.customFields,
            input.fieldByKey
          );

    if (input.extras?.onContactActivity !== undefined) {
      yield* input.extras.onContactActivity({
        contactId: ContactIdSchema.make(input.contactId),
        created: true,
        email: input.email,
        listIds: input.insertedSingleOptInListIds,
        organizationId: input.organizationId,
        writtenFields,
      });
    }
  });

const enqueueActiveAddressVerifier = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  contactId: ContactId,
  onVerifyAddress: (job: SignupAddressVerificationJob) => Effect.Effect<void>
) =>
  Effect.gen(function* enqueueVerifierIfActive() {
    const [activeVerifier] = yield* db
      .select({ id: integrations.id })
      .from(integrations)
      .where(
        and(
          eq(integrations.organizationId, organizationId),
          eq(integrations.kind, "address-verification"),
          eq(integrations.enabled, true),
          sql`(${integrations.settings}->>'runOnSignups')::boolean = true`
        )
      )
      .pipe(Effect.orDie);

    if (activeVerifier !== undefined) {
      yield* onVerifyAddress({
        contactId,
        organizationId,
      });
    }
  });

const lockSignupTargetLists = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  slug: string,
  selectedAdditionalListIds: readonly ListId[] | undefined,
  expectedListId?: ListId
) =>
  Effect.gen(function* lockPrimaryAndAdditionalLists() {
    // WARNING: pin organization_id (and expectedListId when supplied) so preloadedOrgKey and the locked target List always match the loaded form even if the slug is reassigned across Lists or Organizations concurrently.
    const listRefPredicates = [
      eq(lists.organizationId, organizationId),
      eq(lists.signupFormEnabled, true),
      isNull(organizations.suspendedAt),
      sql`lower(${lists.signupFormSlug}) = lower(${slug})`,
    ];

    if (expectedListId !== undefined) {
      listRefPredicates.push(eq(lists.id, expectedListId));
    }

    const [listRef] = yield* db
      .select({
        additionalListIds: lists.signupFormAdditionalListIds,
        grievanceOfficerContact: organizations.grievanceOfficerContact,
        id: lists.id,
        legalFooter: organizations.legalFooter,
        privacyNoticeUrl: organizations.privacyNoticeUrl,
        recipientLocale: organizations.recipientLocale,
      })
      .from(lists)
      .innerJoin(organizations, eq(organizations.id, lists.organizationId))
      .where(and(...listRefPredicates))
      .pipe(Effect.orDie);

    if (listRef === undefined) {
      return null;
    }

    const listId = ListIdSchema.make(listRef.id);

    const preLockedAdditionalIds = Option.getOrElse(
      decodeAdditionalListsOption(listRef.additionalListIds),
      () => EMPTY_LIST_IDS
    ).filter((id) => id !== listId);

    const sortedCandidateListIds = [
      ...new Set<string>([listId, ...preLockedAdditionalIds]),
    ].toSorted();

    // WARNING: lock the primary List and all candidate additional Lists FOR KEY SHARE in ascending lists.id order before touching contacts or subscriptions to prevent AB-BA deadlocks with ListsLive.remove.
    const lockedListRows = yield* db
      .select({
        additionalListIds: lists.signupFormAdditionalListIds,
        confirmationBody: lists.confirmationBody,
        confirmationButtonLabel: lists.confirmationButtonLabel,
        confirmationSubject: lists.confirmationSubject,
        consentText: lists.signupFormConsentText,
        doubleOptIn: lists.doubleOptIn,
        fields: lists.signupFormFields,
        id: lists.id,
        name: lists.name,
        redirectUrl: lists.signupFormRedirectUrl,
        showTrackingOptIn: lists.signupFormShowTrackingOptIn,
        signupFormEnabled: lists.signupFormEnabled,
        slug: lists.signupFormSlug,
      })
      .from(lists)
      .where(
        and(
          eq(lists.organizationId, organizationId),
          inArray(lists.id, sortedCandidateListIds)
        )
      )
      .orderBy(asc(lists.id))
      .for("key share")
      .pipe(Effect.orDie);

    const lockedListById = new Map(lockedListRows.map((row) => [row.id, row]));
    const list = lockedListById.get(listId);

    if (
      list === undefined ||
      !list.signupFormEnabled ||
      list.slug === null ||
      list.slug.toLowerCase() !== slug.toLowerCase()
    ) {
      return null;
    }

    const configuredAdditionalListIds = Option.getOrElse(
      decodeAdditionalListsOption(list.additionalListIds),
      () => EMPTY_LIST_IDS
    ).filter((id) => id !== listId);

    const resolvedAdditionalLists: PublicSignupFormAdditionalList[] = [];

    for (const candidateId of configuredAdditionalListIds) {
      const target = lockedListById.get(candidateId);

      if (target === undefined) {
        continue;
      }

      resolvedAdditionalLists.push({
        doubleOptIn: target.doubleOptIn,
        id: ListIdSchema.make(target.id),
        name: target.name,
      });
    }

    const selectedAdditionalSet = new Set(selectedAdditionalListIds);

    const selectedAdditionalLists = resolvedAdditionalLists.filter((item) =>
      selectedAdditionalSet.has(item.id)
    );

    const targetLists = [
      { doubleOptIn: list.doubleOptIn, id: listId },
      ...selectedAdditionalLists.map((item) => ({
        doubleOptIn: item.doubleOptIn,
        id: item.id,
      })),
    ];

    return {
      list,
      listId,
      listRef,
      lockedListById,
      resolvedAdditionalLists,
      selectedAdditionalLists,
      slug: list.slug,
      targetLists,
    };
  });

const buildSignupArtifactPayloadsByList = (input: {
  readonly list: {
    readonly confirmationBody: string;
    readonly confirmationButtonLabel: string;
    readonly confirmationSubject: string;
    readonly consentText: string | null;
    readonly doubleOptIn: boolean;
    readonly name: string;
  };
  readonly listId: ListId;
  readonly listRef: {
    readonly grievanceOfficerContact: string | null;
    readonly legalFooter: string | null;
    readonly privacyNoticeUrl: string | null;
    readonly recipientLocale: string;
  };
  readonly lockedListById: ReadonlyMap<
    string,
    {
      readonly confirmationBody: string;
      readonly confirmationButtonLabel: string;
      readonly confirmationSubject: string;
      readonly doubleOptIn: boolean;
      readonly name: string;
    }
  >;
  readonly resolvedAdditionalLists: readonly PublicSignupFormAdditionalList[];
  readonly resolvedFields: readonly PublicSignupFormField[];
  readonly selectedAdditionalLists: readonly PublicSignupFormAdditionalList[];
  readonly trackingOptInForTarget: (targetDoubleOptIn: boolean) => boolean;
}) => {
  const additionalLists = input.resolvedAdditionalLists.map((item) => ({
    id: item.id,
    name: item.name,
  }));

  const extraFields = input.resolvedFields.map((field) => ({
    key: field.fieldKey,
    label: field.label,
    required: field.required,
    type: field.type,
  }));

  const makeFor = (
    targetId: ListId,
    target: {
      readonly confirmationBody: string;
      readonly confirmationButtonLabel: string;
      readonly confirmationSubject: string;
      readonly doubleOptIn: boolean;
      readonly name: string;
    }
  ) =>
    buildListConsentArtifactPayload({
      additionalLists,
      confirmationBody: target.confirmationBody,
      confirmationButtonLabel: target.confirmationButtonLabel,
      confirmationSubject: target.confirmationSubject,
      consentText: input.list.consentText,
      extraFields,
      grievanceOfficerContact: input.listRef.grievanceOfficerContact,
      includeConfirmationEmail: target.doubleOptIn,
      kind: "signup_form",
      legalFooter: input.listRef.legalFooter,
      listId: targetId,
      listName: target.name,
      privacyNoticeUrl: input.listRef.privacyNoticeUrl,
      recipientLocale: input.listRef.recipientLocale,
      trackingOptIn: input.trackingOptInForTarget(target.doubleOptIn),
    });

  const artifactPayload = makeFor(input.listId, input.list);

  const artifactPayloadByListId = new Map<string, ConsentArtifactPayload>([
    [input.listId, artifactPayload],
  ]);

  for (const item of input.selectedAdditionalLists) {
    const additionalRow = input.lockedListById.get(item.id);

    if (additionalRow !== undefined) {
      artifactPayloadByListId.set(item.id, makeFor(item.id, additionalRow));
    }
  }

  return { artifactPayload, artifactPayloadByListId };
};

const upsertAndLockSignupContact = (input: {
  readonly addressFlags: readonly AddressFlag[];
  readonly db: EffectPgDatabase;
  readonly email: string;
  readonly emailHash: string;
  readonly initialLocale: string | null;
  readonly organizationId: OrganizationId;
  readonly random: SecureRandom.SecureRandom["Service"];
}) =>
  Effect.gen(function* loadOrCreateContact() {
    const [suppressed] = yield* input.db
      .select({ id: suppressions.id })
      .from(suppressions)
      .where(
        and(
          eq(suppressions.organizationId, input.organizationId),
          sql`(lower(${suppressions.email}) = lower(${input.email}) or ${suppressions.emailHash} = ${input.emailHash})`
        )
      )
      .pipe(Effect.orDie);

    if (suppressed !== undefined) {
      return null;
    }

    const candidateContactId = yield* Effect.provideService(
      newContactId,
      SecureRandom.SecureRandom,
      input.random
    );

    const [insertedContact] = yield* input.db
      .insert(contacts)
      .values({
        addressFlags: [...input.addressFlags],
        email: input.email,
        emailHash: input.emailHash,
        id: candidateContactId,
        locale: input.initialLocale,
        organizationId: input.organizationId,
      })
      .onConflictDoNothing()
      .returning({ id: contacts.id })
      .pipe(Effect.orDie);

    const [contact] = yield* input.db
      .select({
        clickProfilingAllowed: contacts.clickProfilingAllowed,
        email: contacts.email,
        id: contacts.id,
        locale: contacts.locale,
        openPixelAllowed: contacts.openPixelAllowed,
        optedOutAt: contacts.optedOutAt,
      })
      .from(contacts)
      .where(
        and(
          eq(contacts.organizationId, input.organizationId),
          sql`lower(${contacts.email}) = lower(${input.email})`
        )
      )
      .for("no key update")
      .pipe(Effect.orDie);

    if (contact === undefined || contact.optedOutAt !== null) {
      return null;
    }

    return { contact, isNewContact: insertedContact !== undefined };
  });

const resolveSignupPrivacyAndPendingStates = (input: {
  readonly contact: {
    readonly clickProfilingAllowed: boolean | null;
    readonly openPixelAllowed: boolean | null;
  };
  readonly extras:
    | {
        readonly customFields?:
          | Readonly<Record<string, TypedContactFieldValue>>
          | undefined;
        readonly locale?: string | null | undefined;
        readonly trackingOptIn?: boolean | undefined;
      }
    | undefined;
  readonly hasSingleOptInTarget: boolean;
  readonly isNewContact: boolean;
  readonly showTrackingOptIn: boolean;
}) => {
  const optedInToTracking =
    input.showTrackingOptIn && input.extras?.trackingOptIn === true;

  const canHonorTrackingOptIn =
    input.contact.openPixelAllowed !== false ||
    input.contact.clickProfilingAllowed !== false;

  const effectiveTrackingOptIn = optedInToTracking && canHonorTrackingOptIn;

  const applyImmediateSingleOptIn =
    input.isNewContact && input.hasSingleOptInTarget;

  const pendingStateForNewDoi = applyImmediateSingleOptIn
    ? null
    : buildPendingSignupState({
        contactCreated: input.isNewContact,
        customFields: input.extras?.customFields,
        locale: input.extras?.locale,
        trackingOptIn: effectiveTrackingOptIn,
      });

  const pendingStateForUpgradeDoi = buildPendingSignupState({
    customFields: input.extras?.customFields,
    locale: input.extras?.locale,
    trackingOptIn: effectiveTrackingOptIn,
    upgradeToExpress: true,
  }) ?? { upgradeToExpress: true };

  return {
    effectiveTrackingOptIn,
    pendingStateForNewDoi,
    pendingStateForUpgradeDoi,
    trackingOptInForTarget: (targetDoubleOptIn: boolean) =>
      targetDoubleOptIn
        ? effectiveTrackingOptIn
        : effectiveTrackingOptIn && input.isNewContact,
  };
};

/**
 * Signup form settings and public signup submissions in Postgres. Management
 * queries (`get`, `update`) are scoped to `CurrentOrganization`; public
 * lookups and submissions act only on Lists whose signup form a member
 * explicitly enabled.
 */
export const SignupFormsLive = Layer.effect(
  SignupForms,
  Effect.gen(function* signupFormsRepository() {
    const db = yield* Database;
    const cipher = yield* CredentialCipher;
    const random = yield* SecureRandom.SecureRandom;

    return {
      consumeAltchaChallenge: (challengeHash, expiresAt) =>
        db
          .insert(altchaConsumedChallenges)
          .values({
            challengeHash,
            expiresAt: DateTime.toDateUtc(expiresAt),
          })
          .onConflictDoNothing({
            target: altchaConsumedChallenges.challengeHash,
          })
          .returning({ challengeHash: altchaConsumedChallenges.challengeHash })
          .pipe(
            Effect.map((rows) => rows.length > 0),
            Effect.orDie
          ),

      findPublishedBySlug: (slug) =>
        Effect.gen(function* findPublished() {
          const [row] = yield* db
            .select({
              additionalListIds: lists.signupFormAdditionalListIds,
              addressCheckSettings: organizations.addressCheckSettings,
              buttonLabel: lists.signupFormButtonLabel,
              captureUtm: lists.signupFormCaptureUtm,
              consentText: lists.signupFormConsentText,
              description: lists.signupFormDescription,
              doubleOptIn: lists.doubleOptIn,
              fields: lists.signupFormFields,
              grievanceOfficerContact: organizations.grievanceOfficerContact,
              heading: lists.signupFormHeading,
              listId: lists.id,
              listName: lists.name,
              organizationId: lists.organizationId,
              organizationName: organizations.name,
              privacyNoticeUrl: organizations.privacyNoticeUrl,
              recipientLocale: organizations.recipientLocale,
              redirectUrl: lists.signupFormRedirectUrl,
              showTrackingOptIn: lists.signupFormShowTrackingOptIn,
              slug: lists.signupFormSlug,
              spamProtection: lists.signupFormSpamProtection,
              successMessage: lists.signupFormSuccessMessage,
            })
            .from(lists)
            .innerJoin(
              organizations,
              eq(organizations.id, lists.organizationId)
            )
            .where(
              and(
                eq(lists.signupFormEnabled, true),
                isNull(organizations.suspendedAt),
                sql`lower(${lists.signupFormSlug}) = lower(${slug})`
              )
            )
            .pipe(Effect.orDie);

          if (row === undefined || row.slug === null) {
            return Option.none<PublicSignupForm>();
          }

          const organizationId = OrganizationIdSchema.make(row.organizationId);
          const listId = ListIdSchema.make(row.listId);

          const resolved = yield* resolveConfiguredFieldsAndLists(
            db,
            organizationId,
            listId,
            Option.getOrElse(
              decodeFieldsOption(row.fields),
              () => EMPTY_FIELDS
            ),
            Option.getOrElse(
              decodeAdditionalListsOption(row.additionalListIds),
              () => EMPTY_LIST_IDS
            )
          );

          return Option.some<PublicSignupForm>({
            additionalLists: resolved.resolvedAdditionalLists,
            addressCheckSettings: decodeAddressCheckSettings(
              row.addressCheckSettings
            ),
            buttonLabel: row.buttonLabel,
            captureUtm: row.captureUtm,
            consentText: row.consentText,
            description: row.description,
            doubleOptIn: row.doubleOptIn,
            fields: resolved.resolvedFields,
            grievanceOfficerContact: row.grievanceOfficerContact,
            heading: row.heading,
            listId,
            listName: row.listName,
            organizationId,
            organizationName: row.organizationName,
            privacyNoticeUrl: row.privacyNoticeUrl,
            recipientLocale: resolveRecipientLocale(row.recipientLocale),
            redirectUrl: row.redirectUrl,
            showTrackingOptIn: row.showTrackingOptIn,
            slug: row.slug,
            spamProtection: Option.getOrElse(
              decodeSpamProtectionOption(row.spamProtection),
              () => "none" as const
            ),
            successMessage: row.successMessage,
          });
        }),

      get: (listId) =>
        Effect.gen(function* getListSignupForm() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select(signupFormColumns)
            .from(lists)
            .where(
              and(eq(lists.organizationId, organization), eq(lists.id, listId))
            )
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new ListNotFound();
          }

          const resolved = yield* resolveConfiguredFieldsAndLists(
            db,
            organization,
            listId,
            Option.getOrElse(
              decodeFieldsOption(row.fields),
              () => EMPTY_FIELDS
            ),
            Option.getOrElse(
              decodeAdditionalListsOption(row.additionalListIds),
              () => EMPTY_LIST_IDS
            )
          );

          return toSavedSignupForm(row, resolved);
        }),

      subscribe: (
        slug,
        email,
        addressFlags,
        onPending,
        proof,
        onVerifyAddress,
        onSubscribed,
        extras
      ) =>
        Effect.gen(function* recordPublicSignupOuter() {
          const orgTargetPredicates = [
            eq(lists.signupFormEnabled, true),
            isNull(organizations.suspendedAt),
            sql`lower(${lists.signupFormSlug}) = lower(${slug})`,
          ];

          if (extras?.expectedOrganizationId !== undefined) {
            orgTargetPredicates.push(
              eq(lists.organizationId, extras.expectedOrganizationId)
            );
          }

          if (extras?.expectedListId !== undefined) {
            orgTargetPredicates.push(eq(lists.id, extras.expectedListId));
          }

          const [orgTarget] = yield* db
            .select({ organizationId: lists.organizationId })
            .from(lists)
            .innerJoin(
              organizations,
              eq(organizations.id, lists.organizationId)
            )
            .where(and(...orgTargetPredicates))
            .pipe(Effect.orDie);

          if (orgTarget === undefined) {
            return Option.none();
          }

          const pinnedOrganizationId =
            extras?.expectedOrganizationId ??
            OrganizationIdSchema.make(orgTarget.organizationId);

          const preloadedOrgKey =
            yield* getOrCreateOrganizationSuppressionHashKey(
              db,
              cipher,
              random,
              pinnedOrganizationId
            );

          return yield* db
            .transaction(() =>
              Effect.gen(function* recordPublicSignup() {
                const resolvedProof = proof ?? EMPTY_CONSENT_PROOF;
                const organizationId = pinnedOrganizationId;

                const locked = yield* lockSignupTargetLists(
                  db,
                  organizationId,
                  slug,
                  extras?.selectedAdditionalListIds,
                  extras?.expectedListId
                );

                if (locked === null) {
                  return Option.none();
                }

                const {
                  list,
                  listId,
                  listRef,
                  lockedListById,
                  resolvedAdditionalLists,
                  selectedAdditionalLists,
                  slug: lockedSlug,
                  targetLists,
                } = locked;

                const hasSingleOptInTarget = targetLists.some(
                  (target) => !target.doubleOptIn
                );

                const emailHash = computeSuppressionEmailHash(
                  preloadedOrgKey,
                  email
                );

                const resolvedContact = yield* upsertAndLockSignupContact({
                  addressFlags,
                  db,
                  email,
                  emailHash,
                  initialLocale: hasSingleOptInTarget
                    ? (extras?.locale ?? null)
                    : null,
                  organizationId,
                  random,
                });

                if (resolvedContact === null) {
                  return Option.some({
                    doubleOptIn: list.doubleOptIn,
                    redirectUrl: list.redirectUrl,
                    slug: lockedSlug,
                  });
                }

                const { contact, isNewContact } = resolvedContact;

                const {
                  effectiveTrackingOptIn,
                  pendingStateForNewDoi,
                  pendingStateForUpgradeDoi,
                  trackingOptInForTarget,
                } = resolveSignupPrivacyAndPendingStates({
                  contact,
                  extras,
                  hasSingleOptInTarget,
                  isNewContact,
                  showTrackingOptIn: list.showTrackingOptIn,
                });

                const { fieldByKey, resolvedFields } =
                  yield* resolveConfiguredFieldsOnly(
                    db,
                    organizationId,
                    Option.getOrElse(
                      decodeFieldsOption(list.fields),
                      () => EMPTY_FIELDS
                    )
                  );

                const { artifactPayload, artifactPayloadByListId } =
                  buildSignupArtifactPayloadsByList({
                    list,
                    listId,
                    listRef,
                    lockedListById,
                    resolvedAdditionalLists,
                    resolvedFields,
                    selectedAdditionalLists,
                    trackingOptInForTarget,
                  });

                const {
                  artifactIdByListId,
                  insertedAny,
                  insertedSingleOptInListIds,
                } = yield* subscribeTargetsWithArtifact({
                  artifactPayloadByListId,
                  contactId: contact.id,
                  db,
                  defaultArtifactPayload: artifactPayload,
                  onPending,
                  onSubscribed,
                  organizationId,
                  pendingStateForNewDoi,
                  pendingStateForUpgradeDoi,
                  random,
                  resolvedProof,
                  targetLists,
                });

                yield* applySignupTrackingOptIn({
                  artifactIdByListId,
                  contact,
                  db,
                  insertedSingleOptInListIds,
                  isNewContact,
                  listId,
                  optedInToTracking: effectiveTrackingOptIn,
                  organizationId,
                  resolvedProof,
                });

                yield* recordSignupFieldsAndNotify({
                  contactId: contact.id,
                  db,
                  email: contact.email,
                  extras,
                  fieldByKey,
                  insertedSingleOptInListIds,
                  isNewContact,
                  organizationId,
                });

                if (insertedAny && onVerifyAddress !== undefined) {
                  yield* enqueueActiveAddressVerifier(
                    db,
                    organizationId,
                    ContactIdSchema.make(contact.id),
                    onVerifyAddress
                  );
                }

                return Option.some({
                  doubleOptIn: list.doubleOptIn,
                  redirectUrl: list.redirectUrl,
                  slug: lockedSlug,
                });
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      update: (listId, changes) =>
        db
          .transaction(() =>
            Effect.gen(function* updateListSignupForm() {
              const organization = yield* currentOrganizationId;

              const lockIds =
                changes.additionalListIds !== undefined &&
                changes.additionalListIds.length > 0
                  ? [...new Set([listId, ...changes.additionalListIds])]
                  : [listId];

              // WARNING: lock the target List and any referenced additionalListIds together in ascending id order FOR KEY SHARE before mutating lists so concurrent ListsLive.remove cannot AB-BA deadlock.
              const lockedLists = yield* db
                .select({ id: lists.id })
                .from(lists)
                .where(
                  and(
                    eq(lists.organizationId, organization),
                    inArray(lists.id, lockIds)
                  )
                )
                .orderBy(asc(lists.id))
                .for("key share")
                .pipe(Effect.orDie);

              if (!lockedLists.some((row) => row.id === listId)) {
                return yield* new ListNotFound();
              }

              yield* validateSignupFormChanges(
                db,
                organization,
                listId,
                changes
              );

              const [updated] = yield* db
                .update(lists)
                .set(buildSignupFormUpdateValues(changes))
                .where(
                  and(
                    eq(lists.organizationId, organization),
                    eq(lists.id, listId)
                  )
                )
                .returning(signupFormColumns)
                .pipe(
                  Effect.catch((error) =>
                    isUniqueConstraintViolation(
                      error,
                      "lists_signup_form_slug_key"
                    )
                      ? Effect.fail(new SignupFormSlugTaken())
                      : Effect.die(error)
                  )
                );

              if (updated === undefined) {
                return yield* new ListNotFound();
              }

              const resolved = yield* resolveConfiguredFieldsAndLists(
                db,
                organization,
                listId,
                Option.getOrElse(
                  decodeFieldsOption(updated.fields),
                  () => EMPTY_FIELDS
                ),
                Option.getOrElse(
                  decodeAdditionalListsOption(updated.additionalListIds),
                  () => EMPTY_LIST_IDS
                )
              );

              return toSavedSignupForm(updated, resolved);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),
    };
  })
);
