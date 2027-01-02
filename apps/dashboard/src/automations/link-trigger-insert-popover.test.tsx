import { Organization } from "@repo/domain";
import { fireEvent, screen } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { LinkTriggerInsertPopover } from "./link-trigger-insert-popover.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const AUTOMATIONS_FIXTURE = [
  {
    createdAt: "2026-12-01T10:00:00.000Z",
    id: "aut_01h455vb4pex5vsknk084sn02a",
    name: "Pricing CTA & Promo",
    providerConnectionId: null,
    publishedVersionId: "auv_01h455vb4pex5vsknk084sn02a",
    publishedVersionNumber: 1,
    status: "active",
    triggerKind: "link_clicked",
    triggerUrl: "https://example.com/pricing?plan=pro",
    updatedAt: "2026-12-01T10:00:00.000Z",
  },
  {
    createdAt: "2026-12-01T10:00:00.000Z",
    id: "aut_01h455vb4pex5vsknk084sn02b",
    name: "Draft Link Trigger",
    providerConnectionId: null,
    publishedVersionId: null,
    publishedVersionNumber: null,
    status: "draft",
    triggerKind: "link_clicked",
    triggerUrl: "https://example.com/draft",
    updatedAt: "2026-12-01T10:00:00.000Z",
  },
  {
    createdAt: "2026-12-01T10:00:00.000Z",
    id: "aut_01h455vb4pex5vsknk084sn02c",
    name: "Any Link Clicked",
    providerConnectionId: null,
    publishedVersionId: "auv_01h455vb4pex5vsknk084sn02c",
    publishedVersionNumber: 1,
    status: "active",
    triggerKind: "link_clicked",
    triggerUrl: null,
    updatedAt: "2026-12-01T10:00:00.000Z",
  },
  {
    createdAt: "2026-12-01T10:00:00.000Z",
    id: "aut_01h455vb4pex5vsknk084sn02d",
    name: "Welcome Series",
    providerConnectionId: null,
    publishedVersionId: "auv_01h455vb4pex5vsknk084sn02d",
    publishedVersionNumber: 1,
    status: "active",
    triggerKind: "list_joined",
    triggerUrl: null,
    updatedAt: "2026-12-01T10:00:00.000Z",
  },
];

describe(LinkTriggerInsertPopover, () => {
  it("lists only active link_clicked automations with a URL, inserts escaped HTML, and links Manage to /automations", async () => {
    const inserted: string[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json(AUTOMATIONS_FIXTURE)
      )
    );

    renderWithOrganizations(
      <LinkTriggerInsertPopover
        format="html"
        onInsert={(snippet) => inserted.push(snippet)}
        organizationId={organization.id}
        trackClicks
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Insert link trigger" })
    );

    const triggerButton = await screen.findByRole("button", {
      name: /^Pricing CTA & Promo/u,
    });

    const manageLink = screen.getByRole("link", { name: "Manage" });

    fireEvent.click(triggerButton);

    expect({
      anyLinkHidden: screen.queryByText("Any Link Clicked") === null,
      draftHidden: screen.queryByText("Draft Link Trigger") === null,
      inserted,
      manageHref: manageLink.getAttribute("href"),
      urlVisible:
        screen.queryByText("https://example.com/pricing?plan=pro") !== null,
      welcomeHidden: screen.queryByText("Welcome Series") === null,
    }).toStrictEqual({
      anyLinkHidden: true,
      draftHidden: true,
      inserted: [
        '<a href="https://example.com/pricing?plan=pro">Pricing CTA &amp; Promo</a>',
      ],
      manageHref: "/automations",
      urlVisible: true,
      welcomeHidden: true,
    });
  });

  it("inserts Markdown links, renders a copy URL button, and warns when click tracking is disabled", async () => {
    const inserted: string[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([AUTOMATIONS_FIXTURE[0]])
      )
    );

    renderWithOrganizations(
      <LinkTriggerInsertPopover
        format="markdown"
        onInsert={(snippet) => inserted.push(snippet)}
        organizationId={organization.id}
        trackClicks={false}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Insert link trigger" })
    );

    const triggerButton = await screen.findByRole("button", {
      name: /^Pricing CTA & Promo/u,
    });

    expect(
      screen.getByText(/Click tracking is off for this email/u)
    ).toBeTruthy();

    expect(
      screen.getByRole("button", {
        name: "Copy URL for Pricing CTA & Promo",
      })
    ).toBeTruthy();

    fireEvent.click(triggerButton);

    expect(inserted).toStrictEqual([
      "[Pricing CTA & Promo](https://example.com/pricing?plan=pro)",
    ]);
  });

  it("shows an empty state when no active link-triggered automations exist", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(
      <LinkTriggerInsertPopover
        format="html"
        organizationId={organization.id}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Insert link trigger" })
    );

    await expect(
      screen.findByText(/No active link-triggered automations yet/u)
    ).resolves.toBeTruthy();
  });
});
