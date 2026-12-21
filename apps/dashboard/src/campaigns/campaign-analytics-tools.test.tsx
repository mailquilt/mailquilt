import { CampaignIdSchema, Organization } from "@repo/domain";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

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
  DRAFT,
  ORGANIZATION,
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
  engagement: {
    bounced: 0,
    clicked: 2,
    complained: 0,
    lastClickedAt: null,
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
  subscriptions: [],
  suppression: null,
  tags: [],
};

const CONTACT_PAGE = {
  contacts: [PRIYA],
  next: null,
  previous: null,
  start: 0,
  total: 1,
};

const HEALTHY_REPORT = {
  bounced: 14,
  clicked: 412,
  complained: 2,
  delivered: 2590,
  failed: 0,
  feedbackTracked: true,
  hardBounced: 9,
  links: [],
  opened: 1184,
  opensInflatedByPrivacyProtection: true,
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
    expect(report.textContent).toContain("99.5%");
    expect(report.textContent).toContain(
      "Totals are kept after raw events expire"
    );
    expect(report.textContent).toContain("9 hard, 5 soft");
    expect(report.textContent).toContain(
      "Inflated by Apple Mail Privacy Protection pre-fetches"
    );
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

  it("renders an empty proportional bar when sent is 0 and avoids rounding-dust segments when delivered + bounced === sent", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(SENT)),
      http.get(REPORT, () =>
        HttpResponse.json({
          bounced: 0,
          clicked: 0,
          complained: 0,
          delivered: 0,
          failed: 0,
          feedbackTracked: true,
          hardBounced: 0,
          links: [],
          opened: 0,
          opensInflatedByPrivacyProtection: false,
          sent: 0,
          softBounced: 0,
          unsubscribed: 0,
        })
      )
    );
    renderCampaignPage();

    await screen.findByText("delivered (0 of 0 sent)");
    expect(document.querySelector(".mq-report-bar")?.children).toHaveLength(0);
    cleanup();

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(SENT)),
      http.get(REPORT, () =>
        HttpResponse.json({
          bounced: 1,
          clicked: 0,
          complained: 0,
          delivered: 2,
          failed: 0,
          feedbackTracked: true,
          hardBounced: 1,
          links: [],
          opened: 0,
          opensInflatedByPrivacyProtection: false,
          sent: 3,
          softBounced: 0,
          unsubscribed: 0,
        })
      )
    );
    renderCampaignPage();

    await screen.findByText("delivered (2 of 3 sent)");
    expect(document.querySelector(".mq-report-seg-other")).toBeNull();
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
            { totalClicks: 2412, uniqueClicks: 1318, url: primaryUrl },
            { totalClicks: 59, uniqueClicks: 42, url: bareHttpUrl },
            { totalClicks: 5, uniqueClicks: 3, url: UNSAFE_JAVASCRIPT_URL },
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
      columnHeaders: ["Link", "Unique", "Total"],
      headingRowText: "Link clicks3",
      renderedRows: [
        {
          counts: ["Unique1,318", "Total2,412"],
          hasDecorativeIcon: true,
          href: primaryUrl,
          plainTextTitle: null,
          rel: "noopener noreferrer",
          target: "_blank",
          text: "fernhillcoffee.com/roasts/autumn-harvest-2026?utm_source=newsletter&utm_campaign=oct-drop (opens in a new tab)",
          title: primaryUrl,
        },
        {
          counts: ["Unique42", "Total59"],
          hasDecorativeIcon: true,
          href: bareHttpUrl,
          plainTextTitle: null,
          rel: "noopener noreferrer",
          target: "_blank",
          text: "fernhillcoffee.com (opens in a new tab)",
          title: bareHttpUrl,
        },
        {
          counts: ["Unique3", "Total5"],
          hasDecorativeIcon: false,
          href: null,
          plainTextTitle: UNSAFE_JAVASCRIPT_URL,
          rel: null,
          target: null,
          text: UNSAFE_JAVASCRIPT_URL,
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

  it("omits the Link clicks section when click tracking was off for the campaign", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...SENT,
          trackClicks: false,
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

    await expect(
      within(report).findByText("Click tracking was off for this campaign.")
    ).resolves.toBeDefined();
    expect(
      within(report).queryByRole("heading", { name: "Link clicks" })
    ).toBeNull();
    expect(
      within(report).queryByText("No link clicks recorded yet")
    ).toBeNull();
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
              totalClicks: 12,
              uniqueClicks: 8,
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

  it("personalizes the server preview when choosing a Contact in Preview as", async () => {
    const previewRequests: unknown[] = [];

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
      http.post(PREVIEW, async ({ request }) => {
        const body = Schema.decodeUnknownSync(PreviewBody)(
          await request.json()
        );

        previewRequests.push(body);

        if (body.contactId === PRIYA.id) {
          return HttpResponse.json({
            html: "<p>Hi Priya</p>",
            subject: "Hello Priya",
            text: "Hi Priya",
          });
        }

        return HttpResponse.json({
          html: "<p>Hi there</p>",
          subject: "Hello friend",
          text: "Hi there",
        });
      })
    );

    renderCampaignPage();

    await expect(screen.findByText("Hello friend")).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("combobox", { name: "Preview as" }));

    const option = await screen.findByRole("option", { name: PRIYA.email });

    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.pointerUp(option, { pointerType: "mouse" });
    fireEvent.click(option);

    await expect(screen.findByText("Hello Priya")).resolves.toBeDefined();
    expect(previewRequests).toContainEqual({ contactId: PRIYA.id });
  });

  it("renders merge tags client-side in the new campaign form Preview tab", async () => {
    server.use(
      ...ready(),
      http.get(CONTACTS, () => HttpResponse.json(CONTACT_PAGE))
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    fireEvent.change(await screen.findByLabelText("Subject"), {
      target: { value: "Welcome {{ first_name | default: 'reader' }}" },
    });
    fireEvent.change(screen.getByLabelText("Content"), {
      target: { value: "<p>Hello {{ email }}</p>" },
    });

    fireEvent.click(screen.getByRole("tab", { name: "Preview" }));

    await expect(screen.findByText("Welcome reader")).resolves.toBeDefined();
    expect(
      screen.getByTitle("Preview of the email").getAttribute("srcdoc")
    ).toContain("Hello preview@example.com");
  });

  it("sends a test email to the signed-in member's locked address and shows the confirmation", async () => {
    const payloads: unknown[] = [];

    server.use(
      ...ready(),
      http.get(CONTACTS, () => HttpResponse.json(CONTACT_PAGE)),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.post(PREVIEW, () =>
        HttpResponse.json({
          html: DRAFT.html,
          subject: DRAFT.subject,
          text: "Hello",
        })
      ),
      http.post(TEST_SEND, async ({ request }) => {
        payloads.push(await request.json());

        return HttpResponse.json({
          messageId: "01020193f4c9a21b-9a4e1f08-000000",
        });
      })
    );

    renderCampaignPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More campaign actions" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Send test" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Send a test email",
    });

    expect(dialog.textContent).toContain("ada@example.com");
    expect(dialog.textContent).toContain("Your address");

    fireEvent.submit(dialog.querySelector("form") ?? document.body);

    await expect(
      within(dialog).findByText("Sent to ada@example.com")
    ).resolves.toBeDefined();
    expect(dialog.textContent).toContain("01020193f4c9a21b-9a4e1f08-000000");
    expect(payloads).toStrictEqual([{}]);
  });

  it("shows an inline error banner when sending a test email is rate-limited", async () => {
    server.use(
      ...ready(),
      http.get(CONTACTS, () => HttpResponse.json(CONTACT_PAGE)),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.post(PREVIEW, () =>
        HttpResponse.json({
          html: DRAFT.html,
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

  it("saves tracking toggles and guards enabling tracking when the server requires a tracking domain", async () => {
    const received: unknown[] = [];

    server.use(
      ...ready(),
      http.post(CAMPAIGNS, async ({ request }) => {
        received.push(await request.json());

        return HttpResponse.json(
          { _tag: "TrackingDomainRequired" },
          { status: 409 }
        );
      })
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    const opens = await screen.findByRole("switch", { name: "Track opens" });
    const clicks = screen.getByRole("switch", { name: "Track clicks" });

    expect(opens.getAttribute("aria-checked")).toBe("false");
    expect(clicks.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(opens);
    fireEvent.click(clicks);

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

    await screen.findByText("Tracking domain required");
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      trackClicks: true,
      trackOpens: true,
    });

    const link = screen.getByRole("link", { name: "Set up a tracking domain" });

    expect(link.getAttribute("href")).toBe("/settings/tracking-domain");
  });
});
