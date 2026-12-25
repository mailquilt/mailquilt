import { DateTime, Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  extraOrganizationsSchema,
  extraVolumeBlocksSchema,
  resolveChangePlanState,
} from "./billing-dialogs.tsx";
import { buildBillingAccount, buildBillingUsage } from "./test-billing.ts";

describe(resolveChangePlanState, () => {
  it("1. previews removed extra organizations without dropping volume blocks when switching Agency -> Scale", () => {
    const account = buildBillingAccount({
      extraOrganizations: 2,
      extraVolumeBlocks: 1,
      highVolumeVerifiedAt: DateTime.makeUnsafe("2026-12-05T00:00:00.000Z"),
      monthlySendLimit: 20_000_000,
      organizationCount: 1,
      organizationLimit: 7,
      perOrganizationMonthlySendLimit: 1_000_000,
      plan: "agency",
      status: "active",
    });

    const usage = buildBillingUsage({
      combinedAllowance: 20_000_000,
      combinedSentCount: 2_500_000,
      combinedSoftBufferLimit: 22_000_000,
      monthlyAllowance: 1_000_000,
      sentCount: 950_000,
      softBufferLimit: 1_100_000,
    });

    const state = resolveChangePlanState(account, "scale", "monthly", usage);

    expect(state.removedAddOnsWarning?.title).toBe(
      "Switching to Scale removes 2 extra organizations"
    );
    expect(state.removedAddOnsWarning?.description).not.toContain(
      "volume block"
    );
    expect(state.nextExtraOrganizations).toBe(0);
    expect(state.nextExtraVolumeBlocks).toBe(1);
    expect(state.usageCapWarning).toBeNull();
  });

  it("2. previews both removed add-ons and warns on soft-buffer exhaustion when switching Agency -> Pro", () => {
    const account = buildBillingAccount({
      extraOrganizations: 2,
      extraVolumeBlocks: 1,
      highVolumeVerifiedAt: DateTime.makeUnsafe("2026-12-05T00:00:00.000Z"),
      monthlySendLimit: 20_000_000,
      organizationCount: 1,
      organizationLimit: 7,
      perOrganizationMonthlySendLimit: 1_000_000,
      plan: "agency",
      status: "active",
    });

    const usage = buildBillingUsage({
      combinedAllowance: 20_000_000,
      combinedSentCount: 2_500_000,
      combinedSoftBufferLimit: 22_000_000,
      monthlyAllowance: 1_000_000,
      sentCount: 950_000,
      softBufferLimit: 1_100_000,
    });

    const state = resolveChangePlanState(account, "pro", "monthly", usage);

    expect(state.removedAddOnsWarning?.title).toBe(
      "Switching to Pro removes 2 extra organizations and 1 extra +10M volume block"
    );
    expect(state.usageCapWarning?.title).toBe(
      "Current usage has reached the target plan’s soft buffer"
    );
    expect(state.usageCapWarning?.description).toContain(
      "double opt-in confirmations"
    );
  });

  it("3. previews removed volume block only and warns soft buffer remains when switching Scale -> Pro between 100% and 110%", () => {
    const account = buildBillingAccount({
      extraOrganizations: 0,
      extraVolumeBlocks: 1,
      highVolumeVerifiedAt: DateTime.makeUnsafe("2026-12-05T00:00:00.000Z"),
      monthlySendLimit: 20_000_000,
      organizationCount: 1,
      organizationLimit: 1,
      perOrganizationMonthlySendLimit: null,
      plan: "scale",
      status: "active",
    });

    const usage = buildBillingUsage({
      monthlyAllowance: 20_000_000,
      sentCount: 1_050_000,
      softBufferLimit: 22_000_000,
    });

    const state = resolveChangePlanState(account, "pro", "monthly", usage);

    expect(state.removedAddOnsWarning?.title).toBe(
      "Switching to Pro removes 1 extra +10M volume block"
    );
    expect(state.usageCapWarning?.title).toBe(
      "Current usage has reached the target plan’s monthly cap"
    );
    expect(state.usageCapWarning?.description).toContain("10% soft buffer");
    expect(state.usageCapWarning?.description).not.toContain(
      "double opt-in confirmations"
    );
  });

  it("4. warns when downgrading Scale -> Agency exhausts Agency’s per-organization soft buffer", () => {
    const account = buildBillingAccount({
      monthlySendLimit: 10_000_000,
      plan: "scale",
      status: "active",
    });

    const usage = buildBillingUsage({
      monthlyAllowance: 10_000_000,
      sentCount: 2_500_000,
      softBufferLimit: 11_000_000,
    });

    const state = resolveChangePlanState(account, "agency", "monthly", usage);

    expect(state.usageCapWarning?.title).toBe(
      "Current usage has reached Agency’s per-organization soft buffer"
    );
    expect(state.usageCapWarning?.description).toContain(
      "double opt-in confirmations"
    );
  });

  it("5. warns at the exact 1,000,000 per-organization cap boundary when downgrading Scale -> Agency", () => {
    const account = buildBillingAccount({
      monthlySendLimit: 10_000_000,
      organizationCount: 1,
      plan: "scale",
      status: "active",
    });

    const usage = buildBillingUsage({
      monthlyAllowance: 10_000_000,
      sentCount: 1_000_000,
      softBufferLimit: 11_000_000,
    });

    const state = resolveChangePlanState(account, "agency", "monthly", usage);

    expect(state.usageCapWarning?.title).toBe(
      "Current usage has reached Agency’s per-organization cap"
    );
    expect(state.usageCapWarning?.description).toContain("10% soft buffer");
  });

  it("6. prioritizes Agency per-organization soft-buffer exhaustion for single-org beta accounts", () => {
    const account = buildBillingAccount({
      betaMonthlyLimit: 12_000_000,
      hasProviderCustomer: false,
      hasProviderSubscription: false,
      monthlySendLimit: 12_000_000,
      organizationCount: 1,
      organizationLimit: 5,
      perOrganizationMonthlySendLimit: null,
      plan: "agency",
      status: "beta",
    });

    const usage = buildBillingUsage({
      monthlyAllowance: 12_000_000,
      sentCount: 10_200_000,
      softBufferLimit: 13_200_000,
    });

    const state = resolveChangePlanState(account, "agency", "monthly", usage);

    expect(state.usageCapWarning?.title).toBe(
      "Current usage has reached Agency’s per-organization soft buffer"
    );
    expect(state.usageCapWarning?.description).toContain(
      "double opt-in confirmations"
    );
  });

  it("7. omits per-organization cap warning for multi-org beta Agency accounts without per-org usage", () => {
    const account = buildBillingAccount({
      betaMonthlyLimit: 2_500_000,
      hasProviderCustomer: false,
      hasProviderSubscription: false,
      monthlySendLimit: 2_500_000,
      organizationCount: 3,
      organizationLimit: 5,
      perOrganizationMonthlySendLimit: null,
      plan: "agency",
      status: "beta",
    });

    const usage = buildBillingUsage({
      monthlyAllowance: 2_500_000,
      sentCount: 1_500_000,
      softBufferLimit: 2_750_000,
    });

    const state = resolveChangePlanState(account, "agency", "monthly", usage);

    expect(state.usageCapWarning).toBeNull();
  });
});

describe("billing add-on validation schemas", () => {
  it("enforces extra organizations min/max and integer boundaries", () => {
    const isValidFromZero = Schema.is(extraOrganizationsSchema(0));
    const isValidFromTwo = Schema.is(extraOrganizationsSchema(2));

    expect({
      decimal: isValidFromZero({ count: "1.5" }),
      empty: isValidFromZero({ count: "" }),
      max: isValidFromZero({ count: "1000" }),
      minFromTwoAbove: isValidFromTwo({ count: "2" }),
      minFromTwoBelow: isValidFromTwo({ count: "1" }),
      negative: isValidFromZero({ count: "-1" }),
      overMax: isValidFromZero({ count: "1001" }),
      zero: isValidFromZero({ count: "0" }),
    }).toStrictEqual({
      decimal: false,
      empty: false,
      max: true,
      minFromTwoAbove: true,
      minFromTwoBelow: false,
      negative: false,
      overMax: false,
      zero: true,
    });
  });

  it("enforces extra volume blocks 0..100 integer boundaries", () => {
    const isValid = Schema.is(extraVolumeBlocksSchema);

    expect({
      alpha: isValid({ blocks: "abc" }),
      decimal: isValid({ blocks: "2.5" }),
      max: isValid({ blocks: "100" }),
      negative: isValid({ blocks: "-1" }),
      overMax: isValid({ blocks: "101" }),
      zero: isValid({ blocks: "0" }),
    }).toStrictEqual({
      alpha: false,
      decimal: false,
      max: true,
      negative: false,
      overMax: false,
      zero: true,
    });
  });
});
