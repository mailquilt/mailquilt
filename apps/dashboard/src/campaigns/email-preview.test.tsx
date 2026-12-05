import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { EmailPreview } from "./email-preview.tsx";

const EMAIL_WITH_LINKS =
  '<!DOCTYPE html><html><head><base href="https://evil.example/" target="_top"></head><body><a href="https://example.com/offer" target="_blank">Read more</a><map name="m"><area href="https://example.com/map" target="_parent" /></map></body></html>';

describe("email preview", () => {
  afterEach(() => {
    cleanup();
  });

  it("neutralizes links in srcDoc before load while keeping sandbox allow-same-origin", () => {
    render(<EmailPreview html={EMAIL_WITH_LINKS} />);

    const frame = screen.getByTitle("Preview of the email");

    expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");

    const srcDoc = frame.getAttribute("srcdoc") ?? "";
    const parsed = new DOMParser().parseFromString(srcDoc, "text/html");
    const link = parsed.querySelector("a");
    const area = parsed.querySelector("area");
    const base = parsed.querySelector("base");

    expect(srcDoc).not.toContain("https://example.com");
    expect(srcDoc).not.toContain("https://evil.example");
    expect({
      areaHref: area?.getAttribute("href"),
      areaTarget: area?.getAttribute("target"),
      baseHref: base?.getAttribute("href"),
      baseTarget: base?.getAttribute("target"),
      linkHref: link?.getAttribute("href"),
      linkTarget: link?.getAttribute("target"),
    }).toStrictEqual({
      areaHref: "#",
      areaTarget: null,
      baseHref: null,
      baseTarget: null,
      linkHref: "#",
      linkTarget: null,
    });
  });

  it("strips meta refresh tags case-insensitively and neutralizes SVG xlink:href links", () => {
    const html =
      '<!DOCTYPE html><html><head><meta http-equiv="Refresh" content="0;url=https://evil.example/a"><meta http-equiv="REFRESH" content="1;url=https://evil.example/b"><meta charset="utf-8"></head><body><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><a xlink:href="https://evil.example/svg" target="_top"><text>Click</text></a></svg></body></html>';

    render(<EmailPreview html={html} />);

    const frame = screen.getByTitle("Preview of the email");
    const srcDoc = frame.getAttribute("srcdoc") ?? "";
    const parsed = new DOMParser().parseFromString(srcDoc, "text/html");
    const svgLink = parsed.querySelector("svg a");

    expect(srcDoc).not.toContain("https://evil.example");
    expect({
      charsetMetaPresent: parsed.querySelector("meta[charset]") !== null,
      httpEquivCount: parsed.querySelectorAll("meta[http-equiv]").length,
      svgHref: svgLink?.getAttribute("href"),
      svgTarget: svgLink?.getAttribute("target"),
      svgXlinkHref: svgLink?.getAttribute("xlink:href"),
    }).toStrictEqual({
      charsetMetaPresent: true,
      httpEquivCount: 0,
      svgHref: "#",
      svgTarget: null,
      svgXlinkHref: null,
    });
  });

  it("injects dark preview styles into <head> via DOMParser without breaking DOCTYPE", () => {
    const html = "<!DOCTYPE html><p>Hello dark mode</p>";

    render(<EmailPreview dark html={html} />);

    const frame = screen.getByTitle("Preview of the email");
    const srcDoc = frame.getAttribute("srcdoc") ?? "";

    expect(srcDoc.startsWith("<!DOCTYPE html>")).toBeTruthy();

    const parsed = new DOMParser().parseFromString(srcDoc, "text/html");
    const firstHeadChild = parsed.head.firstElementChild;

    expect(firstHeadChild?.tagName).toBe("STYLE");
    expect(firstHeadChild?.textContent).toContain("color-scheme:dark");
    expect(parsed.body.textContent).toContain("Hello dark mode");
  });
});
