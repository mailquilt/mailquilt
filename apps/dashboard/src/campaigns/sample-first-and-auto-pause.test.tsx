import type { CampaignReport } from "@repo/domain";
import { CampaignIdSchema, Organization } from "@repo/domain";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { DEFAULT_SUPPRESSION_SYNC } from "../providers/test-providers.ts";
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

const SMTP_WITH_BOUNCE_MAILBOX = {
  ...POSTMARK,
  bounceMailbox: {
    consecutiveFailures: 0,
    createdAt: "2026-11-22T09:00:00.000Z",
    folder: "INBOX",
    host: "imap.example.com",
    lastError: null,
    lastPolledAt: null,
    nextPollAt: null,
    port: 993,
    returnPath: null,
    security: "tls",
    updatedAt: "2026-11-22T09:00:00.000Z",
    useVerp: false,
  },
  defaultForCampaigns: true,
  id: "pcn_01h455vb4pex5vsknk084sn02t",
  name: "SMTP (IMAP bounces)",
};

const SES_CONNECTION = {
  createdAt: "2026-11-22T09:00:00.000Z",
  defaultForCampaigns: true,
  defaultForTransactional: true,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: "Acme News" },
  id: "pcn_01h455vb4pex5vsknk084sn02r",
  name: "Amazon SES (us-east-1)",
  provider: "ses",
  suppressionSync: DEFAULT_SUPPRESSION_SYNC,
  ses: {
    authMode: "iam-role",
    bouncePreflight: null,
    configurationSetName: "mailquilt-feedback",
    enforcementStatus: null,
    healthCheckedAt: null,
    productionAccessEnabled: null,
    region: "us-east-1",
    roleArn: "arn:aws:iam::123456789012:role/mailquilt-ses",
    sendingEnabled: null,
    snsConfirmedAt: null,
    tenantName: null,
    tenantStatus: null,
    tenantStatusCause: null,
    tenantStatusOrigin: null,
    tenantStatusUpdatedAt: null,
  },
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
  abTest: null,
  botClicks: 0,
  bounced: 0,
  clicked: 0,
  complained: 0,
  delivered: 0,
  failed: 0,
  feedbackTracked: true,
  hardBounced: 0,
  humanClicked: 0,
  ispBreakdown: [],
  links: [],
  opened: 0,
  opensInflatedByPrivacyProtection: true,
  trackedDeliveredCount: 0,
  untrackedDeliveredCount: 0,
  reviewClicks: 0,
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

    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));

    const toggle = await screen.findByRole("switch", {
      name: "Sample-first sending",
    });

    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("true")
    );
    expect(
      screen.getByText(/Defaulted on because “Q4 Imported Leads” was imported/u)
    ).toBeDefined();
    expect(
      screen.getByText(
        /if complaints stay under 0\.08% and hard bounces under 2\.0%/u
      )
    ).toBeDefined();
    expect(screen.getByText(/240 contacts/u)).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.change(screen.getByLabelText("Subject"), {
      target: { value: DRAFT.subject },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await expect(create.received).resolves.toMatchObject({
      providerConnectionId: SES_CONNECTION.id,
      sampleFirst: true,
    });
  });

  it("disables Sample-first on plain SMTP with a new-tab setup link for admins", async () => {
    server.use(
      ...ready({
        connections: [POSTMARK],
        lists: [IMPORTED_LIST],
        recipients: 4800,
      })
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));

    const smtpToggle = await screen.findByRole("switch", {
      name: "Sample-first sending",
    });

    const setupLink = screen.getByRole("link", {
      name: /Set up bounce tracking/u,
    });

    expect(smtpToggle.dataset.disabled).toBeDefined();
    expect(
      screen.getByText(
        /Set up a bounce mailbox or feedback webhook on Postmark to enable sample-first sending\./u
      )
    ).toBeDefined();
    expect(setupLink.getAttribute("href")).toBe(
      `/providers/${POSTMARK.id}/bounces`
    );
    expect(setupLink.getAttribute("target")).toBe("_blank");
    expect(setupLink.getAttribute("rel")).toBe("noopener noreferrer");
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

    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));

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

    const report = await screen.findByRole("region", {
      name: "Campaign report",
    });

    expect({
      cardText: card.textContent ?? "",
      hasHealthStrip:
        screen.queryByRole("region", { name: "Delivery health summary" }) !==
        null,
      hasLimits:
        (report.textContent ?? "").includes(
          "Auto-pause limit: 2.0% hard bounces"
        ) && (report.textContent ?? "").includes("Auto-pause limit: 0.08%"),
    }).toMatchObject({
      cardText: expect.stringMatching(
        /Step 1: Done.*Step 2: Waiting.*Step 3: Queued/u
      ),
      hasHealthStrip: false,
      hasLimits: true,
    });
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
        "Paused automatically: complaint rate reached 0.27% (limit: 0.08%)"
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
        "Paused after 5% sample check: hard-bounce rate reached 7.5% (limit: 2.0%)"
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

  it("uses sent + syncBounced for hard-bounce rates in auto-pause banner and resume dialog", async () => {
    const hardBouncePaused = {
      ...SENDING,
      listIds: [IMPORTED_LIST.id],
      pauseDetail: "Hard-bounce rate reached 10.0%.",
      pauseReason: "hard-bounce-rate",
      providerConnectionId: SMTP_WITH_BOUNCE_MAILBOX.id,
      recipients: { failed: 10, sent: 90, total: 4800 },
      status: "paused",
    };

    server.use(
      ...ready({
        connections: [SMTP_WITH_BOUNCE_MAILBOX],
        lists: [IMPORTED_LIST],
        recipients: 4800,
      }),
      http.get(CAMPAIGN, () => HttpResponse.json(hardBouncePaused)),
      http.get(REPORT_URL, () =>
        HttpResponse.json(
          makeReport({
            bounced: 10,
            complained: 0,
            delivered: 90,
            failed: 10,
            hardBounced: 10,
            sent: 90,
          })
        )
      )
    );

    renderCampaign();

    await expect(
      screen.findByText(
        "Paused automatically: hard-bounce rate reached 10.0% (limit: 2.0%)"
      )
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Resume sending" }));

    const dialog = await screen.findByRole("alertdialog", {
      name: "Resume despite high hard-bounce rate?",
    });

    expect(dialog.textContent).toContain("(10 of 100 attempted sends)");
    expect(dialog.textContent).toContain("10.0% hard bounces");
  });

  it("shows a partial delivery report for cancelled campaigns with sends and avoids flashing 0.0% while auto-pause reports load", async () => {
    const cancelledWithSends = {
      ...SENDING,
      listIds: [IMPORTED_LIST.id],
      providerConnectionId: SMTP_WITH_BOUNCE_MAILBOX.id,
      recipients: { failed: 2, sent: 120, total: 500 },
      status: "cancelled",
    };

    server.use(
      ...ready({
        connections: [SMTP_WITH_BOUNCE_MAILBOX],
        lists: [IMPORTED_LIST],
        recipients: 500,
      }),
      http.get(CAMPAIGN, () => HttpResponse.json(cancelledWithSends)),
      http.get(REPORT_URL, () =>
        HttpResponse.json({
          abTest: null,
          botClicks: 0,
          bounced: 3,
          clicked: 14,
          complained: 1,
          delivered: 117,
          failed: 2,
          feedbackTracked: true,
          hardBounced: 2,
          humanClicked: 14,
          ispBreakdown: [],
          links: [],
          opened: 45,
          opensInflatedByPrivacyProtection: true,
          trackedDeliveredCount: 0,
          untrackedDeliveredCount: 0,
          reviewClicks: 0,
          sent: 120,
          softBounced: 1,
          syncBounced: 0,
          unsubscribed: 1,
        })
      )
    );

    renderCampaign();

    await expect(
      screen.findByText("Partial report: 120 sent before cancellation")
    ).resolves.toBeDefined();
    cleanup();

    const sampleFailedZeroDelivered = {
      ...SENDING,
      listIds: [IMPORTED_LIST.id],
      pauseDetail:
        "No sample emails were delivered; all sample sends failed before delivery.",
      pauseReason: "sample-failed",
      providerConnectionId: SMTP_WITH_BOUNCE_MAILBOX.id,
      recipients: { failed: 100, sent: 0, total: 2000 },
      sampleEvaluateAt: "2026-12-10T12:30:00.000Z",
      sampleEvaluatedAt: "2026-12-10T12:30:01.000Z",
      sampleFirst: true,
      sampleSize: 100,
      status: "paused",
    };

    server.use(
      ...ready({
        connections: [SMTP_WITH_BOUNCE_MAILBOX],
        lists: [IMPORTED_LIST],
        recipients: 2000,
      }),
      http.get(CAMPAIGN, () => HttpResponse.json(sampleFailedZeroDelivered)),
      http.get(REPORT_URL, () =>
        HttpResponse.json({
          abTest: null,
          botClicks: 0,
          bounced: 4,
          clicked: 0,
          complained: 0,
          delivered: 0,
          failed: 100,
          feedbackTracked: true,
          hardBounced: 0,
          humanClicked: 0,
          ispBreakdown: [],
          links: [],
          opened: 0,
          opensInflatedByPrivacyProtection: true,
          trackedDeliveredCount: 0,
          untrackedDeliveredCount: 0,
          reviewClicks: 0,
          sent: 0,
          softBounced: 4,
          syncBounced: 4,
          unsubscribed: 0,
        })
      )
    );

    renderCampaign();

    await expect(
      screen.findByText("Paused after 5% sample check")
    ).resolves.toBeDefined();
    expect(document.body.textContent).toContain(
      "No sample emails were delivered; all sample sends failed before delivery."
    );
    expect(document.body.textContent).not.toContain(
      "hard-bounce rate reached 0.0%"
    );
  });

  it("refreshes the Step 2 countdown clock immediately when sampleEvaluateAt transitions from null", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    try {
      const start = new Date("2026-11-26T09:00:00.000Z");
      vi.setSystemTime(start);

      const sendingSample = {
        ...SENDING,
        listIds: [IMPORTED_LIST.id],
        providerConnectionId: SMTP_WITH_BOUNCE_MAILBOX.id,
        recipients: { failed: 0, sent: 100, total: 2000 },
        sampleEvaluateAt: null,
        sampleEvaluatedAt: null,
        sampleFirst: true,
        sampleSize: 100,
        sendingStartedAt: start.toISOString(),
        status: "sending",
      };

      const withEvaluateAt = {
        ...sendingSample,
        sampleEvaluateAt: "2026-11-26T09:45:00.000Z",
      };

      let showEvaluateAt = false;

      server.use(
        ...ready({
          connections: [SMTP_WITH_BOUNCE_MAILBOX],
          lists: [IMPORTED_LIST],
          recipients: 2000,
        }),
        http.get(CAMPAIGN, () =>
          HttpResponse.json(showEvaluateAt ? withEvaluateAt : sendingSample)
        ),
        http.get(REPORT_URL, () =>
          HttpResponse.json({
            abTest: null,
            botClicks: 0,
            bounced: 0,
            clicked: 0,
            complained: 0,
            delivered: 100,
            failed: 0,
            feedbackTracked: true,
            hardBounced: 0,
            humanClicked: 0,
            ispBreakdown: [],
            links: [],
            opened: 0,
            opensInflatedByPrivacyProtection: false,
            trackedDeliveredCount: 0,
            untrackedDeliveredCount: 0,
            reviewClicks: 0,
            sent: 100,
            softBounced: 0,
            unsubscribed: 0,
          })
        )
      );

      renderCampaign();

      await expect(
        screen.findByText("Sample-first check in progress")
      ).resolves.toBeDefined();

      showEvaluateAt = true;
      vi.setSystemTime(new Date("2026-11-26T09:15:00.000Z"));

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2500);
      });

      await expect(
        screen.findByText(/Evaluates in 30 min/u)
      ).resolves.toBeDefined();
      expect(screen.queryByText(/Evaluates in 45 min/u)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
