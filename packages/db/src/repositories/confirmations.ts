import { Confirmations, currentOrganizationId } from "@repo/core";
import {
  EMPTY_CONSENT_PROOF,
  newSuppressionId,
  ProviderConnectionIdSchema,
  SubscriptionStatusSchema,
} from "@repo/domain";
import { and, eq, sql } from "drizzle-orm";
import { Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { suppressAddressForFeedback } from "../helpers/suppression-rules.ts";
import { contactConsentEvents, contacts } from "../schema.ts";

const decodeStatus = Schema.decodeUnknownEffect(SubscriptionStatusSchema);

interface ConfirmationRow {
  readonly organization_name: string;
  readonly list_name: string;
  readonly email: string;
  readonly status: string;
  readonly opted_out: boolean;
}

interface PendingConfirmationRow {
  readonly email: string;
  readonly organization_name: string;
  readonly postal_address: string | null;
  readonly list_name: string;
  readonly subject: string;
  readonly body: string;
  readonly button_label: string;
  readonly provider_connection_id: string | null;
}

const confirmationClaimKey = (listId: string, contactId: string) =>
  `claim:${listId}:${contactId}`;

/**
 * Double opt-in confirmation reads and transitions in Postgres. Every query
 * is scoped to the token or queue message's Organization. A failed query is a
 * defect.
 */
export const ConfirmationsLive = Layer.effect(
  Confirmations,
  Effect.gen(function* confirmationsRepository() {
    const db = yield* Database;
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

              const events: {
                readonly action: string;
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
                  and lower(x.email) = lower(c.email)
              )
          `);

          return Option.map(Option.fromNullishOr(rows[0]), (row) => ({
            body: row.body,
            buttonLabel: row.button_label,
            email: row.email,
            listName: row.list_name,
            organizationName: row.organization_name,
            postalAddress: row.postal_address,
            providerConnectionId:
              row.provider_connection_id === null
                ? null
                : ProviderConnectionIdSchema.make(row.provider_connection_id),
            subject: row.subject,
          }));
        }).pipe(Effect.orDie),

      claimDelivery: ({ contactId, email, listId }) =>
        Effect.gen(function* claimConfirmationDelivery() {
          const organization = yield* currentOrganizationId;
          const claimId = confirmationClaimKey(listId, contactId);

          const { rows } = yield* db.execute<{
            readonly provider_message_id: string;
          }>(sql`
            insert into confirmation_deliveries (
              organization_id,
              provider_message_id,
              contact_id,
              email
            )
            select ${organization}, ${claimId}, c.id, ${email}
            from contacts as c
            where c.organization_id = ${organization}
              and c.id = ${contactId}
            on conflict (organization_id, provider_message_id) do nothing
            returning provider_message_id
          `);

          return rows.length > 0;
        }).pipe(Effect.orDie),

      releaseClaim: ({ contactId, listId }) =>
        Effect.gen(function* releaseConfirmationClaim() {
          const organization = yield* currentOrganizationId;
          const claimId = confirmationClaimKey(listId, contactId);

          yield* db.execute(sql`
            delete from confirmation_deliveries
            where organization_id = ${organization}
              and provider_message_id = ${claimId}
          `);
        }).pipe(Effect.orDie),

      recordDelivery: (delivery) =>
        Effect.gen(function* recordConfirmationDelivery() {
          const organization = yield* currentOrganizationId;

          yield* db.execute(sql`
            insert into confirmation_deliveries (
              organization_id,
              provider_message_id,
              contact_id,
              email
            )
            select ${organization}, ${delivery.providerMessageId}, c.id, ${delivery.email}
            from contacts as c
            where c.organization_id = ${organization}
              and c.id = ${delivery.contactId}
            on conflict (organization_id, provider_message_id) do nothing
          `);
        }).pipe(Effect.orDie),

      recordSyncBounce: ({ contactId, email, kind }) =>
        db
          .transaction(() =>
            Effect.gen(function* recordConfirmationSyncBounce() {
              const organization = yield* currentOrganizationId;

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
                select
                  ${organization},
                  ${syntheticMessageId},
                  c.id,
                  ${email},
                  ${hardBouncedAtSql},
                  ${softBouncedAtSql}
                from contacts as c
                where c.organization_id = ${organization}
                  and c.id = ${contactId}
                returning email
              `);

              const [row] = rows;

              if (row !== undefined || kind === "hard-bounce") {
                yield* suppressAddressForFeedback(
                  db,
                  random,
                  organization,
                  row?.email ?? email,
                  kind
                );
              }
            })
          )
          .pipe(Effect.orDie),
    };
  })
);
