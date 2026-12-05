import { currentOrganizationId, TrackingEvents } from "@repo/core";
import type { CampaignId, ContactId, OrganizationId } from "@repo/domain";
import { sql } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { Database } from "./database.ts";

interface TrackingRecipientRow {
  readonly provider_message_id: string | null;
  readonly opened_at: Date | null;
  readonly clicked_at: Date | null;
}

/**
 * Records open and click tracking events in Postgres, scoped to
 * `CurrentOrganization`. In a single transaction, inserts into
 * `delivery_events`, marks `campaign_recipients.opened_at` / `clicked_at` on
 * first occurrence so `campaign_totals` and `contact_engagement` counts stay
 * idempotent per recipient per Campaign even after old `delivery_events`
 * partitions drop, and updates `last_opened_at` / `last_clicked_at`.
 */
export const TrackingEventsLive = Layer.effect(
  TrackingEvents,
  Effect.gen(function* trackingEventsRepository() {
    const db = yield* Database;

    const record = (
      kind: "opened" | "clicked",
      organization: OrganizationId,
      campaignId: CampaignId,
      contactId: ContactId
    ) =>
      db
        .transaction(() =>
          Effect.gen(function* recordTrackingEvent() {
            // WARNING: locked so concurrent pixel loads or clicks only increment `campaign_totals` and `contact_engagement` counts once per recipient per Campaign.
            const { rows } = yield* db.execute<TrackingRecipientRow>(sql`
              select provider_message_id, opened_at, clicked_at
              from campaign_recipients
              where organization_id = ${organization}
                and campaign_id = ${campaignId}
                and contact_id = ${contactId}
              for no key update
            `);

            const [recipient] = rows;

            if (recipient === undefined) {
              return;
            }

            yield* db.execute(sql`
              insert into delivery_events (organization_id, campaign_id, contact_id, kind, provider_message_id)
              values (${organization}, ${campaignId}, ${contactId}, ${kind}, ${recipient.provider_message_id})
            `);

            if (kind === "opened") {
              const firstOpen = recipient.opened_at === null;

              if (firstOpen) {
                yield* db.execute(sql`
                  update campaign_recipients
                  set opened_at = now()
                  where organization_id = ${organization}
                    and campaign_id = ${campaignId}
                    and contact_id = ${contactId}
                `);

                yield* db.execute(sql`
                  insert into campaign_totals (organization_id, campaign_id, opened)
                  values (${organization}, ${campaignId}, 1)
                  on conflict (campaign_id) do update
                    set opened = campaign_totals.opened + 1,
                      updated_at = now()
                `);
              }

              const delta = firstOpen ? 1 : 0;

              yield* db.execute(sql`
                insert into contact_engagement (organization_id, contact_id, opened_count, last_opened_at)
                select ${organization}, c.id, ${delta}, now()
                from contacts as c
                where c.organization_id = ${organization}
                  and c.id = ${contactId}
                on conflict (contact_id) do update
                  set opened_count = contact_engagement.opened_count + ${delta},
                    last_opened_at = greatest(
                      coalesce(contact_engagement.last_opened_at, now()),
                      now()
                    ),
                    updated_at = now()
              `);

              return;
            }

            const firstClick = recipient.clicked_at === null;

            if (firstClick) {
              yield* db.execute(sql`
                update campaign_recipients
                set clicked_at = now()
                where organization_id = ${organization}
                  and campaign_id = ${campaignId}
                  and contact_id = ${contactId}
              `);

              yield* db.execute(sql`
                insert into campaign_totals (organization_id, campaign_id, clicked)
                values (${organization}, ${campaignId}, 1)
                on conflict (campaign_id) do update
                  set clicked = campaign_totals.clicked + 1,
                    updated_at = now()
              `);
            }

            const delta = firstClick ? 1 : 0;

            yield* db.execute(sql`
              insert into contact_engagement (organization_id, contact_id, clicked_count, last_clicked_at)
              select ${organization}, c.id, ${delta}, now()
              from contacts as c
              where c.organization_id = ${organization}
                and c.id = ${contactId}
              on conflict (contact_id) do update
                set clicked_count = contact_engagement.clicked_count + ${delta},
                  last_clicked_at = greatest(
                    coalesce(contact_engagement.last_clicked_at, now()),
                    now()
                  ),
                  updated_at = now()
            `);
          })
        )
        .pipe(Effect.orDie);

    return {
      recordClick: (campaignId, contactId) =>
        Effect.gen(function* recordClick() {
          const organization = yield* currentOrganizationId;

          yield* record("clicked", organization, campaignId, contactId);
        }),

      recordOpen: (campaignId, contactId) =>
        Effect.gen(function* recordOpen() {
          const organization = yield* currentOrganizationId;

          yield* record("opened", organization, campaignId, contactId);
        }),
    };
  })
);
