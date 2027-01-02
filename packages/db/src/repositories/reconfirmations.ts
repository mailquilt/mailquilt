import {
  CredentialCipher,
  currentOrganizationId,
  Reconfirmations,
} from "@repo/core";
import {
  ConsentLegalBasisSchema,
  EMPTY_CONSENT_PROOF,
  ProviderConnectionIdSchema,
  resolveRecipientLocale,
  SubscriptionStatusSchema,
} from "@repo/domain";
import type { ConsentArtifactPayload, OrganizationId } from "@repo/domain";
import { and, eq, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { recordConsentArtifact } from "../helpers/consent-artifacts.ts";
import {
  computeSuppressionEmailHash,
  getOrganizationSuppressionHashKeyIfPresent,
} from "../helpers/suppression-hash.ts";
import {
  contactConsentEvents,
  contacts,
  lists,
  organizations,
} from "../schema.ts";

const decodeStatus = Schema.decodeUnknownEffect(SubscriptionStatusSchema);
const decodeLegalBasis = Schema.decodeUnknownEffect(ConsentLegalBasisSchema);

interface ReconfirmRow {
  readonly already_reconfirmed: boolean;
  readonly consent_expires_at: Date | null;
  readonly email: string;
  readonly email_hash: string | null;
  readonly grievance_officer_contact: string | null;
  readonly legal_basis: string;
  readonly list_name: string;
  readonly opted_out: boolean;
  readonly organization_name: string;
  readonly privacy_notice_url: string | null;
  readonly recipient_locale: string;
  readonly status: string;
  readonly suppressed: boolean;
}

interface ReconfirmSendRow {
  readonly consent_expires_at: Date | null;
  readonly email: string;
  readonly email_hash: string | null;
  readonly grievance_officer_contact: string | null;
  readonly legal_basis: string;
  readonly legal_footer: string | null;
  readonly list_name: string;
  readonly opted_out: boolean;
  readonly organization_name: string;
  readonly postal_address: string | null;
  readonly privacy_notice_url: string | null;
  readonly provider_connection_id: string | null;
  readonly public_pages_domain: string | null;
  readonly public_pages_domain_verified_at: Date | null;
  readonly recipient_locale: string;
  readonly server_now_micros: string;
  readonly status: string;
  readonly suppressed: boolean;
}

const isSuppressedForContact = (
  organization: string,
  email: string,
  emailHash: string | null
) =>
  sql`exists (select 1 from suppressions x where x.organization_id = ${organization} and (lower(x.email) = lower(${email}) or (x.email_hash is not null and ${emailHash}::text is not null and x.email_hash = ${emailHash})))`;

const SUPPRESSED_JOIN_SQL = sql`exists (select 1 from suppressions x where x.organization_id = c.organization_id and (lower(x.email) = lower(c.email) or (x.email_hash is not null and c.email_hash is not null and x.email_hash = c.email_hash)))`;

const toNullableUtc = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

/**
 * Postgres implementation of `Reconfirmations`. Atomically upgrades an
 * implied-consent Subscription to `express`, clears `consent_expires_at`,
 * freezes a `consent_artifacts` snapshot (`kind: "reconfirm"`), and appends a
 * `reconfirmed` entry to `contact_consent_events`.
 */
export const ReconfirmationsLive = Layer.effect(
  Reconfirmations,
  Effect.gen(function* reconfirmationsRepository() {
    const db = yield* Database;
    const cipher = yield* CredentialCipher;
    const random = yield* SecureRandom.SecureRandom;

    const isLegacyNullHashSuppressed = (
      organization: OrganizationId,
      email: string
    ) =>
      Effect.gen(function* checkLegacyNullHashSuppression() {
        const orgKey = yield* getOrganizationSuppressionHashKeyIfPresent(
          db,
          cipher,
          organization
        );

        if (orgKey === null) {
          return false;
        }

        const computedHash = computeSuppressionEmailHash(orgKey, email);

        const { rows } = yield* db.execute<{ readonly suppressed: boolean }>(
          sql`select exists (select 1 from suppressions x where x.organization_id = ${organization} and x.email_hash = ${computedHash}) as suppressed`
        );

        return rows[0]?.suppressed === true;
      });

    return {
      reconfirm: (listId, contactId, rawProof, tokenIssuedAtMicros) =>
        Effect.gen(function* reconfirmSubscription() {
          const organization = yield* currentOrganizationId;

          const orgKey = yield* getOrganizationSuppressionHashKeyIfPresent(
            db,
            cipher,
            organization
          );

          return yield* db.transaction(() =>
            Effect.gen(function* reconfirmSubscriptionTx() {
              const proof = rawProof ?? EMPTY_CONSENT_PROOF;

              const [organizationRow] = yield* db
                .select({ suspendedAt: organizations.suspendedAt })
                .from(organizations)
                .where(eq(organizations.id, organization));

              if (
                organizationRow === undefined ||
                organizationRow.suspendedAt !== null
              ) {
                return "notFound" as const;
              }

              const [contact] = yield* db
                .select({
                  email: contacts.email,
                  emailHash: contacts.emailHash,
                  id: contacts.id,
                  optedOutAt: contacts.optedOutAt,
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

              if (contact.optedOutAt !== null) {
                return "notEligible" as const;
              }

              // WARNING: lock the target List row FOR KEY SHARE after Contacts and before updating Subscriptions to match ContactsLive and avoid AB-BA 40P01 deadlocks with ListsLive.remove.
              const [targetList] = yield* db
                .select({ id: lists.id })
                .from(lists)
                .where(
                  and(
                    eq(lists.organizationId, organization),
                    eq(lists.id, listId)
                  )
                )
                .for("key share");

              if (targetList === undefined) {
                return "notFound" as const;
              }

              const effectiveEmailHash =
                contact.emailHash ??
                (orgKey === null
                  ? null
                  : computeSuppressionEmailHash(orgKey, contact.email));

              const { rows: suppressionRows } = yield* db.execute<{
                readonly suppressed: boolean;
              }>(
                sql`select ${isSuppressedForContact(organization, contact.email, effectiveEmailHash)} as suppressed`
              );

              if (suppressionRows[0]?.suppressed === true) {
                return "notEligible" as const;
              }

              if (tokenIssuedAtMicros !== undefined) {
                const issuedAtMicrosStr = tokenIssuedAtMicros.toString();

                const { rows: priorEventRows } = yield* db.execute<{
                  readonly already_used: boolean;
                }>(
                  sql`select exists (select 1 from contact_consent_events e where e.organization_id = ${organization} and e.contact_id = ${contactId} and e.list_id = ${listId} and e.action in ('reconfirmed', 'unsubscribed') and e.occurred_at > ('epoch'::timestamptz + (${issuedAtMicrosStr}::bigint * interval '1 microsecond'))) as already_used`
                );

                if (priorEventRows[0]?.already_used === true) {
                  return "notEligible" as const;
                }
              }

              const { rows } = yield* db.execute<{
                readonly did_reconfirm: boolean;
                readonly found: boolean;
                readonly legal_basis: string | null;
                readonly status: string | null;
              }>(sql`
                with existing as (
                  select status, legal_basis
                  from subscriptions
                  where organization_id = ${organization}
                    and list_id = ${listId}
                    and contact_id = ${contactId}
                ),
                updated as (
                  update subscriptions
                  set status = 'subscribed',
                      legal_basis = 'express',
                      consent_expires_at = null,
                      consent_expired_recorded_at = null,
                      consent_source = 'reconfirm-link',
                      consented_at = now(),
                      updated_at = now()
                  where organization_id = ${organization}
                    and list_id = ${listId}
                    and contact_id = ${contactId}
                    and status = 'subscribed'
                    and legal_basis <> 'express'
                  returning list_id
                )
                select
                  exists(select 1 from existing) as found,
                  (select status from existing limit 1) as status,
                  (select legal_basis from existing limit 1) as legal_basis,
                  exists(select 1 from updated) as did_reconfirm
              `);

              const [outcome] = rows;

              if (outcome === undefined || !outcome.found) {
                return "notFound" as const;
              }

              if (outcome.status !== "subscribed") {
                return "notEligible" as const;
              }

              if (!outcome.did_reconfirm) {
                return outcome.legal_basis === "express"
                  ? ("alreadyExpress" as const)
                  : ("notEligible" as const);
              }

              const [listContext] = yield* db
                .select({
                  grievanceOfficerContact:
                    organizations.grievanceOfficerContact,
                  legalFooter: organizations.legalFooter,
                  name: lists.name,
                  privacyNoticeUrl: organizations.privacyNoticeUrl,
                  recipientLocale: organizations.recipientLocale,
                })
                .from(lists)
                .innerJoin(
                  organizations,
                  eq(organizations.id, lists.organizationId)
                )
                .where(
                  and(
                    eq(lists.organizationId, organization),
                    eq(lists.id, listId)
                  )
                );

              let artifactId: string | null = null;

              if (listContext !== undefined) {
                const locale = resolveRecipientLocale(
                  listContext.recipientLocale
                );

                const payload: ConsentArtifactPayload = {
                  additionalLists: [],
                  collectedFields: [
                    {
                      key: "email",
                      label: "Email address",
                      required: true,
                      type: "email",
                    },
                  ],
                  confirmationEmail: null,
                  consentText:
                    "Subscriber confirmed express consent via re-confirmation link.",
                  grievanceOfficerContact: listContext.grievanceOfficerContact,
                  kind: "reconfirm",
                  legalFooter: listContext.legalFooter,
                  listId,
                  listName: listContext.name,
                  locale,
                  privacyNoticeUrl: listContext.privacyNoticeUrl,
                  version: 1,
                };

                artifactId = yield* recordConsentArtifact(
                  db,
                  random,
                  organization,
                  payload
                );
              }

              yield* db.insert(contactConsentEvents).values({
                action: "reconfirmed",
                consentArtifactId: artifactId,
                contactId,
                ipAddress: proof.ipAddress,
                listId,
                organizationId: organization,
                source: "reconfirm-link",
                userAgent: proof.userAgent,
              });

              return "reconfirmed" as const;
            })
          );
        }).pipe(Effect.orDie),

      reconfirmationOf: (listId, contactId, tokenIssuedAtMicros) =>
        Effect.gen(function* findReconfirmation() {
          const organization = yield* currentOrganizationId;

          const issuedAtMicrosStr =
            tokenIssuedAtMicros === undefined
              ? null
              : tokenIssuedAtMicros.toString();

          const { rows } = yield* db.execute<ReconfirmRow>(sql`
select o.name as organization_name, o.recipient_locale, o.privacy_notice_url, o.grievance_officer_contact,
l.name as list_name, c.email, c.email_hash, s.status, s.legal_basis, s.consent_expires_at,
c.opted_out_at is not null as opted_out,
${SUPPRESSED_JOIN_SQL} as suppressed,
case when ${issuedAtMicrosStr}::bigint is null then false else exists (
select 1 from contact_consent_events e
where e.organization_id = s.organization_id and e.contact_id = s.contact_id
and e.list_id = s.list_id and e.action in ('reconfirmed', 'unsubscribed')
and e.occurred_at > ('epoch'::timestamptz + (${issuedAtMicrosStr}::bigint * interval '1 microsecond'))) end as already_reconfirmed
from subscriptions s
join organizations o on o.id = s.organization_id
join lists l on l.organization_id = s.organization_id and l.id = s.list_id
join contacts c on c.organization_id = s.organization_id and c.id = s.contact_id
where s.organization_id = ${organization} and s.list_id = ${listId} and s.contact_id = ${contactId} and o.suspended_at is null`);

          const [row] = rows;

          if (row === undefined) {
            return Option.none();
          }

          const suppressed =
            row.suppressed ||
            (row.email_hash === null &&
              (yield* isLegacyNullHashSuppressed(organization, row.email)));

          return Option.some({
            alreadyReconfirmed: row.already_reconfirmed,
            consentExpiresAt: toNullableUtc(row.consent_expires_at),
            email: row.email,
            grievanceOfficerContact: row.grievance_officer_contact,
            legalBasis: yield* decodeLegalBasis(row.legal_basis),
            listName: row.list_name,
            optedOut: row.opted_out,
            organizationName: row.organization_name,
            privacyNoticeUrl: row.privacy_notice_url,
            recipientLocale: resolveRecipientLocale(row.recipient_locale),
            status: yield* decodeStatus(row.status),
            suppressed,
          });
        }).pipe(Effect.orDie),

      targetForSend: (listId, contactId) =>
        Effect.gen(function* findReconfirmationTarget() {
          const organization = yield* currentOrganizationId;

          const { rows } = yield* db.execute<ReconfirmSendRow>(sql`
select floor(extract(epoch from now()) * 1000000)::bigint::text as server_now_micros,
c.email, c.email_hash, o.name as organization_name, o.postal_address,
o.legal_footer, o.recipient_locale, o.privacy_notice_url, o.grievance_officer_contact,
o.public_pages_domain, o.public_pages_domain_verified_at,
l.name as list_name, s.status, s.legal_basis, s.consent_expires_at,
c.opted_out_at is not null as opted_out,
${SUPPRESSED_JOIN_SQL} as suppressed,
coalesce(l.confirmation_provider_connection_id, (
select pc.id from provider_connections pc where pc.organization_id = l.organization_id
order by pc.default_for_campaigns desc, pc.created_at asc, pc.id asc limit 1)) as provider_connection_id
from subscriptions s
join organizations o on o.id = s.organization_id
join lists l on l.organization_id = s.organization_id and l.id = s.list_id
join contacts c on c.organization_id = s.organization_id and c.id = s.contact_id
where s.organization_id = ${organization} and s.list_id = ${listId} and s.contact_id = ${contactId} and o.suspended_at is null`);

          const [row] = rows;

          if (row === undefined) {
            return Option.none();
          }

          const suppressed =
            row.suppressed ||
            (row.email_hash === null &&
              (yield* isLegacyNullHashSuppressed(organization, row.email)));

          return Option.some({
            consentExpiresAt: toNullableUtc(row.consent_expires_at),
            email: row.email,
            grievanceOfficerContact: row.grievance_officer_contact,
            legalBasis: yield* decodeLegalBasis(row.legal_basis),
            legalFooter: row.legal_footer,
            listName: row.list_name,
            optedOut: row.opted_out,
            organizationName: row.organization_name,
            postalAddress: row.postal_address,
            privacyNoticeUrl: row.privacy_notice_url,
            providerConnectionId:
              row.provider_connection_id === null
                ? null
                : ProviderConnectionIdSchema.make(row.provider_connection_id),
            publicPagesDomain: row.public_pages_domain,
            publicPagesDomainVerifiedAt: toNullableUtc(
              row.public_pages_domain_verified_at
            ),
            recipientLocale: resolveRecipientLocale(row.recipient_locale),
            serverNowMicros: BigInt(row.server_now_micros),
            status: yield* decodeStatus(row.status),
            suppressed,
          });
        }).pipe(Effect.orDie),
    };
  })
);
