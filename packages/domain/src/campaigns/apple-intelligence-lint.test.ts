import { describe, expect, it } from "vitest";

import { lintAppleIntelligenceOpening } from "./apple-intelligence-lint.ts";
import { withPreheaderHtml } from "./campaign-preheader.ts";

describe(lintAppleIntelligenceOpening, () => {
  it("returns no warnings for emails that open with live text or a small header logo followed by live text", () => {
    expect(
      lintAppleIntelligenceOpening(
        "<html><head><title>Newsletter</title></head><body><h1>Spring roast is ready</h1><p>Fresh lots arrive Friday.</p></body></html>"
      )
    ).toStrictEqual([]);

    expect(
      lintAppleIntelligenceOpening(
        '<html><body><img src="https://cdn.example/logo.png" width="120" height="32" alt="Fernhill"><h1>Spring roast is ready</h1><img src="https://cdn.example/hero.jpg" width="600" alt="Bags"></body></html>'
      )
    ).toStrictEqual([]);

    expect(lintAppleIntelligenceOpening("   ")).toStrictEqual([]);
  });

  it("warns when an email opens with a hero image before any visible live text, ignoring hidden preheaders and head tags", () => {
    const htmlWithHiddenPreheader = withPreheaderHtml(
      '<html><head><style>.x{color:red}</style><title>Sale</title></head><body><!-- hero --><img src="https://cdn.example/hero.jpg" width="600" alt="50% off everything"><p>Shop the spring sale.</p></body></html>',
      "Hidden preview text does not count as visible opening body text"
    );

    const warnings = lintAppleIntelligenceOpening(htmlWithHiddenPreheader);

    expect(warnings.map((w) => w.code)).toStrictEqual([
      "apple-image-only-hero",
    ]);
  });

  it("warns on responsive 100%-width or unsized hero images before visible text, while ignoring 1x1 spacer pixels", () => {
    const spacerThenText = lintAppleIntelligenceOpening(
      '<img src="https://cdn.example/pixel.gif" width="1" height="1" alt=""><p>Hello subscriber!</p>'
    );

    expect(spacerThenText).toStrictEqual([]);

    const responsiveHero = lintAppleIntelligenceOpening(
      '<img src="https://cdn.example/banner.png" style="width:100%" alt="Big announcement"><p>Details below.</p>'
    );

    expect(responsiveHero.map((w) => w.code)).toStrictEqual([
      "apple-image-only-hero",
    ]);

    const unsizedHero = lintAppleIntelligenceOpening(
      '<p>&nbsp;&zwnj;</p><img src="https://cdn.example/banner.png" alt="Poster"><p>Details below.</p>'
    );

    expect(unsizedHero.map((w) => w.code)).toStrictEqual([
      "apple-image-only-hero",
    ]);
  });

  it("warns when the opening live text begins with View in browser or Having trouble viewing boilerplate", () => {
    for (const html of [
      '<p><a href="https://example.com">View in browser</a></p><h1>Weekly Dispatch</h1>',
      '<p>Having trouble viewing this email? <a href="https://example.com">Click here</a></p><p>News</p>',
      "<p>View this email in your browser</p><p>News</p>",
      "<p>View online | Forward</p><p>News</p>",
      "<p>Can't see this email? Open the web version.</p>",
    ]) {
      const warnings = lintAppleIntelligenceOpening(html);

      expect(warnings.map((w) => w.code)).toStrictEqual([
        "apple-view-in-browser-opener",
      ]);
    }
  });

  it("can report both warnings if a hero image precedes View in browser text", () => {
    const warnings = lintAppleIntelligenceOpening(
      '<img src="https://cdn.example/hero.jpg" width="600" alt="Banner"><p>View in browser</p>'
    );

    expect(warnings.map((w) => w.code)).toStrictEqual([
      "apple-image-only-hero",
      "apple-view-in-browser-opener",
    ]);
  });

  it("does not trigger View in browser warning when that text appears only in the footer", () => {
    const warnings = lintAppleIntelligenceOpening(
      '<h1>Fresh single-origin bags are roasting</h1><p>Order before Thursday.</p><footer><a href="https://example.com">View in browser</a></footer>'
    );

    expect(warnings).toStrictEqual([]);
  });

  it("treats height-only wordmark logos and empty dimension attributes with inline styles accurately", () => {
    expect(
      lintAppleIntelligenceOpening(
        '<img src="https://cdn.example/wordmark.png" height="36" alt="Fernhill"><h1>Spring roast is ready</h1>'
      )
    ).toStrictEqual([]);

    expect(
      lintAppleIntelligenceOpening(
        '<img src="https://cdn.example/wordmark.png" width="" height="" style="height: 40px" alt="Fernhill"><h1>Spring roast is ready</h1>'
      )
    ).toStrictEqual([]);

    expect(
      lintAppleIntelligenceOpening(
        '<img src="https://cdn.example/banner.png" height="240" alt="Big banner"><p>Details below.</p>'
      ).map((w) => w.code)
    ).toStrictEqual(["apple-image-only-hero"]);

    expect(
      lintAppleIntelligenceOpening(
        '<img src="https://cdn.example/banner.png" width="" style="width: 100%; height: 40px" alt="Full width"><p>Details below.</p>'
      ).map((w) => w.code)
    ).toStrictEqual(["apple-image-only-hero"]);
  });

  it("handles HTML5 abrupt comments and does not treat non-void elements or trailing slashes as self-closing", () => {
    const abruptComment = lintAppleIntelligenceOpening(
      '<!--><img src="https://cdn.example/hero.jpg" width="600" alt="Hero"><p>Body</p>'
    );

    expect(abruptComment.map((w) => w.code)).toStrictEqual([
      "apple-image-only-hero",
    ]);

    const nonVoidSelfClosing = lintAppleIntelligenceOpening(
      '<div style="display:none" data-url=https://example.com/>Hidden preview text</div><img src="https://cdn.example/hero.jpg" width="600" alt="Hero"><p>Body</p>'
    );

    expect(nonVoidSelfClosing.map((w) => w.code)).toStrictEqual([
      "apple-image-only-hero",
    ]);
  });
});
