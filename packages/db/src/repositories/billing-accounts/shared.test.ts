import { assert, describe, it } from "@effect/vitest";
import { DateTime } from "effect";

import {
  betaUpdateFor,
  redactBillingAccountPayloadForNonOwner,
} from "./shared.ts";
import type { RawBillingAccountRow } from "./shared.ts";

const STAMP = DateTime.makeUnsafe("2026-04-01T00:00:00.000Z");
const NOW_DATE = new Date("2026-04-01T00:00:00.000Z");
const PAST_DATE = new Date("2026-03-01T00:00:00.000Z");
const FUTURE_DATE = new Date("2026-04-15T00:00:00.000Z");
const DELETE_AFTER_DATE = new Date("2026-05-01T00:00:00.000Z");

const makeRow = (overrides?: Partial<RawBillingAccountRow>) =>
  ({
    betaMonthlyLimit: null,
    billingInterval: "monthly",
    createdAt: PAST_DATE,
    deleteAfter: null,
    extraBurstBlocks: 0,
    extraOrganizations: 0,
    extraVolumeBlocks: 0,
    firstSendAt: null,
    graceEndsAt: null,
    highVolumeVerificationRequestedAt: null,
    highVolumeVerifiedAt: null,
    id: "bac_01h455vb4pex5vsknk084sn02q",
    lastWebhookOccurredAt: null,
    ownerUserId: "usr_owner_1",
    plan: "pro",
    provider: "creem",
    providerCustomerId: "cust_1",
    providerSubscriptionId: null,
    readOnlyLastReminderDay: null,
    readOnlySince: null,
    status: "trialing",
    trialEndsAt: FUTURE_DATE,
    trialExtendedAt: null,
    updatedAt: PAST_DATE,
    ...overrides,
  }) satisfies RawBillingAccountRow;

const makePayload = (
  overrides?: Partial<
    Parameters<typeof redactBillingAccountPayloadForNonOwner>[0]
  >
) => ({
  betaMonthlyLimit: null,
  extraBurstBlocks: 0,
  extraOrganizations: 0,
  extraVolumeBlocks: 0,
  firstSendAt: STAMP,
  highVolumeVerificationRequestedAt: STAMP,
  highVolumeVerifiedAt: STAMP,
  monthlySendLimit: 10_000_000,
  organizationCount: 1,
  organizationLimit: 3,
  ownerUserId: "usr_owner_1",
  perOrganizationMonthlySendLimit: null,
  plan: "scale" as const,
  status: "active" as const,
  ...overrides,
});

describe(redactBillingAccountPayloadForNonOwner, () => {
  it("returns the payload unchanged for the billing account owner", () => {
    const payload = makePayload({
      extraBurstBlocks: 2,
      extraOrganizations: 2,
      extraVolumeBlocks: 1,
      monthlySendLimit: 17_000_000,
      organizationCount: 4,
      organizationLimit: 7,
      perOrganizationMonthlySendLimit: null,
      plan: "agency",
    });

    assert.strictEqual(
      redactBillingAccountPayloadForNonOwner(payload, true),
      payload
    );
  });

  it("preserves extraVolumeBlocks and monthlySendLimit on single-org Scale accounts for non-owners", () => {
    const payload = makePayload({
      extraVolumeBlocks: 1,
      monthlySendLimit: 20_000_000,
      organizationCount: 1,
      organizationLimit: 3,
      perOrganizationMonthlySendLimit: null,
      plan: "scale",
      status: "active",
    });

    const redacted = redactBillingAccountPayloadForNonOwner(payload, false);

    assert.strictEqual(redacted.extraVolumeBlocks, 1);
    assert.strictEqual(redacted.monthlySendLimit, 20_000_000);
    assert.strictEqual(redacted.extraOrganizations, 0);
    assert.strictEqual(redacted.organizationCount, 1);
    assert.strictEqual(redacted.organizationLimit, 1);
    assert.isNull(redacted.ownerUserId);
    assert.isNull(redacted.firstSendAt);
    assert.isNull(redacted.highVolumeVerificationRequestedAt);
    assert.isNull(redacted.highVolumeVerifiedAt);
  });

  it("preserves extraBurstBlocks and monthlySendLimit on single-org Pro accounts for non-owners", () => {
    const payload = makePayload({
      extraBurstBlocks: 2,
      monthlySendLimit: 3_000_000,
      organizationCount: 1,
      organizationLimit: 2,
      perOrganizationMonthlySendLimit: null,
      plan: "pro",
      status: "active",
    });

    const redacted = redactBillingAccountPayloadForNonOwner(payload, false);

    assert.strictEqual(redacted.extraBurstBlocks, 2);
    assert.strictEqual(redacted.monthlySendLimit, 3_000_000);
  });

  it("redacts add-ons on multi-org Scale accounts for non-owners", () => {
    const payload = makePayload({
      extraVolumeBlocks: 1,
      monthlySendLimit: 20_000_000,
      organizationCount: 2,
      organizationLimit: 3,
      perOrganizationMonthlySendLimit: null,
      plan: "scale",
      status: "active",
    });

    const redacted = redactBillingAccountPayloadForNonOwner(payload, false);

    assert.strictEqual(redacted.extraVolumeBlocks, 0);
    assert.strictEqual(redacted.monthlySendLimit, 10_000_000);
    assert.strictEqual(redacted.extraOrganizations, 0);
    assert.strictEqual(redacted.organizationCount, 1);
    assert.strictEqual(redacted.organizationLimit, 1);
    assert.isNull(redacted.ownerUserId);
    assert.isNull(redacted.firstSendAt);
    assert.isNull(redacted.highVolumeVerificationRequestedAt);
    assert.isNull(redacted.highVolumeVerifiedAt);
  });

  it("redacts add-ons and caps monthlySendLimit to base Agency pool for non-owners", () => {
    const payload = makePayload({
      extraBurstBlocks: 2,
      extraOrganizations: 3,
      extraVolumeBlocks: 2,
      monthlySendLimit: 27_000_000,
      organizationCount: 1,
      organizationLimit: 8,
      perOrganizationMonthlySendLimit: null,
      plan: "agency",
      status: "active",
    });

    const redacted = redactBillingAccountPayloadForNonOwner(payload, false);

    assert.strictEqual(redacted.extraBurstBlocks, 0);
    assert.strictEqual(redacted.extraVolumeBlocks, 0);
    assert.strictEqual(redacted.extraOrganizations, 0);
    assert.strictEqual(redacted.organizationCount, 1);
    assert.strictEqual(redacted.organizationLimit, 1);
    assert.strictEqual(redacted.monthlySendLimit, 5_000_000);
    assert.isNull(redacted.ownerUserId);
    assert.isNull(redacted.firstSendAt);
    assert.isNull(redacted.highVolumeVerificationRequestedAt);
    assert.isNull(redacted.highVolumeVerifiedAt);
  });

  it("redacts extraBurstBlocks on multi-org Pro accounts for non-owners", () => {
    const payload = makePayload({
      extraBurstBlocks: 2,
      monthlySendLimit: 3_000_000,
      organizationCount: 2,
      organizationLimit: 2,
      perOrganizationMonthlySendLimit: null,
      plan: "pro",
      status: "active",
    });

    const redacted = redactBillingAccountPayloadForNonOwner(payload, false);

    assert.strictEqual(redacted.extraBurstBlocks, 0);
    assert.strictEqual(redacted.monthlySendLimit, 1_000_000);
  });
});

describe(betaUpdateFor, () => {
  it("preserves read_only state and deletion window when disabling beta on a canceled account with a subscription id", () => {
    const existing = makeRow({
      deleteAfter: DELETE_AFTER_DATE,
      providerSubscriptionId: "sub_canceled_1",
      readOnlyLastReminderDay: 1,
      readOnlySince: PAST_DATE,
      status: "read_only",
    });

    const update = betaUpdateFor(
      existing,
      { betaMonthlyLimit: null, enabled: false },
      STAMP
    );

    assert.strictEqual(update.status, "read_only");
    assert.deepStrictEqual(update.readOnlySince, PAST_DATE);
    assert.deepStrictEqual(update.deleteAfter, DELETE_AFTER_DATE);
    assert.strictEqual(update.readOnlyLastReminderDay, 1);
    assert.isNull(update.betaMonthlyLimit);
    assert.isNull(update.graceEndsAt);
  });

  it("clears providerSubscriptionId when enabling beta on a read_only account so later revocation returns read_only", () => {
    const existing = makeRow({
      deleteAfter: DELETE_AFTER_DATE,
      providerSubscriptionId: "sub_canceled_1",
      readOnlyLastReminderDay: 1,
      readOnlySince: PAST_DATE,
      status: "read_only",
      trialEndsAt: PAST_DATE,
    });

    const enabled = betaUpdateFor(
      existing,
      { betaMonthlyLimit: 50_000, enabled: true },
      STAMP
    );

    assert.strictEqual(enabled.status, "beta");
    assert.isNull(enabled.providerSubscriptionId);
    assert.isNull(enabled.deleteAfter);
    assert.isNull(enabled.readOnlySince);

    const disabled = betaUpdateFor(
      { ...existing, ...enabled },
      { betaMonthlyLimit: null, enabled: false },
      STAMP
    );

    assert.strictEqual(disabled.status, "read_only");
    assert.deepStrictEqual(disabled.readOnlySince, NOW_DATE);
    assert.isNotNull(disabled.deleteAfter);
  });

  it("preserves past_due state and graceEndsAt when disabling beta on a past_due account", () => {
    const existing = makeRow({
      graceEndsAt: FUTURE_DATE,
      providerSubscriptionId: "sub_past_due_1",
      status: "past_due",
    });

    const update = betaUpdateFor(
      existing,
      { betaMonthlyLimit: null, enabled: false },
      STAMP
    );

    assert.strictEqual(update.status, "past_due");
    assert.deepStrictEqual(update.graceEndsAt, FUTURE_DATE);
    assert.isNull(update.readOnlySince);
    assert.isNull(update.deleteAfter);
  });

  it("clears providerSubscriptionId when enabling beta on a past_due account so later revocation returns read_only", () => {
    const existing = makeRow({
      graceEndsAt: FUTURE_DATE,
      providerSubscriptionId: "sub_past_due_1",
      status: "past_due",
      trialEndsAt: PAST_DATE,
    });

    const enabled = betaUpdateFor(
      existing,
      { betaMonthlyLimit: 50_000, enabled: true },
      STAMP
    );

    assert.strictEqual(enabled.status, "beta");
    assert.isNull(enabled.providerSubscriptionId);
    assert.isNull(enabled.graceEndsAt);

    const disabled = betaUpdateFor(
      { ...existing, ...enabled },
      { betaMonthlyLimit: null, enabled: false },
      STAMP
    );

    assert.strictEqual(disabled.status, "read_only");
    assert.deepStrictEqual(disabled.readOnlySince, NOW_DATE);
  });

  it("restores active when disabling beta on a live subscribed account", () => {
    const existing = makeRow({
      providerSubscriptionId: "sub_live_1",
      status: "active",
    });

    const enabled = betaUpdateFor(
      existing,
      { betaMonthlyLimit: 250_000, enabled: true },
      STAMP
    );

    assert.strictEqual(enabled.status, "beta");
    assert.strictEqual(enabled.providerSubscriptionId, "sub_live_1");

    const disabled = betaUpdateFor(
      { ...existing, ...enabled },
      { betaMonthlyLimit: null, enabled: false },
      STAMP
    );

    assert.strictEqual(disabled.status, "active");
    assert.isNull(disabled.betaMonthlyLimit);
    assert.isNull(disabled.readOnlySince);
    assert.isNull(disabled.deleteAfter);
  });

  it("restores trialing when disabling beta with a future trial and no subscription, and read_only when expired", () => {
    const activeTrial = makeRow({
      betaMonthlyLimit: 50_000,
      providerCustomerId: null,
      providerSubscriptionId: null,
      status: "beta",
      trialEndsAt: FUTURE_DATE,
    });

    assert.strictEqual(
      betaUpdateFor(
        activeTrial,
        { betaMonthlyLimit: null, enabled: false },
        STAMP
      ).status,
      "trialing"
    );

    const expiredTrial = makeRow({
      betaMonthlyLimit: 50_000,
      providerCustomerId: null,
      providerSubscriptionId: null,
      status: "beta",
      trialEndsAt: PAST_DATE,
    });

    const expiredUpdate = betaUpdateFor(
      expiredTrial,
      { betaMonthlyLimit: null, enabled: false },
      STAMP
    );

    assert.strictEqual(expiredUpdate.status, "read_only");
    assert.deepStrictEqual(expiredUpdate.readOnlySince, NOW_DATE);
    assert.isNotNull(expiredUpdate.deleteAfter);
  });

  it("clamps future trialEndsAt and never reactivates canceled/past_due paid customers into trialing", () => {
    const canceledDuringTrial = makeRow({
      deleteAfter: DELETE_AFTER_DATE,
      providerCustomerId: "cust_paid_1",
      providerSubscriptionId: "sub_canceled_1",
      readOnlyLastReminderDay: 1,
      readOnlySince: PAST_DATE,
      status: "read_only",
      trialEndsAt: FUTURE_DATE,
    });

    const enabled = betaUpdateFor(
      canceledDuringTrial,
      { betaMonthlyLimit: 50_000, enabled: true },
      STAMP
    );

    assert.strictEqual(enabled.status, "beta");
    assert.isNull(enabled.providerSubscriptionId);
    assert.deepStrictEqual(enabled.trialEndsAt, NOW_DATE);

    const disabled = betaUpdateFor(
      { ...canceledDuringTrial, ...enabled },
      { betaMonthlyLimit: null, enabled: false },
      STAMP
    );

    assert.strictEqual(disabled.status, "read_only");

    const paidBetaWithFutureTrial = makeRow({
      betaMonthlyLimit: 50_000,
      providerCustomerId: "cust_paid_1",
      providerSubscriptionId: null,
      status: "beta",
      trialEndsAt: FUTURE_DATE,
    });

    const disabledPaid = betaUpdateFor(
      paidBetaWithFutureTrial,
      { betaMonthlyLimit: null, enabled: false },
      STAMP
    );

    assert.strictEqual(disabledPaid.status, "read_only");
  });
});
