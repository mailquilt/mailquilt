import { assert, describe, it } from "@effect/vitest";
import {
  BillingAccount,
  BillingAccountIdSchema,
  Organization,
  OrganizationBillingUsage,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
import type { AcquisitionAttribution } from "@repo/domain";
import {
  DateTime,
  Duration,
  Effect,
  Fiber,
  Layer,
  Logger,
  Option,
} from "effect";
import { TestClock } from "effect/testing";

import { CurrentUser } from "../account/current-user.ts";
import { BillingAccounts } from "../billing/billing.ts";
import { StorageError, Storage } from "../images/storage.ts";
import { DeploymentMode } from "../instance/instance-config.ts";
import { SystemMailer } from "../instance/system-mailer.ts";
import { Telemetry } from "../observability/telemetry-port.ts";
import type { TelemetryCaptureInput } from "../observability/telemetry-port.ts";
import { Queue } from "../queue/queue.ts";
import type { QueueMessage } from "../queue/queue.ts";
import { CurrentOrganization } from "./current-organization.ts";
import {
  createOrganization,
  deleteOrganization,
  dispatchTombstonedOrganizationPurges,
  Organizations,
  purgeTombstonedOrganization,
} from "./organizations.ts";
import { PurgeOrganization } from "./purge-organization-job.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const USER_ID = UserIdSchema.make("usr_1");

const EXPECTED_IMAGE_DELETE_CONCURRENCY = 8;

describe("deleteOrganization ordering and atomic image key cleanup", () => {
  it.effect(
    "sends owner security alert emails before deleting S3 objects returned by organizations.remove",
    () =>
      Effect.gen(function* testDeleteOrder() {
        const events: string[] = [];
        const now = yield* DateTime.now;

        const ports = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(CurrentUser, {
            email: "owner@example.com",
            id: USER_ID,
            ipAddress: Option.none(),
            signedInAt: now,
          }),
          Layer.mock(Organizations, {
            remove: Effect.sync(() => {
              events.push("db:remove");

              return {
                imageKeys: [
                  `organizations/${ORG_ID}/images/img_1`,
                  `organizations/${ORG_ID}/images/img_2`,
                ],
                organizationName: "Acme",
                ownerEmails: ["owner@example.com", "co-owner@example.com"],
              };
            }),
          }),
          Layer.succeed(SystemMailer, {
            send: (email) =>
              Effect.sync(() => {
                events.push(`alert:${email.to}`);
              }),
          }),
          Layer.succeed(Storage, {
            configured: true,
            delete: (key) =>
              Effect.sync(() => {
                events.push(`storage:delete:${key}`);
              }),
            get: () => Effect.die("unused"),
            put: () => Effect.die("unused"),
          })
        );

        yield* deleteOrganization.pipe(Effect.provide(ports));

        assert.deepStrictEqual(events, [
          "db:remove",
          "alert:owner@example.com",
          "alert:co-owner@example.com",
          `storage:delete:organizations/${ORG_ID}/images/img_1`,
          `storage:delete:organizations/${ORG_ID}/images/img_2`,
        ]);
      })
  );

  it.effect(
    "deletes Organization images with bounded concurrency rather than sequentially or unboundedly",
    () =>
      Effect.gen(function* testBoundedConcurrency() {
        const now = yield* DateTime.now;

        const imageKeys = Array.from(
          { length: 20 },
          (_, index) => `organizations/${ORG_ID}/images/img_${index + 1}`
        );

        const deletedKeys: string[] = [];
        let inFlight = 0;
        let maxInFlight = 0;

        const ports = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(CurrentUser, {
            email: "owner@example.com",
            id: USER_ID,
            ipAddress: Option.none(),
            signedInAt: now,
          }),
          Layer.mock(Organizations, {
            remove: Effect.succeed({
              imageKeys,
              organizationName: "Acme",
              ownerEmails: [],
            }),
          }),
          Layer.succeed(SystemMailer, {
            send: () => Effect.void,
          }),
          Layer.succeed(Storage, {
            configured: true,
            delete: (key) =>
              Effect.gen(function* deleteKeyWithDelay() {
                inFlight += 1;

                if (inFlight > maxInFlight) {
                  maxInFlight = inFlight;
                }

                yield* Effect.sleep(Duration.millis(10));
                deletedKeys.push(key);
              }).pipe(
                Effect.ensuring(
                  Effect.sync(() => {
                    inFlight -= 1;
                  })
                )
              ),
            get: () => Effect.die("unused"),
            put: () => Effect.die("unused"),
          })
        );

        const deleteFiber = yield* deleteOrganization.pipe(
          Effect.provide(ports),
          Effect.forkChild
        );

        for (const _key of imageKeys) {
          yield* TestClock.adjust(Duration.millis(10));
        }

        yield* Fiber.join(deleteFiber);

        assert.strictEqual(maxInFlight, EXPECTED_IMAGE_DELETE_CONCURRENCY);
        assert.strictEqual(inFlight, 0);
        assert.deepStrictEqual(deletedKeys.toSorted(), imageKeys.toSorted());
      })
  );

  it.effect(
    "logs warnings and continues deleting remaining Organization images when individual storage deletes fail",
    () =>
      Effect.gen(function* testBestEffortConcurrencyErrors() {
        const now = yield* DateTime.now;

        const imageKeys = Array.from(
          { length: 12 },
          (_, index) => `organizations/${ORG_ID}/images/img_${index + 1}`
        );

        const failingKeys = new Set([imageKeys[1], imageKeys[8]]);
        const deletedKeys: string[] = [];
        const logLines: string[] = [];

        const logger = Logger.formatJson.pipe(
          Logger.map((line) => logLines.push(line))
        );

        const ports = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(CurrentUser, {
            email: "owner@example.com",
            id: USER_ID,
            ipAddress: Option.none(),
            signedInAt: now,
          }),
          Layer.mock(Organizations, {
            remove: Effect.succeed({
              imageKeys,
              organizationName: "Acme",
              ownerEmails: [],
            }),
          }),
          Layer.succeed(SystemMailer, {
            send: () => Effect.void,
          }),
          Layer.succeed(Storage, {
            configured: true,
            delete: (key) =>
              failingKeys.has(key)
                ? Effect.fail(
                    new StorageError({
                      detail: "S3 503 SlowDown",
                      reason: "unavailable",
                    })
                  )
                : Effect.sync(() => {
                    deletedKeys.push(key);
                  }),
            get: () => Effect.die("unused"),
            put: () => Effect.die("unused"),
          }),
          Logger.layer([logger])
        );

        yield* deleteOrganization.pipe(Effect.provide(ports));

        assert.deepStrictEqual(
          deletedKeys.toSorted(),
          imageKeys.filter((key) => !failingKeys.has(key)).toSorted()
        );

        const warnings = logLines.filter((line) =>
          line.includes("Failed to delete organization image from storage")
        );

        assert.lengthOf(warnings, 2);
      })
  );

  it.effect(
    "enqueues PurgeOrganization via removeAndEnqueue and re-enqueues unfinished purge slices",
    () =>
      Effect.gen(function* testAsyncPurgeLifecycle() {
        const now = yield* DateTime.now;
        const enqueued: QueueMessage[] = [];
        const deletedKeys: string[] = [];
        let sliceCall = 0;

        const orgB = OrganizationIdSchema.make(
          "org_01h455vb4pex5vsknk084sn02r"
        );

        const ports = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(CurrentUser, {
            email: "owner@example.com",
            id: USER_ID,
            ipAddress: Option.none(),
            signedInAt: now,
          }),
          Layer.succeed(Queue, {
            enqueue: (messages) =>
              Effect.sync(() => {
                enqueued.push(...messages);
              }),
          }),
          Layer.mock(Organizations, {
            listTombstonedOrganizationIds: (options) =>
              Effect.succeed(
                options?.after === undefined ? [ORG_ID, orgB] : []
              ),
            purgeTombstonedBatch: (organizationId) =>
              Effect.sync(() => {
                sliceCall += 1;

                return sliceCall === 1
                  ? {
                      done: false,
                      imageKeys: [
                        `organizations/${organizationId}/images/img_1`,
                      ],
                    }
                  : {
                      done: true,
                      imageKeys: [
                        `organizations/${organizationId}/images/img_2`,
                      ],
                    };
              }),
            removeAndEnqueue: (enqueuePurge) =>
              enqueuePurge.pipe(
                Effect.as({
                  imageKeys: [],
                  organizationName: "Acme",
                  ownerEmails: ["owner@example.com"],
                })
              ),
          }),
          Layer.succeed(SystemMailer, {
            send: () => Effect.void,
          }),
          Layer.succeed(Storage, {
            configured: true,
            delete: (key) =>
              Effect.sync(() => {
                deletedKeys.push(key);
              }),
            get: () => Effect.die("unused"),
            put: () => Effect.die("unused"),
          })
        );

        yield* deleteOrganization.pipe(Effect.provide(ports));
        assert.deepStrictEqual(enqueued, [
          new PurgeOrganization({ organizationId: ORG_ID }),
        ]);

        const firstSlice = yield* purgeTombstonedOrganization(ORG_ID).pipe(
          Effect.provide(ports)
        );

        assert.deepStrictEqual(firstSlice, {
          done: false,
          imageKeysDeleted: 1,
        });
        assert.deepStrictEqual(enqueued, [
          new PurgeOrganization({ organizationId: ORG_ID }),
          new PurgeOrganization({ organizationId: ORG_ID }),
        ]);

        const secondSlice = yield* purgeTombstonedOrganization(ORG_ID).pipe(
          Effect.provide(ports)
        );

        assert.deepStrictEqual(secondSlice, {
          done: true,
          imageKeysDeleted: 1,
        });
        assert.strictEqual(enqueued.length, 2);
        assert.deepStrictEqual(deletedKeys, [
          `organizations/${ORG_ID}/images/img_1`,
          `organizations/${ORG_ID}/images/img_2`,
        ]);

        const swept = yield* dispatchTombstonedOrganizationPurges.pipe(
          Effect.provide(ports)
        );

        assert.deepStrictEqual(swept, { organizationsDispatched: 2 });
        assert.deepStrictEqual(enqueued.slice(2), [
          new PurgeOrganization({ organizationId: ORG_ID }),
          new PurgeOrganization({ organizationId: orgB }),
        ]);
      })
  );
});

describe("createOrganization acquisition attribution", () => {
  const ATTRIBUTION: AcquisitionAttribution = {
    channel: "ai_search",
    landingPath: "/compare/klaviyo",
    referrerHost: "chatgpt.com",
    selfReportedSource: "ChatGPT",
    utmCampaign: null,
    utmMedium: null,
    utmSource: "chatgpt.com",
  };

  const CREATED_ORG = new Organization({
    brandKit: null,
    id: ORG_ID,
    grievanceOfficerContact: null,
    legalFooter: null,
    privacyNoticeUrl: null,
    name: "Acme",
    onboardingGoal: null,
    ownBillingAccount: true,
    requireTwoFactor: false,
    trackingPrivacyProfile: "standard",
    postalAddress: null,
    preferenceCenterShowBrandLogo: true,
    preferenceCenterShowFrequency: true,
    publicArchiveDescription: null,
    publicArchiveEnabled: false,
    publicArchiveSlug: null,
    publicArchiveTitle: null,
    publicPagesDomain: null,
    publicPagesDomainLastCheck: null,
    publicPagesDomainVerifiedAt: null,
    recipientLocale: "en",
    role: "owner",
    snoozePresetsDays: [7, 30, 60],
    suspendedAt: null,
    suspendedReason: null,
    trackingDomain: null,
    trackingDomainLastCheck: null,
    trackingDomainVerifiedAt: null,
    transactionalBodyRetentionDays: 30,
  });

  const BILLING_ACCOUNT_ID = BillingAccountIdSchema.make(
    "bac_01h455vb4pex5vsknk084sn02q"
  );

  const makeBillingAccountRecord = (now: DateTime.Utc) => ({
    account: new BillingAccount({
      betaMonthlyLimit: null,
      billingInterval: "monthly",
      createdAt: now,
      deleteAfter: null,
      extraBurstBlocks: 0,
      extraOrganizations: 0,
      extraVolumeBlocks: 0,
      firstSendAt: null,
      graceEndsAt: null,
      hasProviderCustomer: false,
      hasProviderSubscription: false,
      highVolumeVerificationRequestedAt: null,
      highVolumeVerifiedAt: null,
      id: BILLING_ACCOUNT_ID,
      isBillingAccountOwner: true,
      monthlySendLimit: 10_000,
      organizationCount: 1,
      organizationLimit: 2,
      organizationReadOnly: false,
      ownerUserId: USER_ID,
      perOrganizationMonthlySendLimit: null,
      plan: "pro",
      provider: "creem",
      readOnlySince: null,
      status: "trialing",
      trialEndsAt: now,
      trialExtendedAt: null,
      updatedAt: now,
    }),
    ownerEmail: "owner@example.com",
    providerCustomerId: null,
    providerSubscriptionId: null,
    usage: new OrganizationBillingUsage({
      alert80SentAt: null,
      alert100SentAt: null,
      combinedAllowance: 10_000,
      combinedSentCount: 0,
      combinedSoftBufferLimit: 11_000,
      highVolumeVerificationRequestedAt: null,
      monthlyAllowance: 10_000,
      organizationBreakdown: null,
      periodEnd: now,
      periodStart: now,
      sentCount: 0,
      softBufferLimit: 11_000,
    }),
  });

  it.effect(
    "emits billing_account_attributed with non-null fields only on the first hosted organization",
    () =>
      Effect.gen(function* testHostedAttributionTelemetry() {
        const now = yield* DateTime.now;
        const captured: TelemetryCaptureInput[] = [];
        let listCount = 1;

        const ports = Layer.mergeAll(
          Layer.succeed(CurrentUser, {
            email: "owner@example.com",
            id: USER_ID,
            ipAddress: Option.none(),
            signedInAt: now,
          }),
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.mock(Organizations, {
            listFor: () =>
              Effect.succeed(
                Array.from({ length: listCount }, () => CREATED_ORG)
              ),
          }),
          Layer.mock(BillingAccounts, {
            createHostedOrganization: () => Effect.succeed(CREATED_ORG),
            forCurrentOrganization: () =>
              Effect.succeed(Option.some(makeBillingAccountRecord(now))),
          }),
          Layer.succeed(Telemetry, {
            capture: (input) =>
              Effect.sync(() => {
                captured.push(input);
              }),
            disabledByEnvironment: false,
            enabled: true,
            flush: Effect.void,
            notifyInstanceState: () => Effect.void,
          })
        );

        yield* createOrganization("Acme", null, {
          ...ATTRIBUTION,
          channel: "direct",
          utmCampaign: null,
          utmMedium: null,
        }).pipe(Effect.provide(ports));

        const firstAttr = captured.find(
          (entry) => entry.event === "billing_account_attributed"
        );

        assert.isDefined(firstAttr);
        assert.strictEqual(
          firstAttr?.dedupKey,
          `billing-attributed:${BILLING_ACCOUNT_ID}`
        );
        assert.strictEqual(firstAttr?.billingAccountId, BILLING_ACCOUNT_ID);
        assert.strictEqual(firstAttr?.organizationId, ORG_ID);
        assert.strictEqual(firstAttr?.userId, USER_ID);
        assert.deepStrictEqual(firstAttr?.properties, {
          channel: "ai_search",
          landing_path: "/compare/klaviyo",
          referrer_host: "chatgpt.com",
          self_reported_source: "ChatGPT",
          utm_source: "chatgpt.com",
        });

        captured.length = 0;
        listCount = 2;

        yield* createOrganization("Acme 2", null, ATTRIBUTION).pipe(
          Effect.provide(ports)
        );

        assert.isUndefined(
          captured.find((entry) => entry.event === "billing_account_attributed")
        );
      })
  );

  it.effect("ignores acquisitionAttribution in self-hosted mode", () =>
    Effect.gen(function* testSelfHostedIgnoresAttribution() {
      const now = yield* DateTime.now;
      let calledSelfHostedCreate = false;
      const captured: TelemetryCaptureInput[] = [];

      const ports = Layer.mergeAll(
        Layer.succeed(CurrentUser, {
          email: "owner@example.com",
          id: USER_ID,
          ipAddress: Option.none(),
          signedInAt: now,
        }),
        Layer.succeed(DeploymentMode, { hosted: false }),
        Layer.mock(Organizations, {
          create: () =>
            Effect.sync(() => {
              calledSelfHostedCreate = true;

              return CREATED_ORG;
            }),
          listFor: () => Effect.succeed([CREATED_ORG]),
        }),
        Layer.mock(BillingAccounts, {}),
        Layer.succeed(Telemetry, {
          capture: (input) =>
            Effect.sync(() => {
              captured.push(input);
            }),
          disabledByEnvironment: false,
          enabled: true,
          flush: Effect.void,
          notifyInstanceState: () => Effect.void,
        })
      );

      yield* createOrganization("Acme", null, ATTRIBUTION).pipe(
        Effect.provide(ports)
      );

      assert.strictEqual(calledSelfHostedCreate, true);
      assert.isUndefined(
        captured.find((entry) => entry.event === "billing_account_attributed")
      );
    })
  );
});
