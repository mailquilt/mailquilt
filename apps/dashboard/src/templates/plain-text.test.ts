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
      "<p>Visible &amp; clear</p>",
    ].join("");

    expect(estimatePlainText(html)).toBe("Visible & clear");
  });
});
