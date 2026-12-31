import { assert, describe, it } from "@effect/vitest";
import { DateTime, Schema } from "effect";

import {
  billingHighVolumeVerificationEmailContent,
  billingHighVolumeVerificationEmailSubject,
  organizationSoftQuotaAlertEmailContent,
  organizationSoftQuotaAlertEmailSubject,
} from "../instance/system-email.ts";
import {
  BillingFeedbackContextSchema,
  BillingFeedbackNoteSchema,
  billingUsagePeriodFor,
  excessOrganizationsAfterCheckout,
  hasReachedSoftSendQuota,
  hasReachedUsageThreshold,
  includedOrganizationsForPlan,
  monthlySendLimitFor,
  organizationLimitFor,
  perOrganizationMonthlySendLimitFor,
  requiresHighVolumeVerification,
  SetOrganizationSendQuotaInput,
  softBufferLimitFor,
  SubmitBillingFeedbackPayload,
} from "./billing.ts";

describe("hosted billing volume allowances and usage periods", () => {
  it("computes effective allowances and 10% soft buffers across every plan and status", () => {
    assert.strictEqual(
      monthlySendLimitFor({
        betaMonthlyLimit: null,
        extraBurstBlocks: 0,
        extraVolumeBlocks: 0,
        plan: "pro",
        status: "trialing",
      }),
      10_000
    );

    assert.strictEqual(
      monthlySendLimitFor({
        betaMonthlyLimit: null,
        extraBurstBlocks: 0,
        extraVolumeBlocks: 0,
        plan: "pro",
        status: "beta",
      }),
      1_000_000
    );

    assert.strictEqual(
      monthlySendLimitFor({
        betaMonthlyLimit: 250_000,
        extraBurstBlocks: 0,
        extraVolumeBlocks: 0,
        plan: "pro",
        status: "beta",
      }),
      250_000
    );

    assert.strictEqual(
      monthlySendLimitFor({
        betaMonthlyLimit: null,
        extraBurstBlocks: 0,
        extraVolumeBlocks: 0,
        plan: "starter",
        status: "active",
      }),
      100_000
    );

    assert.strictEqual(
      monthlySendLimitFor({
        betaMonthlyLimit: null,
        extraBurstBlocks: 0,
        extraVolumeBlocks: 0,
        plan: "pro",
        status: "active",
      }),
      1_000_000
    );

    assert.strictEqual(
      monthlySendLimitFor({
        betaMonthlyLimit: null,
        extraBurstBlocks: 2,
        extraVolumeBlocks: 0,
        plan: "pro",
        status: "active",
      }),
      3_000_000
    );

    assert.strictEqual(
      monthlySendLimitFor({
        betaMonthlyLimit: null,
        extraBurstBlocks: 0,
        extraVolumeBlocks: 2,
        plan: "scale",
        status: "active",
      }),
      30_000_000
    );

    assert.strictEqual(
      monthlySendLimitFor({
        betaMonthlyLimit: null,
        extraBurstBlocks: 0,
        extraVolumeBlocks: 0,
        plan: "agency",
        status: "active",
      }),
      5_000_000
    );

    assert.strictEqual(
      monthlySendLimitFor({
        betaMonthlyLimit: null,
        extraBurstBlocks: 2,
        extraVolumeBlocks: 1,
        plan: "agency",
        status: "active",
      }),
      17_000_000
    );

    assert.isNull(
      perOrganizationMonthlySendLimitFor({
        betaMonthlyLimit: null,
        extraBurstBlocks: 0,
        extraVolumeBlocks: 1,
        plan: "agency",
        status: "active",
      })
    );

    assert.isFalse(
      requiresHighVolumeVerification({
        extraBurstBlocks: 4,
        extraVolumeBlocks: 0,
        plan: "pro",
      })
    );
    assert.isTrue(
      requiresHighVolumeVerification({
        extraBurstBlocks: 10,
        extraVolumeBlocks: 0,
        plan: "pro",
      })
    );
    assert.isFalse(
      requiresHighVolumeVerification({
        extraBurstBlocks: 5,
        extraVolumeBlocks: 0,
        plan: "agency",
      })
    );
    assert.isTrue(
      requiresHighVolumeVerification({
        extraBurstBlocks: 6,
        extraVolumeBlocks: 0,
        plan: "agency",
      })
    );
    assert.isTrue(
      requiresHighVolumeVerification({
        extraBurstBlocks: 0,
        extraVolumeBlocks: 1,
        plan: "agency",
      })
    );
    assert.isTrue(
      requiresHighVolumeVerification({
        extraBurstBlocks: 0,
        extraVolumeBlocks: 1,
        plan: "scale",
      })
    );

    assert.strictEqual(softBufferLimitFor(10_000), 11_000);
    assert.strictEqual(softBufferLimitFor(100_000), 110_000);
    assert.strictEqual(softBufferLimitFor(1_000_000), 1_100_000);
    assert.strictEqual(softBufferLimitFor(5_000_000), 5_500_000);
    assert.strictEqual(softBufferLimitFor(10_000_000), 11_000_000);
    assert.strictEqual(softBufferLimitFor(20_000_000), 22_000_000);

    assert.strictEqual(includedOrganizationsForPlan("starter"), 1);
    assert.strictEqual(includedOrganizationsForPlan("pro"), 2);
    assert.strictEqual(includedOrganizationsForPlan("scale"), 3);
    assert.strictEqual(includedOrganizationsForPlan("agency"), 5);

    assert.strictEqual(organizationLimitFor("starter", 0, "trialing"), 2);
    assert.strictEqual(organizationLimitFor("starter", 2, "active"), 1);
    assert.strictEqual(organizationLimitFor("pro", 0, "trialing"), 2);
    assert.strictEqual(organizationLimitFor("pro", 0, "beta"), 2);
    assert.strictEqual(organizationLimitFor("pro", 0, "active"), 2);
    assert.strictEqual(organizationLimitFor("pro", 1, "active"), 3);
    assert.strictEqual(organizationLimitFor("pro", 0, "read_only"), 2);
    assert.strictEqual(organizationLimitFor("scale", 0, "active"), 3);
    assert.strictEqual(organizationLimitFor("scale", 2, "active"), 5);
    assert.strictEqual(organizationLimitFor("agency", 2, "active"), 7);
  });

  it("evaluates 80% and 100% thresholds with exact integer math", () => {
    assert.isFalse(hasReachedUsageThreshold(7999, 10_000, 80));
    assert.isTrue(hasReachedUsageThreshold(8000, 10_000, 80));
    assert.isFalse(hasReachedUsageThreshold(9999, 10_000, 100));
    assert.isTrue(hasReachedUsageThreshold(10_000, 10_000, 100));
    assert.isFalse(hasReachedUsageThreshold(7, 10, 80));
    assert.isTrue(hasReachedUsageThreshold(8, 10, 80));
  });

  it("spans the full trial window for trialing accounts and UTC calendar months for active accounts", () => {
    const createdAt = new Date("2026-12-25T15:30:00.000Z");
    const trialEndsAt = new Date("2027-01-08T15:30:00.000Z");

    const trialPeriod = billingUsagePeriodFor(
      { createdAt, status: "trialing", trialEndsAt },
      DateTime.makeUnsafe("2027-01-02T10:00:00.000Z")
    );

    assert.strictEqual(
      trialPeriod.periodStart.toISOString(),
      "2026-12-25T15:30:00.000Z"
    );
    assert.strictEqual(
      trialPeriod.periodEnd.toISOString(),
      "2027-01-08T15:30:00.000Z"
    );

    const activePeriod = billingUsagePeriodFor(
      { createdAt, status: "active", trialEndsAt },
      DateTime.makeUnsafe("2026-12-28T10:00:00.000Z")
    );

    assert.strictEqual(
      activePeriod.periodStart.toISOString(),
      "2026-12-01T00:00:00.000Z"
    );
    assert.strictEqual(
      activePeriod.periodEnd.toISOString(),
      "2027-01-01T00:00:00.000Z"
    );

    assert.strictEqual(excessOrganizationsAfterCheckout("starter", 2), 1);
    assert.strictEqual(excessOrganizationsAfterCheckout("pro", 2), 0);
    assert.strictEqual(excessOrganizationsAfterCheckout("pro", 3), 1);
    assert.strictEqual(excessOrganizationsAfterCheckout("scale", 3), 0);
    assert.strictEqual(excessOrganizationsAfterCheckout("scale", 4), 1);
    assert.strictEqual(excessOrganizationsAfterCheckout("agency", 5), 0);
    assert.strictEqual(excessOrganizationsAfterCheckout("agency", 7), 2);
  });

  it("renders high-volume verification approved, declined, and revoked emails with /billing link", () => {
    const approved = billingHighVolumeVerificationEmailContent({
      appOrigin: "https://app.mailquilt.example",
      billingUrl: "https://app.mailquilt.example/billing",
      outcome: "approved",
    });

    assert.strictEqual(
      approved.subject,
      "Your >10M/month sending limit is approved"
    );
    assert.strictEqual(
      approved.subject,
      billingHighVolumeVerificationEmailSubject("approved")
    );
    assert.include(
      approved.html,
      'href="https://app.mailquilt.example/billing"'
    );
    assert.include(approved.html, "Open billing");
    assert.include(approved.text, "+10M/month capacity blocks");

    const declined = billingHighVolumeVerificationEmailContent({
      appOrigin: "https://app.mailquilt.example",
      billingUrl: "https://app.mailquilt.example/billing",
      outcome: "declined",
    });

    assert.strictEqual(
      declined.subject,
      "Update on your >10M/month verification request"
    );
    assert.include(declined.text, "current plan and sending allowances");

    const revoked = billingHighVolumeVerificationEmailContent({
      appOrigin: "https://app.mailquilt.example",
      billingUrl: "https://app.mailquilt.example/billing",
      outcome: "revoked",
    });

    assert.strictEqual(
      revoked.subject,
      "Your >10M/month verification status has changed"
    );
    assert.include(revoked.text, "re-verification");
  });

  it("validates SetOrganizationSendQuotaInput ordering and positive integer bounds", () => {
    const decode = Schema.decodeUnknownSync(SetOrganizationSendQuotaInput);

    assert.deepStrictEqual(
      decode({ monthlyHardSendQuota: 50_000, monthlySoftSendQuota: 40_000 }),
      { monthlyHardSendQuota: 50_000, monthlySoftSendQuota: 40_000 }
    );
    assert.deepStrictEqual(
      decode({ monthlyHardSendQuota: 40_000, monthlySoftSendQuota: 40_000 }),
      { monthlyHardSendQuota: 40_000, monthlySoftSendQuota: 40_000 }
    );
    assert.deepStrictEqual(
      decode({ monthlyHardSendQuota: null, monthlySoftSendQuota: null }),
      { monthlyHardSendQuota: null, monthlySoftSendQuota: null }
    );
    assert.deepStrictEqual(
      decode({ monthlyHardSendQuota: null, monthlySoftSendQuota: 25_000 }),
      { monthlyHardSendQuota: null, monthlySoftSendQuota: 25_000 }
    );
    assert.deepStrictEqual(
      decode({ monthlyHardSendQuota: 25_000, monthlySoftSendQuota: null }),
      { monthlyHardSendQuota: 25_000, monthlySoftSendQuota: null }
    );

    assert.throws(() =>
      decode({ monthlyHardSendQuota: 45_000, monthlySoftSendQuota: 60_000 })
    );
    assert.throws(() =>
      decode({ monthlyHardSendQuota: 0, monthlySoftSendQuota: null })
    );
    assert.throws(() =>
      decode({ monthlyHardSendQuota: null, monthlySoftSendQuota: -10 })
    );

    assert.isFalse(hasReachedSoftSendQuota(10_000, null));
    assert.isFalse(hasReachedSoftSendQuota(39_999, 40_000));
    assert.isTrue(hasReachedSoftSendQuota(40_000, 40_000));
    assert.isTrue(hasReachedSoftSendQuota(45_000, 40_000));
  });

  it("renders per-organization soft send quota alert email with and without a hard cap", () => {
    const withHardCap = organizationSoftQuotaAlertEmailContent({
      appOrigin: "https://app.mailquilt.example",
      billingUrl: "https://app.mailquilt.example/billing",
      hardSendQuota: 45_000,
      organizationName: "Harborlight Roasters",
      sentCount: 36_250,
      softSendQuota: 36_000,
    });

    assert.strictEqual(
      withHardCap.subject,
      organizationSoftQuotaAlertEmailSubject("Harborlight Roasters")
    );
    assert.include(withHardCap.text, "36,250");
    assert.include(withHardCap.text, "36,000");
    assert.include(withHardCap.text, "45,000");
    assert.include(withHardCap.text, "without affecting sibling organizations");
    assert.include(
      withHardCap.html,
      'href="https://app.mailquilt.example/billing"'
    );

    const withoutHardCap = organizationSoftQuotaAlertEmailContent({
      hardSendQuota: null,
      organizationName: "Cedarline <Financial>",
      sentCount: 25_000,
      softSendQuota: 25_000,
    });

    assert.include(withoutHardCap.html, "Cedarline &lt;Financial&gt;");
    assert.include(withoutHardCap.text, "None (shared pool)");
  });

  it("validates BillingFeedbackContextSchema, BillingFeedbackNoteSchema, and SubmitBillingFeedbackPayload", () => {
    const decodeContext = Schema.decodeUnknownSync(
      BillingFeedbackContextSchema
    );

    const decodeNote = Schema.decodeUnknownSync(BillingFeedbackNoteSchema);

    const decodePayload = Schema.decodeUnknownSync(
      SubmitBillingFeedbackPayload
    );

    assert.strictEqual(decodeContext("trial_expired"), "trial_expired");
    assert.strictEqual(decodeContext("pre_cancel"), "pre_cancel");
    assert.throws(() => decodeContext("other"));

    assert.strictEqual(decodeNote("  trimmed note  "), "trimmed note");
    assert.strictEqual(decodeNote("x".repeat(500)), "x".repeat(500));
    assert.throws(() => decodeNote("x".repeat(501)));
    assert.throws(() => decodeNote("bad\0note"));

    assert.deepStrictEqual(
      decodePayload({
        context: "pre_cancel",
        note: "  paused  ",
        reasonCode: "volume_paused",
      }),
      {
        context: "pre_cancel",
        note: "paused",
        reasonCode: "volume_paused",
      }
    );
  });
});
