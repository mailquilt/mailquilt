import {
  Confirmations,
  CredentialCipher,
  currentOrganizationId,
} from "@repo/core";
import {
  ContactFieldTypeSchema,
  EMPTY_CONSENT_PROOF,
  isSafeBrandLogoUrl,
  newSuppressionId,
  ProviderConnectionIdSchema,
  resolveRecipientLocale,
  SignupFormFieldsSchema,
  SubscriptionStatusSchema,
} from "@repo/domain";
import type {
  ListId,
  OrganizationId,
  TypedContactFieldValue,
} from "@repo/domain";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import {
  buildListConsentArtifactPayload,
  recordConsentArtifact,
} from "../helpers/consent-artifacts.ts";
import { insertMissingContactFieldValues } from "../helpers/contact-field-values.ts";
import {
  decodeDeferredContactFieldValue,
  normalizeDeferredLocale,
  PendingSignupStateSchema,
} from "../helpers/pending-signup-state.ts";
import type { StoredPendingSignupState } from "../helpers/pending-signup-state.ts";
import {
  computeSuppressionEmailHash,
  getOrCreateOrganizationSuppressionHashKey,
  getOrganizationSuppressionHashKeyIfPresent,
} from "../helpers/suppression-hash.ts";
import {
  suppressAddressForFeedback,
  suppressErasedHashesForFeedbackBatch,
} from "../helpers/suppression-rules.ts";
import {
  contactConsentEvents,
  contactFields,
  contacts,
  lists,
  organizations,
  subscriptions,
} from "../schema.ts";

const decodeStatus = Schema.decodeUnknownEffect(SubscriptionStatusSchema);
const decodeFieldType = Schema.decodeUnknownSync(ContactFieldTypeSchema);

const decodePendingSignupStateOption = Schema.decodeUnknownOption(
  PendingSignupStateSchema
);

interface DeferredContactUpdate {
  clickProfilingAllowed?: boolean | null;
  locale?: string;
  openPixelAllowed?: boolean | null;
  updatedAt: ReturnType<typeof sql>;
}

const applyDeferredCustomFields = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  contactId: string,
  customFields:
    | Readonly<Record<string, string | number | boolean | null>>
    | undefined
) =>
  Effect.gen(function* insertDeferredFields() {
    if (customFields === undefined) {
      return [];
    }

    const deferredKeys = Object.keys(customFields);

    if (deferredKeys.length === 0) {
      return [];
    }

    const deferredDefs = yield* db
      .select({
        id: contactFields.id,
        key: contactFields.key,
        type: contactFields.type,
      })
      .from(contactFields)
      .where(
        and(
          eq(contactFields.organizationId, organization),
          inArray(contactFields.key, deferredKeys)
        )
      )
      .orderBy(asc(contactFields.id))
      .for("key share");

    const defByKey = new Map(deferredDefs.map((def) => [def.key, def]));

    const entries: {
      readonly fieldId: string;
      readonly key: string;
      readonly value: TypedContactFieldValue;
    }[] = [];

    for (const [fieldKey, rawValue] of Object.entries(customFields)) {
      const def = defByKey.get(fieldKey);

      if (def === undefined) {
        continue;
      }

      const typedValue = decodeDeferredContactFieldValue(
        decodeFieldType(def.type),
        rawValue
      );

      if (typedValue !== null) {
        entries.push({ fieldId: def.id, key: fieldKey, value: typedValue });
      }
    }

    return yield* insertMissingContactFieldValues(
      db,
      organization,
      contactId,
      entries
    );
  });

const applyDeferredSignupState = (input: {
  readonly contact: {
    readonly clickProfilingAllowed: boolean | null;
    readonly id: string;
    readonly locale: string | null;
    readonly openPixelAllowed: boolean | null;
  };
  readonly db: EffectPgDatabase;
  readonly listId: ListId;
  readonly organization: OrganizationId;
  readonly pendingState: StoredPendingSignupState | null;
}) =>
  Effect.gen(function* applyDeferredState() {
    const deferredLocale = normalizeDeferredLocale(input.pendingState?.locale);

    const shouldSetLocale =
      deferredLocale !== null && input.contact.locale === null;

    const wantsTrackingOptIn = input.pendingState?.trackingOptIn === true;

    const nextOpenPixelAllowed =
      wantsTrackingOptIn && input.contact.openPixelAllowed === null
        ? true
        : input.contact.openPixelAllowed;

    const nextClickProfilingAllowed =
      wantsTrackingOptIn && input.contact.clickProfilingAllowed === null
        ? true
        : input.contact.clickProfilingAllowed;

    const trackingChanged =
      nextOpenPixelAllowed !== input.contact.openPixelAllowed ||
      nextClickProfilingAllowed !== input.contact.clickProfilingAllowed;

    if (shouldSetLocale || trackingChanged) {
      const patch: DeferredContactUpdate = { updatedAt: sql`now()` };

      if (shouldSetLocale) {
        patch.locale = deferredLocale;
      }

      if (trackingChanged) {
        patch.clickProfilingAllowed = nextClickProfilingAllowed;
        patch.openPixelAllowed = nextOpenPixelAllowed;
      }

      yield* input.db
        .update(contacts)
        .set(patch)
        .where(
          and(
            eq(contacts.organizationId, input.organization),
            eq(contacts.id, input.contact.id)
          )
        );
    }

    const writtenFields = yield* applyDeferredCustomFields(
      input.db,
      input.organization,
      input.contact.id,
      input.pendingState?.customFields
    );

    if (input.pendingState?.contactCreated === true) {
      yield* input.db.execute(
        clearSiblingContactCreatedQuery(
          input.organization,
          input.contact.id,
          input.listId
        )
      );
    }

    const artifactTrackingOptIn =
      wantsTrackingOptIn &&
      (trackingChanged ||
        nextOpenPixelAllowed === true ||
        nextClickProfilingAllowed === true);

    return {
      artifactTrackingOptIn,
      nextClickProfilingAllowed,
      nextOpenPixelAllowed,
      trackingChanged,
      writtenFields,
    };
  });

const recordDoubleOptInArtifact = (input: {
  readonly artifactTrackingOptIn: boolean;
  readonly db: EffectPgDatabase;
  readonly listId: ListId;
  readonly organization: OrganizationId;
  readonly random: SecureRandom.SecureRandom["Service"];
}) =>
  Effect.gen(function* createDoiArtifact() {
    const [listContext] = yield* input.db
      .select({
        confirmationBody: lists.confirmationBody,
        confirmationButtonLabel: lists.confirmationButtonLabel,
        confirmationSubject: lists.confirmationSubject,
        consentText: lists.signupFormConsentText,
        fields: lists.signupFormFields,
        grievanceOfficerContact: organizations.grievanceOfficerContact,
        legalFooter: organizations.legalFooter,
        name: lists.name,
        privacyNoticeUrl: organizations.privacyNoticeUrl,
        recipientLocale: organizations.recipientLocale,
      })
      .from(lists)
      .innerJoin(organizations, eq(organizations.id, lists.organizationId))
      .where(
        and(
          eq(lists.organizationId, input.organization),
          eq(lists.id, input.listId)
        )
      );

    if (listContext === undefined) {
      return null;
    }

    const configuredFields = Option.getOrElse(
      Schema.decodeUnknownOption(SignupFormFieldsSchema)(listContext.fields),
      () => []
    );

    const fieldKeys = configuredFields.map((field) => field.fieldKey);

    const fieldDefs =
      fieldKeys.length === 0
        ? []
        : yield* input.db
            .select({
              key: contactFields.key,
              name: contactFields.name,
              type: contactFields.type,
            })
            .from(contactFields)
            .where(
              and(
                eq(contactFields.organizationId, input.organization),
                inArray(contactFields.key, fieldKeys)
              )
            );

    const defByKey = new Map(fieldDefs.map((def) => [def.key, def]));

    const payload = buildListConsentArtifactPayload({
      additionalLists: [],
      confirmationBody: listContext.confirmationBody,
      confirmationButtonLabel: listContext.confirmationButtonLabel,
      confirmationSubject: listContext.confirmationSubject,
      consentText: listContext.consentText,
      extraFields: configuredFields.flatMap((field) => {
        const def = defByKey.get(field.fieldKey);

        return def === undefined
          ? []
          : [
              {
                key: def.key,
                label: field.label ?? def.name,
                required: field.required,
                type: decodeFieldType(def.type),
              },
            ];
      }),
      grievanceOfficerContact: listContext.grievanceOfficerContact,
      includeConfirmationEmail: true,
      kind: "double_opt_in",
      legalFooter: listContext.legalFooter,
      listId: input.listId,
      listName: listContext.name,
      privacyNoticeUrl: listContext.privacyNoticeUrl,
      recipientLocale: listContext.recipientLocale,
      trackingOptIn: input.artifactTrackingOptIn,
    });

    return yield* recordConsentArtifact(
      input.db,
      input.random,
      input.organization,
      payload
    );
  });

const confirmSubscriptionQuery = (
  organization: OrganizationId,
  listId: ListId,
  contactId: string
) => sql`
with existing as (
select status, legal_basis, pending_signup_state
from subscriptions
where organization_id = ${organization} and list_id = ${listId} and contact_id = ${contactId}
),
confirmed as (
update subscriptions
set status = 'subscribed', legal_basis = 'express', consent_expires_at = null,
consent_expired_recorded_at = null, consent_source = 'double-opt-in',
consented_at = now(), pending_signup_state = null, updated_at = now()
where organization_id = ${organization} and list_id = ${listId} and contact_id = ${contactId}
and (status = 'pending' or (status = 'subscribed' and legal_basis <> 'express'
and coalesce((pending_signup_state->>'upgradeToExpress')::boolean, false) = true))
returning list_id
),
lifted as (
update contacts set opted_out_at = null, updated_at = now()
where organization_id = ${organization} and id = ${contactId}
and opted_out_at is not null and exists (select 1 from confirmed)
returning id
),
others as (
update subscriptions set status = 'unsubscribed', updated_at = now()
where organization_id = ${organization} and contact_id = ${contactId}
and list_id <> ${listId} and status <> 'unsubscribed' and exists (select 1 from lifted)
returning list_id
)
select
exists(select 1 from existing) as found,
exists(select 1 from confirmed) as did_confirm,
exists(select 1 from lifted) as did_lift,
(select status from existing limit 1) as previous_status,
(select pending_signup_state from existing limit 1) as pending_signup_state,
coalesce(array(select list_id from others order by list_id), '{}'::text[]) as unsubscribed_list_ids
`;

const clearSiblingContactCreatedQuery = (
  organization: OrganizationId,
  contactId: string,
  listId: ListId
) => sql`
update subscriptions
set pending_signup_state = case when (pending_signup_state - 'contactCreated') = '{}'::jsonb then null else pending_signup_state - 'contactCreated' end, updated_at = now()
where organization_id = ${organization} and contact_id = ${contactId} and list_id <> ${listId} and pending_signup_state ? 'contactCreated'
`;

const BrandLogoJsonSchema = Schema.Struct({
  logoUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const decodeBrandLogoJson = Schema.decodeUnknownOption(BrandLogoJsonSchema);

const resolveSafeBrandLogoUrl = (
  showBrandLogo: boolean,
  brandKit: Option.Option<typeof BrandLogoJsonSchema.Type>
) => {
  if (!showBrandLogo || Option.isNone(brandKit)) {
    return null;
  }

  const { logoUrl } = brandKit.value;

  if (logoUrl === undefined || logoUrl === null) {
    return null;
  }

  const trimmed = logoUrl.trim();

  return isSafeBrandLogoUrl(trimmed) ? trimmed : null;
};

const confirmationOfQuery = (
  organization: OrganizationId,
  listId: ListId,
  contactId: string
) => sql`
select o.name as organization_name, o.recipient_locale, o.brand_kit_json, o.preference_center_show_brand_logo,
o.privacy_notice_url, o.grievance_officer_contact, l.name as list_name, c.email, c.locale as contact_locale, s.status,
c.opted_out_at is not null as opted_out,
(s.status = 'subscribed' and s.legal_basis <> 'express' and coalesce((s.pending_signup_state->>'upgradeToExpress')::boolean, false) = true) as pending_upgrade
from subscriptions s
join organizations o on o.id = s.organization_id
join lists l on l.organization_id = s.organization_id and l.id = s.list_id
join contacts c on c.organization_id = s.organization_id and c.id = s.contact_id
where s.organization_id = ${organization} and s.list_id = ${listId} and s.contact_id = ${contactId}
and o.deleting_at is null
`;

const pendingConfirmationQuery = (
  organization: OrganizationId,
  listId: ListId,
  contactId: string
) => sql`
select c.email, c.email_hash, o.name as organization_name, o.postal_address, o.legal_footer, o.privacy_notice_url,
o.grievance_officer_contact, o.recipient_locale, o.public_pages_domain, o.public_pages_domain_verified_at, l.name as list_name,
l.confirmation_subject as subject, l.confirmation_body as body, l.confirmation_button_label as button_label,
coalesce(l.confirmation_provider_connection_id, (select pc.id from provider_connections pc where pc.organization_id = l.organization_id order by pc.default_for_campaigns desc, pc.created_at asc, pc.id asc limit 1)) as provider_connection_id
from subscriptions s
join organizations o on o.id = s.organization_id
join lists l on l.organization_id = s.organization_id and l.id = s.list_id
join contacts c on c.organization_id = s.organization_id and c.id = s.contact_id
where s.organization_id = ${organization} and s.list_id = ${listId} and s.contact_id = ${contactId}
and o.suspended_at is null
and (s.status = 'pending' or (s.status = 'subscribed' and s.legal_basis <> 'express' and coalesce((s.pending_signup_state->>'upgradeToExpress')::boolean, false) = true))
and c.opted_out_at is null
and not exists (select 1 from suppressions x where x.organization_id = c.organization_id and (lower(x.email) = lower(c.email) or (x.email_hash is not null and c.email_hash is not null and x.email_hash = c.email_hash)))
`;

interface ConfirmationRow {
  readonly brand_kit_json: unknown;
  readonly contact_locale: string | null;
  readonly grievance_officer_contact: string | null;
  readonly organization_name: string;
  readonly preference_center_show_brand_logo: boolean;
  readonly privacy_notice_url: string | null;
  readonly list_name: string;
  readonly email: string;
  readonly status: string;
  readonly opted_out: boolean;
  readonly pending_upgrade: boolean;
  readonly recipient_locale: string;
}

interface PendingConfirmationRow {
  readonly email: string;
  readonly email_hash: string | null;
  readonly organization_name: string;
  readonly postal_address: string | null;
  readonly legal_footer: string | null;
  readonly privacy_notice_url: string | null;
  readonly grievance_officer_contact: string | null;
  readonly recipient_locale: string;
  readonly public_pages_domain: string | null;
  readonly public_pages_domain_verified_at: Date | null;
  readonly list_name: string;
  readonly subject: string;
  readonly body: string;
  readonly button_label: string;
  readonly provider_connection_id: string | null;
}

/**
 * Double opt-in confirmation reads and transitions in Postgres. Every query
 * is scoped to the token or queue message's Organization. A failed query is a
 * defect.
 */
export const ConfirmationsLive = Layer.effect(
  Confirmations,
  Effect.gen(function* confirmationsRepository() {
    const db = yield* Database;
    const cipher = yield* CredentialCipher;
    const random = yield* SecureRandom.SecureRandom;

    return {
      // WARNING: lock the Contact row first, then lock target Lists FOR KEY SHARE in ascending lists.id order before touching Subscriptions to match PreferencesLive/ListsLive and prevent 40P01 deadlocks; confirming, applying deferred pending_signup_state, recording consent, and lifting an Opt-out happen together in one transaction.
      confirm: (listId, contactId, rawProof, onConfirmed) =>
        db
          .transaction(() =>
            Effect.gen(function* confirmSubscription() {
              const proof = rawProof ?? EMPTY_CONSENT_PROOF;
              const organization = yield* currentOrganizationId;

              const [activeOrganization] = yield* db
                .select({ id: organizations.id })
                .from(organizations)
                .where(
                  and(
                    eq(organizations.id, organization),
                    isNull(organizations.deletingAt),
                    isNull(organizations.suspendedAt)
                  )
                )
                .limit(1);

              if (activeOrganization === undefined) {
                return "notFound" as const;
              }

              const [contact] = yield* db
                .select({
                  clickProfilingAllowed: contacts.clickProfilingAllowed,
                  email: contacts.email,
                  id: contacts.id,
                  locale: contacts.locale,
                  openPixelAllowed: contacts.openPixelAllowed,
                })
                .from(contacts)
                .where(
                  and(
                    eq(contacts.organizationId, organization),
                    eq(contacts.id, contactId)
                  )
                )
                .for("no key update");

              if (contact === undefined) {
                return "notFound" as const;
              }

              const contactListRows = yield* db
                .select({ listId: subscriptions.listId })
                .from(subscriptions)
                .where(
                  and(
                    eq(subscriptions.organizationId, organization),
                    eq(subscriptions.contactId, contactId)
                  )
                );

              const listIdsToLock = [
                ...new Set<string>([
                  listId,
                  ...contactListRows.map((row) => row.listId),
                ]),
              ].toSorted();

              yield* db
                .select({ id: lists.id })
                .from(lists)
                .where(
                  and(
                    eq(lists.organizationId, organization),
                    inArray(lists.id, listIdsToLock)
                  )
                )
                .orderBy(asc(lists.id))
                .for("key share");

              const { rows } = yield* db.execute<{
                readonly did_confirm: boolean;
                readonly did_lift: boolean;
                readonly found: boolean;
                readonly pending_signup_state: unknown;
                readonly previous_status: string | null;
                readonly unsubscribed_list_ids: readonly string[];
              }>(confirmSubscriptionQuery(organization, listId, contactId));

              const [outcome] = rows;

              if (outcome === undefined || !outcome.found) {
                return "notFound" as const;
              }

              if (!outcome.did_confirm) {
                return "unchanged" as const;
              }

              const pendingState = Option.getOrNull(
                decodePendingSignupStateOption(outcome.pending_signup_state)
              );

              const upgradedFromSubscribed =
                outcome.previous_status === "subscribed";

              const deferred = yield* applyDeferredSignupState({
                contact,
                db,
                listId,
                organization,
                pendingState,
              });

              const doiArtifactId = yield* recordDoubleOptInArtifact({
                artifactTrackingOptIn: deferred.artifactTrackingOptIn,
                db,
                listId,
                organization,
                random,
              });

              const events: {
                readonly action: string;
                readonly consentArtifactId: string | null;
                readonly contactId: string;
                readonly ipAddress: string | null;
                readonly listId: string | null;
                readonly metadata?: {
                  readonly clickProfilingAllowed: boolean | null;
                  readonly openPixelAllowed: boolean | null;
                  readonly previousClickProfilingAllowed: boolean | null;
                  readonly previousOpenPixelAllowed: boolean | null;
                };
                readonly organizationId: string;
                readonly source: string;
                readonly userAgent: string | null;
              }[] = [];

              if (outcome.did_lift) {
                events.push({
                  action: "opt_out_lifted",
                  consentArtifactId: null,
                  contactId,
                  ipAddress: proof.ipAddress,
                  listId: null,
                  organizationId: organization,
                  source: "double-opt-in",
                  userAgent: proof.userAgent,
                });

                for (const otherListId of outcome.unsubscribed_list_ids) {
                  events.push({
                    action: "unsubscribed",
                    consentArtifactId: null,
                    contactId,
                    ipAddress: proof.ipAddress,
                    listId: otherListId,
                    organizationId: organization,
                    source: "double-opt-in",
                    userAgent: proof.userAgent,
                  });
                }
              }

              events.push({
                action: upgradedFromSubscribed ? "reconfirmed" : "confirmed",
                consentArtifactId: doiArtifactId,
                contactId,
                ipAddress: proof.ipAddress,
                listId,
                organizationId: organization,
                source: "double-opt-in",
                userAgent: proof.userAgent,
              });

              if (deferred.trackingChanged) {
                events.push({
                  action: "tracking_consent_updated",
                  consentArtifactId: doiArtifactId,
                  contactId,
                  ipAddress: proof.ipAddress,
                  listId,
                  metadata: {
                    clickProfilingAllowed: deferred.nextClickProfilingAllowed,
                    openPixelAllowed: deferred.nextOpenPixelAllowed,
                    previousClickProfilingAllowed:
                      contact.clickProfilingAllowed,
                    previousOpenPixelAllowed: contact.openPixelAllowed,
                  },
                  organizationId: organization,
                  source: "double-opt-in",
                  userAgent: proof.userAgent,
                });
              }

              yield* db.insert(contactConsentEvents).values(events);

              if (onConfirmed !== undefined) {
                yield* onConfirmed({
                  contactCreated: pendingState?.contactCreated === true,
                  email: contact.email,
                  upgradedFromSubscribed,
                  writtenFields: deferred.writtenFields,
                });
              }

              return "confirmed" as const;
            })
          )
          .pipe(Effect.orDie),

      confirmationOf: (listId, contactId) =>
        Effect.gen(function* findConfirmation() {
          const organization = yield* currentOrganizationId;

          const { rows } = yield* db.execute<ConfirmationRow>(
            confirmationOfQuery(organization, listId, contactId)
          );

          const [row] = rows;

          if (row === undefined) {
            return Option.none();
          }

          return Option.some({
            brandLogoUrl: resolveSafeBrandLogoUrl(
              row.preference_center_show_brand_logo,
              decodeBrandLogoJson(row.brand_kit_json)
            ),
            email: row.email,
            grievanceOfficerContact: row.grievance_officer_contact,
            listName: row.list_name,
            optedOut: row.opted_out,
            organizationName: row.organization_name,
            pendingUpgrade: row.pending_upgrade,
            privacyNoticeUrl: row.privacy_notice_url,
            recipientLocale: resolveRecipientLocale(
              row.contact_locale ?? row.recipient_locale
            ),
            status: yield* decodeStatus(row.status),
          });
        }).pipe(Effect.orDie),

      pendingFor: (listId, contactId) =>
        Effect.gen(function* findPendingConfirmation() {
          const organization = yield* currentOrganizationId;

          const { rows } = yield* db.execute<PendingConfirmationRow>(
            pendingConfirmationQuery(organization, listId, contactId)
          );

          const [row] = rows;

          if (row === undefined) {
            return Option.none();
          }

          if (row.email_hash === null) {
            const orgKey = yield* getOrganizationSuppressionHashKeyIfPresent(
              db,
              cipher,
              organization
            );

            if (orgKey !== null) {
              const computedHash = computeSuppressionEmailHash(
                orgKey,
                row.email
              );

              const { rows: hashRows } = yield* db.execute<{
                readonly suppressed: boolean;
              }>(
                sql`select exists (select 1 from suppressions x where x.organization_id = ${organization} and x.email_hash = ${computedHash}) as suppressed`
              );

              if (hashRows[0]?.suppressed === true) {
                return Option.none();
              }
            }
          }

          return Option.some({
            body: row.body,
            buttonLabel: row.button_label,
            email: row.email,
            grievanceOfficerContact: row.grievance_officer_contact,
            legalFooter: row.legal_footer,
            listName: row.list_name,
            organizationName: row.organization_name,
            postalAddress: row.postal_address,
            privacyNoticeUrl: row.privacy_notice_url,
            providerConnectionId:
              row.provider_connection_id === null
                ? null
                : ProviderConnectionIdSchema.make(row.provider_connection_id),
            publicPagesDomain: row.public_pages_domain,
            publicPagesDomainVerifiedAt:
              row.public_pages_domain_verified_at === null
                ? null
                : DateTime.fromDateUnsafe(row.public_pages_domain_verified_at),
            recipientLocale: resolveRecipientLocale(row.recipient_locale),
            subject: row.subject,
          });
        }).pipe(Effect.orDie),

      claimDelivery: ({ claimId }) =>
        Effect.gen(function* claimConfirmationDelivery() {
          const organization = yield* currentOrganizationId;

          const { rows } = yield* db.execute<{
            readonly claim_id: string;
          }>(sql`
            insert into confirmation_delivery_claims (
              organization_id,
              claim_id
            )
            values (${organization}, ${claimId})
            on conflict (organization_id, claim_id) do nothing
            returning claim_id
          `);

          return rows.length > 0;
        }).pipe(Effect.orDie),

      releaseClaim: ({ claimId }) =>
        Effect.gen(function* releaseConfirmationClaim() {
          const organization = yield* currentOrganizationId;

          yield* db.execute(sql`
            delete from confirmation_delivery_claims
            where organization_id = ${organization}
              and claim_id = ${claimId}
          `);
        }).pipe(Effect.orDie),

      recordDelivery: (delivery) =>
        db
          .transaction(() =>
            Effect.gen(function* recordConfirmationDelivery() {
              const organization = yield* currentOrganizationId;

              const { rows: lockedContacts } = yield* db.execute<{
                readonly id: string;
              }>(sql`
                select id
                from contacts
                where organization_id = ${organization}
                  and id = ${delivery.contactId}
                for key share
              `);

              if (lockedContacts.length === 0) {
                return;
              }

              yield* db.execute(sql`
                insert into confirmation_deliveries (
                  organization_id,
                  provider_message_id,
                  contact_id,
                  email
                )
                values (
                  ${organization},
                  ${delivery.providerMessageId},
                  ${delivery.contactId},
                  ${delivery.email}
                )
                on conflict (organization_id, provider_message_id) do nothing
              `);
            })
          )
          .pipe(Effect.orDie),

      recordSyncBounce: ({ contactId, email, kind }) =>
        Effect.gen(function* recordConfirmationSyncBounceOuter() {
          const organization = yield* currentOrganizationId;

          const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
            db,
            cipher,
            random,
            organization
          );

          return yield* db
            .transaction(() =>
              Effect.gen(function* recordConfirmationSyncBounce() {
                const { rows: lockedContacts } = yield* db.execute<{
                  readonly id: string;
                }>(sql`
                select id
                from contacts
                where organization_id = ${organization}
                  and id = ${contactId}
                for key share
              `);

                if (lockedContacts.length === 0) {
                  if (kind === "hard-bounce") {
                    yield* suppressErasedHashesForFeedbackBatch(
                      db,
                      random,
                      organization,
                      [
                        {
                          emailHash: computeSuppressionEmailHash(orgKey, email),
                          kind: "hard-bounce",
                        },
                      ]
                    );
                  }

                  return;
                }

                const suffix = yield* newSuppressionId.pipe(
                  Effect.provideService(SecureRandom.SecureRandom, random)
                );

                const syntheticMessageId = `sync-bounce:${suffix}`;
                const isHardBounce = kind === "hard-bounce";
                const hardBouncedAtSql = isHardBounce ? sql`now()` : sql`null`;
                const softBouncedAtSql = isHardBounce ? sql`null` : sql`now()`;

                const { rows } = yield* db.execute<{
                  readonly email: string;
                }>(sql`
                insert into confirmation_deliveries (
                  organization_id,
                  provider_message_id,
                  contact_id,
                  email,
                  hard_bounced_at,
                  soft_bounced_at
                )
                values (
                  ${organization},
                  ${syntheticMessageId},
                  ${contactId},
                  ${email},
                  ${hardBouncedAtSql},
                  ${softBouncedAtSql}
                )
                returning email
              `);

                const [row] = rows;

                if (row !== undefined || kind === "hard-bounce") {
                  yield* suppressAddressForFeedback(
                    db,
                    orgKey,
                    random,
                    organization,
                    row?.email ?? email,
                    kind
                  );
                }
              })
            )
            .pipe(Effect.orDie);
        }),
    };
  })
);
