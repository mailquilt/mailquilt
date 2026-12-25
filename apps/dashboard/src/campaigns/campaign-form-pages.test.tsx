import {
  CampaignIdSchema,
  MAX_CAMPAIGN_LISTS,
  Organization,
  SegmentIdSchema,
} from "@repo/domain";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { DateTime, Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { authClient } from "../auth/auth-client.ts";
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

type DraftFixture = Omit<
  typeof DRAFT,
  | "excludedListIds"
  | "excludedSegmentIds"
  | "listIds"
  | "providerConnectionId"
  | "segmentIds"
> & {
  readonly excludedListIds: readonly string[];
  readonly excludedSegmentIds: readonly string[];
  readonly listIds: readonly string[];
  readonly providerConnectionId: string | null;
  readonly segmentIds: readonly string[];
};

const answerWith = (campaign: DraftFixture, status: number) => {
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

const ACTIVE_WHOLESALE = {
  createdAt: "2026-12-01T09:00:00.000Z",
  definition: {
    match: "all" as const,
    rules: [
      {
        kind: "email" as const,
        operator: "ends_with" as const,
        value: "@wholesale.example",
      },
    ],
  },
  id: "seg_01h455vb4pex5vsknk084sn02q",
  name: "Active wholesale readers",
  updatedAt: "2026-12-18T09:00:00.000Z",
};

const EU_PRO = {
  ...ACTIVE_WHOLESALE,
  id: "seg_01h455vb4pex5vsknk084sn02r",
  name: "EU Pro customers",
};

const openAudiencePicker = (buttonLabel: string) => {
  fireEvent.click(screen.getByRole("button", { name: buttonLabel }));

  return screen.findByRole("listbox");
};

const pickAudienceOption = async (
  buttonLabel: string,
  item: { readonly name: string }
) => {
  const listbox = await openAudiencePicker(buttonLabel);
  const scope = within(listbox);

  const direct = scope.queryByRole("option", {
    name: new RegExp(`^${item.name}\\b`, "u"),
  });

  if (direct === null) {
    const search = screen.getByRole("combobox", {
      name:
        buttonLabel === "Add list or segment"
          ? "Search send to lists or segments"
          : "Search exclude lists or segments",
    });

    fireEvent.change(search, { target: { value: item.name } });
    fireEvent.click(
      scope.getByRole("option", {
        name: new RegExp(`^${item.name}\\b`, "u"),
      })
    );
    fireEvent.change(search, { target: { value: "" } });
  } else {
    fireEvent.click(direct);
  }

  fireEvent.click(screen.getByRole("button", { name: buttonLabel }));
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
      excludedSegmentIds: [],
      from: POSTMARK.from,
      html: DRAFT.html,
      listIds: [ROAST.id],
      providerConnectionId: POSTMARK.id,
      segmentIds: [],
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
      screen.findByText("Choose at least one list or segment to send to.")
    ).resolves.toBeDefined();
    expect(
      screen.getAllByRole("alert").map((alert) => alert.textContent)
    ).toStrictEqual([
      "Choose at least one list or segment to send to.",
      "Choose a provider connection.",
      "Enter an email address.",
      "Enter a subject.",
      "Paste the email’s HTML.",
    ]);
    expect(screen.getByText("Fix 5 fields to save draft.")).toBeDefined();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Add list or segment" })
    );
  });

  it("lets a draft be created and saved with providerConnectionId null when no provider is connected", async () => {
    const create = answerWith({ ...DRAFT, providerConnectionId: null }, 201);

    server.use(
      ...ready({ connections: [] }),
      http.post(CAMPAIGNS, create.handler)
    );

    const router = renderWithOrganizations(
      <NewCampaignPage organization={organization} />
    );

    await screen.findByLabelText("Subject");
    const notice = screen.getByRole("note");

    expect(notice.textContent).toContain(
      "No provider connected yet. Save this draft first, then connect a provider before sending."
    );
    expect(within(notice).queryByRole("link")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Save & send test" })
    ).toBeNull();

    type("From name (optional)", "Fernhill Coffee");
    type("From email", "news@acme.example");
    type("Reply-to email (optional)", "hello@acme.example");
    type("Subject", "December roast: Ethiopia Guji Hambela");
    type("Content", "<p>Hello</p>");
    submit("Save draft");

    await expect(create.received).resolves.toStrictEqual({
      excludedListIds: [],
      excludedSegmentIds: [],
      from: { email: "news@acme.example", name: "Fernhill Coffee" },
      html: "<p>Hello</p>",
      listIds: [ROAST.id],
      providerConnectionId: null,
      replyTo: "hello@acme.example",
      segmentIds: [],
      subject: "December roast: Ethiopia Guji Hambela",
    });
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/campaigns/${DRAFT.id}`)
    );
  });

  it("lets a draft be edited when no provider is connected and hides Save & send test", async () => {
    const update = answerWith({ ...DRAFT, providerConnectionId: null }, 200);

    server.use(
      ...ready({ connections: [] }),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({ ...DRAFT, providerConnectionId: null })
      ),
      http.put(CAMPAIGN, update.handler)
    );
    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    await screen.findByDisplayValue(DRAFT.subject);
    expect(screen.getByRole("note").textContent).toContain(
      "No provider connected yet. Save this draft first, then connect a provider before sending."
    );
    expect(
      screen.queryByRole("button", { name: "Save & send test" })
    ).toBeNull();
    type("Subject", "Updated without provider");
    submit("Save changes");

    await expect(update.received).resolves.toMatchObject({
      providerConnectionId: null,
      subject: "Updated without provider",
    });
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
      excludedSegmentIds: [],
      from: DRAFT.from,
      html: DRAFT.html,
      listIds: [ROAST.id],
      providerConnectionId: POSTMARK.id,
      replyTo: "hello@acme.example",
      segmentIds: [],
      subject: "December roast, second try",
    });
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/campaigns/${DRAFT.id}`)
    );
    await expect(
      notifications().findByText("Changes saved")
    ).resolves.toBeDefined();
  });

  it("sends to the lists ticked and leaves out the lists ticked under Exclude", async () => {
    const create = answerWith(DRAFT, 201);

    server.use(
      ...ready({ lists: [ROAST, OFFERS, CUSTOMERS] }),
      http.post(CAMPAIGNS, create.handler)
    );
    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await screen.findByLabelText("Subject");
    await pickAudienceOption("Add list or segment", OFFERS);
    await pickAudienceOption("Add list or segment", ROAST);
    await pickAudienceOption("Exclude list or segment", CUSTOMERS);
    writeTheEmail();
    submit("Save draft");

    await expect(create.received).resolves.toMatchObject({
      excludedListIds: [CUSTOMERS.id],
      listIds: [ROAST.id, OFFERS.id],
    });
  });

  it("moves an excluded list back to Send to when picked there", async () => {
    const create = answerWith(DRAFT, 201);

    server.use(
      ...ready({ lists: [ROAST, CUSTOMERS] }),
      http.post(CAMPAIGNS, create.handler)
    );
    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await screen.findByLabelText("Subject");
    await pickAudienceOption("Add list or segment", ROAST);
    await pickAudienceOption("Exclude list or segment", CUSTOMERS);

    const sendListbox = await openAudiencePicker("Add list or segment");
    expect(
      within(sendListbox).getByRole("option", {
        name: /Customers.*Excluded below/u,
      })
    ).toBeDefined();
    fireEvent.click(
      within(sendListbox).getByRole("option", {
        name: /Customers.*Excluded below/u,
      })
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Add list or segment" })
    );

    expect(
      screen.getByRole("button", { name: "Exclude list or segment" })
    ).toHaveProperty("disabled", true);

    writeTheEmail();
    submit("Save draft");

    await expect(create.received).resolves.toMatchObject({
      excludedListIds: [],
      listIds: [ROAST.id, CUSTOMERS.id],
    });
  });

  it("shows Segment-only consent boundary only when targeting Segments without Lists", async () => {
    const create = answerWith(
      {
        ...DRAFT,
        listIds: [],
        segmentIds: [ACTIVE_WHOLESALE.id],
      },
      201
    );

    server.use(
      ...ready({
        lists: [ROAST, OFFERS],
        recipients: 42,
        segments: [ACTIVE_WHOLESALE, EU_PRO],
      }),
      http.post(CAMPAIGNS, create.handler)
    );
    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await screen.findByLabelText("Subject");
    expect(screen.queryByText("Segment-only consent boundary")).toBeNull();

    await pickAudienceOption("Add list or segment", ACTIVE_WHOLESALE);

    await expect(
      screen.findByText("Segment-only consent boundary")
    ).resolves.toBeDefined();

    await pickAudienceOption("Add list or segment", ROAST);
    expect(screen.queryByText("Segment-only consent boundary")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: `Remove list ${ROAST.name}` })
    );
    expect(screen.getByText("Segment-only consent boundary")).toBeDefined();

    await pickAudienceOption("Exclude list or segment", EU_PRO);

    writeTheEmail();
    submit("Save draft");

    await expect(create.received).resolves.toMatchObject({
      excludedListIds: [],
      excludedSegmentIds: [EU_PRO.id],
      listIds: [],
      segmentIds: [ACTIVE_WHOLESALE.id],
    });
  });

  it("says how many contacts the chosen audience would reach now, from the API's count", async () => {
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
    expect(screen.getByText("Choose a list or segment")).toBeDefined();

    await pickAudienceOption("Add list or segment", OFFERS);
    await pickAudienceOption("Exclude list or segment", CUSTOMERS);

    await expect(screen.findByText(/1,204/u)).resolves.toBeDefined();
    expect(
      asked.map((query) => [
        query.getAll("listIds"),
        query.getAll("excludedListIds"),
      ])
    ).toContainEqual([[OFFERS.id], [CUSTOMERS.id]]);
  });

  it("says Will reach 0 subscribed contacts when nobody matches, and still allows saving", async () => {
    server.use(...ready({ lists: [ROAST], recipients: 0 }));
    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await expect(
      screen.findByText("Will reach 0 subscribed contacts")
    ).resolves.toBeDefined();
  });

  it("says when it couldn't count recipients, and counts again with Try again", async () => {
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

    await expect(
      screen.findByText("Couldn’t count recipients")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    const reach = await screen.findByText(/Will reach/u);
    expect(reach.textContent).toBe("Will reach 3 subscribed contacts");
  });

  it.each([
    [
      "a chosen list was deleted",
      () => HttpResponse.json({ _tag: "ListNotFound" }, { status: 404 }),
      "A list you chose was deleted. Choose another.",
    ],
    [
      "a chosen segment was deleted",
      () => HttpResponse.json({ _tag: "SegmentNotFound" }, { status: 404 }),
      "A segment you chose was deleted. Choose another.",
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
      "Hosted installs require a verified tracking domain before open or click tracking can be turned on.",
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

    await screen.findByLabelText("Subject");
    const listbox = await openAudiencePicker("Add list or segment");

    const search = screen.getByRole("combobox", {
      name: "Search send to lists or segments",
    });

    for (const list of manyLists) {
      fireEvent.change(search, { target: { value: list.name } });
      fireEvent.click(
        within(listbox).getByRole("option", {
          name: new RegExp(`^${list.name}\\b`, "u"),
        })
      );
    }

    fireEvent.click(
      screen.getByRole("button", { name: "Add list or segment" })
    );

    await expect(
      screen.findByText(/Up to 20 lists and 10 segments/u)
    ).resolves.toBeDefined();
    expect(countCalls).toBeLessThanOrEqual(MAX_CAMPAIGN_LISTS);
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

  it("virtualizes 200 lists in CampaignForm Audience picker", async () => {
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

    const listbox = await openAudiencePicker("Add list or segment");
    const mountedOptions = within(listbox).getAllByRole("option");

    expect(mountedOptions.length).toBeGreaterThan(0);
    expect(mountedOptions.length).toBeLessThan(35);

    const target = twoHundredLists.at(186);

    if (target === undefined) {
      throw new Error("Expected list 187");
    }

    const search = screen.getByRole("combobox", {
      name: "Search send to lists or segments",
    });

    fireEvent.change(search, { target: { value: target.name } });
    fireEvent.click(
      within(listbox).getByRole("option", {
        name: new RegExp(`^${target.name}\\b`, "u"),
      })
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Add list or segment" })
    );

    writeTheEmail();
    submit("Save draft");

    await expect(create.received).resolves.toMatchObject({
      listIds: [target.id],
    });
  });

  it("disables open and click tracking on hosted installs with an unconfigured tracking domain and links to /settings/tracking-domain", async () => {
    server.use(...ready({ hosted: true }));

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await screen.findByLabelText("Subject");
    await expect(
      screen.findByText("Tracking domain required")
    ).resolves.toBeDefined();

    const setupLink = screen.getByRole("link", {
      name: "Set up a tracking domain (opens in a new tab)",
    });

    expect({
      href: setupLink.getAttribute("href"),
      rel: setupLink.getAttribute("rel"),
      target: setupLink.getAttribute("target"),
    }).toStrictEqual({
      href: "/settings/tracking-domain",
      rel: "noopener noreferrer",
      target: "_blank",
    });

    const openSwitch = screen.getByRole("switch", { name: "Track opens" });
    const clickSwitch = screen.getByRole("switch", { name: "Track clicks" });

    expect(
      openSwitch.hasAttribute("disabled") &&
        clickSwitch.hasAttribute("disabled")
    ).toBeTruthy();
  });

  it("shows the verification banner and disables tracking on hosted installs when the tracking domain is saved but unverified", async () => {
    const unverifiedPayload = {
      ...ACME,
      trackingDomain: "track.acme.example",
      trackingDomainLastCheck: null,
      trackingDomainVerifiedAt: null,
    };

    const unverifiedOrg =
      Schema.decodeUnknownSync(Organization)(unverifiedPayload);

    server.use(...ready({ hosted: true, organization: unverifiedPayload }));

    renderWithOrganizations(<NewCampaignPage organization={unverifiedOrg} />);

    await screen.findByLabelText("Subject");
    await expect(
      screen.findByText("Verify your tracking domain to enable tracking")
    ).resolves.toBeDefined();

    const verifyLink = screen.getByRole("link", {
      name: "Verify tracking domain (opens in a new tab)",
    });

    expect({
      href: verifyLink.getAttribute("href"),
      rel: verifyLink.getAttribute("rel"),
      target: verifyLink.getAttribute("target"),
    }).toStrictEqual({
      href: "/settings/tracking-domain",
      rel: "noopener noreferrer",
      target: "_blank",
    });

    const openSwitch = screen.getByRole("switch", { name: "Track opens" });
    const clickSwitch = screen.getByRole("switch", { name: "Track clicks" });

    expect(
      openSwitch.hasAttribute("disabled") &&
        clickSwitch.hasAttribute("disabled")
    ).toBeTruthy();
  });

  it("enables open and click tracking without a banner on hosted installs once the tracking domain is verified", async () => {
    const verifiedPayload = {
      ...ACME,
      trackingDomain: "track.acme.example",
      trackingDomainLastCheck: null,
      trackingDomainVerifiedAt: "2026-12-19T12:00:00.000Z",
    };

    const verifiedOrg = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      trackingDomain: "track.acme.example",
      trackingDomainLastCheck: null,
      trackingDomainVerifiedAt: DateTime.makeUnsafe("2026-12-19T12:00:00.000Z"),
    });

    server.use(...ready({ hosted: true, organization: verifiedPayload }));

    renderWithOrganizations(<NewCampaignPage organization={verifiedOrg} />);

    await screen.findByLabelText("Subject");

    expect(screen.queryByText("Tracking domain required")).toBeNull();
    expect(
      screen.queryByText("Verify your tracking domain to enable tracking")
    ).toBeNull();

    const openSwitch = screen.getByRole("switch", { name: "Track opens" });
    const clickSwitch = screen.getByRole("switch", { name: "Track clicks" });

    expect(openSwitch.hasAttribute("disabled")).toBeFalsy();
    expect(clickSwitch.hasAttribute("disabled")).toBeFalsy();
  });

  it("waits for /api/instance before rendering NewCampaignPage and EditCampaignPage so hosted installs never flash enabled tracking switches", async () => {
    const releaseNewInstance = Deferred.makeUnsafe<undefined>();

    server.use(
      http.get("*/api/instance", async () => {
        await Effect.runPromise(Deferred.await(releaseNewInstance));

        return HttpResponse.json({
          hosted: true,
          imageUploadsEnabled: false,
          magicLinkEnabled: false,
          setUp: true,
          signUp: "invite-only",
          socialProviders: { github: false, google: false },
          publicPagesOrigin: null,
          telemetryEnvDisabled: false,
          trackingCnameTarget: "track.mailquilt.test",
          turnstileSiteKey: null,
        });
      }),
      ...ready({ hosted: true })
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await screen.findByText("Loading the form");

    const newSwitchesWhileLoading = screen.queryByRole("switch", {
      name: "Track opens",
    });

    Deferred.doneUnsafe(releaseNewInstance, Effect.succeed(undefined));

    await screen.findByLabelText("Subject");

    const newLoaded = {
      bannerVisible: Boolean(screen.queryByText("Tracking domain required")),
      openDisabled: screen
        .getByRole("switch", { name: "Track opens" })
        .hasAttribute("disabled"),
    };

    cleanup();

    const releaseEditInstance = Deferred.makeUnsafe<undefined>();

    server.use(
      http.get("*/api/instance", async () => {
        await Effect.runPromise(Deferred.await(releaseEditInstance));

        return HttpResponse.json({
          hosted: true,
          imageUploadsEnabled: false,
          magicLinkEnabled: false,
          setUp: true,
          signUp: "invite-only",
          socialProviders: { github: false, google: false },
          publicPagesOrigin: null,
          telemetryEnvDisabled: false,
          trackingCnameTarget: "track.mailquilt.test",
          turnstileSiteKey: null,
        });
      }),
      ...ready({ hosted: true }),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    await screen.findByText("Loading the draft");

    const editSwitchesWhileLoading = screen.queryByRole("switch", {
      name: "Track opens",
    });

    Deferred.doneUnsafe(releaseEditInstance, Effect.succeed(undefined));

    await screen.findByDisplayValue(DRAFT.subject);

    const editLoaded = {
      bannerVisible: Boolean(screen.queryByText("Tracking domain required")),
      openDisabled: screen
        .getByRole("switch", { name: "Track opens" })
        .hasAttribute("disabled"),
    };

    expect({
      editLoaded,
      editSwitchesWhileLoading,
      newLoaded,
      newSwitchesWhileLoading,
    }).toStrictEqual({
      editLoaded: { bannerVisible: true, openDisabled: true },
      editSwitchesWhileLoading: null,
      newLoaded: { bannerVisible: true, openDisabled: true },
      newSwitchesWhileLoading: null,
    });
  });

  it("lets a member start from a template inside NewCampaignPage, fills empty subject and HTML, switches to Preview, and preserves an existing subject on replacement", async () => {
    const TEMPLATE_ID = "tpl_01h455vb4pex5vsknk084sn02q";
    const SECOND_TEMPLATE_ID = "tpl_01h455vb4pex5vsknk084sn02r";

    const firstTemplate = {
      createdAt: "2026-12-01T09:00:00.000Z",
      document: null,
      format: "html",
      html: "<h1>Spring Roast</h1><p>Fresh harvest.</p>",
      id: TEMPLATE_ID,
      mjml: null,
      name: "Spring Roast Template",
      subject: "Spring roast is here",
      text: "Spring Roast\nFresh harvest.",
      updatedAt: "2026-12-02T09:00:00.000Z",
    };

    const secondTemplate = {
      ...firstTemplate,
      html: "<h1>Summer Roast</h1><p>Cold brew.</p>",
      id: SECOND_TEMPLATE_ID,
      name: "Summer Cold Brew",
      subject: "Summer subject",
      text: "Summer Roast\nCold brew.",
    };

    server.use(
      ...ready(),
      http.get(`${ORGANIZATION}/contacts`, () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      ),
      http.get(`${ORGANIZATION}/templates`, () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          templates: [firstTemplate, secondTemplate].map(
            ({ document: _d, html: _h, mjml: _m, text: _t, ...summary }) =>
              summary
          ),
          total: 2,
        })
      ),
      http.get(`${ORGANIZATION}/templates/:templateId`, ({ params }) =>
        HttpResponse.json(
          params.templateId === SECOND_TEMPLATE_ID
            ? secondTemplate
            : firstTemplate
        )
      )
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await screen.findByLabelText("Subject");
    expect(
      screen.queryByText(/HTML from the editor you design in/u)
    ).toBeNull();

    const trigger = screen.getByRole("button", { name: "Start from template" });

    fireEvent.click(trigger);

    const dialog = await screen.findByRole("dialog", {
      name: "Start from template",
    });

    expect(
      within(dialog).queryByText(/replaces your current HTML/u)
    ).toBeNull();

    fireEvent.change(
      await within(dialog).findByRole("searchbox", {
        name: "Filter templates",
      }),
      { target: { value: "Spring" } }
    );
    fireEvent.click(
      await within(dialog).findByRole("button", {
        name: /Spring Roast Template/u,
      })
    );

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Start from template" })
      ).toBeNull()
    );
    await expect(
      notifications().findByText("Template applied")
    ).resolves.toBeDefined();

    const afterFirstPick = {
      emailCopyWarningGone:
        screen.queryByText(/HTML from the editor you design in/u) === null,
      previewHtml: screen
        .getByTitle("Preview of the email")
        .getAttribute("srcdoc"),
      previewSelected: screen
        .getByRole("tab", { name: "Preview" })
        .getAttribute("aria-selected"),
      subject: screen.getByLabelText<HTMLInputElement>("Subject").value,
    };

    expect(afterFirstPick).toMatchObject({
      emailCopyWarningGone: true,
      previewHtml: expect.stringContaining("Fresh harvest."),
      previewSelected: "true",
      subject: "Spring roast is here",
    });

    type("Subject", "Custom subject line");
    fireEvent.click(
      screen.getByRole("button", { name: "Start from template" })
    );

    const secondDialog = await screen.findByRole("dialog", {
      name: "Start from template",
    });

    const replaceWarningVisible =
      within(secondDialog).queryByText(/replaces your current HTML/u) !== null;

    fireEvent.click(
      await within(secondDialog).findByRole("button", {
        name: /Summer Cold Brew/u,
      })
    );

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Start from template" })
      ).toBeNull()
    );
    expect({
      previewHtml: screen
        .getByTitle("Preview of the email")
        .getAttribute("srcdoc"),
      replaceWarningVisible,
      subject: screen.getByLabelText<HTMLInputElement>("Subject").value,
    }).toMatchObject({
      previewHtml: expect.stringContaining("Cold brew."),
      replaceWarningVisible: true,
      subject: "Custom subject line",
    });
  });

  it("links to /templates/new when no templates exist in the campaign template picker and supports template picker in EditCampaignPage", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.get(`${ORGANIZATION}/contacts`, () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      ),
      http.get(`${ORGANIZATION}/templates`, () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          templates: [],
          total: 0,
        })
      )
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    await screen.findByDisplayValue(DRAFT.subject);
    fireEvent.click(
      screen.getByRole("button", { name: "Start from template" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Start from template",
    });

    const createLink = await within(dialog).findByRole("link", {
      name: "Create a template",
    });

    expect(createLink.getAttribute("href")).toBe("/templates/new");
    expect(within(dialog).queryByRole("searchbox")).toBeNull();
  });

  it("labels the template filter as page-scoped when paginated and hides it on load errors, restoring focus inside the dialog on retry", async () => {
    const TEMPLATE_ID = "tpl_01h455vb4pex5vsknk084sn02q";
    let failList = true;

    const templateSummary = {
      createdAt: "2026-12-01T09:00:00.000Z",
      format: "html",
      id: TEMPLATE_ID,
      name: "Spring Roast Template",
      subject: "Spring roast is here",
      updatedAt: "2026-12-02T09:00:00.000Z",
    };

    server.use(
      ...ready(),
      http.get(`${ORGANIZATION}/contacts`, () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      ),
      http.get(`${ORGANIZATION}/templates`, () => {
        if (failList) {
          return new HttpResponse(null, { status: 503 });
        }

        return HttpResponse.json({
          next: TEMPLATE_ID,
          previous: null,
          start: 0,
          templates: [templateSummary],
          total: 51,
        });
      })
    );

    renderWithOrganizations(
      <main id="main" tabIndex={-1}>
        <NewCampaignPage organization={organization} />
      </main>
    );

    await screen.findByLabelText("Subject");
    fireEvent.click(
      screen.getByRole("button", { name: "Start from template" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Start from template",
    });

    const retryButton = await within(dialog).findByRole("button", {
      name: "Try again",
    });

    expect(within(dialog).queryByRole("searchbox")).toBeNull();
    retryButton.focus();
    failList = false;
    fireEvent.click(retryButton);

    const filterInput = await within(dialog).findByRole("searchbox", {
      name: "Filter this page",
    });

    expect(dialog.contains(document.activeElement)).toBeTruthy();
    fireEvent.change(filterInput, { target: { value: "Missing" } });
    await expect(
      within(dialog).findByText(
        "No templates on this page match that filter. Check other pages below."
      )
    ).resolves.toBeDefined();
  });

  it("handles TemplateNotFound by showing deleted copy and refetching the template list", async () => {
    const TEMPLATE_ID = "tpl_01h455vb4pex5vsknk084sn02q";
    let listCalls = 0;

    const templateSummary = {
      createdAt: "2026-12-01T09:00:00.000Z",
      format: "html",
      id: TEMPLATE_ID,
      name: "Deleted Template",
      subject: "Gone soon",
      updatedAt: "2026-12-02T09:00:00.000Z",
    };

    server.use(
      ...ready(),
      http.get(`${ORGANIZATION}/contacts`, () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      ),
      http.get(`${ORGANIZATION}/templates`, () => {
        listCalls += 1;

        return HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          templates: listCalls === 1 ? [templateSummary] : [],
          total: listCalls === 1 ? 1 : 0,
        });
      }),
      http.get(`${ORGANIZATION}/templates/:templateId`, () =>
        HttpResponse.json({ _tag: "TemplateNotFound" }, { status: 404 })
      )
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await screen.findByLabelText("Subject");
    fireEvent.click(
      screen.getByRole("button", { name: "Start from template" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Start from template",
    });

    fireEvent.click(
      await within(dialog).findByRole("button", { name: /Deleted Template/u })
    );

    await expect(within(dialog).findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "This template was deleted."
    );
    await waitFor(() => expect(listCalls).toBeGreaterThan(1));
  });

  it("handles RateLimited and SignInRequired when picking a template", async () => {
    const TEMPLATE_ID = "tpl_01h455vb4pex5vsknk084sn02q";
    let mode: "rate-limited" | "sign-in" = "rate-limited";
    let sessionSignals = 0;

    const unsubscribe = authClient.$store.atoms.$sessionSignal?.listen(() => {
      sessionSignals += 1;
    });

    const templateSummary = {
      createdAt: "2026-12-01T09:00:00.000Z",
      format: "html",
      id: TEMPLATE_ID,
      name: "Spring Roast Template",
      subject: "Spring roast",
      updatedAt: "2026-12-02T09:00:00.000Z",
    };

    server.use(
      ...ready(),
      http.get(`${ORGANIZATION}/contacts`, () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      ),
      http.get(`${ORGANIZATION}/templates`, () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          templates: [templateSummary],
          total: 1,
        })
      ),
      http.get(`${ORGANIZATION}/templates/:templateId`, () =>
        mode === "rate-limited"
          ? HttpResponse.json(
              { _tag: "RateLimited", retryAfterSeconds: 30 },
              { status: 429 }
            )
          : HttpResponse.json({ _tag: "SignInRequired" }, { status: 401 })
      )
    );

    try {
      renderWithOrganizations(<NewCampaignPage organization={organization} />);

      await screen.findByLabelText("Subject");
      fireEvent.click(
        screen.getByRole("button", { name: "Start from template" })
      );

      const dialog = await screen.findByRole("dialog", {
        name: "Start from template",
      });

      fireEvent.click(
        await within(dialog).findByRole("button", {
          name: /Spring Roast Template/u,
        })
      );

      await expect(within(dialog).findByRole("alert")).resolves.toHaveProperty(
        "textContent",
        "Too many requests. Wait 30 seconds and try again."
      );

      mode = "sign-in";
      fireEvent.click(
        within(dialog).getByRole("button", { name: /Spring Roast Template/u })
      );

      await expect(within(dialog).findByRole("alert")).resolves.toHaveProperty(
        "textContent",
        "You’ve been signed out. Sign in again, then try again."
      );
      expect(sessionSignals).toBeGreaterThan(0);
    } finally {
      unsubscribe?.();
    }
  });

  it("keeps LoadFailed mounted and hides filter while retrying a failed template picker query", async () => {
    let templateCalls = 0;
    const retryGate = Promise.withResolvers<undefined>();

    server.use(
      ...ready(),
      http.get(`${ORGANIZATION}/templates`, async () => {
        templateCalls += 1;

        if (templateCalls === 1) {
          return new HttpResponse(null, { status: 500 });
        }

        await retryGate.promise;

        return HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          templates: [
            {
              createdAt: "2026-11-26T09:00:00.000Z",
              format: "html",
              id: "tpl_01h455vb4pex5vsknk084sn02r",
              name: "Spring Roast Template",
              subject: "Spring Roast",
              updatedAt: "2026-11-26T09:00:00.000Z",
            },
          ],
          total: 1,
        });
      })
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await screen.findByLabelText("Subject");
    fireEvent.click(
      screen.getByRole("button", { name: "Start from template" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Start from template",
    });

    await expect(
      within(dialog).findByText("Templates didn’t load")
    ).resolves.toBeDefined();
    expect(within(dialog).queryByRole("searchbox")).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(within(dialog).getByText("Templates didn’t load")).toBeDefined();

    retryGate.resolve(undefined);

    await expect.poll(() => templateCalls).toBe(2);
    await expect(
      within(dialog).findByRole("button", { name: /Spring Roast Template/u })
    ).resolves.toBeDefined();
  });

  it("preselects segmentId on NewCampaignPage and reports missing segments", async () => {
    server.use(...ready({ recipients: 12, segments: [ACTIVE_WHOLESALE] }));

    renderWithOrganizations(
      <NewCampaignPage
        organization={organization}
        segmentId={SegmentIdSchema.make(ACTIVE_WHOLESALE.id)}
      />
    );

    await screen.findByText(`Starting with segment “${ACTIVE_WHOLESALE.name}”`);

    const saved = answerWith(
      {
        ...DRAFT,
        listIds: [],
        segmentIds: [ACTIVE_WHOLESALE.id],
      },
      201
    );

    server.use(http.post(CAMPAIGNS, saved.handler));

    type("Subject", "Wholesale update");
    type("Content", "<p>Hello wholesale</p>");
    submit("Save draft");

    const received = await saved.received;

    expect(received.segmentIds).toStrictEqual([ACTIVE_WHOLESALE.id]);
    expect(received.listIds).toStrictEqual([]);

    cleanup();

    renderWithOrganizations(
      <NewCampaignPage
        organization={organization}
        segmentId={SegmentIdSchema.make("seg_01h455vb4pex5vsknk084sn999")}
      />
    );

    await screen.findByText("Segment not found");
    expect(
      screen.getByRole("link", { name: "Go to Segments" }).getAttribute("href")
    ).toBe("/segments");
  });

  it("keeps CampaignForm mounted when a preselected segment is deleted mid-draft and still auto-defaults Sample-first", async () => {
    let currentSegments: readonly (typeof ACTIVE_WHOLESALE)[] = [
      ACTIVE_WHOLESALE,
    ];

    const feedbackConnection = {
      ...POSTMARK,
      defaultForCampaigns: true,
      webhookConfigured: true,
    };

    const newlyImportedList = {
      ...ROAST,
      lastImportedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
      lastSentAt: null,
    };

    const queryClient = createTestQueryClient();

    server.use(
      ...ready({
        connections: [feedbackConnection],
        lists: [newlyImportedList],
        recipients: 500,
        segments: [ACTIVE_WHOLESALE],
      })
    );
    server.use(
      http.get(`${ORGANIZATION}/segments`, () =>
        HttpResponse.json(currentSegments)
      )
    );

    renderWithOrganizations(
      <NewCampaignPage
        organization={organization}
        segmentId={SegmentIdSchema.make(ACTIVE_WHOLESALE.id)}
      />,
      { queryClient }
    );

    await screen.findByText(`Starting with segment “${ACTIVE_WHOLESALE.name}”`);
    type("Subject", "Unsaved segment draft");

    const sampleSwitch = screen.getByRole("switch", {
      name: "Sample-first sending",
    });

    expect(sampleSwitch.getAttribute("aria-checked")).toBe("false");

    await pickAudienceOption("Add list or segment", newlyImportedList);

    await waitFor(() =>
      expect(sampleSwitch.getAttribute("aria-checked")).toBe("true")
    );

    currentSegments = [];
    await queryClient.invalidateQueries({
      queryKey: ["organizations", organization.id, "audience", "segments"],
    });

    await waitFor(() =>
      expect(
        screen.queryByRole("button", {
          name: `Remove segment ${ACTIVE_WHOLESALE.name}`,
        })
      ).toBeNull()
    );

    expect(screen.getByDisplayValue("Unsaved segment draft")).toBeDefined();
    expect(screen.queryByText("Segment not found")).toBeNull();
  });

  it("saves draft changes and opens Send a test email on EditCampaignPage without leaving dirty state", async () => {
    const savedCampaign = {
      ...DRAFT,
      subject: "Updated before test",
    };

    const update = answerWith(savedCampaign, 200);

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.put(CAMPAIGN, update.handler),
      http.get(`${ORGANIZATION}/contacts`, () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      )
    );

    const router = renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    await screen.findByDisplayValue(DRAFT.subject);
    type("Subject", "Updated before test");
    fireEvent.click(screen.getByRole("button", { name: "Save & send test" }));

    await expect(update.received).resolves.toMatchObject({
      subject: "Updated before test",
    });

    await expect(
      screen.findByRole("dialog", { name: "Send a test email" })
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("link", { name: "Cancel" }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/campaigns/${DRAFT.id}`)
    );
    expect(
      screen.queryByRole("alertdialog", { name: "Leave without saving?" })
    ).toBeNull();
  });

  it("creates a draft and navigates to ?sendTest=1 on NewCampaignPage Save & send test", async () => {
    const create = answerWith(DRAFT, 201);

    server.use(...ready(), http.post(CAMPAIGNS, create.handler));

    const router = renderWithOrganizations(
      <NewCampaignPage organization={organization} />
    );

    await screen.findByLabelText("Subject");
    type("Subject", "Launch update");
    type("Content", "<p>Ready to test</p>");
    fireEvent.click(screen.getByRole("button", { name: "Save & send test" }));

    await expect(create.received).resolves.toMatchObject({
      html: "<p>Ready to test</p>",
      subject: "Launch update",
    });

    await waitFor(() =>
      expect(router.state.location.href).toBe(
        `/campaigns/${DRAFT.id}?sendTest=1`
      )
    );
    expect(
      screen.queryByRole("alertdialog", { name: "Leave without saving?" })
    ).toBeNull();
  });

  it("inserts merge tags into Subject and HTML content and warns on literal fallback placeholder", async () => {
    server.use(...ready());
    server.use(
      http.get(`${ORGANIZATION}/contact-fields`, () =>
        HttpResponse.json([
          {
            createdAt: "2026-12-04T10:00:00.000Z",
            id: "fld_01h455vb4pex5vsknk084sn02q",
            key: "first_name",
            name: "First name",
            type: "text",
          },
        ])
      )
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    const subjectInput =
      await screen.findByLabelText<HTMLInputElement>("Subject");

    fireEvent.click(
      screen.getByRole("button", { name: /Insert merge tag into subject/iu })
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "{{ first_name | default: 'fallback' }}",
      })
    );

    expect(subjectInput.value).toBe("{{ first_name | default: 'fallback' }}");
    expect(
      screen.getByText("Replace placeholder fallback text before sending")
    ).toBeDefined();

    type("Subject", "Hi {{ first_name | default: 'there' }}");
    expect(
      screen.queryByText("Replace placeholder fallback text before sending")
    ).toBeNull();

    const htmlInput = screen.getByLabelText<HTMLTextAreaElement>("Content");

    fireEvent.click(
      screen.getByRole("button", {
        name: /Insert merge tag into HTML content/iu,
      })
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "{{ email }}",
      })
    );

    expect(htmlInput.value).toBe("{{ email }}");
    fireEvent.change(htmlInput, {
      target: { value: '<p>Hi {{ first_name | default: "fallback" }}</p>' },
    });
    expect(
      screen.getByText(/HTML content still contains default: 'fallback'/u)
    ).toBeDefined();
  });

  it("preserves customized From name and From email independently when switching Provider connections", async () => {
    const ses = {
      ...POSTMARK,
      defaultForCampaigns: false,
      from: { email: "news@ses.example", name: "SES News" },
      id: "pcn_01h455vb4pex5vsknk084sn02r",
      name: "SES",
    };

    const postmarkDefault = {
      ...POSTMARK,
      defaultForCampaigns: true,
    };

    server.use(...ready({ connections: [postmarkDefault, ses] }));

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    const fromNameInput = await screen.findByLabelText<HTMLInputElement>(
      "From name (optional)"
    );

    const fromEmailInput =
      screen.getByLabelText<HTMLInputElement>("From email");

    expect({
      email: fromEmailInput.value,
      name: fromNameInput.value,
    }).toStrictEqual({
      email: "news@acme.example",
      name: "Acme News",
    });

    type("From name (optional)", "Weekly Digest");

    fireEvent.click(
      screen.getByRole("button", { name: /^Provider connection /u })
    );
    fireEvent.click(await screen.findByRole("option", { name: /SES/u }));

    expect({
      email: fromEmailInput.value,
      name: fromNameInput.value,
    }).toStrictEqual({
      email: "news@ses.example",
      name: "Weekly Digest",
    });

    type("From email", "custom@example.com");

    fireEvent.click(
      screen.getByRole("button", { name: /^Provider connection /u })
    );
    fireEvent.click(await screen.findByRole("option", { name: /Postmark/u }));

    expect({
      email: fromEmailInput.value,
      name: fromNameInput.value,
    }).toStrictEqual({
      email: "custom@example.com",
      name: "Weekly Digest",
    });
  });

  it("toggles between HTML and estimated Plain text in the Campaign preview frame", async () => {
    server.use(
      ...ready(),
      http.get(`${ORGANIZATION}/contacts`, () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      )
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    await screen.findByLabelText("Subject");
    type("Subject", "Spring issue");
    type("Content", "<h1>Hello world</h1><p>Fresh beans are in.</p>");

    fireEvent.click(screen.getByRole("tab", { name: "Preview" }));

    await expect(screen.findByText("Spring issue")).resolves.toBeDefined();
    expect(screen.getByRole("button", { name: "Desktop" })).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Plain text" }));

    await expect(
      screen.findByText(/Hello world\s+Fresh beans are in\./u)
    ).resolves.toBeDefined();
    expect(screen.queryByRole("button", { name: "Desktop" })).toBeNull();
  });

  it("focuses the first invalid field when Save & send test is submitted through submitForm", async () => {
    server.use(...ready());

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    const subjectInput = await screen.findByLabelText("Subject");
    fireEvent.click(screen.getByRole("button", { name: "Save & send test" }));

    await expect(screen.findByText("Enter a subject.")).resolves.toBeDefined();
    expect(document.activeElement).toBe(subjectInput);
  });

  it("keeps Save draft as the default form submit button instead of Save & send test", async () => {
    const create = answerWith(DRAFT, 201);

    server.use(...ready(), http.post(CAMPAIGNS, create.handler));

    const router = renderWithOrganizations(
      <NewCampaignPage organization={organization} />
    );

    const subjectInput = await screen.findByLabelText("Subject");

    const saveAndTestButton = screen.getByRole("button", {
      name: "Save & send test",
    });

    const saveDraftButton = screen.getByRole("button", { name: "Save draft" });

    expect(saveAndTestButton.getAttribute("type")).toBe("button");
    expect(saveDraftButton.getAttribute("type")).toBe("submit");

    writeTheEmail();
    const form = subjectInput.closest("form");

    if (form === null) {
      throw new Error("Expected subject input to be inside a form");
    }

    fireEvent.submit(form);

    await expect(create.received).resolves.toMatchObject({
      subject: "December roast: Ethiopia Guji Hambela",
    });
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/campaigns/${DRAFT.id}`)
    );
  });

  it("coerces sampleFirst to false on load for drafts whose connection lacks feedback tracking", async () => {
    server.use(
      ...ready({
        connections: [{ ...POSTMARK, webhookConfigured: false }],
      }),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...DRAFT,
          sampleFirst: true,
        })
      )
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    const toggle = await screen.findByRole("switch", {
      name: "Sample-first sending",
    });

    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });

  it("marks cached campaign queries stale on unmount when saving encounters CampaignNotFound", async () => {
    const queryClient = createTestQueryClient();

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.put(CAMPAIGN, () =>
        HttpResponse.json({ _tag: "CampaignNotFound" }, { status: 404 })
      )
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />,
      { queryClient }
    );

    await screen.findByDisplayValue(DRAFT.subject);
    type("Subject", "Updated subject");
    submit("Save changes");

    await expect(
      screen.findByText("This campaign was deleted, so it can’t be saved.")
    ).resolves.toBeDefined();

    cleanup();

    expect(
      queryClient.getQueryState([
        "organizations",
        organization.id,
        "campaigns",
        "one",
        DRAFT.id,
      ])?.isInvalidated
    ).toBeTruthy();
  });

  it("reconciles clean draft edits with background refetches without overwriting dirty edits", async () => {
    const queryClient = createTestQueryClient();
    let currentCampaign: DraftFixture = DRAFT;

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(currentCampaign))
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />,
      { queryClient }
    );

    await screen.findByDisplayValue(DRAFT.subject);

    currentCampaign = {
      ...DRAFT,
      subject: "Externally updated draft subject",
    };

    await queryClient.invalidateQueries({
      queryKey: [
        "organizations",
        organization.id,
        "campaigns",
        "one",
        DRAFT.id,
      ],
    });

    await expect(
      screen.findByDisplayValue("Externally updated draft subject")
    ).resolves.toBeDefined();

    type("Subject", "Local unsaved subject");

    currentCampaign = {
      ...DRAFT,
      subject: "Another external subject",
    };

    await queryClient.invalidateQueries({
      queryKey: [
        "organizations",
        organization.id,
        "campaigns",
        "one",
        DRAFT.id,
      ],
    });

    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>("Subject").value).toBe(
        "Local unsaved subject"
      );
    });
  });

  it("keeps a dirty draft mounted when background refetches return non-draft or null", async () => {
    const queryClient = createTestQueryClient();

    const key = [
      "organizations",
      organization.id,
      "campaigns",
      "one",
      DRAFT.id,
    ];

    let response:
      | { readonly kind: "draft" }
      | { readonly kind: "scheduled" }
      | { readonly kind: "missing" } = { kind: "draft" };

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => {
        if (response.kind === "missing") {
          return HttpResponse.json(
            { _tag: "CampaignNotFound" },
            { status: 404 }
          );
        }

        return HttpResponse.json(
          response.kind === "scheduled" ? SCHEDULED : DRAFT
        );
      })
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />,
      { queryClient }
    );

    await screen.findByDisplayValue(DRAFT.subject);

    type("Subject", "Unsaved draft subject");

    response = { kind: "scheduled" };
    await queryClient.invalidateQueries({ queryKey: key });
    await waitFor(() => {
      expect(
        queryClient.getQueryData<{ readonly status: string }>(key)?.status
      ).toBe("scheduled");
    });

    expect({
      scheduledHeading: screen.queryByRole("heading", {
        name: "This campaign is scheduled",
      }),
      subject: screen.getByLabelText<HTMLInputElement>("Subject").value,
    }).toStrictEqual({
      scheduledHeading: null,
      subject: "Unsaved draft subject",
    });

    response = { kind: "missing" };
    await queryClient.invalidateQueries({ queryKey: key });
    await waitFor(() => {
      expect(queryClient.getQueryData(key)).toBeNull();
    });

    expect({
      missingHeading: screen.queryByRole("heading", {
        name: "This campaign isn’t here",
      }),
      subject: screen.getByLabelText<HTMLInputElement>("Subject").value,
    }).toStrictEqual({
      missingHeading: null,
      subject: "Unsaved draft subject",
    });
  });

  it("transitions a clean draft when background refetches return non-draft or null", async () => {
    const queryClient = createTestQueryClient();

    const key = [
      "organizations",
      organization.id,
      "campaigns",
      "one",
      DRAFT.id,
    ];

    let response:
      | { readonly kind: "draft" }
      | { readonly kind: "scheduled" }
      | { readonly kind: "missing" } = { kind: "draft" };

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => {
        if (response.kind === "missing") {
          return HttpResponse.json(
            { _tag: "CampaignNotFound" },
            { status: 404 }
          );
        }

        return HttpResponse.json(
          response.kind === "scheduled" ? SCHEDULED : DRAFT
        );
      })
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />,
      { queryClient }
    );

    await screen.findByDisplayValue(DRAFT.subject);

    response = { kind: "scheduled" };
    await queryClient.invalidateQueries({ queryKey: key });
    await expect(
      screen.findByRole("heading", { name: "This campaign is scheduled" })
    ).resolves.toBeDefined();

    response = { kind: "missing" };
    await queryClient.invalidateQueries({ queryKey: key });
    await expect(
      screen.findByRole("heading", { name: "This campaign isn’t here" })
    ).resolves.toBeDefined();
  });
});
