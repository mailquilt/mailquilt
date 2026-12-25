import { assert, describe, it } from "@effect/vitest";
import {
  BillingAccount,
  BillingAccountIdSchema,
  BillingPlanChangeNotAllowed,
  OrganizationBillingUsage,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { DeploymentMode, PublicUrl } from "../instance/instance-config.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { BillingProvider } from "./billing-provider.ts";
import type { UpdateSubscriptionRequest } from "./billing-provider.ts";
import {
  BillingAccounts,
  createBillingCheckout,
  createBillingPortal,
  extendOrganizationTrial,
  requestHighVolumeVerification,
  updateBillingPlan,
} from "./billing.ts";

const BILLING_ACCOUNT_ID = BillingAccountIdSchema.make(
  "bac_01jq8m4k9v2x7m3n5p8q1r2s3t"
);

const ORG_ID = OrganizationIdSchema.make("org_01jq8m4k9v2x7m3n5p8q1r2s3t");
const OWNER_ID = UserIdSchema.make("usr_01jq8m4k9v2x7m3n5p8q1r2s3t");
const CLIENT_ORG_OWNER_ID = UserIdSchema.make("usr_01jq8m4k9v2x7m3n5p8q1r2s3u");
const NOW = DateTime.makeUnsafe("2026-12-15T00:00:00.000Z");

const makeAccountRecord = (isBillingAccountOwner: boolean) => ({
  account: new BillingAccount({
    betaMonthlyLimit: null,
    billingInterval: "monthly",
    createdAt: NOW,
    deleteAfter: null,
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
    monthlySendLimit: 10_000_000,
    organizationCount: isBillingAccountOwner ? 2 : 1,
    organizationLimit: 5,
    ownerUserId: isBillingAccountOwner ? OWNER_ID : null,
    perOrganizationMonthlySendLimit: 1_000_000,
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

describe("billing use-case authorization and rollback", () => {
  it.effect(
    "refuses all five mutating billing use cases with InsufficientRole when caller is not the Billing Account owner",
    () =>
      Effect.gen(function* testNonOwnerMutationsRefused() {
        let providerCalls = 0;
        let repoMutations = 0;

        const deps = Layer.mergeAll(
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.succeed(PublicUrl, { origin: "https://app.mailquilt.example" }),
          Layer.succeed(CurrentUser, {
            email: "client-owner@example.com",
            id: CLIENT_ORG_OWNER_ID,
            ipAddress: Option.none(),
            sessionId: "sess_client",
            signedInAt: NOW,
          }),
          Layer.succeed(CurrentOrganization, {
            id: ORG_ID,
          }),
          Layer.mock(BillingProvider, {
            configured: true,
            createCheckoutSession: () => {
              providerCalls += 1;

              return Effect.die("unexpected checkout call");
            },
            createPortalSession: () => {
              providerCalls += 1;

              return Effect.die("unexpected portal call");
            },
            provider: "creem",
            updateSubscription: () => {
              providerCalls += 1;

              return Effect.die("unexpected update call");
            },
          }),
          Layer.mock(BillingAccounts, {
            extendTrial: () => {
              repoMutations += 1;

              return Effect.die("unexpected extendTrial call");
            },
            forCurrentOrganization: () =>
              Effect.succeed(Option.some(makeAccountRecord(false))),
            requestHighVolumeVerification: () => {
              repoMutations += 1;

              return Effect.die(
                "unexpected requestHighVolumeVerification call"
              );
            },
            updateSubscriptionPlan: () => {
              repoMutations += 1;

              return Effect.die("unexpected updateSubscriptionPlan call");
            },
          })
        );

        const errors = yield* Effect.all([
          createBillingCheckout({
            billingInterval: "monthly",
            plan: "agency",
          }).pipe(Effect.flip),
          createBillingPortal.pipe(Effect.flip),
          updateBillingPlan({
            billingInterval: "annual",
            extraOrganizations: 1,
            extraVolumeBlocks: 0,
            plan: "agency",
          }).pipe(Effect.flip),
          requestHighVolumeVerification.pipe(Effect.flip),
          extendOrganizationTrial.pipe(Effect.flip),
        ]).pipe(Effect.provide(deps));

        assert.strictEqual(errors.length, 5);

        for (const error of errors) {
          assert.strictEqual(error._tag, "InsufficientRole");
        }

        assert.strictEqual(providerCalls, 0);
        assert.strictEqual(repoMutations, 0);
      })
  );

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
            updateSubscriptionPlan: () =>
              Effect.fail(
                new BillingPlanChangeNotAllowed({
                  detail: "Concurrent org creation exceeded limit.",
                })
              ),
          })
        );

        const err = yield* updateBillingPlan({
          billingInterval: "annual",
          extraOrganizations: 2,
          extraVolumeBlocks: 0,
          plan: "agency",
        }).pipe(Effect.flip, Effect.provide(deps));

        assert.strictEqual(err._tag, "BillingPlanChangeNotAllowed");
        assert.strictEqual(providerCalls.length, 2);
        assert.strictEqual(providerCalls[0]?.billingInterval, "annual");
        assert.strictEqual(providerCalls[0]?.extraOrganizations, 2);
        assert.strictEqual(providerCalls[1]?.billingInterval, "monthly");
        assert.strictEqual(providerCalls[1]?.extraOrganizations, 0);
      })
  );
});
