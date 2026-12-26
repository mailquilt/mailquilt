import { assert, describe, it } from "@effect/vitest";
import { OrganizationIdSchema, softBufferLimitFor } from "@repo/domain";
import { DateTime } from "effect";

import { buildCurrentOrgUsagePayload } from "./account-methods.ts";
import { redactBillingAccountPayloadForNonOwner } from "./shared.ts";

const ORG_ONE_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const ORG_TWO_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02r");
const PERIOD_START = DateTime.makeUnsafe("2026-12-01T00:00:00.000Z");
const PERIOD_END = DateTime.makeUnsafe("2027-01-01T00:00:00.000Z");
const ALERT_80_AT = DateTime.makeUnsafe("2026-12-10T08:00:00.000Z");
const ALERT_100_AT = DateTime.makeUnsafe("2026-12-20T12:00:00.000Z");
const HV_REQUESTED_AT = DateTime.makeUnsafe("2026-12-15T10:00:00.000Z");
const HV_VERIFIED_AT = DateTime.makeUnsafe("2026-12-16T10:00:00.000Z");
const FIRST_SEND_AT = DateTime.makeUnsafe("2026-12-02T09:00:00.000Z");

const AGENCY_BREAKDOWN = [
  {
    allowance: 5_000_000,
    organizationId: ORG_ONE_ID,
    organizationName: "Client One",
    sentCount: 250_000,
  },
  {
    allowance: 5_000_000,
    organizationId: ORG_TWO_ID,
    organizationName: "Client Two",
    sentCount: 4_100_000,
  },
] as const;

describe("Billing Account non-owner redaction", () => {
  it("redacts every owner-only usage field in single-org summary mode when isBillingAccountOwner is false", () => {
    const nonOwner = buildCurrentOrgUsagePayload({
      combinedAllowance: 1_000_000,
      combinedSentCount: 950_000,
      effectiveAllowance: 1_000_000,
      highVolumeVerificationRequestedAt: HV_REQUESTED_AT,
      isBillingAccountOwner: false,
      isSingleOrgSummary: true,
      orgAlert100: ALERT_100_AT,
      orgAlert80: ALERT_80_AT,
      organizationBreakdown: AGENCY_BREAKDOWN,
      orgSentCount: 120_000,
      periodEndUtc: PERIOD_END,
      periodStartUtc: PERIOD_START,
    });

    assert.isNull(nonOwner.alert80SentAt);
    assert.isNull(nonOwner.alert100SentAt);
    assert.isNull(nonOwner.combinedAllowance);
    assert.isNull(nonOwner.combinedSentCount);
    assert.isNull(nonOwner.combinedSoftBufferLimit);
    assert.isNull(nonOwner.highVolumeVerificationRequestedAt);
    assert.isNull(nonOwner.organizationBreakdown);
    assert.strictEqual(nonOwner.sentCount, 120_000);
    assert.strictEqual(nonOwner.monthlyAllowance, 1_000_000);
    assert.strictEqual(nonOwner.softBufferLimit, softBufferLimitFor(1_000_000));

    const owner = buildCurrentOrgUsagePayload({
      combinedAllowance: 1_000_000,
      combinedSentCount: 950_000,
      effectiveAllowance: 1_000_000,
      highVolumeVerificationRequestedAt: HV_REQUESTED_AT,
      isBillingAccountOwner: true,
      isSingleOrgSummary: true,
      orgAlert100: ALERT_100_AT,
      orgAlert80: ALERT_80_AT,
      organizationBreakdown: null,
      orgSentCount: 120_000,
      periodEndUtc: PERIOD_END,
      periodStartUtc: PERIOD_START,
    });

    assert.strictEqual(owner.alert80SentAt, ALERT_80_AT);
    assert.strictEqual(owner.alert100SentAt, ALERT_100_AT);
    assert.strictEqual(
      owner.highVolumeVerificationRequestedAt,
      HV_REQUESTED_AT
    );
    assert.strictEqual(owner.sentCount, 950_000);
  });

  it("redacts every owner-only usage field in multi-org Agency mode when isBillingAccountOwner is false while preserving single-org scoped usage", () => {
    const singleOrgScopedBreakdown = [AGENCY_BREAKDOWN[0]];

    const nonOwner = buildCurrentOrgUsagePayload({
      combinedAllowance: 5_000_000,
      combinedSentCount: 4_350_000,
      effectiveAllowance: 5_000_000,
      highVolumeVerificationRequestedAt: HV_REQUESTED_AT,
      isBillingAccountOwner: false,
      isSingleOrgSummary: false,
      orgAlert100: ALERT_100_AT,
      orgAlert80: ALERT_80_AT,
      organizationBreakdown: singleOrgScopedBreakdown,
      orgSentCount: 250_000,
      periodEndUtc: PERIOD_END,
      periodStartUtc: PERIOD_START,
    });

    assert.isNull(nonOwner.alert80SentAt);
    assert.isNull(nonOwner.alert100SentAt);
    assert.isNull(nonOwner.combinedAllowance);
    assert.isNull(nonOwner.combinedSentCount);
    assert.isNull(nonOwner.combinedSoftBufferLimit);
    assert.isNull(nonOwner.highVolumeVerificationRequestedAt);
    assert.strictEqual(nonOwner.sentCount, 250_000);
    assert.strictEqual(nonOwner.monthlyAllowance, 5_000_000);
    assert.strictEqual(nonOwner.softBufferLimit, softBufferLimitFor(5_000_000));
    assert.deepStrictEqual(
      nonOwner.organizationBreakdown,
      singleOrgScopedBreakdown
    );

    const owner = buildCurrentOrgUsagePayload({
      combinedAllowance: 5_000_000,
      combinedSentCount: 4_350_000,
      effectiveAllowance: 5_000_000,
      highVolumeVerificationRequestedAt: HV_REQUESTED_AT,
      isBillingAccountOwner: true,
      isSingleOrgSummary: false,
      orgAlert100: ALERT_100_AT,
      orgAlert80: ALERT_80_AT,
      organizationBreakdown: AGENCY_BREAKDOWN,
      orgSentCount: 250_000,
      periodEndUtc: PERIOD_END,
      periodStartUtc: PERIOD_START,
    });

    assert.strictEqual(owner.alert80SentAt, ALERT_80_AT);
    assert.strictEqual(owner.alert100SentAt, ALERT_100_AT);
    assert.strictEqual(owner.combinedAllowance, 5_000_000);
    assert.strictEqual(owner.combinedSentCount, 4_350_000);
    assert.strictEqual(
      owner.combinedSoftBufferLimit,
      softBufferLimitFor(5_000_000)
    );
    assert.strictEqual(
      owner.highVolumeVerificationRequestedAt,
      HV_REQUESTED_AT
    );
    assert.deepStrictEqual(owner.organizationBreakdown, AGENCY_BREAKDOWN);
  });

  it("redacts account-level metadata and add-ons for non-owners on Agency accounts while preserving owner payload intact", () => {
    const agencyAccountPayload = {
      betaMonthlyLimit: null,
      extraBurstBlocks: 2,
      extraOrganizations: 3,
      extraVolumeBlocks: 4,
      firstSendAt: FIRST_SEND_AT,
      highVolumeVerificationRequestedAt: HV_REQUESTED_AT,
      highVolumeVerifiedAt: HV_VERIFIED_AT,
      monthlySendLimit: 9_000_000,
      organizationCount: 4,
      organizationLimit: 13,
      ownerUserId: "usr_agency_owner",
      perOrganizationMonthlySendLimit: null,
      plan: "agency" as const,
      status: "active" as const,
    };

    const redacted = redactBillingAccountPayloadForNonOwner(
      agencyAccountPayload,
      false
    );

    assert.isNull(redacted.ownerUserId);
    assert.isNull(redacted.firstSendAt);
    assert.isNull(redacted.highVolumeVerificationRequestedAt);
    assert.isNull(redacted.highVolumeVerifiedAt);
    assert.strictEqual(redacted.extraBurstBlocks, 0);
    assert.strictEqual(redacted.extraOrganizations, 0);
    assert.strictEqual(redacted.extraVolumeBlocks, 0);
    assert.strictEqual(redacted.organizationCount, 1);
    assert.strictEqual(redacted.organizationLimit, 1);
    assert.strictEqual(redacted.monthlySendLimit, 5_000_000);

    assert.deepStrictEqual(
      redactBillingAccountPayloadForNonOwner(agencyAccountPayload, true),
      agencyAccountPayload
    );
  });
});
