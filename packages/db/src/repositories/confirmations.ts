import {
  Confirmations,
  CredentialCipher,
  currentOrganizationId,
} from "@repo/core";
import {
  ContactFieldTypeSchema,
  EMPTY_CONSENT_PROOF,
  newSuppressionId,
  ProviderConnectionIdSchema,
  resolveConfirmationEmailCopy,
  resolveRecipientLocale,
  SignupFormFieldsSchema,
  SubscriptionStatusSchema,
} from "@repo/domain";
import type {
  ConsentArtifactCollectedField,
  ConsentArtifactPayload,
} from "@repo/domain";
import { and, eq, inArray, sql } from "drizzle-orm";
import { Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { recordConsentArtifact } from "../helpers/consent-artifacts.ts";
import { getOrCreateOrganizationSuppressionHashKey } from "../helpers/suppression-hash.ts";
import { suppressAddressForFeedback } from "../helpers/suppression-rules.ts";
import {
  contactConsentEvents,
  contactFields,
  contacts,
  lists,
  organizations,
} from "../schema.ts";

const decodeStatus = Schema.decodeUnknownEffect(SubscriptionStatusSchema);
const decodeFieldType = Schema.decodeUnknownSync(ContactFieldTypeSchema);

interface ConfirmationRow {
  readonly organization_name: string;
  readonly list_name: string;
  readonly email: string;
  readonly status: string;
  readonly opted_out: boolean;
  readonly recipient_locale: string;
}

interface PendingConfirmationRow {
  readonly email: string;
  readonly organization_name: string;
  readonly postal_address: string | null;
  readonly legal_footer: string | null;
  readonly privacy_notice_url: string | null;
  readonly grievance_officer_contact: string | null;
  readonly recipient_locale: string;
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
      // WARNING: lock the Contact row before touching Subscriptions to match `PreferencesLive.subscribe` and prevent 40P01 deadlocks; confirming a pending Subscription, recording consent, and lifting an Opt-out happen together in one transaction.
      confirm: (listId, contactId, rawProof, onConfirmed) =>
        db
          .transaction(() =>
            Effect.gen(function* confirmSubscription() {
              const proof = rawProof ?? EMPTY_CONSENT_PROOF;
              const organization = yield* currentOrganizationId;

              const [contact] = yield* db
                .select({ id: contacts.id })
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

              const { rows } = yield* db.execute<{
                readonly did_confirm: boolean;
                readonly did_lift: boolean;
                readonly found: boolean;
                readonly unsubscribed_list_ids: readonly string[];
              }>(sql`
                with existing as (
                  select status
                  from subscriptions
                  where organization_id = ${organization}
                    and list_id = ${listId}
                    and contact_id = ${contactId}
                ),
                confirmed as (
                  update subscriptions
                  set status = 'subscribed',
                      legal_basis = 'express',
                      consent_expires_at = null,
                      consent_expired_recorded_at = null,
                      consent_source = 'double-opt-in',
                      consented_at = now(),
                      updated_at = now()
                  where organization_id = ${organization}
                    and list_id = ${listId}
                    and contact_id = ${contactId}
                    and status = 'pending'
                  returning list_id
                ),
                lifted as (
                  update contacts set opted_out_at = null, updated_at = now()
                  where organization_id = ${organization}
                    and id = ${contactId}
                    and opted_out_at is not null
                    and exists (select 1 from confirmed)
                  returning id
                ),
                others as (
                  update subscriptions set status = 'unsubscribed', updated_at = now()
                  where organization_id = ${organization}
                    and contact_id = ${contactId}
                    and list_id <> ${listId}
                    and status <> 'unsubscribed'
                    and exists (select 1 from lifted)
                  returning list_id
                )
                select
                  exists(select 1 from existing) as found,
                  exists(select 1 from confirmed) as did_confirm,
                  exists(select 1 from lifted) as did_lift,
                  coalesce(array(select list_id from others order by list_id), '{}'::text[]) as unsubscribed_list_ids
              `);

              const [outcome] = rows;

              if (outcome === undefined || !outcome.found) {
                return "notFound" as const;
              }

              if (!outcome.did_confirm) {
                return "unchanged" as const;
              }

              const [listContext] = yield* db
                .select({
                  confirmationBody: lists.confirmationBody,
                  confirmationButtonLabel: lists.confirmationButtonLabel,
                  confirmationSubject: lists.confirmationSubject,
                  consentText: lists.signupFormConsentText,
                  fields: lists.signupFormFields,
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

              let doiArtifactId: string | null = null;

              if (listContext !== undefined) {
                const locale = resolveRecipientLocale(
                  listContext.recipientLocale
                );

                const configuredFields = Option.getOrElse(
                  Schema.decodeUnknownOption(SignupFormFieldsSchema)(
                    listContext.fields
                  ),
                  () => []
                );

                const fieldKeys = configuredFields.map(
                  (field) => field.fieldKey
                );

                const fieldDefs =
                  fieldKeys.length === 0
                    ? []
                    : yield* db
                        .select({
                          key: contactFields.key,
                          name: contactFields.name,
                          type: contactFields.type,
                        })
                        .from(contactFields)
                        .where(
                          and(
                            eq(contactFields.organizationId, organization),
                            inArray(contactFields.key, fieldKeys)
                          )
                        );

                const defByKey = new Map(
                  fieldDefs.map((def) => [def.key, def])
                );

                const collectedFields: ConsentArtifactCollectedField[] = [
                  {
                    key: "email",
                    label: "Email address",
                    required: true,
                    type: "email",
                  },
                  ...configuredFields.flatMap((field) => {
                    const def = defByKey.get(field.fieldKey);

                    if (def === undefined) {
                      return [];
                    }

                    return [
                      {
                        key: def.key,
                        label: field.label ?? def.name,
                        required: field.required,
                        type: decodeFieldType(def.type),
                      },
                    ];
                  }),
                ];

                const localizedCopy = resolveConfirmationEmailCopy(
                  {
                    body: listContext.confirmationBody,
                    buttonLabel: listContext.confirmationButtonLabel,
                    subject: listContext.confirmationSubject,
                  },
                  locale
                );

                const payload: ConsentArtifactPayload = {
                  additionalLists: [],
                  collectedFields,
                  confirmationEmail: localizedCopy,
                  consentText: listContext.consentText,
                  grievanceOfficerContact: listContext.grievanceOfficerContact,
                  kind: "double_opt_in",
                  legalFooter: listContext.legalFooter,
                  listId,
                  listName: listContext.name,
                  locale,
                  privacyNoticeUrl: listContext.privacyNoticeUrl,
                  version: 1,
                };

                doiArtifactId = yield* recordConsentArtifact(
                  db,
                  random,
                  organization,
                  payload
                );
              }

              const events: {
                readonly action: string;
                readonly consentArtifactId: string | null;
                readonly contactId: string;
                readonly ipAddress: string | null;
                readonly listId: string | null;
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
                action: "confirmed",
                consentArtifactId: doiArtifactId,
                contactId,
                ipAddress: proof.ipAddress,
                listId,
                organizationId: organization,
                source: "double-opt-in",
                userAgent: proof.userAgent,
              });

              yield* db.insert(contactConsentEvents).values(events);

              if (onConfirmed !== undefined) {
                yield* onConfirmed();
              }

              return "confirmed" as const;
            })
          )
          .pipe(Effect.orDie),

      confirmationOf: (listId, contactId) =>
        Effect.gen(function* findConfirmation() {
          const organization = yield* currentOrganizationId;

          const { rows } = yield* db.execute<ConfirmationRow>(sql`
            select
              o.name as organization_name,
              o.recipient_locale,
              l.name as list_name,
              c.email,
              s.status,
              c.opted_out_at is not null as opted_out
            from subscriptions s
            join organizations o on o.id = s.organization_id
            join lists l on l.organization_id = s.organization_id and l.id = s.list_id
            join contacts c on c.organization_id = s.organization_id and c.id = s.contact_id
            where s.organization_id = ${organization}
              and s.list_id = ${listId}
              and s.contact_id = ${contactId}
          `);

          const [row] = rows;

          if (row === undefined) {
            return Option.none();
          }

          return Option.some({
            email: row.email,
            listName: row.list_name,
            optedOut: row.opted_out,
            organizationName: row.organization_name,
            recipientLocale: resolveRecipientLocale(row.recipient_locale),
            status: yield* decodeStatus(row.status),
          });
        }).pipe(Effect.orDie),

      pendingFor: (listId, contactId) =>
        Effect.gen(function* findPendingConfirmation() {
          const organization = yield* currentOrganizationId;

          const { rows } = yield* db.execute<PendingConfirmationRow>(sql`
            select
              c.email,
              o.name as organization_name,
              o.postal_address,
              o.legal_footer,
              o.privacy_notice_url,
              o.grievance_officer_contact,
              o.recipient_locale,
              l.name as list_name,
              l.confirmation_subject as subject,
              l.confirmation_body as body,
              l.confirmation_button_label as button_label,
              coalesce(
                l.confirmation_provider_connection_id,
                (
                  select pc.id from provider_connections pc
                  where pc.organization_id = l.organization_id
                  order by pc.default_for_campaigns desc, pc.created_at asc, pc.id asc
                  limit 1
                )
              ) as provider_connection_id
            from subscriptions s
            join organizations o on o.id = s.organization_id
            join lists l on l.organization_id = s.organization_id and l.id = s.list_id
            join contacts c on c.organization_id = s.organization_id and c.id = s.contact_id
            where s.organization_id = ${organization}
              and s.list_id = ${listId}
              and s.contact_id = ${contactId}
              and o.suspended_at is null
              and s.status = 'pending'
              and c.opted_out_at is null
              and not exists (
                select 1 from suppressions x
                where x.organization_id = c.organization_id
                  and (
                    lower(x.email) = lower(c.email)
                    or (
                      x.email_hash is not null
                      and c.email_hash is not null
                      and x.email_hash = c.email_hash
                    )
                  )
              )
          `);

          return Option.map(Option.fromNullishOr(rows[0]), (row) => ({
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
            recipientLocale: resolveRecipientLocale(row.recipient_locale),
            subject: row.subject,
          }));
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
                    yield* suppressAddressForFeedback(
                      db,
                      orgKey,
                      random,
                      organization,
                      email,
                      kind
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
