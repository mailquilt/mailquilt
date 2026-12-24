import { LinkProvider, Sidebar, Toasty } from "@cloudflare/kumo";
import { CampaignIdSchema, Organization } from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { RouterLink } from "../layout/router-link.tsx";
import { AccountContext } from "../layout/session-gates.tsx";
import { useOrganizations } from "../organizations/organizations.tsx";
import {
  ACME,
  BOLT,
  renderWithOrganizations,
  TestOrganizationsProvider,
} from "../organizations/test-organizations.tsx";
import { Route as CampaignsRoute } from "../routes/_app/campaigns/index.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { readCampaignSearch } from "./campaign-search.ts";
import type { CampaignSearch } from "./campaign-search.ts";
import { campaignKey } from "./campaigns-api.ts";
import { CampaignsPage } from "./campaigns-page.tsx";
import {
  CAMPAIGNS,
  DRAFT,
  OFFERS,
  ready,
  ROAST,
  SENT,
} from "./test-campaigns.ts";

const SwitchToBolt = () => {
  const { switchTo } = useOrganizations();

  return (
    <button onClick={() => switchTo(BOLT.id)} type="button">
      Switch to Bolt
    </button>
  );
};

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const OLDER = "cmp_01h455vb4pex5vsknk084sn02p";

const NOVEMBER = {
  ...SENT,
  id: "cmp_01h455vb4pex5vsknk084sn02r",
  listIds: [ROAST.id, OFFERS.id],
  subject: "November roast: Colombia Huila",
};

const page = (
  campaigns: readonly object[],
  extra: Partial<{ next: string | null; total: number }> = {}
) => ({
  campaigns,
  next: null,
  previous: null,
  start: 0,
  total: campaigns.length,
  ...extra,
});

const withCampaigns = (answer: ReturnType<typeof page>) =>
  http.get(CAMPAIGNS, () => HttpResponse.json(answer));

const renderPage = (onSearch: (search: CampaignSearch) => void = () => {}) =>
  renderWithOrganizations(
    <CampaignsPage
      onSearch={onSearch}
      organization={organization}
      search={{}}
    />
  );

const PagingCampaigns = () => {
  const [search, setSearch] = useState<CampaignSearch>({});

  return (
    <CampaignsPage
      onSearch={setSearch}
      organization={organization}
      search={search}
    />
  );
};

describe("campaigns page", () => {
  it("leads to a first campaign through the one connection", async () => {
    server.use(...ready(), withCampaigns(page([])));
    renderPage();

    await expect(
      screen.findByRole("heading", { name: "No campaigns yet" })
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        "Pick a template or paste HTML, choose a list, and send it through Postmark."
      )
    ).toBeDefined();
    expect(
      screen.getByRole("link", { name: "New campaign" }).getAttribute("href")
    ).toBe("/campaigns/new");
  });

  it("says what's missing before a first campaign, and where to get it", async () => {
    server.use(
      ...ready({ connections: [], lists: [] }),
      withCampaigns(page([]))
    );
    renderPage();

    await expect(
      screen.findByRole("heading", {
        name: "Make a list first",
      })
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "Go to Lists" }).getAttribute("href")
    ).toBe("/lists");
    expect(screen.queryByRole("link", { name: "New campaign" })).toBeNull();
  });

  it("lets you write a first draft without a provider when a list exists", async () => {
    server.use(
      ...ready({ connections: [], lists: [ROAST] }),
      withCampaigns(page([]))
    );
    renderPage();

    await expect(
      screen.findByRole("heading", { name: "No campaigns yet" })
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        "Pick a template or paste HTML, choose a list, and save a draft now. You can connect a provider before sending."
      )
    ).toBeDefined();
    expect(
      screen.getByRole("link", { name: "New campaign" }).getAttribute("href")
    ).toBe("/campaigns/new");
  });

  it("lists each campaign's status, lists and how many it was sent to", async () => {
    server.use(
      ...ready({ lists: [ROAST, OFFERS] }),
      withCampaigns(page([DRAFT, NOVEMBER], { next: OLDER, total: 51 }))
    );
    renderPage();

    const draft = await screen.findByRole("row", { name: /December roast/u });
    const sent = screen.getByRole("row", { name: /November roast/u });

    expect(
      within(draft).getByRole("link", { name: DRAFT.subject })
    ).toHaveProperty("pathname", `/campaigns/${DRAFT.id}`);
    expect(draft.textContent).toContain("DraftRoast of the month");
    expect(within(sent).getByText("Sent")).toBeDefined();
    expect(within(sent).getByText("2")).toBeDefined();
    expect(sent.textContent).toMatch(
      new RegExp(
        `${ROAST.name}\\+1, ${OFFERS.name}.*${ROAST.name} and 1 more, sent`,
        "u"
      )
    );
  });

  it("says when a scheduled campaign goes, on your clock, and when a draft missed its time", async () => {
    vi.stubEnv("TZ", "Europe/London");
    vi.useFakeTimers({
      now: new Date("2026-11-27T10:20:00.000Z"),
      shouldAdvanceTime: true,
    });

    const nineInNewYork = {
      at: "2026-11-30T14:00:00.000Z",
      missed: null,
      timeZone: "America/New_York",
    };

    try {
      server.use(
        ...ready(),
        withCampaigns(
          page([
            { ...DRAFT, schedule: nineInNewYork, status: "scheduled" },
            {
              ...DRAFT,
              id: OLDER,
              schedule: { ...nineInNewYork, missed: "no-subscribed-contacts" },
              subject: "Wholesale price list",
            },
          ])
        )
      );
      renderPage();

      const scheduled = await screen.findByRole("row", {
        name: /December roast/u,
      });

      const missed = screen.getByRole("row", { name: /Wholesale price list/u });

      expect(within(scheduled).getByText("Scheduled")).toBeDefined();
      expect(within(scheduled).getByText("Goes Nov 30, 14:00")).toBeDefined();
      expect(within(missed).getByText("Draft")).toBeDefined();
      expect(within(missed).getByText("Missed Nov 30")).toBeDefined();
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it("shows Preparing status and prepared count for a preparing campaign without offering Delete draft", async () => {
    server.use(
      ...ready(),
      withCampaigns(
        page([
          {
            ...DRAFT,
            recipients: { failed: 0, sent: 0, total: 40_000 },
            sendingStartedAt: "2026-11-28T09:59:00.000Z",
            status: "preparing",
            subject: "Big Q4 Launch",
          },
        ])
      )
    );
    renderPage();

    const row = await screen.findByRole("row", { name: /Big Q4 Launch/u });

    expect(within(row).getByText("Preparing")).toBeDefined();
    expect(within(row).getAllByText(/40,000/u).length).toBeGreaterThan(0);
    expect(within(row).getAllByText(/prepared/u).length).toBeGreaterThan(0);

    fireEvent.click(
      within(row).getByRole("button", { name: "More for Big Q4 Launch" })
    );
    await screen.findByRole("menuitem", { name: "Duplicate" });
    expect(screen.queryByRole("menuitem", { name: "Delete draft" })).toBeNull();
  });

  it("counts every campaign and pages on to the older ones", async () => {
    const searches: CampaignSearch[] = [];

    server.use(
      ...ready(),
      withCampaigns(page([DRAFT, NOVEMBER], { next: OLDER, total: 51 }))
    );
    renderPage((search) => searches.push(search));

    await expect(screen.findByText("1–2 of 51")).resolves.toBeDefined();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Campaigns,  51"
    );

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));

    expect(searches).toStrictEqual([{ after: OLDER }]);
  });

  it("offers Try again when the campaigns didn't load", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGNS, () => new HttpResponse(null, { status: 503 }))
    );
    renderPage();

    await expect(
      screen.findByRole("heading", { name: "Your campaigns didn’t load" })
    ).resolves.toBeDefined();
    expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
  });

  it("does not request the new Organization's campaigns with the previous Organization's cursor", async () => {
    const CampaignsComponent = CampaignsRoute.options.component;

    if (CampaignsComponent === undefined) {
      throw new Error("Expected Campaigns route component");
    }

    const requests: { organizationId: string; search: string }[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME, BOLT])),
      ...ready(),
      http.get(
        "*/api/organizations/:organizationId/campaigns",
        ({ params, request }) => {
          const url = new URL(request.url);

          requests.push({
            organizationId: String(params.organizationId),
            search: url.search,
          });

          return HttpResponse.json(page([DRAFT]));
        }
      )
    );

    const root = createRootRoute({
      component: () => (
        <LinkProvider component={RouterLink}>
          <Toasty>
            <AccountContext
              value={{
                email: "ada@example.com",
                id: "u1",
                instanceAdmin: false,
                name: "Ada",
              }}
            >
              <TestOrganizationsProvider>
                <SwitchToBolt />
                <Outlet />
              </TestOrganizationsProvider>
            </AccountContext>
          </Toasty>
        </LinkProvider>
      ),
    });

    const appRoute = createRoute({
      component: Outlet,
      getParentRoute: () => root,
      id: "/_app",
    });

    const campaignsRoute = createRoute({
      component: CampaignsComponent,
      getParentRoute: () => appRoute,
      path: "/campaigns/",
      validateSearch: readCampaignSearch,
    });

    const router = createRouter({
      history: createMemoryHistory({
        initialEntries: [`/campaigns?after=${OLDER}`],
      }),
      routeTree: root.addChildren([appRoute.addChildren([campaignsRoute])]),
    });

    const queryClient = createTestQueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );

    await expect(screen.findByText(DRAFT.subject)).resolves.toBeDefined();

    expect(
      requests.some(
        (request) =>
          request.organizationId === ACME.id &&
          request.search.includes(`after=${OLDER}`)
      )
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Switch to Bolt" }));

    await expect
      .poll(() =>
        requests.some((request) => request.organizationId === BOLT.id)
      )
      .toBeTruthy();

    const boltRequests = requests.filter(
      (request) => request.organizationId === BOLT.id
    );

    expect(boltRequests).not.toHaveLength(0);

    for (const request of boltRequests) {
      expect(request.search).toBe("");
    }

    const boltCampaignQueries = queryClient
      .getQueryCache()
      .findAll({ queryKey: ["organizations", BOLT.id, "campaigns", "pages"] });

    expect(boltCampaignQueries).not.toHaveLength(0);

    for (const query of boltCampaignQueries) {
      expect(query.queryKey).toStrictEqual([
        "organizations",
        BOLT.id,
        "campaigns",
        "pages",
        {},
      ]);
    }

    localStorage.clear();
    sessionStorage.clear();
  });

  it("keeps LoadFailed mounted and focused without flashing stale rows when retrying a failed next page", async () => {
    let pageTwoCalls = 0;
    const releaseRetry = Effect.runSync(Deferred.make<undefined>());

    server.use(
      ...ready(),
      http.get(CAMPAIGNS, async ({ request }) => {
        const after = new URL(request.url).searchParams.get("after");

        if (after === null) {
          return HttpResponse.json(page([DRAFT], { next: OLDER, total: 51 }));
        }

        pageTwoCalls += 1;

        if (pageTwoCalls === 1) {
          return new HttpResponse(null, { status: 503 });
        }

        await Effect.runPromise(Deferred.await(releaseRetry));

        return HttpResponse.json({
          campaigns: [NOVEMBER],
          next: null,
          previous: NOVEMBER.id,
          start: 1,
          total: 51,
        });
      })
    );

    renderWithOrganizations(<PagingCampaigns />);

    await expect(screen.findByText(DRAFT.subject)).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));

    const retry = await screen.findByRole("button", { name: "Try again" });

    expect(screen.queryByText(DRAFT.subject)).toBeNull();

    retry.focus();
    fireEvent.click(retry);

    await expect
      .poll(() => ({
        active: document.activeElement === retry,
        busy: retry.getAttribute("aria-busy"),
        heading: screen.getByRole("heading", { level: 1 }).textContent,
        label: retry.textContent,
        staleRow: screen.queryByText(DRAFT.subject),
      }))
      .toStrictEqual({
        active: true,
        busy: "true",
        heading: "Campaigns",
        label: "Trying again…",
        staleRow: null,
      });

    Effect.runSync(Deferred.succeed(releaseRetry, undefined));

    await expect(screen.findByText(NOVEMBER.subject)).resolves.toBeDefined();
  });

  it("duplicates a campaign from its row menu and navigates directly to the new draft editor", async () => {
    const COPY_ID = "cmp_01h455vb4pex5vsknk084sn02z";
    const duplicatedIds: string[] = [];

    const copy = {
      ...DRAFT,
      id: COPY_ID,
      subject: `${NOVEMBER.subject} (copy)`,
    };

    server.use(
      ...ready({ lists: [ROAST, OFFERS] }),
      withCampaigns(page([DRAFT, NOVEMBER])),
      http.post(`${CAMPAIGNS}/:campaignId/duplicate`, ({ params }) => {
        duplicatedIds.push(String(params.campaignId));

        return HttpResponse.json(copy, { status: 201 });
      })
    );

    const router = renderPage();

    const trigger = await screen.findByRole("button", {
      name: `More for ${NOVEMBER.subject}`,
    });

    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }));

    await expect
      .poll(() => router.state.location.pathname)
      .toBe(`/campaigns/${COPY_ID}/edit`);

    expect(duplicatedIds).toStrictEqual([NOVEMBER.id]);

    const notifications = within(
      screen.getByRole("region", { name: "Notifications" })
    );

    await expect(
      notifications.findByText("Campaign duplicated")
    ).resolves.toBeDefined();
  });

  it("shows a problem toast and stays on the list when duplicating from a row fails", async () => {
    server.use(
      ...ready(),
      withCampaigns(page([DRAFT])),
      http.post(
        `${CAMPAIGNS}/:campaignId/duplicate`,
        () => new HttpResponse(null, { status: 503 })
      )
    );

    const router = renderPage();

    const trigger = await screen.findByRole("button", {
      name: `More for ${DRAFT.subject}`,
    });

    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }));

    const notifications = within(
      screen.getByRole("region", { name: "Notifications" })
    );

    await expect(
      notifications.findByText("Couldn’t duplicate campaign")
    ).resolves.toBeDefined();
    expect(router.state.location.pathname).toBe("/");
  });

  it("shows Delete draft only on draft row menus, confirms via AlertDialog, deletes in-place with a toast, and focuses #main", async () => {
    let deletedIds: string[] = [];
    let campaignsList = [DRAFT, NOVEMBER];

    server.use(
      ...ready({ lists: [ROAST, OFFERS] }),
      http.get(CAMPAIGNS, () => HttpResponse.json(page(campaignsList))),
      http.delete(`${CAMPAIGNS}/:campaignId`, ({ params }) => {
        const id = String(params.campaignId);
        deletedIds = [...deletedIds, id];
        campaignsList = campaignsList.filter((item) => item.id !== id);

        return new HttpResponse(null, { status: 204 });
      })
    );

    renderWithOrganizations(
      <Sidebar.Provider>
        <main id="main" tabIndex={-1}>
          <CampaignsPage
            onSearch={() => {}}
            organization={organization}
            search={{}}
          />
        </main>
      </Sidebar.Provider>
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: `More for ${NOVEMBER.subject}`,
      })
    );
    await screen.findByRole("menuitem", { name: "Duplicate" });
    expect(screen.queryByRole("menuitem", { name: "Delete draft" })).toBeNull();

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });

    const draftMenuTrigger = screen.getByRole("button", {
      name: `More for ${DRAFT.subject}`,
    });

    fireEvent.click(draftMenuTrigger);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete draft" })
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: `Delete “${DRAFT.subject}”?`,
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete draft" })
    );

    await waitFor(() => expect(deletedIds).toStrictEqual([DRAFT.id]));
    await expect(
      screen.findByText(`Deleted draft “${DRAFT.subject}”`)
    ).resolves.toBeDefined();
    await waitFor(() =>
      expect(screen.queryByRole("row", { name: /December roast/u })).toBeNull()
    );
    expect(screen.getByRole("row", { name: /November roast/u })).toBeDefined();
    await expect
      .poll(() => document.activeElement)
      .toBe(document.querySelector("#main"));
  });

  it("restores focus to the row menu trigger when dismissing Delete draft with Keep draft", async () => {
    server.use(...ready(), withCampaigns(page([DRAFT])));
    renderPage();

    const trigger = await screen.findByRole("button", {
      name: `More for ${DRAFT.subject}`,
    });

    fireEvent.click(trigger);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete draft" })
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: `Delete “${DRAFT.subject}”?`,
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Keep draft" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await expect.poll(() => document.activeElement).toBe(trigger);
  });

  it("keeps the Delete draft dialog open with an error banner and invalidates stale cache on CampaignNotDraft", async () => {
    let listRequests = 0;

    server.use(
      ...ready(),
      http.get(CAMPAIGNS, () => {
        listRequests += 1;

        return HttpResponse.json(page([DRAFT]));
      }),
      http.delete(`${CAMPAIGNS}/:campaignId`, () =>
        HttpResponse.json({ _tag: "CampaignNotDraft" }, { status: 409 })
      )
    );

    const queryClient = createTestQueryClient();

    const detailKey = campaignKey(
      organization.id,
      CampaignIdSchema.make(DRAFT.id)
    );

    queryClient.setQueryData(detailKey, DRAFT);

    renderWithOrganizations(
      <CampaignsPage
        onSearch={() => {}}
        organization={organization}
        search={{}}
      />,
      { queryClient }
    );

    fireEvent.click(
      await screen.findByRole("button", { name: `More for ${DRAFT.subject}` })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete draft" })
    );

    const initialListRequests = listRequests;

    const dialog = await screen.findByRole("alertdialog", {
      name: `Delete “${DRAFT.subject}”?`,
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete draft" })
    );

    await expect(within(dialog).findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "This campaign was scheduled or has started sending, so it can’t be deleted now."
    );
    await waitFor(() =>
      expect(listRequests).toBeGreaterThan(initialListRequests)
    );
    expect({
      detailInvalidated: queryClient.getQueryState(detailKey)?.isInvalidated,
      dialogStillOpen: screen.queryByRole("alertdialog") !== null,
    }).toStrictEqual({
      detailInvalidated: true,
      dialogStillOpen: true,
    });
  });
});
