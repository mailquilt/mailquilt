import { currentOrganizationId, Preferences } from "@repo/core";
import type { ListId, SnoozePresetDay, SubscriptionStatus } from "@repo/domain";
import {
  DEFAULT_SNOOZE_PRESETS_DAYS,
  EmailFrequencySchema,
  EMPTY_CONSENT_PROOF,
  isSafeBrandLogoUrl,
  ListIdSchema,
  newSubscriptionId,
  resolveRecipientLocale,
  SnoozePresetDaySchema,
  SubscriptionStatusSchema,
} from "@repo/domain";
import { and, eq, isNull, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import {
  contactConsentEvents,
  contacts,
  lists,
  organizations,
} from "../schema.ts";

const decodeStatus = Schema.decodeUnknownEffect(SubscriptionStatusSchema);

const decodeEmailFrequency = Schema.decodeUnknownEffect(EmailFrequencySchema);

const decodeSnoozePreset = Schema.decodeUnknownOption(SnoozePresetDaySchema);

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

const decodeSnoozePresets = (raw: readonly number[] | null | undefined) => {
  if (raw === null || raw === undefined || raw.length === 0) {
    return DEFAULT_SNOOZE_PRESETS_DAYS;
  }

  const parsed: SnoozePresetDay[] = [];

  for (const value of raw) {
    const decoded = decodeSnoozePreset(value);

    if (Option.isSome(decoded) && !parsed.includes(decoded.value)) {
      parsed.push(decoded.value);
    }
  }

  return parsed.length > 0 ? parsed : DEFAULT_SNOOZE_PRESETS_DAYS;
};

interface PreferencesRow {
  readonly brand_kit_json: unknown;
  readonly click_profiling_allowed: boolean | null;
  readonly contact_locale: string | null;
  readonly email_frequency: string;
  readonly organization_name: string;
  readonly open_pixel_allowed: boolean | null;
  readonly preference_center_show_brand_logo: boolean;
  readonly preference_center_show_frequency: boolean;
  readonly recipient_locale: string;
  readonly grievance_officer_contact: string | null;
  readonly privacy_notice_url: string | null;
  readonly snooze_presets_days: readonly number[] | null;
  readonly snoozed_until: Date | null;
  readonly tracking_privacy_profile: string;
  readonly email: string;
  readonly opted_out: boolean;
  readonly lists: readonly {
    readonly description: string | null;
    readonly id: string;
    readonly name: string;
    readonly public_topic: boolean;
    readonly status: string;
  }[];
}

/**
 * The Subscriptions, public Topics, Snooze state, and email frequency a
 * preferences link changes, in Postgres. Every query is scoped to the link's
 * Organization and touches only public Topics (`public_topic_enabled = true`)
 * or Lists the Contact already has a Subscription to. A failed query is a
 * defect.
 */
export const PreferencesLive = Layer.effect(
  Preferences,
  Effect.gen(function* preferencesRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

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
              o.brand_kit_json,
              o.snooze_presets_days,
              o.preference_center_show_frequency,
              o.preference_center_show_brand_logo,
              c.email,
              c.locale as contact_locale,
              c.snoozed_until,
              c.email_frequency,
              c.open_pixel_allowed,
              c.click_profiling_allowed,
              c.opted_out_at is not null as opted_out,
              coalesce(
                (
                  select json_agg(
                    json_build_object(
                      'id', l.id,
                      'name', l.name,
                      'description', case when l.public_topic_enabled then l.public_topic_description else null end,
                      'public_topic', l.public_topic_enabled,
                      'status', case
                        when s.id is null then 'not_subscribed'
                        when s.status = 'subscribed'
                          and s.consent_expires_at is not null
                          and s.consent_expires_at <= now()
                        then 'unsubscribed'
                        else s.status
                      end
                    )
                    order by l.name, l.id
                  )
                  from lists l
                  left join subscriptions s
                    on s.organization_id = l.organization_id
                    and s.list_id = l.id
                    and s.contact_id = c.id
                  where l.organization_id = c.organization_id
                    and (l.public_topic_enabled or s.id is not null)
                ),
                '[]'::json
              ) as lists
            from contacts c
            join organizations o on o.id = c.organization_id
            where c.organization_id = ${organization}
              and c.id = ${contactId}
              and o.deleting_at is null
          `);

          const [row] = rows;

          if (row === undefined) {
            return Option.none();
          }

          const subscribedLists: {
            readonly description: string | null;
            readonly id: ListId;
            readonly name: string;
            readonly publicTopic: boolean;
            readonly status: SubscriptionStatus | "not_subscribed";
          }[] = [];

          for (const list of row.lists) {
            subscribedLists.push({
              description: list.description,
              id: ListIdSchema.make(list.id),
              name: list.name,
              publicTopic: list.public_topic,
              status:
                list.status === "not_subscribed"
                  ? "not_subscribed"
                  : yield* decodeStatus(list.status),
            });
          }

          const emailFrequency = yield* decodeEmailFrequency(
            row.email_frequency
          );

          return Option.some({
            brandLogoUrl: resolveSafeBrandLogoUrl(
              row.preference_center_show_brand_logo,
              decodeBrandLogoJson(row.brand_kit_json)
            ),
            clickProfilingAllowed: row.click_profiling_allowed,
            email: row.email,
            emailFrequency,
            grievanceOfficerContact: row.grievance_officer_contact,
            lists: subscribedLists,
            openPixelAllowed: row.open_pixel_allowed,
            optedOut: row.opted_out,
            organizationName: row.organization_name,
            preferenceCenterShowBrandLogo:
              row.preference_center_show_brand_logo,
            preferenceCenterShowFrequency: row.preference_center_show_frequency,
            privacyNoticeUrl: row.privacy_notice_url,
            recipientLocale: resolveRecipientLocale(
              row.contact_locale ?? row.recipient_locale
            ),
            snoozePresetsDays: decodeSnoozePresets(row.snooze_presets_days),
            snoozedUntil:
              row.snoozed_until === null
                ? null
                : DateTime.fromDateUnsafe(row.snoozed_until),
            trackingPrivacyProfile:
              row.tracking_privacy_profile === "strict_default_off"
                ? ("strict_default_off" as const)
                : ("standard" as const),
          });
        }).pipe(Effect.orDie),

      // WARNING: lock the Contact row FOR NO KEY UPDATE before the single-statement Opt-out lift and Subscription upsert so concurrent subscribes serialize and each sees committed consent state.
      subscribe: (contactId, listId, rawProof, onSubscribed) =>
        Effect.gen(function* subscribe() {
          const proof = rawProof ?? EMPTY_CONSENT_PROOF;
          const organization = yield* currentOrganizationId;
          const subscriptionId = yield* withRandom(newSubscriptionId);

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
                allowed as (
                  select l.id
                  from lists l
                  where l.organization_id = ${organization}
                    and l.id = ${listId}
                    and (l.public_topic_enabled or exists (select 1 from chosen))
                ),
                lifted as (
                  update contacts set opted_out_at = null, updated_at = now()
                  where organization_id = ${organization}
                    and id = ${contactId}
                    and opted_out_at is not null
                    and exists (select 1 from allowed)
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
                  insert into subscriptions (
                    id,
                    organization_id,
                    list_id,
                    contact_id,
                    status,
                    legal_basis,
                    consent_expires_at,
                    consent_expired_recorded_at,
                    consent_source,
                    consented_at,
                    created_at,
                    updated_at
                  )
                  select
                    ${subscriptionId},
                    ${organization},
                    ${listId},
                    ${contactId},
                    'subscribed',
                    'express',
                    null,
                    null,
                    'preferences',
                    now(),
                    now(),
                    now()
                  where exists (select 1 from allowed)
                  on conflict (list_id, contact_id) do update
                  set status = 'subscribed',
                      legal_basis = 'express',
                      consent_expires_at = null,
                      consent_expired_recorded_at = null,
                      consent_source = 'preferences',
                      consented_at = now(),
                      updated_at = now()
                  where subscriptions.status <> 'subscribed'
                    or subscriptions.legal_basis <> 'express'
                    or subscriptions.consent_expires_at is not null
                    or exists (select 1 from lifted)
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
              const [organizationRow] = yield* db
                .select({ id: organizations.id })
                .from(organizations)
                .where(
                  and(
                    eq(organizations.id, organization),
                    isNull(organizations.deletingAt)
                  )
                )
                .limit(1);

              if (organizationRow === undefined) {
                return "notFound" as const;
              }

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
              const [organizationRow] = yield* db
                .select({
                  deletingAt: organizations.deletingAt,
                  suspendedAt: organizations.suspendedAt,
                })
                .from(organizations)
                .where(eq(organizations.id, organization));

              if (
                organizationRow === undefined ||
                organizationRow.deletingAt !== null ||
                (allowed && organizationRow.suspendedAt !== null)
              ) {
                return false;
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

      snooze: (contactId, days, options) =>
        Effect.gen(function* snoozeContact() {
          const organization = yield* currentOrganizationId;
          const proof = options?.proof ?? EMPTY_CONSENT_PROOF;
          const source = options?.source ?? "preferences";

          return yield* db.transaction(() =>
            Effect.gen(function* snoozeInsideTx() {
              const { rows: orgRows } = yield* db.execute<{
                readonly allowed: boolean;
              }>(sql`
                select (
                  ${source !== "preferences"}
                  or ${days}::int = any(snooze_presets_days)
                ) as allowed
                from organizations
                where id = ${organization}
                  and deleting_at is null
              `);

              const [orgRow] = orgRows;

              if (orgRow === undefined || !orgRow.allowed) {
                return Option.none();
              }

              const [contact] = yield* db
                .select({
                  id: contacts.id,
                  optedOutAt: contacts.optedOutAt,
                  snoozedUntil: contacts.snoozedUntil,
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
                return Option.none();
              }

              const previousSnoozedUntil =
                contact.snoozedUntil === null
                  ? null
                  : DateTime.fromDateUnsafe(contact.snoozedUntil);

              if (contact.optedOutAt !== null) {
                return Option.some({
                  changed: false,
                  snoozedUntil: previousSnoozedUntil,
                });
              }

              const { rows } = yield* db.execute<{
                readonly snoozed_until: Date;
              }>(sql`
                with next_deadline as (
                  select
                    case
                      when ${source} = 'unsubscribe-link' then
                        least(
                          greatest(
                            coalesce(c.snoozed_until, now()),
                            now() + make_interval(days => ${days})
                          ),
                          now() + interval '365 days'
                        )
                      else
                        least(
                          greatest(coalesce(c.snoozed_until, now()), now())
                            + make_interval(days => ${days}),
                          now() + interval '365 days'
                        )
                    end as candidate
                  from contacts c
                  where c.organization_id = ${organization}
                    and c.id = ${contactId}
                    and c.opted_out_at is null
                )
                update contacts c
                set snoozed_until = nd.candidate,
                    updated_at = now()
                from next_deadline nd
                where c.organization_id = ${organization}
                  and c.id = ${contactId}
                  and c.opted_out_at is null
                  and (
                    c.snoozed_until is null
                    or c.snoozed_until <= now()
                    or nd.candidate >= c.snoozed_until + interval '1 hour'
                  )
                returning c.snoozed_until
              `);

              const [updated] = rows;

              if (updated === undefined) {
                return Option.some({
                  changed: false,
                  snoozedUntil: previousSnoozedUntil,
                });
              }

              const snoozedUntil = DateTime.fromDateUnsafe(
                updated.snoozed_until
              );

              yield* db.insert(contactConsentEvents).values({
                action: "snoozed",
                contactId,
                ipAddress: proof.ipAddress,
                listId: null,
                metadata: {
                  days,
                  previousSnoozedUntil:
                    contact.snoozedUntil === null
                      ? null
                      : contact.snoozedUntil.toISOString(),
                  snoozedUntil: DateTime.formatIso(snoozedUntil),
                },
                organizationId: organization,
                source,
                userAgent: proof.userAgent,
              });

              return Option.some({ changed: true, snoozedUntil });
            })
          );
        }).pipe(Effect.orDie),

      resumeSnooze: (contactId, proof = EMPTY_CONSENT_PROOF) =>
        Effect.gen(function* resumeSnoozeContact() {
          const organization = yield* currentOrganizationId;

          return yield* db.transaction(() =>
            Effect.gen(function* resumeInsideTx() {
              const [organizationRow] = yield* db
                .select({ suspendedAt: organizations.suspendedAt })
                .from(organizations)
                .where(eq(organizations.id, organization));

              if (
                organizationRow === undefined ||
                organizationRow.suspendedAt !== null
              ) {
                return { changed: false, found: false };
              }

              const [contact] = yield* db
                .select({
                  id: contacts.id,
                  snoozedUntil: contacts.snoozedUntil,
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
                return { changed: false, found: false };
              }

              if (contact.snoozedUntil === null) {
                return { changed: false, found: true };
              }

              yield* db
                .update(contacts)
                .set({
                  snoozedUntil: null,
                  updatedAt: sql`now()`,
                })
                .where(
                  and(
                    eq(contacts.organizationId, organization),
                    eq(contacts.id, contactId)
                  )
                );

              yield* db.insert(contactConsentEvents).values({
                action: "snooze_resumed",
                contactId,
                ipAddress: proof.ipAddress,
                listId: null,
                metadata: {
                  previousSnoozedUntil: contact.snoozedUntil.toISOString(),
                  snoozedUntil: null,
                },
                organizationId: organization,
                source: "preferences",
                userAgent: proof.userAgent,
              });

              return { changed: true, found: true };
            })
          );
        }).pipe(Effect.orDie),

      updateEmailFrequency: (
        contactId,
        frequency,
        proof = EMPTY_CONSENT_PROOF
      ) =>
        Effect.gen(function* saveEmailFrequency() {
          const organization = yield* currentOrganizationId;

          return yield* db.transaction(() =>
            Effect.gen(function* saveFrequencyInsideTx() {
              const [organizationRow] = yield* db
                .select({
                  preferenceCenterShowFrequency:
                    organizations.preferenceCenterShowFrequency,
                  suspendedAt: organizations.suspendedAt,
                })
                .from(organizations)
                .where(eq(organizations.id, organization));

              if (
                organizationRow === undefined ||
                organizationRow.suspendedAt !== null ||
                !organizationRow.preferenceCenterShowFrequency
              ) {
                return { changed: false, found: false };
              }

              const [contact] = yield* db
                .select({
                  emailFrequency: contacts.emailFrequency,
                  id: contacts.id,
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
                return { changed: false, found: false };
              }

              if (contact.emailFrequency === frequency) {
                return { changed: false, found: true };
              }

              yield* db
                .update(contacts)
                .set({
                  emailFrequency: frequency,
                  updatedAt: sql`now()`,
                })
                .where(
                  and(
                    eq(contacts.organizationId, organization),
                    eq(contacts.id, contactId)
                  )
                );

              yield* db.insert(contactConsentEvents).values({
                action: "frequency_updated",
                contactId,
                ipAddress: proof.ipAddress,
                listId: null,
                metadata: {
                  emailFrequency: frequency,
                  previousEmailFrequency: contact.emailFrequency,
                },
                organizationId: organization,
                source: "preferences",
                userAgent: proof.userAgent,
              });

              return { changed: true, found: true };
            })
          );
        }).pipe(Effect.orDie),
    };
  })
);
