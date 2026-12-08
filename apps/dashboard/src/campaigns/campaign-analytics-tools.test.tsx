import { CampaignIdSchema, Organization } from "@repo/domain";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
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
  fields: { first_name: "Priya" },
  id: "cnt_01h455vb4pex5vsknk084sn02q",
  subscriptions: [],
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
  hardBounced: 9,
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
          hardBounced: 0,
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
          hardBounced: 1,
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
    let contactsLoaded = false;
    const previewRequests: unknown[] = [];

    server.use(
      ...ready(),
      http.get(CONTACTS, () => {
        contactsLoaded = true;

        return HttpResponse.json(CONTACT_PAGE);
      }),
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
    await waitFor(() => expect(contactsLoaded).toBeTruthy());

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

    await waitFor(() => expect(received).toHaveLength(1));
    expect(received[0]).toMatchObject({
      trackClicks: true,
      trackOpens: true,
    });

    await expect(
      screen.findByText("Tracking domain required")
    ).resolves.toBeDefined();

    const link = screen.getByRole("link", { name: "Add a tracking domain" });

    expect(link.getAttribute("href")).toBe("/settings");
  });
});
