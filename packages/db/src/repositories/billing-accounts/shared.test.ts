import { assert, describe, it } from "@effect/vitest";
import { DateTime } from "effect";

import { redactBillingAccountPayloadForNonOwner } from "./shared.ts";

const STAMP = DateTime.makeUnsafe("2026-04-01T00:00:00.000Z");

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
