import type { CampaignReport } from "@repo/domain";
import { CampaignIdSchema, Organization } from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { NewCampaignPage } from "./campaign-form-pages.tsx";
import { CampaignPage } from "./campaign-page.tsx";
import {
  CAMPAIGN,
  CAMPAIGNS,
  campaignPageDefaults,
  DRAFT,
  POSTMARK,
  ready,
  ROAST,
  SENDING,
} from "./test-campaigns.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const SES_CONNECTION = {
  createdAt: "2026-11-22T09:00:00.000Z",
  defaultForCampaigns: true,
  defaultForTransactional: true,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: "Acme News" },
  id: "pcn_01h455vb4pex5vsknk084sn02r",
  name: "Amazon SES (us-east-1)",
  provider: "ses",
  ses: {
    authMode: "iam-role",
    configurationSetName: "mailquilt-feedback",
    region: "us-east-1",
    roleArn: "arn:aws:iam::123456789012:role/mailquilt-ses",
  },
};

const CLOUDFLARE_CONNECTION = {
  cloudflare: { accountId: "0123456789abcdef0123456789abcdef" },
  createdAt: "2026-11-22T09:00:00.000Z",
  defaultForCampaigns: false,
  defaultForTransactional: false,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: "Acme News" },
  id: "pcn_01h455vb4pex5vsknk084sn02s",
  name: "Cloudflare Email",
  provider: "cloudflare",
};

const IMPORTED_LIST = {
  ...ROAST,
  id: "lst_01h455vb4pex5vsknk084sn02s",
  lastImportedAt: "2026-12-10T10:00:00.000Z",
  lastSentAt: null,
  name: "Q4 Imported Leads",
  subscriptions: { pending: 0, subscribed: 4800, unsubscribed: 0 },
};

const REPORT_URL = `${CAMPAIGN}/report`;
const SEND_URL = `${CAMPAIGN}/send`;
const RESUME_URL = `${CAMPAIGN}/resume`;

const Body = Schema.Record(Schema.String, Schema.Unknown);

const answerWith = (campaign: typeof DRAFT, status: number) => {
  const received = Deferred.makeUnsafe<typeof Body.Type>();

  return {
    handler: async ({ request }: { request: Request }) => {
      Deferred.doneUnsafe(
        received,
        Effect.succeed(Schema.decodeUnknownSync(Body)(await request.json()))
      );

      return HttpResponse.json(campaign, { status });
    },
    received: Effect.runPromise(Deferred.await(received)),
  };
};

const makeReport = (
  overrides: Partial<typeof CampaignReport.Encoded> = {}
) => ({
  bounced: 0,
  clicked: 0,
  complained: 0,
  delivered: 0,
  hardBounced: 0,
  links: [],
  opened: 0,
  opensInflatedByPrivacyProtection: true,
  sent: 0,
  softBounced: 0,
  unsubscribed: 0,
  ...overrides,
});

const renderCampaign = () =>
  renderWithOrganizations(
    <CampaignPage
      campaignId={CampaignIdSchema.make(DRAFT.id)}
      organization={organization}
    />
  );

describe("sample-first sending and auto-pause UI", () => {
  beforeEach(() => {
    server.use(...campaignPageDefaults);
  });

  it("auto-defaults Sample-first ON for a newly imported List on Amazon SES and submits sampleFirst: true", async () => {
    const saved = {
      ...DRAFT,
      listIds: [IMPORTED_LIST.id],
      providerConnectionId: SES_CONNECTION.id,
      sampleFirst: true,
    };

    const create = answerWith(saved, 201);

    server.use(
      ...ready({
        connections: [SES_CONNECTION],
        lists: [IMPORTED_LIST],
        recipients: 4800,
      }),
      http.post(CAMPAIGNS, create.handler)
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    const toggle = await screen.findByRole("switch", {
      name: "Sample-first sending",
    });

    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("true")
    );
    expect(
      screen.getByText(/Defaulted on because “Q4 Imported Leads” was imported/u)
    ).toBeDefined();
    expect(screen.getByText(/240 contacts/u)).toBeDefined();

    fireEvent.change(screen.getByLabelText("Subject"), {
      target: { value: DRAFT.subject },
    });
    fireEvent.change(screen.getByLabelText("Content"), {
      target: { value: DRAFT.html },
    });
    fireEvent.submit(
      screen.getByRole("button", { name: "Save draft" }).closest("form") ??
        document.body
    );

    await expect(create.received).resolves.toMatchObject({
      providerConnectionId: SES_CONNECTION.id,
      sampleFirst: true,
    });
  });

  it("disables Sample-first with explanation on SMTP", async () => {
    server.use(
      ...ready({
        connections: [POSTMARK],
        lists: [IMPORTED_LIST],
        recipients: 4800,
      })
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    const smtpToggle = await screen.findByRole("switch", {
      name: "Sample-first sending",
    });

    expect(smtpToggle.dataset.disabled).toBeDefined();
    expect(
      screen.getByText(
        "Available on Amazon SES connections, which report bounce and complaint feedback."
      )
    ).toBeDefined();
  });

  it("disables Sample-first with explanation on Cloudflare Email", async () => {
    server.use(
      ...ready({
        connections: [CLOUDFLARE_CONNECTION],
        lists: [IMPORTED_LIST],
        recipients: 4800,
      })
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    const cfToggle = await screen.findByRole("switch", {
      name: "Sample-first sending",
    });

    expect(cfToggle.dataset.disabled).toBeDefined();
    expect(
      screen.getByText(
        "Available on Amazon SES connections, which report bounce and complaint feedback."
      )
    ).toBeDefined();
  });

  it("shows calm auto-skip note and disables Sample-first below 200 recipients on SES", async () => {
    server.use(
      ...ready({
        connections: [SES_CONNECTION],
        lists: [IMPORTED_LIST],
        recipients: 150,
      })
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    const toggle = await screen.findByRole("switch", {
      name: "Sample-first sending",
    });

    await waitFor(() => expect(toggle.dataset.disabled).toBeDefined());
    expect(
      screen.getByText(/Skipped automatically below 200 recipients\./u)
    ).toBeDefined();
  });

  it("reflects active Sample-first sending in the Send confirmation dialog", async () => {
    let sent = 0;

    const sampleDraft = {
      ...DRAFT,
      listIds: [IMPORTED_LIST.id],
      providerConnectionId: SES_CONNECTION.id,
      sampleFirst: true,
    };

    server.use(
      ...ready({
        connections: [SES_CONNECTION],
        lists: [IMPORTED_LIST],
        recipients: 4800,
      }),
      http.get(CAMPAIGN, () => HttpResponse.json(sampleDraft)),
      http.post(SEND_URL, () => {
        sent += 1;

        return HttpResponse.json({
          ...sampleDraft,
          recipients: { failed: 0, sent: 0, total: 4800 },
          sampleSize: 240,
          sendingStartedAt: "2026-12-10T12:00:00.000Z",
          status: "sending",
        });
      })
    );

    renderCampaign();

    fireEvent.click(await screen.findByRole("button", { name: "Send now" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Send 240-contact sample first?",
    });

    expect(dialog.textContent).toContain("30 minutes");
    expect(dialog.textContent).toContain("4,560");

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Start sample send" })
    );

    await waitFor(() => expect(sent).toBe(1));
  });

  it("renders the Sample-first check in progress LayerCard and health strip during the 30-minute hold", async () => {
    const evaluateAt = new Date(Date.now() + 18 * 60 * 1000).toISOString();

    const holding = {
      ...SENDING,
      listIds: [IMPORTED_LIST.id],
      providerConnectionId: SES_CONNECTION.id,
      recipients: { failed: 0, sent: 240, total: 4800 },
      sampleEvaluateAt: evaluateAt,
      sampleEvaluatedAt: null,
      sampleFirst: true,
      sampleSize: 240,
      status: "sending",
    };

    server.use(
      ...ready({
        connections: [SES_CONNECTION],
        lists: [IMPORTED_LIST],
        recipients: 4800,
      }),
      http.get(CAMPAIGN, () => HttpResponse.json(holding)),
      http.get(REPORT_URL, () =>
        HttpResponse.json(
          makeReport({
            complained: 0,
            delivered: 237,
            hardBounced: 3,
            sent: 240,
          })
        )
      )
    );

    renderCampaign();

    const card = await screen.findByRole("region", {
      name: "Sample-first check in progress",
    });

    expect(card.textContent).toContain("Step 1: Done");
    expect(card.textContent).toContain("Step 2: Waiting");
    expect(card.textContent).toContain("Step 3: Queued");
    expect(screen.getByText("Auto-pause limit: 5%")).toBeDefined();
    expect(screen.getByText("Auto-pause limit: 0.2%")).toBeDefined();
  });

  it("shows the complaint-rate auto-pause banner and destructive resume dialog", async () => {
    let resumed = 0;

    const paused = {
      ...SENDING,
      listIds: [IMPORTED_LIST.id],
      pauseDetail: "Complaint rate reached 0.27% (4 of 1,500 sent).",
      pauseReason: "complaint-rate",
      providerConnectionId: SES_CONNECTION.id,
      recipients: { failed: 0, sent: 1500, total: 4800 },
      status: "paused",
    };

    server.use(
      ...ready({
        connections: [SES_CONNECTION],
        lists: [IMPORTED_LIST],
        recipients: 4800,
      }),
      http.get(CAMPAIGN, () => HttpResponse.json(paused)),
      http.get(REPORT_URL, () =>
        HttpResponse.json(
          makeReport({
            complained: 4,
            delivered: 1476,
            hardBounced: 20,
            sent: 1500,
          })
        )
      ),
      http.post(RESUME_URL, () => {
        resumed += 1;

        return HttpResponse.json({
          ...paused,
          pauseDetail: null,
          pauseReason: null,
          status: "sending",
        });
      })
    );

    renderCampaign();

    await expect(
      screen.findByText(
        "Paused automatically: complaint rate reached 0.27% (limit: 0.2%)"
      )
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Resume sending" }));

    const dialog = await screen.findByRole("alertdialog", {
      name: "Resume despite high complaint rate?",
    });

    expect(dialog.textContent).toContain("3,300");

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Resume sending" })
    );

    await waitFor(() => expect(resumed).toBe(1));
  });

  it("shows the hard-bounce-rate auto-pause banner and destructive resume dialog", async () => {
    const paused = {
      ...SENDING,
      listIds: [IMPORTED_LIST.id],
      pauseDetail: "Hard-bounce rate reached 5.4% (54 of 1,000 sent).",
      pauseReason: "hard-bounce-rate",
      providerConnectionId: SES_CONNECTION.id,
      recipients: { failed: 0, sent: 1000, total: 4800 },
      status: "paused",
    };

    server.use(
      ...ready({
        connections: [SES_CONNECTION],
        lists: [IMPORTED_LIST],
        recipients: 4800,
      }),
      http.get(CAMPAIGN, () => HttpResponse.json(paused)),
      http.get(REPORT_URL, () =>
        HttpResponse.json(
          makeReport({
            complained: 0,
            delivered: 946,
            hardBounced: 54,
            sent: 1000,
          })
        )
      )
    );

    renderCampaign();

    await expect(
      screen.findByText(
        "Paused automatically: hard-bounce rate reached 5.4% (limit: 5%)"
      )
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Resume sending" }));

    await expect(
      screen.findByRole("alertdialog", {
        name: "Resume despite high hard-bounce rate?",
      })
    ).resolves.toBeDefined();
  });

  it("shows the sample-failed auto-pause banner, dialog copy, and inline resume error", async () => {
    const paused = {
      ...SENDING,
      listIds: [IMPORTED_LIST.id],
      pauseDetail: "5% sample hard-bounce rate reached 7.5% (18 of 240 sent).",
      pauseReason: "sample-failed",
      providerConnectionId: SES_CONNECTION.id,
      recipients: { failed: 0, sent: 240, total: 4800 },
      sampleEvaluateAt: "2026-12-10T12:30:00.000Z",
      sampleEvaluatedAt: "2026-12-10T12:30:01.000Z",
      sampleFirst: true,
      sampleSize: 240,
      status: "paused",
    };

    server.use(
      ...ready({
        connections: [SES_CONNECTION],
        lists: [IMPORTED_LIST],
        recipients: 4800,
      }),
      http.get(CAMPAIGN, () => HttpResponse.json(paused)),
      http.get(REPORT_URL, () =>
        HttpResponse.json(
          makeReport({
            complained: 0,
            delivered: 222,
            hardBounced: 18,
            sent: 240,
          })
        )
      ),
      http.post(RESUME_URL, () =>
        HttpResponse.json(
          { _tag: "ServiceUnavailable", message: "try again" },
          { status: 503 }
        )
      )
    );

    renderCampaign();

    await expect(
      screen.findByText(
        "Paused after 5% sample check: hard-bounce rate reached 7.5% (limit: 5%)"
      )
    ).resolves.toBeDefined();
    expect(screen.getByText(/4,560 contacts were never sent/u)).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Resume sending" }));

    const dialog = await screen.findByRole("alertdialog", {
      name: "Send remaining 4,560 contacts anyway?",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Resume sending" })
    );

    await expect(within(dialog).findByRole("alert")).resolves.toBeDefined();
  });
});
