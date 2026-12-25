import { CampaignIdSchema, Organization } from "@repo/domain";
import { focusManager } from "@tanstack/react-query";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { ACME_DOMAIN_HELD } from "../domains/test-domains.ts";
import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { CampaignPage } from "./campaign-page.tsx";
import {
  CAMPAIGN,
  campaignPageDefaults,
  DRAFT,
  ready,
  RECIPIENT_COUNT,
} from "./test-campaigns.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const SCHEDULE = `${CAMPAIGN}/schedule`;

const NOW = new Date("2026-11-27T10:20:00.000Z");

const NINE_IN_NEW_YORK = {
  at: "2026-11-30T14:00:00.000Z",
  missed: null,
  timeZone: "America/New_York",
};

const SCHEDULED = {
  ...DRAFT,
  schedule: NINE_IN_NEW_YORK,
  status: "scheduled",
};

const renderPage = (queryClient?: ReturnType<typeof createTestQueryClient>) =>
  renderWithOrganizations(
    <CampaignPage
      campaignId={CampaignIdSchema.make(DRAFT.id)}
      organization={organization}
    />,
    queryClient === undefined ? undefined : { queryClient }
  );

const statusLine = () => document.querySelector("header p")?.textContent ?? "";

const openSchedule = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "Schedule" }));

  return screen.findByRole("dialog", { name: "Schedule this campaign" });
};

const pickDay = async (dialog: HTMLElement, name: RegExp) => {
  fireEvent.click(within(dialog).getByRole("button", { name: /^Day /u }));
  fireEvent.click(await screen.findByRole("button", { name }));
};

const typeTime = (dialog: HTMLElement, time: string) =>
  fireEvent.change(within(dialog).getByLabelText("Time (24-hour)"), {
    target: { value: time },
  });

const submit = (dialog: HTMLElement) =>
  fireEvent.submit(dialog.querySelector("form") ?? document.body);

describe("scheduling a campaign", () => {
  beforeAll(() => {
    // WARNING: the viewer's time zone is the browser's, so the tests set one; what they show "for you" depends on it.
    vi.stubEnv("TZ", "Europe/London");
  });

  beforeEach(() => {
    server.use(...campaignPageDefaults);
    vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it("schedules a draft for a day and time in the time zone chosen, and says when that is for you", async () => {
    const asked: unknown[] = [];
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.put(SCHEDULE, async ({ request }) => {
        asked.push(await request.json());

        return HttpResponse.json(SCHEDULED);
      })
    );
    renderPage();

    const dialog = await openSchedule();
    expect(dialog.textContent).toContain(
      "Choose a day and a time to see exactly when it goes."
    );

    await pickDay(dialog, /November 30/u);
    typeTime(dialog, "900");
    fireEvent.click(
      within(dialog).getByRole("combobox", { name: /Time zone/u })
    );
    fireEvent.change(await screen.findByLabelText("Search time zones"), {
      target: { value: "new york" },
    });
    fireEvent.click(await screen.findByRole("option", { name: /^New York/u }));

    await expect
      .poll(() => dialog.textContent)
      .toContain("Monday, Nov 30 at 9:00 in New York");
    expect(dialog.textContent).toContain("That’s 14:00 for you in London.");

    submit(dialog);

    await expect
      .poll(statusLine)
      .toContain(
        "Scheduled for Monday, Nov 30 at 9:00 in New York (14:00 for you)."
      );
    expect(asked).toStrictEqual([
      { localDateTime: "2026-11-30T09:00", timeZone: "America/New_York" },
    ]);
    await expect(
      screen.findByText("Scheduled for Monday, Nov 30 at 9:00")
    ).resolves.toBeDefined();
    expect(
      within(document.querySelector("header") ?? document.body)
        .getAllByRole("button")
        .map(
          (button) => button.textContent || button.getAttribute("aria-label")
        )
    ).toStrictEqual([
      "Cancel schedule",
      "Change time",
      "More campaign actions",
    ]);
  });

  it("asks for a day and a time, and won't schedule a time that has passed", async () => {
    let asked = 0;
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.put(SCHEDULE, () => {
        asked += 1;

        return HttpResponse.json(SCHEDULED);
      })
    );
    renderPage();

    const dialog = await openSchedule();
    submit(dialog);

    const dayButton = within(dialog).getByRole("button", { name: /^Day /u });

    await expect
      .poll(
        () =>
          document.querySelector(
            `[id="${dayButton.getAttribute("aria-describedby")}"]`
          )?.textContent
      )
      .toBe("Choose a day.");
    expect(
      within(dialog).getByText(
        "Give a time on the 24-hour clock, such as 9:00 or 14:30."
      )
    ).toBeDefined();

    await pickDay(dialog, /November 27/u);
    typeTime(dialog, "9:00");

    await expect(
      within(dialog).findByText("9:00 has passed. It’s 10:20 now.")
    ).resolves.toBeDefined();

    submit(dialog);
    expect(asked).toBe(0);
  });

  it("says on the Time field when the server finds the time has passed", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.put(SCHEDULE, () =>
        HttpResponse.json({ _tag: "ScheduleInPast" }, { status: 422 })
      )
    );
    renderPage();

    const dialog = await openSchedule();
    await pickDay(dialog, /November 28/u);
    typeTime(dialog, "9:00");
    submit(dialog);

    await expect(
      within(dialog).findByText(
        "Mailquilt’s server says that time has passed. Check your device’s clock, or choose a later time."
      )
    ).resolves.toBeDefined();
    expect(screen.getByRole("dialog", { name: "Schedule this campaign" })).toBe(
      dialog
    );
  });

  it("closes and says why when the server refuses it for having no one to send to", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.put(SCHEDULE, () =>
        HttpResponse.json({ _tag: "NoSubscribedContacts" }, { status: 409 })
      )
    );
    renderPage();

    const dialog = await openSchedule();
    await pickDay(dialog, /November 30/u);
    typeTime(dialog, "9:00");
    submit(dialog);

    await expect(
      screen.findByText("No one to send to yet")
    ).resolves.toBeDefined();
    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
    expect(statusLine()).toContain("Draft");
  });

  it("cancels a schedule at once, and keeps the time it had in the toast", async () => {
    let cancels = 0;
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(SCHEDULED)),
      http.delete(SCHEDULE, () => {
        cancels += 1;

        return HttpResponse.json({ ...DRAFT });
      })
    );
    renderPage();

    await expect
      .poll(statusLine)
      .toContain(
        "Scheduled for Monday, Nov 30 at 9:00 in New York (14:00 for you). Nothing has been sent, and it can’t be edited until you cancel the schedule."
      );

    fireEvent.click(screen.getByRole("button", { name: "Cancel schedule" }));

    await expect.poll(statusLine).toContain("Draft, created");
    expect(cancels).toBe(1);
    await expect(
      screen.findByText("Schedule cancelled")
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        "It was set for 9:00 on Monday, Nov 30 in New York. It’s a draft again, and nothing was sent."
      )
    ).toBeDefined();
    await expect(
      screen.findByRole("button", { name: "Schedule" })
    ).resolves.toHaveProperty("disabled", false);
  });

  it("moves a schedule, starting from the time it has", async () => {
    const asked: unknown[] = [];
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(SCHEDULED)),
      http.put(SCHEDULE, async ({ request }) => {
        asked.push(await request.json());

        return HttpResponse.json({
          ...SCHEDULED,
          schedule: { ...NINE_IN_NEW_YORK, at: "2026-11-30T15:00:00.000Z" },
        });
      })
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Change time" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Change when it sends",
    });

    expect(
      within(dialog).getByRole("button", { name: "Day Mon, Nov 30" })
    ).toBeDefined();
    typeTime(dialog, "10:00");
    expect(dialog.textContent).toContain(
      "It’s set for Monday, Nov 30 at 9:00 in New York now."
    );
    submit(dialog);

    await expect
      .poll(statusLine)
      .toContain("Scheduled for Monday, Nov 30 at 10:00 in New York");
    expect(asked).toStrictEqual([
      { localDateTime: "2026-11-30T10:00", timeZone: "America/New_York" },
    ]);
    await expect(
      screen.findByText("Moved to Monday, Nov 30 at 10:00")
    ).resolves.toBeDefined();
  });

  it("says its time hasn’t changed when Change time can’t check its sending domain", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(SCHEDULED)),
      http.put(SCHEDULE, () =>
        HttpResponse.json(
          {
            _tag: "DnsLookupFailed",
            detail: "The DNS lookup timed out.",
            name: "_dmarc.acme.example",
          },
          { status: 502 }
        )
      )
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Change time" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Change when it sends",
    });

    typeTime(dialog, "10:00");
    submit(dialog);

    await expect(within(dialog).findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "Mailquilt couldn’t check its sending domain, because looking up _dmarc.acme.example failed: The DNS lookup timed out. Try again in a moment. Its time hasn’t changed."
    );
    expect(statusLine()).toContain("Scheduled for Monday, Nov 30 at 9:00");
  });

  it("schedules a draft that missed its time again from the zone and time it had", async () => {
    const asked: unknown[] = [];
    server.use(
      ...ready({ recipients: 3 }),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...DRAFT,
          schedule: { ...NINE_IN_NEW_YORK, missed: "no-subscribed-contacts" },
        })
      ),
      http.put(SCHEDULE, async ({ request }) => {
        asked.push(await request.json());

        return HttpResponse.json(SCHEDULED);
      })
    );
    renderPage();

    const dialog = await openSchedule();

    await pickDay(dialog, /November 30/u);
    submit(dialog);

    await expect
      .poll(() => asked)
      .toStrictEqual([
        { localDateTime: "2026-11-30T09:00", timeZone: "America/New_York" },
      ]);
  });

  it("offers today in the chosen time zone when it's still today there", async () => {
    vi.setSystemTime(new Date("2026-11-28T03:00:00.000Z"));

    const asked: unknown[] = [];
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.put(SCHEDULE, async ({ request }) => {
        asked.push(await request.json());

        return HttpResponse.json(SCHEDULED);
      })
    );
    renderPage();

    const dialog = await openSchedule();

    fireEvent.click(
      within(dialog).getByRole("combobox", { name: /Time zone/u })
    );
    fireEvent.change(await screen.findByLabelText("Search time zones"), {
      target: { value: "los angeles" },
    });
    fireEvent.click(
      await screen.findByRole("option", { name: /^Los Angeles/u })
    );
    await pickDay(dialog, /November 27/u);
    typeTime(dialog, "22:00");
    submit(dialog);

    await expect
      .poll(() => asked)
      .toStrictEqual([
        { localDateTime: "2026-11-27T22:00", timeZone: "America/Los_Angeles" },
      ]);
  });

  it("warns that a scheduled campaign whose connection was deleted won't be sent, and keeps its schedule's actions", async () => {
    server.use(
      ...ready({ connections: [] }),
      http.get(CAMPAIGN, () => HttpResponse.json(SCHEDULED))
    );
    renderPage();

    await expect(
      screen.findByText(
        "It won’t be sent at 9:00 on Monday, Nov 30 in New York"
      )
    ).resolves.toBeDefined();
    expect(
      within(document.querySelector("header") ?? document.body)
        .getAllByRole("button")
        .map(
          (button) => button.textContent || button.getAttribute("aria-label")
        )
    ).toStrictEqual([
      "Cancel schedule",
      "Change time",
      "More campaign actions",
    ]);
  });

  it("warns that a scheduled campaign held by its domain won't be sent, and links to the domain", async () => {
    server.use(
      ...ready({ domains: [ACME_DOMAIN_HELD] }),
      http.get(CAMPAIGN, () => HttpResponse.json(SCHEDULED))
    );
    renderPage();

    await expect(
      screen.findByText(
        "acme.example didn’t pass its DKIM or DMARC check when it was last checked. Fix its DNS records, or it goes back to being a draft at its time."
      )
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "acme.example" }).getAttribute("href")
    ).toBe(`/domains/${ACME_DOMAIN_HELD.id}?returnToCampaign=${DRAFT.id}`);
  });

  it("says a campaign someone else scheduled is scheduled, not already sending", async () => {
    let asked = 0;
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => {
        asked += 1;

        return HttpResponse.json(asked === 1 ? DRAFT : SCHEDULED);
      }),
      http.post(`${CAMPAIGN}/send`, () =>
        HttpResponse.json({ _tag: "CampaignNotDraft" }, { status: 409 })
      )
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Send now" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Send this campaign now?",
    });

    submit(dialog);

    await expect.poll(statusLine).toContain("Scheduled for Monday, Nov 30");
    expect(screen.queryByText(/already sending/u)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Cancel schedule" })
    ).toBeDefined();
  });

  it("starts Change time from the schedule as it is now, after someone else moved it", async () => {
    let asked = 0;
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => {
        asked += 1;

        return HttpResponse.json(
          asked === 1
            ? SCHEDULED
            : {
                ...SCHEDULED,
                schedule: {
                  ...NINE_IN_NEW_YORK,
                  at: "2026-11-30T15:00:00.000Z",
                },
              }
        );
      })
    );
    const queryClient = createTestQueryClient();
    renderPage(queryClient);

    await expect.poll(statusLine).toContain("at 9:00 in New York");

    await queryClient.invalidateQueries({ refetchType: "none" });
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    await expect.poll(statusLine).toContain("at 10:00 in New York");

    fireEvent.click(screen.getByRole("button", { name: "Change time" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Change when it sends",
    });

    expect(within(dialog).getByLabelText("Time (24-hour)")).toHaveProperty(
      "value",
      "10:00"
    );
  });

  it("counts again when a scheduled campaign comes back as a draft that missed its time", async () => {
    let asked = 0;
    let counted = 0;
    server.use(
      http.get(RECIPIENT_COUNT, () => {
        counted += 1;

        return HttpResponse.json({ recipients: counted === 1 ? 3 : 0 });
      }),
      ...ready(),
      http.get(CAMPAIGN, () => {
        asked += 1;

        return HttpResponse.json(
          asked === 1
            ? SCHEDULED
            : {
                ...DRAFT,
                schedule: {
                  ...NINE_IN_NEW_YORK,
                  missed: "no-subscribed-contacts",
                },
              }
        );
      })
    );
    renderPage();

    await expect.poll(statusLine).toContain("Scheduled for");

    await act(() => vi.advanceTimersByTimeAsync(60 * 60 * 1000));

    const checklist = await screen.findByRole("region", {
      name: "Before you send",
    });

    expect(
      within(checklist).getByText(
        /Everyone subscribed to Roast of the month is or was on a list/u
      )
    ).toBeDefined();
    expect(screen.queryByText(/would get it now/u)).toBeNull();
  });

  it("says why a draft missed its time, with what to do while that still holds", async () => {
    server.use(
      ...ready({ connections: [] }),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...DRAFT,
          schedule: { ...NINE_IN_NEW_YORK, missed: "no-provider-connection" },
        })
      )
    );
    renderPage();

    await expect(
      screen.findByText("It wasn’t sent at 9:00 on Monday, Nov 30 in New York")
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        "Its provider connection was deleted before then, so it went back to being a draft. Fix the item below to schedule it again or send it now."
      )
    ).toBeDefined();
    expect(
      within(screen.getByRole("region", { name: "Before you send" })).getByText(
        "Choose a provider connection before sending"
      )
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Schedule" })).toHaveProperty(
      "disabled",
      true
    );
  });

  it("checks its domain's state again when a scheduled campaign comes back as a draft its domain stopped", async () => {
    let asked = 0;
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => {
        asked += 1;

        if (asked === 1) {
          return HttpResponse.json(SCHEDULED);
        }

        server.use(...ready({ domains: [ACME_DOMAIN_HELD] }));

        return HttpResponse.json({
          ...DRAFT,
          schedule: { ...NINE_IN_NEW_YORK, missed: "sending-domain-not-ready" },
        });
      })
    );
    renderPage();

    await expect.poll(statusLine).toContain("Scheduled for");

    await act(() => vi.advanceTimersByTimeAsync(60 * 60 * 1000));

    await expect(
      screen.findByRole("link", { name: "See its DNS records" })
    ).resolves.toBeDefined();
  });

  it("says a draft missed its time because its sending domain failed its DNS check, and how to fix it while it still does", async () => {
    server.use(
      ...ready({ domains: [ACME_DOMAIN_HELD] }),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...DRAFT,
          schedule: { ...NINE_IN_NEW_YORK, missed: "sending-domain-not-ready" },
        })
      )
    );
    renderPage();

    await expect(
      screen.findByText(
        "Its sending domain failed its DKIM or DMARC check then, so Gmail and Yahoo would have rejected it, and it went back to being a draft. Fix the item below to schedule it again or send it now."
      )
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "See its DNS records" })
    ).toBeDefined();
  });

  it("offers Schedule and Send now again once what a draft missed its time for has gone", async () => {
    server.use(
      ...ready({ recipients: 3 }),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...DRAFT,
          schedule: { ...NINE_IN_NEW_YORK, missed: "no-subscribed-contacts" },
        })
      )
    );
    renderPage();

    await expect(
      screen.findByText(
        "No one would have got it then, so it went back to being a draft. 3 contacts would get it now: schedule it again, or send it now."
      )
    ).resolves.toBeDefined();
    expect(screen.getByRole("button", { name: "Send now" })).toBeDefined();
    await expect(
      screen.findByRole("button", { name: "Schedule" })
    ).resolves.toHaveProperty("disabled", false);
  });

  it("surfaces OrganizationSuspended when scheduling is refused for a suspended Organization", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.put(SCHEDULE, () =>
        HttpResponse.json({ _tag: "OrganizationSuspended" }, { status: 403 })
      )
    );
    renderPage();

    const dialog = await openSchedule();
    await pickDay(dialog, /November 30/u);
    typeTime(dialog, "9:00");
    submit(dialog);

    await expect(
      screen.findByText("Sending for this organization is suspended")
    ).resolves.toBeDefined();
    expect(screen.getByRole("button", { name: "Schedule" })).toHaveProperty(
      "disabled",
      true
    );
  });

  it("explains PlanVolumeLimitReached inside ScheduleCampaignDialog with a link to Billing", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.put(SCHEDULE, () =>
        HttpResponse.json(
          {
            _tag: "PlanVolumeLimitReached",
            allowance: 1_000_000,
            limit: 1_000_000,
            plan: "agency",
            scope: "organization",
            sentCount: 1_000_000,
          },
          { status: 409 }
        )
      )
    );
    renderPage();

    const dialog = await openSchedule();
    await pickDay(dialog, /November 30/u);
    typeTime(dialog, "9:00");
    submit(dialog);

    const alert = await within(dialog).findByRole("alert");

    expect(alert.textContent).toContain("1,000,000 of 1,000,000 emails sent");
    expect(
      within(alert)
        .getByRole("link", { name: "Go to Billing" })
        .getAttribute("href")
    ).toBe("/billing");
  });

  it("surfaces TrackingDomainRequired when scheduling requires a tracking domain", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.put(SCHEDULE, () =>
        HttpResponse.json({ _tag: "TrackingDomainRequired" }, { status: 409 })
      )
    );
    renderPage();

    const dialog = await openSchedule();
    await pickDay(dialog, /November 30/u);
    typeTime(dialog, "9:00");
    submit(dialog);

    await expect(
      screen.findByText("Add a tracking domain before sending")
    ).resolves.toBeDefined();
  });

  it("shows a rate-limit message instead of a connection error when scheduling is rate limited", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.put(SCHEDULE, () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 30 },
          { status: 429 }
        )
      )
    );
    renderPage();

    const dialog = await openSchedule();
    await pickDay(dialog, /November 30/u);
    typeTime(dialog, "9:00");
    submit(dialog);

    const alert = await within(dialog).findByRole("alert");

    expect(alert.textContent).toContain("Too many requests");
    expect(alert.textContent).toContain("30 seconds");
    expect(alert.textContent).not.toContain("Check your connection");
  });

  it("closes the schedule dialog automatically if the campaign starts sending while it is open", async () => {
    let asked = 0;

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => {
        asked += 1;

        if (asked === 1) {
          return HttpResponse.json(SCHEDULED);
        }

        return HttpResponse.json({
          ...SCHEDULED,
          recipients: { failed: 0, sent: 1, total: 10 },
          sendingStartedAt: "2026-11-30T14:00:00.000Z",
          status: "sending",
        });
      })
    );
    renderPage();

    await expect.poll(statusLine).toContain("Scheduled for");

    fireEvent.click(screen.getByRole("button", { name: "Change time" }));
    await expect(
      screen.findByRole("dialog", { name: "Change when it sends" })
    ).resolves.toBeDefined();

    await act(() => vi.advanceTimersByTimeAsync(60 * 60 * 1000));

    await expect
      .poll(() =>
        screen.queryByRole("dialog", { name: "Change when it sends" })
      )
      .toBeNull();
  });

  it("clears a cancel-schedule problem toast when a refetch shows the campaign is no longer scheduled", async () => {
    let asked = 0;

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => {
        asked += 1;

        return HttpResponse.json(asked === 1 ? SCHEDULED : DRAFT);
      }),
      http.delete(SCHEDULE, () => HttpResponse.error())
    );
    const queryClient = createTestQueryClient();
    renderPage(queryClient);

    fireEvent.click(
      await screen.findByRole("button", { name: "Cancel schedule" })
    );

    const notifications = within(
      screen.getByRole("region", { name: "Notifications" })
    );

    await expect(
      notifications.findByText("It’s still scheduled")
    ).resolves.toBeDefined();

    await queryClient.invalidateQueries({ refetchType: "none" });
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    await expect.poll(statusLine).toContain("Draft");
    await expect
      .poll(() => notifications.queryByText("It’s still scheduled"))
      .toBeNull();
  });

  it("explains that a fall-back DST repeated hour sends on the first occurrence", async () => {
    vi.setSystemTime(new Date("2026-10-30T10:00:00.000Z"));
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );
    renderPage();

    const dialog = await openSchedule();
    fireEvent.click(within(dialog).getByRole("button", { name: /^Day /u }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Go to the Next Month" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /November 1st/u })
    );
    typeTime(dialog, "1:30");
    fireEvent.click(
      within(dialog).getByRole("combobox", { name: /Time zone/u })
    );
    fireEvent.change(await screen.findByLabelText("Search time zones"), {
      target: { value: "new york" },
    });
    fireEvent.click(await screen.findByRole("option", { name: /^New York/u }));

    await expect(
      within(dialog).findByText(
        "The clocks go back in New York that night, so 1:30 happens twice. It goes on the first one (GMT−4)."
      )
    ).resolves.toBeDefined();
  });

  it("tells hosted trial users a scheduled campaign will still start when trial sends remain", async () => {
    server.use(
      ...ready({ hosted: true, recipients: 1200 }),
      http.get(`*/api/organizations/${ACME.id}/billing`, () =>
        HttpResponse.json({
          billingAccount: {
            betaMonthlyLimit: null,
            billingInterval: "monthly",
            createdAt: "2026-11-01T09:00:00.000Z",
            deleteAfter: null,
            extraOrganizations: 0,
            extraVolumeBlocks: 0,
            firstSendAt: null,
            graceEndsAt: null,
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            highVolumeVerificationRequestedAt: null,
            highVolumeVerifiedAt: null,
            id: "bac_01h455vb4pex5vsknk084sn02q",
            isBillingAccountOwner: true,
            monthlySendLimit: 1000,
            organizationCount: 1,
            organizationLimit: 2,
            organizationReadOnly: false,
            ownerUserId: "usr_01h455vb4pex5vsknk084sn02q",
            perOrganizationMonthlySendLimit: null,
            plan: "pro",
            provider: "creem",
            readOnlySince: null,
            status: "trialing",
            trialEndsAt: "2026-12-24T09:00:00.000Z",
            trialExtendedAt: null,
            updatedAt: "2026-11-01T09:00:00.000Z",
          },
          billingConfigured: true,
          hosted: true,
          usage: {
            alert100SentAt: null,
            alert80SentAt: null,
            combinedAllowance: null,
            combinedSentCount: null,
            combinedSoftBufferLimit: null,
            highVolumeVerificationRequestedAt: null,
            monthlyAllowance: 1000,
            organizationBreakdown: null,
            periodEnd: "2026-12-24T09:00:00.000Z",
            periodStart: "2026-11-01T09:00:00.000Z",
            sentCount: 600,
            softBufferLimit: 1100,
          },
        })
      ),
      http.get(CAMPAIGN, () => HttpResponse.json(SCHEDULED))
    );
    renderPage();

    await expect(
      screen.findByText("Exceeds your remaining trial sends")
    ).resolves.toBeDefined();
    expect(
      screen.getByText(/400 trial sends left.*still start/u)
    ).toBeDefined();
  });

  it("clears the already-sent refusal once a scheduled campaign returns as a fresh draft", async () => {
    let asked = 0;

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => {
        asked += 1;

        return HttpResponse.json(
          asked === 1
            ? SCHEDULED
            : {
                ...DRAFT,
                schedule: {
                  ...NINE_IN_NEW_YORK,
                  missed: "no-subscribed-contacts",
                },
              }
        );
      }),
      http.put(SCHEDULE, () =>
        HttpResponse.json({ _tag: "CampaignNotDraft" }, { status: 409 })
      )
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Change time" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Change when it sends",
    });

    submit(dialog);

    await expect
      .poll(() =>
        screen
          .getByRole("button", { name: "Send now" })
          .hasAttribute("disabled")
      )
      .toBeFalsy();
    expect(
      screen.getByRole("button", { name: "Schedule" }).hasAttribute("disabled")
    ).toBeFalsy();
    expect(screen.queryByText(/already been sent/u)).toBeNull();
  });

  it("marks the DayField trigger aria-invalid when submitting without choosing a day", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Schedule" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Schedule this campaign",
    });

    submit(dialog);

    const dayTrigger = within(dialog).getByRole("button", { name: /Day/u });

    await expect
      .poll(() => dayTrigger.getAttribute("aria-invalid"))
      .toBe("true");
  });
});
