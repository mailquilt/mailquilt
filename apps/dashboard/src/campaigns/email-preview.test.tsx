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
});
