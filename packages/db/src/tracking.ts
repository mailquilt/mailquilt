import { createHash } from "node:crypto";

import { currentOrganizationId, TrackingEvents } from "@repo/core";
import type { OpenTrackingContext, RecordedOpenResult } from "@repo/core";
import { isLikelyMachineOpen } from "@repo/domain";
import type {
  AutomationRunId,
  CampaignId,
  ContactId,
  OrganizationId,
  StepId,
} from "@repo/domain";
import { sql } from "drizzle-orm";
import { DateTime, Effect, Layer } from "effect";

import { Database } from "./database.ts";

interface TrackingRecipientRow {
  readonly provider_message_id: string | null;
  readonly opened_at: Date | null;
  readonly clicked_at: Date | null;
  readonly processed_at: Date | null;
}

interface TrackingAutomationDeliveryRow {
  readonly provider_message_id: string | null;
  readonly opened_at: Date | null;
  readonly clicked_at: Date | null;
  readonly sent_at: Date;
}

interface InsertedLinkClickRow {
  readonly inserted: number;
}

const hashTrackedUrl = (url: string) =>
  createHash("sha256").update(url, "utf-8").digest("hex");

/**
 * Records open and click tracking events in Postgres for both Campaigns and
 * Automations, scoped to `CurrentOrganization`. Classifies `likely_machine_open`
 * on opens using known image-proxy User-Agents and sub-2-second post-send
 * timing (ADR 0026).
 */
export const TrackingEventsLive = Layer.effect(
  TrackingEvents,
  Effect.gen(function* trackingEventsRepository() {
    const db = yield* Database;

    const recordCampaignOpen = (
      organization: OrganizationId,
      campaignId: CampaignId,
      contactId: ContactId,
      context?: OpenTrackingContext
    ) =>
      db
        .transaction(() =>
          Effect.gen(function* recordCampaignOpenTx() {
            const now = yield* DateTime.now;

            // WARNING: locked so concurrent pixel loads only increment `campaign_totals` and `contact_engagement` counts once per recipient.
            const { rows } = yield* db.execute<TrackingRecipientRow>(sql`
              select provider_message_id, opened_at, clicked_at, processed_at
              from campaign_recipients
              where organization_id = ${organization}
                and campaign_id = ${campaignId}
                and contact_id = ${contactId}
              for no key update
            `);

            const [recipient] = rows;

            if (recipient === undefined) {
              return {
                likelyMachineOpen: false,
                recorded: false,
              } satisfies RecordedOpenResult;
            }

            const likelyMachineOpen = isLikelyMachineOpen({
              openedAt: now,
              sentAt:
                recipient.processed_at === null
                  ? null
                  : DateTime.fromDateUnsafe(recipient.processed_at),
              userAgent: context?.userAgent ?? null,
            });

            yield* db.execute(sql`
              insert into delivery_events (
                organization_id,
                campaign_id,
                contact_id,
                kind,
                provider_message_id,
                likely_machine_open
              )
              values (
                ${organization},
                ${campaignId},
                ${contactId},
                'opened',
                ${recipient.provider_message_id},
                ${likelyMachineOpen}
              )
            `);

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

            return {
              likelyMachineOpen,
              recorded: true,
            } satisfies RecordedOpenResult;
          })
        )
        .pipe(Effect.orDie);

    const recordCampaignClick = (
      organization: OrganizationId,
      campaignId: CampaignId,
      contactId: ContactId,
      url: string
    ) =>
      db
        .transaction(() =>
          Effect.gen(function* recordCampaignClickTx() {
            // WARNING: locked so concurrent clicks only increment `campaign_totals`, `campaign_link_clicks.unique_clicks`, and `contact_engagement` counts once per recipient.
            const { rows } = yield* db.execute<TrackingRecipientRow>(sql`
              select provider_message_id, opened_at, clicked_at, processed_at
              from campaign_recipients
              where organization_id = ${organization}
                and campaign_id = ${campaignId}
                and contact_id = ${contactId}
              for no key update
            `);

            const [recipient] = rows;

            if (recipient === undefined) {
              return false;
            }

            yield* db.execute(sql`
              insert into delivery_events (organization_id, campaign_id, contact_id, kind, provider_message_id, url)
              values (${organization}, ${campaignId}, ${contactId}, 'clicked', ${recipient.provider_message_id}, ${url})
            `);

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

            const urlHash = hashTrackedUrl(url);

            const { rows: insertedLinkClicks } =
              yield* db.execute<InsertedLinkClickRow>(sql`
                insert into campaign_recipient_link_clicks (
                  organization_id,
                  campaign_id,
                  contact_id,
                  url_hash
                )
                values (${organization}, ${campaignId}, ${contactId}, ${urlHash})
                on conflict (organization_id, campaign_id, contact_id, url_hash) do nothing
                returning 1 as inserted
              `);

            const uniqueLinkDelta = insertedLinkClicks.length > 0 ? 1 : 0;

            yield* db.execute(sql`
              insert into campaign_link_clicks (
                organization_id,
                campaign_id,
                url_hash,
                url,
                total_clicks,
                unique_clicks
              )
              values (${organization}, ${campaignId}, ${urlHash}, ${url}, 1, ${uniqueLinkDelta})
              on conflict (organization_id, campaign_id, url_hash) do update
                set total_clicks = campaign_link_clicks.total_clicks + 1,
                  unique_clicks = campaign_link_clicks.unique_clicks + ${uniqueLinkDelta},
                  updated_at = now()
            `);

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

            return true;
          })
        )
        .pipe(Effect.orDie);

    const recordAutomationOpen = (
      organization: OrganizationId,
      runId: AutomationRunId,
      stepId: StepId,
      contactId: ContactId,
      context?: OpenTrackingContext
    ) =>
      db
        .transaction(() =>
          Effect.gen(function* recordAutomationOpenTx() {
            const now = yield* DateTime.now;

            const { rows } =
              yield* db.execute<TrackingAutomationDeliveryRow>(sql`
                select provider_message_id, opened_at, clicked_at, sent_at
                from automation_deliveries
                where organization_id = ${organization}
                  and run_id = ${runId}
                  and step_id = ${stepId}
                  and contact_id = ${contactId}
                for no key update
              `);

            const [delivery] = rows;

            if (delivery === undefined) {
              return {
                likelyMachineOpen: false,
                recorded: false,
              } satisfies RecordedOpenResult;
            }

            const likelyMachineOpen = isLikelyMachineOpen({
              openedAt: now,
              sentAt: DateTime.fromDateUnsafe(delivery.sent_at),
              userAgent: context?.userAgent ?? null,
            });

            yield* db.execute(sql`
              insert into delivery_events (
                organization_id,
                automation_run_id,
                automation_step_id,
                contact_id,
                kind,
                provider_message_id,
                likely_machine_open
              )
              values (
                ${organization},
                ${runId},
                ${stepId},
                ${contactId},
                'opened',
                ${delivery.provider_message_id},
                ${likelyMachineOpen}
              )
            `);

            const firstOpen = delivery.opened_at === null;

            if (firstOpen) {
              yield* db.execute(sql`
                update automation_deliveries
                set opened_at = now()
                where organization_id = ${organization}
                  and run_id = ${runId}
                  and step_id = ${stepId}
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

            return {
              likelyMachineOpen,
              recorded: true,
            } satisfies RecordedOpenResult;
          })
        )
        .pipe(Effect.orDie);

    const recordAutomationClick = (
      organization: OrganizationId,
      runId: AutomationRunId,
      stepId: StepId,
      contactId: ContactId,
      url: string
    ) =>
      db
        .transaction(() =>
          Effect.gen(function* recordAutomationClickTx() {
            const { rows } =
              yield* db.execute<TrackingAutomationDeliveryRow>(sql`
                select provider_message_id, opened_at, clicked_at, sent_at
                from automation_deliveries
                where organization_id = ${organization}
                  and run_id = ${runId}
                  and step_id = ${stepId}
                  and contact_id = ${contactId}
                for no key update
              `);

            const [delivery] = rows;

            if (delivery === undefined) {
              return false;
            }

            yield* db.execute(sql`
              insert into delivery_events (
                organization_id,
                automation_run_id,
                automation_step_id,
                contact_id,
                kind,
                provider_message_id,
                url
              )
              values (
                ${organization},
                ${runId},
                ${stepId},
                ${contactId},
                'clicked',
                ${delivery.provider_message_id},
                ${url}
              )
            `);

            const firstClick = delivery.clicked_at === null;

            if (firstClick) {
              yield* db.execute(sql`
                update automation_deliveries
                set clicked_at = now()
                where organization_id = ${organization}
                  and run_id = ${runId}
                  and step_id = ${stepId}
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

            return true;
          })
        )
        .pipe(Effect.orDie);

    return {
      recordAutomationClick: (runId, stepId, contactId, url) =>
        Effect.gen(function* recordAutoClick() {
          const organization = yield* currentOrganizationId;

          return yield* recordAutomationClick(
            organization,
            runId,
            stepId,
            contactId,
            url
          );
        }),

      recordAutomationOpen: (runId, stepId, contactId, context) =>
        Effect.gen(function* recordAutoOpen() {
          const organization = yield* currentOrganizationId;

          return yield* recordAutomationOpen(
            organization,
            runId,
            stepId,
            contactId,
            context
          );
        }),

      recordClick: (campaignId, contactId, url) =>
        Effect.gen(function* recordClick() {
          const organization = yield* currentOrganizationId;

          return yield* recordCampaignClick(
            organization,
            campaignId,
            contactId,
            url
          );
        }),

      recordOpen: (campaignId, contactId, context) =>
        Effect.gen(function* recordOpen() {
          const organization = yield* currentOrganizationId;

          return yield* recordCampaignOpen(
            organization,
            campaignId,
            contactId,
            context
          );
        }),
    };
  })
);
