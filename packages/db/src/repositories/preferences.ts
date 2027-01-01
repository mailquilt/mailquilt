import { currentOrganizationId, Preferences } from "@repo/core";
import type { ListId, SubscriptionStatus } from "@repo/domain";
import {
  EMPTY_CONSENT_PROOF,
  ListIdSchema,
  resolveRecipientLocale,
  SubscriptionStatusSchema,
} from "@repo/domain";
import { and, eq, sql } from "drizzle-orm";
import { Effect, Layer, Option, Schema } from "effect";

import { Database } from "../database.ts";
import {
  contactConsentEvents,
  contacts,
  lists,
  organizations,
} from "../schema.ts";

const decodeStatus = Schema.decodeUnknownEffect(SubscriptionStatusSchema);

interface PreferencesRow {
  readonly click_profiling_allowed: boolean | null;
  readonly organization_name: string;
  readonly open_pixel_allowed: boolean | null;
  readonly recipient_locale: string;
  readonly grievance_officer_contact: string | null;
  readonly privacy_notice_url: string | null;
  readonly tracking_privacy_profile: string;
  readonly email: string;
  readonly opted_out: boolean;
  readonly lists: readonly {
    readonly id: string;
    readonly name: string;
    readonly status: string;
  }[];
}

/**
 * The Subscriptions a preferences link changes, in Postgres. Every query is
 * scoped to the link's Organization and touches only Lists the Contact
 * already has a Subscription to. A failed query is a defect.
 */
export const PreferencesLive = Layer.effect(
  Preferences,
  Effect.gen(function* preferencesRepository() {
    const db = yield* Database;

    return {
      preferencesOf: (contactId) =>
        Effect.gen(function* findPreferences() {
          const organization = yield* currentOrganizationId;

          const { rows } = yield* db.execute<PreferencesRow>(sql`
            select
              o.name as organization_name,
              o.recipient_locale,
              o.tracking_privacy_profile,
              o.privacy_notice_url,
              o.grievance_officer_contact,
              c.email,
              c.open_pixel_allowed,
              c.click_profiling_allowed,
              c.opted_out_at is not null as opted_out,
              coalesce(
                (
                  select json_agg(
                    json_build_object(
                      'id', l.id,
                      'name', l.name,
                      'status', case
                        when s.status = 'subscribed'
                          and s.consent_expires_at is not null
                          and s.consent_expires_at <= now()
                        then 'unsubscribed'
                        else s.status
                      end
                    )
                    order by l.name, l.id
                  )
                  from subscriptions s
                  join lists l on l.organization_id = s.organization_id and l.id = s.list_id
                  where s.organization_id = c.organization_id and s.contact_id = c.id
                ),
                '[]'::json
              ) as lists
            from contacts c
            join organizations o on o.id = c.organization_id
            where c.organization_id = ${organization} and c.id = ${contactId}
          `);

          const [row] = rows;

          if (row === undefined) {
            return Option.none();
          }

          const subscribedLists: {
            readonly id: ListId;
            readonly name: string;
            readonly status: SubscriptionStatus;
          }[] = [];

          for (const list of row.lists) {
            subscribedLists.push({
              id: ListIdSchema.make(list.id),
              name: list.name,
              status: yield* decodeStatus(list.status),
            });
          }

          return Option.some({
            clickProfilingAllowed: row.click_profiling_allowed,
            email: row.email,
            grievanceOfficerContact: row.grievance_officer_contact,
            lists: subscribedLists,
            openPixelAllowed: row.open_pixel_allowed,
            optedOut: row.opted_out,
            organizationName: row.organization_name,
            privacyNoticeUrl: row.privacy_notice_url,
            recipientLocale: resolveRecipientLocale(row.recipient_locale),
            trackingPrivacyProfile:
              row.tracking_privacy_profile === "strict_default_off"
                ? ("strict_default_off" as const)
                : ("standard" as const),
          });
        }).pipe(Effect.orDie),

      // WARNING: lock the Contact row FOR NO KEY UPDATE before the single-statement Opt-out lift and Subscription update so concurrent subscribes serialize and each sees committed consent state.
      subscribe: (contactId, listId, rawProof, onSubscribed) =>
        Effect.gen(function* subscribe() {
          const proof = rawProof ?? EMPTY_CONSENT_PROOF;
          const organization = yield* currentOrganizationId;

          return yield* db.transaction(() =>
            Effect.gen(function* subscribeInsideTransaction() {
              const [organizationRow] = yield* db
                .select({ suspendedAt: organizations.suspendedAt })
                .from(organizations)
                .where(eq(organizations.id, organization));

              if (
                organizationRow === undefined ||
                organizationRow.suspendedAt !== null
              ) {
                return false;
              }

              const [contact] = yield* db
                .select({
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
                return false;
              }

              // WARNING: lock every target List row FOR KEY SHARE in ascending ID order (including secondary Lists touched by an Opt-out lift) after Contacts and before updating Subscriptions to avoid AB-BA 40P01 deadlocks with ListsLive.remove.
              yield* db.execute(
                sql`select l.id from lists l where l.organization_id = ${organization} and (l.id = ${listId} or (${contact.optedOutAt !== null} and exists (select 1 from subscriptions s where s.organization_id = l.organization_id and s.contact_id = ${contactId} and s.list_id = l.id and s.status <> 'unsubscribed'))) order by l.id asc for key share of l`
              );

              const { rows } = yield* db.execute<{
                readonly did_lift: boolean;
                readonly did_reconfirm: boolean;
                readonly did_subscribe: boolean;
                readonly unsubscribed_list_ids: readonly string[];
              }>(sql`
                with chosen as (
                  select status, legal_basis
                  from subscriptions
                  where organization_id = ${organization}
                    and contact_id = ${contactId}
                    and list_id = ${listId}
                ),
                lifted as (
                  update contacts set opted_out_at = null, updated_at = now()
                  where organization_id = ${organization}
                    and id = ${contactId}
                    and opted_out_at is not null
                    and exists (select 1 from chosen)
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
                ),
                resubscribed as (
                  update subscriptions
                  set status = 'subscribed',
                      legal_basis = 'express',
                      consent_expires_at = null,
                      consent_expired_recorded_at = null,
                      consent_source = 'preferences',
                      consented_at = now(),
                      updated_at = now()
                  where organization_id = ${organization}
                    and contact_id = ${contactId}
                    and list_id = ${listId}
                    and (
                      status <> 'subscribed'
                      or legal_basis <> 'express'
                      or consent_expires_at is not null
                      or exists (select 1 from lifted)
                    )
                  returning list_id
                )
                select
                  exists(select 1 from lifted) as did_lift,
                  (
                    exists(select 1 from resubscribed)
                    and exists(
                      select 1 from chosen
                      where status = 'subscribed' and legal_basis <> 'express'
                    )
                    and not exists(select 1 from lifted)
                  ) as did_reconfirm,
                  exists(select 1 from resubscribed) as did_subscribe,
                  coalesce(array(select list_id from others order by list_id), '{}'::text[]) as unsubscribed_list_ids
              `);

              const [outcome] = rows;

              if (outcome === undefined) {
                return true;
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
                  source: "preferences",
                  userAgent: proof.userAgent,
                });

                for (const otherListId of outcome.unsubscribed_list_ids) {
                  events.push({
                    action: "unsubscribed",
                    contactId,
                    ipAddress: proof.ipAddress,
                    listId: otherListId,
                    organizationId: organization,
                    source: "preferences",
                    userAgent: proof.userAgent,
                  });
                }
              }

              if (outcome.did_subscribe) {
                events.push({
                  action: outcome.did_reconfirm ? "reconfirmed" : "subscribed",
                  contactId,
                  ipAddress: proof.ipAddress,
                  listId,
                  organizationId: organization,
                  source: "preferences",
                  userAgent: proof.userAgent,
                });
              }

              if (events.length > 0) {
                yield* db.insert(contactConsentEvents).values(events);
              }

              if (outcome.did_subscribe && onSubscribed !== undefined) {
                yield* onSubscribed();
              }

              return true;
            })
          );
        }).pipe(Effect.orDie),

      unsubscribe: (contactId, listId, proof = EMPTY_CONSENT_PROOF) =>
        Effect.gen(function* unsubscribe() {
          const organization = yield* currentOrganizationId;

          return yield* db.transaction(() =>
            Effect.gen(function* unsubscribeInsideTransaction() {
              // WARNING: lock the Contact row first to preserve contacts -> subscriptions lock order and verify existence without a redundant pre-read.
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

              // WARNING: lock the target List row FOR KEY SHARE after Contacts and before updating Subscriptions to avoid AB-BA 40P01 deadlocks with ListsLive.remove.
              yield* db
                .select({ id: lists.id })
                .from(lists)
                .where(
                  and(
                    eq(lists.organizationId, organization),
                    eq(lists.id, listId)
                  )
                )
                .for("key share");

              const { rows } = yield* db.execute<{ readonly list_id: string }>(
                sql`
                update subscriptions set status = 'unsubscribed', updated_at = now()
                where organization_id = ${organization}
                  and contact_id = ${contactId}
                  and list_id = ${listId}
                  and status <> 'unsubscribed'
                returning list_id
              `
              );

              if (rows.length > 0) {
                yield* db.insert(contactConsentEvents).values({
                  action: "unsubscribed",
                  contactId,
                  ipAddress: proof.ipAddress,
                  listId,
                  organizationId: organization,
                  source: "preferences",
                  userAgent: proof.userAgent,
                });

                return "unsubscribed" as const;
              }

              return "unchanged" as const;
            })
          );
        }).pipe(Effect.orDie),

      updateTrackingConsent: (
        contactId,
        allowed,
        proof = EMPTY_CONSENT_PROOF
      ) =>
        Effect.gen(function* savePreferencesTrackingConsent() {
          const organization = yield* currentOrganizationId;

          return yield* db.transaction(() =>
            Effect.gen(function* saveTrackingInsideTx() {
              if (allowed) {
                const [organizationRow] = yield* db
                  .select({ suspendedAt: organizations.suspendedAt })
                  .from(organizations)
                  .where(eq(organizations.id, organization));

                if (
                  organizationRow === undefined ||
                  organizationRow.suspendedAt !== null
                ) {
                  return false;
                }
              }

              const [contact] = yield* db
                .select({
                  clickProfilingAllowed: contacts.clickProfilingAllowed,
                  id: contacts.id,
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
                return false;
              }

              if (
                contact.openPixelAllowed !== allowed ||
                contact.clickProfilingAllowed !== allowed
              ) {
                yield* db
                  .update(contacts)
                  .set({
                    clickProfilingAllowed: allowed,
                    openPixelAllowed: allowed,
                    updatedAt: sql`now()`,
                  })
                  .where(
                    and(
                      eq(contacts.organizationId, organization),
                      eq(contacts.id, contactId)
                    )
                  );

                yield* db.insert(contactConsentEvents).values({
                  action: "tracking_consent_updated",
                  contactId,
                  ipAddress: proof.ipAddress,
                  listId: null,
                  metadata: {
                    clickProfilingAllowed: allowed,
                    openPixelAllowed: allowed,
                    previousClickProfilingAllowed:
                      contact.clickProfilingAllowed,
                    previousOpenPixelAllowed: contact.openPixelAllowed,
                  },
                  organizationId: organization,
                  source: "preferences",
                  userAgent: proof.userAgent,
                });
              }

              return true;
            })
          );
        }).pipe(Effect.orDie),
    };
  })
);
