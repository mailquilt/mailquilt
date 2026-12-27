import { DateTime, Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  extraBurstBlocksSchema,
  extraOrganizationsSchema,
  extraVolumeBlocksSchema,
  resolveChangePlanState,
  resolveDefaultChangePlan,
} from "./billing-dialogs.tsx";
import { buildBillingAccount, buildBillingUsage } from "./test-billing.ts";

describe(resolveChangePlanState, () => {
  it("1. preserves extra organizations and volume blocks while dropping burst packs when switching Agency -> Scale", () => {
    const account = buildBillingAccount({
      extraBurstBlocks: 2,
      extraOrganizations: 2,
      extraVolumeBlocks: 1,
      highVolumeVerifiedAt: DateTime.makeUnsafe("2026-12-05T00:00:00.000Z"),
      monthlySendLimit: 17_000_000,
      organizationCount: 4,
      organizationLimit: 7,
      perOrganizationMonthlySendLimit: null,
      plan: "agency",
      status: "active",
    });

    const usage = buildBillingUsage({
      combinedAllowance: 17_000_000,
      combinedSentCount: 2_500_000,
      combinedSoftBufferLimit: 18_700_000,
      monthlyAllowance: 17_000_000,
      sentCount: 950_000,
      softBufferLimit: 18_700_000,
    });

    const state = resolveChangePlanState(account, "scale", "monthly", usage);

    expect({
      nextExtraBurstBlocks: state.nextExtraBurstBlocks,
      nextExtraOrganizations: state.nextExtraOrganizations,
      nextExtraVolumeBlocks: state.nextExtraVolumeBlocks,
      removedTitle: state.removedAddOnsWarning?.title,
      usageCapWarning: state.usageCapWarning,
    }).toStrictEqual({
      nextExtraBurstBlocks: 0,
      nextExtraOrganizations: 2,
      nextExtraVolumeBlocks: 1,
      removedTitle: "Switching to Scale removes 2 extra +1M burst packs",
      usageCapWarning: null,
    });
    expect(state.removedAddOnsWarning?.description).not.toContain(
      "volume block"
    );
  });

  it("2. removes all add-ons and warns on soft-buffer exhaustion when switching Agency -> Starter", () => {
    const account = buildBillingAccount({
      extraBurstBlocks: 1,
      extraOrganizations: 2,
      extraVolumeBlocks: 1,
      highVolumeVerifiedAt: DateTime.makeUnsafe("2026-12-05T00:00:00.000Z"),
      monthlySendLimit: 16_000_000,
      organizationCount: 1,
      organizationLimit: 7,
      perOrganizationMonthlySendLimit: null,
      plan: "agency",
      status: "active",
    });

    const usage = buildBillingUsage({
      combinedAllowance: 16_000_000,
      combinedSentCount: 2_500_000,
      combinedSoftBufferLimit: 17_600_000,
      monthlyAllowance: 16_000_000,
      sentCount: 950_000,
      softBufferLimit: 17_600_000,
    });

    const state = resolveChangePlanState(account, "starter", "monthly", usage);

    expect(state.removedAddOnsWarning?.title).toBe(
      "Switching to Starter removes 2 extra organizations, 1 extra +1M burst pack, and 1 extra +10M volume block"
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
      organizationLimit: 3,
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

  it("4. warns when downgrading Scale -> Agency exhausts Agency’s 5M shared-pool soft buffer", () => {
    const account = buildBillingAccount({
      monthlySendLimit: 10_000_000,
      organizationLimit: 3,
      plan: "scale",
      status: "active",
    });

    const usage = buildBillingUsage({
      monthlyAllowance: 10_000_000,
      sentCount: 5_600_000,
      softBufferLimit: 11_000_000,
    });

    const state = resolveChangePlanState(account, "agency", "monthly", usage);

    expect(state.usageCapWarning?.title).toBe(
      "Current usage has reached the target plan’s soft buffer"
    );
    expect(state.usageCapWarning?.description).toContain(
      "double opt-in confirmations"
    );
  });

  it("5. warns at the exact 5,000,000 shared-pool cap boundary when downgrading Scale -> Agency", () => {
    const account = buildBillingAccount({
      monthlySendLimit: 10_000_000,
      organizationCount: 1,
      organizationLimit: 3,
      plan: "scale",
      status: "active",
    });

    const usage = buildBillingUsage({
      monthlyAllowance: 10_000_000,
      sentCount: 5_000_000,
      softBufferLimit: 11_000_000,
    });

    const state = resolveChangePlanState(account, "agency", "monthly", usage);

    expect(state.usageCapWarning?.title).toBe(
      "Current usage has reached the target plan’s monthly cap"
    );
    expect(state.usageCapWarning?.description).toContain("10% soft buffer");
  });

  it("6. clamps unverified burst packs to the 10M self-serve threshold when switching Pro -> Agency", () => {
    const account = buildBillingAccount({
      extraBurstBlocks: 7,
      highVolumeVerifiedAt: null,
      monthlySendLimit: 8_000_000,
      organizationCount: 2,
      organizationLimit: 2,
      plan: "pro",
      status: "active",
    });

    const state = resolveChangePlanState(account, "agency", "monthly", null);

    expect(state.nextExtraBurstBlocks).toBe(5);
    expect(state.removedAddOnsWarning?.title).toBe(
      "Switching to Agency removes 2 extra +1M burst packs"
    );
  });

  it("7. omits usage warning when multi-org beta Agency usage stays below the 5M shared pool", () => {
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

  it("enforces extra burst packs 0..max integer boundaries", () => {
    const isValidSelfServe = Schema.is(extraBurstBlocksSchema(9));
    const isValidVerified = Schema.is(extraBurstBlocksSchema(100));

    expect({
      alpha: isValidSelfServe({ blocks: "abc" }),
      decimal: isValidSelfServe({ blocks: "1.5" }),
      negative: isValidSelfServe({ blocks: "-1" }),
      overSelfServe: isValidSelfServe({ blocks: "10" }),
      overVerified: isValidVerified({ blocks: "101" }),
      selfServeMax: isValidSelfServe({ blocks: "9" }),
      verifiedMax: isValidVerified({ blocks: "100" }),
      zero: isValidSelfServe({ blocks: "0" }),
    }).toStrictEqual({
      alpha: false,
      decimal: false,
      negative: false,
      overSelfServe: false,
      overVerified: false,
      selfServeMax: true,
      verifiedMax: true,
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

  it("keeps the current plan selected when extra organizations cover organizationCount", () => {
    const proWithExtra = buildBillingAccount({
      extraOrganizations: 1,
      organizationCount: 3,
      organizationLimit: 3,
      plan: "pro",
      status: "active",
    });

    const scaleWithExtra = buildBillingAccount({
      extraOrganizations: 1,
      organizationCount: 4,
      organizationLimit: 4,
      plan: "scale",
      status: "active",
    });

    const proWithoutExtra = buildBillingAccount({
      extraOrganizations: 0,
      organizationCount: 3,
      organizationLimit: 2,
      plan: "pro",
      status: "active",
    });

    expect({
      checkoutPro: resolveDefaultChangePlan(proWithExtra, undefined, true),
      explicitAgency: resolveDefaultChangePlan(proWithExtra, "agency", false),
      proWithExtra: resolveDefaultChangePlan(proWithExtra, undefined, false),
      proWithoutExtra: resolveDefaultChangePlan(
        proWithoutExtra,
        undefined,
        false
      ),
      scaleWithExtra: resolveDefaultChangePlan(
        scaleWithExtra,
        undefined,
        false
      ),
    }).toStrictEqual({
      checkoutPro: "agency",
      explicitAgency: "agency",
      proWithExtra: "pro",
      proWithoutExtra: "agency",
      scaleWithExtra: "scale",
    });
  });

  it("clears legacy extra volume blocks when high-volume verification has been revoked", () => {
    const account = buildBillingAccount({
      billingInterval: "monthly",
      extraVolumeBlocks: 2,
      highVolumeVerifiedAt: null,
      monthlySendLimit: 30_000_000,
      plan: "scale",
      status: "active",
    });

    const state = resolveChangePlanState(account, "scale", "annual", null);

    expect(state.nextExtraVolumeBlocks).toBe(0);
  });
});
