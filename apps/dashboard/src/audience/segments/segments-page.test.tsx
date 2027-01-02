import { Organization } from "@repo/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { SegmentsPage } from "./segments-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const WEEKLY_LIST = {
  confirmationEmail: {
    body: "Confirm",
    buttonLabel: "Confirm",
    providerConnectionId: null,
    subject: "Confirm",
  },
  createdAt: "2026-11-01T09:00:00.000Z",
  doubleOptIn: false,
  id: "lst_01h455vb4pex5vsknk084sn02q",
  lastImportedAt: null,
  lastSentAt: null,
  name: "Weekly Roast",
  publicTopicDescription: null,
  publicTopicEnabled: false,
  signupFormUrl: null,
  subscriptions: { pending: 0, subscribed: 42, unsubscribed: 0 },
};

const WHOLESALE_TAG = {
  contactCount: 14,
  createdAt: "2026-11-01T09:00:00.000Z",
  id: "tag_01h455vb4pex5vsknk084sn02q",
  name: "wholesale",
};

const ACTIVE_SEGMENT = {
  createdAt: "2026-12-01T09:00:00.000Z",
  definition: {
    match: "all" as const,
    rules: [
      {
        kind: "list_subscription" as const,
        listId: WEEKLY_LIST.id,
        operator: "subscribed" as const,
      },
      {
        kind: "tag" as const,
        operator: "has" as const,
        tagId: WHOLESALE_TAG.id,
      },
      {
        kind: "address_flag" as const,
        operator: "clean" as const,
      },
    ],
  },
  id: "seg_01h455vb4pex5vsknk084sn02q",
  name: "Active wholesale readers",
  updatedAt: "2026-12-18T09:00:00.000Z",
};

const SENT_CAMPAIGN = {
  createdAt: "2026-12-01T09:00:00.000Z",
  excludedListIds: [],
  excludedSegmentIds: [],
  format: "html",
  from: { email: "news@acme.example", name: "Acme" },
  id: "cmp_01h455vb4pex5vsknk084sn02q",
  listIds: [WEEKLY_LIST.id],
  pauseDetail: null,
  pauseReason: null,
  preheader: null,
  providerConnectionId: null,
  recipients: { failed: 0, sent: 42, total: 42 },
  replyTo: null,
  abState: null,
  abTest: null,
  revision: 1,
  sampleEvaluateAt: null,
  sampleEvaluatedAt: null,
  sampleFirst: false,
  sampleSize: null,
  schedule: null,
  segmentIds: [],
  sendingStartedAt: "2026-12-01T09:01:00.000Z",
  sentAt: "2026-12-01T09:05:00.000Z",
  status: "sent" as const,
  subject: "Spring launch",
  archiveSlug: null,
  archivedAt: null,
  publishedToArchive: false,
  trackClicks: true,
  trackOpens: true,
  utmConfig: null,
  warmupCurrentDayLimit: null,
  warmupDay: null,
  warmupDaySentCount: 0,
  warmupNextSliceAt: null,
  warmupRamp: null,
  defaultLocale: "en",
  localeVariants: [],
};

const EU_SEGMENT = {
  createdAt: "2026-12-05T09:00:00.000Z",
  definition: {
    match: "any" as const,
    rules: [
      {
        kind: "email" as const,
        operator: "ends_with" as const,
        value: ".de",
      },
      {
        campaignId: SENT_CAMPAIGN.id,
        kind: "campaign_activity" as const,
        operator: "opened" as const,
      },
      {
        days: 30,
        field: "created_at" as const,
        kind: "contact_date" as const,
        operator: "within_last_days" as const,
      },
    ],
  },
  id: "seg_01h455vb4pex5vsknk084sn02r",
  name: "EU Pro customers",
  updatedAt: "2026-12-12T09:00:00.000Z",
};

const mockSupportEndpoints = () => [
  http.get("*/api/organizations", () => HttpResponse.json([ACME])),
  http.get("*/api/organizations/:organizationId/lists", () =>
    HttpResponse.json([WEEKLY_LIST])
  ),
  http.get("*/api/organizations/:organizationId/tags", () =>
    HttpResponse.json([WHOLESALE_TAG])
  ),
  http.get("*/api/organizations/:organizationId/contact-fields", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/campaigns", () =>
    HttpResponse.json({
      campaigns: [SENT_CAMPAIGN],
      next: null,
      previous: null,
      start: 0,
      total: 1,
    })
  ),
];

describe(SegmentsPage, () => {
  it("renders plain-text segment rows with readable rule summaries and filters by search", async () => {
    server.use(
      ...mockSupportEndpoints(),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([ACTIVE_SEGMENT, EU_SEGMENT])
      )
    );

    renderWithOrganizations(<SegmentsPage organization={organization} />);

    const link = await screen.findByRole("link", {
      name: "Active wholesale readers",
    });

    expect({
      activeSummary: Boolean(
        screen.queryByText(
          "List Weekly Roast, Tag wholesale, Address flag has no flags"
        )
      ),
      euSummary: Boolean(
        screen.queryByText(
          "Email ends with .de or Opened Spring launch or Created within 30d"
        )
      ),
      href: link.getAttribute("href"),
    }).toStrictEqual({
      activeSummary: true,
      euSummary: true,
      href: `/segments/${ACTIVE_SEGMENT.id}`,
    });

    fireEvent.change(screen.getByLabelText("Search segments"), {
      target: { value: "EU Pro" },
    });

    expect({
      activeVisible: screen.queryByText("Active wholesale readers") !== null,
      euVisible: screen.queryByText("EU Pro customers") !== null,
    }).toStrictEqual({
      activeVisible: false,
      euVisible: true,
    });
  });

  it("shows blocking active Campaigns on 409 SegmentInUse and deletes once clear", async () => {
    let currentSegments: readonly object[] = [ACTIVE_SEGMENT];
    let attempts = 0;

    server.use(
      ...mockSupportEndpoints(),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json(currentSegments)
      ),
      http.delete(
        "*/api/organizations/:organizationId/segments/:segmentId",
        () => {
          attempts += 1;

          if (attempts === 1) {
            return HttpResponse.json(
              {
                _tag: "SegmentInUse",
                campaigns: [
                  {
                    id: "cmp_01h455vb4pex5vsknk084sn02q",
                    status: "scheduled",
                    subject: "December wholesale restock",
                  },
                ],
              },
              { status: 409 }
            );
          }

          currentSegments = [];

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    renderWithOrganizations(<SegmentsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", {
        name: "More for Active wholesale readers",
      })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const confirmDialog = await screen.findByRole("dialog", {
      name: "Delete “Active wholesale readers”?",
    });

    fireEvent.submit(confirmDialog.querySelector("form") ?? document.body);

    await expect(
      screen.findByText("Can’t delete “Active wholesale readers”")
    ).resolves.toBeTruthy();
    expect(
      screen.getByRole("dialog", {
        name: "Can’t delete “Active wholesale readers”",
      })
    ).toBe(confirmDialog);
    expect(screen.getByText("December wholesale restock")).toBeDefined();
    expect(
      screen
        .getByRole("link", { name: "Open December wholesale restock" })
        .getAttribute("href")
    ).toBe("/campaigns/cmp_01h455vb4pex5vsknk084sn02q");

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", {
          name: "Can’t delete “Active wholesale readers”",
        })
      ).toBeNull();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "More for Active wholesale readers" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const secondConfirm = await screen.findByRole("dialog", {
      name: "Delete “Active wholesale readers”?",
    });

    fireEvent.submit(secondConfirm.querySelector("form") ?? document.body);

    expect({
      deletedToast:
        (await screen.findByText("Deleted Active wholesale readers")) !== null,
      emptyState: (await screen.findByText("No segments yet")) !== null,
    }).toStrictEqual({
      deletedToast: true,
      emptyState: true,
    });
  });

  it("navigates to /campaigns/new?segmentId=<id> from Use in campaign menu item", async () => {
    server.use(
      ...mockSupportEndpoints(),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([ACTIVE_SEGMENT])
      )
    );

    const router = renderWithOrganizations(
      <SegmentsPage organization={organization} />
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: "More for Active wholesale readers",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Use in campaign" })
    );

    await waitFor(() => {
      expect(router.state.location.href).toBe(
        `/campaigns/new?segmentId=${ACTIVE_SEGMENT.id}`
      );
    });
  });

  it("shows a load error instead of labeling rules as deleted when lists or tags fail to load", async () => {
    let failTags = true;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/campaigns", () =>
        HttpResponse.json({
          campaigns: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        failTags
          ? HttpResponse.json({ _tag: "InternalError" }, { status: 500 })
          : HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([ACTIVE_SEGMENT])
      )
    );

    renderWithOrganizations(<SegmentsPage organization={organization} />);

    await screen.findByText("Couldn’t load tags");
    expect(screen.queryByText(/deleted tag/u)).toBeNull();
    expect(screen.queryByText(/deleted list/u)).toBeNull();

    failTags = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await screen.findByRole("link", { name: "Active wholesale readers" });
  });

  it("hydrates older and deleted campaigns referenced in segment summaries instead of rendering raw IDs", async () => {
    const olderCampaignId = "cmp_01h455vb4pex5vsknk084sn02s";
    const deletedCampaignId = "cmp_01h455vb4pex5vsknk084sn0zz";

    const archiveSegment = {
      createdAt: "2026-12-06T09:00:00.000Z",
      definition: {
        match: "all" as const,
        rules: [
          {
            campaignId: olderCampaignId,
            kind: "campaign_activity" as const,
            operator: "opened" as const,
          },
          {
            campaignId: deletedCampaignId,
            kind: "campaign_activity" as const,
            operator: "clicked" as const,
          },
        ],
      },
      id: "seg_01h455vb4pex5vsknk084sn02s",
      name: "Historical activity",
      updatedAt: "2026-12-19T09:00:00.000Z",
    };

    server.use(...mockSupportEndpoints());
    server.use(
      http.get("*/api/organizations/:organizationId/campaigns", () =>
        HttpResponse.json({
          campaigns: [SENT_CAMPAIGN],
          next: SENT_CAMPAIGN.id,
          previous: null,
          start: 0,
          total: 52,
        })
      ),
      http.get(
        `*/api/organizations/:organizationId/campaigns/${olderCampaignId}`,
        () =>
          HttpResponse.json({
            ...SENT_CAMPAIGN,
            document: null,
            html: "<p>Archive</p>",
            id: olderCampaignId,
            markdown: null,
            subject: "Autumn archive",
          })
      ),
      http.get(
        `*/api/organizations/:organizationId/campaigns/${deletedCampaignId}`,
        () => HttpResponse.json({ _tag: "CampaignNotFound" }, { status: 404 })
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([archiveSegment])
      )
    );

    renderWithOrganizations(<SegmentsPage organization={organization} />);

    await expect(
      screen.findByText("Opened Autumn archive, Clicked a deleted campaign")
    ).resolves.toBeDefined();
    expect(screen.queryByText(new RegExp(olderCampaignId, "u"))).toBeNull();
    expect(screen.queryByText(new RegExp(deletedCampaignId, "u"))).toBeNull();
  });

  it("surfaces a retryable error banner and keeps the campaign ID when hydration fails with a non-404 error", async () => {
    const failedCampaignId = "cmp_01h455vb4pex5vsknk084sn02t";
    let failHydration = true;

    const failedSegment = {
      createdAt: "2026-12-06T09:00:00.000Z",
      definition: {
        match: "all" as const,
        rules: [
          {
            campaignId: failedCampaignId,
            kind: "campaign_activity" as const,
            operator: "opened" as const,
          },
        ],
      },
      id: "seg_01h455vb4pex5vsknk084sn02t",
      name: "Hydration retry segment",
      updatedAt: "2026-12-19T09:00:00.000Z",
    };

    server.use(...mockSupportEndpoints());
    server.use(
      http.get("*/api/organizations/:organizationId/campaigns", () =>
        HttpResponse.json({
          campaigns: [SENT_CAMPAIGN],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get(
        `*/api/organizations/:organizationId/campaigns/${failedCampaignId}`,
        () =>
          failHydration
            ? HttpResponse.json({ _tag: "ServiceUnavailable" }, { status: 503 })
            : HttpResponse.json({
                ...SENT_CAMPAIGN,
                document: null,
                html: "<p>Loaded</p>",
                id: failedCampaignId,
                markdown: null,
                subject: "Recovered archive",
              })
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([failedSegment])
      )
    );

    renderWithOrganizations(<SegmentsPage organization={organization} />);

    await expect(
      screen.findByText(
        "Couldn’t load 1 referenced campaign. Its ID is shown until it loads."
      )
    ).resolves.toBeDefined();
    expect(screen.getByText(`Opened ${failedCampaignId}`)).toBeDefined();
    expect(screen.queryByText(/deleted campaign/iu)).toBeNull();

    failHydration = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await expect(
      screen.findByText("Opened Recovered archive")
    ).resolves.toBeDefined();
    expect(
      screen.queryByText(
        "Couldn’t load 1 referenced campaign. Its ID is shown until it loads."
      )
    ).toBeNull();
  });
});
