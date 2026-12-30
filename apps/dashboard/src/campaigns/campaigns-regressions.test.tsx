import {
  Campaign,
  CampaignArchiveUpdateInput,
  List,
  Organization,
  OrganizationIdSchema,
  ProviderConnectionSchema,
} from "@repo/domain";
import type {
  CampaignArchiveUpdateInputValue,
  OrganizationId,
} from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { CampaignArchiveSection } from "./campaign-archive-section.tsx";
import { readCampaignSearch } from "./campaign-search.ts";
import { CampaignStudio } from "./campaign-studio.tsx";
import { useCampaignPage } from "./campaigns-api.ts";
import { EmailPreflightCard } from "./email-preflight-card.tsx";
import { SampleFirstCard } from "./sample-first-card.tsx";
import { ZoneField } from "./schedule-fields.tsx";
import { DRAFT, POSTMARK, ROAST, SENDING, SENT } from "./test-campaigns.ts";

const CampaignJson = Schema.toCodecJson(Campaign);
const OrganizationJson = Schema.toCodecJson(Organization);

const ORG_WITH_ARCHIVE = Schema.decodeUnknownSync(Organization)({
  ...ACME,
  publicArchiveEnabled: true,
  publicArchiveSlug: "acme-dispatch",
});

const ORG_B_ID = Schema.decodeSync(OrganizationIdSchema)(
  "org_01h455vb4pex5vsknk084sn02z"
);

const PUBLISHED_SENT_CAMPAIGN = Schema.decodeUnknownSync(CampaignJson)({
  ...SENT,
  archiveSlug: "december-roast",
  archivedAt: "2026-11-24T10:45:00.000Z",
  publishedToArchive: true,
});

const DRAFT_CAMPAIGN = Schema.decodeUnknownSync(CampaignJson)(DRAFT);

const CONNECTION = Schema.decodeUnknownSync(
  Schema.toCodecJson(ProviderConnectionSchema)
)(POSTMARK);

const LIST_ROAST = Schema.decodeUnknownSync(Schema.toCodecJson(List))(ROAST);

const CampaignPageProbe = ({ orgId }: { readonly orgId: OrganizationId }) => {
  const query = useCampaignPage(orgId, readCampaignSearch({}));

  return (
    <div data-testid="total">
      {query.data === undefined ? "none" : String(query.data.total)}
    </div>
  );
};

describe("campaigns regressions", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("sends archiveSlug: null when clearing an existing slug while published (S31-2)", async () => {
    let payload: CampaignArchiveUpdateInputValue | null = null;

    server.use(
      organizationsHandler([ORG_WITH_ARCHIVE]),
      http.patch(
        `*/api/organizations/${ACME.id}/campaigns/${PUBLISHED_SENT_CAMPAIGN.id}/archive`,
        async ({ request }) => {
          payload = Schema.decodeUnknownSync(CampaignArchiveUpdateInput)(
            await request.json()
          );

          return HttpResponse.json({
            ...PUBLISHED_SENT_CAMPAIGN,
            archiveSlug: "re-derived-slug",
          });
        }
      )
    );

    renderWithOrganizations(
      <CampaignArchiveSection
        campaign={PUBLISHED_SENT_CAMPAIGN}
        organization={ORG_WITH_ARCHIVE}
        publicPagesOrigin="https://pages.mailquilt.test"
      />
    );

    const slugInput = await screen.findByLabelText("Issue slug (optional)");
    fireEvent.change(slugInput, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(payload).toStrictEqual({
        archiveSlug: null,
        publishedToArchive: true,
      });
    });
  });

  it("links validation error to the issue slug input via aria-describedby (S31-7)", async () => {
    server.use(organizationsHandler([ORG_WITH_ARCHIVE]));

    renderWithOrganizations(
      <CampaignArchiveSection
        campaign={PUBLISHED_SENT_CAMPAIGN}
        organization={ORG_WITH_ARCHIVE}
        publicPagesOrigin="https://pages.mailquilt.test"
      />
    );

    const slugInput = await screen.findByLabelText("Issue slug (optional)");
    fireEvent.change(slugInput, { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    const alert = await screen.findByRole("alert");
    const describedBy = slugInput.getAttribute("aria-describedby") ?? "";

    expect(describedBy).toBeTruthy();
    expect(
      document.querySelector(`#${CSS.escape(describedBy)}`)?.textContent
    ).toContain(alert.textContent ?? "");
  });

  it("ignores unverified trackingDomain in EmailPreflightCard (S31-1)", () => {
    const unverifiedOrg = Schema.decodeUnknownSync(OrganizationJson)({
      ...ACME,
      trackingDomain: "track.unverified.example",
      trackingDomainVerifiedAt: null,
    });

    const verifiedOrg = Schema.decodeUnknownSync(OrganizationJson)({
      ...ACME,
      trackingDomain: "track.unverified.example",
      trackingDomainVerifiedAt: "2026-11-20T00:00:00.000Z",
    });

    const html = `<p>${`<a href="https://example.com/a">link</a> `.repeat(100)}</p>`;

    const unverifiedView = render(
      <EmailPreflightCard
        html={html}
        organization={unverifiedOrg}
        subject="Preflight test"
        trackClicks
        trackOpens={false}
      />
    );

    const unverifiedText = unverifiedView.container.textContent;
    unverifiedView.unmount();

    const verifiedView = render(
      <EmailPreflightCard
        html={html}
        organization={verifiedOrg}
        subject="Preflight test"
        trackClicks
        trackOpens={false}
      />
    );

    expect(unverifiedText).not.toBe(verifiedView.container.textContent);
  });

  it("updates SampleFirstCard Step 3 copy when warmupRamp is active (S31-4)", () => {
    const warmedSending = Schema.decodeUnknownSync(CampaignJson)({
      ...SENDING,
      sampleEvaluateAt: "2026-11-24T11:00:00.000Z",
      sampleEvaluatedAt: null,
      sampleSize: 50,
      warmupRamp: {
        dailyLimits: [500, 2000, 10_000],
        intervalHours: 24,
        preset: "standard",
      },
    });

    render(
      <SampleFirstCard
        campaign={warmedSending}
        connectionName="Postmark"
        report={undefined}
      />
    );

    expect(
      screen.getByText(
        "Sends continue up to Day 1’s cap, then remaining recipients follow the warm-up schedule"
      )
    ).toBeDefined();
  });

  it("composes ZoneField accessible name from both label and selected value (S4B-1)", () => {
    render(
      <ZoneField day="2026-11-28" onChange={() => {}} zone="America/New_York" />
    );

    const combobox = screen.getByRole("combobox", { name: /Time zone/u });
    const labelledBy = combobox.getAttribute("aria-labelledby") ?? "";
    const ids = labelledBy.split(/\s+/u).filter(Boolean);

    expect(ids.length).toBeGreaterThanOrEqual(2);
    expect(
      ids
        .map(
          (id) =>
            document.querySelector(`#${CSS.escape(id)}`)?.textContent ?? ""
        )
        .join(" ")
    ).toContain("New York");
  });

  it("validates oversized Markdown and NUL characters inline instead of submitting (S3A-2)", async () => {
    const saveCalls: unknown[] = [];

    server.use(
      organizationsHandler([ORG_WITH_ARCHIVE]),
      http.get("*/api/instance", () =>
        HttpResponse.json({
          hosted: false,
          imageUploadsEnabled: false,
          magicLinkEnabled: false,
          publicPagesOrigin: null,
          setUp: true,
          signUp: "invite-only",
          socialProviders: { github: false, google: false },
          telemetryEnvDisabled: false,
          trackingCnameTarget: "track.mailquilt.test",
          turnstileSiteKey: null,
        })
      ),
      http.get(`*/api/organizations/${ACME.id}/contacts`, () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      ),
      http.get(`*/api/organizations/${ACME.id}/segments`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ACME.id}/sending-domains`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ACME.id}/campaigns/recipient-count`, () =>
        HttpResponse.json({ recipients: 100 })
      ),
      http.get(
        `*/api/organizations/${ACME.id}/campaigns/${DRAFT_CAMPAIGN.id}/proofing`,
        () =>
          HttpResponse.json({
            comments: [],
            currentVersion: null,
            invalidatedApproval: null,
            latestApproval: null,
            liveReportLink: null,
            proofingLink: null,
            targetId: DRAFT_CAMPAIGN.id,
            targetKind: "campaign",
            versions: [],
          })
      ),
      http.put(
        `*/api/organizations/${ACME.id}/campaigns/${DRAFT_CAMPAIGN.id}`,
        async ({ request }) => {
          saveCalls.push(await request.json());

          return HttpResponse.json(DRAFT_CAMPAIGN);
        }
      )
    );

    renderWithOrganizations(
      <CampaignStudio
        connections={[CONNECTION]}
        initialCampaign={{
          ...DRAFT_CAMPAIGN,
          document: null,
          format: "markdown",
          html: "<p>Old HTML</p>",
          markdown: "# Hello",
          revision: 1,
        }}
        lists={[LIST_ROAST]}
        organization={ORG_WITH_ARCHIVE}
        segments={[]}
      />
    );

    const textarea = await screen.findByLabelText("Markdown");
    fireEvent.change(textarea, {
      target: { value: "bad\u0000markdown" },
    });

    await expect(screen.findByRole("alert")).resolves.toBeDefined();
    expect(saveCalls).toHaveLength(0);
  });

  it("does not fall back to stale raw HTML when Markdown content is cleared (S3A-3)", async () => {
    server.use(
      organizationsHandler([ORG_WITH_ARCHIVE]),
      http.get("*/api/instance", () =>
        HttpResponse.json({
          hosted: false,
          imageUploadsEnabled: false,
          magicLinkEnabled: false,
          publicPagesOrigin: null,
          setUp: true,
          signUp: "invite-only",
          socialProviders: { github: false, google: false },
          telemetryEnvDisabled: false,
          trackingCnameTarget: "track.mailquilt.test",
          turnstileSiteKey: null,
        })
      ),
      http.get(`*/api/organizations/${ACME.id}/contacts`, () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      ),
      http.get(`*/api/organizations/${ACME.id}/segments`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ACME.id}/sending-domains`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ACME.id}/campaigns/recipient-count`, () =>
        HttpResponse.json({ recipients: 100 })
      ),
      http.get(
        `*/api/organizations/${ACME.id}/campaigns/${DRAFT_CAMPAIGN.id}/proofing`,
        () =>
          HttpResponse.json({
            comments: [],
            currentVersion: null,
            invalidatedApproval: null,
            latestApproval: null,
            liveReportLink: null,
            proofingLink: null,
            targetId: DRAFT_CAMPAIGN.id,
            targetKind: "campaign",
            versions: [],
          })
      )
    );

    const staleHtml = `<p>${"stale-content-".repeat(200)}</p>`;

    renderWithOrganizations(
      <CampaignStudio
        connections={[CONNECTION]}
        initialCampaign={{
          ...DRAFT_CAMPAIGN,
          document: null,
          format: "markdown",
          html: staleHtml,
          markdown: "# Real markdown",
          revision: 1,
        }}
        lists={[LIST_ROAST]}
        organization={ORG_WITH_ARCHIVE}
        segments={[]}
      />
    );

    const textarea = await screen.findByLabelText("Markdown");
    fireEvent.change(textarea, { target: { value: "" } });

    await expect(
      screen.findByText("Enter the email’s Markdown.")
    ).resolves.toBeDefined();
  });

  it("clears previous-organization placeholder data when switching organizations in useCampaignPage (S10A-3)", async () => {
    const deferredB = Promise.withResolvers<Response>();

    server.use(
      http.get(`*/api/organizations/${ACME.id}/campaigns`, () =>
        HttpResponse.json({
          campaigns: [],
          next: null,
          previous: null,
          start: 0,
          total: 42,
          totalCapped: false,
        })
      ),
      http.get(
        `*/api/organizations/${ORG_B_ID}/campaigns`,
        () => deferredB.promise
      )
    );

    const client = createTestQueryClient();

    const view = render(
      <QueryClientProvider client={client}>
        <CampaignPageProbe orgId={ORG_WITH_ARCHIVE.id} />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(within(view.container).getByTestId("total").textContent).toBe(
        "42"
      );
    });

    view.rerender(
      <QueryClientProvider client={client}>
        <CampaignPageProbe orgId={ORG_B_ID} />
      </QueryClientProvider>
    );

    expect(within(view.container).getByTestId("total").textContent).toBe(
      "none"
    );

    deferredB.resolve(
      HttpResponse.json({
        campaigns: [],
        next: null,
        previous: null,
        start: 0,
        total: 3,
        totalCapped: false,
      })
    );

    await waitFor(() => {
      expect(within(view.container).getByTestId("total").textContent).toBe("3");
    });
  });
});
