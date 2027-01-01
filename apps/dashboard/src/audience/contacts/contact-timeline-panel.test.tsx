import {
  ContactIdSchema,
  ContactTimelinePage,
  Organization,
} from "@repo/domain";
import { fireEvent, screen, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import {
  ContactTimelinePanel,
  timelineItemTone,
} from "./contact-timeline-panel.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

const PAGE_ONE = {
  items: [
    {
      automationId: null,
      automationName: null,
      automationRunId: null,
      automationStepId: null,
      botScore: 4,
      campaignId: "cmp_01h455vb4pex5vsknk084sn02q",
      campaignSubject: "Spring roast release",
      clickClassification: "human",
      id: "de:105",
      kind: "link_clicked",
      occurredAt: "2026-12-14T10:12:00.000Z",
      summary: "https://fernhillcoffee.example/spring",
      title: "Link clicked",
      url: "https://fernhillcoffee.example/spring",
    },
    {
      automationId: null,
      automationName: null,
      automationRunId: null,
      automationStepId: null,
      botScore: 92,
      campaignId: "cmp_01h455vb4pex5vsknk084sn02q",
      campaignSubject: "Spring roast release",
      clickClassification: "bot",
      id: "de:104",
      kind: "link_clicked",
      occurredAt: "2026-12-14T10:02:00.000Z",
      summary: "https://fernhillcoffee.example/unsubscribe",
      title: "Link clicked",
      url: "https://fernhillcoffee.example/unsubscribe",
    },
    {
      id: "trx:trx_01h455vb4pex5vsknk084sn02q",
      kind: "transactional_sent",
      occurredAt: "2026-12-14T09:30:00.000Z",
      status: "sent",
      subject: "Your receipt #4092",
      summary: "Your receipt #4092",
      templateId: null,
      title: "Transactional email sent",
      transactionalMessageId: "trx_01h455vb4pex5vsknk084sn02q",
    },
  ],
  nextCursor: "2026-12-14T09:30:00.000000Z~trx:trx_01h455vb4pex5vsknk084sn02q",
};

const PAGE_TWO = {
  items: [
    {
      action: "confirmed",
      consentArtifactId: "art_01h455vb4pex5vsknk084sn02q",
      consentManagerId: null,
      externalRef: null,
      metadata: null,
      id: "ce:12",
      kind: "consent_event",
      listId: "lst_01h455vb4pex5vsknk084sn02q",
      listName: "Weekly roast notes",
      occurredAt: "2026-12-12T08:15:00.000Z",
      source: "double-opt-in",
      summary: "Confirmed via double opt-in",
      title: "Confirmed subscription to Weekly roast notes",
    },
    {
      eventId: "evt_01h455vb4pex5vsknk084sn02q",
      eventName: "order_completed",
      id: "evt:evt_01h455vb4pex5vsknk084sn02q",
      kind: "contact_event",
      occurredAt: "2026-12-11T17:40:00.000Z",
      properties: { currency: "USD", total: 64 },
      source: "api",
      summary: 'currency="USD", total=64',
      title: "order_completed",
    },
  ],
  nextCursor: null,
};

const renderPanel = () =>
  renderWithOrganizations(
    <main id="main" tabIndex={-1}>
      <ContactTimelinePanel
        contactId={CONTACT_ID}
        organization={organization}
      />
    </main>
  );

describe(ContactTimelinePanel, () => {
  it("renders verified human vs filtered bot clicks, supports Load more cursor pagination, and filters by category", async () => {
    const requestedUrls: string[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(
        "*/api/organizations/:organizationId/contacts/:contactId/timeline",
        ({ request }) => {
          const url = new URL(request.url);
          requestedUrls.push(
            `${url.searchParams.get("kind")}:${url.searchParams.get("cursor") ?? ""}`
          );

          if (url.searchParams.get("kind") === "events") {
            return HttpResponse.json({
              items: [PAGE_TWO.items[1]],
              nextCursor: null,
            });
          }

          if (url.searchParams.get("cursor") !== null) {
            return HttpResponse.json(PAGE_TWO);
          }

          return HttpResponse.json(PAGE_ONE);
        }
      )
    );

    renderPanel();

    const list = await screen.findByRole("list", {
      name: "Contact activity timeline",
    });

    expect({
      hasBotBadge: within(list).queryByText("Filtered bot") !== null,
      hasHumanBadge: within(list).queryByText("Verified human") !== null,
      hasReceipt: within(list).queryByText("Your receipt #4092") !== null,
    }).toStrictEqual({
      hasBotBadge: true,
      hasHumanBadge: true,
      hasReceipt: true,
    });

    const loadMoreButton = screen.getByRole("button", {
      name: "Load more activity",
    });

    loadMoreButton.focus();
    fireEvent.click(loadMoreButton);

    const firstAppendedTitle = await screen.findByText(
      "Confirmed subscription to Weekly roast notes"
    );

    const firstAppendedItem = firstAppendedTitle.closest("li");

    expect({
      activeIsAppendedItem: document.activeElement === firstAppendedItem,
      activeIsBody: document.activeElement === document.body,
      hasLoadMore:
        screen.queryByRole("button", { name: "Load more activity" }) !== null,
      hasOrderEvent: screen.queryByText("order_completed") !== null,
    }).toStrictEqual({
      activeIsAppendedItem: true,
      activeIsBody: false,
      hasLoadMore: false,
      hasOrderEvent: true,
    });

    fireEvent.click(screen.getByRole("button", { name: "Events" }));

    await screen.findByText("order_completed");

    expect({
      hasReceiptAfterFilter: screen.queryByText("Your receipt #4092") !== null,
      requestedUrls,
    }).toStrictEqual({
      hasReceiptAfterFilter: false,
      requestedUrls: ["all:", `all:${PAGE_ONE.nextCursor}`, "events:"],
    });
  });

  it("shows empty and category-empty states with one-click reset back to All", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(
        "*/api/organizations/:organizationId/contacts/:contactId/timeline",
        () => HttpResponse.json({ items: [], nextCursor: null })
      )
    );

    renderPanel();

    const emptyAll = await screen.findByText("No activity recorded yet");
    expect(emptyAll.textContent).toBe("No activity recorded yet");

    fireEvent.click(screen.getByRole("button", { name: "Sends" }));
    const emptySends = await screen.findByText("No sends recorded yet");
    expect(emptySends.textContent).toBe("No sends recorded yet");

    const showAllButton = screen.getByRole("button", {
      name: "Show all activity",
    });

    showAllButton.focus();
    fireEvent.click(showAllButton);

    const resetAll = await screen.findByText("No activity recorded yet");
    const allFilterButton = screen.getByRole("button", { name: "All" });

    expect({
      activeIsAllFilter: document.activeElement === allFilterButton,
      resetTitle: resetAll.textContent,
    }).toStrictEqual({
      activeIsAllFilter: true,
      resetTitle: "No activity recorded yet",
    });
  });

  it("falls back to #main when the final Load more page appends no items while focused", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(
        "*/api/organizations/:organizationId/contacts/:contactId/timeline",
        ({ request }) => {
          const url = new URL(request.url);

          if (url.searchParams.get("cursor") !== null) {
            return HttpResponse.json({ items: [], nextCursor: null });
          }

          return HttpResponse.json(PAGE_ONE);
        }
      )
    );

    renderPanel();

    const loadMoreButton = await screen.findByRole("button", {
      name: "Load more activity",
    });

    loadMoreButton.focus();
    fireEvent.click(loadMoreButton);

    await screen.findByRole("list", { name: "Contact activity timeline" });

    await vi.waitFor(() => {
      expect(
        screen.queryByRole("button", { name: "Load more activity" })
      ).toBeNull();
    });

    expect(document.activeElement).toBe(screen.getByRole("main"));
  });

  it("shows LoadFailed on initial error and retries cleanly", async () => {
    let attempts = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(
        "*/api/organizations/:organizationId/contacts/:contactId/timeline",
        () => {
          attempts += 1;

          if (attempts === 1) {
            return HttpResponse.json(
              { _tag: "InternalError" },
              { status: 500 }
            );
          }

          return HttpResponse.json({ items: PAGE_TWO.items, nextCursor: null });
        }
      )
    );

    renderPanel();

    const failedHeading = await screen.findByRole("heading", {
      name: "Activity didn’t load",
    });

    expect(failedHeading.textContent).toBe("Activity didn’t load");

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    const recovered = await screen.findByText(
      "Confirmed subscription to Weekly roast notes"
    );

    expect(recovered.textContent).toBe(
      "Confirmed subscription to Weekly roast notes"
    );
  });

  it("renders distinct status chips for scheduled, cancelled, and sandbox transactional items", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(
        "*/api/organizations/:organizationId/contacts/:contactId/timeline",
        () =>
          HttpResponse.json({
            items: [
              {
                id: "trx:trx_01h455vb4pex5vsknk084sn0s1",
                kind: "transactional_sent",
                occurredAt: "2026-12-14T11:00:00.000Z",
                status: "scheduled",
                subject: "Upcoming reminder",
                summary: "Upcoming reminder",
                templateId: null,
                title: "Transactional email scheduled",
                transactionalMessageId: "trx_01h455vb4pex5vsknk084sn0s1",
              },
              {
                id: "trx:trx_01h455vb4pex5vsknk084sn0s2",
                kind: "transactional_sent",
                occurredAt: "2026-12-14T10:30:00.000Z",
                status: "cancelled",
                subject: "Cancelled notice",
                summary: "Cancelled notice",
                templateId: null,
                title: "Transactional email cancelled",
                transactionalMessageId: "trx_01h455vb4pex5vsknk084sn0s2",
              },
              {
                id: "trx:trx_01h455vb4pex5vsknk084sn0s3",
                kind: "transactional_sent",
                occurredAt: "2026-12-14T10:00:00.000Z",
                status: "sandbox",
                subject: "Dry-run receipt",
                summary: "Dry-run receipt",
                templateId: null,
                title: "Transactional email sandbox dry run",
                transactionalMessageId: "trx_01h455vb4pex5vsknk084sn0s3",
              },
            ],
            nextCursor: null,
          })
      )
    );

    renderPanel();

    const scheduledText = await screen.findByText(
      "Transactional email scheduled"
    );

    expect(scheduledText.textContent).toBe("Transactional email scheduled");
    expect(screen.getByText("Scheduled").textContent).toBe("Scheduled");
    expect(screen.getByText("Cancelled").textContent).toBe("Cancelled");
    expect(screen.getByText("Sandbox").textContent).toBe("Sandbox");
  });

  it("maps consent_expired timeline events to warn tone matching consent history", () => {
    const decodePage = Schema.decodeUnknownSync(
      Schema.toCodecJson(ContactTimelinePage)
    );

    const makeConsentItem = (
      action: "confirmed" | "consent_expired" | "opted_out" | "unsubscribed"
    ) => {
      const page = decodePage({
        items: [
          {
            action,
            consentArtifactId: null,
            consentManagerId: null,
            externalRef: null,
            id: `ce:${action}`,
            kind: "consent_event",
            listId: "lst_01h455vb4pex5vsknk084sn02q",
            listName: "Weekly roast notes",
            metadata: null,
            occurredAt: "2026-12-12T08:15:00.000Z",
            source: "system",
            summary: "Consent event",
            title: "Consent event",
          },
        ],
        nextCursor: null,
      });

      const [item] = page.items;

      if (item === undefined) {
        throw new Error("Expected decoded timeline item");
      }

      return item;
    };

    expect({
      confirmed: timelineItemTone(makeConsentItem("confirmed")),
      consentExpired: timelineItemTone(makeConsentItem("consent_expired")),
      optedOut: timelineItemTone(makeConsentItem("opted_out")),
      unsubscribed: timelineItemTone(makeConsentItem("unsubscribed")),
    }).toStrictEqual({
      confirmed: "ok",
      consentExpired: "warn",
      optedOut: "warn",
      unsubscribed: "warn",
    });
  });
});
