import {
  currentOrganizationId,
  currentRole,
  currentUserId,
  Organizations,
} from "@repo/core";
import type { OrganizationId } from "@repo/domain";
import {
  AddressCheckSettingsSchema,
  InstanceOrganization,
  newMemberId,
  newOrganizationId,
  Organization,
  OrganizationNotFound,
  RoleSchema,
  TrackingDomainCheck,
  TrackingDomainUnavailable,
} from "@repo/domain";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "./database.ts";
import { isUniqueConstraintViolation } from "./pg-errors.ts";
import { requireActingRole } from "./require-acting-role.ts";
import {
  automations,
  campaigns,
  campaignTotals,
  contactImports,
  members,
  organizations,
  users,
} from "./schema.ts";

const ORGANIZATION_DELETE_BATCH_SIZE = 5000;

const ORGANIZATION_PARENT_CHUNK_SIZE = 500;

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

const decodeOrganization = Schema.decodeUnknownEffect(Organization);

const TrackingDomainCheckJson = Schema.toCodecJson(TrackingDomainCheck);
const encodeTrackingDomainCheck = Schema.encodeEffect(TrackingDomainCheckJson);

const decodeTrackingDomainCheck = Schema.decodeUnknownEffect(
  TrackingDomainCheckJson
);

const decodeAddressCheckSettings = Schema.decodeUnknownEffect(
  AddressCheckSettingsSchema
);

const decodeInstanceOrganization =
  Schema.decodeUnknownEffect(InstanceOrganization);

const decodeRole = Schema.decodeUnknownEffect(RoleSchema);

const toNullableUtc = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

const decodeOrganizationRow = (row: {
  readonly id: string;
  readonly name: string;
  readonly postalAddress: string | null;
  readonly role: string;
  readonly suspendedAt: Date | null;
  readonly suspendedReason: string | null;
  readonly trackingDomain: string | null;
  readonly trackingDomainLastCheck: unknown;
  readonly trackingDomainVerifiedAt: Date | null;
}) =>
  Effect.gen(function* toOrganization() {
    const trackingDomainLastCheck =
      row.trackingDomainLastCheck === null
        ? null
        : yield* decodeTrackingDomainCheck(row.trackingDomainLastCheck);

    return yield* decodeOrganization({
      id: row.id,
      name: row.name,
      postalAddress: row.postalAddress,
      role: row.role,
      suspendedAt: toNullableUtc(row.suspendedAt),
      suspendedReason: row.suspendedReason,
      trackingDomain: row.trackingDomain,
      trackingDomainLastCheck,
      trackingDomainVerifiedAt: toNullableUtc(row.trackingDomainVerifiedAt),
    });
  });

const ORGANIZATION_COLUMNS = {
  id: organizations.id,
  name: organizations.name,
  postalAddress: organizations.postalAddress,
  suspendedAt: organizations.suspendedAt,
  suspendedReason: organizations.suspendedReason,
  trackingDomain: organizations.trackingDomain,
  trackingDomainLastCheck: organizations.trackingDomainLastCheck,
  trackingDomainVerifiedAt: organizations.trackingDomainVerifiedAt,
} as const;

/**
 * Organizations and their members in Postgres. A failed query is a defect:
 * the request fails with a 500 rather than answering with partial data.
 */
export const OrganizationsLive = Layer.effect(
  Organizations,
  Effect.gen(function* organizationsRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    const executeBatchDelete = (query: SQL) =>
      db.execute<{ readonly deleted: number }>(query).pipe(
        Effect.map(({ rows }) => rows[0]?.deleted ?? 0),
        Effect.orDie
      );

    const deleteAutomationData = (organizationId: OrganizationId) =>
      Effect.gen(function* removeAutomationData() {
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
      });

    const deleteCampaignData = (organizationId: OrganizationId) =>
      Effect.gen(function* removeCampaignData() {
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
            return;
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
            return;
          }
        }
      });

    const deleteContactImportData = (organizationId: OrganizationId) =>
      Effect.gen(function* removeContactImportData() {
        for (;;) {
          const batch = yield* db
            .select({ id: contactImports.id })
            .from(contactImports)
            .where(eq(contactImports.organizationId, organizationId))
            .orderBy(asc(contactImports.id))
            .limit(ORGANIZATION_PARENT_CHUNK_SIZE)
            .pipe(Effect.orDie);

          if (batch.length === 0) {
            return;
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
            return;
          }
        }
      });

    const deleteContactData = (organizationId: OrganizationId) =>
      Effect.gen(function* removeContactData() {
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
              order by id asc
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
      });

    const deleteTenantSupportData = (organizationId: OrganizationId) =>
      Effect.gen(function* removeSupportData() {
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
      });

    const deleteOrganizationImages = (organizationId: OrganizationId) =>
      Effect.gen(function* removeImages() {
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
            return imageKeys;
          }
        }
      });

    return {
      create: (owner, name) =>
        db
          .transaction(() =>
            Effect.gen(function* createWithOwner() {
              const id = yield* withRandom(newOrganizationId);
              const memberId = yield* withRandom(newMemberId);

              yield* db.insert(organizations).values({ id, name });
              yield* db.insert(members).values({
                id: memberId,
                organizationId: id,
                role: "owner",
                userId: owner,
              });

              return yield* decodeOrganization({
                id,
                name,
                postalAddress: null,
                role: "owner",
                suspendedAt: null,
                suspendedReason: null,
                trackingDomain: null,
                trackingDomainLastCheck: null,
                trackingDomainVerifiedAt: null,
              });
            })
          )
          .pipe(Effect.orDie),

      current: Effect.gen(function* currentOrganization() {
        const organizationId = yield* currentOrganizationId;
        const role = yield* currentRole;

        const [row] = yield* db
          .select(ORGANIZATION_COLUMNS)
          .from(organizations)
          .where(eq(organizations.id, organizationId))
          .pipe(Effect.orDie);

        if (row === undefined) {
          return yield* new OrganizationNotFound();
        }

        return yield* decodeOrganizationRow({ ...row, role }).pipe(
          Effect.orDie
        );
      }),

      listFor: (user) =>
        db
          .select({
            ...ORGANIZATION_COLUMNS,
            role: members.role,
          })
          .from(members)
          .innerJoin(
            organizations,
            eq(organizations.id, members.organizationId)
          )
          .where(eq(members.userId, user))
          .orderBy(asc(members.createdAt), asc(members.id))
          .pipe(
            Effect.flatMap(Effect.forEach((row) => decodeOrganizationRow(row))),
            Effect.orDie
          ),

      updatePostalAddress: (postalAddress) =>
        Effect.gen(function* updatePostalAddress() {
          const organizationId = yield* currentOrganizationId;
          const role = yield* currentRole;

          const [row] = yield* db
            .update(organizations)
            .set({ postalAddress, updatedAt: sql`now()` })
            .where(eq(organizations.id, organizationId))
            .returning(ORGANIZATION_COLUMNS)
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new OrganizationNotFound();
          }

          return yield* decodeOrganizationRow({ ...row, role }).pipe(
            Effect.orDie
          );
        }),

      updateTrackingDomain: (trackingDomain) =>
        Effect.gen(function* updateTrackingDomain() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateTrackingDomainInsideTransaction() {
                // WARNING: take `no key update` directly because the UPDATE below also acquires `no key update`, preventing a `share` -> `no key update` upgrade deadlock.
                const { role } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [existing] = yield* db
                  .select({ trackingDomain: organizations.trackingDomain })
                  .from(organizations)
                  .where(eq(organizations.id, organizationId))
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new OrganizationNotFound();
                }

                const changed =
                  trackingDomain === null ||
                  existing.trackingDomain !== trackingDomain;

                const [row] = yield* db
                  .update(organizations)
                  .set(
                    changed
                      ? {
                          trackingDomain,
                          trackingDomainLastCheck: null,
                          trackingDomainVerifiedAt: null,
                          updatedAt: sql`now()`,
                        }
                      : { trackingDomain, updatedAt: sql`now()` }
                  )
                  .where(eq(organizations.id, organizationId))
                  .returning(ORGANIZATION_COLUMNS)
                  .pipe(
                    Effect.catch((error) =>
                      isUniqueConstraintViolation(
                        error,
                        "organizations_tracking_domain_unique"
                      )
                        ? Effect.fail(new TrackingDomainUnavailable())
                        : Effect.die(error)
                    )
                  );

                if (row === undefined) {
                  return yield* new OrganizationNotFound();
                }

                return yield* decodeOrganizationRow({ ...row, role }).pipe(
                  Effect.orDie
                );
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      saveTrackingDomainCheck: (expectedDomain, check) =>
        Effect.gen(function* saveTrackingDomainCheck() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          const encodedCheck = yield* encodeTrackingDomainCheck(check).pipe(
            Effect.orDie
          );

          const checkedAt = DateTime.formatIso(check.checkedAt);

          const verifiedAt =
            check.status === "verified"
              ? DateTime.toDate(check.checkedAt)
              : null;

          return yield* db
            .transaction(() =>
              Effect.gen(function* saveTrackingCheckInsideTransaction() {
                const { role } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [updated] = yield* db
                  .update(organizations)
                  .set({
                    trackingDomainLastCheck: encodedCheck,
                    trackingDomainVerifiedAt: verifiedAt,
                    updatedAt: sql`now()`,
                  })
                  .where(
                    and(
                      eq(organizations.id, organizationId),
                      eq(organizations.trackingDomain, expectedDomain),
                      sql`(${organizations.trackingDomainLastCheck} is null or (${organizations.trackingDomainLastCheck}->>'checkedAt')::timestamptz <= ${checkedAt}::timestamptz)`
                    )
                  )
                  .returning(ORGANIZATION_COLUMNS)
                  .pipe(Effect.orDie);

                if (updated !== undefined) {
                  return yield* decodeOrganizationRow({
                    ...updated,
                    role,
                  }).pipe(Effect.orDie);
                }

                const [current] = yield* db
                  .select(ORGANIZATION_COLUMNS)
                  .from(organizations)
                  .where(eq(organizations.id, organizationId))
                  .pipe(Effect.orDie);

                if (current === undefined) {
                  return yield* new OrganizationNotFound();
                }

                return yield* decodeOrganizationRow({ ...current, role }).pipe(
                  Effect.orDie
                );
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      isVerifiedTrackingDomainAllowed: (hostname) =>
        db
          .select({ id: organizations.id })
          .from(organizations)
          .where(
            and(
              eq(organizations.trackingDomain, hostname),
              isNotNull(organizations.trackingDomainVerifiedAt),
              isNull(organizations.suspendedAt)
            )
          )
          .limit(1)
          .pipe(
            Effect.map((rows) => rows.length > 0),
            Effect.orDie
          ),

      addressCheckSettings: Effect.gen(
        function* currentOrganizationAddressCheckSettings() {
          const organizationId = yield* currentOrganizationId;

          const [row] = yield* db
            .select({
              addressCheckSettings: organizations.addressCheckSettings,
            })
            .from(organizations)
            .where(eq(organizations.id, organizationId))
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new OrganizationNotFound();
          }

          return yield* decodeAddressCheckSettings(
            row.addressCheckSettings
          ).pipe(Effect.orDie);
        }
      ),

      updateAddressCheckSettings: (settings) =>
        Effect.gen(function* updateOrganizationAddressCheckSettings() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateSettingsInsideTransaction() {
                // WARNING: take `no key update` directly because the UPDATE below also acquires `no key update`, preventing a `share` -> `no key update` upgrade deadlock.
                yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [row] = yield* db
                  .update(organizations)
                  .set({
                    addressCheckSettings: {
                      disposableImport: settings.disposableImport,
                      disposableSignup: settings.disposableSignup,
                      mx: settings.mx,
                      role: settings.role,
                    },
                    updatedAt: sql`now()`,
                  })
                  .where(eq(organizations.id, organizationId))
                  .returning({
                    addressCheckSettings: organizations.addressCheckSettings,
                  })
                  .pipe(Effect.orDie);

                if (row === undefined) {
                  return yield* new OrganizationNotFound();
                }

                return yield* decodeAddressCheckSettings(
                  row.addressCheckSettings
                ).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      trackingDomain: Effect.gen(function* currentOrganizationTrackingDomain() {
        const organizationId = yield* currentOrganizationId;

        const [row] = yield* db
          .select({
            trackingDomain: organizations.trackingDomain,
            trackingDomainVerifiedAt: organizations.trackingDomainVerifiedAt,
          })
          .from(organizations)
          .where(eq(organizations.id, organizationId));

        return row === undefined
          ? Option.none()
          : Option.some({
              domain: row.trackingDomain,
              verifiedAt: toNullableUtc(row.trackingDomainVerifiedAt),
            });
      }).pipe(Effect.orDie),

      isSuspended: Effect.gen(function* currentOrganizationIsSuspended() {
        const organizationId = yield* currentOrganizationId;

        const [row] = yield* db
          .select({ suspendedAt: organizations.suspendedAt })
          .from(organizations)
          .where(eq(organizations.id, organizationId));

        return row !== undefined && row.suspendedAt !== null;
      }).pipe(Effect.orDie),

      listAll: db
        .select({
          createdAt: organizations.createdAt,
          id: organizations.id,
          name: organizations.name,
          postalAddress: organizations.postalAddress,
          suspendedAt: organizations.suspendedAt,
          suspendedReason: organizations.suspendedReason,
          trackingDomain: organizations.trackingDomain,
        })
        .from(organizations)
        .orderBy(desc(organizations.createdAt), desc(organizations.id))
        .pipe(
          Effect.flatMap(
            Effect.forEach((row) =>
              decodeInstanceOrganization({
                ...row,
                createdAt: DateTime.fromDateUnsafe(row.createdAt),
                suspendedAt: toNullableUtc(row.suspendedAt),
              })
            )
          ),
          Effect.orDie
        ),

      suspend: (organizationId, reason) =>
        db
          .transaction(() =>
            Effect.gen(function* suspendOrganizationRow() {
              const [existing] = yield* db
                .select({ suspendedAt: organizations.suspendedAt })
                .from(organizations)
                .where(eq(organizations.id, organizationId))
                .for("no key update")
                .pipe(Effect.orDie);

              if (existing === undefined) {
                return yield* new OrganizationNotFound();
              }

              const wasSuspended = existing.suspendedAt !== null;

              const [row] = yield* db
                .update(organizations)
                .set({
                  suspendedAt: sql`now()`,
                  suspendedReason: reason,
                  updatedAt: sql`now()`,
                })
                .where(eq(organizations.id, organizationId))
                .returning({
                  createdAt: organizations.createdAt,
                  id: organizations.id,
                  name: organizations.name,
                  postalAddress: organizations.postalAddress,
                  suspendedAt: organizations.suspendedAt,
                  suspendedReason: organizations.suspendedReason,
                  trackingDomain: organizations.trackingDomain,
                })
                .pipe(Effect.orDie);

              if (row === undefined) {
                return yield* new OrganizationNotFound();
              }

              yield* db
                .update(campaigns)
                .set({ status: "paused", updatedAt: sql`now()` })
                .where(
                  and(
                    eq(campaigns.organizationId, organizationId),
                    eq(campaigns.status, "sending")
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
                .execute(sql`
                  update automation_runs
                  set status = 'paused', updated_at = now()
                  where organization_id = ${organizationId}
                    and status in ('waiting', 'running')
                `)
                .pipe(Effect.orDie);

              const organization = yield* decodeInstanceOrganization({
                ...row,
                createdAt: DateTime.fromDateUnsafe(row.createdAt),
                suspendedAt: toNullableUtc(row.suspendedAt),
              }).pipe(Effect.orDie);

              return { changed: !wasSuspended, organization };
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      unsuspend: (organizationId) =>
        db
          .transaction(() =>
            Effect.gen(function* unsuspendOrganizationRow() {
              const [existing] = yield* db
                .select({ suspendedAt: organizations.suspendedAt })
                .from(organizations)
                .where(eq(organizations.id, organizationId))
                .for("no key update")
                .pipe(Effect.orDie);

              if (existing === undefined) {
                return yield* new OrganizationNotFound();
              }

              const wasSuspended = existing.suspendedAt !== null;

              const [row] = yield* db
                .update(organizations)
                .set({
                  suspendedAt: null,
                  suspendedReason: null,
                  updatedAt: sql`now()`,
                })
                .where(eq(organizations.id, organizationId))
                .returning({
                  createdAt: organizations.createdAt,
                  id: organizations.id,
                  name: organizations.name,
                  postalAddress: organizations.postalAddress,
                  suspendedAt: organizations.suspendedAt,
                  suspendedReason: organizations.suspendedReason,
                  trackingDomain: organizations.trackingDomain,
                })
                .pipe(Effect.orDie);

              if (row === undefined) {
                return yield* new OrganizationNotFound();
              }

              const organization = yield* decodeInstanceOrganization({
                ...row,
                createdAt: DateTime.fromDateUnsafe(row.createdAt),
                suspendedAt: toNullableUtc(row.suspendedAt),
              }).pipe(Effect.orDie);

              return { changed: wasSuspended, organization };
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      roleOf: (user, organization) =>
        db
          .select({ role: members.role })
          .from(members)
          .where(
            and(
              eq(members.userId, user),
              eq(members.organizationId, organization)
            )
          )
          .pipe(
            Effect.flatMap(([row]) =>
              row === undefined
                ? Effect.succeed(Option.none())
                : decodeRole(row.role).pipe(Effect.map(Option.some))
            ),
            Effect.orDie
          ),

      ownerEmails: Effect.gen(function* currentOrganizationOwnerEmails() {
        const organizationId = yield* currentOrganizationId;

        const [organization] = yield* db
          .select({ name: organizations.name })
          .from(organizations)
          .where(eq(organizations.id, organizationId));

        const owners = yield* db
          .select({ email: users.email })
          .from(members)
          .innerJoin(users, eq(users.id, members.userId))
          .where(
            and(
              eq(members.organizationId, organizationId),
              eq(members.role, "owner")
            )
          )
          .orderBy(asc(members.createdAt), asc(members.id));

        return {
          organizationName: organization?.name ?? "",
          ownerEmails: owners.map((row) => row.email),
        };
      }).pipe(Effect.orDie),

      ownerAlertTargetsForUser: (user) =>
        Effect.gen(function* userOrganizationOwnerAlertTargets() {
          const memberships = yield* db
            .select({
              organizationId: organizations.id,
              organizationName: organizations.name,
            })
            .from(members)
            .innerJoin(
              organizations,
              eq(organizations.id, members.organizationId)
            )
            .where(eq(members.userId, user))
            .orderBy(asc(members.createdAt), asc(members.id));

          if (memberships.length === 0) {
            return [];
          }

          const organizationIds = memberships.map(
            (membership) => membership.organizationId
          );

          const owners = yield* db
            .select({
              email: users.email,
              organizationId: members.organizationId,
            })
            .from(members)
            .innerJoin(users, eq(users.id, members.userId))
            .where(
              and(
                inArray(members.organizationId, organizationIds),
                eq(members.role, "owner")
              )
            )
            .orderBy(asc(members.createdAt), asc(members.id));

          const emailsByOrg = new Map<string, string[]>();

          for (const owner of owners) {
            const list = emailsByOrg.get(owner.organizationId);

            if (list === undefined) {
              emailsByOrg.set(owner.organizationId, [owner.email]);
            } else {
              list.push(owner.email);
            }
          }

          return memberships.map((membership) => ({
            organizationName: membership.organizationName,
            ownerEmails: emailsByOrg.get(membership.organizationId) ?? [],
          }));
        }).pipe(Effect.orDie),

      remove: Effect.gen(function* removeOrganization() {
        const organizationId = yield* currentOrganizationId;
        const actorId = yield* currentUserId;

        return yield* db
          .transaction(() =>
            Effect.gen(function* removeInsideTransaction() {
              const { organizationName } = yield* requireActingRole(
                db,
                organizationId,
                actorId,
                "owner",
                "update"
              );

              const owners = yield* db
                .select({ email: users.email })
                .from(members)
                .innerJoin(users, eq(users.id, members.userId))
                .where(
                  and(
                    eq(members.organizationId, organizationId),
                    eq(members.role, "owner")
                  )
                )
                .orderBy(asc(members.createdAt), asc(members.id))
                .pipe(Effect.orDie);

              // WARNING: delete high-volume child tables in bounded batches inside the locked transaction so each SQL statement stays well under statement_timeout while keeping authorization, image-key capture, and rollback atomic; `members` must remain until `DELETE FROM organizations` so `members_ensure_organization_has_owner` sees the Organization removed.
              yield* deleteAutomationData(organizationId);
              yield* deleteCampaignData(organizationId);
              yield* deleteContactImportData(organizationId);
              yield* deleteContactData(organizationId);
              yield* deleteTenantSupportData(organizationId);
              const imageKeys = yield* deleteOrganizationImages(organizationId);

              yield* db
                .delete(organizations)
                .where(eq(organizations.id, organizationId))
                .pipe(Effect.orDie);

              return {
                imageKeys,
                organizationName,
                ownerEmails: owners.map((row) => row.email),
              };
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die));
      }),
    };
  })
);
