import {
  CampaignIdSchema,
  MAX_CAMPAIGN_LISTS,
  Organization,
} from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { EditCampaignPage, NewCampaignPage } from "./campaign-form-pages.tsx";
import {
  CAMPAIGN,
  CAMPAIGNS,
  DRAFT,
  OFFERS,
  ORGANIZATION,
  POSTMARK,
  ready,
  RECIPIENT_COUNT,
  ROAST,
  SENT,
} from "./test-campaigns.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const Body = Schema.Record(Schema.String, Schema.Unknown);

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const submit = (name: string) =>
  fireEvent.submit(
    screen.getByRole("button", { name }).closest("form") ?? document.body
  );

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

const notifications = () =>
  within(screen.getByRole("region", { name: "Notifications" }));

const CUSTOMERS = {
  ...OFFERS,
  id: "lst_01h455vb4pex5vsknk084sn02s",
  name: "Customers",
};

const SCHEDULED = {
  ...DRAFT,
  schedule: {
    at: "2026-11-30T14:00:00.000Z",
    missed: null,
    timeZone: "America/New_York",
  },
  status: "scheduled",
};

const reachLine = () => document.querySelector(".mq-reach")?.textContent ?? "";

const group = (name: string) => within(screen.getByRole("group", { name }));

const tick = (groupName: string, list: { readonly name: string }) => {
  const scope = group(groupName);

  const direct = scope.queryByRole("option", {
    name: new RegExp(`^${list.name}\\b`, "u"),
  });

  if (direct !== null) {
    fireEvent.click(direct);

    return;
  }

  const search = scope.getByRole("combobox");

  fireEvent.change(search, { target: { value: list.name } });
  fireEvent.click(
    scope.getByRole("option", {
      name: new RegExp(`^${list.name}\\b`, "u"),
    })
  );
  fireEvent.change(search, { target: { value: "" } });
};

const writeTheEmail = () => {
  type("Subject", DRAFT.subject);
  type("Content", DRAFT.html);
};

describe("writing and editing a campaign", () => {
  it("saves a draft to the one list through the one connection, and opens its page", async () => {
    const create = answerWith(DRAFT, 201);

    server.use(...ready(), http.post(CAMPAIGNS, create.handler));

    const router = renderWithOrganizations(
      <NewCampaignPage organization={organization} />
    );

    await screen.findByLabelText("Subject");
    writeTheEmail();
    submit("Save draft");

    await expect(create.received).resolves.toStrictEqual({
      excludedListIds: [],
      from: POSTMARK.from,
      html: DRAFT.html,
      listIds: [ROAST.id],
      providerConnectionId: POSTMARK.id,
      subject: DRAFT.subject,
    });
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/campaigns/${DRAFT.id}`)
    );
    await expect(
      notifications().findByText("Draft saved")
    ).resolves.toBeDefined();
  });

  it("starts a new draft with the Organization's default connection for Campaigns", async () => {
    const create = answerWith(DRAFT, 201);

    const ses = {
      ...POSTMARK,
      defaultForCampaigns: true,
      from: { email: "news@ses.example", name: null },
      id: "pcn_01h455vb4pex5vsknk084sn02r",
      name: "SES",
    };

    server.use(
      ...ready({ connections: [POSTMARK, ses] }),
      http.post(CAMPAIGNS, create.handler)
    );
    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await screen.findByLabelText("Subject");
    writeTheEmail();
    submit("Save draft");

    await expect(create.received).resolves.toMatchObject({
      from: ses.from,
      providerConnectionId: ses.id,
    });
  });

  it("says what each field still needs, counts them, and focuses the first", async () => {
    const second = { ...POSTMARK, id: "pcn_01h455vb4pex5vsknk084sn02r" };
    server.use(
      ...ready({
        connections: [POSTMARK, second],
        lists: [ROAST, { ...ROAST, id: "lst_01h455vb4pex5vsknk084sn02r" }],
      })
    );
    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await screen.findByLabelText("Subject");
    submit("Save draft");

    await expect(
      screen.findByText("Choose at least one list.")
    ).resolves.toBeDefined();
    expect(
      screen.getAllByRole("alert").map((alert) => alert.textContent)
    ).toStrictEqual([
      "Choose at least one list.",
      "Choose a provider connection.",
      "Enter an email address.",
      "Enter a subject.",
      "Paste the email’s HTML.",
    ]);
    expect(screen.getByText("Fix 5 fields to save draft.")).toBeDefined();
    expect(document.activeElement).toBe(
      group("Send to").getByRole("combobox", { name: "Search send to lists" })
    );
  });

  it("says what's missing when there's no connection to send through", async () => {
    server.use(...ready({ connections: [] }));
    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await expect(
      screen.findByRole("heading", { name: "Connect a provider first" })
    ).resolves.toBeDefined();
    expect(screen.queryByLabelText("Subject")).toBeNull();
  });

  it("saves a changed draft and goes back to its page", async () => {
    const update = answerWith(DRAFT, 200);

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.put(CAMPAIGN, update.handler)
    );

    const router = renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    await screen.findByDisplayValue(DRAFT.subject);
    type("Subject", "December roast, second try");
    type("Reply-to email (optional)", "hello@acme.example");
    submit("Save changes");

    await expect(update.received).resolves.toStrictEqual({
      excludedListIds: [],
      from: DRAFT.from,
      html: DRAFT.html,
      listIds: [ROAST.id],
      providerConnectionId: POSTMARK.id,
      replyTo: "hello@acme.example",
      subject: "December roast, second try",
    });
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/campaigns/${DRAFT.id}`)
    );
    await expect(
      notifications().findByText("Changes saved")
    ).resolves.toBeDefined();
  });

  it("sends to the lists ticked and leaves out the lists ticked under Leave out", async () => {
    const create = answerWith(DRAFT, 201);

    server.use(
      ...ready({ lists: [ROAST, OFFERS, CUSTOMERS] }),
      http.post(CAMPAIGNS, create.handler)
    );
    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await screen.findByLabelText("Subject");
    tick("Send to", OFFERS);
    tick("Send to", ROAST);
    fireEvent.click(screen.getByRole("button", { name: "Leave out a list" }));
    tick("Leave out", CUSTOMERS);
    writeTheEmail();
    submit("Save draft");

    await expect(create.received).resolves.toMatchObject({
      excludedListIds: [CUSTOMERS.id],
      listIds: [ROAST.id, OFFERS.id],
    });
  });

  it("moves a left-out list back to the lists it's sent to when it's ticked there", async () => {
    const create = answerWith(DRAFT, 201);

    server.use(
      ...ready({ lists: [ROAST, CUSTOMERS] }),
      http.post(CAMPAIGNS, create.handler)
    );
    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await screen.findByLabelText("Subject");
    tick("Send to", ROAST);
    fireEvent.click(screen.getByRole("button", { name: "Leave out a list" }));
    tick("Leave out", CUSTOMERS);

    expect(
      group("Send to").getByRole("option", {
        name: /Customers.*Left out below/u,
      })
    ).toBeDefined();

    tick("Send to", CUSTOMERS);

    expect(group("Leave out").queryByRole("option")).toBeNull();
    expect(
      group("Leave out").getByText("Every list is chosen above.")
    ).toBeDefined();

    writeTheEmail();
    submit("Save draft");

    await expect(create.received).resolves.toMatchObject({
      excludedListIds: [],
      listIds: [ROAST.id, CUSTOMERS.id],
    });
  });

  it("says how many contacts the lists chosen would reach now, from the API's count", async () => {
    const asked: URLSearchParams[] = [];

    server.use(
      http.get(RECIPIENT_COUNT, ({ request }) => {
        asked.push(new URL(request.url).searchParams);

        return HttpResponse.json({ recipients: 1204 });
      }),
      ...ready({ lists: [ROAST, OFFERS, CUSTOMERS] })
    );
    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await screen.findByLabelText("Subject");
    expect(document.querySelector(".mq-reach")).toBeNull();

    tick("Send to", OFFERS);
    fireEvent.click(screen.getByRole("button", { name: "Leave out a list" }));
    tick("Leave out", CUSTOMERS);

    await expect
      .poll(reachLine)
      .toBe(
        "1,204 contacts would get it nowCounted again at the moment you send."
      );
    expect(
      asked.map((query) => [
        query.getAll("listIds"),
        query.getAll("excludedListIds"),
      ])
    ).toContainEqual([[OFFERS.id], [CUSTOMERS.id]]);
  });

  it.each([
    [
      "no one is subscribed to them",
      { ...ROAST, subscriptions: { ...ROAST.subscriptions, subscribed: 0 } },
      "No one is subscribed to these lists yet.",
    ],
    [
      "everyone subscribed is left out",
      ROAST,
      "Everyone subscribed to these lists is or was on a list you leave out, stopped all marketing email, or has a suppressed address.",
    ],
  ])(
    "says no one would get it now, and that the draft can still be saved, when %s",
    async (_, list, why) => {
      server.use(...ready({ lists: [list], recipients: 0 }));
      renderWithOrganizations(<NewCampaignPage organization={organization} />);

      await expect.poll(reachLine).toContain("No one would get it now");
      expect(reachLine()).toContain(why);
      expect(reachLine()).toContain("You can save the draft");
    }
  );

  it("says when it couldn't count who it goes to, and counts again with Try again", async () => {
    let asked = 0;

    server.use(
      http.get(RECIPIENT_COUNT, () => {
        asked += 1;

        return asked === 1
          ? HttpResponse.error()
          : HttpResponse.json({ recipients: 3 });
      }),
      ...ready()
    );
    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await expect
      .poll(reachLine)
      .toContain("Mailquilt couldn’t count who it goes to.");

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await expect.poll(reachLine).toContain("3 contacts would get it now");
  });

  it.each([
    [
      "a chosen list was deleted",
      () => HttpResponse.json({ _tag: "ListNotFound" }, { status: 404 }),
      "A list you chose was deleted. Choose another.",
    ],
    [
      "the chosen provider connection was deleted",
      () =>
        HttpResponse.json(
          { _tag: "ProviderConnectionNotFound" },
          { status: 404 }
        ),
      "The provider connection you chose was deleted. Choose another.",
    ],
    [
      "hosted tracking needs a tracking domain",
      () =>
        HttpResponse.json({ _tag: "TrackingDomainRequired" }, { status: 409 }),
      "Hosted installs require your organization’s own tracking domain before open or click tracking can be turned on.",
    ],
    [
      "the server can't be reached",
      () => HttpResponse.error(),
      "Mailquilt couldn’t save the draft. Check your connection, then try again.",
    ],
  ])(
    "says why a new draft couldn't be saved when %s",
    async (_, fail, message) => {
      server.use(...ready(), http.post(CAMPAIGNS, fail));

      const router = renderWithOrganizations(
        <NewCampaignPage organization={organization} />
      );

      await screen.findByLabelText("Subject");
      writeTheEmail();
      submit("Save draft");

      await expect(screen.findByRole("alert")).resolves.toHaveProperty(
        "textContent",
        message
      );
      expect(router.state.location.pathname).toBe("/");
    }
  );

  it.each([
    [
      "the campaign was deleted",
      () => HttpResponse.json({ _tag: "CampaignNotFound" }, { status: 404 }),
      "This campaign was deleted, so it can’t be saved.",
    ],
    [
      "the campaign is no longer a draft",
      () => HttpResponse.json({ _tag: "CampaignNotDraft" }, { status: 409 }),
      "This campaign was scheduled or has started sending, so it can’t be changed now.",
    ],
    [
      "the server can't be reached",
      () => HttpResponse.error(),
      "Mailquilt couldn’t save your changes. Check your connection, then try again.",
    ],
  ])(
    "says why draft changes couldn't be saved when %s",
    async (_, fail, message) => {
      server.use(
        ...ready(),
        http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
        http.put(CAMPAIGN, fail)
      );

      const router = renderWithOrganizations(
        <EditCampaignPage
          campaignId={CampaignIdSchema.make(DRAFT.id)}
          organization={organization}
        />
      );

      await screen.findByDisplayValue(DRAFT.subject);
      type("Subject", "Updated subject");
      submit("Save changes");

      await expect(screen.findByRole("alert")).resolves.toHaveProperty(
        "textContent",
        message
      );
      expect(router.state.location.pathname).toBe("/");
    }
  );

  it("says when the draft to edit isn't in the Organization", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({ _tag: "CampaignNotFound" }, { status: 404 })
      )
    );
    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    await expect(
      screen.findByRole("heading", { name: "This campaign isn’t here" })
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "Go to Campaigns" }).getAttribute("href")
    ).toBe("/campaigns");
    expect(screen.queryByLabelText("Subject")).toBeNull();
  });

  it.each([
    [
      "scheduled",
      SCHEDULED,
      "This campaign is scheduled",
      "It’s scheduled. Cancel its schedule on its page to change it.",
    ],
    [
      "already sent",
      SENT,
      "This campaign can’t be changed",
      "A campaign can be changed only while it’s a draft. Once it starts sending, it stays as it went out.",
    ],
  ])(
    "refuses to edit a campaign that is %s and links back to its page",
    async (_, campaign, heading, description) => {
      server.use(
        ...ready(),
        http.get(CAMPAIGN, () => HttpResponse.json(campaign))
      );
      renderWithOrganizations(
        <EditCampaignPage
          campaignId={CampaignIdSchema.make(DRAFT.id)}
          organization={organization}
        />
      );

      await expect(
        screen.findByRole("heading", { name: heading })
      ).resolves.toBeDefined();
      expect(screen.getByText(description)).toBeDefined();
      expect(
        screen
          .getByRole("link", { name: "Go to the campaign" })
          .getAttribute("href")
      ).toBe(`/campaigns/${DRAFT.id}`);
      expect(screen.queryByLabelText("Subject")).toBeNull();
    }
  );

  it("does not submit CampaignForm when pressing Enter in the Preview tab contact filter", async () => {
    let created = 0;

    server.use(
      ...ready(),
      http.get(`${ORGANIZATION}/contacts`, () =>
        HttpResponse.json({
          contacts: [],
          next: "cnt_01h455vb4pex5vsknk084sn02q",
          previous: null,
          start: 0,
          total: 60,
        })
      ),
      http.post(CAMPAIGNS, () => {
        created += 1;

        return HttpResponse.json(DRAFT, { status: 201 });
      })
    );
    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await screen.findByLabelText("Subject");
    type("Subject", "Unfinished draft");
    type("Content", "<p>Hello {{ email }}</p>");
    fireEvent.click(screen.getByRole("tab", { name: "Preview" }));

    fireEvent.click(
      await screen.findByRole("combobox", { name: /Preview as/u })
    );

    const filterInput = await screen.findByLabelText(
      "Filter preview contacts by email"
    );

    const enter = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Enter",
    });

    fireEvent(filterInput, enter);
    expect(enter.defaultPrevented).toBeTruthy();
    expect(created).toBe(0);
  });

  it("keeps CampaignForm mounted with unsaved edits when CampaignNotDraft or ListNotFound happens on save", async () => {
    let campaignData: typeof DRAFT | typeof SENT = DRAFT;
    let listsData: readonly (typeof ROAST)[] = [ROAST];

    server.use(
      ...ready(),
      http.get(`${ORGANIZATION}/lists`, () => HttpResponse.json(listsData)),
      http.get(CAMPAIGN, () => HttpResponse.json(campaignData)),
      http.put(CAMPAIGN, () => {
        campaignData = { ...SENT };

        return HttpResponse.json({ _tag: "CampaignNotDraft" }, { status: 409 });
      })
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    await screen.findByDisplayValue(DRAFT.subject);
    type("Subject", "Important unsaved edits");
    submit("Save changes");

    await expect(screen.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "This campaign was scheduled or has started sending, so it can’t be changed now."
    );
    expect(screen.getByDisplayValue("Important unsaved edits")).toBeDefined();

    server.use(
      http.put(CAMPAIGN, () => {
        listsData = [];

        return HttpResponse.json({ _tag: "ListNotFound" }, { status: 404 });
      })
    );
    submit("Save changes");

    await expect(
      screen.findByText("A list you chose was deleted. Choose another.")
    ).resolves.toBeDefined();
    expect(screen.getByDisplayValue("Important unsaved edits")).toBeDefined();
  });

  it("shows rate-limit guidance when saving a draft returns RateLimited", async () => {
    server.use(
      ...ready(),
      http.post(CAMPAIGNS, () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 30 },
          { status: 429 }
        )
      )
    );
    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await screen.findByLabelText("Subject");
    type("Subject", "Rate limited draft");
    type("Content", "<p>Hello</p>");
    submit("Save draft");

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("30 seconds");
    expect(alert.textContent).not.toContain("Check your connection");
  });

  it("does not query recipient count when more than MAX_CAMPAIGN_LISTS lists are selected", async () => {
    let countCalls = 0;

    const manyLists = Array.from(
      { length: MAX_CAMPAIGN_LISTS + 1 },
      (_, index) => ({
        ...ROAST,
        id: `lst_01h455vb4pex5vsknk084sn${String(index).padStart(3, "0")}`,
        name: `List ${index + 1}`,
      })
    );

    server.use(
      ...ready({ lists: manyLists }),
      http.get(RECIPIENT_COUNT, () => {
        countCalls += 1;

        return HttpResponse.json({ recipients: 10 });
      })
    );
    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await screen.findByText("List 1");

    for (const list of manyLists) {
      tick("Send to", list);
    }

    await expect(
      screen.findByText("Too many lists chosen")
    ).resolves.toBeDefined();
    const callsAtLimit = countCalls;
    expect(
      screen.queryByText("Mailquilt couldn’t count who it goes to.")
    ).toBeNull();
    expect(callsAtLimit).toBeLessThanOrEqual(MAX_CAMPAIGN_LISTS);
  });

  it("removes cached Campaign preview entries when saving edits to a draft", async () => {
    const queryClient = createTestQueryClient();

    const previewPrefix = [
      "organizations",
      organization.id,
      "campaigns",
      "one",
      DRAFT.id,
      "preview",
    ] as const;

    queryClient.setQueryData([...previewPrefix, {}], {
      html: "<p>Stale preview</p>",
      subject: DRAFT.subject,
      text: "Stale preview",
    });

    const updated = { ...DRAFT, subject: "Updated subject" };

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.put(CAMPAIGN, () => HttpResponse.json(updated))
    );

    const router = renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />,
      { queryClient }
    );

    await screen.findByDisplayValue(DRAFT.subject);
    type("Subject", updated.subject);
    submit("Save changes");

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/campaigns/${DRAFT.id}`)
    );

    expect(
      queryClient.getQueriesData({ queryKey: previewPrefix })
    ).toStrictEqual([]);
  });

  it("virtualizes 200 lists in CampaignForm Send to and Leave out pickers", async () => {
    const create = answerWith(DRAFT, 201);

    const twoHundredLists = Array.from({ length: 200 }, (_, index) => ({
      ...ROAST,
      id: `lst_01h455vb4pex5vsknk084s${String(index).padStart(4, "0")}`,
      name: `Segment list ${String(index + 1).padStart(3, "0")}`,
    }));

    server.use(
      ...ready({ lists: twoHundredLists }),
      http.post(CAMPAIGNS, create.handler)
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await screen.findByLabelText("Subject");

    const sendToGroup = group("Send to");
    const mountedOptions = sendToGroup.getAllByRole("option");

    expect(mountedOptions.length).toBeGreaterThan(0);
    expect(mountedOptions.length).toBeLessThan(35);

    const target = twoHundredLists.at(186);

    if (target === undefined) {
      throw new Error("Expected list 187");
    }

    tick("Send to", target);
    writeTheEmail();
    submit("Save draft");

    await expect(create.received).resolves.toMatchObject({
      listIds: [target.id],
    });
  });
});
