import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  Campaigns,
  Contacts,
  CredentialCipher,
  DeliveryFeedback,
  Sessions,
} from "@repo/core";
import {
  CampaignIdSchema,
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  SendFailed,
  UserIdSchema,
} from "@repo/domain";
import { sql } from "drizzle-orm";
import { DateTime, Deferred, Effect, Fiber, Layer, Option } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { Database, DatabaseLive } from "../src/database.ts";
import {
  campaignRecipientsSql,
  emailableContactCondition,
} from "../src/helpers/segment-compiler.ts";
import {
  computeSuppressionEmailHash,
  getOrCreateOrganizationSuppressionHashKey,
} from "../src/helpers/suppression-hash.ts";
import { CampaignsLive } from "../src/repositories/campaigns.ts";
import { ContactsLive } from "../src/repositories/contacts.ts";
import { DeliveryFeedbackLive } from "../src/repositories/delivery-feedback.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { migratedPgLayer, PostgresLive, testCipherLayer } from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084tp01a");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084tp01a");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084tp01a");
const NOW = DateTime.makeUnsafe("2026-12-31T12:00:00Z");

const AB_TEST_JSON = JSON.stringify({
  axis: "subject_preheader",
  evaluationWindowHours: 4,
  samplePercent: 50,
  variants: [
    { id: "A", preheader: null, subject: "Subject A" },
    { id: "B", preheader: null, subject: "Subject B" },
  ],
  winningMetric: "verified_human_ctr",
});

const TestLive = Layer.mergeAll(
  CampaignsLive,
  ContactsLive,
  DeliveryFeedbackLive,
  OrganizationsLive,
  RateLimiterLive,
  DatabaseLive,
  Layer.succeed(Sessions, {
    currentUser: Effect.succeed(
      Option.some({
        email: "owner@tp.example",
        id: OWNER_ID,
        ipAddress: Option.none(),
        signedInAt: NOW,
      })
    ),
  })
).pipe(
  Layer.provideMerge(DatabaseLive),
  Layer.provideMerge(testCipherLayer),
  Layer.provideMerge(SecureRandom.layerWebCrypto),
  Layer.provideMerge(migratedPgLayer),
  Layer.provide(PostgresLive)
);

const seedOrgAndList = Effect.gen(function* seedBase() {
  const pg = yield* SqlClient.SqlClient;

  yield* pg`
    insert into users (id, name, email)
    values (${OWNER_ID}, 'TP Owner', 'owner@tp.example')
    on conflict (id) do nothing
  `;
  yield* pg`
    insert into organizations (id, name, postal_address)
    values (${ORG_ID}, 'TP Org', '123 Main St')
    on conflict (id) do nothing
  `;
  yield* pg`
    insert into members (id, organization_id, user_id, role)
    values (${`mem_${ORG_ID}`}, ${ORG_ID}, ${OWNER_ID}, 'owner')
    on conflict (organization_id, user_id) do nothing
  `;
  yield* pg`
    insert into lists (id, organization_id, name, double_opt_in)
    values (${LIST_ID}, ${ORG_ID}, 'Primary List', false)
    on conflict (id) do nothing
  `;
});

const loadOrgKey = Effect.gen(function* readOrProvisionOrgKey() {
  const db = yield* Database;
  const cipher = yield* CredentialCipher;
  const random = yield* SecureRandom.SecureRandom;

  return yield* getOrCreateOrganizationSuppressionHashKey(
    db,
    cipher,
    random,
    ORG_ID
  );
});

const asOwner = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

const createSubscribedContact = (email: string) =>
  Effect.gen(function* createContactOnList() {
    const contactsRepo = yield* Contacts;

    return yield* contactsRepo
      .create(email, [LIST_ID], {}, [], () => Effect.void)
      .pipe(asOwner);
  });

layer(TestLive, { timeout: "2 minutes" })(
  "tracking privacy, keyed-hash suppressions, and campaign reports (Postgres)",
  (test) => {
    test.effect(
      "blocks claimBatch on GDPR-erased Suppression for old snapshot address after Contact email change (both populated and legacy NULL email_hash)",
      () =>
        Effect.gen(function* testClaimBatchEmailChangeSuppression() {
          yield* seedOrgAndList;
          const pg = yield* SqlClient.SqlClient;
          const campaignsRepo = yield* Campaigns;
          const contactsRepo = yield* Contacts;
          const orgKey = yield* loadOrgKey;

          const modernContact = yield* createSubscribedContact(
            "old-modern@tp.example"
          );

          const legacyContact = yield* createSubscribedContact(
            "old-legacy@tp.example"
          );

          const cmpId = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084tp01a");

          yield* pg`
            insert into campaigns (
              id, organization_id, subject, from_email, html, status,
              recipients_total, recipients_sent, recipients_failed
            )
            values (
              ${cmpId}, ${ORG_ID}, 'Email Change', 'news@tp.example', '<p>hi</p>', 'sending',
              2, 0, 0
            )
          `;
          yield* pg`
            insert into campaign_lists (organization_id, campaign_id, list_id, excluded)
            values (${ORG_ID}, ${cmpId}, ${LIST_ID}, false)
          `;

          const oldModernHash = computeSuppressionEmailHash(
            orgKey,
            "old-modern@tp.example"
          );

          const oldLegacyHash = computeSuppressionEmailHash(
            orgKey,
            "old-legacy@tp.example"
          );

          yield* pg`
            insert into campaign_recipients (
              organization_id, campaign_id, contact_id, email, email_hash, batch, status
            )
            values
              (${ORG_ID}, ${cmpId}, ${modernContact.id}, 'old-modern@tp.example', ${oldModernHash}, 0, 'queued'),
              (${ORG_ID}, ${cmpId}, ${legacyContact.id}, 'old-legacy@tp.example', null, 0, 'queued')
          `;

          yield* contactsRepo
            .update(modernContact.id, { email: "new-modern@tp.example" })
            .pipe(asOwner);
          yield* contactsRepo
            .update(legacyContact.id, { email: "new-legacy@tp.example" })
            .pipe(asOwner);

          yield* pg`
            insert into suppressions (id, organization_id, email, email_hash, reason)
            values
              ('sup_01h455vb4pex5vsknk084tp01a', ${ORG_ID}, null, ${oldModernHash}, 'hard-bounce'),
              ('sup_01h455vb4pex5vsknk084tp01b', ${ORG_ID}, null, ${oldLegacyHash}, 'complaint')
          `;

          const claims = yield* campaignsRepo
            .claimBatch(cmpId, [modernContact.id, legacyContact.id], NOW)
            .pipe(asOwner);

          assert.strictEqual(claims.get(modernContact.id), "left");
          assert.strictEqual(claims.get(legacyContact.id), "left");
        })
    );

    test.effect(
      "backfills campaign_recipients.email_hash on GDPR Contact removal and processes delayed bounces/complaints into keyed-hash Suppressions",
      () =>
        Effect.gen(function* testGdprDeleteDelayedFeedback() {
          yield* seedOrgAndList;
          const pg = yield* SqlClient.SqlClient;
          const contactsRepo = yield* Contacts;
          const feedbackRepo = yield* DeliveryFeedback;
          const orgKey = yield* loadOrgKey;

          const contact = yield* createSubscribedContact(
            "erased-bounce@tp.example"
          );

          const cmpId = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084tp02a");

          yield* pg`
            insert into campaigns (
              id, organization_id, subject, from_email, html, status,
              recipients_total, recipients_sent, recipients_failed
            )
            values (
              ${cmpId}, ${ORG_ID}, 'GDPR Delayed Bounce', 'news@tp.example', '<p>hi</p>', 'sent',
              1, 1, 0
            )
          `;
          yield* pg`
            insert into campaign_totals (
              organization_id, campaign_id, sent, tracked_delivered, untracked_delivered
            )
            values (${ORG_ID}, ${cmpId}, 1, 1, 0)
          `;
          yield* pg`
            insert into campaign_recipients (
              organization_id, campaign_id, contact_id, email, email_hash,
              batch, status, provider_message_id
            )
            values (
              ${ORG_ID}, ${cmpId}, ${contact.id}, 'erased-bounce@tp.example', null,
              0, 'sent', 'msg-gdpr-bounce-1'
            )
          `;

          yield* contactsRepo.remove(contact.id).pipe(asOwner);

          const expectedHash = computeSuppressionEmailHash(
            orgKey,
            "erased-bounce@tp.example"
          );

          const [afterDelete] = yield* pg<{
            readonly email: string | null;
            readonly email_hash: string | null;
          }>`
            select email, email_hash
            from campaign_recipients
            where organization_id = ${ORG_ID}
              and campaign_id = ${cmpId}
              and contact_id = ${contact.id}
          `;

          assert.isNull(afterDelete?.email);
          assert.strictEqual(afterDelete?.email_hash, expectedHash);

          yield* feedbackRepo
            .recordBatch([
              {
                feedback: {
                  expectedRecipient: "wrong@tp.example",
                  kind: "hard-bounce",
                  providerMessageId: "msg-gdpr-bounce-1",
                },
                message: {
                  expiresAt: DateTime.add(NOW, { hours: 1 }),
                  id: "sns-gdpr-wrong-1",
                },
              },
            ])
            .pipe(asOwner);

          const [totalsAfterWrong] = yield* pg<{
            readonly hard_bounced: number;
          }>`
            select hard_bounced
            from campaign_totals
            where campaign_id = ${cmpId}
          `;

          assert.strictEqual(totalsAfterWrong?.hard_bounced, 0);

          yield* feedbackRepo
            .recordBatch([
              {
                feedback: {
                  expectedRecipient: "ERASED-BOUNCE@tp.example",
                  kind: "hard-bounce",
                  providerMessageId: "msg-gdpr-bounce-1",
                },
                message: {
                  expiresAt: DateTime.add(NOW, { hours: 1 }),
                  id: "sns-gdpr-right-1",
                },
              },
            ])
            .pipe(asOwner);

          const [totalsAfterRight] = yield* pg<{
            readonly bounced: number;
            readonly hard_bounced: number;
            readonly tracked_delivered: number;
          }>`
            select bounced, hard_bounced, tracked_delivered
            from campaign_totals
            where campaign_id = ${cmpId}
          `;

          assert.strictEqual(totalsAfterRight?.bounced, 1);
          assert.strictEqual(totalsAfterRight?.hard_bounced, 1);
          assert.strictEqual(totalsAfterRight?.tracked_delivered, 0);

          const events = yield* pg<{ readonly kind: string }>`
            select kind
            from delivery_events
            where organization_id = ${ORG_ID}
              and campaign_id = ${cmpId}
              and contact_id = ${contact.id}
          `;

          assert.deepStrictEqual(events, [{ kind: "bounced" }]);

          const suppressionRows = yield* pg<{
            readonly email: string | null;
            readonly email_hash: string | null;
            readonly reason: string;
          }>`
            select email, email_hash, reason
            from suppressions
            where organization_id = ${ORG_ID}
              and email_hash = ${expectedHash}
          `;

          assert.lengthOf(suppressionRows, 1);
          assert.isNull(suppressionRows[0]?.email);
          assert.strictEqual(suppressionRows[0]?.reason, "hard-bounce");
        })
    );

    test.effect(
      "tracks tracked_delivered and untracked_delivered across send, bounce, and retention pruning with zero loss (including legacy pre-v0.13 backfill)",
      () =>
        Effect.gen(function* testTrackingDeliveryCountsAndRetention() {
          yield* seedOrgAndList;
          const pg = yield* SqlClient.SqlClient;
          const campaignsRepo = yield* Campaigns;
          const feedbackRepo = yield* DeliveryFeedback;

          const cmpId = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084tp03a");
          const c1 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084tp03a");
          const c2 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084tp03b");
          const c3 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084tp03c");
          const c4 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084tp03d");

          yield* pg`
            insert into contacts (id, organization_id, email)
            values
              (${c1}, ${ORG_ID}, 'track1@tp.example'),
              (${c2}, ${ORG_ID}, 'track2@tp.example'),
              (${c3}, ${ORG_ID}, 'untrack1@tp.example'),
              (${c4}, ${ORG_ID}, 'untrack2@tp.example')
          `;
          yield* pg`
            insert into campaigns (
              id, organization_id, subject, from_email, html, status,
              track_opens, track_clicks,
              recipients_total, recipients_sent, recipients_failed,
              sent_at, created_at, updated_at
            )
            values (
              ${cmpId}, ${ORG_ID}, 'Tracked Counts', 'news@tp.example', '<p>hi</p>', 'sending',
              true, true,
              4, 0, 0,
              null, '2025-01-01T00:00:00Z'::timestamptz, '2025-01-01T00:00:00Z'::timestamptz
            )
          `;
          yield* pg`
            insert into campaign_recipients (
              organization_id, campaign_id, contact_id, email, batch, status
            )
            values
              (${ORG_ID}, ${cmpId}, ${c1}, 'track1@tp.example', 0, 'sending'),
              (${ORG_ID}, ${cmpId}, ${c2}, 'track2@tp.example', 0, 'sending'),
              (${ORG_ID}, ${cmpId}, ${c3}, 'untrack1@tp.example', 0, 'sending'),
              (${ORG_ID}, ${cmpId}, ${c4}, 'untrack2@tp.example', 0, 'sending')
          `;

          yield* campaignsRepo
            .recordOutcomesBatch(cmpId, [
              {
                clickTrackingEnabled: true,
                contactId: c1,
                mailboxProvider: "other",
                openTrackingEnabled: true,
                sent: { messageId: "msg-tr-1" },
              },
              {
                clickTrackingEnabled: true,
                contactId: c2,
                mailboxProvider: "other",
                openTrackingEnabled: true,
                sent: { messageId: "msg-tr-2" },
              },
              {
                clickTrackingEnabled: false,
                contactId: c3,
                mailboxProvider: "other",
                openTrackingEnabled: false,
                sent: { messageId: "msg-tr-3" },
              },
              {
                clickTrackingEnabled: false,
                contactId: c4,
                mailboxProvider: "other",
                openTrackingEnabled: false,
                sent: { messageId: "msg-tr-4" },
              },
            ])
            .pipe(asOwner);

          const beforeBounce = yield* campaignsRepo.report(cmpId).pipe(asOwner);

          assert.strictEqual(beforeBounce.delivered, 4);
          assert.strictEqual(beforeBounce.trackedDeliveredCount, 2);
          assert.strictEqual(beforeBounce.untrackedDeliveredCount, 2);

          yield* feedbackRepo
            .recordBatch([
              {
                feedback: {
                  expectedRecipient: "track1@tp.example",
                  kind: "hard-bounce",
                  providerMessageId: "msg-tr-1",
                },
                message: {
                  expiresAt: DateTime.add(NOW, { hours: 1 }),
                  id: "sns-tr-bounce-1",
                },
              },
              {
                feedback: {
                  expectedRecipient: "untrack1@tp.example",
                  kind: "soft-bounce",
                  providerMessageId: "msg-tr-3",
                },
                message: {
                  expiresAt: DateTime.add(NOW, { hours: 1 }),
                  id: "sns-tr-bounce-2",
                },
              },
            ])
            .pipe(asOwner);

          const afterBounce = yield* campaignsRepo.report(cmpId).pipe(asOwner);

          assert.strictEqual(afterBounce.delivered, 2);
          assert.strictEqual(afterBounce.trackedDeliveredCount, 1);
          assert.strictEqual(afterBounce.untrackedDeliveredCount, 1);

          yield* pg`
            update campaigns
            set status = 'sent', sent_at = '2025-02-01T00:00:00Z'::timestamptz
            where id = ${cmpId}
          `;

          const legacyCmpId = CampaignIdSchema.make(
            "cmp_01h455vb4pex5vsknk084tp03b"
          );

          yield* pg`
            insert into campaigns (
              id, organization_id, subject, from_email, html, status,
              track_opens, track_clicks,
              recipients_total, recipients_sent, recipients_failed,
              sent_at, created_at, updated_at
            )
            values (
              ${legacyCmpId}, ${ORG_ID}, 'Legacy Tracked', 'news@tp.example', '<p>hi</p>', 'sent',
              true, true,
              2, 2, 0,
              '2025-02-01T00:00:00Z'::timestamptz,
              '2025-02-01T00:00:00Z'::timestamptz,
              '2025-02-01T00:00:00Z'::timestamptz
            )
          `;
          yield* pg`
            insert into campaign_totals (
              organization_id, campaign_id, sent, tracked_delivered, untracked_delivered
            )
            values (${ORG_ID}, ${legacyCmpId}, 2, 0, 0)
          `;
          yield* pg`
            insert into campaign_recipients (
              organization_id, campaign_id, contact_id, email, batch, status,
              open_tracking_enabled, click_tracking_enabled
            )
            values
              (${ORG_ID}, ${legacyCmpId}, ${c1}, 'track1@tp.example', 0, 'sent', true, true),
              (${ORG_ID}, ${legacyCmpId}, ${c3}, 'untrack1@tp.example', 0, 'sent', false, false)
          `;

          yield* campaignsRepo.pruneExpiredRecipients(
            DateTime.makeUnsafe("2026-01-01T00:00:00Z")
          );

          const afterPrune = yield* campaignsRepo.report(cmpId).pipe(asOwner);

          const legacyAfterPrune = yield* campaignsRepo
            .report(legacyCmpId)
            .pipe(asOwner);

          assert.strictEqual(afterPrune.trackedDeliveredCount, 1);
          assert.strictEqual(afterPrune.untrackedDeliveredCount, 1);
          assert.strictEqual(legacyAfterPrune.trackedDeliveredCount, 1);
          assert.strictEqual(legacyAfterPrune.untrackedDeliveredCount, 1);
        })
    );

    test.effect(
      "snapshots ab_summary_json on completion, refreshes on late totals drift, and guards live scan with recipients_pruning_started_at",
      () =>
        Effect.gen(function* testAbSummaryCachingAndPruningGuard() {
          yield* seedOrgAndList;
          const pg = yield* SqlClient.SqlClient;
          const campaignsRepo = yield* Campaigns;
          const feedbackRepo = yield* DeliveryFeedback;

          const cmpId = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084tp04a");
          const c1 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084tp04a");
          const c2 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084tp04b");

          yield* pg`
            insert into contacts (id, organization_id, email)
            values
              (${c1}, ${ORG_ID}, 'aba@tp.example'),
              (${c2}, ${ORG_ID}, 'abb@tp.example')
          `;
          yield* pg`
            insert into campaigns (
              id, organization_id, subject, from_email, html, status,
              ab_test_json, ab_test_count, ab_holdout_count,
              ab_winner_variant_id, ab_winner_selected_by, ab_winner_selected_at,
              recipients_total, recipients_sent, recipients_failed
            )
            values (
              ${cmpId}, ${ORG_ID}, 'Subject A', 'news@tp.example', '<p>hi</p>', 'sending',
              ${AB_TEST_JSON}::jsonb, 2, 0,
              'A', 'auto', now(),
              2, 2, 0
            )
          `;
          yield* pg`
            insert into campaign_totals (organization_id, campaign_id, sent, tracked_delivered)
            values (${ORG_ID}, ${cmpId}, 2, 2)
          `;
          yield* pg`
            insert into campaign_recipients (
              organization_id, campaign_id, contact_id, email, batch, status,
              ab_phase, ab_variant_id, provider_message_id
            )
            values
              (${ORG_ID}, ${cmpId}, ${c1}, 'aba@tp.example', 0, 'sent', 'test', 'A', 'msg-ab-1'),
              (${ORG_ID}, ${cmpId}, ${c2}, 'abb@tp.example', 0, 'sent', 'test', 'B', 'msg-ab-2')
          `;

          yield* campaignsRepo
            .settleBatch(
              cmpId,
              0,
              DateTime.subtract(NOW, { minutes: 5 }),
              new SendFailed({ detail: "cut off", reason: "failed" }),
              DateTime.add(NOW, { minutes: 30 }),
              () => Effect.void
            )
            .pipe(asOwner);

          const [completedRow] = yield* pg<{
            readonly has_summary: boolean;
            readonly status: string;
          }>`
            select status, ab_summary_json is not null as has_summary
            from campaigns
            where id = ${cmpId}
          `;

          assert.strictEqual(completedRow?.status, "sent");
          assert.isTrue(completedRow?.has_summary);

          yield* feedbackRepo
            .recordBatch([
              {
                feedback: {
                  expectedRecipient: "aba@tp.example",
                  kind: "hard-bounce",
                  providerMessageId: "msg-ab-1",
                },
                message: {
                  expiresAt: DateTime.add(NOW, { hours: 1 }),
                  id: "sns-ab-late-bounce",
                },
              },
            ])
            .pipe(asOwner);

          const refreshedReport = yield* campaignsRepo
            .report(cmpId)
            .pipe(asOwner);

          const variantA = refreshedReport.abTest?.variants.find(
            (v) => v.variantId === "A"
          );

          assert.strictEqual(variantA?.hardBounced, 1);
          assert.strictEqual(variantA?.delivered, 0);

          const midPruneCmpId = CampaignIdSchema.make(
            "cmp_01h455vb4pex5vsknk084tp04b"
          );

          yield* pg`
            insert into campaigns (
              id, organization_id, subject, from_email, html, status,
              ab_test_json, ab_test_count, ab_holdout_count,
              recipients_total, recipients_sent, recipients_failed,
              recipients_pruning_started_at, sent_at
            )
            values (
              ${midPruneCmpId}, ${ORG_ID}, 'Mid Prune', 'news@tp.example', '<p>hi</p>', 'sent',
              ${AB_TEST_JSON}::jsonb, 2, 0,
              2, 2, 0,
              now(), now()
            )
          `;
          yield* pg`
            insert into campaign_recipients (
              organization_id, campaign_id, contact_id, email, batch, status,
              ab_phase, ab_variant_id
            )
            values (${ORG_ID}, ${midPruneCmpId}, ${c1}, 'aba@tp.example', 0, 'sent', 'test', 'A')
          `;

          const midPruneReport = yield* campaignsRepo
            .report(midPruneCmpId)
            .pipe(asOwner);

          const midVariantA = midPruneReport.abTest?.variants.find(
            (v) => v.variantId === "A"
          );

          assert.strictEqual(midVariantA?.sent, 0);
        })
    );

    test.effect(
      "computes deliveryIssues suppressed flag accurately after Contact email change without false positives or false negatives",
      () =>
        Effect.gen(function* testDeliveryIssuesAfterEmailChange() {
          yield* seedOrgAndList;
          const pg = yield* SqlClient.SqlClient;
          const campaignsRepo = yield* Campaigns;
          const contactsRepo = yield* Contacts;
          const orgKey = yield* loadOrgKey;

          const contactA = yield* createSubscribedContact(
            "issue-old-a@tp.example"
          );

          const contactB = yield* createSubscribedContact(
            "issue-old-b@tp.example"
          );

          const cmpId = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084tp05a");

          yield* pg`
            insert into campaigns (
              id, organization_id, subject, from_email, html, status,
              recipients_total, recipients_sent, recipients_failed
            )
            values (
              ${cmpId}, ${ORG_ID}, 'Delivery Issues', 'news@tp.example', '<p>hi</p>', 'sent',
              2, 0, 2
            )
          `;
          yield* pg`
            insert into campaign_recipients (
              organization_id, campaign_id, contact_id, email, email_hash,
              batch, status, failure_reason, failure_detail, processed_at
            )
            values
              (${ORG_ID}, ${cmpId}, ${contactA.id}, 'issue-old-a@tp.example', null, 0, 'failed', 'failed', 'err', now()),
              (${ORG_ID}, ${cmpId}, ${contactB.id}, 'issue-old-b@tp.example', null, 0, 'failed', 'failed', 'err', now())
          `;

          yield* contactsRepo
            .update(contactA.id, { email: "issue-new-a@tp.example" })
            .pipe(asOwner);
          yield* contactsRepo
            .update(contactB.id, { email: "issue-new-b@tp.example" })
            .pipe(asOwner);

          const newAHash = computeSuppressionEmailHash(
            orgKey,
            "issue-new-a@tp.example"
          );

          const oldBHash = computeSuppressionEmailHash(
            orgKey,
            "issue-old-b@tp.example"
          );

          yield* pg`
            insert into suppressions (id, organization_id, email, email_hash, reason)
            values
              ('sup_01h455vb4pex5vsknk084tp05a', ${ORG_ID}, null, ${newAHash}, 'hard-bounce'),
              ('sup_01h455vb4pex5vsknk084tp05b', ${ORG_ID}, null, ${oldBHash}, 'hard-bounce')
          `;

          const page = yield* campaignsRepo
            .deliveryIssues(cmpId, { type: "failed" })
            .pipe(asOwner);

          const issueA = page.issues.find((i) => i.contactId === contactA.id);
          const issueB = page.issues.find((i) => i.contactId === contactB.id);

          assert.strictEqual(issueA?.suppressed, false);
          assert.strictEqual(issueB?.suppressed, true);
        })
    );

    test.effect(
      "records confirmation feedback while locking confirmation contact rows in lockMatchedRows",
      () =>
        Effect.gen(function* testConfirmationFeedbackContactLocking() {
          yield* seedOrgAndList;
          const pg = yield* SqlClient.SqlClient;
          const feedbackRepo = yield* DeliveryFeedback;

          const contact = yield* createSubscribedContact(
            "confirm-lock@tp.example"
          );

          yield* pg`
            insert into confirmation_deliveries (
              organization_id, provider_message_id, contact_id, email
            )
            values (
              ${ORG_ID}, 'msg-confirm-lock-1', ${contact.id}, 'confirm-lock@tp.example'
            )
          `;

          const lockAcquired = yield* Deferred.make<boolean>();
          const releaseLock = yield* Deferred.make<boolean>();

          const lockerFiber = yield* pg
            .withTransaction(
              Effect.gen(function* holdContactLock() {
                yield* pg`
                  select id
                  from contacts
                  where organization_id = ${ORG_ID}
                    and id = ${contact.id}
                  for update
                `;
                yield* Deferred.succeed(lockAcquired, true);
                yield* Deferred.await(releaseLock);
              })
            )
            .pipe(Effect.forkChild);

          yield* Deferred.await(lockAcquired);

          const feedbackFiber = yield* feedbackRepo
            .recordBatch([
              {
                feedback: {
                  expectedRecipient: "confirm-lock@tp.example",
                  kind: "hard-bounce",
                  providerMessageId: "msg-confirm-lock-1",
                },
                message: {
                  expiresAt: DateTime.add(NOW, { hours: 1 }),
                  id: "sns-confirm-lock-1",
                },
              },
            ])
            .pipe(asOwner, Effect.forkChild);

          let blockedOnContacts = false;

          for (let attempt = 0; attempt < 200; attempt += 1) {
            const waiting = yield* pg<{ readonly waiting: boolean }>`
              select exists (
                select 1
                from pg_stat_activity
                where datname = current_database()
                  and wait_event_type = 'Lock'
                  and query ilike '%for key share of c%'
              ) as waiting
            `;

            if (waiting[0]?.waiting === true) {
              blockedOnContacts = true;
              break;
            }

            if (feedbackFiber.pollUnsafe() !== undefined) {
              break;
            }

            yield* Effect.yieldNow;
          }

          yield* Deferred.succeed(releaseLock, true);
          yield* Fiber.join(lockerFiber);
          yield* Fiber.join(feedbackFiber);

          assert.isTrue(blockedOnContacts);

          const [row] = yield* pg<{ readonly bounced: boolean }>`
            select hard_bounced_at is not null as bounced
            from confirmation_deliveries
            where organization_id = ${ORG_ID}
              and provider_message_id = 'msg-confirm-lock-1'
          `;

          assert.isTrue(row?.bounced);
        })
    );

    test.effect(
      "deduplicates coexisting plaintext and hashed Suppressions across ContactsLive.list, get, and create using highest-severity rank",
      () =>
        Effect.gen(function* testCoexistingSuppressionsDeduplication() {
          yield* seedOrgAndList;
          const pg = yield* SqlClient.SqlClient;
          const contactsRepo = yield* Contacts;
          const orgKey = yield* loadOrgKey;

          const email = "coexist@tp.example";
          const hash = computeSuppressionEmailHash(orgKey, email);

          yield* pg`
            insert into suppressions (id, organization_id, email, email_hash, reason)
            values
              ('sup_01h455vb4pex5vsknk084tp06a', ${ORG_ID}, ${email}, null, 'manual'),
              ('sup_01h455vb4pex5vsknk084tp06b', ${ORG_ID}, null, ${hash}, 'complaint')
          `;

          const created = yield* createSubscribedContact(email);

          assert.strictEqual(created.suppression?.reason, "complaint");

          const fetched = yield* contactsRepo.get(created.id).pipe(asOwner);

          assert.strictEqual(fetched.suppression?.reason, "complaint");

          const firstPage = yield* contactsRepo
            .page({ search: "coexist@tp.example" })
            .pipe(asOwner);

          const matchingFirst = firstPage.contacts.filter(
            (c) => c.id === created.id
          );

          assert.lengthOf(matchingFirst, 1);
          assert.strictEqual(
            matchingFirst[0]?.suppression?.reason,
            "complaint"
          );

          const filteredPage = yield* contactsRepo
            .page({ listId: LIST_ID, search: "coexist@tp.example" })
            .pipe(asOwner);

          const matchingFiltered = filteredPage.contacts.filter(
            (c) => c.id === created.id
          );

          assert.lengthOf(matchingFiltered, 1);
          assert.strictEqual(
            matchingFiltered[0]?.suppression?.reason,
            "complaint"
          );
        })
    );

    test.effect(
      "excludes both plaintext and keyed-hash Suppressions in emailableContactCondition and campaignRecipientsSql",
      () =>
        Effect.gen(function* testConjunctiveNotExistsExclusion() {
          yield* seedOrgAndList;
          const db = yield* Database;
          const pg = yield* SqlClient.SqlClient;
          const orgKey = yield* loadOrgKey;

          const clean = yield* createSubscribedContact("clean-s19@tp.example");

          const plainSup = yield* createSubscribedContact(
            "plain-s19@tp.example"
          );

          const hashSup = yield* createSubscribedContact("hash-s19@tp.example");

          const hashSupDigest = computeSuppressionEmailHash(
            orgKey,
            "hash-s19@tp.example"
          );

          yield* pg`
            insert into suppressions (id, organization_id, email, email_hash, reason)
            values
              ('sup_01h455vb4pex5vsknk084tp07a', ${ORG_ID}, 'plain-s19@tp.example', null, 'manual'),
              ('sup_01h455vb4pex5vsknk084tp07b', ${ORG_ID}, null, ${hashSupDigest}, 'hard-bounce')
          `;

          const candidateIds = [clean.id, plainSup.id, hashSup.id];

          const { rows: emailableRows } = yield* db.execute<{
            readonly id: string;
          }>(sql`
            select c.id
            from contacts c
            where c.organization_id = ${ORG_ID}
              and c.id = any(${sql.param(candidateIds)}::text[])
              and ${emailableContactCondition(ORG_ID, sql`c`)}
          `);

          assert.deepStrictEqual(
            emailableRows.map((r) => r.id),
            [clean.id]
          );

          const { rows: recipientRows } = yield* db.execute<{
            readonly email_hash: string | null;
            readonly id: string;
          }>(
            campaignRecipientsSql({
              applyExclusions: true,
              candidateContactIds: candidateIds,
              excludedListIds: [],
              excludedSegments: [],
              fieldsByKey: new Map(),
              listIds: [LIST_ID],
              organizationId: ORG_ID,
              targetSegments: [],
            })
          );

          assert.strictEqual(recipientRows.length, 1);
          assert.strictEqual(recipientRows[0]?.id, clean.id);
          assert.isNotNull(recipientRows[0]?.email_hash);
        })
    );
  }
);
