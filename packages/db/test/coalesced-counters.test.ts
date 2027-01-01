import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  asInstanceAdmin,
  asMemberOf,
  asSignedIn,
  Automations,
  BillingAccounts,
  PublicUrl,
  Sessions,
  SystemMailer,
  TransactionalMessages,
} from "@repo/core";
import {
  ContactIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SendFailed,
  StepIdSchema,
  TagIdSchema,
  UserIdSchema,
} from "@repo/domain";
import type {
  AutomationRunId,
  ContactId,
  OrganizationId,
  TagId,
} from "@repo/domain";
import {
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Redacted,
  Scope,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { DatabaseLive } from "../src/database.ts";
import { makeAutomationsLive } from "../src/repositories/automations.ts";
import { makeBillingAccountsLive } from "../src/repositories/billing-accounts.ts";
import { InstanceLive } from "../src/repositories/instance.ts";
import { MembersLive } from "../src/repositories/members.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { TransactionalMessagesLive } from "../src/repositories/transactional-messages.ts";
import { migratedDatabase, PostgresLive, testCipherLayer } from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_coalesce_owner");
const OWNER_2_ID = UserIdSchema.make("usr_coalesce_owner_2");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn03q");
const ORG_2_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn03r");

const CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn03q"
);

const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn03q");
const CONTACT_2_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn03r");
const TAG_ID = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn03q");
const TAG_2_ID = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn03r");
const STEP_WAIT = StepIdSchema.make("wait_step");
const STEP_EXIT = StepIdSchema.make("exit_step");

const waitForBlockedLockOnTable = (tableName: string) =>
  Effect.gen(function* pollBlockedLock() {
    const sql = yield* SqlClient.SqlClient;
    const pattern = `%${tableName}%`;

    for (let attempt = 0; attempt < 200; attempt += 1) {
      const [row] = yield* sql<{ readonly blocked: boolean }>`
        select exists (
          select 1
          from pg_stat_activity
          where datname = current_database()
            and pid <> pg_backend_pid()
            and state = 'active'
            and wait_event_type = 'Lock'
            and query ilike ${pattern}
        ) as blocked
      `;

      if (row?.blocked === true) {
        return;
      }

      yield* TestClock.withLive(Effect.sleep(Duration.millis(10)));
    }

    return yield* Effect.die(
      new Error(`Timed out waiting for blocked lock on ${tableName}`)
    );
  });

const createAndEnterWaitAutomation = (input: {
  readonly contactId: ContactId;
  readonly name: string;
  readonly organizationId: OrganizationId;
  readonly tagId: TagId;
  readonly wakeAt: DateTime.Utc;
}) =>
  Effect.gen(function* createAndEnter() {
    const automations = yield* Automations;

    const created = yield* automations.create({
      definition: {
        entryStepId: STEP_WAIT,
        steps: [
          {
            id: STEP_WAIT,
            kind: "wait",
            nextStepId: STEP_EXIT,
            schedule: {
              amount: 10,
              kind: "duration",
              unit: "minutes",
            },
          },
          {
            id: STEP_EXIT,
            kind: "exit",
          },
        ],
        trigger: {
          kind: "tag_added",
          reEntry: "always",
          tagId: input.tagId,
        },
      },
      name: input.name,
      providerConnectionId: null,
    });

    const published = yield* automations.publish(created.id, {
      checkedDraftUpdatedAt: created.updatedAt,
      checkedFromDomains: [],
      hosted: false,
    });

    assert.strictEqual(published._tag, "published");

    if (published._tag !== "published") {
      return yield* Effect.die("Expected published automation");
    }

    const versionId = published.automation.publishedVersionId;

    assert.isNotNull(versionId);

    if (versionId === null) {
      return yield* Effect.die("Expected published version ID");
    }

    let enrolledRunId: AutomationRunId | undefined;

    yield* automations.enrollMatching(
      {
        contactId: input.contactId,
        kind: "tag_added",
        tagId: input.tagId,
      },
      {},
      (runs) =>
        Effect.sync(() => {
          enrolledRunId = runs[0]?.runId;
        })
    );

    assert.isDefined(enrolledRunId);

    if (enrolledRunId === undefined) {
      return yield* Effect.die("Expected enrolled run");
    }

    const entered = yield* automations.enterWaitStep(
      {
        automationId: created.id,
        runId: enrolledRunId,
        stepId: STEP_WAIT,
        versionId,
        wakeAt: input.wakeAt,
      },
      () => Effect.void
    );

    assert.isTrue(entered);

    return {
      automationId: created.id,
      runId: enrolledRunId,
      versionId,
    };
  }).pipe(asMemberOf(input.organizationId, "owner"), asSignedIn());

const ownerSessions = Layer.succeed(Sessions, {
  currentUser: Effect.succeed(
    Option.some({
      email: "coalesce@example.com",
      id: OWNER_ID,
      instanceAdmin: true,
      ipAddress: Option.none(),
      sessionId: "sess_coalesce",
      signedInAt: DateTime.makeUnsafe("2026-01-01T00:00:00Z"),
    })
  ),
});

const owner2Sessions = Layer.succeed(Sessions, {
  currentUser: Effect.succeed(
    Option.some({
      email: "second@example.com",
      id: OWNER_2_ID,
      instanceAdmin: false,
      ipAddress: Option.none(),
      sessionId: "sess_coalesce_2",
      signedInAt: DateTime.makeUnsafe("2026-01-01T00:00:00Z"),
    })
  ),
});

const setupDatabase = Effect.gen(function* setupCoalescedTestDb() {
  const url = yield* migratedDatabase;
  const pg = PgClient.layer({ url: Redacted.make(url) });
  const database = DatabaseLive.pipe(Layer.provideMerge(pg));

  const authSupport = Layer.mergeAll(
    InstanceLive,
    MembersLive,
    OrganizationsLive,
    RateLimiterLive,
    ownerSessions
  ).pipe(
    Layer.provide(database),
    Layer.provide(testCipherLayer),
    Layer.provide(SecureRandom.layerWebCrypto)
  );

  yield* Effect.gen(function* seed() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      insert into users (id, name, email, instance_admin)
      values (${OWNER_ID}, 'Coalesce Owner', 'coalesce@example.com', true)
    `;
    yield* sql`
      insert into organizations (id, name)
      values (${ORG_ID}, 'Coalesce Org')
    `;
    yield* sql`
      insert into members (id, organization_id, user_id, role)
      values ('mem_01h455vb4pex5vsknk084sn03q', ${ORG_ID}, ${OWNER_ID}, 'owner')
    `;
    yield* sql`
      insert into provider_connections (id, organization_id, provider, name, from_email, settings, credentials, credentials_key_version)
      values (${CONN_ID}, ${ORG_ID}, 'ses', 'Primary SES', 'hello@example.com', '{"region":"us-east-1"}'::jsonb, 'enc:test', 1)
    `;
    yield* sql`
      insert into tags (id, organization_id, name)
      values (${TAG_ID}, ${ORG_ID}, 'VIP')
    `;
    yield* sql`
      insert into contacts (id, organization_id, email)
      values (${CONTACT_ID}, ${ORG_ID}, 'alice@example.com')
    `;
  }).pipe(Effect.provide(pg));

  return { authSupport, database, pg, url };
});

layer(PostgresLive, { timeout: "120 seconds" })(
  "coalesced hot-row writers, billing guard cache, and transactional TOAST clearing",
  (it) => {
    it.effect(
      "coalesces automation_step_counts deltas including negative waiting transitions, merges pending counts in reads, and flushes on flushStepCounts and scope close",
      () =>
        Effect.gen(function* testAutomationStepCountsCoalescer() {
          const { authSupport, database, pg } = yield* setupDatabase;

          const batchedAutomations = makeAutomationsLive({
            coalesceStepCounts: true,
            flushInterval: Duration.minutes(5),
          }).pipe(
            Layer.provide(Layer.mergeAll(database, testCipherLayer)),
            Layer.provide(SecureRandom.layerWebCrypto)
          );

          const versionId = yield* Effect.gen(function* exerciseStepCounts() {
            const automations = yield* Automations;
            const sql = yield* SqlClient.SqlClient;

            const created = yield* automations.create({
              definition: {
                entryStepId: STEP_WAIT,
                steps: [
                  {
                    id: STEP_WAIT,
                    kind: "wait",
                    nextStepId: STEP_EXIT,
                    schedule: {
                      amount: 10,
                      kind: "duration",
                      unit: "minutes",
                    },
                  },
                  {
                    id: STEP_EXIT,
                    kind: "exit",
                  },
                ],
                trigger: {
                  kind: "tag_added",
                  reEntry: "always",
                  tagId: TAG_ID,
                },
              },
              name: "Welcome Flow",
              providerConnectionId: null,
            });

            const published = yield* automations.publish(created.id, {
              checkedDraftUpdatedAt: created.updatedAt,
              checkedFromDomains: [],
              hosted: false,
            });

            assert.strictEqual(published._tag, "published");

            if (published._tag !== "published") {
              return yield* Effect.die("Expected published automation");
            }

            const activeVersionId = published.automation.publishedVersionId;
            assert.isNotNull(activeVersionId);

            if (activeVersionId === null) {
              return yield* Effect.die("Expected active version ID");
            }

            let enrolledRunId: AutomationRunId | undefined;

            yield* automations.enrollMatching(
              {
                contactId: CONTACT_ID,
                kind: "tag_added",
                tagId: TAG_ID,
              },
              {},
              (runs) =>
                Effect.sync(() => {
                  enrolledRunId = runs[0]?.runId;
                })
            );

            assert.isDefined(enrolledRunId);

            if (enrolledRunId === undefined) {
              return yield* Effect.die("Expected enrolled run");
            }

            const wakeAt = DateTime.makeUnsafe("2026-04-01T00:10:00Z");

            const entered = yield* automations.enterWaitStep(
              {
                automationId: created.id,
                runId: enrolledRunId,
                stepId: STEP_WAIT,
                versionId: activeVersionId,
                wakeAt,
              },
              () => Effect.void
            );

            assert.isTrue(entered);

            const [dbRowBeforeFlush] = yield* sql<{
              readonly entered: number;
              readonly waiting: number;
            }>`
              select entered, waiting
              from automation_step_counts
              where version_id = ${activeVersionId} and step_id = ${STEP_WAIT}
            `;

            assert.deepStrictEqual(dbRowBeforeFlush, {
              entered: 0,
              waiting: 0,
            });

            const liveCountsBeforeFlush = yield* automations.getStepCounts(
              created.id,
              activeVersionId
            );

            const waitCountBefore = liveCountsBeforeFlush.find(
              (row) => row.stepId === STEP_WAIT
            );

            assert.isDefined(waitCountBefore);
            assert.strictEqual(waitCountBefore?.entered, 1);
            assert.strictEqual(waitCountBefore?.waiting, 1);
            assert.strictEqual(waitCountBefore?.exited, 0);

            assert.isDefined(automations.flushStepCounts);
            yield* automations.flushStepCounts;

            const [afterFlush] = yield* sql<{
              readonly entered: number;
              readonly exited: number;
              readonly waiting: number;
            }>`
              select entered, waiting, exited
              from automation_step_counts
              where version_id = ${activeVersionId} and step_id = ${STEP_WAIT}
            `;

            assert.deepStrictEqual(afterFlush, {
              entered: 1,
              exited: 0,
              waiting: 1,
            });

            const completed = yield* automations.completeWaitStep({
              expectedWakeAt: wakeAt,
              nextStepId: STEP_EXIT,
              runId: enrolledRunId,
              stepId: STEP_WAIT,
              versionId: activeVersionId,
            });

            assert.isTrue(completed);

            return activeVersionId;
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(Layer.mergeAll(batchedAutomations, authSupport, pg))
          );

          const [afterScopeClose] = yield* Effect.gen(function* readFinalRow() {
            const sql = yield* SqlClient.SqlClient;

            return yield* sql<{
              readonly entered: number;
              readonly exited: number;
              readonly waiting: number;
            }>`
                select entered, waiting, exited
                from automation_step_counts
                where version_id = ${versionId} and step_id = ${STEP_WAIT}
              `;
          }).pipe(Effect.provide(pg));

          assert.deepStrictEqual(afterScopeClose, {
            entered: 1,
            exited: 0,
            waiting: 0,
          });
        })
    );

    it.effect(
      "coalesces billing_usage_periods under 75%, serves read-only and under-75% checks from guard cache, bypasses immediately at >=75%, and invalidates on billing mutations",
      () =>
        Effect.gen(function* testBillingCoalescerAndGuardCache() {
          const { authSupport, database, pg } = yield* setupDatabase;

          const batchedBilling = makeBillingAccountsLive({
            coalesceUsage: true,
            flushInterval: Duration.minutes(5),
            guardCacheTtl: Duration.seconds(30),
          }).pipe(
            Layer.provide(Layer.mergeAll(database, testCipherLayer)),
            Layer.provide(SecureRandom.layerWebCrypto)
          );

          const now = DateTime.makeUnsafe("2026-04-01T12:00:00Z");

          const createdOrg = yield* Effect.gen(function* exerciseBilling() {
            const billing = yield* BillingAccounts;
            const sql = yield* SqlClient.SqlClient;

            const org = yield* billing.createHostedOrganization(
              OWNER_ID,
              "Coalesced Hosted Org",
              now
            );

            yield* Effect.gen(function* runUnderThreshold() {
              assert.isFalse(yield* billing.isCurrentOrganizationReadOnly);
              yield* billing.checkSendVolume("soft_buffer", now);

              const alert1 = yield* billing.recordAcceptedSends(100, now);
              const alert2 = yield* billing.recordAcceptedSends(250, now);
              const alert3 = yield* billing.recordAcceptedSends(150, now);

              assert.isTrue(Option.isNone(alert1));
              assert.isTrue(Option.isNone(alert2));
              assert.isTrue(Option.isNone(alert3));

              const [beforeFlush] = yield* sql<{ readonly sentCount: number }>`
                select sent_count::int as "sentCount"
                from billing_usage_periods
                where organization_id = ${org.id}
              `;

              assert.strictEqual(beforeFlush?.sentCount, 100);

              assert.isDefined(billing.flushUsage);
              yield* billing.flushUsage;

              const [afterFlush] = yield* sql<{ readonly sentCount: number }>`
                select sent_count::int as "sentCount"
                from billing_usage_periods
                where organization_id = ${org.id}
              `;

              assert.strictEqual(afterFlush?.sentCount, 500);

              const nearThreshold = yield* billing.recordAcceptedSends(
                7650,
                now
              );

              assert.isTrue(Option.isSome(nearThreshold));

              const [afterImmediatePath] = yield* sql<{
                readonly sentCount: number;
              }>`
                select sent_count::int as "sentCount"
                from billing_usage_periods
                where organization_id = ${org.id}
              `;

              assert.strictEqual(afterImmediatePath?.sentCount, 8150);

              const hitLimit = yield* billing.recordAcceptedSends(1850, now);

              assert.isTrue(Option.isSome(hitLimit));

              const campaignBlocked = yield* billing
                .checkSendVolume("campaign", now)
                .pipe(Effect.exit);

              assert.isTrue(Exit.isFailure(campaignBlocked));
            }).pipe(asMemberOf(org.id, "owner"), asSignedIn());

            const account = yield* billing
              .forCurrentOrganization(now, OWNER_ID)
              .pipe(asMemberOf(org.id, "owner"), asSignedIn());

            assert.isTrue(Option.isSome(account));

            if (Option.isSome(account)) {
              yield* billing
                .setBeta(
                  account.value.account.id,
                  { betaMonthlyLimit: null, enabled: true },
                  now
                )
                .pipe(asInstanceAdmin, asSignedIn());

              yield* billing
                .checkSendVolume("campaign", now)
                .pipe(asMemberOf(org.id, "owner"), asSignedIn());
            }

            return org;
          }).pipe(
            Effect.provide(Layer.mergeAll(batchedBilling, authSupport, pg))
          );

          assert.isDefined(createdOrg.id);
        })
    );

    it.effect(
      "clears transactional_messages.html and text to empty strings on recordSent, recordFailed, and terminal claim failures while keeping delivery metadata intact",
      () =>
        Effect.gen(function* testTransactionalToastClearing() {
          const { authSupport, database, pg } = yield* setupDatabase;

          const txLayer = TransactionalMessagesLive.pipe(
            Layer.provide(Layer.mergeAll(database, testCipherLayer)),
            Layer.provide(SecureRandom.layerWebCrypto)
          );

          const now = DateTime.makeUnsafe("2026-04-01T12:00:00Z");

          yield* Effect.gen(function* verifyClearing() {
            const messages = yield* TransactionalMessages;
            const sql = yield* SqlClient.SqlClient;

            const makeMessage = (subject: string) =>
              messages.createAndEnqueue(
                {
                  bodyRetentionDays: 0,
                  fromEmail: "hello@example.com",
                  fromName: "Acme",
                  html: `<p>${"Large body ".repeat(500)}</p>`,
                  idempotencyExpiresAt: null,
                  idempotencyKey: null,
                  now,
                  providerConnectionId: CONN_ID,
                  replyTo: null,
                  subject,
                  templateId: null,
                  text: "Large text ".repeat(500),
                  toEmail: "alice@example.com",
                },
                () => Effect.void
              );

            const sentMsg = yield* makeMessage("Sent Subject");
            const failedMsg = yield* makeMessage("Failed Subject");
            const suspendedMsg = yield* makeMessage("Suspended Subject");

            assert.isDefined(messages.claimWithPayload);

            const staleBefore = DateTime.subtractDuration(
              now,
              Duration.minutes(2)
            );

            const claimedSent = yield* messages.claimWithPayload(
              sentMsg.id,
              now,
              staleBefore
            );

            assert.strictEqual(claimedSent.outcome, "claimed");
            assert.isDefined(claimedSent.message);
            assert.isTrue((claimedSent.message?.html.length ?? 0) > 1000);

            yield* messages.recordSent(
              sentMsg.id,
              "provider-msg-1",
              DateTime.addDuration(now, Duration.seconds(1))
            );

            const claimedFailed = yield* messages.claimWithPayload(
              failedMsg.id,
              now,
              staleBefore
            );

            assert.strictEqual(claimedFailed.outcome, "claimed");

            yield* messages.recordFailed(
              failedMsg.id,
              new SendFailed({
                detail: "Provider rejected recipient",
                reason: "failed",
              }),
              DateTime.addDuration(now, Duration.seconds(2))
            );

            yield* sql`
              update organizations
              set suspended_at = now(), suspended_reason = 'test'
              where id = ${ORG_ID}
            `;

            const claimedSuspended = yield* messages.claimWithPayload(
              suspendedMsg.id,
              now,
              staleBefore
            );

            assert.strictEqual(claimedSuspended.outcome, "suspended");

            const rows = yield* sql<{
              readonly failureDetail: string | null;
              readonly html: string | null;
              readonly id: string;
              readonly providerMessageId: string | null;
              readonly status: string;
              readonly subject: string;
              readonly text: string | null;
              readonly toEmail: string;
            }>`
              select id, subject, to_email as "toEmail", html, text, status,
                provider_message_id as "providerMessageId",
                failure_detail as "failureDetail"
              from transactional_messages
              where id in (${sentMsg.id}, ${failedMsg.id}, ${suspendedMsg.id})
              order by subject
            `;

            assert.deepStrictEqual(rows, [
              {
                failureDetail: "Provider rejected recipient",
                html: null,
                id: failedMsg.id,
                providerMessageId: null,
                status: "failed",
                subject: "Failed Subject",
                text: null,
                toEmail: "alice@example.com",
              },
              {
                failureDetail: null,
                html: null,
                id: sentMsg.id,
                providerMessageId: "provider-msg-1",
                status: "sent",
                subject: "Sent Subject",
                text: null,
                toEmail: "alice@example.com",
              },
              {
                failureDetail: "The organization is suspended.",
                html: null,
                id: suspendedMsg.id,
                providerMessageId: null,
                status: "failed",
                subject: "Suspended Subject",
                text: null,
                toEmail: "alice@example.com",
              },
            ]);
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(Layer.mergeAll(txLayer, authSupport, pg))
          );
        })
    );

    it.effect(
      "skips deleted automations and billing accounts during coalesced batch flushes without poisoning healthy tenants in the same chunk",
      () =>
        Effect.gen(function* testPoisonPillFkSkip() {
          const { authSupport, database, pg } = yield* setupDatabase;

          yield* Effect.gen(function* seedSecondTenant() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into users (id, name, email, instance_admin)
              values (${OWNER_2_ID}, 'Second Owner', 'second@example.com', false)
            `;
            yield* sql`
              insert into organizations (id, name)
              values (${ORG_2_ID}, 'Healthy Org')
            `;
            yield* sql`
              insert into members (id, organization_id, user_id, role)
              values ('mem_01h455vb4pex5vsknk084sn03r', ${ORG_2_ID}, ${OWNER_ID}, 'owner')
            `;
            yield* sql`
              insert into tags (id, organization_id, name)
              values (${TAG_2_ID}, ${ORG_2_ID}, 'HealthyTag')
            `;
            yield* sql`
              insert into contacts (id, organization_id, email)
              values (${CONTACT_2_ID}, ${ORG_2_ID}, 'bob@example.com')
            `;
          }).pipe(Effect.provide(pg));

          const batchedAutomations = makeAutomationsLive({
            coalesceStepCounts: true,
            flushInterval: Duration.minutes(5),
          }).pipe(
            Layer.provide(Layer.mergeAll(database, testCipherLayer)),
            Layer.provide(SecureRandom.layerWebCrypto)
          );

          const batchedBilling = makeBillingAccountsLive({
            coalesceUsage: true,
            flushInterval: Duration.minutes(5),
            guardCacheTtl: Duration.seconds(30),
          }).pipe(
            Layer.provide(Layer.mergeAll(database, testCipherLayer)),
            Layer.provide(SecureRandom.layerWebCrypto)
          );

          const wakeAt = DateTime.makeUnsafe("2026-04-01T00:10:00Z");
          const now = DateTime.makeUnsafe("2026-04-01T12:00:00Z");

          yield* Effect.gen(function* verifyBothFlushers() {
            const automations = yield* Automations;
            const billing = yield* BillingAccounts;
            const sql = yield* SqlClient.SqlClient;

            const doomedAuto = yield* createAndEnterWaitAutomation({
              contactId: CONTACT_ID,
              name: "Doomed Flow",
              organizationId: ORG_ID,
              tagId: TAG_ID,
              wakeAt,
            });

            const healthyAuto = yield* createAndEnterWaitAutomation({
              contactId: CONTACT_2_ID,
              name: "Healthy Flow",
              organizationId: ORG_2_ID,
              tagId: TAG_2_ID,
              wakeAt,
            });

            yield* sql`
              delete from organizations where id = ${ORG_ID}
            `;

            assert.isDefined(automations.flushStepCounts);
            yield* automations.flushStepCounts;

            const [healthyRow] = yield* sql<{
              readonly entered: number;
              readonly exited: number;
              readonly waiting: number;
            }>`
              select entered, waiting, exited
              from automation_step_counts
              where version_id = ${healthyAuto.versionId}
                and step_id = ${STEP_WAIT}
            `;

            assert.deepStrictEqual(healthyRow, {
              entered: 1,
              exited: 0,
              waiting: 1,
            });

            const doomedRows = yield* sql<{ readonly version_id: string }>`
              select version_id
              from automation_step_counts
              where version_id = ${doomedAuto.versionId}
            `;

            assert.strictEqual(doomedRows.length, 0);

            yield* automations
              .completeWaitStep({
                expectedWakeAt: wakeAt,
                nextStepId: STEP_EXIT,
                runId: healthyAuto.runId,
                stepId: STEP_WAIT,
                versionId: healthyAuto.versionId,
              })
              .pipe(asMemberOf(ORG_2_ID, "owner"), asSignedIn());

            yield* automations.flushStepCounts;

            const [healthyAfterSecondFlush] = yield* sql<{
              readonly entered: number;
              readonly exited: number;
              readonly waiting: number;
            }>`
              select entered, waiting, exited
              from automation_step_counts
              where version_id = ${healthyAuto.versionId}
                and step_id = ${STEP_WAIT}
            `;

            assert.deepStrictEqual(healthyAfterSecondFlush, {
              entered: 1,
              exited: 0,
              waiting: 0,
            });

            const doomedOrg = yield* billing.createHostedOrganization(
              OWNER_ID,
              "Doomed Billing Org",
              now
            );

            const healthyOrg = yield* billing.createHostedOrganization(
              OWNER_2_ID,
              "Healthy Billing Org",
              now
            );

            yield* billing
              .recordAcceptedSends(100, now)
              .pipe(asMemberOf(doomedOrg.id, "owner"), asSignedIn());
            yield* billing
              .recordAcceptedSends(250, now)
              .pipe(asMemberOf(doomedOrg.id, "owner"), asSignedIn());

            yield* billing
              .recordAcceptedSends(100, now)
              .pipe(
                asMemberOf(healthyOrg.id, "owner"),
                asSignedIn(),
                Effect.provide(owner2Sessions)
              );
            yield* billing
              .recordAcceptedSends(250, now)
              .pipe(
                asMemberOf(healthyOrg.id, "owner"),
                asSignedIn(),
                Effect.provide(owner2Sessions)
              );

            const [doomedAccountRow] = yield* sql<{
              readonly billing_account_id: string | null;
            }>`
              select billing_account_id
              from organizations
              where id = ${doomedOrg.id}
            `;

            assert.isNotNull(doomedAccountRow?.billing_account_id);

            yield* sql`
              delete from billing_accounts
              where id = ${doomedAccountRow?.billing_account_id ?? ""}
            `;

            assert.isDefined(billing.flushUsage);
            yield* billing.flushUsage;

            const [healthyUsageAfterFirstFlush] = yield* sql<{
              readonly sentCount: number;
            }>`
              select sent_count::int as "sentCount"
              from billing_usage_periods
              where organization_id = ${healthyOrg.id}
            `;

            assert.strictEqual(healthyUsageAfterFirstFlush?.sentCount, 350);

            const doomedUsageRows = yield* sql<{
              readonly organization_id: string;
            }>`
              select organization_id
              from billing_usage_periods
              where organization_id = ${doomedOrg.id}
            `;

            assert.strictEqual(doomedUsageRows.length, 0);

            yield* billing
              .recordAcceptedSends(50, now)
              .pipe(
                asMemberOf(healthyOrg.id, "owner"),
                asSignedIn(),
                Effect.provide(owner2Sessions)
              );

            yield* billing.flushUsage;

            const [healthyUsageAfterSecondFlush] = yield* sql<{
              readonly sentCount: number;
            }>`
              select sent_count::int as "sentCount"
              from billing_usage_periods
              where organization_id = ${healthyOrg.id}
            `;

            assert.strictEqual(healthyUsageAfterSecondFlush?.sentCount, 400);
          }).pipe(
            Effect.provide(
              Layer.mergeAll(
                batchedAutomations,
                batchedBilling,
                authSupport,
                pg
              )
            )
          );
        })
    );

    it.effect(
      "serializes AutomationsBatchedLive flushes with archive and graceful scope close without dropping in-flight or post-clear deltas",
      () =>
        Effect.gen(function* testAutomationFlushSerializationAndShutdownRace() {
          const { authSupport, database, pg } = yield* setupDatabase;
          const wakeAt = DateTime.makeUnsafe("2026-04-01T00:10:00Z");

          const scopedLayer = makeAutomationsLive({
            coalesceStepCounts: true,
            flushInterval: Duration.millis(40),
          }).pipe(
            Layer.provide(Layer.mergeAll(database, testCipherLayer)),
            Layer.provide(SecureRandom.layerWebCrypto)
          );

          const scope = yield* Scope.make();

          const automationsCtx = yield* Layer.buildWithScope(
            scopedLayer,
            scope
          );

          const automationsLayer = Layer.succeedContext(automationsCtx);
          const env = Layer.mergeAll(automationsLayer, authSupport, pg);

          const { shutdownAuto1, shutdownAuto2 } = yield* Effect.gen(
            function* runSerializationChecks() {
              const automations = yield* Automations;
              const sql = yield* SqlClient.SqlClient;

              const archivedAuto = yield* createAndEnterWaitAutomation({
                contactId: CONTACT_ID,
                name: "Archive Race Flow",
                organizationId: ORG_ID,
                tagId: TAG_ID,
                wakeAt,
              });

              const lockAcquired = yield* Deferred.make<undefined>();
              const releaseLock = yield* Deferred.make<undefined>();

              const lockFiber = yield* Effect.forkChild(
                sql.withTransaction(
                  Effect.gen(function* holdRowLock() {
                    yield* sql`
                      select 1
                      from automation_step_counts
                      where version_id = ${archivedAuto.versionId}
                        and step_id = ${STEP_WAIT}
                      for update
                    `;
                    yield* Deferred.succeed(lockAcquired, undefined);
                    yield* Deferred.await(releaseLock);
                  })
                )
              );

              yield* Deferred.await(lockAcquired);
              yield* TestClock.adjust(Duration.millis(50));
              yield* waitForBlockedLockOnTable("automation_step_counts");

              const archiveFiber = yield* Effect.forkChild(
                automations
                  .archive(archivedAuto.automationId)
                  .pipe(asMemberOf(ORG_ID, "owner"), asSignedIn())
              );

              yield* TestClock.withLive(Effect.sleep(Duration.millis(50)));
              assert.isUndefined(archiveFiber.pollUnsafe());

              yield* Deferred.succeed(releaseLock, undefined);
              yield* Fiber.join(lockFiber);
              yield* Fiber.join(archiveFiber);

              const [archivedRow] = yield* sql<{
                readonly entered: number;
                readonly exited: number;
                readonly waiting: number;
              }>`
                select entered, waiting, exited
                from automation_step_counts
                where version_id = ${archivedAuto.versionId}
                  and step_id = ${STEP_WAIT}
              `;

              assert.deepStrictEqual(archivedRow, {
                entered: 1,
                exited: 1,
                waiting: 0,
              });

              const firstShutdownAuto = yield* createAndEnterWaitAutomation({
                contactId: CONTACT_ID,
                name: "Shutdown InFlight Flow",
                organizationId: ORG_ID,
                tagId: TAG_ID,
                wakeAt,
              });

              const shutdownLockAcquired = yield* Deferred.make<undefined>();
              const releaseShutdownLock = yield* Deferred.make<undefined>();

              const shutdownLockFiber = yield* Effect.forkChild(
                sql.withTransaction(
                  Effect.gen(function* holdShutdownLock() {
                    yield* sql`
                      select 1
                      from automation_step_counts
                      where version_id = ${firstShutdownAuto.versionId}
                        and step_id = ${STEP_WAIT}
                      for update
                    `;
                    yield* Deferred.succeed(shutdownLockAcquired, undefined);
                    yield* Deferred.await(releaseShutdownLock);
                  })
                )
              );

              yield* Deferred.await(shutdownLockAcquired);
              yield* TestClock.adjust(Duration.millis(50));
              yield* waitForBlockedLockOnTable("automation_step_counts");

              const secondShutdownAuto = yield* createAndEnterWaitAutomation({
                contactId: CONTACT_ID,
                name: "Shutdown PostClear Flow",
                organizationId: ORG_ID,
                tagId: TAG_ID,
                wakeAt,
              });

              const closeFiber = yield* Effect.forkChild(
                Scope.close(scope, Exit.void)
              );

              yield* TestClock.withLive(Effect.sleep(Duration.millis(50)));
              assert.isUndefined(closeFiber.pollUnsafe());

              yield* Deferred.succeed(releaseShutdownLock, undefined);
              yield* Fiber.join(shutdownLockFiber);
              yield* Fiber.join(closeFiber);

              return {
                shutdownAuto1: firstShutdownAuto,
                shutdownAuto2: secondShutdownAuto,
              };
            }
          ).pipe(Effect.provide(env));

          const finalRows = yield* Effect.gen(function* readShutdownCounts() {
            const sql = yield* SqlClient.SqlClient;

            return yield* sql<{
              readonly entered: number;
              readonly version_id: string;
              readonly waiting: number;
            }>`
              select version_id, entered, waiting
              from automation_step_counts
              where version_id in (${shutdownAuto1.versionId}, ${shutdownAuto2.versionId})
                and step_id = ${STEP_WAIT}
            `;
          }).pipe(Effect.provide(pg));

          assert.strictEqual(finalRows.length, 2);

          for (const row of finalRows) {
            assert.strictEqual(row.entered, 1);
            assert.strictEqual(row.waiting, 1);
          }
        })
    );

    it.effect(
      "serializes BillingAccountsBatchedLive flushes with reads and graceful scope close without caching stale counts or dropping in-flight batches",
      () =>
        Effect.gen(function* testBillingFlushSerializationAndShutdownRace() {
          const { authSupport, database, pg } = yield* setupDatabase;
          const now = DateTime.makeUnsafe("2026-04-01T12:00:00Z");

          const scopedLayer = makeBillingAccountsLive({
            coalesceUsage: true,
            flushInterval: Duration.millis(40),
            guardCacheTtl: Duration.seconds(30),
          }).pipe(
            Layer.provide(Layer.mergeAll(database, testCipherLayer)),
            Layer.provide(SecureRandom.layerWebCrypto)
          );

          const scope = yield* Scope.make();
          const billingCtx = yield* Layer.buildWithScope(scopedLayer, scope);
          const billingLayer = Layer.succeedContext(billingCtx);
          const env = Layer.mergeAll(billingLayer, authSupport, pg);

          const orgId = yield* Effect.gen(function* runBillingRaces() {
            const billing = yield* BillingAccounts;
            const sql = yield* SqlClient.SqlClient;

            const org = yield* billing.createHostedOrganization(
              OWNER_ID,
              "Serialized Billing Org",
              now
            );

            yield* billing
              .recordAcceptedSends(100, now)
              .pipe(asMemberOf(org.id, "owner"), asSignedIn());

            const lockAcquired = yield* Deferred.make<undefined>();
            const releaseLock = yield* Deferred.make<undefined>();

            const lockFiber = yield* Effect.forkChild(
              sql.withTransaction(
                Effect.gen(function* holdUsageLock() {
                  yield* sql`
                    select 1
                    from billing_usage_periods
                    where organization_id = ${org.id}
                    for update
                  `;
                  yield* Deferred.succeed(lockAcquired, undefined);
                  yield* Deferred.await(releaseLock);
                })
              )
            );

            yield* Deferred.await(lockAcquired);

            yield* billing
              .recordAcceptedSends(250, now)
              .pipe(asMemberOf(org.id, "owner"), asSignedIn());

            yield* TestClock.adjust(Duration.millis(50));
            yield* waitForBlockedLockOnTable("billing_usage_periods");

            const readFiber = yield* Effect.forkChild(
              billing
                .forCurrentOrganization(now, OWNER_ID)
                .pipe(asMemberOf(org.id, "owner"), asSignedIn())
            );

            yield* TestClock.withLive(Effect.sleep(Duration.millis(50)));
            assert.isUndefined(readFiber.pollUnsafe());

            yield* Deferred.succeed(releaseLock, undefined);
            yield* Fiber.join(lockFiber);

            const readResult = yield* Fiber.join(readFiber);

            assert.isTrue(Option.isSome(readResult));

            if (Option.isSome(readResult)) {
              assert.strictEqual(readResult.value.usage.sentCount, 350);
            }

            const shutdownLockAcquired = yield* Deferred.make<undefined>();
            const releaseShutdownLock = yield* Deferred.make<undefined>();

            const shutdownLockFiber = yield* Effect.forkChild(
              sql.withTransaction(
                Effect.gen(function* holdShutdownUsageLock() {
                  yield* sql`
                    select 1
                    from billing_usage_periods
                    where organization_id = ${org.id}
                    for update
                  `;
                  yield* Deferred.succeed(shutdownLockAcquired, undefined);
                  yield* Deferred.await(releaseShutdownLock);
                })
              )
            );

            yield* Deferred.await(shutdownLockAcquired);

            yield* billing
              .recordAcceptedSends(150, now)
              .pipe(asMemberOf(org.id, "owner"), asSignedIn());

            yield* TestClock.adjust(Duration.millis(50));
            yield* waitForBlockedLockOnTable("billing_usage_periods");

            const closeFiber = yield* Effect.forkChild(
              Scope.close(scope, Exit.void)
            );

            yield* TestClock.withLive(Effect.sleep(Duration.millis(50)));
            assert.isUndefined(closeFiber.pollUnsafe());

            yield* Deferred.succeed(releaseShutdownLock, undefined);
            yield* Fiber.join(shutdownLockFiber);
            yield* Fiber.join(closeFiber);

            return org.id;
          }).pipe(Effect.provide(env));

          const [finalUsage] = yield* Effect.gen(function* readFinalUsage() {
            const sql = yield* SqlClient.SqlClient;

            return yield* sql<{ readonly sentCount: number }>`
              select sent_count::int as "sentCount"
              from billing_usage_periods
              where organization_id = ${orgId}
            `;
          }).pipe(Effect.provide(pg));

          assert.strictEqual(finalUsage?.sentCount, 500);
        })
    );

    it.effect(
      "dispatches 80% and 100% owner usage alert emails through SystemMailer on background coalesced flushes and syncs Agency sibling guardCache counts",
      () =>
        Effect.gen(function* testBackgroundAlertsAndAgencySiblingCache() {
          const { authSupport, database, pg } = yield* setupDatabase;
          const now = DateTime.makeUnsafe("2026-04-01T12:00:00Z");

          const sentEmails: {
            readonly subject: string;
            readonly text: string;
            readonly to: string;
          }[] = [];

          const capturingMailer = Layer.succeed(SystemMailer, {
            send: (email) =>
              Effect.sync(() => {
                sentEmails.push(email);
              }),
          });

          const publicUrlLayer = Layer.succeed(PublicUrl, {
            origin: "https://app.mailquilt.test",
          });

          const batchedBilling = makeBillingAccountsLive({
            coalesceUsage: true,
            flushInterval: Duration.minutes(5),
            guardCacheTtl: Duration.seconds(30),
          }).pipe(
            Layer.provide(database),
            Layer.provide(SecureRandom.layerWebCrypto),
            Layer.provide(capturingMailer),
            Layer.provide(publicUrlLayer)
          );

          yield* Effect.gen(function* exerciseAlertsAndAgencyCache() {
            const billing = yield* BillingAccounts;
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into users (id, name, email, instance_admin)
              values (${OWNER_2_ID}, 'Second Owner', 'second@example.com', false)
            `;

            const org80 = yield* billing.createHostedOrganization(
              OWNER_ID,
              "Alert 80 Org",
              now
            );

            yield* billing
              .recordAcceptedSends(100, now)
              .pipe(asMemberOf(org80.id, "owner"), asSignedIn());

            const buffered80 = yield* billing
              .recordAcceptedSends(6000, now)
              .pipe(asMemberOf(org80.id, "owner"), asSignedIn());

            assert.isTrue(Option.isNone(buffered80));

            yield* sql`
              update billing_usage_periods
              set sent_count = sent_count + 2500
              where organization_id = ${org80.id}
            `;

            assert.isDefined(billing.flushUsage);
            yield* billing.flushUsage;

            assert.strictEqual(sentEmails.length, 1);
            assert.strictEqual(sentEmails[0]?.to, "coalesce@example.com");
            assert.include(sentEmails[0]?.subject ?? "", "80%");
            assert.include(
              sentEmails[0]?.text ?? "",
              "https://app.mailquilt.test/billing"
            );

            const [row80] = yield* sql<{
              readonly alert80SentAt: Date | null;
              readonly sentCount: number;
            }>`
              select
                alert_80_sent_at as "alert80SentAt",
                sent_count::int as "sentCount"
              from billing_usage_periods
              where organization_id = ${org80.id}
            `;

            assert.strictEqual(row80?.sentCount, 8600);
            assert.isNotNull(row80?.alert80SentAt);

            const org100 = yield* billing.createHostedOrganization(
              OWNER_2_ID,
              "Alert 100 Org",
              now
            );

            yield* billing
              .recordAcceptedSends(100, now)
              .pipe(
                asMemberOf(org100.id, "owner"),
                asSignedIn(),
                Effect.provide(owner2Sessions)
              );

            yield* billing
              .recordAcceptedSends(6000, now)
              .pipe(
                asMemberOf(org100.id, "owner"),
                asSignedIn(),
                Effect.provide(owner2Sessions)
              );

            yield* sql`
              update billing_usage_periods
              set sent_count = sent_count + 4000
              where organization_id = ${org100.id}
            `;

            yield* billing.flushUsage;

            assert.strictEqual(sentEmails.length, 2);
            assert.strictEqual(sentEmails[1]?.to, "second@example.com");
            assert.include(sentEmails[1]?.subject ?? "", "100%");

            const [row100] = yield* sql<{
              readonly alert100SentAt: Date | null;
              readonly sentCount: number;
            }>`
              select
                alert_100_sent_at as "alert100SentAt",
                sent_count::int as "sentCount"
              from billing_usage_periods
              where organization_id = ${org100.id}
            `;

            assert.strictEqual(row100?.sentCount, 10_100);
            assert.isNotNull(row100?.alert100SentAt);

            const [agencyAccount] = yield* sql<{
              readonly billing_account_id: string | null;
            }>`
              select billing_account_id
              from organizations
              where id = ${org80.id}
            `;

            assert.isNotNull(agencyAccount?.billing_account_id);

            yield* sql`
              update billing_accounts
              set plan = 'agency', status = 'active', trial_ends_at = null
              where id = ${agencyAccount?.billing_account_id ?? ""}
            `;

            const orgAgencyB = yield* billing.createHostedOrganization(
              OWNER_ID,
              "Agency Sibling Org B",
              now
            );

            yield* billing
              .checkSendVolume("campaign", now)
              .pipe(asMemberOf(org80.id, "owner"), asSignedIn());

            yield* billing
              .checkSendVolume("campaign", now)
              .pipe(asMemberOf(orgAgencyB.id, "owner"), asSignedIn());

            yield* billing
              .recordAcceptedSends(10_000_000, now)
              .pipe(asMemberOf(org80.id, "owner"), asSignedIn());

            const siblingCheck = yield* billing
              .checkSendVolume("campaign", now)
              .pipe(
                asMemberOf(orgAgencyB.id, "owner"),
                asSignedIn(),
                Effect.exit
              );

            assert.isTrue(Exit.isFailure(siblingCheck));
          }).pipe(
            Effect.provide(Layer.mergeAll(batchedBilling, authSupport, pg))
          );
        })
    );
  }
);
