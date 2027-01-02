import { currentOrganizationId, Unsubscribes } from "@repo/core";
import {
  EMPTY_CONSENT_PROOF,
  isSafeBrandLogoUrl,
  resolveRecipientLocale,
} from "@repo/domain";
import type {
  AutomationRunId,
  CampaignId,
  ContactId,
  OrganizationId,
  StepId,
} from "@repo/domain";
import { and, eq, isNull, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Schema } from "effect";

import { Database } from "../database.ts";
import { contactConsentEvents, contacts, organizations } from "../schema.ts";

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

interface UnsubscriptionRow {
  readonly brand_kit_json: unknown;
  readonly contact_locale: string | null;
  readonly grievance_officer_contact: string | null;
  readonly organization_name: string;
  readonly preference_center_show_brand_logo: boolean;
  readonly privacy_notice_url: string | null;
  readonly recipient_locale: string;
  readonly snoozed_until: Date | null;
  readonly email: string;
  readonly list_names: readonly string[];
  readonly opt_out_on_unsubscribe: boolean;
  readonly subscribed: boolean;
  readonly opted_out: boolean;
}

interface UnsubscribeRecipientRow {
  readonly provider_message_id: string | null;
  readonly unsubscribed_at: Date | null;
}

interface AutomationUnsubscriptionRow {
  readonly brand_kit_json: unknown;
  readonly contact_locale: string | null;
  readonly grievance_officer_contact: string | null;
  readonly organization_name: string;
  readonly preference_center_show_brand_logo: boolean;
  readonly privacy_notice_url: string | null;
  readonly recipient_locale: string;
  readonly snoozed_until: Date | null;
  readonly email: string;
  readonly trigger_list_id: string | null;
  readonly trigger_list_name: string | null;
  readonly trigger_subscription_status: string | null;
  readonly opted_out: boolean;
}

/**
 * The Subscriptions and Opt-outs an unsubscribe link acts on, in Postgres.
 * Every query is scoped to the link's Organization. Unsubscribing or opting
 * out through a Campaign's link records one `unsubscribed` delivery event
 * and updates `campaign_totals` and `contact_engagement` in the same
 * transaction, tracked on `campaign_recipients.unsubscribed_at` so repeated
 * clicks stay idempotent even after old `delivery_events` partitions drop.
 * A failed query is a defect.
 */
export const UnsubscribesLive = Layer.effect(
  Unsubscribes,
  Effect.gen(function* unsubscribesRepository() {
    const db = yield* Database;

    const recordUnsubscribed = (
      organization: OrganizationId,
      campaignId: CampaignId,
      contactId: ContactId
    ) =>
      Effect.gen(function* recordCampaignUnsubscribe() {
        // WARNING: locked so concurrent clicks or an unsubscribe followed by "stop all" count the recipient once, even after old `delivery_events` partitions drop.
        const { rows } = yield* db.execute<UnsubscribeRecipientRow>(sql`
          select provider_message_id, unsubscribed_at
          from campaign_recipients
          where organization_id = ${organization}
            and campaign_id = ${campaignId}
            and contact_id = ${contactId}
          for no key update
        `);

        const [recipient] = rows;

        if (recipient === undefined || recipient.unsubscribed_at !== null) {
          return;
        }

        yield* db.execute(sql`
          update campaign_recipients
          set unsubscribed_at = now()
          where organization_id = ${organization}
            and campaign_id = ${campaignId}
            and contact_id = ${contactId}
        `);

        yield* db.execute(sql`
          insert into delivery_events (organization_id, campaign_id, contact_id, kind, provider_message_id)
          values (${organization}, ${campaignId}, ${contactId}, 'unsubscribed', ${recipient.provider_message_id})
        `);

        yield* db.execute(sql`
          insert into campaign_totals (organization_id, campaign_id, unsubscribed)
          values (${organization}, ${campaignId}, 1)
          on conflict (campaign_id) do update
            set unsubscribed = campaign_totals.unsubscribed + 1,
              updated_at = now()
        `);

        yield* db.execute(sql`
          insert into contact_engagement (organization_id, contact_id, unsubscribed_count)
          select ${organization}, c.id, 1
          from contacts as c
          where c.organization_id = ${organization}
            and c.id = ${contactId}
          on conflict (contact_id) do update
            set unsubscribed_count = contact_engagement.unsubscribed_count + 1,
              updated_at = now()
        `);
      });

    const recordAutomationUnsubscribed = (
      organization: OrganizationId,
      runId: AutomationRunId,
      stepId: StepId,
      contactId: ContactId
    ) =>
      Effect.gen(function* recordAutoUnsubscribe() {
        const { rows } = yield* db.execute<UnsubscribeRecipientRow>(sql`
          select provider_message_id, unsubscribed_at
          from automation_deliveries
          where organization_id = ${organization}
            and run_id = ${runId}
            and step_id = ${stepId}
            and contact_id = ${contactId}
          for no key update
        `);

        const [delivery] = rows;

        if (delivery === undefined || delivery.unsubscribed_at !== null) {
          return;
        }

        yield* db.execute(sql`
          update automation_deliveries
          set unsubscribed_at = now()
          where organization_id = ${organization}
            and run_id = ${runId}
            and step_id = ${stepId}
        `);

        yield* db.execute(sql`
          insert into delivery_events (
            organization_id,
            automation_run_id,
            automation_step_id,
            contact_id,
            kind,
            provider_message_id
          )
          values (
            ${organization},
            ${runId},
            ${stepId},
            ${contactId},
            'unsubscribed',
            ${delivery.provider_message_id}
          )
        `);

        yield* db.execute(sql`
          insert into contact_engagement (organization_id, contact_id, unsubscribed_count)
          select ${organization}, c.id, 1
          from contacts as c
          where c.organization_id = ${organization}
            and c.id = ${contactId}
          on conflict (contact_id) do update
            set unsubscribed_count = contact_engagement.unsubscribed_count + 1,
              updated_at = now()
        `);
      });

    const queryAutomationUnsubscription = (
      organization: OrganizationId,
      runId: AutomationRunId,
      stepId: StepId,
      contactId: ContactId
    ) =>
      db.execute<AutomationUnsubscriptionRow>(sql`
        select
          o.name as organization_name,
          o.recipient_locale,
          o.brand_kit_json,
          o.preference_center_show_brand_logo,
          o.privacy_notice_url,
          o.grievance_officer_contact,
          c.email,
          c.locale as contact_locale,
          c.snoozed_until,
          case
            when av.trigger->>'kind' = 'list_joined' then av.trigger->>'listId'
            else null
          end as trigger_list_id,
          l.name as trigger_list_name,
          s.status as trigger_subscription_status,
          c.opted_out_at is not null as opted_out
        from automation_runs ar
        join automation_versions av
          on av.organization_id = ar.organization_id
          and av.id = ar.version_id
        join automation_deliveries ad
          on ad.organization_id = ar.organization_id
          and ad.run_id = ar.id
          and ad.step_id = ${stepId}
          and ad.contact_id = ar.contact_id
        join organizations o on o.id = ar.organization_id
        join contacts c
          on c.organization_id = ar.organization_id
          and c.id = ar.contact_id
        left join lists l
          on av.trigger->>'kind' = 'list_joined'
          and l.organization_id = ar.organization_id
          and l.id = av.trigger->>'listId'
        left join subscriptions s
          on av.trigger->>'kind' = 'list_joined'
          and s.organization_id = ar.organization_id
          and s.list_id = av.trigger->>'listId'
          and s.contact_id = c.id
        where ar.organization_id = ${organization}
          and ar.id = ${runId}
          and ar.contact_id = ${contactId}
          and o.deleting_at is null
      `);

    const isOrganizationNotDeleting = (organization: OrganizationId) =>
      db
        .select({ id: organizations.id })
        .from(organizations)
        .where(
          and(
            eq(organizations.id, organization),
            isNull(organizations.deletingAt)
          )
        )
        .limit(1)
        .pipe(Effect.map((rows) => rows.length > 0));

    return {
      unsubscriptionOf: (campaignId, contactId) =>
        Effect.gen(function* findUnsubscription() {
          const organization = yield* currentOrganizationId;

          const { rows } = yield* db.execute<UnsubscriptionRow>(sql`
            select
              o.name as organization_name,
              o.recipient_locale,
              o.brand_kit_json,
              o.preference_center_show_brand_logo,
              o.privacy_notice_url,
              o.grievance_officer_contact,
              c.email,
              c.locale as contact_locale,
              c.snoozed_until,
              array(
                select l.name from campaign_lists cl
                join lists l on l.organization_id = cl.organization_id and l.id = cl.list_id
                join subscriptions s on s.organization_id = cl.organization_id
                  and s.list_id = cl.list_id
                  and s.contact_id = c.id
                where cl.organization_id = cmp.organization_id
                  and cl.campaign_id = cmp.id
                  and not cl.excluded
                order by l.name
              ) as list_names,
              (
                cmp.opt_out_on_unsubscribe
                or exists(
                  select 1 from campaign_segments cs
                  where cs.organization_id = cmp.organization_id
                    and cs.campaign_id = cmp.id
                    and not cs.excluded
                )
              ) as opt_out_on_unsubscribe,
              exists(
                select 1 from subscriptions s
                join campaign_lists cl on cl.organization_id = s.organization_id
                  and cl.list_id = s.list_id
                  and cl.campaign_id = cmp.id
                  and not cl.excluded
                where s.organization_id = cmp.organization_id
                  and s.contact_id = c.id
                  and s.status <> 'unsubscribed'
              ) as subscribed,
              c.opted_out_at is not null as opted_out
            from campaigns cmp
            join organizations o on o.id = cmp.organization_id
            join contacts c on c.organization_id = cmp.organization_id and c.id = ${contactId}
            where cmp.organization_id = ${organization}
              and cmp.id = ${campaignId}
              and o.deleting_at is null
          `);

          return Option.map(Option.fromNullishOr(rows[0]), (row) => ({
            brandLogoUrl: resolveSafeBrandLogoUrl(
              row.preference_center_show_brand_logo,
              decodeBrandLogoJson(row.brand_kit_json)
            ),
            email: row.email,
            grievanceOfficerContact: row.grievance_officer_contact,
            listNames: row.list_names,
            optOutOnUnsubscribe: row.opt_out_on_unsubscribe,
            optedOut: row.opted_out,
            organizationName: row.organization_name,
            privacyNoticeUrl: row.privacy_notice_url,
            recipientLocale: resolveRecipientLocale(
              row.contact_locale ?? row.recipient_locale
            ),
            snoozedUntil:
              row.snoozed_until === null
                ? null
                : DateTime.fromDateUnsafe(row.snoozed_until),
            subscribed: row.subscribed,
          }));
        }).pipe(Effect.orDie),

      optOut: (contactId, campaignId, options) =>
        db
          .transaction(() =>
            Effect.gen(function* optOut() {
              const organization = yield* currentOrganizationId;
              const proof = options?.proof ?? EMPTY_CONSENT_PROOF;
              const source = options?.source ?? "unsubscribe-link";

              if (!(yield* isOrganizationNotDeleting(organization))) {
                return { found: false } as const;
              }

              // WARNING: lock the Contact row first to preserve contacts -> campaign_recipients lock order and verify existence without a redundant pre-read.
              const [contact] = yield* db
                .select({
                  email: contacts.email,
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
                return { found: false } as const;
              }

              if (campaignId !== undefined) {
                const { rows: campaignRows } = yield* db.execute<{
                  readonly id: string;
                }>(sql`
                  select id
                  from campaigns
                  where organization_id = ${organization}
                    and id = ${campaignId}
                `);

                if (campaignRows.length === 0) {
                  return { found: false } as const;
                }
              }

              const changed = contact.optedOutAt === null;

              if (changed) {
                yield* db.execute(sql`
                  update contacts set opted_out_at = now(), updated_at = now()
                  where organization_id = ${organization}
                    and id = ${contactId}
                    and opted_out_at is null
                `);

                yield* db.insert(contactConsentEvents).values({
                  action: "opted_out",
                  contactId,
                  ipAddress: proof.ipAddress,
                  listId: null,
                  organizationId: organization,
                  source,
                  userAgent: proof.userAgent,
                });
              }

              if (campaignId !== undefined) {
                yield* recordUnsubscribed(organization, campaignId, contactId);
              }

              return {
                action: "opt-out",
                changed,
                email: contact.email,
                found: true,
              } as const;
            })
          )
          .pipe(Effect.orDie),

      unsubscribe: (campaignId, contactId, options) =>
        db
          .transaction(() =>
            Effect.gen(function* unsubscribe() {
              const organization = yield* currentOrganizationId;
              const proof = options?.proof ?? EMPTY_CONSENT_PROOF;
              const source = options?.source ?? "unsubscribe-link";

              if (!(yield* isOrganizationNotDeleting(organization))) {
                return { found: false } as const;
              }

              // WARNING: lock the Contact row before touching Subscriptions to match `PreferencesLive.subscribe` and prevent 40P01 deadlocks.
              const [contact] = yield* db
                .select({ email: contacts.email, id: contacts.id })
                .from(contacts)
                .where(
                  and(
                    eq(contacts.organizationId, organization),
                    eq(contacts.id, contactId)
                  )
                )
                .for("no key update");

              if (contact === undefined) {
                return { found: false } as const;
              }

              const { rows: boundaryRows } = yield* db.execute<{
                readonly opt_out_on_unsubscribe: boolean;
              }>(sql`
                select (
                  cmp.opt_out_on_unsubscribe
                  or exists(
                    select 1 from campaign_segments cs
                    where cs.organization_id = cmp.organization_id
                      and cs.campaign_id = cmp.id
                      and not cs.excluded
                  )
                ) as opt_out_on_unsubscribe
                from campaigns cmp
                where cmp.organization_id = ${organization}
                  and cmp.id = ${campaignId}
              `);

              const [boundary] = boundaryRows;

              if (boundary === undefined) {
                return { found: false } as const;
              }

              let action: "list-unsubscribe" | "opt-out";
              let changed: boolean;

              if (boundary.opt_out_on_unsubscribe) {
                action = "opt-out";

                const { rows } = yield* db.execute<{ readonly id: string }>(
                  sql`
                    update contacts set opted_out_at = now(), updated_at = now()
                    where organization_id = ${organization}
                      and id = ${contactId}
                      and opted_out_at is null
                    returning id
                  `
                );

                changed = rows.length > 0;

                if (changed) {
                  yield* db.insert(contactConsentEvents).values({
                    action: "opted_out",
                    contactId,
                    ipAddress: proof.ipAddress,
                    listId: null,
                    organizationId: organization,
                    source,
                    userAgent: proof.userAgent,
                  });
                }
              } else {
                action = "list-unsubscribe";

                // WARNING: lock all target Campaign List rows FOR KEY SHARE in ascending ID order after Contacts and before updating Subscriptions to avoid AB-BA 40P01 deadlocks with ListsLive.remove.
                yield* db.execute(
                  sql`select l.id from lists l where l.organization_id = ${organization} and l.id in (select cl.list_id from campaign_lists cl where cl.organization_id = ${organization} and cl.campaign_id = ${campaignId} and not cl.excluded) order by l.id asc for key share of l`
                );

                const { rows } = yield* db.execute<{
                  readonly list_id: string;
                }>(
                  sql`
                    update subscriptions set status = 'unsubscribed', updated_at = now()
                    where organization_id = ${organization}
                      and contact_id = ${contactId}
                      and status <> 'unsubscribed'
                      and list_id in (
                        select list_id from campaign_lists
                        where organization_id = ${organization}
                          and campaign_id = ${campaignId}
                          and not excluded
                      )
                    returning list_id
                  `
                );

                changed = rows.length > 0;

                if (changed) {
                  const listIds = rows.map((row) => row.list_id).toSorted();

                  yield* db.insert(contactConsentEvents).values(
                    listIds.map((listId) => ({
                      action: "unsubscribed",
                      contactId,
                      ipAddress: proof.ipAddress,
                      listId,
                      organizationId: organization,
                      source,
                      userAgent: proof.userAgent,
                    }))
                  );
                }
              }

              yield* recordUnsubscribed(organization, campaignId, contactId);

              return {
                action,
                changed,
                email: contact.email,
                found: true,
              } as const;
            })
          )
          .pipe(Effect.orDie),

      automationUnsubscriptionOf: (runId, stepId, contactId) =>
        Effect.gen(function* findAutomationUnsubscription() {
          const organization = yield* currentOrganizationId;

          const { rows } = yield* queryAutomationUnsubscription(
            organization,
            runId,
            stepId,
            contactId
          );

          return Option.map(Option.fromNullishOr(rows[0]), (row) => {
            const isListTriggered =
              row.trigger_list_id !== null &&
              row.trigger_list_name !== null &&
              row.trigger_subscription_status !== null;

            return {
              brandLogoUrl: resolveSafeBrandLogoUrl(
                row.preference_center_show_brand_logo,
                decodeBrandLogoJson(row.brand_kit_json)
              ),
              email: row.email,
              grievanceOfficerContact: row.grievance_officer_contact,
              listNames: isListTriggered ? [row.trigger_list_name] : [],
              optOutOnUnsubscribe: !isListTriggered,
              optedOut: row.opted_out,
              organizationName: row.organization_name,
              privacyNoticeUrl: row.privacy_notice_url,
              recipientLocale: resolveRecipientLocale(
                row.contact_locale ?? row.recipient_locale
              ),
              snoozedUntil:
                row.snoozed_until === null
                  ? null
                  : DateTime.fromDateUnsafe(row.snoozed_until),
              subscribed:
                isListTriggered &&
                row.trigger_subscription_status !== "unsubscribed",
            };
          });
        }).pipe(Effect.orDie),

      unsubscribeFromAutomation: (runId, stepId, contactId, options) =>
        db
          .transaction(() =>
            Effect.gen(function* unsubscribeAutomation() {
              const organization = yield* currentOrganizationId;
              const proof = options?.proof ?? EMPTY_CONSENT_PROOF;
              const source = options?.source ?? "unsubscribe-link";

              if (!(yield* isOrganizationNotDeleting(organization))) {
                return { found: false } as const;
              }

              // WARNING: lock the Contact row before touching Subscriptions to match `PreferencesLive.subscribe` and prevent 40P01 deadlocks.
              const [contact] = yield* db
                .select({ email: contacts.email, id: contacts.id })
                .from(contacts)
                .where(
                  and(
                    eq(contacts.organizationId, organization),
                    eq(contacts.id, contactId)
                  )
                )
                .for("no key update");

              if (contact === undefined) {
                return { found: false } as const;
              }

              const { rows } = yield* queryAutomationUnsubscription(
                organization,
                runId,
                stepId,
                contactId
              );

              const [row] = rows;

              if (row === undefined) {
                return { found: false } as const;
              }

              const isListTriggered =
                row.trigger_list_id !== null &&
                row.trigger_subscription_status !== null;

              let action: "list-unsubscribe" | "opt-out";
              let changed: boolean;

              if (isListTriggered) {
                action = "list-unsubscribe";

                // WARNING: lock the trigger List row FOR KEY SHARE after Contacts and before updating Subscriptions to avoid AB-BA 40P01 deadlocks with ListsLive.remove.
                yield* db.execute(
                  sql`select l.id from lists l where l.organization_id = ${organization} and l.id = ${row.trigger_list_id} order by l.id asc for key share of l`
                );

                const { rows: updated } = yield* db.execute<{
                  readonly list_id: string;
                }>(sql`
                  update subscriptions
                  set status = 'unsubscribed', updated_at = now()
                  where organization_id = ${organization}
                    and contact_id = ${contactId}
                    and list_id = ${row.trigger_list_id}
                    and status <> 'unsubscribed'
                  returning list_id
                `);

                changed = updated.length > 0;

                if (changed) {
                  yield* db.insert(contactConsentEvents).values({
                    action: "unsubscribed",
                    contactId,
                    ipAddress: proof.ipAddress,
                    listId: row.trigger_list_id,
                    organizationId: organization,
                    source,
                    userAgent: proof.userAgent,
                  });
                }
              } else {
                action = "opt-out";

                const { rows: optedOutRows } = yield* db.execute<{
                  readonly id: string;
                }>(sql`
                  update contacts set opted_out_at = now(), updated_at = now()
                  where organization_id = ${organization}
                    and id = ${contactId}
                    and opted_out_at is null
                  returning id
                `);

                changed = optedOutRows.length > 0;

                if (changed) {
                  yield* db.insert(contactConsentEvents).values({
                    action: "opted_out",
                    contactId,
                    ipAddress: proof.ipAddress,
                    listId: null,
                    organizationId: organization,
                    source,
                    userAgent: proof.userAgent,
                  });
                }
              }

              yield* recordAutomationUnsubscribed(
                organization,
                runId,
                stepId,
                contactId
              );

              return {
                action,
                changed,
                email: contact.email,
                found: true,
              } as const;
            })
          )
          .pipe(Effect.orDie),

      optOutFromAutomation: (runId, stepId, contactId, options) =>
        db
          .transaction(() =>
            Effect.gen(function* optOutAutomation() {
              const organization = yield* currentOrganizationId;
              const proof = options?.proof ?? EMPTY_CONSENT_PROOF;
              const source = options?.source ?? "unsubscribe-link";

              if (!(yield* isOrganizationNotDeleting(organization))) {
                return { found: false } as const;
              }

              // WARNING: lock the Contact row first to preserve contacts -> automation_deliveries lock order and verify existence without a redundant pre-read.
              const [contact] = yield* db
                .select({
                  email: contacts.email,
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
                return { found: false } as const;
              }

              const { rows: deliveryRows } = yield* db.execute<{
                readonly id: string;
              }>(sql`
                select ar.id
                from automation_runs ar
                join automation_deliveries ad
                  on ad.organization_id = ar.organization_id
                  and ad.run_id = ar.id
                  and ad.step_id = ${stepId}
                  and ad.contact_id = ar.contact_id
                where ar.organization_id = ${organization}
                  and ar.id = ${runId}
                  and ar.contact_id = ${contactId}
              `);

              if (deliveryRows.length === 0) {
                return { found: false } as const;
              }

              const changed = contact.optedOutAt === null;

              if (changed) {
                yield* db.execute(sql`
                  update contacts set opted_out_at = now(), updated_at = now()
                  where organization_id = ${organization}
                    and id = ${contactId}
                    and opted_out_at is null
                `);

                yield* db.insert(contactConsentEvents).values({
                  action: "opted_out",
                  contactId,
                  ipAddress: proof.ipAddress,
                  listId: null,
                  organizationId: organization,
                  source,
                  userAgent: proof.userAgent,
                });
              }

              yield* recordAutomationUnsubscribed(
                organization,
                runId,
                stepId,
                contactId
              );

              return {
                action: "opt-out",
                changed,
                email: contact.email,
                found: true,
              } as const;
            })
          )
          .pipe(Effect.orDie),
    };
  })
);
