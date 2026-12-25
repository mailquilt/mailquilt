import { CampaignIdSchema, Organization } from "@repo/domain";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { CampaignPage } from "./campaign-page.tsx";
import { SENDING_POLL_MS } from "./campaigns-api.ts";
import { CampaignsPage } from "./campaigns-page.tsx";
import {
  CAMPAIGN,
  CAMPAIGNS,
  campaignPageDefaults,
  DRAFT,
  ready,
  SENDING,
  SENT,
} from "./test-campaigns.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const PAUSE = `${CAMPAIGN}/pause`;
const RESUME = `${CAMPAIGN}/resume`;
const CANCEL = `${CAMPAIGN}/cancel`;

const PARTWAY = {
  ...SENDING,
  recipients: { failed: 1, sent: 40, total: 100 },
};

const PAUSED = { ...PARTWAY, status: "paused" };

const CANCELLED = { ...PARTWAY, status: "cancelled" };

const renderPage = () =>
  renderWithOrganizations(
    <CampaignPage
      campaignId={CampaignIdSchema.make(DRAFT.id)}
      organization={organization}
    />
  );

const statusLine = () => document.querySelector("header p")?.textContent ?? "";

const notifications = () =>
  within(screen.getByRole("region", { name: "Notifications" }));

const answering = (...answers: readonly object[]) => {
  let asked = 0;

  return () => {
    const answer = answers[Math.min(asked, answers.length - 1)];
    asked += 1;

    return HttpResponse.json(answer);
  };
};

const openCancel = async () => {
  fireEvent.click(
    await screen.findByRole("button", { name: "Cancel campaign" })
  );

  return screen.findByRole("alertdialog", {
    name: `Cancel “${DRAFT.subject}”?`,
  });
};

describe("pausing, resuming and cancelling a campaign", () => {
  beforeEach(() => {
    server.use(...campaignPageDefaults);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows how far a sending campaign has got", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(PARTWAY))
    );
    renderPage();

    const meter = await screen.findByRole("progressbar", {
      name: "Sent",
    });

    expect(meter.getAttribute("aria-valuetext")).toBe("40 of 100 sent");
    expect(meter.getAttribute("value")).toBe("40");
    expect(screen.getByText("still to send").parentElement?.textContent).toBe(
      "59 still to send"
    );
  });

  it("pauses a sending campaign, saying how many wait, and resumes it", async () => {
    let paused = 0;
    let resumed = 0;
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(PARTWAY)),
      http.post(PAUSE, () => {
        paused += 1;

        return HttpResponse.json(PAUSED);
      }),
      http.post(RESUME, () => {
        resumed += 1;

        return HttpResponse.json(PARTWAY);
      })
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Pause" }));

    await expect
      .poll(statusLine)
      .toContain(
        "Paused, with 40 of 100 contacts sent it and 59 waiting until you resume it."
      );
    expect(paused).toBe(1);
    await expect(
      notifications().findByText("59 wait until you resume it.")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Resume" }));

    await expect.poll(statusLine).toContain("Sending to 100 contacts");
    expect(resumed).toBe(1);
    await expect(
      notifications().findByText("Sending again")
    ).resolves.toBeDefined();
    expect(screen.getByRole("button", { name: "Pause" })).toBeDefined();
  });

  it("cancels a campaign only once confirmed, saying how many it didn't reach", async () => {
    let cancels = 0;
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(PAUSED)),
      http.post(CANCEL, () => {
        cancels += 1;

        return HttpResponse.json(CANCELLED);
      })
    );
    renderPage();

    const dialog = await openCancel();

    expect(dialog.textContent).toContain(
      "The 59 contacts it hasn’t reached won’t be sent it, and it can’t be resumed. The 40 who were sent it keep it."
    );
    expect(cancels).toBe(0);

    fireEvent.submit(dialog.querySelector("form") ?? document.body);

    await expect
      .poll(statusLine)
      .toContain(
        "Cancelled, with 40 of 100 contacts sent it and 59 left unsent."
      );
    expect(cancels).toBe(1);
    await expect(
      notifications().findByText("Campaign cancelled")
    ).resolves.toBeDefined();
    expect(
      screen.queryAllByRole("button", { name: /^(?:Resume|Cancel campaign)$/u })
    ).toHaveLength(0);
  });

  it("keeps the cancel confirmation open to try again when the server can't be reached", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(PARTWAY)),
      http.post(CANCEL, () => HttpResponse.error())
    );
    renderPage();

    const dialog = await openCancel();

    fireEvent.submit(dialog.querySelector("form") ?? document.body);

    await expect(within(dialog).findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "Mailquilt couldn’t reach its server. Check your connection, then try again. It’s still sending."
    );
    expect(statusLine()).toContain("Sending to 100 contacts");
  });

  it("shows rate-limit guidance in CancelCampaignDialog on 429 RateLimited", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(PARTWAY)),
      http.post(CANCEL, () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 20 },
          { status: 429 }
        )
      )
    );
    renderPage();

    const dialog = await openCancel();

    fireEvent.submit(dialog.querySelector("form") ?? document.body);

    const alert = await within(dialog).findByRole("alert");

    expect(alert.textContent).toContain("20 seconds");
    expect(alert.textContent).toContain("It’s still sending.");
    expect(alert.textContent).not.toContain("Check your connection");
  });

  it("says it had already finished when a pause comes after its last email", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, answering(PARTWAY, SENT)),
      http.post(PAUSE, () =>
        HttpResponse.json({ _tag: "CampaignNotSending" }, { status: 409 })
      )
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Pause" }));

    await expect(
      notifications().findByText("It had already finished sending")
    ).resolves.toBeDefined();
    expect(statusLine()).toContain("Sent to 2 of 3 contacts");
    expect(notifications().queryByText("Sent to 2 of 3 contacts")).toBeNull();
  });

  it("closes the cancel confirmation when the campaign finishes while it's open", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.use(...ready(), http.get(CAMPAIGN, answering(PARTWAY, SENT)));
    renderPage();

    await openCancel();
    await act(() => vi.advanceTimersByTimeAsync(SENDING_POLL_MS));

    await expect.poll(() => screen.queryByRole("alertdialog")).toBeNull();
    expect(statusLine()).toContain("Sent to 2 of 3 contacts");
  });

  it("moves focus to the status line when the button that had it goes as the campaign finishes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.use(...ready(), http.get(CAMPAIGN, answering(PARTWAY, SENT)));
    renderPage();

    const pause = await screen.findByRole("button", { name: "Pause" });

    pause.focus();
    await act(() => vi.advanceTimersByTimeAsync(SENDING_POLL_MS));

    await expect.poll(statusLine).toContain("Sent to 2 of 3 contacts");
    expect(document.activeElement?.closest("header p")).not.toBeNull();
  });

  it("says it's still sending when a pause can't reach the server", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(PARTWAY)),
      http.post(PAUSE, () => HttpResponse.error())
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Pause" }));

    await expect(
      notifications().findByText("It’s still sending")
    ).resolves.toBeDefined();
    expect(statusLine()).toContain("Sending to 100 contacts");
  });

  it("clears a pause problem toast when polling shows the campaign moved out of sending", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.use(
      ...ready(),
      http.get(CAMPAIGN, answering(PARTWAY, PARTWAY, SENT)),
      http.post(PAUSE, () => HttpResponse.error())
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Pause" }));

    await expect(
      notifications().findByText("It’s still sending")
    ).resolves.toBeDefined();

    await act(() => vi.advanceTimersByTimeAsync(SENDING_POLL_MS));
    expect(notifications().queryByText("It’s still sending")).not.toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(SENDING_POLL_MS));
    await expect.poll(statusLine).toContain("Sent to 2 of 3 contacts");
    await expect
      .poll(() => notifications().queryByText("It’s still sending"))
      .toBeNull();
  });

  it("lists how many a paused campaign was sent to so far", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGNS, () =>
        HttpResponse.json({
          campaigns: [PAUSED],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      )
    );
    renderWithOrganizations(
      <CampaignsPage
        onSearch={() => {}}
        organization={organization}
        search={{}}
      />
    );

    const row = await screen.findByRole("row", { name: /Paused/u });

    expect(row.textContent).toContain("40 of 100");
  });

  it("explains OrganizationSuspended when resuming a paused campaign is refused", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(PAUSED)),
      http.post(RESUME, () =>
        HttpResponse.json({ _tag: "OrganizationSuspended" }, { status: 403 })
      )
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Resume" }));

    await expect(
      notifications().findByText(/suspended/u)
    ).resolves.toBeDefined();
  });

  it("explains TrackingDomainRequired when resuming a paused campaign requires a tracking domain", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(PAUSED)),
      http.post(RESUME, () =>
        HttpResponse.json({ _tag: "TrackingDomainRequired" }, { status: 409 })
      )
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Resume" }));

    await expect(
      notifications().findByText(/tracking domain/u)
    ).resolves.toBeDefined();
  });

  it("shows a rate-limit message when resuming a paused campaign is rate limited", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(PAUSED)),
      http.post(RESUME, () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 20 },
          { status: 429 }
        )
      )
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Resume" }));

    await expect(
      notifications().findByText(/Too many requests.*20 seconds/u)
    ).resolves.toBeDefined();
  });

  it("invalidates the report and issues queries when pausing and shows paused report copy instead of Live report", async () => {
    let reportCalls = 0;

    server.use(
      ...ready(),
      http.get(CAMPAIGN, answering(PARTWAY, PAUSED)),
      http.post(PAUSE, () => HttpResponse.json(PAUSED)),
      http.get(`${CAMPAIGN}/report`, () => {
        reportCalls += 1;

        return HttpResponse.json({
          bounced: reportCalls === 1 ? 0 : 1,
          clicked: 0,
          complained: 0,
          delivered: reportCalls === 1 ? 40 : 39,
          failed: 1,
          feedbackTracked: true,
          hardBounced: reportCalls === 1 ? 0 : 1,
          links: [],
          opened: 0,
          opensInflatedByPrivacyProtection: false,
          sent: 40,
          softBounced: 0,
          unsubscribed: 0,
        });
      }),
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

    renderPage();

    await expect(
      screen.findByText("Live report: updates as delivery feedback arrives")
    ).resolves.toBeDefined();

    const callsBeforePause = reportCalls;

    fireEvent.click(screen.getByRole("button", { name: "Pause" }));

    await expect.poll(() => reportCalls).toBeGreaterThan(callsBeforePause);
    await expect(
      screen.findByText("Paused report: 40 sent so far")
    ).resolves.toBeDefined();
    expect(
      screen.queryByText("Live report: updates as delivery feedback arrives")
    ).toBeNull();
  });

  it("invalidates the report query when polling observes sending transition to sent", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let reportCalls = 0;

    server.use(
      ...ready(),
      http.get(CAMPAIGN, answering(PARTWAY, SENT)),
      http.get(`${CAMPAIGN}/report`, () => {
        reportCalls += 1;

        return HttpResponse.json({
          bounced: 0,
          clicked: 0,
          complained: 0,
          delivered: reportCalls === 1 ? 40 : 100,
          failed: 0,
          feedbackTracked: true,
          hardBounced: 0,
          links: [],
          opened: 0,
          opensInflatedByPrivacyProtection: false,
          sent: reportCalls === 1 ? 40 : 100,
          softBounced: 0,
          unsubscribed: 0,
        });
      })
    );

    renderPage();

    await expect(
      screen.findByText("Live report: updates as delivery feedback arrives")
    ).resolves.toBeDefined();

    const callsBeforeSent = reportCalls;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SENDING_POLL_MS);
    });

    await expect.poll(() => reportCalls).toBeGreaterThan(callsBeforeSent);
    await expect(
      screen.findByText("Totals are kept after raw events expire")
    ).resolves.toBeDefined();
  });

  it("invalidates report and issues while suppressing duplicate Sent toast after 409 CampaignNotSending", async () => {
    let reportCalls = 0;

    server.use(
      ...ready(),
      http.get(CAMPAIGN, answering(PARTWAY, SENT)),
      http.post(PAUSE, () =>
        HttpResponse.json({ _tag: "CampaignNotSending" }, { status: 409 })
      ),
      http.get(`${CAMPAIGN}/report`, () => {
        reportCalls += 1;

        return HttpResponse.json({
          bounced: 0,
          clicked: 0,
          complained: 0,
          delivered: reportCalls === 1 ? 40 : 100,
          failed: 0,
          feedbackTracked: true,
          hardBounced: 0,
          links: [],
          opened: 0,
          opensInflatedByPrivacyProtection: false,
          sent: reportCalls === 1 ? 40 : 100,
          softBounced: 0,
          unsubscribed: 0,
        });
      })
    );

    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Pause" }));

    await expect(
      notifications().findByText(/already finished/u)
    ).resolves.toBeDefined();
    await expect.poll(() => reportCalls).toBeGreaterThanOrEqual(2);
    expect(notifications().queryByText(/^Sent to /u)).toBeNull();
  });
});
