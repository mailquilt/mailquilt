import { withPreheaderHtml } from "@repo/domain";
import { describe, expect, it } from "vitest";

import { estimatePlainText } from "./plain-text.ts";

describe(estimatePlainText, () => {
  it("keeps text after attributes and comments containing greater-than signs", () => {
    const html = [
      "<!-- promo > banner <p>hidden comment</p> -->",
      '<p title="1 > 0">Hello</p>',
      '<a href="https://example.com" data-expr="a > b">Read more</a>',
    ].join("");

    expect(estimatePlainText(html)).toBe("Hello\nRead more");
  });

  it("does not swallow content after self-closing style, script, title, or noscript tags", () => {
    const html = "<style/><script/><title/><noscript/><p>Visible body</p>";

    expect(estimatePlainText(html)).toBe("Visible body");
  });

  it("omits elements hidden with inline display: none including nested elements", () => {
    const html = [
      '<div style="display: none; max-height: 0"><div>Preheader</div> Hidden tail</div>',
      '<span style="DISPLAY:NONE">Secret</span>',
      '<span style="display: none !important">Important secret</span>',
      "<p>Visible &amp; clear</p>",
    ].join("");

    expect(estimatePlainText(html)).toBe("Visible & clear");
  });

  it("exits raw-text tags even when CSS or JS contains quotes and angle brackets", () => {
    const html = [
      '<style>.a::before { content: "<"; }</style>',
      '<script>const x = "<";</script>',
      "<p>Hello</p>",
    ].join("");

    expect(estimatePlainText(html)).toBe("Hello");
  });

  it("ignores style text inside non-style attributes and quoted attribute values", () => {
    const html = [
      '<div data-style="display: none">Visible data-style</div>',
      `<div title='style="display: none"'>Visible title</div>`,
    ].join("");

    expect(estimatePlainText(html)).toBe("Visible data-style\n\nVisible title");
  });

  it("hides elements with numeric/hex entity-obfuscated display:none styles and stops cleanly on unclosed tags", () => {
    const obfuscated = [
      '<span style="&#100;isplay:none">Decimal hidden</span>',
      '<div style="&#x64;isplay:&#x6e;one !important">Hex hidden</div>',
      "<p>Safe body</p><div unclosed",
    ].join("");

    expect(estimatePlainText(obfuscated)).toBe("Safe body");
  });

  it("handles abrupt HTML comments and --!> closers without swallowing trailing text", () => {
    expect(estimatePlainText("<!--><p>Hello</p>")).toBe("Hello");
    expect(estimatePlainText("<!---><p>Hello</p>")).toBe("Hello");
    expect(estimatePlainText("<!-- x --!><p>Hello</p>")).toBe("Hello");
  });

  it("omits injected Mailquilt preheader blocks and hidden padding from plain text", () => {
    const html = withPreheaderHtml(
      "<html><body><h1>Spring release</h1><p>Fresh beans are ready.</p></body></html>",
      "Roasting Friday — order early"
    );

    expect(estimatePlainText(html)).toBe(
      "Spring release\n\nFresh beans are ready."
    );
  });
});
