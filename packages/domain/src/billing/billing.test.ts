import { assert, describe, it } from "@effect/vitest";
import { DateTime } from "effect";

import {
  billingHighVolumeVerificationEmailContent,
  billingHighVolumeVerificationEmailSubject,
  billingUsageAlertEmailContent,
  billingUsageAlertEmailSubject,
} from "../instance/system-email.ts";
import {
  billingUsagePeriodFor,
  excessOrganizationsAfterCheckout,
  hasReachedUsageThreshold,
  monthlySendLimitFor,
  organizationLimitFor,
  perOrganizationMonthlySendLimitFor,
  softBufferLimitFor,
} from "./billing.ts";

describe("hosted billing volume allowances and usage periods", () => {
  it("computes effective allowances and 10% soft buffers across every plan and status", () => {
    assert.strictEqual(
      monthlySendLimitFor({
        betaMonthlyLimit: null,
        extraVolumeBlocks: 0,
        plan: "pro",
        status: "trialing",
      }),
      10_000
    );

    assert.strictEqual(
      monthlySendLimitFor({
        betaMonthlyLimit: null,
        extraVolumeBlocks: 0,
        plan: "pro",
        status: "beta",
      }),
      1_000_000
    );

    assert.strictEqual(
      monthlySendLimitFor({
        betaMonthlyLimit: 250_000,
        extraVolumeBlocks: 0,
        plan: "pro",
        status: "beta",
      }),
      250_000
    );

    assert.strictEqual(
      monthlySendLimitFor({
        betaMonthlyLimit: null,
        extraVolumeBlocks: 0,
        plan: "pro",
        status: "active",
      }),
      1_000_000
    );

    assert.strictEqual(
      monthlySendLimitFor({
        betaMonthlyLimit: null,
        extraVolumeBlocks: 2,
        plan: "scale",
        status: "active",
      }),
      30_000_000
    );

    assert.strictEqual(
      monthlySendLimitFor({
        betaMonthlyLimit: null,
        extraVolumeBlocks: 1,
        plan: "agency",
        status: "active",
      }),
      20_000_000
    );

    assert.strictEqual(
      perOrganizationMonthlySendLimitFor({
        betaMonthlyLimit: null,
        extraVolumeBlocks: 1,
        plan: "agency",
        status: "active",
      }),
      1_000_000
    );

    assert.strictEqual(softBufferLimitFor(10_000), 11_000);
    assert.strictEqual(softBufferLimitFor(1_000_000), 1_100_000);
    assert.strictEqual(softBufferLimitFor(10_000_000), 11_000_000);
    assert.strictEqual(softBufferLimitFor(20_000_000), 22_000_000);

    assert.strictEqual(organizationLimitFor("pro", 0, "trialing"), 2);
    assert.strictEqual(organizationLimitFor("pro", 0, "beta"), 2);
    assert.strictEqual(organizationLimitFor("pro", 0, "active"), 1);
    assert.strictEqual(organizationLimitFor("pro", 0, "read_only"), 1);
    assert.strictEqual(organizationLimitFor("scale", 0, "active"), 1);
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

    assert.strictEqual(excessOrganizationsAfterCheckout("agency", 5), 0);
    assert.strictEqual(excessOrganizationsAfterCheckout("agency", 7), 2);
    assert.strictEqual(excessOrganizationsAfterCheckout("pro", 2), 1);
  });

  it("renders 80% and 100% billing usage alert emails with escaped values and /billing link", () => {
    const alert80 = billingUsageAlertEmailContent({
      allowance: 1_000_000,
      appOrigin: "https://app.mailquilt.example",
      billingUrl: "https://app.mailquilt.example/billing",
      organizationName: "Acme <HQ>",
      plan: "pro",
      scope: "account",
      sentCount: 800_000,
      softBufferLimit: 1_100_000,
      status: "active",
      threshold: 80,
    });

    assert.strictEqual(alert80.subject, billingUsageAlertEmailSubject(80));
    assert.include(alert80.html, "800,000");
    assert.include(alert80.html, "1,000,000");
    assert.include(alert80.html, "1,100,000");
    assert.include(alert80.html, "Upgrade to Scale");
    assert.include(
      alert80.html,
      'href="https://app.mailquilt.example/billing"'
    );
    assert.include(alert80.text, "never silently auto-charges");

    const alert100 = billingUsageAlertEmailContent({
      allowance: 1_000_000,
      appOrigin: "https://app.mailquilt.example",
      billingUrl: "https://app.mailquilt.example/billing",
      organizationName: "Client <One>",
      plan: "agency",
      scope: "organization",
      sentCount: 1_000_000,
      softBufferLimit: 1_100_000,
      status: "active",
      threshold: 100,
    });

    assert.strictEqual(alert100.subject, billingUsageAlertEmailSubject(100));
    assert.notInclude(alert100.html, "<One>");
    assert.include(alert100.html, "Client &lt;One&gt;");
    assert.notInclude(alert100.html, "+$150/mo");
    assert.include(alert100.html, "fixed 1M emails/month cap");
    assert.include(alert100.text, "https://app.mailquilt.example/billing");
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
});
