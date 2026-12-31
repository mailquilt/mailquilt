import { describe, expect, it } from "vitest";

import {
  GMAIL_CLIP_BYTES,
  GMAIL_WARN_BYTES,
  TRACKING_PIXEL_AND_FOOTER_BYTES,
  TRACKING_REWRITE_BYTES_PER_LINK,
  analyzeEmailHtml,
  buildClippedSampleHtml,
  buildHealthySampleHtml,
  formatKb,
} from "./clip-checker.ts";

describe("Gmail 102 KB clip checker analyzer", () => {
  it("reports empty verdict and zero tracking delta for empty input", () => {
    const result = analyzeEmailHtml("", true);

    expect(result).toStrictEqual({
      base64Count: 0,
      charCount: 0,
      deliveredBytes: 0,
      drivers: [],
      headroomBytes: GMAIL_CLIP_BYTES,
      linkCount: 0,
      percentOfLimit: 0,
      rawBytes: 0,
      svgCount: 0,
      trackingDeltaBytes: 0,
      verdict: "empty",
    });
  });

  it("counts exact UTF-8 multibyte bytes instead of string length", () => {
    const html = "<p>Café ☕ 日本語</p>";
    const expectedBytes = new TextEncoder().encode(html).length;
    const result = analyzeEmailHtml(html, false);

    expect({
      charCount: result.charCount,
      deliveredBytes: result.deliveredBytes,
      rawBytes: result.rawBytes,
    }).toStrictEqual({
      charCount: html.length,
      deliveredBytes: expectedBytes,
      rawBytes: expectedBytes,
    });
  });

  it("adds click-tracking rewrite and footer overhead when toggle is enabled", () => {
    const html =
      '<div><a href="https://a.example">A</a><a href="https://b.example">B</a></div>';

    const withTracking = analyzeEmailHtml(html, true);
    const withoutTracking = analyzeEmailHtml(html, false);

    const expectedDelta =
      2 * TRACKING_REWRITE_BYTES_PER_LINK + TRACKING_PIXEL_AND_FOOTER_BYTES;

    expect({
      delta: withTracking.trackingDeltaBytes,
      deliveredDiff:
        withTracking.deliveredBytes - withoutTracking.deliveredBytes,
      linkCount: withTracking.linkCount,
      withoutDelta: withoutTracking.trackingDeltaBytes,
    }).toStrictEqual({
      delta: expectedDelta,
      deliveredDiff: expectedDelta,
      linkCount: 2,
      withoutDelta: 0,
    });
  });

  it("detects warning and clip thresholds accurately", () => {
    const warnHtml = "a".repeat(GMAIL_WARN_BYTES);
    const warnResult = analyzeEmailHtml(warnHtml, false);

    const overHtml = "a".repeat(GMAIL_CLIP_BYTES + 2048);
    const overResult = analyzeEmailHtml(overHtml, false);

    expect({
      overHeadroom: overResult.headroomBytes,
      overVerdict: overResult.verdict,
      warnHeadroom: warnResult.headroomBytes,
      warnVerdict: warnResult.verdict,
    }).toStrictEqual({
      overHeadroom: -2048,
      overVerdict: "clip",
      warnHeadroom: GMAIL_CLIP_BYTES - GMAIL_WARN_BYTES,
      warnVerdict: "warning",
    });
  });

  it("identifies and sorts inline styles, style blocks, MSO comments, and embedded assets", () => {
    const html = [
      "<style>body{margin:0;padding:0;}</style>",
      "<!--[if mso]><table width='600'><tr><td>Hi</td></tr></table><![endif]-->",
      '<p style="color:#111113;font-size:16px;line-height:24px;">Hello</p>',
      '<img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB" alt="" />',
      '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>',
    ].join("\n");

    const result = analyzeEmailHtml(html, false);
    const driverIds = new Set(result.drivers.map((driver) => driver.id));

    expect({
      base64Count: result.base64Count,
      hasAllDrivers:
        driverIds.has("inline-style") &&
        driverIds.has("style-blocks") &&
        driverIds.has("mso-comments") &&
        driverIds.has("embedded-assets"),
      isSortedDescending: result.drivers.every((driver, idx, list) => {
        if (idx === 0) {
          return true;
        }

        const prev = list[idx - 1];

        return prev !== undefined && prev.bytes >= driver.bytes;
      }),
      svgCount: result.svgCount,
    }).toStrictEqual({
      base64Count: 1,
      hasAllDrivers: true,
      isSortedDescending: true,
      svgCount: 1,
    });
  });

  it("handles unclosed <style> or MSO tags in linear time without dropping bytes", () => {
    const unclosed = `<style>${"p{color:red;}".repeat(200)}`;
    const result = analyzeEmailHtml(unclosed, false);

    expect({
      styleDriverCount: result.drivers.find((d) => d.id === "style-blocks")
        ?.count,
      verdict: result.verdict,
    }).toStrictEqual({
      styleDriverCount: 1,
      verdict: "safe",
    });
  });

  it("keeps healthy sample near 42 KB and clipped sample near 128 KB", () => {
    const healthy = analyzeEmailHtml(buildHealthySampleHtml(), true);
    const clipped = analyzeEmailHtml(buildClippedSampleHtml(), true);

    expect({
      clippedNear128Kb:
        clipped.deliveredBytes >= 124 * 1024 &&
        clipped.deliveredBytes <= 134 * 1024,
      clippedOver102Kb: clipped.deliveredBytes > GMAIL_CLIP_BYTES,
      clippedVerdict: clipped.verdict,
      hasClippedDrivers: clipped.drivers.length >= 3,
      healthyNear42Kb:
        healthy.deliveredBytes >= 40 * 1024 &&
        healthy.deliveredBytes <= 45 * 1024,
      healthyVerdict: healthy.verdict,
    }).toStrictEqual({
      clippedNear128Kb: true,
      clippedOver102Kb: true,
      clippedVerdict: "clip",
      hasClippedDrivers: true,
      healthyNear42Kb: true,
      healthyVerdict: "safe",
    });
  });

  it("formats positive and negative KB values cleanly", () => {
    expect([
      formatKb(0),
      formatKb(42 * 1024),
      formatKb(-12.4 * 1024),
    ]).toStrictEqual(["0.0 KB", "42.0 KB", "-12.4 KB"]);
  });
});
