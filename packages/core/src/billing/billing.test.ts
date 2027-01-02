import { assert, describe, it } from "@effect/vitest";
import {
  BillingAccount,
  BillingAccountIdSchema,
  BillingPlanChangeNotAllowed,
  OrganizationBillingUsage,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Duration, Effect, Layer, Option } from "effect";
import { TestClock } from "effect/testing";

import { CurrentUser } from "../account/current-user.ts";
import { DeploymentMode, PublicUrl } from "../instance/instance-config.ts";
import { SystemMailer } from "../instance/system-mailer.ts";
import { SignupPageCache } from "../lists/signup-page-cache.ts";
import { Telemetry } from "../observability/telemetry-port.ts";
import type { TelemetryCaptureInput } from "../observability/telemetry-port.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { makeRateLimiterMemoryLive } from "../security/rate-limiter.ts";
import { BillingProvider } from "./billing-provider.ts";
import type { UpdateSubscriptionRequest } from "./billing-provider.ts";
import {
  BILLING_CONCURRENT_UPDATE_DETAIL,
  BILLING_WEBHOOK_MAX_AGE_DAYS,
  BILLING_WEBHOOK_MAX_FUTURE_SKEW_MINUTES,
  BillingAccounts,
  createBillingCheckout,
  createBillingPortal,
  extendOrganizationTrial,
  getBillingAccountOrganizationsHealth,
  getOrganizationBilling,
  receiveBillingWebhook,
  recordHostedAcceptedSends,
  requestHighVolumeVerification,
  setOrganizationSendQuota,
  submitBillingFeedback,
  updateBillingPlan,
} from "./billing.ts";

const BILLING_ACCOUNT_ID = BillingAccountIdSchema.make(
  "bac_01jq8m4k9v2x7m3n5p8q1r2s3t"
);

const ORG_ID = OrganizationIdSchema.make("org_01jq8m4k9v2x7m3n5p8q1r2s3t");
const OWNER_ID = UserIdSchema.make("usr_01jq8m4k9v2x7m3n5p8q1r2s3t");
const CLIENT_OWNER_ID = UserIdSchema.make("usr_01jq8m4k9v2x7m3n5p8q1r2s3u");
const NOW = DateTime.makeUnsafe("2026-12-15T00:00:00.000Z");

const makeAccountRecord = (isBillingAccountOwner: boolean) => ({
  account: new BillingAccount({
    betaMonthlyLimit: null,
    billingInterval: "monthly",
    createdAt: NOW,
    deleteAfter: null,
    extraBurstBlocks: 0,
    extraOrganizations: 0,
    extraVolumeBlocks: 0,
    firstSendAt: null,
    graceEndsAt: null,
    hasProviderCustomer: true,
    hasProviderSubscription: true,
    highVolumeVerificationRequestedAt: null,
    highVolumeVerifiedAt: NOW,
    id: BILLING_ACCOUNT_ID,
    isBillingAccountOwner,
    monthlySendLimit: 5_000_000,
    organizationCount: isBillingAccountOwner ? 2 : 1,
    organizationLimit: 5,
    organizationReadOnly: false,
    ownerUserId: isBillingAccountOwner ? OWNER_ID : null,
    perOrganizationMonthlySendLimit: null,
    plan: "agency",
    provider: "creem",
    readOnlySince: null,
    status: "active",
    trialEndsAt: null,
    trialExtendedAt: null,
    updatedAt: NOW,
  }),
  ownerEmail: isBillingAccountOwner ? "agency-owner@example.com" : null,
  providerCustomerId: "cust_1",
  providerSubscriptionId: "sub_1",
  usage: new OrganizationBillingUsage({
    alert80SentAt: null,
    alert100SentAt: null,
    combinedAllowance: isBillingAccountOwner ? 10_000_000 : null,
    combinedSentCount: isBillingAccountOwner ? 1000 : null,
    combinedSoftBufferLimit: isBillingAccountOwner ? 11_000_000 : null,
    highVolumeVerificationRequestedAt: null,
    monthlyAllowance: 1_000_000,
    organizationBreakdown: null,
    periodEnd: DateTime.makeUnsafe("2027-01-01T00:00:00.000Z"),
    periodStart: DateTime.makeUnsafe("2026-12-01T00:00:00.000Z"),
    sentCount: 100,
    softBufferLimit: 1_100_000,
  }),
});

describe("billing use-case rollback and guards", () => {
  it.effect(
    "reverts the remote provider subscription when local updateSubscriptionPlan validation fails",
    () =>
      Effect.gen(function* testCompensatingRollback() {
        const providerCalls: UpdateSubscriptionRequest[] = [];

        const deps = Layer.mergeAll(
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.succeed(PublicUrl, { origin: "https://app.mailquilt.example" }),
          Layer.succeed(CurrentUser, {
            email: "agency-owner@example.com",
            id: OWNER_ID,
            ipAddress: Option.none(),
            sessionId: "sess_owner",
            signedInAt: NOW,
          }),
          Layer.succeed(CurrentOrganization, {
            id: ORG_ID,
          }),
          Layer.mock(BillingProvider, {
            configured: true,
            provider: "creem",
            updateSubscription: (input) => {
              providerCalls.push(input);

              return Effect.void;
            },
          }),
          Layer.mock(BillingAccounts, {
            forCurrentOrganization: () =>
              Effect.succeed(Option.some(makeAccountRecord(true))),
            updateSubscriptionPlan: (input) => {
              assert.strictEqual(
                input.expectedUpdatedAt === undefined
                  ? undefined
                  : DateTime.toEpochMillis(input.expectedUpdatedAt),
                DateTime.toEpochMillis(NOW)
              );
              assert.deepStrictEqual(input.expectedPlanState, {
                billingInterval: "monthly",
                extraBurstBlocks: 0,
                extraOrganizations: 0,
                extraVolumeBlocks: 0,
                plan: "agency",
                providerSubscriptionId: "sub_1",
                status: "active",
              });

              return Effect.fail(
                new BillingPlanChangeNotAllowed({
                  detail: "Concurrent org creation exceeded limit.",
                })
              );
            },
          })
        );

        const err = yield* updateBillingPlan({
          billingInterval: "annual",
          extraBurstBlocks: 2,
          extraOrganizations: 2,
          extraVolumeBlocks: 0,
          plan: "agency",
        }).pipe(Effect.flip, Effect.provide(deps));

        assert.strictEqual(err._tag, "BillingPlanChangeNotAllowed");
        assert.strictEqual(providerCalls.length, 2);
        assert.strictEqual(providerCalls[0]?.billingInterval, "annual");
        assert.strictEqual(providerCalls[0]?.extraBurstBlocks, 2);
        assert.strictEqual(providerCalls[0]?.extraOrganizations, 2);
        assert.strictEqual(providerCalls[1]?.billingInterval, "monthly");
        assert.strictEqual(providerCalls[1]?.extraBurstBlocks, 0);
        assert.strictEqual(providerCalls[1]?.extraOrganizations, 0);
      })
  );

  it.effect(
    "rejects stale and future-dated billing webhooks before calling applyWebhookEvent and accepts boundary-fresh events",
    () =>
      Effect.gen(function* testWebhookFreshnessWindow() {
        yield* TestClock.setTime(DateTime.toEpochMillis(NOW));

        let applyCalls = 0;

        const runWithOccurredAt = (occurredAt: DateTime.Utc) =>
          receiveBillingWebhook("{}", "test-sig-aaaa").pipe(
            Effect.provide(
              Layer.mergeAll(
                Layer.succeed(DeploymentMode, { hosted: true }),
                Layer.mock(SystemMailer, {
                  send: () => Effect.void,
                }),
                Layer.mock(BillingProvider, {
                  configured: true,
                  parseWebhookEvent: () =>
                    Effect.succeed({
                      _tag: "subscription_canceled" as const,
                      billingAccountId: BILLING_ACCOUNT_ID,
                      eventId: "evt_freshness_1",
                      occurredAt,
                      provider: "creem" as const,
                      providerCustomerId: "cust_1",
                      providerSubscriptionId: "sub_1",
                    }),
                  provider: "creem",
                  verifyWebhookSignature: () => Effect.void,
                }),
                Layer.mock(BillingAccounts, {
                  applyWebhookEvent: () => {
                    applyCalls += 1;

                    return Effect.succeed({
                      notification: null,
                      status: "processed" as const,
                    });
                  },
                })
              )
            )
          );

        const tooOld = DateTime.subtractDuration(
          NOW,
          Duration.sum(
            Duration.days(BILLING_WEBHOOK_MAX_AGE_DAYS),
            Duration.seconds(1)
          )
        );

        const tooFarInFuture = DateTime.addDuration(
          NOW,
          Duration.sum(
            Duration.minutes(BILLING_WEBHOOK_MAX_FUTURE_SKEW_MINUTES),
            Duration.seconds(1)
          )
        );

        const staleError = yield* runWithOccurredAt(tooOld).pipe(Effect.flip);
        assert.strictEqual(staleError._tag, "InvalidBillingWebhookPayload");

        const futureError = yield* runWithOccurredAt(tooFarInFuture).pipe(
          Effect.flip
        );

        assert.strictEqual(futureError._tag, "InvalidBillingWebhookPayload");
        assert.strictEqual(applyCalls, 0);

        const boundaryOld = DateTime.subtractDuration(
          NOW,
          Duration.subtract(
            Duration.days(BILLING_WEBHOOK_MAX_AGE_DAYS),
            Duration.seconds(1)
          )
        );

        const boundaryFuture = DateTime.addDuration(
          NOW,
          Duration.subtract(
            Duration.minutes(BILLING_WEBHOOK_MAX_FUTURE_SKEW_MINUTES),
            Duration.seconds(1)
          )
        );

        const oldOk = yield* runWithOccurredAt(boundaryOld);
        const futureOk = yield* runWithOccurredAt(boundaryFuture);

        assert.strictEqual(oldOk, "processed");
        assert.strictEqual(futureOk, "processed");
        assert.strictEqual(applyCalls, 2);
      })
  );

  it.effect(
    "refuses createBillingCheckout when the Billing Account already has an active or past_due live subscription",
    () =>
      Effect.gen(function* testDuplicateCheckoutGuard() {
        let checkoutCalls = 0;

        const recordCheckoutCall = () => {
          checkoutCalls += 1;

          return Effect.die("unexpected checkout call");
        };

        for (const status of ["active", "past_due"] as const) {
          const base = makeAccountRecord(true);

          const record = {
            ...base,
            account: new BillingAccount({
              ...base.account,
              status,
            }),
          };

          const deps = Layer.mergeAll(
            Layer.succeed(DeploymentMode, { hosted: true }),
            Layer.succeed(PublicUrl, {
              origin: "https://app.mailquilt.example",
            }),
            Layer.succeed(CurrentUser, {
              email: "agency-owner@example.com",
              id: OWNER_ID,
              ipAddress: Option.none(),
              sessionId: "sess_owner",
              signedInAt: NOW,
            }),
            Layer.succeed(CurrentOrganization, { id: ORG_ID }),
            Layer.mock(BillingProvider, {
              configured: true,
              createCheckoutSession: recordCheckoutCall,
              provider: "creem",
            }),
            Layer.mock(BillingAccounts, {
              forCurrentOrganization: () => Effect.succeed(Option.some(record)),
            })
          );

          const err = yield* createBillingCheckout({
            billingInterval: "monthly",
            plan: "agency",
          }).pipe(Effect.flip, Effect.provide(deps));

          assert.strictEqual(err._tag, "BillingPlanChangeNotAllowed");
        }

        assert.strictEqual(checkoutCalls, 0);
      })
  );

  it.effect(
    "does not revert remote subscription when updateSubscriptionPlan detects a concurrent update (S42-3)",
    () =>
      Effect.gen(function* testNoRevertOnConcurrentUpdate() {
        const providerUpdates: string[] = [];
        const base = makeAccountRecord(true);

        const deps = Layer.mergeAll(
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.succeed(CurrentUser, {
            email: "agency-owner@example.com",
            id: OWNER_ID,
            ipAddress: Option.none(),
            sessionId: "sess_owner",
            signedInAt: NOW,
          }),
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(BillingProvider, {
            configured: true,
            provider: "creem",
            updateSubscription: (input) => {
              providerUpdates.push(input.plan);

              return Effect.void;
            },
          }),
          Layer.mock(BillingAccounts, {
            forCurrentOrganization: () => Effect.succeed(Option.some(base)),
            updateSubscriptionPlan: () =>
              Effect.fail(
                new BillingPlanChangeNotAllowed({
                  detail: BILLING_CONCURRENT_UPDATE_DETAIL,
                })
              ),
          })
        );

        const err = yield* updateBillingPlan({
          billingInterval: "monthly",
          extraBurstBlocks: 0,
          extraOrganizations: 0,
          extraVolumeBlocks: 0,
          plan: "scale",
        }).pipe(Effect.flip, Effect.provide(deps));

        assert.strictEqual(err._tag, "BillingPlanChangeNotAllowed");
        assert.deepStrictEqual(providerUpdates, ["scale"]);
      })
  );

  it.effect(
    "rejects stale expectedUpdatedAt on updateBillingPlan with BillingPlanChangeNotAllowed before calling the provider",
    () =>
      Effect.gen(function* testStaleExpectedUpdatedAt() {
        const providerUpdates: string[] = [];
        let dbUpdates = 0;

        const base = makeAccountRecord(true);

        const deps = Layer.mergeAll(
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.succeed(CurrentUser, {
            email: "agency-owner@example.com",
            id: OWNER_ID,
            ipAddress: Option.none(),
            sessionId: "sess_owner",
            signedInAt: NOW,
          }),
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(BillingProvider, {
            configured: true,
            provider: "creem",
            updateSubscription: (input) => {
              providerUpdates.push(input.plan);

              return Effect.void;
            },
          }),
          Layer.mock(BillingAccounts, {
            forCurrentOrganization: () => Effect.succeed(Option.some(base)),
            updateSubscriptionPlan: () => {
              dbUpdates += 1;

              return Effect.succeed(base.account);
            },
          })
        );

        const staleTimestamp = DateTime.subtractDuration(
          base.account.updatedAt,
          Duration.minutes(5)
        );

        const err = yield* updateBillingPlan({
          billingInterval: "monthly",
          expectedUpdatedAt: staleTimestamp,
          extraBurstBlocks: 0,
          extraOrganizations: 2,
          extraVolumeBlocks: 0,
          plan: "agency",
        }).pipe(Effect.flip, Effect.provide(deps));

        assert.strictEqual(err._tag, "BillingPlanChangeNotAllowed");

        if (err._tag === "BillingPlanChangeNotAllowed") {
          assert.strictEqual(err.detail, BILLING_CONCURRENT_UPDATE_DETAIL);
        }

        assert.deepStrictEqual(providerUpdates, []);
        assert.strictEqual(dbUpdates, 0);
      })
  );

  it.effect(
    "gates getBillingAccountOrganizationsHealth and setOrganizationSendQuota to hosted Billing Account owners",
    () =>
      Effect.gen(function* testHealthAndQuotaGates() {
        const selfHostedDeps = Layer.mergeAll(
          Layer.succeed(DeploymentMode, { hosted: false }),
          Layer.succeed(CurrentUser, {
            email: "owner@example.com",
            id: OWNER_ID,
            ipAddress: Option.none(),
            sessionId: "sess_owner",
            signedInAt: NOW,
          }),
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(BillingAccounts, {})
        );

        const selfHostedHealthErr =
          yield* getBillingAccountOrganizationsHealth.pipe(
            Effect.flip,
            Effect.provide(selfHostedDeps)
          );

        const selfHostedQuotaErr = yield* setOrganizationSendQuota(ORG_ID, {
          monthlyHardSendQuota: 50_000,
          monthlySoftSendQuota: 40_000,
        }).pipe(Effect.flip, Effect.provide(selfHostedDeps));

        assert.strictEqual(selfHostedHealthErr._tag, "BillingNotConfigured");
        assert.strictEqual(selfHostedQuotaErr._tag, "BillingNotConfigured");

        const nonOwnerDeps = Layer.mergeAll(
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.succeed(CurrentUser, {
            email: "client-owner@example.com",
            id: CLIENT_OWNER_ID,
            ipAddress: Option.none(),
            sessionId: "sess_client",
            signedInAt: NOW,
          }),
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(BillingAccounts, {
            forCurrentOrganization: () =>
              Effect.succeed(Option.some(makeAccountRecord(false))),
          })
        );

        const nonOwnerHealthErr =
          yield* getBillingAccountOrganizationsHealth.pipe(
            Effect.flip,
            Effect.provide(nonOwnerDeps)
          );

        const nonOwnerQuotaErr = yield* setOrganizationSendQuota(ORG_ID, {
          monthlyHardSendQuota: 50_000,
          monthlySoftSendQuota: 40_000,
        }).pipe(Effect.flip, Effect.provide(nonOwnerDeps));

        assert.strictEqual(nonOwnerHealthErr._tag, "InsufficientRole");
        assert.strictEqual(nonOwnerQuotaErr._tag, "InsufficientRole");

        const crossAccountDeps = Layer.mergeAll(
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.succeed(CurrentUser, {
            email: "owner@example.com",
            id: OWNER_ID,
            ipAddress: Option.none(),
            sessionId: "sess_owner",
            signedInAt: NOW,
          }),
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(BillingAccounts, {
            forCurrentOrganization: () =>
              Effect.succeed(Option.some(makeAccountRecord(true))),
            setOrganizationSendQuota: () => Effect.succeed(Option.none()),
          })
        );

        const crossAccountErr = yield* setOrganizationSendQuota(ORG_ID, {
          monthlyHardSendQuota: 50_000,
          monthlySoftSendQuota: 40_000,
        }).pipe(Effect.flip, Effect.provide(crossAccountDeps));

        assert.strictEqual(crossAccountErr._tag, "OrganizationNotFound");
      })
  );

  it.effect(
    "dispatches soft-quota alert email via SystemMailer when recordHostedAcceptedSends claims an org_soft_quota alert",
    () =>
      Effect.gen(function* testSoftQuotaAlertDispatch() {
        const sentEmails: { readonly subject: string; readonly to: string }[] =
          [];

        const deps = Layer.mergeAll(
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(BillingAccounts, {
            recordAcceptedSends: () =>
              Effect.succeed(
                Option.some({
                  allowance: 36_000,
                  organizationName: "Harborlight Roasters",
                  orgSoftQuotaAlert: {
                    hardSendQuota: 45_000,
                    organizationName: "Harborlight Roasters",
                    ownerEmails: ["agency-owner@example.com"],
                    sentCount: 36_050,
                    softSendQuota: 36_000,
                  },
                  ownerEmails: ["agency-owner@example.com"],
                  plan: "agency",
                  scope: "organization",
                  sentCount: 36_050,
                  softBufferLimit: 45_000,
                  status: "active",
                  threshold: "org_soft_quota",
                })
              ),
          }),
          Layer.succeed(SystemMailer, {
            send: (message) => {
              sentEmails.push({ subject: message.subject, to: message.to });

              return Effect.void;
            },
          })
        );

        yield* recordHostedAcceptedSends(50).pipe(Effect.provide(deps));

        assert.deepStrictEqual(sentEmails, [
          {
            subject:
              "Harborlight Roasters reached its monthly soft send alert threshold",
            to: "agency-owner@example.com",
          },
        ]);
      })
  );

  it.effect(
    "clears SignupPageCache after updateBillingPlan persists a subscription update (S18-5)",
    () =>
      Effect.gen(function* testUpdateBillingPlanClearsSignupCache() {
        let clearCalls = 0;
        const base = makeAccountRecord(true);

        const deps = Layer.mergeAll(
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.succeed(CurrentUser, {
            email: "agency-owner@example.com",
            id: OWNER_ID,
            ipAddress: Option.none(),
            sessionId: "sess_owner",
            signedInAt: NOW,
          }),
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(SignupPageCache, {
            clear: () => {
              clearCalls += 1;
            },
            getOrLoad: (_slug, load) => load(),
            invalidateOrganization: () => {},
            invalidateSlug: () => {},
          }),
          Layer.mock(BillingProvider, {
            configured: true,
            provider: "creem",
            updateSubscription: () => Effect.void,
          }),
          Layer.mock(BillingAccounts, {
            forCurrentOrganization: () => Effect.succeed(Option.some(base)),
            updateSubscriptionPlan: () => Effect.succeed(base.account),
          })
        );

        yield* updateBillingPlan({
          billingInterval: "monthly",
          extraBurstBlocks: 0,
          extraOrganizations: 1,
          extraVolumeBlocks: 0,
          plan: "agency",
        }).pipe(Effect.provide(deps));

        assert.strictEqual(clearCalls, 1);
      })
  );

  it.effect(
    "passes verified billingAccountId and ownerUserId into requestHighVolumeVerification and extendTrial (F2-5)",
    () =>
      Effect.gen(function* testVerifiedAccountPassedToMutations() {
        const base = makeAccountRecord(true);

        const hvInputs: { billingAccountId: string; ownerUserId: string }[] =
          [];

        const extendInputs: {
          billingAccountId: string;
          ownerUserId: string;
        }[] = [];

        const deps = Layer.mergeAll(
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.succeed(CurrentUser, {
            email: "agency-owner@example.com",
            id: OWNER_ID,
            ipAddress: Option.none(),
            sessionId: "sess_owner",
            signedInAt: NOW,
          }),
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(BillingProvider, {
            configured: true,
            provider: "creem",
          }),
          Layer.mock(BillingAccounts, {
            extendTrial: (input) => {
              extendInputs.push({
                billingAccountId: input.billingAccountId,
                ownerUserId: input.ownerUserId,
              });

              return Effect.succeed(Option.some(base.account));
            },
            forCurrentOrganization: () => Effect.succeed(Option.some(base)),
            requestHighVolumeVerification: (input) => {
              hvInputs.push({
                billingAccountId: input.billingAccountId,
                ownerUserId: input.ownerUserId,
              });

              return Effect.succeed(true);
            },
          })
        );

        yield* requestHighVolumeVerification.pipe(Effect.provide(deps));
        yield* extendOrganizationTrial.pipe(Effect.provide(deps));

        assert.deepStrictEqual(hvInputs, [
          { billingAccountId: BILLING_ACCOUNT_ID, ownerUserId: OWNER_ID },
        ]);
        assert.deepStrictEqual(extendInputs, [
          { billingAccountId: BILLING_ACCOUNT_ID, ownerUserId: OWNER_ID },
        ]);
      })
  );

  it.effect(
    "gates submitBillingFeedback to hosted Billing Account owners, emits telemetry, and rate-limits after 10 submissions per hour",
    () =>
      Effect.gen(function* testSubmitBillingFeedback() {
        const selfHostedErr = yield* submitBillingFeedback({
          context: "trial_expired",
          reasonCode: "pricing",
        }).pipe(
          Effect.flip,
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(DeploymentMode, { hosted: false }),
              Layer.succeed(CurrentUser, {
                email: "owner@example.com",
                id: OWNER_ID,
                ipAddress: Option.none(),
                sessionId: "sess_owner",
                signedInAt: NOW,
              }),
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              Layer.mock(BillingAccounts, {}),
              makeRateLimiterMemoryLive()
            )
          )
        );

        assert.strictEqual(selfHostedErr._tag, "BillingNotConfigured");

        const nonOwnerErr = yield* submitBillingFeedback({
          context: "pre_cancel",
          reasonCode: "volume_paused",
        }).pipe(
          Effect.flip,
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(DeploymentMode, { hosted: true }),
              Layer.succeed(CurrentUser, {
                email: "client@example.com",
                id: CLIENT_OWNER_ID,
                ipAddress: Option.none(),
                sessionId: "sess_client",
                signedInAt: NOW,
              }),
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              Layer.mock(BillingAccounts, {
                forCurrentOrganization: () =>
                  Effect.succeed(Option.some(makeAccountRecord(false))),
              }),
              makeRateLimiterMemoryLive()
            )
          )
        );

        assert.strictEqual(nonOwnerErr._tag, "InsufficientRole");

        const captured: TelemetryCaptureInput[] = [];

        const ownerDeps = Layer.mergeAll(
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.succeed(CurrentUser, {
            email: "agency-owner@example.com",
            id: OWNER_ID,
            ipAddress: Option.none(),
            sessionId: "sess_owner",
            signedInAt: NOW,
          }),
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(BillingAccounts, {
            forCurrentOrganization: () =>
              Effect.succeed(Option.some(makeAccountRecord(true))),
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
          }),
          makeRateLimiterMemoryLive()
        );

        yield* Effect.gen(function* submitEleven() {
          for (let i = 0; i < 10; i += 1) {
            yield* submitBillingFeedback({
              context: "trial_expired",
              note: i === 0 ? "  Needs webhook docs  " : "   ",
              reasonCode: "provider_dns_friction",
            });
          }

          const limited = yield* submitBillingFeedback({
            context: "trial_expired",
            reasonCode: "pricing",
          }).pipe(Effect.flip);

          assert.strictEqual(limited._tag, "RateLimited");
        }).pipe(Effect.provide(ownerDeps));

        assert.strictEqual(captured.length, 10);
        assert.deepStrictEqual(captured[0], {
          billingAccountId: BILLING_ACCOUNT_ID,
          event: "billing_feedback_submitted",
          organizationId: ORG_ID,
          properties: {
            context: "trial_expired",
            note: "Needs webhook docs",
            reason_code: "provider_dns_friction",
          },
          userId: OWNER_ID,
        });
        assert.deepStrictEqual(captured[1]?.properties, {
          context: "trial_expired",
          reason_code: "provider_dns_friction",
        });
      })
  );

  it.effect(
    "blocks an unenrolled Billing Account owner from pivoting through a non-2FA sibling Organization across all hosted billing operations when any sibling enforces 2FA",
    () =>
      Effect.gen(function* testHostedBillingTwoFactorEnforcement() {
        const enforcingOrgId = OrganizationIdSchema.make(
          "org_01jq8m4k9v2x7m3n5p8q1r2s3z"
        );

        const recordWithEnforcingSibling = {
          ...makeAccountRecord(true),
          twoFactorEnforcingOrganization: {
            id: enforcingOrgId,
            name: "Protected Client Org",
          },
        };

        let quotaCalls = 0;
        let healthCalls = 0;
        let portalCalls = 0;
        let checkoutCalls = 0;
        let updatePlanCalls = 0;
        let extendTrialCalls = 0;
        let highVolumeCalls = 0;

        const makeDeps = (twoFactorEnabled: boolean) =>
          Layer.mergeAll(
            Layer.succeed(DeploymentMode, { hosted: true }),
            Layer.succeed(PublicUrl, {
              origin: "https://app.mailquilt.example",
            }),
            Layer.succeed(CurrentUser, {
              email: "agency-owner@example.com",
              id: OWNER_ID,
              ipAddress: Option.none(),
              sessionId: "sess_owner",
              signedInAt: NOW,
              twoFactorEnabled,
            }),
            Layer.succeed(CurrentOrganization, { id: ORG_ID }),
            Layer.mock(BillingProvider, {
              configured: true,
              createCheckoutSession: () => {
                checkoutCalls += 1;

                return Effect.succeed({
                  checkoutUrl: "https://checkout.example/session",
                });
              },
              createPortalSession: () => {
                portalCalls += 1;

                return Effect.succeed({
                  portalUrl: "https://portal.example/session",
                });
              },
              provider: "creem",
              updateSubscription: () => {
                updatePlanCalls += 1;

                return Effect.void;
              },
            }),
            Layer.mock(BillingAccounts, {
              extendTrial: () => {
                extendTrialCalls += 1;

                return Effect.succeed(
                  Option.some(recordWithEnforcingSibling.account)
                );
              },
              forCurrentOrganization: () =>
                Effect.succeed(Option.some(recordWithEnforcingSibling)),
              organizationsHealthForCurrentBillingAccount: () => {
                healthCalls += 1;

                return Effect.succeed(Option.none());
              },
              requestHighVolumeVerification: () => {
                highVolumeCalls += 1;

                return Effect.succeed(true);
              },
              setOrganizationSendQuota: () => {
                quotaCalls += 1;

                return Effect.succeed(
                  Option.some({
                    monthlyHardSendQuota: 1000,
                    monthlySoftSendQuota: 800,
                    organizationId: enforcingOrgId,
                    orgSoftQuotaAlertSentAt: null,
                  })
                );
              },
              updateSubscriptionPlan: () =>
                Effect.succeed(recordWithEnforcingSibling.account),
            }),
            Layer.succeed(Telemetry, {
              capture: () => Effect.void,
              disabledByEnvironment: true,
              enabled: false,
              flush: Effect.void,
              notifyInstanceState: () => Effect.void,
            }),
            makeRateLimiterMemoryLive()
          );

        const unenrolledDeps = makeDeps(false);

        const errors = yield* Effect.all([
          getOrganizationBilling.pipe(Effect.flip),
          getBillingAccountOrganizationsHealth.pipe(Effect.flip),
          setOrganizationSendQuota(enforcingOrgId, {
            monthlyHardSendQuota: 1000,
            monthlySoftSendQuota: 800,
          }).pipe(Effect.flip),
          createBillingPortal.pipe(Effect.flip),
          createBillingCheckout({
            billingInterval: "monthly",
            plan: "agency",
          }).pipe(Effect.flip),
          updateBillingPlan({
            billingInterval: "annual",
            extraBurstBlocks: 0,
            extraOrganizations: 0,
            extraVolumeBlocks: 0,
            plan: "agency",
          }).pipe(Effect.flip),
          extendOrganizationTrial.pipe(Effect.flip),
          requestHighVolumeVerification.pipe(Effect.flip),
          submitBillingFeedback({
            context: "trial_expired",
            reasonCode: "pricing",
          }).pipe(Effect.flip),
        ]).pipe(Effect.provide(unenrolledDeps));

        assert.strictEqual(errors.length, 9);

        for (const error of errors) {
          assert.strictEqual(error._tag, "OrganizationTwoFactorRequired");

          if (error._tag === "OrganizationTwoFactorRequired") {
            assert.strictEqual(error.organizationId, enforcingOrgId);
            assert.strictEqual(error.organizationName, "Protected Client Org");
          }
        }

        assert.strictEqual(quotaCalls, 0);
        assert.strictEqual(healthCalls, 0);
        assert.strictEqual(portalCalls, 0);
        assert.strictEqual(checkoutCalls, 0);
        assert.strictEqual(updatePlanCalls, 0);
        assert.strictEqual(extendTrialCalls, 0);
        assert.strictEqual(highVolumeCalls, 0);

        const enrolledDeps = makeDeps(true);

        const billing = yield* getOrganizationBilling.pipe(
          Effect.provide(enrolledDeps)
        );

        assert.isNotNull(billing.billingAccount);

        const portal = yield* createBillingPortal.pipe(
          Effect.provide(enrolledDeps)
        );

        assert.strictEqual(portal.portalUrl, "https://portal.example/session");

        const quota = yield* setOrganizationSendQuota(enforcingOrgId, {
          monthlyHardSendQuota: 1000,
          monthlySoftSendQuota: 800,
        }).pipe(Effect.provide(enrolledDeps));

        assert.strictEqual(quota.monthlyHardSendQuota, 1000);
        assert.strictEqual(portalCalls, 1);
        assert.strictEqual(quotaCalls, 1);
      })
  );
});
