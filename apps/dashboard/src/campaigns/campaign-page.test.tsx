import { LinkProvider, Sidebar, Toasty } from "@cloudflare/kumo";
import { CampaignIdSchema, Organization, withFooterHtml } from "@repo/domain";
import { focusManager, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { DateTime, Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ACME_DOMAIN_HELD } from "../domains/test-domains.ts";
import { RouterLink } from "../layout/router-link.tsx";
import { AccountContext } from "../layout/session-gates.tsx";
import { useOrganizations } from "../organizations/organizations.tsx";
import {
  ACME,
  renderWithOrganizations,
  TestOrganizationsProvider,
} from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { CampaignPage } from "./campaign-page.tsx";
import { appendPreviewFooter } from "./campaign-preview.tsx";
import { campaignKey, SENDING_POLL_MS } from "./campaigns-api.ts";
import {
  CAMPAIGN,
  CAMPAIGNS,
  campaignPageDefaults,
  DRAFT,
  OFFERS,
  ORGANIZATION,
  POSTMARK,
  ready,
  RECIPIENT_COUNT,
  ROAST,
  SENDING,
  SENT,
} from "./test-campaigns.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const SEND = `${CAMPAIGN}/send`;

const renderPage = (
  inOrganization = organization,
  queryClient?: ReturnType<typeof createTestQueryClient>
) =>
  renderWithOrganizations(
    <CampaignPage
      campaignId={CampaignIdSchema.make(DRAFT.id)}
      organization={inOrganization}
    />,
    queryClient === undefined ? undefined : { queryClient }
  );

const statusLine = () => document.querySelector("header p")?.textContent ?? "";

const confirmSend = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "Send now" }));

  const dialog = await screen.findByRole("dialog", {
    name: "Send this campaign now?",
  });

  fireEvent.submit(dialog.querySelector("form") ?? document.body);

  return dialog;
};

const answering = (...answers: readonly object[]) => {
  let asked = 0;

  return () => {
    const answer = answers[Math.min(asked, answers.length - 1)];
    asked += 1;

    return HttpResponse.json(answer);
  };
};

const ActiveOrganizationCampaignPage = ({
  onOrganization,
}: {
  onOrganization?: (active: Organization) => void;
}) => {
  const { active } = useOrganizations();

  useEffect(() => {
    if (active !== null) {
      onOrganization?.(active);
    }
  }, [active, onOrganization]);

  if (active === null) {
    return null;
  }

  return (
    <CampaignPage
      campaignId={CampaignIdSchema.make(DRAFT.id)}
      organization={active}
    />
  );
};

const AddressAddedLater = () => {
  const [current, setCurrent] = useState(organization);

  return (
    <>
      <button
        onClick={() =>
          setCurrent(Schema.decodeUnknownSync(Organization)({ ...ACME }))
        }
        type="button"
      >
        Address added elsewhere
      </button>
      <CampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={current}
      />
    </>
  );
};

describe("one campaign's page", () => {
  beforeEach(() => {
    server.use(...campaignPageDefaults);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends a draft once confirmed, then follows it from sending to sent", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let sends = 0;
    server.use(
      ...ready(),
      http.get(CAMPAIGNS, () =>
        HttpResponse.json({
          campaigns: [],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get(CAMPAIGN, answering(DRAFT, SENT)),
      http.post(SEND, () => {
        sends += 1;

        return HttpResponse.json(SENDING);
      })
    );
    renderPage();

    await confirmSend();

    await expect.poll(statusLine).toContain("Sending to 3 contacts since");
    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
    expect(sends).toBe(1);
    expect(screen.queryByRole("button", { name: "Send now" })).toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(SENDING_POLL_MS));

    await expect.poll(statusLine).toContain("Sent to 2 of 3 contacts");
    expect(statusLine()).toContain("1 couldn’t be sent through Postmark.");

    const notifications = within(
      screen.getByRole("region", { name: "Notifications" })
    );

    await expect(
      notifications.findByText("Sent to 2 of 3 contacts")
    ).resolves.toBeDefined();
    expect(
      notifications.getByText("Roast of the month, through Postmark")
    ).toBeDefined();
  });

  it("keeps asking for a paused campaign, so it shows sent once the email in flight when it paused is recorded", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.use(
      ...ready(),
      http.get(
        CAMPAIGN,
        answering(
          {
            ...SENDING,
            recipients: { failed: 0, sent: 2, total: 3 },
            status: "paused",
          },
          { ...SENT, recipients: { failed: 0, sent: 3, total: 3 } }
        )
      )
    );
    renderPage();

    await expect.poll(statusLine).toContain("Paused");
    await act(() => vi.advanceTimersByTimeAsync(SENDING_POLL_MS));

    await expect.poll(statusLine).toContain("Sent to 3 contacts");
  });

  it("keeps the confirmation open to try again when the server can't be reached", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.post(SEND, () => HttpResponse.error())
    );
    renderPage();

    const dialog = await confirmSend();

    await expect(within(dialog).findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "Mailquilt couldn’t reach its server. Check your connection, then try again. It won’t be sent twice."
    );
    expect(statusLine()).toContain("Draft, created");
  });

  it("keeps the confirmation open, saying why, when its sending domain's DNS can't be looked up", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.post(SEND, () =>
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

    const dialog = await confirmSend();

    await expect(within(dialog).findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "Mailquilt couldn’t check its sending domain, because looking up _dmarc.acme.example failed: The DNS lookup timed out. Try again in a moment. It hasn’t been sent."
    );
    expect(statusLine()).toContain("Draft, created");
  });

  it("says so before sending, and links to the fix, when its domain isn't added", async () => {
    server.use(
      ...ready({ domains: [] }),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );
    renderPage();

    await expect(
      screen.findByText("Add acme.example before sending")
    ).resolves.toBeDefined();
    expect(
      screen
        .getAllByRole("link", { name: "Add acme.example" })[0]
        ?.getAttribute("href")
    ).toBe(`/domains/new?domain=acme.example&returnToCampaign=${DRAFT.id}`);
    expect(screen.getByRole("button", { name: "Send now" })).toHaveProperty(
      "disabled",
      true
    );
    expect(screen.getByRole("button", { name: "Schedule" })).toHaveProperty(
      "disabled",
      true
    );
  });

  it("moves focus to what stops it when asking again finds its domain missing, as Send now goes", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );
    renderPage();

    const sendNow = await screen.findByRole<HTMLButtonElement>("button", {
      name: "Send now",
    });

    sendNow.focus();
    server.use(...ready({ domains: [] }));
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    await expect(
      screen.findByText("Add acme.example before sending")
    ).resolves.toBeDefined();
    expect(document.activeElement).toBe(
      screen.getByText("Add acme.example before sending").closest("[tabindex]")
    );
  });

  const NOBODY = {
    ...ROAST,
    subscriptions: { ...ROAST.subscriptions, subscribed: 0 },
  };

  it.each([
    [
      "no one is subscribed",
      { _tag: "NoSubscribedContacts" },
      409,
      DRAFT,
      { lists: [NOBODY], recipients: 0 },
      "No one to send to yet",
    ],
    [
      "its connection was deleted",
      { _tag: "ProviderConnectionNotFound" },
      404,
      DRAFT,
      { connections: [] },
      "Choose a provider connection before sending",
    ],
    [
      "its organization has no postal address",
      { _tag: "PostalAddressRequired" },
      409,
      DRAFT,
      {},
      "Add a postal address before sending",
    ],
    [
      "its sending domain failed its DNS check",
      {
        _tag: "SendingDomainNotReady",
        domain: "acme.example",
        sendingDomainId: ACME_DOMAIN_HELD.id,
      },
      409,
      DRAFT,
      { domains: [ACME_DOMAIN_HELD] },
      "acme.example can’t send yet",
    ],
    [
      "it was sent from another tab",
      { _tag: "CampaignNotDraft" },
      409,
      SENT,
      {},
      "This campaign had already been sent",
    ],
  ])(
    "says so on the page, with no Send now, when %s",
    async (_, refusal, status, afterwards, nowOnTheServer, title) => {
      server.use(
        ...ready(),
        http.get(CAMPAIGN, answering(DRAFT, afterwards)),
        http.post(SEND, () => {
          server.use(...ready(nowOnTheServer));

          return HttpResponse.json(refusal, { status });
        })
      );
      renderPage();

      await confirmSend();

      await expect(screen.findByText(title)).resolves.toBeDefined();
      await expect.poll(() => screen.queryByRole("dialog")).toBeNull();

      const sendNow = screen.queryByRole<HTMLButtonElement>("button", {
        name: "Send now",
      });

      expect(sendNow === null || sendNow.disabled).toBeTruthy();
    }
  );

  it("closes the confirmation and shows the missing state when the campaign was deleted before sending", async () => {
    let deleted = false;
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () =>
        deleted
          ? HttpResponse.json({ _tag: "CampaignNotFound" }, { status: 404 })
          : HttpResponse.json(DRAFT)
      ),
      http.post(SEND, () => {
        deleted = true;

        return HttpResponse.json({ _tag: "CampaignNotFound" }, { status: 404 });
      })
    );
    renderPage();

    await confirmSend();

    await expect(
      screen.findByRole("heading", { name: "This campaign isn’t here" })
    ).resolves.toBeDefined();
    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send now" })).toBeNull();
    expect(
      screen.getByRole("link", { name: "Go to Campaigns" }).getAttribute("href")
    ).toBe("/campaigns");
  });

  it.each([
    [
      "no one is subscribed to its lists",
      NOBODY,
      `No contacts are subscribed to ${ROAST.name}. Add some, or edit the draft to choose other lists.`,
    ],
    [
      "everyone subscribed is left out",
      ROAST,
      `Everyone subscribed to ${ROAST.name} is or was on a list it leaves out, stopped all marketing email, or has a suppressed address. Add contacts, or edit the draft to choose other lists.`,
    ],
  ])(
    "says there's no one to send to yet, with only Edit, when %s",
    async (_, list, why) => {
      server.use(
        ...ready({ lists: [list], recipients: 0 }),
        http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
      );
      renderPage();

      await expect(screen.findByText(why)).resolves.toBeDefined();
      expect(screen.getByText("No one now")).toBeDefined();
      expect(screen.getByRole("button", { name: "Send now" })).toHaveProperty(
        "disabled",
        true
      );
      expect(screen.getByRole("link", { name: "Edit" })).toBeDefined();
    }
  );

  it("says when it couldn't count who it goes to, keeps Send now, and counts again with Try again", async () => {
    let asked = 0;
    const released = Deferred.makeUnsafe<number>();

    server.use(
      http.get(RECIPIENT_COUNT, async () => {
        asked += 1;

        if (asked === 1) {
          return HttpResponse.error();
        }

        const recipients = await Effect.runPromise(Deferred.await(released));

        return HttpResponse.json({ recipients });
      }),
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );
    renderPage();

    const failed = await screen.findByText("Couldn’t count them");
    const fact = failed.closest("[tabindex='-1']");
    const tryAgain = screen.getByRole("button", { name: "Try again" });

    expect(screen.getByRole("button", { name: "Send now" })).toBeDefined();

    tryAgain.focus();
    fireEvent.click(tryAgain);

    await expect(
      screen.findByRole("button", { name: "Trying again…" })
    ).resolves.toBeDefined();
    expect(fact?.textContent).not.toMatch(/\d/u);

    Deferred.doneUnsafe(released, Effect.succeed(1204));

    await expect(screen.findByText("1,204 contacts")).resolves.toBeDefined();
    expect(document.activeElement).toBe(fact);
  });

  it("stops going by a count of no one once counting again fails, and offers Send now", async () => {
    let asked = 0;

    server.use(
      http.get(RECIPIENT_COUNT, () => {
        asked += 1;

        return asked === 1
          ? HttpResponse.json({ recipients: 0 })
          : HttpResponse.error();
      }),
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );
    const queryClient = createTestQueryClient();
    renderPage(organization, queryClient);

    await expect(
      screen.findByText("No one to send to yet")
    ).resolves.toBeDefined();

    await queryClient.invalidateQueries({ refetchType: "none" });
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    await expect(
      screen.findByText("Couldn’t count them")
    ).resolves.toBeDefined();
    expect(screen.queryByText("No one to send to yet")).toBeNull();
    expect(screen.getByRole("button", { name: "Send now" })).toBeDefined();
  });

  it("names how many it goes to, and the lists it goes to and leaves out, before sending", async () => {
    server.use(
      ...ready({ lists: [ROAST, OFFERS], recipients: 1204 }),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({ ...DRAFT, excludedListIds: [OFFERS.id] })
      )
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Send now" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Send this campaign now?",
    });

    expect(dialog.textContent).toContain(
      "It goes now, through Postmark, to the 1,204 contacts who would get it."
    );
    expect(dialog.textContent).toContain(`Sends to${ROAST.name}`);
    expect(dialog.textContent).toContain(`Leaves out${OFFERS.name}`);
  });

  it("offers Send now again once its lists, refused for having no one, have someone to send to", async () => {
    server.use(
      http.get(
        RECIPIENT_COUNT,
        answering({ recipients: 3 }, { recipients: 0 }, { recipients: 3 })
      ),
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.post(SEND, () =>
        HttpResponse.json({ _tag: "NoSubscribedContacts" }, { status: 409 })
      )
    );
    const queryClient = createTestQueryClient();
    renderPage(organization, queryClient);

    await confirmSend();
    await expect(
      screen.findByText("No one to send to yet")
    ).resolves.toBeDefined();
    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();

    await queryClient.invalidateQueries({ refetchType: "none" });
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    await expect
      .poll(() => screen.queryByText("No one to send to yet"))
      .toBeNull();
    await expect(
      screen.findByRole("button", { name: "Send now" })
    ).resolves.toBeDefined();
  });

  it("asks for a postal address, with a link to add it, before a draft can be sent", async () => {
    let previewCalls = 0;

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.post(`${CAMPAIGN}/preview`, () => {
        previewCalls += 1;

        return HttpResponse.json({
          html: withFooterHtml(DRAFT.html, {
            addressLine: null,
            preferencesUrl: null,
            unsubscribeUrl: null,
          }),
          subject: DRAFT.subject,
          text: "Hello",
        });
      })
    );
    renderPage(
      Schema.decodeUnknownSync(Organization)({ ...ACME, postalAddress: null })
    );

    await expect(
      screen.findByText("Add a postal address before sending")
    ).resolves.toBeDefined();
    expect(screen.getByRole("button", { name: "Send now" })).toHaveProperty(
      "disabled",
      true
    );
    fireEvent.click(
      screen.getByRole("button", { name: "More campaign actions" })
    );
    await expect(
      screen.findByRole("menuitem", { name: "Send test" })
    ).resolves.toBeDefined();
    await expect
      .poll(() => ({
        previewCalls,
        srcdoc: screen
          .getByTitle("Preview of the email")
          .getAttribute("srcdoc"),
      }))
      .toStrictEqual({
        previewCalls: 1,
        srcdoc: expect.stringContaining(
          ">Your postal address goes here</span></p>"
        ),
      });
    fireEvent.click(screen.getByRole("button", { name: "Add postal address" }));
    await expect(
      screen.findByRole("dialog", { name: "Add postal address" })
    ).resolves.toBeDefined();
  });

  it("offers Send now again once the postal address it was refused for is added, without leaving the page", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.post(SEND, () =>
        HttpResponse.json({ _tag: "PostalAddressRequired" }, { status: 409 })
      )
    );
    renderWithOrganizations(<AddressAddedLater />);

    await confirmSend();

    await expect(
      screen.findByText("Add a postal address before sending")
    ).resolves.toBeDefined();
    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Address added elsewhere" })
    );

    await expect(
      screen.findByRole("button", { name: "Send now" })
    ).resolves.toBeDefined();
    expect(
      screen.queryByText("Add a postal address before sending")
    ).toBeNull();
  });

  it("previews the email with the footer it's sent with", async () => {
    let previewCalls = 0;

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.post(`${CAMPAIGN}/preview`, () => {
        previewCalls += 1;

        return HttpResponse.json({
          html: withFooterHtml(DRAFT.html, {
            addressLine: "Acme Newsletter, 14 Mill Lane, Bristol BS1 4XE",
            preferencesUrl: null,
            unsubscribeUrl: null,
          }),
          subject: DRAFT.subject,
          text: "Hello",
        });
      })
    );
    renderPage();

    const preview = await screen.findByTitle("Preview of the email");

    await expect.poll(() => previewCalls).toBe(1);
    expect(preview.getAttribute("srcdoc")).toContain(
      ">Acme Newsletter, 14 Mill Lane, Bristol BS1 4XE</p>"
    );
  });

  it("says when the Organization has no such campaign", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({ _tag: "CampaignNotFound" }, { status: 404 })
      )
    );
    renderPage();

    await expect(
      screen.findByRole("heading", { name: "This campaign isn’t here" })
    ).resolves.toBeDefined();
  });

  it("says a sent campaign went to everyone when the provider refused none", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...SENT,
          recipients: { failed: 0, sent: 3, total: 3 },
        })
      )
    );
    renderPage();

    await expect.poll(statusLine).toContain("Sent to 3 contacts");
    expect(statusLine()).not.toContain("couldn’t be sent");
    expect(screen.getByText(ROAST.name)).toBeDefined();
  });

  it("explains that a suspended Organization cannot send and hides Send, Schedule, and Send test", async () => {
    const suspendedOrg = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      suspendedAt: DateTime.makeUnsafe("2026-11-26T09:00:00.000Z"),
    });

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );
    renderPage(suspendedOrg);

    await expect(
      screen.findByText("Sending for this organization is suspended")
    ).resolves.toBeDefined();
    expect(screen.getByRole("button", { name: "Send now" })).toHaveProperty(
      "disabled",
      true
    );
    expect(screen.getByRole("button", { name: "Schedule" })).toHaveProperty(
      "disabled",
      true
    );
    fireEvent.click(
      screen.getByRole("button", { name: "More campaign actions" })
    );
    await screen.findByRole("menuitem", { name: "Duplicate" });
    expect(screen.queryByRole("menuitem", { name: "Send test" })).toBeNull();
    expect(screen.getByRole("link", { name: "Edit" })).toBeDefined();
  });

  it("surfaces OrganizationSuspended when sending is refused because the Organization was suspended", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.post(SEND, () =>
        HttpResponse.json({ _tag: "OrganizationSuspended" }, { status: 403 })
      )
    );
    renderPage();

    await confirmSend();

    await expect(
      screen.findByText("Sending for this organization is suspended")
    ).resolves.toBeDefined();
    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Send now" })).toHaveProperty(
      "disabled",
      true
    );
  });

  it("explains PlanVolumeLimitReached inside SendCampaignDialog with a link to Billing", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.post(SEND, () =>
        HttpResponse.json(
          {
            _tag: "PlanVolumeLimitReached",
            allowance: 1_000_000,
            limit: 1_000_000,
            plan: "pro",
            scope: "account",
            sentCount: 1_000_000,
          },
          { status: 409 }
        )
      )
    );
    renderPage();

    const dialog = await confirmSend();

    const alert = await within(dialog).findByRole("alert");

    expect(alert.textContent).toContain("1,000,000 of 1,000,000 emails sent");
    expect(
      within(alert)
        .getByRole("link", { name: "Go to Billing" })
        .getAttribute("href")
    ).toBe("/billing");
  });

  it("keeps the tracking domain refusal visible after refreshOrganization returns an identical Organization, and clears it once a tracking domain is set", async () => {
    const trackedDraft = { ...DRAFT, trackOpens: true };
    const seenOrganizations = new Set<Organization>();
    const refetched = Deferred.makeUnsafe<Organization>();

    const recordOrganization = (active: Organization) => {
      seenOrganizations.add(active);

      if (seenOrganizations.size >= 2) {
        Deferred.doneUnsafe(refetched, Effect.succeed(active));
      }
    };

    server.use(
      http.get(
        "*/api/organizations",
        answering(
          [ACME],
          [ACME],
          [
            {
              ...ACME,
              trackingDomain: "track.acme.example",
              trackingDomainVerifiedAt: "2026-12-19T12:00:00.000Z",
            },
          ]
        )
      ),
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(trackedDraft)),
      http.post(SEND, () =>
        HttpResponse.json({ _tag: "TrackingDomainRequired" }, { status: 409 })
      )
    );
    const queryClient = createTestQueryClient();
    renderWithOrganizations(
      <ActiveOrganizationCampaignPage onOrganization={recordOrganization} />,
      { queryClient }
    );

    await confirmSend();
    await Effect.runPromise(Deferred.await(refetched));

    await expect(
      screen.findByText("Add a tracking domain before sending")
    ).resolves.toBeDefined();
    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
    expect(
      screen
        .getByRole("link", { name: "Set up tracking domain" })
        .getAttribute("href")
    ).toBe(`/settings/tracking-domain?returnToCampaign=${DRAFT.id}`);
    expect([
      screen.getByRole<HTMLButtonElement>("button", { name: "Send now" })
        .disabled,
      screen.getByRole<HTMLButtonElement>("button", { name: "Schedule" })
        .disabled,
    ]).toStrictEqual([true, true]);

    await queryClient.invalidateQueries({ refetchType: "none" });
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    await expect
      .poll(
        () =>
          screen.getByRole<HTMLButtonElement>("button", { name: "Send now" })
            .disabled
      )
      .toBe(false);
    expect(
      screen.queryByText("Add a tracking domain before sending")
    ).toBeNull();
  });

  it("clears a tracking domain refusal once open and click tracking are turned off on the draft", async () => {
    const trackedDraft = { ...DRAFT, trackClicks: true };
    const untrackedDraft = { ...DRAFT, trackClicks: false, trackOpens: false };
    const seenOrganizations = new Set<Organization>();
    const refetched = Deferred.makeUnsafe<Organization>();

    const recordOrganization = (active: Organization) => {
      seenOrganizations.add(active);

      if (seenOrganizations.size >= 2) {
        Deferred.doneUnsafe(refetched, Effect.succeed(active));
      }
    };

    server.use(
      ...ready(),
      http.get(CAMPAIGN, answering(trackedDraft, trackedDraft, untrackedDraft)),
      http.post(SEND, () =>
        HttpResponse.json({ _tag: "TrackingDomainRequired" }, { status: 409 })
      )
    );
    const queryClient = createTestQueryClient();
    renderWithOrganizations(
      <ActiveOrganizationCampaignPage onOrganization={recordOrganization} />,
      { queryClient }
    );

    await confirmSend();
    await Effect.runPromise(Deferred.await(refetched));

    await expect(
      screen.findByText("Add a tracking domain before sending")
    ).resolves.toBeDefined();
    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Send now" })).toHaveProperty(
      "disabled",
      true
    );

    await queryClient.invalidateQueries({ refetchType: "none" });
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    await expect
      .poll(
        () =>
          screen.getByRole<HTMLButtonElement>("button", { name: "Send now" })
            .disabled
      )
      .toBe(false);
    expect(
      screen.queryByText("Add a tracking domain before sending")
    ).toBeNull();
  });

  it("shows a rate-limit message instead of a connection error when sending is rate limited", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.post(SEND, () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 45 },
          { status: 429 }
        )
      )
    );
    renderPage();

    const dialog = await confirmSend();

    const alert = await within(dialog).findByRole("alert");

    expect(alert.textContent).toContain("Too many requests");
    expect(alert.textContent).toContain("45 seconds");
    expect(alert.textContent).not.toContain("Check your connection");
  });

  it("blocks sending while a missed tracking-domain schedule still has tracking enabled, while keeping Send test available", async () => {
    const missedTracked = {
      ...DRAFT,
      schedule: {
        at: "2026-11-25T09:00:00.000Z",
        missed: "tracking-domain-required",
        timeZone: "UTC",
      },
      trackOpens: true,
    };

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(missedTracked))
    );
    renderPage();

    const checklist = await screen.findByRole("region", {
      name: "Before you send",
    });

    expect(
      within(checklist).getByText(
        /Configure a tracking domain in Organization settings/u
      )
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Send now" })).toHaveProperty(
      "disabled",
      true
    );
    expect(screen.getByRole("button", { name: "Schedule" })).toHaveProperty(
      "disabled",
      true
    );
    fireEvent.click(
      screen.getByRole("button", { name: "More campaign actions" })
    );
    await expect(
      screen.findByRole("menuitem", { name: "Send test" })
    ).resolves.toBeDefined();
  });

  it("asks to finish CNAME verification when a tracking domain is saved but unverified on missed and refused banners", async () => {
    const unverifiedOrgPayload = {
      ...ACME,
      trackingDomain: "track.acme.example",
      trackingDomainLastCheck: null,
      trackingDomainVerifiedAt: null,
    };

    const unverifiedOrg =
      Schema.decodeUnknownSync(Organization)(unverifiedOrgPayload);

    const missedTracked = {
      ...DRAFT,
      schedule: {
        at: "2026-11-25T09:00:00.000Z",
        missed: "tracking-domain-required",
        timeZone: "UTC",
      },
      trackOpens: true,
    };

    server.use(
      ...ready({ organization: unverifiedOrgPayload }),
      http.get(CAMPAIGN, () => HttpResponse.json(missedTracked))
    );
    renderPage(unverifiedOrg);

    await screen.findByText(
      /tracking domain \(track\.acme\.example\) wasn’t verified yet then/u
    );

    const missedChecklist = screen.getByRole("region", {
      name: "Before you send",
    });

    const missedState = {
      actionHref: within(missedChecklist)
        .getByRole("link", { name: "Verify tracking domain" })
        .getAttribute("href"),
      verificationGuidance: Boolean(
        within(missedChecklist).queryByText(
          /Finish CNAME verification for track\.acme\.example in Organization settings/u
        )
      ),
    };

    cleanup();

    const trackedDraft = { ...DRAFT, trackClicks: true };

    server.use(
      ...ready({ organization: unverifiedOrgPayload }),
      http.get(CAMPAIGN, () => HttpResponse.json(trackedDraft)),
      http.post(SEND, () =>
        HttpResponse.json({ _tag: "TrackingDomainRequired" }, { status: 409 })
      )
    );
    renderPage(unverifiedOrg);

    await confirmSend();

    await screen.findByText("Verify your tracking domain before sending");
    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();

    const refusedState = {
      actionHref: screen
        .getByRole("link", { name: "Verify tracking domain" })
        .getAttribute("href"),
      verificationGuidance: Boolean(
        screen.queryByText(
          /Finish CNAME verification for track\.acme\.example in Organization settings/u
        )
      ),
    };

    expect({ missedState, refusedState }).toStrictEqual({
      missedState: {
        actionHref: `/settings/tracking-domain?returnToCampaign=${DRAFT.id}`,
        verificationGuidance: true,
      },
      refusedState: {
        actionHref: `/settings/tracking-domain?returnToCampaign=${DRAFT.id}`,
        verificationGuidance: true,
      },
    });
  });

  it("explains billing read-only and monthly send cap missed schedules accurately without suspension copy", async () => {
    const readOnlyDraft = {
      ...DRAFT,
      schedule: {
        at: "2026-11-25T09:00:00.000Z",
        missed: "billing-read-only",
        timeZone: "UTC",
      },
    };

    server.use(
      ...ready({ hosted: true }),
      http.get(`${ORGANIZATION}/billing`, () =>
        HttpResponse.json({
          billingAccount: {
            betaMonthlyLimit: null,
            billingInterval: "monthly",
            createdAt: "2026-11-01T09:00:00.000Z",
            deleteAfter: "2026-12-25T09:00:00.000Z",
            extraOrganizations: 0,
            extraVolumeBlocks: 0,
            firstSendAt: null,
            graceEndsAt: null,
            hasProviderCustomer: true,
            hasProviderSubscription: false,
            highVolumeVerificationRequestedAt: null,
            highVolumeVerifiedAt: null,
            id: "bac_01h455vb4pex5vsknk084sn02q",
            isBillingAccountOwner: true,
            monthlySendLimit: 10_000,
            organizationCount: 1,
            organizationLimit: 2,
            organizationReadOnly: true,
            ownerUserId: "usr_01h455vb4pex5vsknk084sn02q",
            perOrganizationMonthlySendLimit: null,
            plan: "pro",
            provider: "creem",
            readOnlySince: "2026-11-24T09:00:00.000Z",
            status: "read_only",
            trialEndsAt: null,
            trialExtendedAt: null,
            updatedAt: "2026-11-24T09:00:00.000Z",
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      ),
      http.get(CAMPAIGN, () => HttpResponse.json(readOnlyDraft))
    );
    renderPage();

    await screen.findByText(
      "This billing account was read-only then, so it went back to being a draft. Reactivate your plan in Billing before scheduling it again or sending it now."
    );
    expect(screen.queryByText(/suspended/u)).toBeNull();
    expect(screen.queryByText("Schedule it again, or send it now.")).toBeNull();

    cleanup();

    const volumeLimitDraft = {
      ...DRAFT,
      schedule: {
        at: "2026-11-25T09:00:00.000Z",
        missed: "plan-volume-limit-reached",
        timeZone: "UTC",
      },
    };

    server.use(
      ...ready({ hosted: true }),
      http.get(`${ORGANIZATION}/billing`, () =>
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
            hasProviderCustomer: true,
            hasProviderSubscription: true,
            highVolumeVerificationRequestedAt: null,
            highVolumeVerifiedAt: null,
            id: "bac_01h455vb4pex5vsknk084sn02q",
            isBillingAccountOwner: true,
            monthlySendLimit: 10_000,
            organizationCount: 1,
            organizationLimit: 2,
            organizationReadOnly: false,
            ownerUserId: "usr_01h455vb4pex5vsknk084sn02q",
            perOrganizationMonthlySendLimit: null,
            plan: "pro",
            provider: "creem",
            readOnlySince: null,
            status: "active",
            trialEndsAt: null,
            trialExtendedAt: null,
            updatedAt: "2026-11-24T09:00:00.000Z",
          },
          billingConfigured: true,
          hosted: true,
          usage: {
            alert100SentAt: "2026-11-24T09:00:00.000Z",
            alert80SentAt: "2026-11-20T09:00:00.000Z",
            combinedAllowance: null,
            combinedSentCount: null,
            combinedSoftBufferLimit: null,
            highVolumeVerificationRequestedAt: null,
            monthlyAllowance: 10_000,
            organizationBreakdown: null,
            periodEnd: "2026-12-01T09:00:00.000Z",
            periodStart: "2026-11-01T09:00:00.000Z",
            sentCount: 10_000,
            softBufferLimit: 11_000,
          },
        })
      ),
      http.get(CAMPAIGN, () => HttpResponse.json(volumeLimitDraft))
    );
    renderPage();

    await screen.findByText(
      "This organization had reached its monthly send cap then, so it went back to being a draft. Upgrade your plan or add capacity in Billing, or wait for the next billing period, before scheduling it again or sending it now."
    );
    expect(screen.queryByText(/suspended/u)).toBeNull();
    expect(screen.queryByText("Schedule it again, or send it now.")).toBeNull();
  });

  it("unblocks a missed tracking-domain draft once open and click tracking are turned off", async () => {
    const missedUntracked = {
      ...DRAFT,
      schedule: {
        at: "2026-11-25T09:00:00.000Z",
        missed: "tracking-domain-required",
        timeZone: "UTC",
      },
      trackClicks: false,
      trackOpens: false,
    };

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(missedUntracked))
    );
    renderPage();

    await expect(
      screen.findByText(/Schedule it again, or send it now\./u)
    ).resolves.toBeDefined();
    expect(screen.getByRole("button", { name: "Send now" })).toBeDefined();
  });

  it("hides admin-only setup links from members on CampaignPage", async () => {
    const memberOrg = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      postalAddress: null,
      role: "member",
    });

    server.use(
      ...ready({ domains: [] }),
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, postalAddress: null, role: "member" }])
      ),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );
    renderPage(memberOrg);

    const adminNotes = await screen.findAllByText("Ask an organization admin");

    expect(adminNotes.length).toBeGreaterThanOrEqual(2);
    expect(
      screen.queryByRole("button", { name: "Add postal address" })
    ).toBeNull();
    expect(screen.queryByRole("link", { name: "Add acme.example" })).toBeNull();
  });

  it("replaces only the trailing footer slot in appendPreviewFooter when the body contains matching text", () => {
    const noAddressOrg = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      postalAddress: null,
    });

    const body = "<p>Your postal address goes here</p>";
    const result = appendPreviewFooter(body, noAddressOrg);

    expect(result.startsWith(body)).toBeTruthy();
    expect(result).toContain(">Your postal address goes here</span></p>");
  });

  it("duplicates a sent campaign from its header button, guards double-clicks while busy, and opens the new draft editor", async () => {
    const COPY_ID = "cmp_01h455vb4pex5vsknk084sn02z";
    const releaseDuplicate = Effect.runSync(Deferred.make<undefined>());
    let calls = 0;

    const copy = {
      ...DRAFT,
      id: COPY_ID,
      subject: `${SENT.subject} (copy)`,
    };

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(SENT)),
      http.post(`${CAMPAIGN}/duplicate`, async () => {
        calls += 1;
        await Effect.runPromise(Deferred.await(releaseDuplicate));

        return HttpResponse.json(copy, { status: 201 });
      })
    );

    const router = renderPage();

    const button = await screen.findByRole("button", { name: "Duplicate" });

    button.focus();
    fireEvent.click(button);

    await expect
      .poll(() => ({
        active: document.activeElement === button,
        busy: button.getAttribute("aria-busy"),
        label: button.textContent,
      }))
      .toStrictEqual({
        active: true,
        busy: "true",
        label: "Duplicating…",
      });

    fireEvent.click(button);
    expect(calls).toBe(1);

    Effect.runSync(Deferred.succeed(releaseDuplicate, undefined));

    await expect
      .poll(() => router.state.location.pathname)
      .toBe(`/campaigns/${COPY_ID}/edit`);

    const notifications = within(
      screen.getByRole("region", { name: "Notifications" })
    );

    await expect(
      notifications.findByText("Campaign duplicated")
    ).resolves.toBeDefined();
  });

  it("duplicates a draft campaign from the More campaign actions menu and navigates to the new draft editor", async () => {
    const COPY_ID = "cmp_01h455vb4pex5vsknk084sn02y";

    const copy = {
      ...DRAFT,
      id: COPY_ID,
      subject: `${DRAFT.subject} (copy)`,
    };

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.post(`${CAMPAIGN}/duplicate`, () =>
        HttpResponse.json(copy, { status: 201 })
      )
    );

    const router = renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More campaign actions" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }));

    await expect
      .poll(() => router.state.location.pathname)
      .toBe(`/campaigns/${COPY_ID}/edit`);
  });

  it("shows a problem toast when duplicating a campaign fails from its detail view", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(SENT)),
      http.post(`${CAMPAIGN}/duplicate`, () =>
        HttpResponse.json({ _tag: "CampaignNotFound" }, { status: 404 })
      )
    );

    const router = renderPage();

    const button = await screen.findByRole("button", { name: "Duplicate" });

    fireEvent.click(button);

    const notifications = within(
      screen.getByRole("region", { name: "Notifications" })
    );

    await expect(
      notifications.findByText("Couldn’t duplicate campaign")
    ).resolves.toBeDefined();
    expect(
      notifications.getByText(
        "This campaign isn’t here any more. Reload to see the latest list."
      )
    ).toBeDefined();
    expect(router.state.location.pathname).toBe("/");
  });

  it("shows Delete draft in the More menu for ready and blocked drafts, confirms via AlertDialog, replaces history to /campaigns, skips post-delete refetches, focuses #main, and toasts", async () => {
    const releaseDelete = Effect.runSync(Deferred.make<undefined>());
    let deleteCalls = 0;
    let deleted = false;
    let getCallsAfterDelete = 0;
    let previewCallsAfterDelete = 0;

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => {
        if (deleted) {
          getCallsAfterDelete += 1;

          return HttpResponse.json(
            { _tag: "CampaignNotFound" },
            { status: 404 }
          );
        }

        return HttpResponse.json(DRAFT);
      }),
      http.post(`${CAMPAIGN}/preview`, () => {
        if (deleted) {
          previewCallsAfterDelete += 1;

          return HttpResponse.json(
            { _tag: "CampaignNotFound" },
            { status: 404 }
          );
        }

        return HttpResponse.json({
          html: DRAFT.html,
          subject: DRAFT.subject,
          text: "Hello",
        });
      }),
      http.delete(CAMPAIGN, async () => {
        deleteCalls += 1;
        await Effect.runPromise(Deferred.await(releaseDelete));
        deleted = true;

        return new HttpResponse(null, { status: 204 });
      })
    );

    const queryClient = createTestQueryClient();

    const history = createMemoryHistory({
      initialEntries: ["/home", `/campaigns/${DRAFT.id}`],
    });

    const rootRoute = createRootRoute({
      component: () => (
        <LinkProvider component={RouterLink}>
          <Toasty>
            <AccountContext
              value={{
                email: "ada@example.com",
                id: "u",
                instanceAdmin: false,
                name: "Ada",
              }}
            >
              <TestOrganizationsProvider>
                <Sidebar.Provider>
                  <main id="main" tabIndex={-1}>
                    <Outlet />
                  </main>
                </Sidebar.Provider>
              </TestOrganizationsProvider>
            </AccountContext>
          </Toasty>
        </LinkProvider>
      ),
    });

    const detailRoute = createRoute({
      component: () => (
        <CampaignPage
          campaignId={CampaignIdSchema.make(DRAFT.id)}
          organization={organization}
        />
      ),
      getParentRoute: () => rootRoute,
      path: "/campaigns/$campaignId",
    });

    const listRoute = createRoute({
      component: () => <p>Campaigns list</p>,
      getParentRoute: () => rootRoute,
      path: "/campaigns",
    });

    const router = createRouter({
      history,
      routeTree: rootRoute.addChildren([detailRoute, listRoute]),
    });

    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "More campaign actions" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete draft" })
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: `Delete “${DRAFT.subject}”?`,
    });

    const confirmButton = within(dialog).getByRole("button", {
      name: "Delete draft",
    });

    fireEvent.click(confirmButton);
    await expect.poll(() => deleteCalls).toBe(1);
    fireEvent.click(confirmButton);

    Effect.runSync(Deferred.succeed(releaseDelete, undefined));

    await expect.poll(() => router.state.location.pathname).toBe("/campaigns");
    await screen.findByText("Campaigns list");
    await expect
      .poll(() => document.activeElement)
      .toBe(document.querySelector("#main"));

    const notifications = within(
      screen.getByRole("region", { name: "Notifications" })
    );

    await expect(
      notifications.findByText(`Deleted draft “${DRAFT.subject}”`)
    ).resolves.toBeDefined();
    expect({
      cacheRemoved:
        queryClient.getQueryState(
          campaignKey(organization.id, CampaignIdSchema.make(DRAFT.id))
        ) === undefined,
      deleteCalls,
      getCallsAfterDelete,
      historyLength: history.length,
      previewCallsAfterDelete,
    }).toStrictEqual({
      cacheRemoved: true,
      deleteCalls: 1,
      getCallsAfterDelete: 0,
      historyLength: 2,
      previewCallsAfterDelete: 0,
    });
  });

  it("shows Delete draft in the More menu for blocked drafts", async () => {
    server.use(
      ...ready({ recipients: 0 }),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More campaign actions" })
    );
    await expect(
      screen.findByRole("menuitem", { name: "Delete draft" })
    ).resolves.toBeDefined();
  });

  it.each([
    {
      fixture: {
        ...DRAFT,
        schedule: {
          at: "2099-12-01T14:00:00.000Z",
          missed: null,
          timeZone: "America/New_York",
        },
        status: "scheduled",
      },
      label: "scheduled",
    },
    {
      fixture: {
        ...SENDING,
        recipients: { failed: 0, sent: 0, total: 40_000 },
        status: "preparing",
      },
      label: "preparing",
    },
    { fixture: SENDING, label: "sending" },
    { fixture: { ...SENDING, status: "paused" }, label: "paused" },
  ])("hides Delete draft for a $label campaign", async ({ fixture }) => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(fixture))
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More campaign actions" })
    );
    await screen.findByRole("menuitem", { name: "Duplicate" });
    expect(screen.queryByRole("menuitem", { name: "Delete draft" })).toBeNull();
  });

  it.each([
    { fixture: { ...SENDING, status: "cancelled" }, label: "cancelled" },
    { fixture: SENT, label: "sent" },
  ])("hides Delete draft for a $label campaign", async ({ fixture }) => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(fixture))
    );
    renderPage();

    await screen.findByRole("button", { name: "Duplicate" });
    expect(screen.queryByRole("button", { name: "Delete draft" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "More campaign actions" })
    ).toBeNull();
  });

  it("shows live preparing progress, exposes Cancel campaign without Pause/Edit/Delete, and cancels cleanly", async () => {
    const preparing = {
      ...SENDING,
      recipients: { failed: 0, sent: 0, total: 40_000 },
      status: "preparing" as const,
    };

    const cancelled = {
      ...preparing,
      recipients: { failed: 0, sent: 0, total: 0 },
      status: "cancelled" as const,
    };

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(preparing)),
      http.post(`${CAMPAIGN}/cancel`, () => HttpResponse.json(cancelled))
    );
    renderPage();

    await screen.findByText(/Preparing recipients/u);
    expect(screen.getByText(/recipients prepared so far/u)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Cancel campaign" }));

    const dialog = await screen.findByRole("alertdialog", {
      name: /Cancel “December roast: Ethiopia Guji Hambela”\?/u,
    });

    expect(
      within(dialog).getByText(
        "Preparation will stop before any emails are sent, and this campaign can’t be resumed."
      )
    ).toBeDefined();
    expect(
      within(dialog).getByRole("button", { name: "Keep preparing" })
    ).toBeDefined();

    fireEvent.submit(dialog.querySelector("form") ?? document.body);

    await screen.findByText(/before any emails were sent/u);
  });

  it("renders a collapsed Ready to send strip with Delivery & tracking facts when all checks pass, and expands on click", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...DRAFT,
          trackClicks: true,
          trackOpens: true,
        })
      )
    );
    renderPage();

    const toggle = await screen.findByRole("button", {
      name: /Ready to send/u,
    });

    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText("Delivery & tracking")).toBeDefined();
    expect(screen.getByText("Instance URL")).toBeDefined();

    fireEvent.click(toggle);

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(
      screen.getByText("3 contacts will receive this campaign.")
    ).toBeDefined();
  });

  it("auto-expands Ready to send and shows a Sample-first recommendation for newly imported large lists", async () => {
    const importedRoast = {
      ...ROAST,
      lastImportedAt: "2026-12-20T10:00:00.000Z",
      lastSentAt: null,
    };

    server.use(
      ...ready({
        connections: [{ ...POSTMARK, webhookConfigured: true }],
        lists: [importedRoast],
        recipients: 500,
      }),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );
    renderPage();

    const checklist = await screen.findByRole("region", {
      name: "Ready to send",
    });

    const toggle = within(checklist).getByRole("button", {
      name: /Show 4 passed checks/u,
    });

    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText("Consider Sample-first sending")).toBeDefined();
    expect(
      screen.queryByText("500 contacts will receive this campaign.")
    ).toBeNull();

    fireEvent.click(toggle);

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(
      screen.getByText("500 contacts will receive this campaign.")
    ).toBeDefined();
  });

  it("shows pre-flight checks in decisions.md precedence order and promotes Schedule beside Send now", async () => {
    const suspendedTrackedOrg = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      postalAddress: null,
      suspendedAt: DateTime.makeUnsafe("2026-11-26T09:00:00.000Z"),
    });

    server.use(
      ...ready({
        connections: [],
        domains: [],
        hosted: true,
        organization: {
          ...ACME,
          postalAddress: null,
          suspendedAt: "2026-11-26T09:00:00.000Z",
        },
        recipients: 0,
      }),
      http.get(`${ORGANIZATION}/billing`, () =>
        HttpResponse.json({
          billingAccount: null,
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      ),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({ ...DRAFT, trackOpens: true })
      )
    );
    renderPage(suspendedTrackedOrg);

    const checklist = await screen.findByRole("region", {
      name: "Before you send",
    });

    const titles = within(checklist)
      .getAllByRole("listitem")
      .map((item) => item.querySelector("p")?.textContent);

    expect(titles).toStrictEqual([
      "Action required: Sending for this organization is suspended",
      "Action required: Add a tracking domain before sending",
      "Action required: Choose a provider connection before sending",
      "Action required: Add a postal address before sending",
      "Action required: Add acme.example before sending",
      "Action required: No one to send to yet",
    ]);
    expect(
      within(document.querySelector("header") ?? document.body)
        .getAllByRole("button")
        .map(
          (button) => button.textContent || button.getAttribute("aria-label")
        )
    ).toStrictEqual(["Schedule", "Send now", "More campaign actions"]);
  });

  it("shows a problem toast when ?sendTest=1 cannot open the test dialog", async () => {
    const onTestOpened = vi.fn<() => void>();

    server.use(
      ...ready({ connections: [] }),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );
    renderWithOrganizations(
      <CampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        onTestOpened={onTestOpened}
        openTestOnMount
        organization={organization}
      />
    );

    const notifications = within(
      await screen.findByRole("region", { name: "Notifications" })
    );

    await expect(
      notifications.findByText("Can’t send a test email")
    ).resolves.toBeDefined();
    expect(
      notifications.getByText(
        "Choose a provider connection before sending a test email."
      )
    ).toBeDefined();
    expect(onTestOpened).toHaveBeenCalledOnce();
  });

  it("blocks a draft with providerConnectionId null using Connect a provider when no providers exist", async () => {
    server.use(
      ...ready({ connections: [] }),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({ ...DRAFT, providerConnectionId: null })
      )
    );
    renderPage();

    const checklist = await screen.findByRole("region", {
      name: "Before you send",
    });

    expect({
      actionHref: within(checklist)
        .getByRole("link", { name: "Connect a provider" })
        .getAttribute("href"),
      scheduleDisabled: screen
        .getByRole("button", { name: "Schedule" })
        .hasAttribute("disabled"),
      sendDisabled: screen
        .getByRole("button", { name: "Send now" })
        .hasAttribute("disabled"),
      title: within(checklist).getByText("No sending provider connected")
        .textContent,
    }).toStrictEqual({
      actionHref: "/providers/new",
      scheduleDisabled: true,
      sendDisabled: true,
      title: "Action required: No sending provider connected",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "More campaign actions" })
    );
    expect(screen.queryByRole("menuitem", { name: "Send test" })).toBeNull();
  });

  it("blocks a draft with providerConnectionId null using Edit draft when providers now exist", async () => {
    server.use(
      ...ready({ connections: [POSTMARK] }),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({ ...DRAFT, providerConnectionId: null })
      )
    );
    renderPage();

    const checklist = await screen.findByRole("region", {
      name: "Before you send",
    });

    expect({
      actionHref: within(checklist)
        .getByRole("link", { name: "Edit draft" })
        .getAttribute("href"),
      scheduleDisabled: screen
        .getByRole("button", { name: "Schedule" })
        .hasAttribute("disabled"),
      sendDisabled: screen
        .getByRole("button", { name: "Send now" })
        .hasAttribute("disabled"),
      title: within(checklist).getByText("No sending provider chosen")
        .textContent,
    }).toStrictEqual({
      actionHref: `/campaigns/${DRAFT.id}/edit`,
      scheduleDisabled: true,
      sendDisabled: true,
      title: "Action required: No sending provider chosen",
    });
  });

  it("blocks a hosted trialing org exceeding the 10k trial cap and disables both Send now and Schedule", async () => {
    server.use(
      ...ready({ hosted: true, recipients: 12_400 }),
      http.get(`${ORGANIZATION}/billing`, () =>
        HttpResponse.json({
          billingAccount: {
            betaMonthlyLimit: null,
            billingInterval: "monthly",
            createdAt: "2026-12-10T09:00:00.000Z",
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
            monthlySendLimit: 10_000,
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
            updatedAt: "2026-12-10T09:00:00.000Z",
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
            monthlyAllowance: 10_000,
            organizationBreakdown: null,
            periodEnd: "2026-12-24T09:00:00.000Z",
            periodStart: "2026-12-10T09:00:00.000Z",
            sentCount: 0,
            softBufferLimit: 11_000,
          },
        })
      ),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );
    renderPage();

    const checklist = await screen.findByRole("region", {
      name: "Before you send",
    });

    expect({
      billingHref: within(checklist)
        .getByRole("link", { name: "Choose a plan" })
        .getAttribute("href"),
      detail: within(checklist).getByText(
        "12,400 recipients exceeds your 10,000-send trial limit."
      ).textContent,
      passedCollapsed: screen.queryByText("Postal address") === null,
      passedToggle:
        within(checklist).queryByRole("button", {
          name: /Show 4 passed checks/u,
        }) !== null,
      scheduleDisabled: screen
        .getByRole("button", { name: "Schedule" })
        .hasAttribute("disabled"),
      sendDisabled: screen
        .getByRole("button", { name: "Send now" })
        .hasAttribute("disabled"),
      title: within(checklist).getByText("Exceeds free trial send limit")
        .textContent,
    }).toStrictEqual({
      billingHref: "/billing",
      detail: "12,400 recipients exceeds your 10,000-send trial limit.",
      passedCollapsed: true,
      passedToggle: true,
      scheduleDisabled: true,
      sendDisabled: true,
      title: "Action required: Exceeds free trial send limit",
    });
  });

  it("shows non-owner copy instead of Choose a plan when a member hits the trial cap", async () => {
    const memberOrg = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      role: "member",
    });

    server.use(
      ...ready({
        hosted: true,
        organization: { ...ACME, role: "member" },
        recipients: 5000,
      }),
      http.get(`${ORGANIZATION}/billing`, () =>
        HttpResponse.json({
          billingAccount: {
            betaMonthlyLimit: null,
            billingInterval: "monthly",
            createdAt: "2026-12-10T09:00:00.000Z",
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
            monthlySendLimit: 10_000,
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
            updatedAt: "2026-12-10T09:00:00.000Z",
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
            monthlyAllowance: 10_000,
            organizationBreakdown: null,
            periodEnd: "2026-12-24T09:00:00.000Z",
            periodStart: "2026-12-10T09:00:00.000Z",
            sentCount: 6000,
            softBufferLimit: 11_000,
          },
        })
      ),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );
    renderPage(memberOrg);

    const checklist = await screen.findByRole("region", {
      name: "Before you send",
    });

    expect({
      choosePlanLink: within(checklist).queryByRole("link", {
        name: "Choose a plan",
      }),
      detail: within(checklist).getByText(
        "5,000 recipients exceeds your 4,000 remaining trial sends."
      ).textContent,
      ownerNote: within(checklist).getByText(
        "Ask the account owner to choose a plan."
      ).textContent,
      scheduleDisabled: screen
        .getByRole("button", { name: "Schedule" })
        .hasAttribute("disabled"),
      sendDisabled: screen
        .getByRole("button", { name: "Send now" })
        .hasAttribute("disabled"),
    }).toStrictEqual({
      choosePlanLink: null,
      detail: "5,000 recipients exceeds your 4,000 remaining trial sends.",
      ownerNote: "Ask the account owner to choose a plan.",
      scheduleDisabled: true,
      sendDisabled: true,
    });
  });

  it("shows non-owner copy instead of Choose a plan when a client-org owner does not own the billing account", async () => {
    server.use(
      ...ready({
        hosted: true,
        recipients: 5000,
      }),
      http.get(`${ORGANIZATION}/billing`, () =>
        HttpResponse.json({
          billingAccount: {
            betaMonthlyLimit: null,
            billingInterval: "monthly",
            createdAt: "2026-12-10T09:00:00.000Z",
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
            isBillingAccountOwner: false,
            monthlySendLimit: 10_000,
            organizationCount: 2,
            organizationLimit: 2,
            organizationReadOnly: false,
            ownerUserId: "usr_01h455vb4pex5vsknk084sn02z",
            perOrganizationMonthlySendLimit: null,
            plan: "pro",
            provider: "creem",
            readOnlySince: null,
            status: "trialing",
            trialEndsAt: "2026-12-24T09:00:00.000Z",
            trialExtendedAt: null,
            updatedAt: "2026-12-10T09:00:00.000Z",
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
            monthlyAllowance: 10_000,
            organizationBreakdown: null,
            periodEnd: "2026-12-24T09:00:00.000Z",
            periodStart: "2026-12-10T09:00:00.000Z",
            sentCount: 6000,
            softBufferLimit: 11_000,
          },
        })
      ),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );
    renderPage();

    const checklist = await screen.findByRole("region", {
      name: "Before you send",
    });

    expect({
      choosePlanLink: within(checklist).queryByRole("link", {
        name: "Choose a plan",
      }),
      detail: within(checklist).getByText(
        "5,000 recipients exceeds your 4,000 remaining trial sends."
      ).textContent,
      ownerNote: within(checklist).getByText(
        "Ask the account owner to choose a plan."
      ).textContent,
      scheduleDisabled: screen
        .getByRole("button", { name: "Schedule" })
        .hasAttribute("disabled"),
      sendDisabled: screen
        .getByRole("button", { name: "Send now" })
        .hasAttribute("disabled"),
    }).toStrictEqual({
      choosePlanLink: null,
      detail: "5,000 recipients exceeds your 4,000 remaining trial sends.",
      ownerNote: "Ask the account owner to choose a plan.",
      scheduleDisabled: true,
      sendDisabled: true,
    });
  });

  it("never calls billing on self-hosted installs for a draft campaign", async () => {
    let billingCalled = false;

    server.use(
      ...ready({ hosted: false, recipients: 12_400 }),
      http.get(`${ORGANIZATION}/billing`, () => {
        billingCalled = true;

        return HttpResponse.json({});
      }),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );
    renderPage();

    await screen.findByRole("region", { name: "Ready to send" });
    expect({
      billingCalled,
      sendDisabled: screen
        .getByRole("button", { name: "Send now" })
        .hasAttribute("disabled"),
    }).toStrictEqual({
      billingCalled: false,
      sendDisabled: false,
    });
  });

  it("shows a non-blocking Amazon SES Sandbox note with template copy and AWS console link", async () => {
    const sesSandbox = {
      createdAt: "2026-12-10T09:00:00.000Z",
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: null,
      from: { email: "news@acme.example", name: "Acme News" },
      id: POSTMARK.id,
      name: "Amazon SES (Oregon)",
      provider: "ses",
      ses: {
        authMode: "access-key",
        configurationSetName: null,
        productionAccessEnabled: false,
        region: "us-west-2",
        roleArn: null,
        snsConfirmedAt: "2026-12-10T09:05:00.000Z",
      },
    };

    server.use(
      ...ready({ connections: [sesSandbox], recipients: 412 }),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );
    renderPage();

    const checklist = await screen.findByRole("region", {
      name: "Ready to send",
    });

    const consoleLink = within(checklist).getByRole("link", {
      name: /Open AWS console/u,
    });

    expect({
      consoleHref: consoleLink.getAttribute("href"),
      consoleRel: consoleLink.getAttribute("rel"),
      scheduleDisabled: screen
        .getByRole("button", { name: "Schedule" })
        .hasAttribute("disabled"),
      sendDisabled: screen
        .getByRole("button", { name: "Send now" })
        .hasAttribute("disabled"),
      title: within(checklist).getByText("Amazon SES is in Sandbox mode")
        .textContent,
    }).toStrictEqual({
      consoleHref:
        "https://us-west-2.console.aws.amazon.com/ses/home?region=us-west-2#/account",
      consoleRel: "noopener noreferrer",
      scheduleDisabled: false,
      sendDisabled: false,
      title: "Warning: Amazon SES is in Sandbox mode",
    });

    fireEvent.click(
      within(checklist).getByRole("button", {
        name: "Copy AWS request template",
      })
    );

    await expect(navigator.clipboard.readText()).resolves.toContain(
      "acme.example"
    );
  });

  it("hides the Amazon SES Sandbox note when productionAccessEnabled is true or null", async () => {
    const sesProduction = {
      createdAt: "2026-12-10T09:00:00.000Z",
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: null,
      from: { email: "news@acme.example", name: "Acme News" },
      id: POSTMARK.id,
      name: "Amazon SES (Oregon)",
      provider: "ses",
      ses: {
        authMode: "access-key",
        configurationSetName: null,
        productionAccessEnabled: true,
        region: "us-west-2",
        roleArn: null,
        snsConfirmedAt: null,
      },
    };

    server.use(
      ...ready({ connections: [sesProduction], recipients: 412 }),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );
    renderPage();

    await screen.findByRole("region", { name: "Ready to send" });
    expect(screen.queryByText("Amazon SES is in Sandbox mode")).toBeNull();
  });

  it("hides Send test when a missing postal address banner masks a missing sending domain", async () => {
    const noAddressOrg = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      postalAddress: null,
    });

    server.use(
      ...ready({ domains: [] }),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );
    renderPage(noAddressOrg);

    await screen.findByText("Add a postal address before sending");
    fireEvent.click(
      screen.getByRole("button", { name: "More campaign actions" })
    );
    await screen.findByRole("menuitem", { name: "Duplicate" });
    expect(screen.queryByRole("menuitem", { name: "Send test" })).toBeNull();
  });

  it("does not recommend Sample-first sending when recipient count failed to load", async () => {
    const importedRoast = {
      ...ROAST,
      lastImportedAt: "2026-12-20T10:00:00.000Z",
      lastSentAt: null,
    };

    server.use(
      ...ready({
        connections: [{ ...POSTMARK, webhookConfigured: true }],
        lists: [importedRoast],
      }),
      http.get(`${ORGANIZATION}/campaigns/recipient-count`, () =>
        HttpResponse.error()
      ),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );
    renderPage();

    await screen.findByRole("region", { name: "Ready to send" });
    expect(screen.queryByText("Consider Sample-first sending")).toBeNull();
  });

  it("warns without disabling Send now, Schedule, or Send test when a stored sending domain check is blocked, letting the server check DNS live", async () => {
    let sendAttempts = 0;

    server.use(
      ...ready({ domains: [ACME_DOMAIN_HELD] }),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.post(`${CAMPAIGN}/send`, () => {
        sendAttempts += 1;

        return HttpResponse.json(
          {
            _tag: "SendingDomainNotReady",
            domain: "acme.example",
            sendingDomainId: ACME_DOMAIN_HELD.id,
          },
          { status: 409 }
        );
      })
    );

    renderPage();

    const sendNow = await screen.findByRole<HTMLButtonElement>("button", {
      name: "Send now",
    });

    const schedule = screen.getByRole("button", { name: "Schedule" });

    expect(sendNow).toHaveProperty("disabled", false);
    expect(schedule).toHaveProperty("disabled", false);
    expect(
      screen.getByText(
        /failed its last DNS check\. Sending will re-check its DNS records live\./u
      )
    ).toBeDefined();

    fireEvent.click(sendNow);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send now" }));

    await expect(
      screen.findByText("acme.example can’t send yet")
    ).resolves.toBeDefined();
    expect({
      sendAttempts,
      sendDisabled: sendNow.disabled,
    }).toStrictEqual({
      sendAttempts: 1,
      sendDisabled: true,
    });
  });

  it("renders a draft with zero targeted lists or segments and blocks sending instead of hanging", async () => {
    const emptyTargetsDraft = {
      ...DRAFT,
      listIds: [],
      segmentIds: [],
    };

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(emptyTargetsDraft))
    );
    renderPage();

    await expect(screen.findByText("No one now")).resolves.toBeDefined();
    expect(
      screen.getByText(
        "The lists or segments this draft targeted were deleted. Edit the draft to choose an audience before sending."
      )
    ).toBeDefined();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Send now" })
        .disabled
    ).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Schedule" })
        .disabled
    ).toBeTruthy();
  });

  it("shows Sample-first as skipped on a sent campaign with fewer than 200 recipients and null sampleSize", async () => {
    const smallSentCampaign = {
      ...DRAFT,
      recipients: {
        bounced: 0,
        clicked: 0,
        complained: 0,
        delivered: 50,
        failed: 0,
        opened: 0,
        sent: 50,
        total: 50,
        unsubscribed: 0,
      },
      sampleEvaluatedAt: null,
      sampleEvaluateAt: null,
      sampleFirst: true,
      sampleSize: null,
      sendingStartedAt: "2026-11-26T09:00:00.000Z",
      sentAt: "2026-11-26T09:01:00.000Z",
      status: "sent",
    };

    server.use(
      ...ready({ connections: [{ ...POSTMARK, webhookConfigured: true }] }),
      http.get(CAMPAIGN, () => HttpResponse.json(smallSentCampaign)),
      http.get(`${CAMPAIGN}/report`, () =>
        HttpResponse.json({
          bounced: 0,
          clicked: 0,
          complained: 0,
          delivered: 50,
          failed: 0,
          feedbackTracked: true,
          hardBounced: 0,
          links: [],
          opened: 0,
          opensInflatedByPrivacyProtection: false,
          sent: 50,
          softBounced: 0,
          unsubscribed: 0,
        })
      ),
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
      screen.findByText("Skipped (fewer than 200 contacts)")
    ).resolves.toBeDefined();
    expect(screen.queryByText(/30-minute health check/u)).toBeNull();
  });
});
