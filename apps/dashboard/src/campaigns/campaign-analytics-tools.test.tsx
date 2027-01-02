import { CampaignIdSchema, Organization } from "@repo/domain";
import { fireEvent, screen, within } from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import { ACME_DOMAIN } from "../domains/test-domains.ts";
import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { CLOUDFLARE_EMAIL_SMTP_HOST } from "../providers/smtp-presets.ts";
import { server } from "../test-setup.ts";
import { CampaignPage } from "./campaign-page.tsx";
import {
  CAMPAIGN,
  DRAFT,
  ORGANIZATION,
  POSTMARK,
  ready,
  SENT,
} from "./test-campaigns.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const REPORT = `${CAMPAIGN}/report`;
const PREVIEW = `${CAMPAIGN}/preview`;
const TEST_SEND = `${CAMPAIGN}/test-send`;
const CONTACTS = `${ORGANIZATION}/contacts`;

const UNSAFE_JAVASCRIPT_URL = ["javascript", "alert(1)"].join(":");

const PreviewBody = Schema.Struct({
  contactId: Schema.optionalKey(Schema.String),
});

const PRIYA = {
  createdAt: "2026-11-01T09:00:00.000Z",
  email: "priya@fernhillcoffee.com",
  emailFrequency: "all",
  engagement: {
    bounced: 0,
    clicked: 2,
    complained: 0,
    humanClicked: 2,
    humanOpened: 5,
    lastClickedAt: null,
    lastHumanClickedAt: null,
    lastHumanOpenedAt: null,
    lastOpenedAt: null,
    lastSentAt: null,
    opened: 5,
    sent: 6,
    unsubscribed: 0,
  },
  addressFlags: [],
  addressVerificationStatus: null,
  addressVerifiedAt: null,
  fields: { first_name: "Priya" },
  id: "cnt_01h455vb4pex5vsknk084sn02q",
  optedOutAt: null,
  openPixelAllowed: null,
  clickProfilingAllowed: null,
  snoozedUntil: null,
  subscriptions: [],
  suppression: null,
  tags: [],
  locale: null,
};

const CONTACT_PAGE = {
  contacts: [PRIYA],
  next: null,
  previous: null,
  start: 0,
  total: 1,
};

const HEALTHY_REPORT = {
  abTest: null,
  botClicks: 48,
  bounced: 14,
  clicked: 412,
  complained: 2,
  delivered: 2590,
  failed: 0,
  feedbackTracked: true,
  hardBounced: 9,
  humanClicked: 364,
  ispBreakdown: [],
  links: [],
  opened: 1184,
  opensInflatedByPrivacyProtection: true,
  trackedDeliveredCount: 0,
  untrackedDeliveredCount: 0,
  reviewClicks: 4,
  sent: 2604,
  softBounced: 5,
  unsubscribed: 11,
};

const renderCampaignPage = (inOrganization = organization) =>
  renderWithOrganizations(
    <CampaignPage
      campaignId={CampaignIdSchema.make(DRAFT.id)}
      organization={inOrganization}
    />
  );

describe("campaign report, preview toolbar, test send, and tracking toggles", () => {
  beforeEach(() => {
    server.use(
      http.get(`${CAMPAIGN}/issues`, () =>
        HttpResponse.json({
          issues: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      )
    );
  });

  it("shows the delivery and engagement ledger for a sent campaign with tracking enabled", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...SENT,
          trackClicks: true,
          trackOpens: true,
        })
      ),
      http.get(REPORT, () => HttpResponse.json(HEALTHY_REPORT))
    );

    renderCampaignPage();

    const report = await screen.findByRole("region", {
      name: "Campaign report",
    });

    await expect(
      within(report).findByText("delivered (2,590 of 2,604 sent)")
    ).resolves.toBeDefined();
    expect({
      hasCouldntBeSent: within(report).queryByText("Couldn’t be sent") !== null,
      text: report.textContent ?? "",
    }).toMatchObject({
      hasCouldntBeSent: false,
      text: expect.stringContaining(
        "9 hard, 5 soft. Auto-pause limit: 2.0% hard bounces"
      ),
    });
    expect(report.textContent).toContain("99.5%");
    expect(report.textContent).toContain(
      "Totals are kept after raw events expire"
    );
    expect(report.textContent).toContain(
      "Inflated by Apple Mail Privacy Protection pre-fetches"
    );
  });

  it("shows Couldn’t be sent for tracked campaigns with failed recipients and avoids double-counting sync bounces", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...SENT,
          trackClicks: false,
          trackOpens: false,
        })
      ),
      http.get(REPORT, () =>
        HttpResponse.json({
          abTest: null,
          botClicks: 0,
          bounced: 5,
          clicked: 0,
          complained: 0,
          delivered: 98,
          failed: 4,
          feedbackTracked: true,
          hardBounced: 4,
          humanClicked: 0,
          ispBreakdown: [],
          links: [],
          opened: 0,
          opensInflatedByPrivacyProtection: false,
          trackedDeliveredCount: 0,
          untrackedDeliveredCount: 0,
          reviewClicks: 0,
          sent: 100,
          softBounced: 1,
          unsubscribed: 2,
        })
      )
    );

    renderCampaignPage();

    const report = await screen.findByRole("region", {
      name: "Campaign report",
    });

    await expect(
      within(report).findByText(
        "delivered (98 of 100 sent, 4 couldn’t be sent)"
      )
    ).resolves.toBeDefined();
    expect(within(report).getByText("Couldn’t be sent")).toBeDefined();
    expect(
      within(report).getByText(
        "Rejected or unreachable before the mail server accepted them"
      )
    ).toBeDefined();
    expect(report.textContent).toContain("4.9%");
    expect(report.textContent).toContain("3.8%");
  });

  it("renders raw accepted counts and an admin setup link when feedback was not tracked on SMTP", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...SENT,
          providerConnectionId: POSTMARK.id,
          trackClicks: true,
          trackOpens: true,
        })
      ),
      http.get(REPORT, () =>
        HttpResponse.json({
          abTest: null,
          botClicks: 18,
          bounced: 3,
          clicked: 120,
          complained: 0,
          delivered: 1196,
          failed: 4,
          feedbackTracked: false,
          hardBounced: 3,
          humanClicked: 102,
          ispBreakdown: [],
          links: [],
          opened: 400,
          opensInflatedByPrivacyProtection: false,
          trackedDeliveredCount: 0,
          untrackedDeliveredCount: 0,
          reviewClicks: 0,
          sent: 1196,
          softBounced: 0,
          unsubscribed: 6,
        })
      )
    );

    renderCampaignPage();

    const report = await screen.findByRole("region", {
      name: "Campaign report",
    });

    await expect(
      within(report).findByText("accepted by SMTP (4 couldn’t be sent)")
    ).resolves.toBeDefined();

    const setupLink = within(report).getByRole("link", {
      name: "Set up bounce tracking",
    });

    expect({
      hasAcceptedRow: within(report).queryByText("Accepted by SMTP") !== null,
      hasComplainedRow: within(report).queryByText("Complained") !== null,
      hasDeliveredRow: within(report).queryByText("Delivered") !== null,
      hasNoticeHeading:
        within(report).queryByText(
          "Delayed bounces and spam complaints weren’t tracked for this campaign"
        ) !== null,
      hasSyncBounceDetail:
        within(report).queryByText(
          "Includes 3 bounces rejected at send time"
        ) !== null,
      setupHref: setupLink.getAttribute("href"),
    }).toStrictEqual({
      hasAcceptedRow: true,
      hasComplainedRow: false,
      hasDeliveredRow: false,
      hasNoticeHeading: true,
      hasSyncBounceDetail: true,
      setupHref: `/providers/${POSTMARK.id}/bounces`,
    });
    expect(report.textContent).toContain("99.7%");
    expect(report.textContent).toContain("0.3%");
  });

  it("shows the tracking-off empty state without fake engagement zeros when tracking was disabled", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...SENT,
          trackClicks: false,
          trackOpens: false,
        })
      ),
      http.get(REPORT, () =>
        HttpResponse.json({
          ...HEALTHY_REPORT,
          clicked: 0,
          opened: 0,
        })
      )
    );

    renderCampaignPage();

    const report = await screen.findByRole("region", {
      name: "Campaign report",
    });

    await expect(
      within(report).findByText("Open and click tracking were off")
    ).resolves.toBeDefined();
    expect(within(report).queryByText("Opened")).toBeNull();
    expect(within(report).queryByText("Clicked")).toBeNull();
    expect(
      within(report).queryByRole("heading", { name: "Link clicks" })
    ).toBeNull();
  });

  it("keeps the sent email visible when the report fails to load and retries on Try again", async () => {
    let attempts = 0;

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({ ...SENT, trackClicks: true, trackOpens: true })
      ),
      http.get(REPORT, () => {
        attempts += 1;

        if (attempts === 1) {
          return HttpResponse.error();
        }

        return HttpResponse.json(HEALTHY_REPORT);
      })
    );

    renderCampaignPage();

    const retry = await screen.findByRole("button", { name: "Try again" });

    expect(screen.getByText("Couldn’t load the campaign report")).toBeDefined();
    expect(screen.getByTitle("Preview of the email")).toBeDefined();

    retry.focus();
    fireEvent.click(retry);

    await expect(
      screen.findByText("delivered (2,590 of 2,604 sent)")
    ).resolves.toBeDefined();
    expect(document.activeElement).toBe(
      screen.getByRole("region", { name: "Campaign report" })
    );
    expect(attempts).toBe(2);
  });

  it("renders per-link click rows in API order with formatted counts, safe external links, and plain text for unsafe protocols", async () => {
    const primaryUrl =
      "https://fernhillcoffee.com/roasts/autumn-harvest-2026?utm_source=newsletter&utm_campaign=oct-drop";

    const bareHttpUrl = "http://fernhillcoffee.com/";

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...SENT,
          trackClicks: true,
          trackOpens: true,
        })
      ),
      http.get(REPORT, () =>
        HttpResponse.json({
          ...HEALTHY_REPORT,
          links: [
            {
              botClicks: 112,
              humanClicks: 2296,
              reviewClicks: 4,
              totalClicks: 2412,
              uniqueClicks: 1318,
              uniqueHumanClicks: 1204,
              url: primaryUrl,
            },
            {
              botClicks: 0,
              humanClicks: 59,
              reviewClicks: 0,
              totalClicks: 59,
              uniqueClicks: 42,
              uniqueHumanClicks: 42,
              url: bareHttpUrl,
            },
            {
              botClicks: 2,
              humanClicks: 3,
              reviewClicks: 0,
              totalClicks: 5,
              uniqueClicks: 3,
              uniqueHumanClicks: 2,
              url: UNSAFE_JAVASCRIPT_URL,
            },
          ],
        })
      )
    );

    renderCampaignPage();

    const report = await screen.findByRole("region", {
      name: "Campaign report",
    });

    const heading = await within(report).findByRole("heading", {
      name: "Link clicks",
    });

    const table = within(report).getByRole("table", { name: "Link clicks" });

    const columnHeaders = within(table)
      .getAllByRole("columnheader")
      .map((header) => header.textContent);

    const renderedRows = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((row) => {
        const anchor = within(row).queryByRole("link");
        const cells = within(row).getAllByRole("cell");

        return {
          counts: cells.slice(1).map((cell) => cell.textContent),
          hasDecorativeIcon:
            anchor?.querySelector('svg[aria-hidden="true"]') !== null &&
            anchor !== null,
          href: anchor?.getAttribute("href") ?? null,
          plainTextTitle:
            anchor === null
              ? (cells[0]?.querySelector("[title]")?.getAttribute("title") ??
                null)
              : null,
          rel: anchor?.getAttribute("rel") ?? null,
          target: anchor?.getAttribute("target") ?? null,
          text: cells[0]?.textContent ?? "",
          title: anchor?.getAttribute("title") ?? null,
        };
      });

    expect({
      columnHeaders,
      headingRowText: heading.parentElement?.textContent,
      renderedRows,
    }).toStrictEqual({
      columnHeaders: ["Link", "Human unique", "Raw unique", "Raw total"],
      headingRowText: "Link clicks3",
      renderedRows: [
        {
          counts: ["Human unique1,204", "Raw unique1,318", "Raw total2,412"],
          hasDecorativeIcon: true,
          href: primaryUrl,
          plainTextTitle: null,
          rel: "noopener noreferrer",
          target: "_blank",
          text: "fernhillcoffee.com/roasts/autumn-harvest-2026?utm_source=newsletter&utm_campaign=oct-drop (opens in a new tab)2,296 human total, 112 bot clicks filtered, 4 flagged for review",
          title: primaryUrl,
        },
        {
          counts: ["Human unique42", "Raw unique42", "Raw total59"],
          hasDecorativeIcon: true,
          href: bareHttpUrl,
          plainTextTitle: null,
          rel: "noopener noreferrer",
          target: "_blank",
          text: "fernhillcoffee.com (opens in a new tab)59 human total",
          title: bareHttpUrl,
        },
        {
          counts: ["Human unique2", "Raw unique3", "Raw total5"],
          hasDecorativeIcon: false,
          href: null,
          plainTextTitle: UNSAFE_JAVASCRIPT_URL,
          rel: null,
          target: null,
          text: `${UNSAFE_JAVASCRIPT_URL}3 human total, 2 bot clicks filtered`,
          title: null,
        },
      ],
    });
  });

  it("shows the Link clicks empty state when click tracking is enabled and no clicks are recorded yet", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...SENT,
          trackClicks: true,
          trackOpens: true,
        })
      ),
      http.get(REPORT, () =>
        HttpResponse.json({
          ...HEALTHY_REPORT,
          clicked: 0,
          links: [],
        })
      )
    );

    renderCampaignPage();

    const report = await screen.findByRole("region", {
      name: "Campaign report",
    });

    const heading = await within(report).findByRole("heading", {
      name: "Link clicks",
    });

    expect(heading.parentElement?.textContent).toBe("Link clicks");
    expect(
      within(report).getByText("No link clicks recorded yet")
    ).toBeDefined();
    expect(
      within(report).getByText(
        "Clicks appear here once contacts follow a tracked link in this campaign."
      )
    ).toBeDefined();
    expect(within(report).queryByRole("table")).toBeNull();
  });

  it("waits with the loader while the report is pending without flashing an empty Link clicks state", async () => {
    const releaseReport = Effect.runSync(Deferred.make<boolean>());

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...SENT,
          trackClicks: true,
          trackOpens: true,
        })
      ),
      http.get(REPORT, async () => {
        await Effect.runPromise(Deferred.await(releaseReport));

        return HttpResponse.json({
          ...HEALTHY_REPORT,
          links: [
            {
              botClicks: 0,
              humanClicks: 12,
              reviewClicks: 0,
              totalClicks: 12,
              uniqueClicks: 8,
              uniqueHumanClicks: 8,
              url: "https://fernhillcoffee.com/tasting-room",
            },
          ],
        });
      })
    );

    renderCampaignPage();

    const report = await screen.findByRole("region", {
      name: "Campaign report",
    });

    expect(
      within(report).getByRole("status", { name: "Loading campaign report" })
    ).toBeDefined();
    expect(
      within(report).queryByRole("heading", { name: "Link clicks" })
    ).toBeNull();
    expect(
      within(report).queryByText("No link clicks recorded yet")
    ).toBeNull();

    await Effect.runPromise(Deferred.succeed(releaseReport, true));

    const table = await within(report).findByRole("table", {
      name: "Link clicks",
    });

    expect(within(table).getByRole("link").getAttribute("href")).toBe(
      "https://fernhillcoffee.com/tasting-room"
    );
  });

  it("toggles Desktop/Mobile and Light/Dark preview in a sandboxed iframe", async () => {
    server.use(
      ...ready(),
      http.get(CONTACTS, () => HttpResponse.json(CONTACT_PAGE)),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...DRAFT,
          html: "<p>Hi {{ first_name | default: 'there' }}</p>",
          subject: "Hello {{ first_name | default: 'friend' }}",
        })
      ),
      http.post(PREVIEW, () =>
        HttpResponse.json({
          html: "<p>Hi there</p>",
          preheader: null,
          subject: "Hello friend",
          text: "Hi there",
        })
      )
    );

    renderCampaignPage();

    await expect(screen.findByText("Hello friend")).resolves.toBeDefined();

    const frame = screen.getByTitle("Preview of the email");

    expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");

    const mobile = screen.getByRole("button", { name: "Mobile" });
    const dark = screen.getByRole("button", { name: "Dark" });

    fireEvent.click(mobile);
    fireEvent.click(dark);

    expect(mobile.getAttribute("aria-pressed")).toBe("true");
    expect(dark.getAttribute("aria-pressed")).toBe("true");
    expect(frame.getAttribute("srcdoc")).toContain("color-scheme:dark");
  });

  it("personalizes the server preview, updates Preview as accessible name, and shows empty search state", async () => {
    const previewRequests: unknown[] = [];

    server.use(
      http.get(CONTACTS, ({ request }) => {
        const search = new URL(request.url).searchParams.get("search") ?? "";

        if (search.toLowerCase().includes("nomatch")) {
          return HttpResponse.json({
            contacts: [],
            next: null,
            previous: null,
            start: 0,
            total: 0,
          });
        }

        return HttpResponse.json(CONTACT_PAGE);
      }),
      ...ready(),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...DRAFT,
          html: "<p>Hi {{ first_name | default: 'there' }}</p>",
          subject: "Hello {{ first_name | default: 'friend' }}",
        })
      ),
      http.post(PREVIEW, async ({ request }) => {
        const body = Schema.decodeUnknownSync(PreviewBody)(
          await request.json()
        );

        previewRequests.push(body);

        if (body.contactId === PRIYA.id) {
          return HttpResponse.json({
            html: "<p>Hi Priya</p>",
            preheader: null,
            subject: "Hello Priya",
            text: "Hi Priya",
          });
        }

        return HttpResponse.json({
          html: "<p>Hi there</p>",
          preheader: null,
          subject: "Hello friend",
          text: "Hi there",
        });
      })
    );

    renderCampaignPage();

    await expect(screen.findByText("Hello friend")).resolves.toBeDefined();

    const trigger = screen.getByRole("combobox", {
      name: /Preview as.*Sample values/u,
    });

    fireEvent.click(trigger);

    const option = await screen.findByRole("option", { name: PRIYA.email });

    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.pointerUp(option, { pointerType: "mouse" });
    fireEvent.click(option);

    await expect(screen.findByText("Hello Priya")).resolves.toBeDefined();
    expect(previewRequests).toContainEqual({ contactId: PRIYA.id });
    expect(
      screen.getByRole("combobox", {
        name: new RegExp(`Preview as.*${PRIYA.email}`, "u"),
      })
    ).toBeDefined();

    fireEvent.click(trigger);

    const searchInput = await screen.findByLabelText(
      "Filter preview contacts by email"
    );

    fireEvent.change(searchInput, { target: { value: "nomatch@example.com" } });

    await screen.findByText(/No contacts match “nomatch@example\.com”\./u);
    expect(screen.queryByRole("option", { name: PRIYA.email })).toBeNull();
  });

  it("shows an inline error banner when sending a test email is rate-limited", async () => {
    server.use(
      http.get(CONTACTS, () => HttpResponse.json(CONTACT_PAGE)),
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.post(PREVIEW, () =>
        HttpResponse.json({
          html: DRAFT.html,
          preheader: null,
          subject: DRAFT.subject,
          text: "Hello",
        })
      ),
      http.post(TEST_SEND, () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 180 },
          { status: 429 }
        )
      )
    );

    renderCampaignPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More campaign actions" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Send test" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Send a test email",
    });

    fireEvent.submit(dialog.querySelector("form") ?? document.body);

    await expect(within(dialog).findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "You’ve sent 10 test emails in the last 10 minutes. Try again in 3 minutes."
    );
  });

  it("renders the Mailbox providers breakdown table and flags single-ISP bounce spikes", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...SENT,
          trackClicks: true,
          trackOpens: true,
        })
      ),
      http.get(REPORT, () =>
        HttpResponse.json({
          ...HEALTHY_REPORT,
          ispBreakdown: [
            {
              bounced: 1,
              clicked: 120,
              complained: 0,
              delivered: 599,
              hardBounced: 1,
              provider: "gmail",
              sent: 600,
              softBounced: 0,
            },
            {
              bounced: 6,
              clicked: 15,
              complained: 0,
              delivered: 174,
              hardBounced: 5,
              provider: "outlook",
              sent: 180,
              softBounced: 1,
            },
          ],
        })
      )
    );

    renderCampaignPage();

    const table = await screen.findByRole("table", {
      name: "Mailbox providers",
    });

    expect(table.textContent).toContain("Gmail");
    expect(table.textContent).toContain("Outlook / Hotmail");

    const spikeAlert = screen.getByRole("alert");

    expect(spikeAlert.textContent).toContain(
      "Single-provider deliverability spike detected"
    );
    expect(spikeAlert.textContent).toContain(
      "Outlook / Hotmail hard-bounce rate reached 2.8% (limit: 2.0%)"
    );
  });

  it("surfaces SPF bulk-sender, shared-domain, and Cloudflare Email transactional-only warnings in CampaignPreflight", async () => {
    const cloudflareConn = {
      ...POSTMARK,
      defaultForCampaigns: true,
      defaultForTransactional: true,
      from: { email: "news@acme.example", name: "Acme News" },
      name: "Cloudflare SMTP",
      smtp: {
        host: CLOUDFLARE_EMAIL_SMTP_HOST,
        port: 465,
        security: "tls",
      },
    };

    const missingSpfDomain = {
      ...ACME_DOMAIN,
      check: {
        ...ACME_DOMAIN.check,
        spf: {
          name: "acme.example",
          problem: "missing",
          record: null,
          status: "warn",
        },
        status: "warning",
      },
    };

    server.use(
      ...ready({
        connections: [cloudflareConn],
        domains: [missingSpfDomain],
        recipients: 6000,
      }),
      http.get(CONTACTS, () => HttpResponse.json(CONTACT_PAGE)),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.post(PREVIEW, () =>
        HttpResponse.json({
          html: DRAFT.html,
          preheader: null,
          subject: DRAFT.subject,
          text: "Hello",
        })
      )
    );

    renderCampaignPage();

    const preflight = await screen.findByRole("region", {
      name: "Ready to send",
    });

    expect(preflight.textContent).toContain(
      "SPF required for bulk delivery (6,000 recipients)"
    );
    expect(preflight.textContent).toContain("550 5.7.515");
    expect(preflight.textContent).toContain("550 5.7.27");
    expect(preflight.textContent).toContain(
      "Cloudflare Email is transactional only"
    );
    expect(preflight.textContent).toContain(
      "Same From address as transactional mail (news@acme.example)"
    );
  });

  it("keeps unaligned SPF return-path warnings visible in CampaignPreflight when SPF itself has no missing/several problem", async () => {
    const unalignedReturnPathDomain = {
      ...ACME_DOMAIN,
      check: {
        ...ACME_DOMAIN.check,
        returnPath: {
          aligned: false,
          hasMx: true,
          name: "bounces.other.example",
          status: "warn",
        },
        spf: {
          name: "bounces.other.example",
          problem: null,
          record: "v=spf1 include:_spf.other.example ~all",
          status: "pass",
        },
        status: "warning",
      },
      returnPath: "bounces.other.example",
    };

    server.use(
      ...ready({
        domains: [unalignedReturnPathDomain],
        recipients: 120,
      }),
      http.get(CONTACTS, () => HttpResponse.json(CONTACT_PAGE)),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.post(PREVIEW, () =>
        HttpResponse.json({
          html: DRAFT.html,
          preheader: null,
          subject: DRAFT.subject,
          text: "Hello",
        })
      )
    );

    renderCampaignPage();

    const preflight = await screen.findByRole("region", {
      name: "Ready to send",
    });

    expect(preflight.textContent).toContain(
      "acme.example is ready, with 1 warning (re-checked when you send)."
    );
    expect(
      within(preflight).getByRole("link", { name: "Review DNS" })
    ).toBeDefined();
  });

  it("shows synchronous SMTP hard bounces and single-ISP spike alerts even when feedbackTracked is false", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...SENT,
          providerConnectionId: POSTMARK.id,
          trackClicks: false,
          trackOpens: false,
        })
      ),
      http.get(REPORT, () =>
        HttpResponse.json({
          abTest: null,
          botClicks: 0,
          bounced: 10,
          clicked: 0,
          complained: 0,
          delivered: 770,
          failed: 10,
          feedbackTracked: false,
          hardBounced: 10,
          humanClicked: 0,
          ispBreakdown: [
            {
              bounced: 0,
              clicked: 0,
              complained: 0,
              delivered: 600,
              hardBounced: 0,
              provider: "gmail",
              sent: 600,
              softBounced: 0,
            },
            {
              bounced: 10,
              clicked: 0,
              complained: 0,
              delivered: 170,
              hardBounced: 10,
              provider: "outlook",
              sent: 170,
              softBounced: 0,
            },
          ],
          links: [],
          opened: 0,
          opensInflatedByPrivacyProtection: false,
          trackedDeliveredCount: 0,
          untrackedDeliveredCount: 0,
          reviewClicks: 0,
          sent: 770,
          softBounced: 0,
          unsubscribed: 0,
        })
      )
    );

    renderCampaignPage();

    const table = await screen.findByRole("table", {
      name: "Mailbox providers",
    });

    const headers = within(table)
      .getAllByRole("columnheader")
      .map((header) => header.textContent);

    expect(headers).toStrictEqual(["Provider", "Sent", "Hard bounced"]);
    expect(table.textContent).toContain("Outlook / Hotmail");
    expect(table.textContent).toContain("5.6%");

    const spikeAlert = screen.getByRole("alert");

    expect(spikeAlert.textContent).toContain(
      "Single-provider deliverability spike detected"
    );
    expect(spikeAlert.textContent).toContain(
      "Outlook / Hotmail hard-bounce rate reached 5.6% (limit: 2.0%)"
    );
  });

  it("marks a broadcast-less Lettermint connection as a blocking failure in CampaignPreflight", async () => {
    const lettermintTrxOnly = {
      ...POSTMARK,
      defaultForCampaigns: true,
      defaultForTransactional: true,
      from: { email: "news@acme.example", name: "Acme News" },
      lettermint: {
        broadcastRoute: null,
        sandboxRoute: null,
        transactionalRoute: "default",
        webhookConfigured: true,
      },
      name: "Lettermint Transactional",
      provider: "lettermint" as const,
    };

    server.use(
      ...ready({
        connections: [lettermintTrxOnly],
        recipients: 120,
      }),
      http.get(CONTACTS, () => HttpResponse.json(CONTACT_PAGE)),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.post(PREVIEW, () =>
        HttpResponse.json({
          html: DRAFT.html,
          preheader: null,
          subject: DRAFT.subject,
          text: "Hello",
        })
      )
    );

    renderCampaignPage();

    const preflight = await screen.findByRole("region", {
      name: "Before you send",
    });

    const sendNow = screen.getByRole<HTMLButtonElement>("button", {
      name: "Send now",
    });

    const schedule = screen.getByRole<HTMLButtonElement>("button", {
      name: "Schedule",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "More campaign actions" })
    );

    expect({
      hasBroadcastRouteFail: preflight.textContent.includes(
        "Action required: Lettermint Broadcast route missing"
      ),
      hasConfigureLink:
        within(preflight).queryByRole("link", {
          name: "Configure Broadcast route",
        }) !== null,
      hasPassingConnectionRow: preflight.textContent.includes(
        "Provider connection"
      ),
      hasSendTestItem:
        screen.queryByRole("menuitem", { name: "Send test" }) !== null,
      scheduleDisabled: schedule.disabled,
      sendNowDisabled: sendNow.disabled,
    }).toStrictEqual({
      hasBroadcastRouteFail: true,
      hasConfigureLink: true,
      hasPassingConnectionRow: false,
      hasSendTestItem: false,
      scheduleDisabled: true,
      sendNowDisabled: true,
    });
  });

  it("warns on a scheduled campaign whose Lettermint connection has no Broadcast route", async () => {
    const lettermintTrxOnly = {
      ...POSTMARK,
      defaultForCampaigns: true,
      defaultForTransactional: true,
      from: { email: "news@acme.example", name: "Acme News" },
      lettermint: {
        broadcastRoute: null,
        sandboxRoute: null,
        transactionalRoute: "default",
        webhookConfigured: true,
      },
      name: "Lettermint Transactional",
      provider: "lettermint" as const,
    };

    const scheduled = {
      ...DRAFT,
      schedule: {
        at: "2027-01-15T14:00:00.000Z",
        localDate: "2027-01-15",
        localTime: "14:00",
        missed: null,
        timeZone: "UTC",
      },
      status: "scheduled" as const,
    };

    server.use(
      ...ready({
        connections: [lettermintTrxOnly],
        recipients: 120,
      }),
      http.get(CONTACTS, () => HttpResponse.json(CONTACT_PAGE)),
      http.get(CAMPAIGN, () => HttpResponse.json(scheduled)),
      http.post(PREVIEW, () =>
        HttpResponse.json({
          html: scheduled.html,
          preheader: null,
          subject: scheduled.subject,
          text: "Hello",
        })
      )
    );

    renderCampaignPage();

    const banner = await screen.findByText(
      /Lettermint Transactional has no Broadcast route/u
    );

    expect(banner).toBeTruthy();
  });
});
