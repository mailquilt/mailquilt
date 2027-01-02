import { Organization, SegmentIdSchema } from "@repo/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { NewSegmentPage, SegmentDetailPage } from "./segment-builder-page.tsx";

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
  recipients: { failed: 0, sent: 120, total: 120 },
  replyTo: null,
  revision: 1,
  sampleEvaluateAt: null,
  sampleEvaluatedAt: null,
  abState: null,
  abTest: null,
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

const DRAFT_CAMPAIGN = {
  ...SENT_CAMPAIGN,
  id: "cmp_01h455vb4pex5vsknk084sn02r",
  recipients: { failed: 0, sent: 0, total: 0 },
  sendingStartedAt: null,
  sentAt: null,
  status: "draft" as const,
  subject: "Unsent draft",
};

const OLDER_CAMPAIGN = {
  ...SENT_CAMPAIGN,
  document: null,
  html: "<p>Older campaign</p>",
  id: "cmp_01h455vb4pex5vsknk084sn02s",
  markdown: null,
  subject: "Autumn archive",
};

const makeSentCampaign = (index: number) => ({
  ...SENT_CAMPAIGN,
  id: `cmp_01h455vb4pex5vsknk084sn${String(index).padStart(3, "0")}`,
  subject: `Sent newsletter #${index}`,
});

const mockBaseEndpoints = () => [
  http.get("*/api/organizations", () => HttpResponse.json([ACME])),
  http.get("*/api/organizations/:organizationId/lists", () =>
    HttpResponse.json([WEEKLY_LIST])
  ),
  http.get("*/api/organizations/:organizationId/tags", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/contact-fields", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/segments", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/incoming-webhooks", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/campaigns", () =>
    HttpResponse.json({
      campaigns: [DRAFT_CAMPAIGN, SENT_CAMPAIGN],
      next: null,
      previous: null,
      start: 0,
      total: 2,
    })
  ),
  http.post("*/api/organizations/:organizationId/segments/preview", () =>
    HttpResponse.json({
      contacts: [],
      emailable: 0,
      next: null,
      previous: null,
      start: 0,
      total: 0,
    })
  ),
];

describe("Segment builder campaign activity and contact date rules", () => {
  it("builds and saves Campaign activity and Contact date rules while hiding unsent drafts from the campaign picker", async () => {
    let createdPayload: unknown;

    server.use(
      ...mockBaseEndpoints(),
      http.post(
        "*/api/organizations/:organizationId/segments",
        async ({ request }) => {
          createdPayload = await request.json();

          return HttpResponse.json(
            {
              createdAt: "2026-12-20T09:00:00.000Z",
              definition: {
                match: "all",
                rules: [
                  {
                    campaignId: SENT_CAMPAIGN.id,
                    kind: "campaign_activity",
                    operator: "not_opened",
                  },
                  {
                    days: 14,
                    field: "subscribed_at",
                    kind: "contact_date",
                    operator: "within_last_days",
                  },
                ],
              },
              id: "seg_01h455vb4pex5vsknk084sn02q",
              name: "Spring non-openers",
              updatedAt: "2026-12-20T09:00:00.000Z",
            },
            { status: 201 }
          );
        }
      )
    );

    renderWithOrganizations(<NewSegmentPage organization={organization} />);

    await expect(screen.findByLabelText("Name")).resolves.toBeDefined();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Spring non-openers" },
    });

    fireEvent.click(screen.getByRole("button", { name: /Attribute/u }));
    fireEvent.click(
      await screen.findByRole("option", { name: "Campaign activity" })
    );

    fireEvent.click(
      screen.getByRole("button", { name: /^Campaign Spring launch$/u })
    );
    expect(
      screen.getByRole("option", { name: /Spring launch/u })
    ).toBeDefined();
    expect(screen.queryByRole("option", { name: /Unsent draft/u })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: /Spring launch/u }));

    fireEvent.click(screen.getByRole("button", { name: /Operator/u }));
    fireEvent.click(
      await screen.findByRole("option", { name: "did not open" })
    );

    fireEvent.click(screen.getByRole("button", { name: "Add condition" }));

    const attributeTriggers = screen.getAllByRole("button", {
      name: /Attribute/u,
    });

    const [, secondTrigger] = attributeTriggers;

    if (secondTrigger === undefined) {
      throw new Error("Expected second attribute trigger");
    }

    fireEvent.click(secondTrigger);
    fireEvent.click(
      await screen.findByRole("option", { name: "Subscribed at" })
    );

    const daysInput = screen.getByLabelText("Days");
    fireEvent.change(daysInput, { target: { value: "14" } });

    fireEvent.click(screen.getByRole("button", { name: "Save segment" }));

    await waitFor(() => expect(createdPayload).toBeDefined());

    expect(createdPayload).toStrictEqual({
      definition: {
        match: "all",
        rules: [
          {
            campaignId: SENT_CAMPAIGN.id,
            kind: "campaign_activity",
            operator: "not_opened",
          },
          {
            days: 14,
            field: "subscribed_at",
            kind: "contact_date",
            operator: "within_last_days",
          },
        ],
      },
      name: "Spring non-openers",
    });
  });

  it("resolves referenced campaigns outside page 1 and flags deleted campaigns gracefully", async () => {
    const deletedCampaignId = "cmp_01h455vb4pex5vsknk084sn0zz";

    server.use(...mockBaseEndpoints());
    server.use(
      http.get("*/api/organizations/:organizationId/campaigns", () =>
        HttpResponse.json({
          campaigns: [SENT_CAMPAIGN],
          next: SENT_CAMPAIGN.id,
          previous: null,
          start: 0,
          total: 2,
        })
      ),
      http.get(
        `*/api/organizations/:organizationId/campaigns/${OLDER_CAMPAIGN.id}`,
        () => HttpResponse.json(OLDER_CAMPAIGN)
      ),
      http.get(
        `*/api/organizations/:organizationId/campaigns/${deletedCampaignId}`,
        () => HttpResponse.json({ _tag: "CampaignNotFound" }, { status: 404 })
      ),
      http.get("*/api/organizations/:organizationId/segments/:segmentId", () =>
        HttpResponse.json({
          createdAt: "2026-12-01T09:00:00.000Z",
          definition: {
            match: "all",
            rules: [
              {
                campaignId: OLDER_CAMPAIGN.id,
                kind: "campaign_activity",
                operator: "opened",
              },
              {
                campaignId: deletedCampaignId,
                kind: "campaign_activity",
                operator: "clicked",
              },
            ],
          },
          id: "seg_01h455vb4pex5vsknk084sn02q",
          name: "Historical openers",
          updatedAt: "2026-12-18T09:00:00.000Z",
        })
      )
    );

    renderWithOrganizations(
      <SegmentDetailPage
        organization={organization}
        segmentId={SegmentIdSchema.make("seg_01h455vb4pex5vsknk084sn02q")}
      />
    );

    await expect(
      screen.findByRole("button", { name: /Autumn archive/u })
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("button", { name: /Deleted campaign/u })
    ).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Save segment" }));

    await expect(
      screen.findAllByText(
        "This campaign no longer exists. Replace or remove this condition."
      )
    ).resolves.toHaveLength(3);
  });

  it("shows a clear error banner when saving hits 404 CampaignNotFound", async () => {
    server.use(
      ...mockBaseEndpoints(),
      http.post("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json({ _tag: "CampaignNotFound" }, { status: 404 })
      )
    );

    renderWithOrganizations(<NewSegmentPage organization={organization} />);

    await expect(screen.findByLabelText("Name")).resolves.toBeDefined();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Race segment" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save segment" }));

    await expect(
      screen.findByText("A campaign referenced in these rules was deleted.")
    ).resolves.toBeDefined();
  });

  it("auto-paginates past draft-heavy pages and lets users load older campaigns beyond the auto-fetch cap", async () => {
    const pages = [
      Array.from({ length: 15 }, (_, idx) => makeSentCampaign(idx + 1)),
      Array.from({ length: 15 }, (_, idx) => makeSentCampaign(idx + 16)),
      Array.from({ length: 15 }, (_, idx) => makeSentCampaign(idx + 31)),
      Array.from({ length: 15 }, (_, idx) => makeSentCampaign(idx + 46)),
      [OLDER_CAMPAIGN],
    ];

    server.use(...mockBaseEndpoints());
    server.use(
      http.get(
        "*/api/organizations/:organizationId/campaigns",
        ({ request }) => {
          const after = new URL(request.url).searchParams.get("after");

          const pageIndex =
            after === null
              ? 0
              : pages.findIndex((page) => page.at(-1)?.id === after) + 1;

          const current = pages[pageIndex] ?? [];
          const hasMore = pageIndex < pages.length - 1;

          return HttpResponse.json({
            campaigns: current,
            next: hasMore ? (current.at(-1)?.id ?? null) : null,
            previous: null,
            start: pageIndex * 15,
            total: 61,
          });
        }
      )
    );

    renderWithOrganizations(<NewSegmentPage organization={organization} />);

    await expect(screen.findByLabelText("Name")).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /Attribute/u }));
    fireEvent.click(
      await screen.findByRole("option", { name: "Campaign activity" })
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: /^Campaign Sent newsletter #1$/u,
      })
    );

    await expect(
      screen.findByText("Showing 60 of 61 campaigns")
    ).resolves.toBeDefined();
    expect(
      screen.queryByRole("option", { name: /Autumn archive/u })
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Load older" }));

    fireEvent.change(screen.getByLabelText("Search campaign"), {
      target: { value: "Autumn" },
    });

    await expect(
      screen.findByRole("option", { name: /Autumn archive/u })
    ).resolves.toBeDefined();
  });

  it("scans past a full page of drafts to surface older sent campaigns in the picker", async () => {
    server.use(...mockBaseEndpoints());
    server.use(
      http.get(
        "*/api/organizations/:organizationId/campaigns",
        ({ request }) => {
          const after = new URL(request.url).searchParams.get("after");

          if (after === null) {
            return HttpResponse.json({
              campaigns: [DRAFT_CAMPAIGN],
              next: DRAFT_CAMPAIGN.id,
              previous: null,
              start: 0,
              total: 2,
            });
          }

          return HttpResponse.json({
            campaigns: [OLDER_CAMPAIGN],
            next: null,
            previous: OLDER_CAMPAIGN.id,
            start: 1,
            total: 2,
          });
        }
      )
    );

    renderWithOrganizations(<NewSegmentPage organization={organization} />);

    await expect(screen.findByLabelText("Name")).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /Attribute/u }));
    fireEvent.click(
      await screen.findByRole("option", { name: "Campaign activity" })
    );

    fireEvent.click(screen.getByRole("button", { name: /^Campaign /u }));
    await expect(
      screen.findByRole("option", { name: /Autumn archive/u })
    ).resolves.toBeDefined();
    expect(screen.queryByRole("option", { name: /Unsent draft/u })).toBeNull();
  });

  it("shows a retryable warning instead of a deleted blocker when a referenced campaign fails with 503", async () => {
    const failedCampaignId = "cmp_01h455vb4pex5vsknk084sn02v";
    let failHydration = true;

    const existingSegment = {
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
      id: SegmentIdSchema.make("seg_01h455vb4pex5vsknk084sn02v"),
      name: "Campaign retry",
      updatedAt: "2026-12-19T09:00:00.000Z",
    };

    server.use(...mockBaseEndpoints());
    server.use(
      http.get(
        `*/api/organizations/:organizationId/segments/${existingSegment.id}`,
        () => HttpResponse.json(existingSegment)
      ),
      http.get(
        `*/api/organizations/:organizationId/campaigns/${failedCampaignId}`,
        () =>
          failHydration
            ? HttpResponse.json({ _tag: "ServiceUnavailable" }, { status: 503 })
            : HttpResponse.json({
                ...SENT_CAMPAIGN,
                document: null,
                html: "<p>Recovered</p>",
                id: failedCampaignId,
                markdown: null,
                subject: "Recovered campaign",
              })
      )
    );

    renderWithOrganizations(
      <SegmentDetailPage
        organization={organization}
        segmentId={existingSegment.id}
      />
    );

    await expect(
      screen.findByText(
        "Couldn’t load 1 referenced campaign. Its ID is shown until it loads."
      )
    ).resolves.toBeDefined();
    expect(screen.queryByText(/Deleted campaign/iu)).toBeNull();
    expect(
      screen.getByRole("button", { name: new RegExp(failedCampaignId, "u") })
    ).toBeDefined();

    failHydration = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await expect(
      screen.findByRole("button", { name: /Recovered campaign/u })
    ).resolves.toBeDefined();
  });

  it("moves focus to a surviving remove button or Add condition when removing a focused condition or group", async () => {
    server.use(...mockBaseEndpoints());

    renderWithOrganizations(<NewSegmentPage organization={organization} />);

    await expect(screen.findByLabelText("Name")).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Add condition" }));

    const removeButtons = screen.getAllByRole("button", {
      name: "Remove condition",
    });

    expect(removeButtons).toHaveLength(2);

    const [firstRemove] = removeButtons;

    firstRemove?.focus();
    expect(document.activeElement).toBe(firstRemove);

    fireEvent.click(firstRemove ?? document.body);

    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Add condition" })
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Add group" }));

    const removeGroup = screen.getByRole("button", { name: "Remove group" });

    removeGroup.focus();
    expect(document.activeElement).toBe(removeGroup);

    fireEvent.click(removeGroup);

    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Add condition" })
      );
    });
  });
});
