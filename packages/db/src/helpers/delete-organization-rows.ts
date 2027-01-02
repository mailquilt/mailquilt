import type { OrganizationId } from "@repo/domain";
import { and, asc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { Effect } from "effect";

import type { Database } from "../database.ts";
import {
  automations,
  campaignIspTotals,
  campaigns,
  campaignTotals,
  contactImports,
  invitations,
  lists,
  organizationOwnershipTransfers,
  organizations,
  templates,
} from "../schema.ts";

const ORGANIZATION_DELETE_BATCH_SIZE = 5000;

const ORGANIZATION_PARENT_CHUNK_SIZE = 500;

const ORGANIZATION_PURGE_DEFAULT_MAX_CHUNKS = 20;

const EMPTY_IMAGE_KEYS: readonly string[] = [];

type DatabaseService = typeof Database.Service;

type BatchDeleteQueryBuilder = (organizationId: OrganizationId) => SQL;

/**
 * Tombstones an Organization inside the caller's open transaction (with the
 * `organizations` row already locked `FOR UPDATE`), immediately hiding it from
 * every API/auth path, pausing/cancelling active sends, revoking pending
 * invites and transfers, and releasing globally unique billing seats, domains,
 * archive slugs, and signup-form slugs (ADR 0050).
 */
export const tombstoneOrganizationInTx = (
  db: DatabaseService,
  organizationId: OrganizationId
) =>
  Effect.gen(function* markOrganizationTombstoned() {
    yield* db
      .update(organizations)
      .set({
        billingAccountId: null,
        deletingAt: sql`coalesce(${organizations.deletingAt}, now())`,
        publicArchiveEnabled: false,
        publicArchiveSlug: null,
        publicPagesDomain: null,
        publicPagesDomainLastCheck: null,
        publicPagesDomainVerifiedAt: null,
        suspendedAt: sql`coalesce(${organizations.suspendedAt}, now())`,
        suspendedReason: sql`coalesce(${organizations.suspendedReason}, 'Organization deleted')`,
        trackingDomain: null,
        trackingDomainLastCheck: null,
        trackingDomainVerifiedAt: null,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(organizations.id, organizationId),
          isNull(organizations.deletingAt)
        )
      )
      .pipe(Effect.orDie);

    yield* db
      .update(campaigns)
      .set({
        snapshotCursorContactId: sql`case when ${campaigns.status} = 'preparing' then null else ${campaigns.snapshotCursorContactId} end`,
        status: sql`case when ${campaigns.status} in ('scheduled', 'preparing') then 'cancelled' else 'paused' end`,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(campaigns.organizationId, organizationId),
          inArray(campaigns.status, ["scheduled", "preparing", "sending"])
        )
      )
      .pipe(Effect.orDie);

    yield* db
      .update(automations)
      .set({ status: "paused", updatedAt: sql`now()` })
      .where(
        and(
          eq(automations.organizationId, organizationId),
          eq(automations.status, "active")
        )
      )
      .pipe(Effect.orDie);

    yield* db
      .update(lists)
      .set({
        signupFormEnabled: false,
        signupFormSlug: null,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(lists.organizationId, organizationId),
          or(eq(lists.signupFormEnabled, true), isNotNull(lists.signupFormSlug))
        )
      )
      .pipe(Effect.orDie);

    yield* db
      .update(invitations)
      .set({ revokedAt: sql`now()` })
      .where(
        and(
          eq(invitations.organizationId, organizationId),
          isNull(invitations.acceptedAt),
          isNull(invitations.revokedAt)
        )
      )
      .pipe(Effect.orDie);

    yield* db
      .update(organizationOwnershipTransfers)
      .set({ cancelledAt: sql`now()`, status: "cancelled" })
      .where(
        and(
          eq(organizationOwnershipTransfers.organizationId, organizationId),
          eq(organizationOwnershipTransfers.status, "pending")
        )
      )
      .pipe(Effect.orDie);

    yield* db
      .update(contactImports)
      .set({
        completedAt: sql`now()`,
        errorMessage: "Organization deleted",
        status: "failed",
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(contactImports.organizationId, organizationId),
          inArray(contactImports.status, [
            "pending_mapping",
            "queued",
            "processing",
          ])
        )
      )
      .pipe(Effect.orDie);
  });

const PRE_AUTOMATION_VERSION_BATCH_QUERIES: readonly BatchDeleteQueryBuilder[] =
  [
    (organizationId) => sql`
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
    `,
    (organizationId) => sql`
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
    `,
    (organizationId) => sql`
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
    `,
    (organizationId) => sql`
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
    `,
    (organizationId) => sql`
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
    `,
  ];

const POST_AUTOMATION_VERSION_BATCH_QUERIES: readonly BatchDeleteQueryBuilder[] =
  [
    (organizationId) => sql`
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
    `,
    (organizationId) => sql`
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
    `,
    (organizationId) => sql`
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
    `,
  ];

const PRE_TEMPLATE_VERSION_BATCH_QUERIES: readonly BatchDeleteQueryBuilder[] = [
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
    with doomed as (
      select organization_id
      from sunset_policies
      where organization_id = ${organizationId}
      limit ${ORGANIZATION_DELETE_BATCH_SIZE}
    ),
    removed as (
      delete from sunset_policies
      where organization_id in (select organization_id from doomed)
      returning 1
    )
    select count(*)::int as deleted from removed
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
  (organizationId) => sql`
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
  `,
];

const POST_TEMPLATE_VERSION_BATCH_QUERIES: readonly BatchDeleteQueryBuilder[] =
  [
    (organizationId) => sql`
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
    `,
    (organizationId) => sql`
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
    `,
    (organizationId) => sql`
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
    `,
    (organizationId) => sql`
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
    `,
    (organizationId) => sql`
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
    `,
    (organizationId) => sql`
      with doomed as (
        select organization_id
        from organization_ai_integrations
        where organization_id = ${organizationId}
        limit ${ORGANIZATION_DELETE_BATCH_SIZE}
      ),
      removed as (
        delete from organization_ai_integrations
        where organization_id in (select organization_id from doomed)
        returning 1
      )
      select count(*)::int as deleted from removed
    `,
    (organizationId) => sql`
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
    `,
    (organizationId) => sql`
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
    `,
    (organizationId) => sql`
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
    `,
  ];

const CONFIRMATION_DELIVERY_CLAIMS_QUERY: BatchDeleteQueryBuilder = (
  organizationId
) => sql`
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
`;

interface ChunkBudget {
  readonly maxChunks: number;
  used: number;
}

const executeBatchDelete = (db: DatabaseService, query: SQL) =>
  db.execute<{ readonly deleted: number }>(query).pipe(
    Effect.map(({ rows }) => rows[0]?.deleted ?? 0),
    Effect.orDie
  );

const drainBatchQuery = (
  db: DatabaseService,
  budget: ChunkBudget,
  query: SQL
) =>
  Effect.gen(function* drainSingleQuery() {
    for (;;) {
      if (budget.used >= budget.maxChunks) {
        return false;
      }

      const deleted = yield* executeBatchDelete(db, query);

      if (deleted > 0) {
        budget.used += 1;
      }

      if (deleted < ORGANIZATION_DELETE_BATCH_SIZE) {
        return true;
      }
    }
  });

const drainQueryGroup = (
  db: DatabaseService,
  budget: ChunkBudget,
  organizationId: OrganizationId,
  builders: readonly BatchDeleteQueryBuilder[]
) =>
  Effect.gen(function* drainGroup() {
    for (const buildQuery of builders) {
      const completed = yield* drainBatchQuery(
        db,
        budget,
        buildQuery(organizationId)
      );

      if (!completed) {
        return false;
      }
    }

    return true;
  });

const drainCampaignParentChunks = (
  db: DatabaseService,
  budget: ChunkBudget,
  organizationId: OrganizationId
) =>
  Effect.gen(function* drainCampaignChunks() {
    for (;;) {
      if (budget.used >= budget.maxChunks) {
        return false;
      }

      const batch = yield* db
        .select({ id: campaigns.id })
        .from(campaigns)
        .where(eq(campaigns.organizationId, organizationId))
        .orderBy(asc(campaigns.id))
        .limit(ORGANIZATION_PARENT_CHUNK_SIZE)
        .pipe(Effect.orDie);

      if (batch.length === 0) {
        return true;
      }

      const campaignIds = batch.map((row) => row.id);

      const campaignChildQueries: readonly SQL[] = [
        sql`
          with doomed as (
            select campaign_id, contact_id
            from campaign_recipients
            where campaign_id = any(${sql.param(campaignIds)}::text[])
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
        `,
        sql`
          with doomed as (
            select campaign_id, list_id
            from campaign_lists
            where campaign_id = any(${sql.param(campaignIds)}::text[])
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
        `,
        sql`
          with doomed as (
            select campaign_id, contact_id, url_hash
            from campaign_recipient_link_clicks
            where organization_id = ${organizationId}
              and campaign_id = any(${sql.param(campaignIds)}::text[])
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
        `,
        sql`
          with doomed as (
            select campaign_id, url_hash
            from campaign_link_clicks
            where organization_id = ${organizationId}
              and campaign_id = any(${sql.param(campaignIds)}::text[])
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
        `,
      ];

      for (const query of campaignChildQueries) {
        if (!(yield* drainBatchQuery(db, budget, query))) {
          return false;
        }
      }

      if (budget.used >= budget.maxChunks) {
        return false;
      }

      yield* db
        .delete(campaignIspTotals)
        .where(
          and(
            eq(campaignIspTotals.organizationId, organizationId),
            sql`${campaignIspTotals.campaignId} = any(${sql.param(campaignIds)}::text[])`
          )
        )
        .pipe(Effect.orDie);

      yield* db
        .delete(campaignTotals)
        .where(
          and(
            eq(campaignTotals.organizationId, organizationId),
            sql`${campaignTotals.campaignId} = any(${sql.param(campaignIds)}::text[])`
          )
        )
        .pipe(Effect.orDie);

      yield* db
        .delete(campaigns)
        .where(
          and(
            eq(campaigns.organizationId, organizationId),
            sql`${campaigns.id} = any(${sql.param(campaignIds)}::text[])`
          )
        )
        .pipe(Effect.orDie);

      budget.used += 1;

      if (batch.length < ORGANIZATION_PARENT_CHUNK_SIZE) {
        return true;
      }
    }
  });

const drainContactImportParentChunks = (
  db: DatabaseService,
  budget: ChunkBudget,
  organizationId: OrganizationId
) =>
  Effect.gen(function* drainImportChunks() {
    for (;;) {
      if (budget.used >= budget.maxChunks) {
        return false;
      }

      const batch = yield* db
        .select({ id: contactImports.id })
        .from(contactImports)
        .where(eq(contactImports.organizationId, organizationId))
        .orderBy(asc(contactImports.id))
        .limit(ORGANIZATION_PARENT_CHUNK_SIZE)
        .pipe(Effect.orDie);

      if (batch.length === 0) {
        return true;
      }

      const importIds = batch.map((row) => row.id);

      const importChildQueries: readonly SQL[] = [
        sql`
          with doomed as (
            select import_id, row_number
            from contact_import_rows
            where import_id = any(${sql.param(importIds)}::text[])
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
        `,
        sql`
          with doomed as (
            select import_id, row_number
            from contact_import_skipped_rows
            where import_id = any(${sql.param(importIds)}::text[])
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
        `,
      ];

      for (const query of importChildQueries) {
        if (!(yield* drainBatchQuery(db, budget, query))) {
          return false;
        }
      }

      if (budget.used >= budget.maxChunks) {
        return false;
      }

      yield* db
        .delete(contactImports)
        .where(
          and(
            eq(contactImports.organizationId, organizationId),
            sql`${contactImports.id} = any(${sql.param(importIds)}::text[])`
          )
        )
        .pipe(Effect.orDie);

      budget.used += 1;

      if (batch.length < ORGANIZATION_PARENT_CHUNK_SIZE) {
        return true;
      }
    }
  });

const drainOrganizationImages = (
  db: DatabaseService,
  budget: ChunkBudget,
  organizationId: OrganizationId,
  imageKeys: string[],
  deleteStorageKeys?: (keys: readonly string[]) => Effect.Effect<void>
) =>
  Effect.gen(function* drainImages() {
    for (;;) {
      if (budget.used >= budget.maxChunks) {
        return false;
      }

      const { rows } = yield* db
        .execute<{ readonly id: string; readonly storage_key: string }>(sql`
          select id, storage_key
          from images
          where organization_id = ${organizationId}
          order by id asc
          limit ${ORGANIZATION_DELETE_BATCH_SIZE}
        `)
        .pipe(Effect.orDie);

      if (rows.length > 0) {
        const batchIds = rows.map((row) => row.id);
        const batchKeys = rows.map((row) => row.storage_key);

        if (deleteStorageKeys !== undefined) {
          yield* deleteStorageKeys(batchKeys);
        }

        yield* db
          .execute(sql`
            delete from images
            where organization_id = ${organizationId}
              and id = any(${sql.param(batchIds)}::text[])
          `)
          .pipe(Effect.orDie);

        budget.used += 1;

        for (const key of batchKeys) {
          imageKeys.push(key);
        }
      }

      if (rows.length < ORGANIZATION_DELETE_BATCH_SIZE) {
        return true;
      }
    }
  });

/**
 * Drains up to `maxChunks` bounded 5,000-row delete statements for a tombstoned
 * Organization as independent autocommit statements so WAL, locks, and vacuum
 * stay bounded across large tenants (ADR 0050).
 *
 * `members` is intentionally left until the final `DELETE FROM organizations`
 * so the `members_ensure_organization_has_owner` trigger sees the Organization
 * removed.
 */
export const purgeTombstonedOrganizationBatch = (
  db: DatabaseService,
  organizationId: OrganizationId,
  options?: {
    readonly deleteStorageKeys?:
      | ((keys: readonly string[]) => Effect.Effect<void>)
      | undefined;
    readonly maxChunks?: number | undefined;
  }
) =>
  Effect.gen(function* purgeOrganizationSlice() {
    const [tombstoned] = yield* db
      .select({ id: organizations.id })
      .from(organizations)
      .where(
        and(
          eq(organizations.id, organizationId),
          isNotNull(organizations.deletingAt)
        )
      )
      .limit(1)
      .pipe(Effect.orDie);

    if (tombstoned === undefined) {
      return { done: true, imageKeys: EMPTY_IMAGE_KEYS };
    }

    const budget: ChunkBudget = {
      maxChunks: Math.max(
        1,
        options?.maxChunks ?? ORGANIZATION_PURGE_DEFAULT_MAX_CHUNKS
      ),
      used: 0,
    };

    const imageKeys: string[] = [];

    const steps: readonly (() => Effect.Effect<boolean>)[] = [
      () =>
        drainQueryGroup(
          db,
          budget,
          organizationId,
          PRE_AUTOMATION_VERSION_BATCH_QUERIES
        ),
      () =>
        db
          .update(automations)
          .set({ publishedVersionId: null, status: "draft" })
          .where(
            and(
              eq(automations.organizationId, organizationId),
              isNotNull(automations.publishedVersionId)
            )
          )
          .pipe(Effect.as(true), Effect.orDie),
      () =>
        drainQueryGroup(
          db,
          budget,
          organizationId,
          POST_AUTOMATION_VERSION_BATCH_QUERIES
        ),
      () => drainCampaignParentChunks(db, budget, organizationId),
      () => drainContactImportParentChunks(db, budget, organizationId),
      () =>
        drainQueryGroup(
          db,
          budget,
          organizationId,
          PRE_TEMPLATE_VERSION_BATCH_QUERIES
        ),
      () =>
        db
          .update(templates)
          .set({
            hasUnpublishedChanges: false,
            publishedVersionId: null,
            publishedVersionNumber: null,
          })
          .where(
            and(
              eq(templates.organizationId, organizationId),
              isNotNull(templates.publishedVersionId)
            )
          )
          .pipe(Effect.as(true), Effect.orDie),
      () =>
        drainQueryGroup(
          db,
          budget,
          organizationId,
          POST_TEMPLATE_VERSION_BATCH_QUERIES
        ),
      () =>
        drainOrganizationImages(
          db,
          budget,
          organizationId,
          imageKeys,
          options?.deleteStorageKeys
        ),
      () =>
        drainBatchQuery(
          db,
          budget,
          CONFIRMATION_DELIVERY_CLAIMS_QUERY(organizationId)
        ),
    ];

    for (const runStep of steps) {
      if (!(yield* runStep())) {
        return { done: false, imageKeys };
      }
    }

    if (budget.used >= budget.maxChunks) {
      return { done: false, imageKeys };
    }

    yield* db
      .delete(organizations)
      .where(
        and(
          eq(organizations.id, organizationId),
          isNotNull(organizations.deletingAt)
        )
      )
      .pipe(Effect.orDie);

    return { done: true, imageKeys };
  });
