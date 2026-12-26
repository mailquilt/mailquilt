import { DateTime } from "effect";
import { describe, expect, it } from "vitest";

import {
  classifyClickEvent,
  isAutomationJa4,
  isScannerUserAgent,
  parseAsnHeader,
} from "./nhi-classifier.ts";

const SENT_AT = DateTime.makeUnsafe("2026-12-26T10:00:00.000Z");

const atOffsetMs = (offsetMs: number) =>
  DateTime.makeUnsafe(DateTime.toEpochMillis(SENT_AT) + offsetMs);

const CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

describe(classifyClickEvent, () => {
  it("classifies a normal human click with zero risk signals as human", () => {
    const result = classifyClickEvent({
      clickedAt: atOffsetMs(45_000),
      sentAt: SENT_AT,
      signals: { userAgent: CHROME_UA },
    });

    expect(result).toStrictEqual({
      botReasons: [],
      botScore: 0,
      classification: "human",
    });
  });

  it("classifies pre-delivery hits (clickedAt < sentAt) as bot", () => {
    const result = classifyClickEvent({
      clickedAt: atOffsetMs(-500),
      sentAt: SENT_AT,
      signals: { userAgent: CHROME_UA },
    });

    expect(result).toStrictEqual({
      botReasons: ["pre_delivery_click"],
      botScore: 60,
      classification: "bot",
    });
  });

  it("tiers delivery-to-click latency across <3s (review), 3-5s (human alone), and >=5s (zero)", () => {
    const ultraFast = classifyClickEvent({
      clickedAt: atOffsetMs(1500),
      sentAt: SENT_AT,
      signals: { userAgent: CHROME_UA },
    });

    const fast = classifyClickEvent({
      clickedAt: atOffsetMs(4000),
      sentAt: SENT_AT,
      signals: { userAgent: CHROME_UA },
    });

    const normal = classifyClickEvent({
      clickedAt: atOffsetMs(5000),
      sentAt: SENT_AT,
      signals: { userAgent: CHROME_UA },
    });

    expect({ fast, normal, ultraFast }).toStrictEqual({
      fast: {
        botReasons: ["fast_click"],
        botScore: 15,
        classification: "human",
      },
      normal: {
        botReasons: [],
        botScore: 0,
        classification: "human",
      },
      ultraFast: {
        botReasons: ["ultra_fast_click"],
        botScore: 35,
        classification: "review",
      },
    });
  });

  it.each([
    { label: "Purpose: prefetch", signals: { purpose: "prefetch" } },
    {
      label: "Sec-Purpose: prefetch;prerender",
      signals: { secPurpose: "prefetch;prerender" },
    },
    { label: "X-Purpose: preview", signals: { xPurpose: "preview" } },
    { label: "X-Moz: prefetch", signals: { xMoz: "prefetch" } },
  ])("classifies $label as bot", ({ signals }) => {
    const result = classifyClickEvent({
      clickedAt: atOffsetMs(30_000),
      sentAt: SENT_AT,
      signals: { ...signals, userAgent: CHROME_UA },
    });

    expect(result).toStrictEqual({
      botReasons: ["prefetch_header"],
      botScore: 65,
      classification: "bot",
    });
  });

  it.each([
    "Barracuda Sentinel Link Scanner",
    "Mimecast/1.0",
    "Proofpoint URL Defense",
    "Microsoft Office/16.0 SafeLinks",
    "Mozilla/5.0 HeadlessChrome/131.0.0.0",
    "curl/8.7.1",
    "python-requests/2.32.3",
    "Go-http-client/2.0",
    "GPTBot/1.0",
    "ClaudeBot/1.0",
    "Bytespider",
  ])("classifies known scanner/scripted/AI User-Agent %s as bot", (ua) => {
    const result = classifyClickEvent({
      clickedAt: atOffsetMs(60_000),
      sentAt: SENT_AT,
      signals: { userAgent: ua },
    });

    expect({
      isScanner: isScannerUserAgent(ua),
      result,
    }).toStrictEqual({
      isScanner: true,
      result: {
        botReasons: ["scanner_user_agent"],
        botScore: 65,
        classification: "bot",
      },
    });
  });

  it("classifies rapid multi-link bursts and adds sequential DOM-order signal", () => {
    const twoLinks = classifyClickEvent({
      clickedAt: atOffsetMs(30_000),
      recentDistinctLinkCount: 2,
      sentAt: SENT_AT,
      sequentialDomOrder: false,
      signals: { userAgent: CHROME_UA },
    });

    const rapidBurst = classifyClickEvent({
      clickedAt: atOffsetMs(30_000),
      recentDistinctLinkCount: 3,
      sentAt: SENT_AT,
      sequentialDomOrder: false,
      signals: { userAgent: CHROME_UA },
    });

    const domBurst = classifyClickEvent({
      clickedAt: atOffsetMs(30_000),
      recentDistinctLinkCount: 4,
      sentAt: SENT_AT,
      sequentialDomOrder: true,
      signals: { userAgent: CHROME_UA },
    });

    expect({ domBurst, rapidBurst, twoLinks }).toStrictEqual({
      domBurst: {
        botReasons: ["rapid_link_burst", "sequential_dom_burst"],
        botScore: 80,
        classification: "bot",
      },
      rapidBurst: {
        botReasons: ["rapid_link_burst"],
        botScore: 60,
        classification: "bot",
      },
      twoLinks: {
        botReasons: [],
        botScore: 0,
        classification: "human",
      },
    });
  });

  it("classifies canary link hits as bot and correlates same-burst clicks", () => {
    const directCanary = classifyClickEvent({
      clickedAt: atOffsetMs(30_000),
      isCanaryLink: true,
      sentAt: SENT_AT,
      signals: { userAgent: CHROME_UA },
    });

    const correlated = classifyClickEvent({
      canaryCorrelated: true,
      clickedAt: atOffsetMs(4000),
      sentAt: SENT_AT,
      signals: { userAgent: CHROME_UA },
    });

    expect({ correlated, directCanary }).toStrictEqual({
      correlated: {
        botReasons: ["canary_burst_correlated", "fast_click"],
        botScore: 65,
        classification: "bot",
      },
      directCanary: {
        botReasons: ["canary_link_hit"],
        botScore: 75,
        classification: "bot",
      },
    });
  });

  it("treats passive gateway ASN and automation JA4 as corroborating signals without penalizing normal corporate buyers", () => {
    const corporateHuman = classifyClickEvent({
      clickedAt: atOffsetMs(60_000),
      sentAt: SENT_AT,
      signals: {
        asn: "AS8075",
        ja4: "t13d1516h2_8daaf6152771_b0da82dd1658",
        userAgent: CHROME_UA,
      },
    });

    const gatewayAutomation = classifyClickEvent({
      clickedAt: atOffsetMs(60_000),
      sentAt: SENT_AT,
      signals: {
        asn: "AS8075",
        ja4: "t13d151600_8daaf6152771_b0da82dd1658",
        userAgent: CHROME_UA,
      },
    });

    expect({
      asnParsing: [
        parseAsnHeader("AS8075"),
        parseAsnHeader("8075"),
        parseAsnHeader("invalid"),
      ],
      corporateHuman,
      gatewayAutomation,
      ja4Flags: [
        isAutomationJa4("t13d1516h2_8daaf6152771_b0da82dd1658"),
        isAutomationJa4("t13d151600_8daaf6152771_b0da82dd1658"),
        isAutomationJa4("t13i1516h2_8daaf6152771_b0da82dd1658"),
        isAutomationJa4("t10d1516h2_8daaf6152771_b0da82dd1658"),
        isAutomationJa4("not-a-ja4"),
      ],
    }).toStrictEqual({
      asnParsing: [8075, 8075, null],
      corporateHuman: {
        botReasons: ["gateway_asn"],
        botScore: 25,
        classification: "human",
      },
      gatewayAutomation: {
        botReasons: ["gateway_asn", "ja4_automation"],
        botScore: 60,
        classification: "bot",
      },
      ja4Flags: [false, true, true, true, false],
    });
  });

  it("caps combined botScore at 100 when multiple strong signals fire together", () => {
    const result = classifyClickEvent({
      clickedAt: atOffsetMs(-1000),
      isCanaryLink: true,
      recentDistinctLinkCount: 5,
      sentAt: SENT_AT,
      sequentialDomOrder: true,
      signals: {
        asn: "AS26211",
        ja4: "t13i000000_000000000000_000000000000",
        secPurpose: "prefetch;prerender",
        userAgent: "Proofpoint URL Defense",
      },
    });

    expect(result).toStrictEqual({
      botReasons: [
        "canary_link_hit",
        "pre_delivery_click",
        "rapid_link_burst",
        "sequential_dom_burst",
        "prefetch_header",
        "scanner_user_agent",
        "gateway_asn",
        "ja4_automation",
      ],
      botScore: 100,
      classification: "bot",
    });
  });
});
