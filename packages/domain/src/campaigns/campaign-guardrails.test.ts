import { assert, describe, it } from "@effect/vitest";

import {
  computeSampleSize,
  evaluateDeliveryHealth,
  evaluateSampleHealth,
  exceedsComplaintRateLimit,
  exceedsHardBounceRateLimit,
  formatComplaintRate,
  formatHardBounceRate,
  isAutoPauseReason,
  isFeedbackCapableConnection,
} from "./campaign-guardrails.ts";

describe("campaign deliverability guardrails", () => {
  it("computes 5% sample size clamped to 100–1,000 and skips below 200 recipients", () => {
    assert.isNull(computeSampleSize(0));
    assert.isNull(computeSampleSize(199));
    assert.strictEqual(computeSampleSize(200), 100);
    assert.strictEqual(computeSampleSize(1000), 100);
    assert.strictEqual(computeSampleSize(2000), 100);
    assert.strictEqual(computeSampleSize(4800), 240);
    assert.strictEqual(computeSampleSize(20_000), 1000);
    assert.strictEqual(computeSampleSize(50_000), 1000);
  });

  it("gates feedback capability per connection including API webhook configuration and SMTP channels", () => {
    assert.isTrue(isFeedbackCapableConnection({ provider: "ses" }));
    assert.isFalse(
      isFeedbackCapableConnection({
        mailgun: { webhookConfigured: false },
        provider: "mailgun",
      })
    );
    assert.isTrue(
      isFeedbackCapableConnection({
        mailgun: { webhookConfigured: true },
        provider: "mailgun",
      })
    );
    assert.isFalse(
      isFeedbackCapableConnection({
        postmark: { webhookConfigured: false },
        provider: "postmark",
      })
    );
    assert.isTrue(
      isFeedbackCapableConnection({
        postmark: { webhookConfigured: true },
        provider: "postmark",
      })
    );
    assert.isFalse(
      isFeedbackCapableConnection({
        provider: "sendgrid",
        sendgrid: { webhookConfigured: false },
      })
    );
    assert.isTrue(
      isFeedbackCapableConnection({
        provider: "sendgrid",
        sendgrid: { webhookConfigured: true },
      })
    );

    assert.isFalse(
      isFeedbackCapableConnection({
        bounceMailbox: null,
        provider: "smtp",
        webhookConfigured: false,
      })
    );
    assert.isTrue(
      isFeedbackCapableConnection({
        bounceMailbox: {},
        provider: "smtp",
        webhookConfigured: false,
      })
    );
    assert.isTrue(
      isFeedbackCapableConnection({
        bounceMailbox: null,
        provider: "smtp",
        webhookConfigured: true,
      })
    );
  });

  it("identifies auto-pause reasons separately from manual pauses", () => {
    assert.isFalse(isAutoPauseReason(null));
    assert.isFalse(isAutoPauseReason("manual"));
    assert.isTrue(isAutoPauseReason("complaint-rate"));
    assert.isTrue(isAutoPauseReason("hard-bounce-rate"));
    assert.isTrue(isAutoPauseReason("sample-failed"));
  });

  it("never triggers live auto-pause below 100 sent and triggers accurately at 0.08% complaints or 2.0% hard bounces", () => {
    assert.isNull(
      evaluateDeliveryHealth({ complained: 5, hardBounced: 20, sent: 99 })
    );
    assert.isNull(
      evaluateDeliveryHealth({ complained: 1, hardBounced: 24, sent: 1251 })
    );
    assert.isNull(
      evaluateDeliveryHealth({ complained: 0, hardBounced: 1, sent: 100 })
    );

    const complaintBoundary = evaluateDeliveryHealth({
      complained: 1,
      hardBounced: 0,
      sent: 1250,
    });

    assert.strictEqual(complaintBoundary?.reason, "complaint-rate");
    assert.include(complaintBoundary?.detail ?? "", "0.08%");
    assert.include(complaintBoundary?.detail ?? "", "limit: 0.08%");

    const bounceBoundary = evaluateDeliveryHealth({
      complained: 0,
      hardBounced: 2,
      sent: 100,
    });

    assert.strictEqual(bounceBoundary?.reason, "hard-bounce-rate");
    assert.include(bounceBoundary?.detail ?? "", "2.0%");
    assert.include(bounceBoundary?.detail ?? "", "limit: 2.0%");

    assert.isFalse(exceedsComplaintRateLimit(1, 1251));
    assert.isTrue(exceedsComplaintRateLimit(1, 1250));
    assert.isFalse(exceedsHardBounceRateLimit(4, 240));
    assert.isTrue(exceedsHardBounceRateLimit(5, 240));
  });

  it("evaluates sample health and fails when all sample sends failed or rates exceed ceilings", () => {
    assert.isNull(
      evaluateSampleHealth({ complained: 0, hardBounced: 1, sent: 240 })
    );

    const allFailed = evaluateSampleHealth({
      complained: 0,
      hardBounced: 0,
      sent: 0,
    });

    assert.strictEqual(allFailed?.reason, "sample-failed");

    const bounceFailed = evaluateSampleHealth({
      complained: 0,
      hardBounced: 5,
      sent: 240,
    });

    assert.strictEqual(bounceFailed?.reason, "sample-failed");
    assert.include(bounceFailed?.detail ?? "", "2.1%");
    assert.include(bounceFailed?.detail ?? "", "limit: 2.0%");

    const complaintFailed = evaluateSampleHealth({
      complained: 1,
      hardBounced: 0,
      sent: 240,
    });

    assert.strictEqual(complaintFailed?.reason, "sample-failed");
    assert.include(complaintFailed?.detail ?? "", "0.42%");
    assert.include(complaintFailed?.detail ?? "", "limit: 0.08%");
  });

  it("formats complaint and hard-bounce percentages consistently", () => {
    assert.strictEqual(formatComplaintRate(0, 240), "0.0%");
    assert.strictEqual(formatComplaintRate(4, 1420), "0.28%");
    assert.strictEqual(formatHardBounceRate(0, 240), "0.0%");
    assert.strictEqual(formatHardBounceRate(87, 1420), "6.1%");
  });
});
