import type { OrganizationId } from "@repo/domain";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { Effect } from "effect";

import type { Database } from "../database.ts";
import {
  automations,
  campaignIspTotals,
  campaigns,
  campaignTotals,
  contactImports,
  organizations,
  templates,
} from "../schema.ts";

const ORGANIZATION_DELETE_BATCH_SIZE = 5000;

const ORGANIZATION_PARENT_CHUNK_SIZE = 500;

type DatabaseService = typeof Database.Service;

const deleteInBatches = (
  deleteBatch: () => Effect.Effect<number>,
  batchSize = ORGANIZATION_DELETE_BATCH_SIZE
) =>
  Effect.gen(function* drainDeleteBatches() {
    for (;;) {
      const deleted = yield* deleteBatch();

      if (deleted < batchSize) {
        return;
      }
    }
  });

/**
 * Deletes an Organization and every high-volume child table in bounded batches
 * inside the caller's open transaction, returning every removed image storage
 * key so the caller can delete S3 objects after the transaction commits.
 *
 * `members` is intentionally left until `DELETE FROM organizations` so the
 * `members_ensure_organization_has_owner` trigger sees the Organization removed.
 */
export const deleteOrganizationRows = (
  db: DatabaseService,
  organizationId: OrganizationId
) =>
  Effect.gen(function* removeOrganizationRows() {
    const executeBatchDelete = (query: SQL) =>
      db.execute<{ readonly deleted: number }>(query).pipe(
        Effect.map(({ rows }) => rows[0]?.deleted ?? 0),
        Effect.orDie
      );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select run_id
          from automation_run_waits
          where organization_id = ${organizationId}
          order by run_id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from automation_run_waits
          where organization_id = ${organizationId}
            and run_id in (select run_id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select run_id, step_id
          from automation_deliveries
          where organization_id = ${organizationId}
          order by run_id asc, step_id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from automation_deliveries as ad
          using doomed as d
          where ad.run_id = d.run_id
            and ad.step_id = d.step_id
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select run_id, step_id
          from automation_run_steps
          where organization_id = ${organizationId}
          order by run_id asc, step_id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from automation_run_steps as ars
          using doomed as d
          where ars.run_id = d.run_id
            and ars.step_id = d.step_id
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from automation_runs
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from automation_runs
          where organization_id = ${organizationId}
            and id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select organization_id, version_id, step_id
          from automation_step_counts
          where organization_id = ${organizationId}
          order by version_id asc, step_id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from automation_step_counts as sc
          using doomed as d
          where sc.organization_id = d.organization_id
            and sc.version_id = d.version_id
            and sc.step_id = d.step_id
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* db
      .update(automations)
      .set({ publishedVersionId: null, status: "draft" })
      .where(eq(automations.organizationId, organizationId))
      .pipe(Effect.orDie);

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from automation_versions
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from automation_versions
          where organization_id = ${organizationId}
            and id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from automations
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from automations
          where organization_id = ${organizationId}
            and id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select occurred_at, id
          from delivery_events
          where organization_id = ${organizationId}
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from delivery_events as de
          using doomed as d
          where de.occurred_at = d.occurred_at
            and de.id = d.id
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    for (;;) {
      const batch = yield* db
        .select({ id: campaigns.id })
        .from(campaigns)
        .where(eq(campaigns.organizationId, organizationId))
        .orderBy(asc(campaigns.id))
        .limit(ORGANIZATION_PARENT_CHUNK_SIZE)
        .pipe(Effect.orDie);

      if (batch.length === 0) {
        break;
      }

      const campaignIds = batch.map((row) => row.id);

      const campaignIdList = sql.join(
        campaignIds.map((id) => sql`${id}`),
        sql`, `
      );

      yield* deleteInBatches(() =>
        executeBatchDelete(sql`
          with doomed as (
            select campaign_id, contact_id
            from campaign_recipients
            where campaign_id in (${campaignIdList})
              and organization_id = ${organizationId}
            order by campaign_id asc, contact_id asc
            limit ${ORGANIZATION_DELETE_BATCH_SIZE}
          ),
          removed as (
            delete from campaign_recipients as cr
            using doomed as d
            where cr.campaign_id = d.campaign_id
              and cr.contact_id = d.contact_id
            returning 1
          )
          select count(*)::int as deleted from removed
        `)
      );

      yield* deleteInBatches(() =>
        executeBatchDelete(sql`
          with doomed as (
            select campaign_id, list_id
            from campaign_lists
            where campaign_id in (${campaignIdList})
              and organization_id = ${organizationId}
            order by campaign_id asc, list_id asc
            limit ${ORGANIZATION_DELETE_BATCH_SIZE}
          ),
          removed as (
            delete from campaign_lists as cl
            using doomed as d
            where cl.campaign_id = d.campaign_id
              and cl.list_id = d.list_id
            returning 1
          )
          select count(*)::int as deleted from removed
        `)
      );

      yield* deleteInBatches(() =>
        executeBatchDelete(sql`
          with doomed as (
            select campaign_id, contact_id, url_hash
            from campaign_recipient_link_clicks
            where organization_id = ${organizationId}
              and campaign_id in (${campaignIdList})
            order by campaign_id asc, contact_id asc, url_hash asc
            limit ${ORGANIZATION_DELETE_BATCH_SIZE}
          ),
          removed as (
            delete from campaign_recipient_link_clicks as crlc
            using doomed as d
            where crlc.organization_id = ${organizationId}
              and crlc.campaign_id = d.campaign_id
              and crlc.contact_id = d.contact_id
              and crlc.url_hash = d.url_hash
            returning 1
          )
          select count(*)::int as deleted from removed
        `)
      );

      yield* deleteInBatches(() =>
        executeBatchDelete(sql`
          with doomed as (
            select campaign_id, url_hash
            from campaign_link_clicks
            where organization_id = ${organizationId}
              and campaign_id in (${campaignIdList})
            order by campaign_id asc, url_hash asc
            limit ${ORGANIZATION_DELETE_BATCH_SIZE}
          ),
          removed as (
            delete from campaign_link_clicks as clc
            using doomed as d
            where clc.organization_id = ${organizationId}
              and clc.campaign_id = d.campaign_id
              and clc.url_hash = d.url_hash
            returning 1
          )
          select count(*)::int as deleted from removed
        `)
      );

      yield* db
        .delete(campaignIspTotals)
        .where(
          and(
            eq(campaignIspTotals.organizationId, organizationId),
            inArray(campaignIspTotals.campaignId, campaignIds)
          )
        )
        .pipe(Effect.orDie);

      yield* db
        .delete(campaignTotals)
        .where(
          and(
            eq(campaignTotals.organizationId, organizationId),
            inArray(campaignTotals.campaignId, campaignIds)
          )
        )
        .pipe(Effect.orDie);

      yield* db
        .delete(campaigns)
        .where(
          and(
            eq(campaigns.organizationId, organizationId),
            inArray(campaigns.id, campaignIds)
          )
        )
        .pipe(Effect.orDie);

      if (batch.length < ORGANIZATION_PARENT_CHUNK_SIZE) {
        break;
      }
    }

    for (;;) {
      const batch = yield* db
        .select({ id: contactImports.id })
        .from(contactImports)
        .where(eq(contactImports.organizationId, organizationId))
        .orderBy(asc(contactImports.id))
        .limit(ORGANIZATION_PARENT_CHUNK_SIZE)
        .pipe(Effect.orDie);

      if (batch.length === 0) {
        break;
      }

      const importIds = batch.map((row) => row.id);

      const importIdList = sql.join(
        importIds.map((id) => sql`${id}`),
        sql`, `
      );

      yield* deleteInBatches(() =>
        executeBatchDelete(sql`
          with doomed as (
            select import_id, row_number
            from contact_import_rows
            where import_id in (${importIdList})
              and organization_id = ${organizationId}
            order by import_id asc, row_number asc
            limit ${ORGANIZATION_DELETE_BATCH_SIZE}
          ),
          removed as (
            delete from contact_import_rows as r
            using doomed as d
            where r.import_id = d.import_id
              and r.row_number = d.row_number
            returning 1
          )
          select count(*)::int as deleted from removed
        `)
      );

      yield* deleteInBatches(() =>
        executeBatchDelete(sql`
          with doomed as (
            select import_id, row_number
            from contact_import_skipped_rows
            where import_id in (${importIdList})
              and organization_id = ${organizationId}
            order by import_id asc, row_number asc
            limit ${ORGANIZATION_DELETE_BATCH_SIZE}
          ),
          removed as (
            delete from contact_import_skipped_rows as r
            using doomed as d
            where r.import_id = d.import_id
              and r.row_number = d.row_number
            returning 1
          )
          select count(*)::int as deleted from removed
        `)
      );

      yield* db
        .delete(contactImports)
        .where(
          and(
            eq(contactImports.organizationId, organizationId),
            inArray(contactImports.id, importIds)
          )
        )
        .pipe(Effect.orDie);

      if (batch.length < ORGANIZATION_PARENT_CHUNK_SIZE) {
        break;
      }
    }

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select contact_id, field_id
          from contact_field_values
          where organization_id = ${organizationId}
          order by contact_id asc, field_id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from contact_field_values as cfv
          using doomed as d
          where cfv.contact_id = d.contact_id
            and cfv.field_id = d.field_id
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select occurred_at, id
          from contact_events
          where organization_id = ${organizationId}
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from contact_events as ce
          using doomed as d
          where ce.occurred_at = d.occurred_at
            and ce.id = d.id
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select organization_id, idempotency_key
          from contact_event_idempotency
          where organization_id = ${organizationId}
          order by idempotency_key asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from contact_event_idempotency as cei
          using doomed as d
          where cei.organization_id = d.organization_id
            and cei.idempotency_key = d.idempotency_key
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from contact_consent_events
          where organization_id = ${organizationId}
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from contact_consent_events
          where id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from consent_artifacts
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from consent_artifacts
          where organization_id = ${organizationId}
            and id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from subscriptions
          where organization_id = ${organizationId}
          order by contact_id asc, id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from subscriptions
          where id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select provider_message_id
          from confirmation_deliveries
          where organization_id = ${organizationId}
          order by provider_message_id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from confirmation_deliveries
          where organization_id = ${organizationId}
            and provider_message_id in (select provider_message_id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select contact_id, tag_id
          from contact_tags
          where organization_id = ${organizationId}
          order by contact_id asc, tag_id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from contact_tags as ct
          using doomed as d
          where ct.contact_id = d.contact_id
            and ct.tag_id = d.tag_id
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select contact_id
          from contact_engagement
          where organization_id = ${organizationId}
          order by contact_id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from contact_engagement as ce
          using doomed as d
          where ce.contact_id = d.contact_id
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select contact_id
          from contact_sunset_warnings
          where organization_id = ${organizationId}
          order by contact_id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from contact_sunset_warnings as csw
          using doomed as d
          where csw.organization_id = ${organizationId}
            and csw.contact_id = d.contact_id
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from link_trigger_executions
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from link_trigger_executions
          where id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from link_triggers
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from link_triggers
          where id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from sunset_policy_runs
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from sunset_policy_runs
          where id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* executeBatchDelete(sql`
      with removed as (
        delete from sunset_policies
        where organization_id = ${organizationId}
        returning 1
      )
      select count(*)::int as deleted from removed
    `);

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from contacts
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from contacts
          where organization_id = ${organizationId}
            and id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from suppressions
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from suppressions
          where id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from security_events
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from security_events
          where id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select message_id
          from sns_messages
          where organization_id = ${organizationId}
          order by message_id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from sns_messages
          where organization_id = ${organizationId}
            and message_id in (select message_id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select message_id, email_lower
          from transactional_recipient_feedback
          where organization_id = ${organizationId}
          order by message_id asc, email_lower asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from transactional_recipient_feedback as trf
          using doomed as d
          where trf.organization_id = ${organizationId}
            and trf.message_id = d.message_id
            and trf.email_lower = d.email_lower
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from transactional_messages
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from transactional_messages
          where organization_id = ${organizationId}
            and id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from incoming_webhook_samples
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from incoming_webhook_samples
          where id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select organization_id, webhook_id, deduplication_id
          from incoming_webhook_deduplications
          where organization_id = ${organizationId}
          order by webhook_id asc, deduplication_id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from incoming_webhook_deduplications as d
          using doomed
          where d.organization_id = doomed.organization_id
            and d.webhook_id = doomed.webhook_id
            and d.deduplication_id = doomed.deduplication_id
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from incoming_webhooks
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from incoming_webhooks
          where id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from content_blocks
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from content_blocks
          where id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from outbound_webhook_deliveries
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from outbound_webhook_deliveries
          where organization_id = ${organizationId}
            and id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from outbound_webhooks
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from outbound_webhooks
          where id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from provider_webhook_deliveries
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from provider_webhook_deliveries
          where organization_id = ${organizationId}
            and id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* db
      .update(templates)
      .set({
        hasUnpublishedChanges: false,
        publishedVersionId: null,
        publishedVersionNumber: null,
      })
      .where(eq(templates.organizationId, organizationId))
      .pipe(Effect.orDie);

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from template_versions
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from template_versions
          where organization_id = ${organizationId}
            and id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from templates
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from templates
          where id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from provider_setup_sessions
          where organization_id = ${organizationId}
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from provider_setup_sessions
          where id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from invitations
          where organization_id = ${organizationId}
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from invitations
          where id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from integrations
          where organization_id = ${organizationId}
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from integrations
          where id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* executeBatchDelete(sql`
      with removed as (
        delete from organization_ai_integrations
        where organization_id = ${organizationId}
        returning 1
      )
      select count(*)::int as deleted from removed
    `);

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from mcp_approval_requests
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from mcp_approval_requests
          where id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from mcp_oauth_tokens
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from mcp_oauth_tokens
          where id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select id
          from mcp_oauth_codes
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from mcp_oauth_codes
          where id in (select id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    const imageKeys: string[] = [];

    for (;;) {
      const { rows } = yield* db
        .execute<{ readonly storage_key: string }>(sql`
          with doomed as (
            select id
            from images
            where organization_id = ${organizationId}
            order by id asc
            limit ${ORGANIZATION_DELETE_BATCH_SIZE}
          )
          delete from images
          where id in (select id from doomed)
          returning storage_key
        `)
        .pipe(Effect.orDie);

      for (const row of rows) {
        imageKeys.push(row.storage_key);
      }

      if (rows.length < ORGANIZATION_DELETE_BATCH_SIZE) {
        break;
      }
    }

    yield* deleteInBatches(() =>
      executeBatchDelete(sql`
        with doomed as (
          select claim_id
          from confirmation_delivery_claims
          where organization_id = ${organizationId}
          order by claim_id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        ),
        removed as (
          delete from confirmation_delivery_claims
          where organization_id = ${organizationId}
            and claim_id in (select claim_id from doomed)
          returning 1
        )
        select count(*)::int as deleted from removed
      `)
    );

    yield* db
      .delete(organizations)
      .where(eq(organizations.id, organizationId))
      .pipe(Effect.orDie);

    return imageKeys;
  });
