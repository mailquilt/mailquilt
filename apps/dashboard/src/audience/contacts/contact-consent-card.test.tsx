import { ConsentEvent, Contact } from "@repo/domain";
import { cleanup, render, screen } from "@testing-library/react";
import { DateTime, Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";

import { makeContactFixture } from "../audience.fixture.ts";
import { ContactConsentCard } from "./contact-consent-card.tsx";

const decodeContact = Schema.decodeUnknownSync(Contact);
const decodeConsentEvent = Schema.decodeUnknownSync(ConsentEvent);

const makeContact = () =>
  decodeContact({
    ...makeContactFixture(),
    createdAt: DateTime.makeUnsafe("2026-11-21T09:00:00.000Z"),
  });

const makeEvent = (
  id: number,
  overrides: Partial<{
    readonly consentArtifactId: string | null;
    readonly ipAddress: string | null;
    readonly userAgent: string | null;
    readonly utm: Record<string, string> | null;
  }> = {}
) =>
  decodeConsentEvent({
    action: "subscribed",
    consentArtifactId: null,
    id,
    ipAddress: null,
    listId: "lst_01h455vb4pex5vsknk084sn02q",
    listName: "Weekly news",
    occurredAt: DateTime.makeUnsafe("2026-12-01T10:00:00.000Z"),
    source: "signup-form",
    userAgent: null,
    utm: null,
    ...overrides,
  });

describe(ContactConsentCard, () => {
  afterEach(cleanup);

  it("formats term, content, and referrer UTM proof fields instead of Recorded internally", () => {
    const contact = makeContact();

    const events = [
      makeEvent(1, {
        utm: {
          content: "hero-cta",
          referrer: "https://example.org",
          term: "newsletter",
        },
      }),
    ];

    render(
      <ContactConsentCard
        contact={contact}
        events={events}
        exporting={false}
        onExportJson={() => {}}
      />
    );

    expect(
      screen.getByText(
        "term: newsletter, content: hero-cta, referrer: https://example.org"
      )
    ).toBeDefined();
    expect(screen.queryByText("Recorded internally")).toBeNull();
  });

  it("renders exportError inside the consent card near Export JSON", () => {
    const contact = makeContact();

    render(
      <ContactConsentCard
        contact={contact}
        events={[makeEvent(1)]}
        exportError="Server unavailable. Try again."
        exporting={false}
        onExportJson={() => {}}
      />
    );

    const alert = screen.getByRole("alert");

    expect(alert.textContent).toContain("Couldn’t export contact data");
    expect(alert.textContent).toContain("Server unavailable. Try again.");
  });

  it("renders virtualized consent history rows as table rows when over threshold", () => {
    const contact = makeContact();

    const events = Array.from({ length: 28 }, (_, index) =>
      makeEvent(index + 1)
    );

    render(
      <ContactConsentCard
        contact={contact}
        events={events}
        exporting={false}
        onExportJson={() => {}}
      />
    );

    const table = screen.getByRole("table", { name: "Consent history" });

    expect(table.getAttribute("aria-rowcount")).toBe("29");
    expect(
      screen
        .getAllByRole("row")
        .filter((row) => row.querySelectorAll('[role="cell"]').length > 0)
        .length
    ).toBeGreaterThan(0);
  });
});
