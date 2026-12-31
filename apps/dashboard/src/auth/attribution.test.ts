import { afterEach, describe, expect, it } from "vitest";

import {
  captureFirstTouchAttribution,
  clearFirstTouchAttribution,
  readFirstTouchAttribution,
} from "./attribution.ts";

describe("hosted first-touch attribution storage", () => {
  afterEach(() => {
    clearFirstTouchAttribution();
  });

  it("captures query params once and preserves first-touch over subsequent visits", () => {
    const first = captureFirstTouchAttribution(
      "https://app.mailquilt.com/sign-up?mq_lp=%2Fcompare%2Fklaviyo&mq_ref=chatgpt.com&utm_source=chatgpt&utm_medium=organic",
      "https://mailquilt.com/compare/klaviyo"
    );

    expect(first).toStrictEqual({
      landingPath: "/compare/klaviyo",
      referrerHost: "chatgpt.com",
      utmCampaign: null,
      utmMedium: "organic",
      utmSource: "chatgpt",
    });

    const second = captureFirstTouchAttribution(
      "https://app.mailquilt.com/sign-up?mq_lp=%2Fpricing&mq_ref=google.com",
      "https://google.com"
    );

    expect(second).toStrictEqual(first);
    expect(readFirstTouchAttribution()).toStrictEqual(first);
  });

  it("falls back to external document.referrer when mq_ref is absent and ignores same-host referrer", () => {
    const captured = captureFirstTouchAttribution(
      "https://app.mailquilt.com/sign-up",
      "https://perplexity.ai/search?q=mailquilt"
    );

    expect(captured).toStrictEqual({
      landingPath: null,
      referrerHost: "perplexity.ai",
      utmCampaign: null,
      utmMedium: null,
      utmSource: null,
    });

    clearFirstTouchAttribution();

    expect(
      captureFirstTouchAttribution(
        "https://app.mailquilt.com/sign-up",
        "https://app.mailquilt.com/sign-in"
      )
    ).toBeNull();

    expect(
      captureFirstTouchAttribution(
        "https://app.mailquilt.com/sign-up",
        "https://mailquilt.com/pricing"
      )
    ).toBeNull();

    expect(
      captureFirstTouchAttribution(
        "https://app.mailquilt.com/sign-up?mq_lp=%2Fcompare%2Fklaviyo&utm_source=chatgpt.com",
        "https://mailquilt.com/compare/klaviyo"
      )
    ).toStrictEqual({
      landingPath: "/compare/klaviyo",
      referrerHost: null,
      utmCampaign: null,
      utmMedium: null,
      utmSource: "chatgpt.com",
    });
  });

  it("ignores same-site mq_ref values, strips NUL-wrapped whitespace, and keeps distinct ccTLD hosts", () => {
    expect(
      captureFirstTouchAttribution(
        "https://app.mailquilt.com/sign-up?mq_ref=app.mailquilt.com&utm_source=%00%20%00",
        ""
      )
    ).toBeNull();

    expect(
      captureFirstTouchAttribution(
        "https://mailquilt.co.uk/sign-up",
        "https://google.co.uk/search?q=mailquilt"
      )
    ).toStrictEqual({
      landingPath: null,
      referrerHost: "google.co.uk",
      utmCampaign: null,
      utmMedium: null,
      utmSource: null,
    });
  });
});
