import { assert, describe, it } from "@effect/vitest";
import { CampaignSubject, MailAddress, StepIdSchema } from "@repo/domain";

import {
  compareOrdered,
  compareScalar,
  normalizeDraftSteps,
} from "./shared.ts";

const makeBaseSendStep = () => ({
  fromEmail: MailAddress.make("team@example.com"),
  fromName: null,
  id: StepIdSchema.make("step_send"),
  kind: "send" as const,
  nextStepId: null,
  providerConnectionId: null,
  replyTo: null,
  subject: CampaignSubject.make("Welcome"),
  text: null,
  trackClicks: true,
  trackOpens: true,
});

describe("automation branch ordered comparisons", () => {
  it("compares numeric strings numerically against numbers", () => {
    assert.isTrue(compareOrdered("10", "gt", 2));
    assert.isTrue(compareOrdered("10", "gte", 10));
    assert.isFalse(compareOrdered("2", "gt", 10));
    assert.isTrue(compareOrdered(2, "lt", "10"));
    assert.isTrue(compareOrdered(" 42.5 ", "lte", 42.5));
  });

  it("returns false when comparing non-numeric strings against numbers", () => {
    assert.isFalse(compareOrdered("abc", "gt", 2));
    assert.isFalse(compareOrdered("", "lt", 5));
    assert.isFalse(compareOrdered("   ", "gte", 0));
    assert.isFalse(compareOrdered(10, "gt", "NaN"));
    assert.isFalse(compareOrdered("Infinity", "gt", 10));
    assert.isFalse(compareOrdered(true, "gt", 0));
    assert.isFalse(compareOrdered(false, "lt", true));
  });

  it("compares ISO date strings lexicographically", () => {
    assert.isTrue(compareOrdered("2026-12-25", "gt", "2026-12-01"));
    assert.isTrue(compareOrdered("2026-12-25", "gte", "2026-12-25"));
    assert.isTrue(compareOrdered("2026-01-01", "lt", "2026-12-31"));
    assert.isFalse(compareOrdered("2026-12-25", "lt", "2026-12-01"));
    assert.isTrue(compareScalar("2026-12-25", "lte", "2026-12-25"));
  });
});

describe("automation draft step normalization", () => {
  it("renders markdown send steps when html is omitted", () => {
    const normalized = normalizeDraftSteps([
      {
        ...makeBaseSendStep(),
        format: "markdown",
        markdown: "# Hello\n\nWelcome aboard.",
      },
    ]);

    const [step] = normalized;
    assert.strictEqual(step?.kind, "send");

    if (step?.kind === "send") {
      assert.strictEqual(step.format, "markdown");
      assert.include(step.html, "Hello");
    }
  });

  it("throws descriptive errors instead of falling back to empty CampaignHtml", () => {
    assert.throws(
      () =>
        normalizeDraftSteps([
          {
            ...makeBaseSendStep(),
            format: "markdown",
            markdown: null,
          },
        ]),
      "Markdown send step is missing both markdown and html content."
    );

    assert.throws(
      () =>
        normalizeDraftSteps([
          {
            ...makeBaseSendStep(),
            format: "html",
          },
        ]),
      "HTML send step is missing html content."
    );
  });
});
