import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  AcquisitionAttributionSchema,
  buildAcquisitionAttribution,
  classifyAcquisitionChannel,
  sanitizeLandingPath,
  sanitizeReferrerHost,
} from "./acquisition-attribution.ts";

describe("acquisition attribution", () => {
  it("classifies AI search, organic search, developer, social, campaign, referral, and direct traffic", () => {
    const cases = [
      [{ referrerHost: "chatgpt.com" }, "ai_search"],
      [{ referrerHost: "perplexity.ai" }, "ai_search"],
      [{ referrerHost: "claude.ai" }, "ai_search"],
      [{ referrerHost: "gemini.google.com" }, "ai_search"],
      [{ referrerHost: "copilot.microsoft.com" }, "ai_search"],
      [{ referrerHost: "www.meta.ai" }, "ai_search"],
      [{ utmSource: "chatgpt.com" }, "ai_search"],
      [{ utmSource: "perplexity" }, "ai_search"],
      [{ referrerHost: "www.google.co.uk" }, "organic_search"],
      [{ referrerHost: "bing.com" }, "organic_search"],
      [{ referrerHost: "github.com" }, "developer"],
      [{ referrerHost: "news.ycombinator.com" }, "developer"],
      [{ referrerHost: "www.reddit.com" }, "social"],
      [{ referrerHost: "youtube.com" }, "social"],
      [{ referrerHost: "example.org" }, "referral"],
      [{ utmSource: "newsletter" }, "campaign"],
      [{}, "direct"],
    ] as const;

    expect(
      cases.map(([input]) => classifyAcquisitionChannel(input))
    ).toStrictEqual(cases.map(([, expected]) => expected));
  });

  it("sanitizes landing paths and referrer hosts while stripping query strings and credentials", () => {
    expect(sanitizeLandingPath("/compare/klaviyo?utm_source=x#receipt")).toBe(
      "/compare/klaviyo"
    );
    expect(sanitizeLandingPath("https://evil.example/foo")).toBeNull();
    expect(
      sanitizeReferrerHost("https://Perplexity.AI/search?q=mailquilt")
    ).toBe("perplexity.ai");
    expect(sanitizeReferrerHost("localhost")).toBeNull();
  });

  it("builds a schema-valid attribution payload and returns null when empty", () => {
    expect(buildAcquisitionAttribution({})).toBeNull();
    expect(
      buildAcquisitionAttribution({
        selfReportedSource: "\0   \0",
        utmSource: "\0   \0",
      })
    ).toBeNull();

    const built = buildAcquisitionAttribution({
      landingPath: "/compare/mailchimp?ref=test",
      referrerHost: "https://chatgpt.com/c/1234",
      selfReportedSource: "  Recommended by ChatGPT when comparing SES tools ",
      utmCampaign: "spring",
      utmMedium: "organic",
      utmSource: "chatgpt",
    });

    expect(built).toStrictEqual({
      channel: "ai_search",
      landingPath: "/compare/mailchimp",
      referrerHost: "chatgpt.com",
      selfReportedSource: "Recommended by ChatGPT when comparing SES tools",
      utmCampaign: "spring",
      utmMedium: "organic",
      utmSource: "chatgpt",
    });

    expect(
      Schema.decodeUnknownSync(AcquisitionAttributionSchema)(built)
    ).toStrictEqual(built);
  });
});
