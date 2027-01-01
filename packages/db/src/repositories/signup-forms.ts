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
  resolveConfirmationEmailCopy,
  resolveRecipientLocale,
  SignupFormAdditionalListIdsSchema,
  SignupFormFieldsSchema,
  SignupFormInvalidAdditionalList,
  SignupFormInvalidField,
  SignupFormSlugTaken,
  SignupFormSpamProtectionSchema,
} from "@repo/domain";
import type {
  ConsentArtifactCollectedField,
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
import { recordConsentArtifact } from "../helpers/consent-artifacts.ts";
import { toContactFieldValueRow } from "../helpers/contact-field-values.ts";
import { isUniqueConstraintViolation } from "../helpers/pg-errors.ts";
import {
  computeSuppressionEmailHash,
  getOrCreateOrganizationSuppressionHashKey,
} from "../helpers/suppression-hash.ts";
import {
  altchaConsumedChallenges,
  contactConsentEvents,
  contactFields,
  contactFieldValues,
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

const resolveConfiguredFieldsAndLists = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  primaryListId: ListId,
  configuredFields: readonly SignupFormFieldConfig[],
  configuredAdditionalListIds: readonly ListId[]
) =>
  Effect.gen(function* resolveFormReferences() {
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
) =>
  Effect.gen(function* saveMissingSubmittedFields() {
    const writtenFields: {
      readonly key: string;
      readonly value: TypedContactFieldValue;
    }[] = [];

    for (const [fieldKey, typedValue] of Object.entries(submittedFields)) {
      const definition = fieldByKey.get(fieldKey);

      if (definition === undefined) {
        continue;
      }

      const valueRow = toContactFieldValueRow(
        organizationId,
        contactId,
        definition.id,
        typedValue
      );

      const [inserted] = yield* db
        .insert(contactFieldValues)
        .values(valueRow)
        .onConflictDoNothing({
          target: [contactFieldValues.contactId, contactFieldValues.fieldId],
        })
        .returning({ fieldId: contactFieldValues.fieldId })
        .pipe(Effect.orDie);

      if (inserted !== undefined) {
        writtenFields.push({ key: fieldKey, value: typedValue });
      }
    }

    return writtenFields;
  });

const buildSignupArtifactPayload = (params: {
  readonly confirmationBody: string;
  readonly confirmationButtonLabel: string;
  readonly confirmationSubject: string;
  readonly consentText: string | null;
  readonly doubleOptIn: boolean;
  readonly grievanceOfficerContact: string | null;
  readonly legalFooter: string | null;
  readonly listId: ListId;
  readonly listName: string;
  readonly privacyNoticeUrl: string | null;
  readonly recipientLocale: string;
  readonly resolvedAdditionalLists: readonly PublicSignupFormAdditionalList[];
  readonly resolvedFields: readonly PublicSignupFormField[];
  readonly trackingOptIn?: boolean | undefined;
}) => {
  const locale = resolveRecipientLocale(params.recipientLocale);

  const collectedFields: ConsentArtifactCollectedField[] = [
    {
      key: "email",
      label: "Email address",
      required: true,
      type: "email",
    },
    ...params.resolvedFields.map((field) => ({
      key: field.fieldKey,
      label: field.label,
      required: field.required,
      type: field.type,
    })),
  ];

  const localizedConfirmation = params.doubleOptIn
    ? resolveConfirmationEmailCopy(
        {
          body: params.confirmationBody,
          buttonLabel: params.confirmationButtonLabel,
          subject: params.confirmationSubject,
        },
        locale
      )
    : null;

  const payload: ConsentArtifactPayload = {
    additionalLists: params.resolvedAdditionalLists.map((item) => ({
      id: item.id,
      name: item.name,
    })),
    collectedFields,
    confirmationEmail: localizedConfirmation,
    consentText: params.consentText,
    grievanceOfficerContact: params.grievanceOfficerContact,
    kind: "signup_form",
    legalFooter: params.legalFooter,
    listId: params.listId,
    listName: params.listName,
    locale,
    privacyNoticeUrl: params.privacyNoticeUrl,
    version: 1,
  };

  if (params.trackingOptIn === true) {
    return { ...payload, trackingOptIn: true } satisfies ConsentArtifactPayload;
  }

  return payload;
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

      const existingLists = yield* db
        .select({ id: lists.id })
        .from(lists)
        .where(
          and(
            eq(lists.organizationId, organization),
            inArray(lists.id, [...changes.additionalListIds])
          )
        )
        .orderBy(asc(lists.id))
        .for("key share")
        .pipe(Effect.orDie);

      if (existingLists.length !== changes.additionalListIds.length) {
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
  readonly insertedListIds: readonly ListId[];
  readonly isNewContact: boolean;
  readonly listId: ListId;
  readonly optedInToTracking: boolean;
  readonly organizationId: OrganizationId;
  readonly resolvedProof: ConsentProof;
  readonly targetLists: readonly {
    readonly doubleOptIn: boolean;
    readonly id: ListId;
  }[];
}) =>
  Effect.gen(function* recordSignupTrackingOptIn() {
    if (!input.optedInToTracking) {
      return;
    }

    const targetDoubleOptInById = new Map<string, boolean>(
      input.targetLists.map((target) => [target.id, target.doubleOptIn])
    );

    const singleOptInInserted = input.insertedListIds.some(
      (id) => targetDoubleOptInById.get(id) === false
    );

    // WARNING: never overwrite an existing explicit false opt-out from unauthenticated /subscribe/:slug, and only apply opt-in for newly created Contacts or confirmed single opt-in insertions so strangers cannot mutate existing subscribers' tracking preferences.
    if (!input.isNewContact && !singleOptInInserted) {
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

    const primaryArtifactId =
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
        listId: input.listId,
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
    let insertedAny = false;

    for (const target of input.targetLists) {
      const subscriptionId = yield* withRandom(newSubscriptionId);

      const [inserted] = yield* input.db
        .insert(subscriptions)
        .values({
          consentSource: target.doubleOptIn ? null : "signup-form",
          consentedAt: target.doubleOptIn ? null : sql`now()`,
          contactId: input.contactId,
          id: subscriptionId,
          listId: target.id,
          organizationId: input.organizationId,
          status: target.doubleOptIn ? "pending" : "subscribed",
        })
        .onConflictDoNothing({
          target: [subscriptions.listId, subscriptions.contactId],
        })
        .returning({ contactId: subscriptions.contactId })
        .pipe(Effect.orDie);

      if (inserted === undefined) {
        if (target.doubleOptIn) {
          continue;
        }

        const { rows: upgraded } = yield* input.db
          .execute<{ readonly contactId: string }>(sql`
            update subscriptions
            set legal_basis = 'express',
                consent_expires_at = null,
                consent_expired_recorded_at = null,
                consent_source = 'signup-form',
                consented_at = now(),
                updated_at = now()
            where organization_id = ${input.organizationId}
              and list_id = ${target.id}
              and contact_id = ${input.contactId}
              and status = 'subscribed'
              and legal_basis <> 'express'
            returning contact_id as "contactId"
          `)
          .pipe(Effect.orDie);

        const [upgradedRow] = upgraded;

        if (upgradedRow === undefined) {
          continue;
        }

        insertedAny = true;
        insertedListIds.push(target.id);

        let upgradedArtifactId = artifactIdByListId.get(target.id);

        if (upgradedArtifactId === undefined) {
          upgradedArtifactId = yield* recordConsentArtifact(
            input.db,
            input.random,
            input.organizationId,
            input.artifactPayloadByListId.get(target.id) ??
              input.defaultArtifactPayload
          );
          artifactIdByListId.set(target.id, upgradedArtifactId);
        }

        yield* input.db
          .insert(contactConsentEvents)
          .values({
            action: "reconfirmed",
            consentArtifactId: upgradedArtifactId,
            contactId: upgradedRow.contactId,
            ipAddress: input.resolvedProof.ipAddress,
            listId: target.id,
            organizationId: input.organizationId,
            source: "signup-form",
            userAgent: input.resolvedProof.userAgent,
            utm: input.resolvedProof.utm ?? null,
          })
          .pipe(Effect.orDie);

        continue;
      }

      insertedAny = true;
      insertedListIds.push(target.id);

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

    return { artifactIdByListId, insertedAny, insertedListIds };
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
  readonly insertedAny: boolean;
  readonly insertedListIds: readonly ListId[];
  readonly isNewContact: boolean;
  readonly organizationId: OrganizationId;
}) =>
  Effect.gen(function* saveFieldsAndEmitActivity() {
    const writtenFields =
      (input.isNewContact || input.insertedAny) &&
      input.extras?.customFields !== undefined
        ? yield* insertMissingSubmittedContactFields(
            input.db,
            input.organizationId,
            input.contactId,
            input.extras.customFields,
            input.fieldByKey
          )
        : [];

    if (
      (input.isNewContact || writtenFields.length > 0) &&
      input.extras?.onContactActivity !== undefined
    ) {
      yield* input.extras.onContactActivity({
        contactId: ContactIdSchema.make(input.contactId),
        created: input.isNewContact,
        email: input.email,
        listIds: input.insertedListIds,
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

const syncSignupContactLocale = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  contact: { readonly id: string; readonly locale: string | null },
  isNewContact: boolean,
  locale: string | null | undefined
) =>
  Effect.gen(function* updateSignupLocale() {
    if (locale === undefined || locale === null) {
      return;
    }

    if (!isNewContact && contact.locale !== null) {
      return;
    }

    if (contact.locale === locale) {
      return;
    }

    yield* db
      .update(contacts)
      .set({ locale, updatedAt: sql`now()` })
      .where(
        and(
          eq(contacts.organizationId, organizationId),
          eq(contacts.id, contact.id)
        )
      )
      .pipe(Effect.orDie);
  });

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

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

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
          const [orgTarget] = yield* db
            .select({ organizationId: lists.organizationId })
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

          if (orgTarget === undefined) {
            return Option.none();
          }

          const preloadedOrgKey =
            yield* getOrCreateOrganizationSuppressionHashKey(
              db,
              cipher,
              random,
              OrganizationIdSchema.make(orgTarget.organizationId)
            );

          return yield* db
            .transaction(() =>
              Effect.gen(function* recordPublicSignup() {
                const resolvedProof = proof ?? EMPTY_CONSENT_PROOF;

                const [list] = yield* db
                  .select({
                    additionalListIds: lists.signupFormAdditionalListIds,
                    confirmationBody: lists.confirmationBody,
                    confirmationButtonLabel: lists.confirmationButtonLabel,
                    confirmationSubject: lists.confirmationSubject,
                    consentText: lists.signupFormConsentText,
                    doubleOptIn: lists.doubleOptIn,
                    fields: lists.signupFormFields,
                    grievanceOfficerContact:
                      organizations.grievanceOfficerContact,
                    id: lists.id,
                    legalFooter: organizations.legalFooter,
                    name: lists.name,
                    organizationId: lists.organizationId,
                    privacyNoticeUrl: organizations.privacyNoticeUrl,
                    recipientLocale: organizations.recipientLocale,
                    redirectUrl: lists.signupFormRedirectUrl,
                    showTrackingOptIn: lists.signupFormShowTrackingOptIn,
                    slug: lists.signupFormSlug,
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
                  .for("key share")
                  .pipe(Effect.orDie);

                if (list === undefined || list.slug === null) {
                  return Option.none();
                }

                const organizationId = OrganizationIdSchema.make(
                  list.organizationId
                );

                const listId = ListIdSchema.make(list.id);

                const emailHash = computeSuppressionEmailHash(
                  preloadedOrgKey,
                  email
                );

                const [suppressed] = yield* db
                  .select({ id: suppressions.id })
                  .from(suppressions)
                  .where(
                    and(
                      eq(suppressions.organizationId, organizationId),
                      sql`(lower(${suppressions.email}) = lower(${email}) or ${suppressions.emailHash} = ${emailHash})`
                    )
                  )
                  .pipe(Effect.orDie);

                if (suppressed !== undefined) {
                  return Option.some({
                    doubleOptIn: list.doubleOptIn,
                    redirectUrl: list.redirectUrl,
                    slug: list.slug,
                  });
                }

                const candidateContactId = yield* withRandom(newContactId);

                const [insertedContact] = yield* db
                  .insert(contacts)
                  .values({
                    addressFlags: [...addressFlags],
                    email,
                    emailHash,
                    id: candidateContactId,
                    locale: extras?.locale ?? null,
                    organizationId,
                  })
                  .onConflictDoNothing()
                  .returning({ id: contacts.id })
                  .pipe(Effect.orDie);

                const isNewContact = insertedContact !== undefined;

                const [contact] = yield* db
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
                      eq(contacts.organizationId, organizationId),
                      sql`lower(${contacts.email}) = lower(${email})`
                    )
                  )
                  .for("no key update")
                  .pipe(Effect.orDie);

                if (contact === undefined || contact.optedOutAt !== null) {
                  return Option.some({
                    doubleOptIn: list.doubleOptIn,
                    redirectUrl: list.redirectUrl,
                    slug: list.slug,
                  });
                }

                yield* syncSignupContactLocale(
                  db,
                  organizationId,
                  contact,
                  isNewContact,
                  extras?.locale
                );

                const optedInToTracking =
                  list.showTrackingOptIn && extras?.trackingOptIn === true;

                const resolved = yield* resolveConfiguredFieldsAndLists(
                  db,
                  organizationId,
                  listId,
                  Option.getOrElse(
                    decodeFieldsOption(list.fields),
                    () => EMPTY_FIELDS
                  ),
                  Option.getOrElse(
                    decodeAdditionalListsOption(list.additionalListIds),
                    () => EMPTY_LIST_IDS
                  )
                );

                const artifactPayload = buildSignupArtifactPayload({
                  confirmationBody: list.confirmationBody,
                  confirmationButtonLabel: list.confirmationButtonLabel,
                  confirmationSubject: list.confirmationSubject,
                  consentText: list.consentText,
                  doubleOptIn: list.doubleOptIn,
                  grievanceOfficerContact: list.grievanceOfficerContact,
                  legalFooter: list.legalFooter,
                  listId,
                  listName: list.name,
                  privacyNoticeUrl: list.privacyNoticeUrl,
                  recipientLocale: list.recipientLocale,
                  resolvedAdditionalLists: resolved.resolvedAdditionalLists,
                  resolvedFields: resolved.resolvedFields,
                  trackingOptIn: optedInToTracking,
                });

                const selectedAdditionalSet = new Set(
                  extras?.selectedAdditionalListIds
                );

                const artifactPayloadByListId = new Map<
                  string,
                  ConsentArtifactPayload
                >([[listId, artifactPayload]]);

                const selectedAdditionalLists =
                  resolved.resolvedAdditionalLists.filter((item) =>
                    selectedAdditionalSet.has(item.id)
                  );

                for (const item of selectedAdditionalLists) {
                  const additionalRow = resolved.additionalListById.get(
                    item.id
                  );

                  if (additionalRow === undefined) {
                    continue;
                  }

                  artifactPayloadByListId.set(
                    item.id,
                    buildSignupArtifactPayload({
                      confirmationBody: additionalRow.confirmationBody,
                      confirmationButtonLabel:
                        additionalRow.confirmationButtonLabel,
                      confirmationSubject: additionalRow.confirmationSubject,
                      consentText: list.consentText,
                      doubleOptIn: additionalRow.doubleOptIn,
                      grievanceOfficerContact: list.grievanceOfficerContact,
                      legalFooter: list.legalFooter,
                      listId: item.id,
                      listName: additionalRow.name,
                      privacyNoticeUrl: list.privacyNoticeUrl,
                      recipientLocale: list.recipientLocale,
                      resolvedAdditionalLists: resolved.resolvedAdditionalLists,
                      resolvedFields: resolved.resolvedFields,
                      trackingOptIn: optedInToTracking,
                    })
                  );
                }

                const targetLists = [
                  { doubleOptIn: list.doubleOptIn, id: listId },
                  ...selectedAdditionalLists.map((item) => ({
                    doubleOptIn: item.doubleOptIn,
                    id: item.id,
                  })),
                ];

                const { artifactIdByListId, insertedAny, insertedListIds } =
                  yield* subscribeTargetsWithArtifact({
                    artifactPayloadByListId,
                    contactId: contact.id,
                    db,
                    defaultArtifactPayload: artifactPayload,
                    onPending,
                    onSubscribed,
                    organizationId,
                    random,
                    resolvedProof,
                    targetLists,
                  });

                yield* applySignupTrackingOptIn({
                  artifactIdByListId,
                  contact,
                  db,
                  insertedListIds,
                  isNewContact,
                  listId,
                  optedInToTracking,
                  organizationId,
                  resolvedProof,
                  targetLists,
                });

                yield* recordSignupFieldsAndNotify({
                  contactId: contact.id,
                  db,
                  email: contact.email,
                  extras,
                  fieldByKey: resolved.fieldByKey,
                  insertedAny,
                  insertedListIds,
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
                  slug: list.slug,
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

              const [existing] = yield* db
                .select({ id: lists.id })
                .from(lists)
                .where(
                  and(
                    eq(lists.organizationId, organization),
                    eq(lists.id, listId)
                  )
                )
                .pipe(Effect.orDie);

              if (existing === undefined) {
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
