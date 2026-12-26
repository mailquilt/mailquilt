import { describe, expect, it } from "vitest";

import {
  normalizePreheaderText,
  renderPreheaderHtmlBlock,
  withPreheaderHtml,
} from "./campaign-preheader.ts";

describe("campaign preheader injection", () => {
  it("returns HTML unchanged when preheader is null or whitespace", () => {
    const html = "<html><body><p>Hello</p></body></html>";

    expect(withPreheaderHtml(html, null)).toBe(html);
    expect(withPreheaderHtml(html, "   ")).toBe(html);
    expect(renderPreheaderHtmlBlock("  \n ")).toBe("");
    expect(normalizePreheaderText("  Fresh beans \n this week  ")).toBe(
      "Fresh beans   this week"
    );
  });

  it("injects an HTML-escaped hidden preview block immediately after the opening body tag", () => {
    const html =
      '<!doctype html><html><head><title>News</title></head><!-- <body> -->\n<body class="mail"><p>Body text</p></body></html>';

    const injected = withPreheaderHtml(html, 'Save <20%> & "more"');

    expect(injected).toContain(
      '<body class="mail"><div data-mailquilt-preheader="true" style="display:none;max-height:0;max-width:0;opacity:0;overflow:hidden;font-size:1px;line-height:1px;color:transparent;mso-hide:all">Save &lt;20%&gt; &amp; &quot;more&quot;&#847;&zwnj;&nbsp;'
    );
    expect(injected).toContain("</div><p>Body text</p>");
    expect(injected.indexOf("<!-- <body> -->")).toBeLessThan(
      injected.indexOf('data-mailquilt-preheader="true"')
    );
  });

  it("prepends the hidden preview block when the HTML has no body tag", () => {
    const injected = withPreheaderHtml("<p>Hello world</p>", "Quick update");

    expect(
      injected.startsWith('<div data-mailquilt-preheader="true"')
    ).toBeTruthy();
    expect(injected.endsWith("<p>Hello world</p>")).toBeTruthy();
  });
});
