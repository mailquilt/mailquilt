import { CampaignIdSchema, Organization } from "@repo/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";

import { GrowthAnalyticsPage } from "../analytics/growth-analytics-page.tsx";
import { AutomationsPage } from "../automations/automations-page.tsx";
import { LinkTriggerInsertPopover } from "../automations/link-trigger-insert-popover.tsx";
import { DashboardI18nProvider } from "../i18n/i18n-context.tsx";
import { resetLocaleLoaderCache } from "../i18n/loader.ts";
import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { ShareProofingDialog } from "../proofing/share-proofing-dialog.tsx";
import { TemplatesPage } from "../templates/templates-page.tsx";
import { makeTemplateSummaryFixture } from "../templates/test-templates.ts";
import { server } from "../test-setup.ts";
import { TransactionalLookupPage } from "../transactional/transactional-lookup-page.tsx";
import { CampaignsPage } from "./campaigns-page.tsx";
import { CAMPAIGNS, DRAFT, POSTMARK, ready, SENT } from "./test-campaigns.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);
const CAMPAIGN_ID = CampaignIdSchema.make(DRAFT.id);

const SENT_ROW = {
  ...SENT,
  id: "cmp_01h455vb4pex5vsknk084sn02r",
  subject: "November roast: Colombia Huila",
};

const noop = () => {
  // WARNING: intentional no-op callback for read-only i18n rendering test assertions.
};

const ANALYTICS_FIXTURE = {
  engagementSeries: [
    {
      botClicked: 4,
      bounced: 1,
      date: "2026-04-01",
      humanClicked: 22,
      opened: 90,
      sent: 200,
    },
  ],
  from: "2026-03-03",
  growthSeries: [
    {
      bounced: 1,
      complained: 0,
      date: "2026-04-01",
      netGrowth: 15,
      newContacts: 18,
      optedOut: 1,
      unsubscribed: 1,
    },
  ],
  listId: null,
  summary: {
    activeSubscribedContacts: 640,
    bounced: 1,
    complained: 0,
    growthRate: 0.025,
    netDelta: 15,
    newContacts: 18,
    optedOut: 1,
    totalBotClicked: 4,
    totalHumanClicked: 22,
    totalOpened: 90,
    totalSent: 200,
    unsubscribed: 1,
    verifiedHumanCtr: 0.11,
  },
  timeZone: "UTC",
  to: "2026-04-01",
  topCampaigns: [
    {
      humanClickRate: 0.11,
      id: "cmp_01h455vb4pex5vsknk084sn02q",
      name: "April Newsletter",
      openRate: 0.45,
      sentAt: "2026-04-01T10:00:00.000Z",
      sentCount: 200,
    },
  ],
  windowDays: 30,
};

const AUTOMATIONS_FIXTURE = [
  {
    createdAt: "2026-12-01T10:00:00.000Z",
    id: "aut_01h455vb4pex5vsknk084sn02a",
    name: "Pricing Click Flow",
    providerConnectionId: null,
    publishedVersionId: "auv_01h455vb4pex5vsknk084sn02a",
    publishedVersionNumber: 1,
    status: "active",
    triggerKind: "link_clicked",
    triggerUrl: "https://example.com/pricing",
    updatedAt: "2026-12-01T10:00:00.000Z",
  },
];

const TEMPLATES_PAGE_FIXTURE = {
  next: null,
  previous: null,
  start: 0,
  templates: [
    makeTemplateSummaryFixture({
      format: "visual",
      id: "tpl_01h455vb4pex5vsknk084sn02a",
      name: "Monthly Digest",
      subject: "Monthly highlights",
    }),
  ],
  total: 1,
};

const TRANSACTIONAL_PAGE_FIXTURE = {
  messages: [
    {
      attachments: [],
      bcc: [],
      bodyRedactedAt: null,
      bodyRetentionDays: 30,
      cancelledAt: null,
      cc: [],
      complainedAt: null,
      createdAt: "2026-12-01T10:00:00.000Z",
      failedAt: null,
      failureDetail: null,
      failureReason: null,
      from: { email: "hello@acme.test", name: "Acme" },
      hardBouncedAt: null,
      headers: {},
      id: "trx_01h455vb4pex5vsknk084sn02a",
      providerConnectionId: POSTMARK.id,
      providerMessageId: "msg_1",
      replayedFromMessageId: null,
      replyTo: null,
      sandbox: false,
      scheduledFor: null,
      sentAt: "2026-12-01T10:01:00.000Z",
      softBouncedAt: null,
      status: "sent",
      subject: "Your receipt",
      templateId: null,
      to: "ada@example.com",
      updatedAt: "2026-12-01T10:01:00.000Z",
    },
  ],
  next: null,
  previous: null,
  start: 0,
  total: 1,
};

const PROOFING_STATUS_FIXTURE = {
  comments: [],
  currentVersion: {
    approval: null,
    blockAnchors: [],
    contentSha256: "a".repeat(64),
    createdAt: "2026-12-01T10:00:00.000Z",
    createdByName: "Ada",
    id: "pfv_01h455vb4pex5vsknk084sn02a",
    preheader: null,
    subject: DRAFT.subject,
    verificationId: "aaaaaaaa",
    versionNumber: 1,
  },
  invalidatedApproval: null,
  latestApproval: null,
  liveReportLink: null,
  proofingLink: null,
  targetId: CAMPAIGN_ID,
  targetKind: "campaign",
  versions: [],
};

describe("Sending views German (de) i18n rendering", () => {
  afterEach(() => {
    resetLocaleLoaderCache();
    document.documentElement.lang = "en";
    document.documentElement.dir = "ltr";
  });

  it("renders CampaignsPage in German under DashboardI18nProvider", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGNS, () =>
        HttpResponse.json({
          campaigns: [DRAFT, SENT_ROW],
          next: null,
          previous: null,
          start: 0,
          total: 2,
        })
      )
    );

    renderWithOrganizations(
      <DashboardI18nProvider initialUserLocale="de">
        <CampaignsPage
          onSearch={noop}
          organization={organization}
          search={{}}
        />
      </DashboardI18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole("link", { name: "Neue Kampagne" })).toBeTruthy();
    });

    expect({
      audienceHeader: screen.getByRole("columnheader", { name: "Zielgruppe" })
        .textContent,
      draftStatus: screen.getAllByText("Entwurf").length > 0,
      heading: screen.getByRole("heading", { level: 1 }).textContent,
      sentStatus: screen.getAllByText("Gesendet").length > 0,
      subjectHeader: screen.getByRole("columnheader", { name: "Betreff" })
        .textContent,
    }).toStrictEqual({
      audienceHeader: "Zielgruppe",
      draftStatus: true,
      heading: "Kampagnen,  2",
      sentStatus: true,
      subjectHeader: "Betreff",
    });
  });

  it("renders AutomationsPage and LinkTriggerInsertPopover in German", async () => {
    server.use(
      organizationsHandler([ACME]),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json(AUTOMATIONS_FIXTURE)
      ),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(
      <DashboardI18nProvider initialUserLocale="de">
        <AutomationsPage organization={organization} />
        <LinkTriggerInsertPopover
          format="html"
          organizationId={organization.id}
          trackClicks={false}
        />
      </DashboardI18nProvider>
    );

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Neue Automation" })
      ).toBeTruthy();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Link-Trigger einfügen" })
    );

    await waitFor(() => {
      expect(screen.getByText("Link-Trigger")).toBeTruthy();
    });

    expect({
      allTab: screen.getByRole("tab", { name: "Alle" }).textContent,
      blueprintsBtn: screen.getByRole("button", { name: "Vorlagen ansehen" })
        .textContent,
      heading: screen.getByRole("heading", { level: 1 }).textContent,
      manageLink: screen.getByRole("link", { name: "Verwalten" }).textContent,
      trackingOffNotice: screen.getByText(
        "Klick-Tracking ist für diese E-Mail aus. Aktiviere es, damit Link-Trigger beim Klick auslösen."
      ).textContent,
    }).toStrictEqual({
      allTab: "Alle",
      blueprintsBtn: "Vorlagen ansehen",
      heading: "Automationen,  1",
      manageLink: "Verwalten",
      trackingOffNotice:
        "Klick-Tracking ist für diese E-Mail aus. Aktiviere es, damit Link-Trigger beim Klick auslösen.",
    });
  });

  it("renders TemplatesPage, TransactionalLookupPage, and GrowthAnalyticsPage in German", async () => {
    server.use(
      organizationsHandler([ACME]),
      http.get("*/api/organizations/:organizationId/templates", () =>
        HttpResponse.json(TEMPLATES_PAGE_FIXTURE)
      ),
      http.get("*/api/organizations/:organizationId/transactional", () =>
        HttpResponse.json(TRANSACTIONAL_PAGE_FIXTURE)
      ),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([{ ...POSTMARK, defaultForTransactional: true }])
      ),
      http.get("*/api/organizations/:organizationId/sending-domains", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/analytics/growth", () =>
        HttpResponse.json(ANALYTICS_FIXTURE)
      )
    );

    renderWithOrganizations(
      <DashboardI18nProvider initialUserLocale="de">
        <TemplatesPage
          onSearch={noop}
          organization={organization}
          search={{}}
        />
        <TransactionalLookupPage
          onSearch={noop}
          organization={organization}
          search={{}}
        />
        <GrowthAnalyticsPage
          onSearch={noop}
          organization={organization}
          search={{}}
        />
      </DashboardI18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("Aktive Abonnenten")).toBeTruthy();
      expect(screen.getByRole("link", { name: "Neue Vorlage" })).toBeTruthy();
      expect(screen.getByRole("tab", { name: "Analyse" })).toBeTruthy();
    });

    expect({
      analyticsTopHeading: screen.getByRole("heading", {
        name: "Top-Kampagnen",
      }).textContent,
      templatesImportBtn: screen.getByRole("button", {
        name: "HTML / MJML importieren",
      }).textContent,
      transactionalQuickstartBtn: screen.getByRole("button", {
        name: "API-Schnellstart",
      }).textContent,
      transactionalRecentTab: screen.getByRole("tab", {
        name: "Letzte Sendungen",
      }).textContent,
    }).toStrictEqual({
      analyticsTopHeading: "Top-Kampagnen",
      templatesImportBtn: "HTML / MJML importieren",
      transactionalQuickstartBtn: "API-Schnellstart",
      transactionalRecentTab: "Letzte Sendungen",
    });
  });

  it("renders ShareProofingDialog in German under DashboardI18nProvider", async () => {
    server.use(
      organizationsHandler([ACME]),
      http.get(
        "*/api/organizations/:organizationId/campaigns/:campaignId/proofing",
        () => HttpResponse.json(PROOFING_STATUS_FIXTURE)
      )
    );

    const focusRef = { current: null };

    renderWithOrganizations(
      <DashboardI18nProvider initialUserLocale="de">
        <ShareProofingDialog
          canManage
          finalFocus={focusRef}
          mode="proofing"
          onOpenChange={noop}
          open
          organizationId={organization.id}
          target={{
            campaignId: CAMPAIGN_ID,
            kind: "campaign",
          }}
        />
      </DashboardI18nProvider>
    );

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Freigabelink erstellen" })
      ).toBeTruthy();
    });

    expect({
      closeBtn: screen.getByRole("button", { name: "Schließen" }).textContent,
      title: screen.getByText("Entwurf zur Freigabe teilen").textContent,
    }).toStrictEqual({
      closeBtn: "Schließen",
      title: "Entwurf zur Freigabe teilen",
    });
  });
});
