import { Organization } from "@repo/domain";
import { render, screen } from "@testing-library/react";
import { DateTime, Schema } from "effect";
import { describe, expect, it } from "vitest";

import { ACME } from "../organizations/test-organizations.tsx";
import { AppleLintNotice } from "./apple-lint-notice.tsx";
import { EmailClipMeter } from "./email-clip-meter.tsx";

const ORG = Schema.decodeUnknownSync(Organization)({
  ...ACME,
  trackingDomain: "track.fernhillcoffee.com",
  trackingDomainVerifiedAt: DateTime.makeUnsafe("2026-01-02T00:00:00Z"),
});

describe(EmailClipMeter, () => {
  it("stays quiet when HTML is empty and shows healthy status for small emails", () => {
    const { container, rerender } = render(
      <EmailClipMeter
        html=""
        organization={ORG}
        trackClicks={false}
        trackOpens={false}
      />
    );

    expect(container.textContent).toBe("");

    rerender(
      <EmailClipMeter
        html="<p>Short update</p>"
        organization={ORG}
        preheader="Quick preview"
        trackClicks
        trackOpens
      />
    );

    expect(screen.getByText(/Within Gmail clip limit/u)).toBeTruthy();
    expect(screen.queryByText(/Gmail will clip/u)).toBeNull();
  });

  it("warns when click-tracking expansion pushes delivered size over Gmail's 102 KB clip limit", () => {
    const links = Array.from(
      { length: 40 },
      (_, index) => `<a href="https://example.com/item/${index}">Item</a>`
    ).join("");

    const html = `<html><body><p>${"a".repeat(94_000)}</p>${links}</body></html>`;

    const { rerender } = render(
      <EmailClipMeter
        html={html}
        organization={ORG}
        trackClicks={false}
        trackOpens={false}
      />
    );

    expect(
      screen.getByText(/Approaching Gmail’s 102 KB clip limit/u)
    ).toBeTruthy();

    rerender(
      <EmailClipMeter html={html} organization={ORG} trackClicks trackOpens />
    );

    expect(screen.getByText(/Gmail will clip this email/u)).toBeTruthy();
    expect(screen.getByText(/40 tracked links/u)).toBeTruthy();
  });

  it("announces only status-tier transitions via aria-live without wrapping the banner in output", () => {
    const html = `<html><body><p>${"a".repeat(94_000)}</p></body></html>`;

    const { container, rerender } = render(
      <EmailClipMeter
        html={html}
        organization={ORG}
        trackClicks={false}
        trackOpens={false}
      />
    );

    const liveRegion = container.querySelector('[aria-live="polite"]');

    expect(container.querySelector("output")).toBeNull();
    expect(liveRegion?.textContent).toBe("Near 102 KB clip limit");

    rerender(
      <EmailClipMeter
        html={`<html><body><p>${"a".repeat(106_000)}</p></body></html>`}
        organization={ORG}
        trackClicks={false}
        trackOpens={false}
      />
    );

    expect(liveRegion?.textContent).toBe("Over 102 KB, Gmail will clip");

    rerender(
      <EmailClipMeter
        html="<p>Trimmed back</p>"
        organization={ORG}
        trackClicks={false}
        trackOpens={false}
      />
    );

    expect(liveRegion?.textContent).toBe("Within Gmail clip limit");
  });

  it("includes organization recipientLocale and legalFooter bytes in the Gmail clip estimate", () => {
    const germanOrg = Schema.decodeUnknownSync(Organization)({
      ...ORG,
      legalFooter: "Impressum: Fernhill GmbH · ".repeat(60),
      recipientLocale: "de",
    });

    const html = `<html><body><p>${"a".repeat(102_800)}</p></body></html>`;

    const { rerender } = render(
      <EmailClipMeter
        html={html}
        organization={ORG}
        trackClicks={false}
        trackOpens={false}
      />
    );

    expect(
      screen.getByText(/Approaching Gmail’s 102 KB clip limit/u)
    ).toBeTruthy();

    rerender(
      <EmailClipMeter
        html={html}
        organization={germanOrg}
        trackClicks={false}
        trackOpens={false}
      />
    );

    expect(screen.getByText(/Gmail will clip this email/u)).toBeTruthy();
  });
});

describe(AppleLintNotice, () => {
  it("renders nothing for clean opening live text and warns on image-only hero and view-in-browser openers", () => {
    const { container, rerender } = render(
      <AppleLintNotice html="<html><body><h1>Spring roast</h1><p>Fresh lots available now.</p></body></html>" />
    );

    expect(container.textContent).toBe("");

    rerender(
      <AppleLintNotice html='<html><body><img src="https://example.com/hero.jpg" width="600" height="320" alt="Sale" /><p>Details below.</p></body></html>' />
    );

    expect(
      screen.getByText(/Starts with an image before any text/iu)
    ).toBeTruthy();

    rerender(
      <AppleLintNotice html='<html><body><p><a href="https://example.com/web">View in browser</a></p><img src="https://example.com/hero.jpg" width="600" height="320" alt="Sale" /></body></html>' />
    );

    expect(
      screen.getByText(/Opens with “View in browser” boilerplate/u)
    ).toBeTruthy();
  });
});
