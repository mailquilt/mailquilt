import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  Automations,
  Campaigns,
  Lists,
  OutboundWebhooks,
  ProviderConnections,
  Sessions,
  SmtpBounceMailboxes,
  SunsetPolicies,
} from "@repo/core";
import {
  AutomationDraftSchema,
  CampaignIdSchema,
  ContactIdSchema,
  EventIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SUNSET_WARNING_EVENT_NAME,
  TagIdSchema,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { DatabasePortsLive } from "../src/index.ts";
import {
  openMigratedDatabase,
  PostgresLive,
  testCipherLayer,
} from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_v014_sunset_safety_owner");
const BILLING_ID = "bac_01h455vb4pex5vsknk084sn02q";
const ORG_ACTIVE = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const ORG_EXCESS = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02r");
const LIST_A = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02a");
const LIST_B = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02b");
const LIST_EXCL = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02c");
const TAG_A = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn02a");

const safetyDbLayer = Layer.unwrap(
  Effect.gen(function* buildSafetyDbLayer() {
    const { pg } = yield* openMigratedDatabase();

    const sessions = Layer.succeed(Sessions, {
      currentUser: Effect.succeed(
        Option.some({
          email: "safety@example.com",
          id: OWNER_ID,
          ipAddress: Option.none(),
          signedInAt: DateTime.makeUnsafe("2027-01-01T10:00:00Z"),
        })
      ),
    });

    return Layer.mergeAll(
      DatabasePortsLive.pipe(
        Layer.provideMerge(pg),
        Layer.provide(testCipherLayer)
      ),
      sessions
    );
  })
).pipe(Layer.provide(PostgresLive));

layer(safetyDbLayer, { timeout: 90_000 })(
  "v0.14 sunset safety, hosted over-limit filtering, and lock ordering (Postgres)",
  (test) => {
    test.effect(
      "enforces hosted excess-org rank read-only across sunset, SMTP bounce poll, SES health poll, and campaign snapshot chunking (F3-1, P2-2, P2-3, P2-4)",
      () =>
        Effect.gen(function* testHostedExcessOrgFiltering() {
          const pg = yield* SqlClient.SqlClient;
          const policies = yield* SunsetPolicies;
          const mailboxes = yield* SmtpBounceMailboxes;
          const connections = yield* ProviderConnections;
          const campaignsRepo = yield* Campaigns;

          yield* pg`
            insert into users (id, name, email, email_verified)
            values (${OWNER_ID}, 'Safety Owner', 'safety@example.com', true)
          `;

          yield* pg`
            insert into billing_accounts (id, owner_user_id, plan, status, extra_organizations)
            values (${BILLING_ID}, ${OWNER_ID}, 'starter', 'active', 0)
          `;

          yield* pg`
            insert into organizations (id, name, billing_account_id, postal_address, created_at)
            values
              (${ORG_ACTIVE}, 'Org Active Rank 0', ${BILLING_ID}, '1 Main St', now() - interval '2 days'),
              (${ORG_EXCESS}, 'Org Excess Rank 1', ${BILLING_ID}, '2 Main St', now() - interval '1 day')
          `;

          yield* pg`
            insert into members (id, organization_id, user_id, role)
            values
              ('mem_01h455vb4pex5vsknk084sn02a', ${ORG_ACTIVE}, ${OWNER_ID}, 'owner'),
              ('mem_01h455vb4pex5vsknk084sn02b', ${ORG_EXCESS}, ${OWNER_ID}, 'owner')
          `;

          yield* pg`
            insert into sunset_policies (id, organization_id, enabled, action, inactivity_days, min_emails_delivered)
            values
              ('sun_01h455vb4pex5vsknk084sn02a', ${ORG_ACTIVE}, true, 'opt_out', 90, 1),
              ('sun_01h455vb4pex5vsknk084sn02b', ${ORG_EXCESS}, true, 'opt_out', 90, 1)
          `;

          const enabledOrgs = yield* policies.listEnabledOrganizationIds();

          assert.deepStrictEqual(enabledOrgs, [ORG_ACTIVE]);

          const excessRun = yield* policies.executeForOrganization(ORG_EXCESS);

          assert.isNull(excessRun);

          const connSmtpActive = ProviderConnectionIdSchema.make(
            "pcn_01h455vb4pex5vsknk084sn01a"
          );

          const connSmtpExcess = ProviderConnectionIdSchema.make(
            "pcn_01h455vb4pex5vsknk084sn01b"
          );

          const connSesActive = ProviderConnectionIdSchema.make(
            "pcn_01h455vb4pex5vsknk084sn02a"
          );

          const connSesExcess = ProviderConnectionIdSchema.make(
            "pcn_01h455vb4pex5vsknk084sn02b"
          );

          yield* pg`
            insert into provider_connections (id, organization_id, name, provider, from_email, settings, credentials, credentials_key_version)
            values
              (${connSmtpActive}, ${ORG_ACTIVE}, 'SMTP Active', 'smtp', 'a@example.com', '{"host":"mail.example.com","port":587,"security":"starttls"}'::jsonb, null, null),
              (${connSmtpExcess}, ${ORG_EXCESS}, 'SMTP Excess', 'smtp', 'b@example.com', '{"host":"mail.example.com","port":587,"security":"starttls"}'::jsonb, null, null),
              (${connSesActive}, ${ORG_ACTIVE}, 'SES Active', 'ses', 'a@example.com', '{"region":"us-east-1"}'::jsonb, 'sealed', 1),
              (${connSesExcess}, ${ORG_EXCESS}, 'SES Excess', 'ses', 'b@example.com', '{"region":"us-east-1"}'::jsonb, 'sealed', 1)
          `;

          yield* pg`
            insert into smtp_bounce_mailboxes (
              provider_connection_id, organization_id, host, port, security, folder,
              credentials, credentials_key_version, next_poll_at
            )
            values
              (${connSmtpActive}, ${ORG_ACTIVE}, 'imap.example.com', 993, 'tls', 'INBOX', 'sealed', 1, now() - interval '5 minutes'),
              (${connSmtpExcess}, ${ORG_EXCESS}, 'imap.example.com', 993, 'tls', 'INBOX', 'sealed', 1, now() - interval '5 minutes')
          `;

          const now = DateTime.makeUnsafe(new Date().toISOString());
          const dueMailboxes = yield* mailboxes.listDueForPolling(now, 50);

          assert.deepStrictEqual(
            dueMailboxes.map((row) => row.organizationId),
            [ORG_ACTIVE]
          );

          const { listSesDueForHealthPoll } = connections;
          assert.isDefined(listSesDueForHealthPoll);

          const dueSes =
            listSesDueForHealthPoll === undefined
              ? []
              : yield* listSesDueForHealthPoll(now, 50);

          assert.deepStrictEqual(
            dueSes.map((row) => row.organizationId),
            [ORG_ACTIVE]
          );

          const preparingCampaignId = CampaignIdSchema.make(
            "cmp_01h455vb4pex5vsknk084sn02b"
          );

          yield* pg`
            insert into campaigns (
              id, organization_id, provider_connection_id, from_email, subject, html, status
            )
            values (
              ${preparingCampaignId}, ${ORG_EXCESS}, ${connSesExcess}, 'b@example.com', 'Preparing', '<p>Hi</p>', 'preparing'
            )
          `;

          const chunkResult = yield* campaignsRepo
            .prepareSnapshotChunk(
              preparingCampaignId,
              100,
              Effect.void,
              () => Effect.void
            )
            .pipe(asMemberOf(ORG_EXCESS, "owner"), asSignedIn());

          assert.isTrue(Option.isNone(chunkResult));

          const [campaignRow] = yield* pg<{ readonly status: string }>`
            select status
            from campaigns
            where organization_id = ${ORG_EXCESS}
              and id = ${preparingCampaignId}
          `;

          assert.strictEqual(campaignRow?.status, "cancelled");

          const pausedCampaignId = CampaignIdSchema.make(
            "cmp_01h455vb4pex5vsknk084sn02c"
          );

          yield* pg`
            insert into campaigns (
              id, organization_id, provider_connection_id, from_email, subject, html, status
            )
            values (
              ${pausedCampaignId}, ${ORG_EXCESS}, ${connSesExcess}, 'b@example.com', 'Paused', '<p>Hi</p>', 'paused'
            )
          `;

          const pausedChunkResult = yield* campaignsRepo
            .prepareSnapshotChunk(
              pausedCampaignId,
              100,
              Effect.void,
              () => Effect.void
            )
            .pipe(asMemberOf(ORG_EXCESS, "owner"), asSignedIn());

          assert.isTrue(Option.isNone(pausedChunkResult));

          const [pausedRow] = yield* pg<{ readonly status: string }>`
            select status
            from campaigns
            where organization_id = ${ORG_EXCESS}
              and id = ${pausedCampaignId}
          `;

          assert.strictEqual(pausedRow?.status, "paused");
        })
    );

    test.effect(
      "clears/prunes stale warnings on rule edits, opens, and snooze; normalizes tagId; halts mid-run on policy change; and guards excludedListIds (F3-2, F3-5, F3-8, S36-1, PEER-2)",
      () =>
        Effect.gen(function* testSunsetSafetyInvariants() {
          const pg = yield* SqlClient.SqlClient;
          const policies = yield* SunsetPolicies;

          yield* pg`
            insert into lists (id, organization_id, name)
            values
              (${LIST_A}, ${ORG_ACTIVE}, 'List A'),
              (${LIST_B}, ${ORG_ACTIVE}, 'List B'),
              (${LIST_EXCL}, ${ORG_ACTIVE}, 'Excluded VIP')
          `;

          yield* pg`
            insert into tags (id, organization_id, name)
            values (${TAG_A}, ${ORG_ACTIVE}, 'Dormant')
          `;

          const normalized = yield* policies
            .upsert({
              action: "unsubscribe_all_lists",
              confirmBlastRadius: true,
              enabled: true,
              engagementBasis: "human_clicks_or_non_machine_opens",
              excludedListIds: [LIST_EXCL],
              inactivityDays: 90,
              minEmailsDelivered: 1,
              tagId: TAG_A,
              warningDaysBefore: 7,
            })
            .pipe(asMemberOf(ORG_ACTIVE, "owner"), asSignedIn());

          assert.isNull(normalized.tagId);

          const openedContact = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn01a"
          );

          const snoozedContact = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn01b"
          );

          const excludedContact = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn01c"
          );

          yield* pg`
            insert into contacts (id, organization_id, email, snoozed_until)
            values
              (${openedContact}, ${ORG_ACTIVE}, 'opened@example.com', null),
              (${snoozedContact}, ${ORG_ACTIVE}, 'snoozed@example.com', now() + interval '10 days'),
              (${excludedContact}, ${ORG_ACTIVE}, 'vip@example.com', null)
          `;

          yield* pg`
            insert into subscriptions (id, organization_id, list_id, contact_id, status, consent_source, consented_at, created_at)
            values
              ('sub_01h455vb4pex5vsknk084sn01a', ${ORG_ACTIVE}, ${LIST_A}, ${openedContact}, 'subscribed', 'member', now() - interval '200 days', now() - interval '200 days'),
              ('sub_01h455vb4pex5vsknk084sn01b', ${ORG_ACTIVE}, ${LIST_A}, ${snoozedContact}, 'subscribed', 'member', now() - interval '200 days', now() - interval '200 days'),
              ('sub_01h455vb4pex5vsknk084sn01c', ${ORG_ACTIVE}, ${LIST_A}, ${excludedContact}, 'subscribed', 'member', now() - interval '200 days', now() - interval '200 days'),
              ('sub_01h455vb4pex5vsknk084sn01d', ${ORG_ACTIVE}, ${LIST_EXCL}, ${excludedContact}, 'subscribed', 'member', now() - interval '200 days', now() - interval '200 days')
          `;

          yield* pg`
            insert into contact_engagement (organization_id, contact_id, sent_count, last_human_opened_at)
            values
              (${ORG_ACTIVE}, ${openedContact}, 5, now() - interval '100 days'),
              (${ORG_ACTIVE}, ${snoozedContact}, 5, null),
              (${ORG_ACTIVE}, ${excludedContact}, 5, null)
          `;

          yield* pg`
            insert into contact_sunset_warnings (organization_id, contact_id, warned_at, sunset_eligible_at)
            values
              (${ORG_ACTIVE}, ${openedContact}, now() - interval '120 days', now() - interval '113 days'),
              (${ORG_ACTIVE}, ${snoozedContact}, now() - interval '20 days', now() - interval '13 days')
          `;

          const pruneRun = yield* policies.executeForOrganization(ORG_ACTIVE);

          assert.deepStrictEqual(
            {
              sunsettedCount: pruneRun?.sunsettedCount,
              warnedCount: pruneRun?.warnedCount,
            },
            { sunsettedCount: 0, warnedCount: 1 }
          );

          const [policyAfterPrune] = yield* pg<{
            readonly last_run_at: Date | null;
          }>`
            select last_run_at
            from sunset_policies
            where organization_id = ${ORG_ACTIVE}
          `;

          assert.isNotNull(policyAfterPrune?.last_run_at);

          const [snoozedWarningCount] = yield* pg<{ readonly count: number }>`
            select count(*)::int as count
            from contact_sunset_warnings
            where organization_id = ${ORG_ACTIVE}
              and contact_id = ${snoozedContact}
          `;

          assert.strictEqual(snoozedWarningCount?.count, 0);

          yield* policies
            .upsert({
              action: "opt_out",
              confirmBlastRadius: true,
              enabled: true,
              engagementBasis: "human_clicks_or_non_machine_opens",
              excludedListIds: [LIST_EXCL],
              inactivityDays: 90,
              minEmailsDelivered: 1,
              tagId: null,
              warningDaysBefore: 7,
            })
            .pipe(asMemberOf(ORG_ACTIVE, "owner"), asSignedIn());

          const [afterRuleChangeCount] = yield* pg<{ readonly count: number }>`
            select count(*)::int as count
            from contact_sunset_warnings
            where organization_id = ${ORG_ACTIVE}
          `;

          assert.strictEqual(afterRuleChangeCount?.count, 0);

          yield* policies
            .upsert({
              action: "unsubscribe_all_lists",
              confirmBlastRadius: true,
              enabled: true,
              engagementBasis: "verified_human_clicks",
              excludedListIds: [LIST_EXCL],
              inactivityDays: 90,
              minEmailsDelivered: 1,
              tagId: null,
              warningDaysBefore: null,
            })
            .pipe(asMemberOf(ORG_ACTIVE, "owner"), asSignedIn());

          yield* pg`
            insert into contacts (id, organization_id, email)
            select
              'cnt_01h455vb4pex5vsknk085b' || lpad(i::text, 4, '0'),
              ${ORG_ACTIVE},
              'batch-' || i::text || '@example.com'
            from generate_series(1, 505) as s(i)
          `;

          yield* pg`
            insert into subscriptions (id, organization_id, list_id, contact_id, status, consent_source, consented_at, created_at)
            select
              'sub_01h455vb4pex5vsknk085b' || lpad(i::text, 4, '0'),
              ${ORG_ACTIVE},
              ${LIST_A},
              'cnt_01h455vb4pex5vsknk085b' || lpad(i::text, 4, '0'),
              'subscribed',
              'member',
              now() - interval '200 days',
              now() - interval '200 days'
            from generate_series(1, 505) as s(i)
          `;

          yield* pg`
            insert into contact_engagement (organization_id, contact_id, sent_count)
            select
              ${ORG_ACTIVE},
              'cnt_01h455vb4pex5vsknk085b' || lpad(i::text, 4, '0'),
              5
            from generate_series(1, 505) as s(i)
          `;

          let batchesCommitted = 0;

          const haltedRun = yield* policies.executeForOrganization(ORG_ACTIVE, {
            onBatchCommitted: () =>
              Effect.gen(function* disableAfterFirstBatch() {
                batchesCommitted += 1;

                if (batchesCommitted === 1) {
                  yield* pg`
                    update sunset_policies
                    set enabled = false, updated_at = now() + interval '1 second'
                    where organization_id = ${ORG_ACTIVE}
                  `.pipe(Effect.orDie);
                }
              }),
          });

          assert.strictEqual(batchesCommitted, 1);
          assert.strictEqual(haltedRun?.sunsettedCount, 500);

          const [remainingSubscribed] = yield* pg<{ readonly count: number }>`
            select count(*)::int as count
            from subscriptions
            where organization_id = ${ORG_ACTIVE}
              and list_id = ${LIST_A}
              and contact_id like 'cnt_01h455vb4pex5vsknk085b%'
              and status = 'subscribed'
          `;

          assert.strictEqual(remainingSubscribed?.count, 6);

          const [vipStillSubscribed] = yield* pg<{ readonly status: string }>`
            select status
            from subscriptions
            where organization_id = ${ORG_ACTIVE}
              and list_id = ${LIST_A}
              and contact_id = ${excludedContact}
          `;

          assert.strictEqual(vipStillSubscribed?.status, "subscribed");
        })
    );

    test.effect(
      "deletes mutually cross-referencing Lists concurrently without deadlock (P1-10) and executes set-based batch webhook/automation fan-out (SYS-3)",
      () =>
        Effect.gen(function* testListMutualDeleteAndBatchFanout() {
          const pg = yield* SqlClient.SqlClient;
          const listsRepo = yield* Lists;
          const webhooksRepo = yield* OutboundWebhooks;
          const automationsRepo = yield* Automations;

          const listX = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn09x");
          const listY = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn09y");

          yield* pg`
            insert into lists (id, organization_id, name, signup_form_additional_list_ids)
            values
              (${listX}, ${ORG_ACTIVE}, 'Mutual X', jsonb_build_array(${listY}::text)),
              (${listY}, ${ORG_ACTIVE}, 'Mutual Y', jsonb_build_array(${listX}::text))
          `;

          yield* Effect.all(
            [
              listsRepo
                .remove(listX)
                .pipe(asMemberOf(ORG_ACTIVE, "owner"), asSignedIn()),
              listsRepo
                .remove(listY)
                .pipe(asMemberOf(ORG_ACTIVE, "owner"), asSignedIn()),
            ],
            { concurrency: 2 }
          );

          const [remainingMutual] = yield* pg<{ readonly count: number }>`
            select count(*)::int as count
            from lists
            where organization_id = ${ORG_ACTIVE}
              and id in (${listX}, ${listY})
          `;

          assert.strictEqual(remainingMutual?.count, 0);

          yield* webhooksRepo
            .create({
              description: "Sunset webhook",
              enabled: true,
              events: ["contact.sunsetted"],
              url: "https://hooks.example.com/sunset",
            })
            .pipe(asMemberOf(ORG_ACTIVE, "owner"), asSignedIn());

          let webhookCallbacks = 0;
          let webhookEntries = 0;

          const { createDeliveriesForEvents } = webhooksRepo;
          assert.isDefined(createDeliveriesForEvents);

          const deliveriesCreated =
            createDeliveriesForEvents === undefined
              ? 0
              : yield* createDeliveriesForEvents(
                  "contact.sunsetted",
                  [
                    { contactId: "cnt_1", event: "contact.sunsetted" },
                    { contactId: "cnt_2", event: "contact.sunsetted" },
                  ],
                  (entries) =>
                    Effect.sync(() => {
                      webhookCallbacks += 1;
                      webhookEntries += entries.length;
                    })
                ).pipe(asMemberOf(ORG_ACTIVE, "owner"), asSignedIn());

          assert.deepStrictEqual(
            { deliveriesCreated, webhookCallbacks, webhookEntries },
            { deliveriesCreated: 2, webhookCallbacks: 1, webhookEntries: 2 }
          );

          const draft = yield* Schema.decodeUnknownEffect(
            AutomationDraftSchema
          )({
            definition: {
              entryStepId: "exit_step",
              goal: null,
              steps: [{ id: "exit_step", kind: "exit" }],
              trigger: {
                eventName: SUNSET_WARNING_EVENT_NAME,
                kind: "event_recorded",
                reEntry: "once",
              },
            },
            name: "Batch Sunset Starter",
            providerConnectionId: null,
          }).pipe(Effect.orDie);

          const createdAuto = yield* automationsRepo
            .create(draft)
            .pipe(asMemberOf(ORG_ACTIVE, "owner"), asSignedIn());

          yield* automationsRepo
            .publish(createdAuto.id, {
              checkedDraftUpdatedAt: createdAuto.updatedAt,
              checkedFromDomains: [],
              hosted: false,
            })
            .pipe(asMemberOf(ORG_ACTIVE, "owner"), asSignedIn());

          const batchC1 = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn01a"
          );

          const batchC2 = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn01b"
          );

          let enrollCallbacks = 0;
          let enrolledCount = 0;

          const { enrollMatchingEventBatch } = automationsRepo;
          assert.isDefined(enrollMatchingEventBatch);

          if (enrollMatchingEventBatch !== undefined) {
            yield* enrollMatchingEventBatch(
              [
                {
                  contactId: batchC1,
                  eventId: EventIdSchema.make("evt_01h455vb4pex5vsknk084sn01a"),
                  eventName: SUNSET_WARNING_EVENT_NAME,
                  eventProperties: { inactivity_days: 90 },
                  kind: "event_recorded",
                },
                {
                  contactId: batchC2,
                  eventId: EventIdSchema.make("evt_01h455vb4pex5vsknk084sn01b"),
                  eventName: SUNSET_WARNING_EVENT_NAME,
                  eventProperties: { inactivity_days: 90 },
                  kind: "event_recorded",
                },
              ],
              {},
              (runs) =>
                Effect.sync(() => {
                  enrollCallbacks += 1;
                  enrolledCount += runs.length;
                })
            ).pipe(asMemberOf(ORG_ACTIVE, "owner"), asSignedIn());
          }

          assert.deepStrictEqual(
            { enrollCallbacks, enrolledCount },
            { enrollCallbacks: 1, enrolledCount: 2 }
          );
        })
    );
  }
);
