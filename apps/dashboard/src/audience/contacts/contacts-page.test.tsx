import { LinkProvider, Toasty } from "@cloudflare/kumo";
import { ListIdSchema, Organization } from "@repo/domain";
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
  waitFor,
  within,
} from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { delay, http, HttpResponse } from "msw";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { RouterLink } from "../../layout/router-link.tsx";
import { AccountContext } from "../../layout/session-gates.tsx";
import { useOrganizations } from "../../organizations/organizations.tsx";
import {
  ACME,
  BOLT,
  renderWithOrganizations,
  TestOrganizationsProvider,
} from "../../organizations/test-organizations.tsx";
import { Route as ContactsRoute } from "../../routes/_app/contacts/index.tsx";
import { createTestQueryClient } from "../../test-query-client.ts";
import { server } from "../../test-setup.ts";
import { WRAP_POINT } from "../format.ts";
import { consistentSearch, decodeContactSearch } from "./contact-search.ts";
import type { ContactSearch } from "./contact-search.ts";
import { ContactsPage } from "./contacts-page.tsx";

const SwitchToBolt = () => {
  const { switchTo } = useOrganizations();

  return (
    <button onClick={() => switchTo(BOLT.id)} type="button">
      Switch to Bolt
    </button>
  );
};

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const NEWS = {
  confirmationEmail: {
    body: "Confirm that you want to receive emails from this list. If you didn’t ask to join, you can ignore this email.",
    buttonLabel: "Confirm subscription",
    providerConnectionId: null,
    subject: "Confirm your subscription",
  },
  createdAt: "2026-11-02T09:00:00.000Z",
  doubleOptIn: false,
  id: "lst_01h455vb4pex5vsknk084sn02q",
  lastImportedAt: null,
  lastSentAt: null,
  name: "Weekly news",
  signupFormUrl: null,
  subscriptions: { pending: 1, subscribed: 1, unsubscribed: 1 },
};

const UPDATES = {
  ...NEWS,
  doubleOptIn: true,
  id: "lst_01h455vb4pex5vsknk084sn02r",
  name: "Product updates",
};

const subscribed = (listId: string, status: string) => ({
  consentSource: status === "pending" ? null : "member",
  consentedAt: status === "pending" ? null : "2026-11-20T09:00:00.000Z",
  createdAt: "2026-11-20T09:00:00.000Z",
  listId,
  listName: listId === UPDATES.id ? UPDATES.name : NEWS.name,
  status,
  updatedAt: "2026-11-20T09:00:00.000Z",
});

const NO_ENGAGEMENT = {
  bounced: 0,
  clicked: 0,
  complained: 0,
  lastClickedAt: null,
  lastOpenedAt: null,
  lastSentAt: null,
  opened: 0,
  sent: 0,
  unsubscribed: 0,
};

const ADA = {
  createdAt: "2026-11-21T09:00:00.000Z",
  email: "ada@example.com",
  engagement: NO_ENGAGEMENT,
  addressFlags: [],
  addressVerificationStatus: null,
  addressVerifiedAt: null,
  fields: {},
  id: "cnt_01h455vb4pex5vsknk084sn02q",
  optedOutAt: null,
  subscriptions: [subscribed(NEWS.id, "subscribed")],
  suppression: null,
  tags: [],
};

const ALAN = {
  createdAt: "2026-11-20T09:00:00.000Z",
  email: "alan@example.com",
  engagement: NO_ENGAGEMENT,
  addressFlags: [],
  addressVerificationStatus: null,
  addressVerifiedAt: null,
  fields: {},
  id: "cnt_01h455vb4pex5vsknk084sn02p",
  optedOutAt: null,
  subscriptions: [subscribed(NEWS.id, "unsubscribed")],
  suppression: null,
  tags: [],
};

const page = (
  contacts: readonly object[],
  extra: Partial<{
    total: number;
    next: string | null;
    previous: string | null;
    start: number;
  }> = {}
) => ({
  contacts,
  next: null,
  previous: null,
  start: 0,
  total: contacts.length,
  ...extra,
});

const audience = ({
  contacts = page([ADA, ALAN]),
  lists = [NEWS],
}: {
  contacts?: object;
  lists?: readonly object[];
} = {}) => [
  http.get("*/api/organizations", () => HttpResponse.json([ACME])),
  http.get("*/api/organizations/:organizationId/lists", () =>
    HttpResponse.json(lists)
  ),
  http.get("*/api/organizations/:organizationId/tags", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/contact-fields", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/contacts", () =>
    HttpResponse.json(contacts)
  ),
];

const renderPage = (search: ContactSearch = {}) => {
  const onSearch = vi.fn<(next: ContactSearch) => void>();

  renderWithOrganizations(
    <ContactsPage
      onSearch={onSearch}
      organization={organization}
      search={search}
    />
  );

  return onSearch;
};

const NavigatedContacts = ({
  back,
  start,
}: {
  back: ContactSearch;
  start: ContactSearch;
}) => {
  const [search, setSearch] = useState<ContactSearch>(start);

  return (
    <>
      <button onClick={() => setSearch(back)} type="button">
        Go back
      </button>
      <ContactsPage
        onSearch={(next) => setSearch(consistentSearch(next))}
        organization={organization}
        search={search}
      />
    </>
  );
};

const goBack = () => fireEvent.click(screen.getByText("Go back"));

const PagingContacts = () => {
  const [search, setSearch] = useState<ContactSearch>({});

  return (
    <ContactsPage
      onSearch={(next) => setSearch(consistentSearch(next))}
      organization={organization}
      search={search}
    />
  );
};

describe("contacts page", () => {
  it("shows every contact with the lists they're on and their status on each", async () => {
    server.use(...audience());

    renderPage();

    const table = await screen.findByRole("table", { name: "Contacts" });

    expect(
      within(table).getByRole("row", { name: /ada@example\.com/u }).textContent
    ).toContain("Weekly news, subscribed");
    expect(
      within(table).getByRole("row", { name: /alan@example\.com/u }).textContent
    ).toContain("Weekly news, unsubscribed");
    expect(screen.getByText("1–2 of 2")).toBeTruthy();
  });

  it("asks for one list's contacts and shows their status on it", async () => {
    let asked: URLSearchParams | undefined;
    server.use(
      http.get(
        "*/api/organizations/:organizationId/contacts",
        ({ request }) => {
          const params = new URL(request.url).searchParams;

          if (params.has("listId")) {
            asked = params;
          }

          return HttpResponse.json(page([ALAN]));
        }
      ),
      ...audience()
    );

    renderPage({ listId: ListIdSchema.make(NEWS.id), status: "unsubscribed" });

    const table = await screen.findByRole("table", {
      name: "Contacts on Weekly news",
    });

    expect(asked?.get("listId")).toBe(NEWS.id);
    expect(asked?.has("list")).toBeFalsy();
    expect(asked?.get("status")).toBe("unsubscribed");
    expect(
      within(table).getByRole("columnheader", { name: "Status" })
    ).toBeTruthy();
    expect(within(table).getByText("Unsubscribed")).toBeTruthy();
  });

  it("asks for the next page after the last contact shown", async () => {
    server.use(
      ...audience({ contacts: page([ADA], { next: ADA.id, total: 51 }) })
    );

    const onSearch = renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Next page" }));

    expect(onSearch).toHaveBeenCalledWith({ after: ADA.id });
  });

  it("asks for the page before the first contact shown", async () => {
    server.use(
      ...audience({ contacts: page([ADA], { previous: ADA.id, total: 51 }) })
    );

    const onSearch = renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "Previous page" })
    );

    expect(onSearch).toHaveBeenCalledWith({ before: ADA.id });
  });

  it("ignores the pager, and keeps it focusable, until the asked-for page arrives", async () => {
    let pagesAsked = 0;
    server.use(
      http.get(
        "*/api/organizations/:organizationId/contacts",
        async ({ request }) => {
          const params = new URL(request.url).searchParams;

          if (params.has("after") || params.has("before")) {
            pagesAsked += 1;
            await delay("infinite");
          }

          return HttpResponse.json(
            page([ADA, ALAN], { next: ALAN.id, previous: ADA.id, total: 3 })
          );
        }
      ),
      ...audience()
    );

    renderWithOrganizations(<PagingContacts />);

    const next = await screen.findByRole("button", { name: "Next page" });

    fireEvent.click(next);

    await expect.poll(() => pagesAsked).toBe(1);
    expect(next.hasAttribute("disabled")).toBeFalsy();

    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    await delay(50);

    expect(pagesAsked).toBe(1);
  });

  it("keeps keyboard focus on the pager when the last page turns Next off", async () => {
    server.use(
      http.get("*/api/organizations/:organizationId/contacts", ({ request }) =>
        HttpResponse.json(
          new URL(request.url).searchParams.has("after")
            ? page([ALAN], { previous: ALAN.id, start: 50, total: 51 })
            : page([ADA], { next: ADA.id, total: 51 })
        )
      ),
      ...audience()
    );

    renderWithOrganizations(<PagingContacts />);

    const next = await screen.findByRole("button", { name: "Next page" });
    next.focus();
    fireEvent.click(next);

    await expect
      .poll(() => document.activeElement?.getAttribute("aria-label"))
      .toBe("Previous page");
  });

  it("starts a new contact on the list the table is filtered by", async () => {
    let created: unknown;
    server.use(
      http.post(
        "*/api/organizations/:organizationId/contacts",
        async ({ request }) => {
          created = await request.json();

          return HttpResponse.json(ADA, { status: 201 });
        }
      ),
      ...audience({ contacts: page([ADA]) })
    );

    renderPage({ listId: ListIdSchema.make(NEWS.id) });

    fireEvent.click(await screen.findByRole("button", { name: "Add contact" }));
    fireEvent.change(await screen.findByLabelText("Email address"), {
      target: { value: "grace@example.com" },
    });
    fireEvent.submit(
      screen.getByLabelText("Email address").closest("form") ?? document.body
    );

    await expect(
      screen.findByText("Added ada@example.com", {
        normalizer: (text) => text.replaceAll(WRAP_POINT, ""),
      })
    ).resolves.toBeTruthy();
    expect(created).toStrictEqual({
      email: "grace@example.com",
      listIds: [NEWS.id],
    });
  });

  it("says so when the list in the link isn't in the organization", async () => {
    server.use(
      http.get("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.json({ _tag: "ListNotFound" }, { status: 404 })
      ),
      ...audience()
    );

    const onSearch = renderPage({ listId: ListIdSchema.make(NEWS.id) });

    fireEvent.click(
      await screen.findByRole("button", { name: "Show all contacts" })
    );

    expect(screen.getByText("That list isn’t in Acme Newsletter")).toBeTruthy();
    expect(onSearch).toHaveBeenCalledWith({});
  });

  it("invites the first contact when the organization has none", async () => {
    server.use(...audience({ contacts: page([]) }));

    renderPage();

    await expect(screen.findByText("No contacts yet")).resolves.toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("offers one Add contact on a list with no one on it, in its empty state", async () => {
    server.use(...audience({ contacts: page([]) }));

    renderPage({ listId: ListIdSchema.make(NEWS.id) });

    await expect(
      screen.findByText("No one is on Weekly news yet")
    ).resolves.toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Add contact" })).toHaveLength(
      1
    );
  });

  it("shows a filtered-empty state with Clear filters when a search matches no contacts", async () => {
    server.use(...audience({ contacts: page([]) }));

    const onSearch = renderPage({ search: "nobody@example.com" });

    await expect(
      screen.findByRole("heading", { name: "No matching contacts" })
    ).resolves.toBeTruthy();
    expect(
      screen.getByText(
        "No contacts match your current search or custom field filter."
      )
    ).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByLabelText("Search contacts")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    expect(onSearch).toHaveBeenCalledWith({});
  });

  it("shows a status-filtered empty state and resets to everyone on the list", async () => {
    server.use(...audience({ contacts: page([]) }));

    const onSearch = renderPage({
      listId: ListIdSchema.make(NEWS.id),
      status: "pending",
    });

    await expect(
      screen.findByRole("heading", { name: "No pending contacts" })
    ).resolves.toBeTruthy();
    expect(
      screen.getByText("Nobody on Weekly news is pending right now.")
    ).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Show everyone on Weekly news" })
    );

    expect(onSearch).toHaveBeenCalledWith({ listId: NEWS.id });
  });

  it("doesn't offer Add contact beside contacts that didn't load", async () => {
    server.use(
      http.get("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.error()
      ),
      ...audience()
    );

    renderPage();

    await screen.findByRole("button", { name: "Try again" });

    expect(screen.queryByRole("button", { name: "Add contact" })).toBeNull();
  });

  it("keeps the list filter in place and shows the selection in its own bar", async () => {
    server.use(...audience());

    renderPage();

    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Select ada@example.com" })
    );

    const bar = screen.getByRole("region", { name: "Selected contacts" });

    expect(bar.textContent).toContain("1 selected on this page");
    expect(screen.getByRole("button", { name: /^List /u })).toBeTruthy();

    fireEvent.click(
      within(bar).getByRole("button", { name: "Clear selection" })
    );

    expect(document.activeElement).toBe(
      screen.getByRole("checkbox", {
        name: "Select every contact on this page",
      })
    );
    await expect
      .poll(() => screen.queryByRole("region", { name: "Selected contacts" }))
      .toBeNull();
  });

  it("leaves the count out of the title when the page didn't load", async () => {
    server.use(
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.error()
      ),
      ...audience()
    );

    renderPage();

    await screen.findByRole("button", { name: "Try again" });

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Contacts"
    );
  });

  it("counts everyone on the list in the title, whatever status is shown", async () => {
    server.use(...audience({ contacts: page([ADA]) }));

    renderPage({
      listId: ListIdSchema.make(NEWS.id),
      status: "subscribed",
    });

    const title = await screen.findByRole("heading", { level: 1 });

    await expect.poll(() => title.textContent).toContain("3 on this list");
  });

  it("doesn't bring Add to list back by itself after the page moves on while it was open", async () => {
    server.use(...audience());

    renderWithOrganizations(
      <NavigatedContacts
        back={{ listId: ListIdSchema.make(NEWS.id) }}
        start={{}}
      />
    );

    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Select ada@example.com" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Add to list" }));
    await screen.findByRole("dialog");

    goBack();
    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Select ada@example.com" })
    );

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the list filter in place while the next rows load", async () => {
    let answer = false;
    server.use(
      http.get(
        "*/api/organizations/:organizationId/contacts",
        async ({ request }) => {
          if (new URL(request.url).searchParams.has("listId")) {
            return HttpResponse.json(page([]));
          }

          await vi.waitUntil(() => answer, { timeout: 5000 });

          return HttpResponse.json(page([ADA]));
        }
      ),
      ...audience()
    );

    renderWithOrganizations(
      <NavigatedContacts
        back={{}}
        start={{ listId: ListIdSchema.make(NEWS.id) }}
      />
    );

    const filter = await screen.findByRole("button", { name: /^List /u });

    goBack();
    await delay(50);

    expect(filter.isConnected).toBeTruthy();

    answer = true;

    await expect(
      screen.findByRole("table", { name: "Contacts" })
    ).resolves.toBeTruthy();
    expect(filter.isConnected).toBeTruthy();
  });

  it("offers Try again when contacts don't load, and shows them once they do", async () => {
    let fail = true;
    server.use(
      http.get("*/api/organizations/:organizationId/contacts", () =>
        fail ? HttpResponse.error() : HttpResponse.json(page([ADA]))
      ),
      ...audience()
    );

    renderPage();

    const tryAgain = await screen.findByRole("button", { name: "Try again" });
    fail = false;
    fireEvent.click(tryAgain);

    await expect(
      screen.findByRole("table", { name: "Contacts" })
    ).resolves.toBeTruthy();
  });

  it("says on the field when the address is already a contact", async () => {
    server.use(
      http.post("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.json({ _tag: "ContactAlreadyExists" }, { status: 409 })
      ),
      ...audience()
    );

    renderPage();

    const [addContact] = await screen.findAllByRole("button", {
      name: "Add contact",
    });

    fireEvent.click(addContact ?? document.body);
    fireEvent.change(await screen.findByLabelText("Email address"), {
      target: { value: "ADA@example.com" },
    });
    fireEvent.submit(
      screen.getByLabelText("Email address").closest("form") ?? document.body
    );

    await expect(
      screen.findByText(
        "Acme Newsletter already has a contact with this address."
      )
    ).resolves.toBeTruthy();
  });

  it("doesn't put a duplicate error on an address typed after submitting", async () => {
    let edited = false;
    server.use(
      http.post("*/api/organizations/:organizationId/contacts", async () => {
        await vi.waitFor(() => {
          if (!edited) {
            throw new Error("The test hasn't edited the address yet");
          }
        });

        return HttpResponse.json(
          { _tag: "ContactAlreadyExists" },
          { status: 409 }
        );
      }),
      ...audience()
    );

    renderPage();

    const [addContact] = await screen.findAllByRole("button", {
      name: "Add contact",
    });

    fireEvent.click(addContact ?? document.body);
    const email = await screen.findByLabelText("Email address");

    const submit = within(await screen.findByRole("dialog")).getByRole(
      "button",
      { name: "Add contact" }
    );

    fireEvent.change(email, { target: { value: "ada@example.com" } });
    fireEvent.submit(email.closest("form") ?? document.body);

    await vi.waitFor(() =>
      expect(submit.hasAttribute("disabled")).toBeTruthy()
    );
    fireEvent.change(email, { target: { value: "grace@example.com" } });
    edited = true;

    await vi.waitFor(() => expect(submit.hasAttribute("disabled")).toBeFalsy());
    expect(
      screen.queryByText(
        "Acme Newsletter already has a contact with this address."
      )
    ).toBeNull();
  });

  it("adds the selected contacts to a list and says who stayed unsubscribed", async () => {
    let added: unknown;
    server.use(
      http.post(
        "*/api/organizations/:organizationId/lists/:listId/subscriptions",
        async ({ request }) => {
          added = await request.json();

          return HttpResponse.json({
            added: 0,
            alreadySubscribed: 1,
            leftPending: 0,
            leftUnsubscribed: 1,
          });
        }
      ),
      ...audience()
    );

    renderPage();

    fireEvent.click(
      await screen.findByRole("checkbox", {
        name: "Select every contact on this page",
      })
    );
    fireEvent.click(screen.getByRole("button", { name: "Add to list" }));
    fireEvent.click(
      await screen.findByRole("option", { name: /Weekly news/u })
    );
    fireEvent.submit(
      screen.getByRole("option", { name: /Weekly news/u }).closest("form") ??
        document.body
    );

    await expect(
      screen.findByText("Nobody new was added to Weekly news")
    ).resolves.toBeTruthy();
    expect(
      screen.getByText(
        "1 was already subscribed. 1 stays unsubscribed, as they chose."
      )
    ).toBeTruthy();
    expect(added).toStrictEqual({ contactIds: [ADA.id, ALAN.id] });
  });

  it("does not request the new Organization's contacts with the previous Organization's list filter or cursor", async () => {
    const ContactsComponent = ContactsRoute.options.component;

    if (ContactsComponent === undefined) {
      throw new Error("Expected Contacts route component");
    }

    const requests: { organizationId: string; search: string }[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME, BOLT])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get(
        "*/api/organizations/:organizationId/contacts",
        ({ params, request }) => {
          const url = new URL(request.url);

          requests.push({
            organizationId: String(params.organizationId),
            search: url.search,
          });

          return HttpResponse.json(page([ADA]));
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

    const contactsRoute = createRoute({
      component: ContactsComponent,
      getParentRoute: () => appRoute,
      path: "/contacts/",
      validateSearch: (search) => consistentSearch(decodeContactSearch(search)),
    });

    const router = createRouter({
      history: createMemoryHistory({
        initialEntries: [`/contacts?listId=${NEWS.id}&after=${ADA.id}`],
      }),
      routeTree: root.addChildren([appRoute.addChildren([contactsRoute])]),
    });

    const queryClient = createTestQueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );

    await expect(
      screen.findByRole("link", { name: ADA.email })
    ).resolves.toBeDefined();

    expect(
      requests.some(
        (request) =>
          request.organizationId === ACME.id &&
          request.search.includes(`listId=${NEWS.id}`) &&
          request.search.includes(`after=${ADA.id}`)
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

    const boltContactQueries = queryClient.getQueryCache().findAll({
      queryKey: ["organizations", BOLT.id, "audience", "contacts"],
    });

    expect(boltContactQueries).not.toHaveLength(0);

    for (const query of boltContactQueries) {
      expect(query.queryKey).toStrictEqual([
        "organizations",
        BOLT.id,
        "audience",
        "contacts",
        {},
      ]);
    }

    localStorage.clear();
    sessionStorage.clear();
  });

  it("explains double opt-in confirmation when adding a contact to a double opt-in list", async () => {
    server.use(
      http.post("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.json(
          {
            ...ADA,
            email: "grace@example.com",
            subscriptions: [subscribed(UPDATES.id, "pending")],
          },
          { status: 201 }
        )
      ),
      ...audience({ contacts: page([ADA]), lists: [UPDATES] })
    );

    renderPage({ listId: ListIdSchema.make(UPDATES.id) });

    fireEvent.click(await screen.findByRole("button", { name: "Add contact" }));

    const dialog = await screen.findByRole("dialog");

    expect(
      within(dialog).getByText(
        "Optional. Contacts added to double opt-in lists stay Pending until they click their confirmation link."
      )
    ).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText("Email address"), {
      target: { value: "grace@example.com" },
    });
    fireEvent.submit(
      within(dialog).getByLabelText("Email address").closest("form") ??
        document.body
    );

    await expect(
      screen.findByText("Sent a confirmation email for Product updates.")
    ).resolves.toBeTruthy();
  });

  it("distinguishes single and double opt-in lists when adding a contact to both", async () => {
    server.use(
      http.post("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.json(
          {
            ...ADA,
            email: "grace@example.com",
            subscriptions: [
              subscribed(NEWS.id, "subscribed"),
              subscribed(UPDATES.id, "pending"),
            ],
          },
          { status: 201 }
        )
      ),
      ...audience({ contacts: page([ADA]), lists: [NEWS, UPDATES] })
    );

    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Add contact" }));

    const dialog = await screen.findByRole("dialog");

    expect(
      within(dialog).getByText(
        "Optional. Single opt-in lists subscribe right away. Contacts added to double opt-in lists stay Pending until they click their confirmation link."
      )
    ).toBeTruthy();

    fireEvent.click(within(dialog).getByText("Weekly news"));

    expect(
      within(dialog).getByText(
        "Optional. They’ll get the campaigns sent to these lists."
      )
    ).toBeTruthy();

    fireEvent.click(within(dialog).getByText("Product updates"));

    expect(
      within(dialog).getByText(
        "Optional. Single opt-in lists subscribe right away. Contacts added to double opt-in lists stay Pending until they click their confirmation link."
      )
    ).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText("Email address"), {
      target: { value: "grace@example.com" },
    });
    fireEvent.submit(
      within(dialog).getByLabelText("Email address").closest("form") ??
        document.body
    );

    await expect(
      screen.findByText(
        "Subscribed to Weekly news. Sent a confirmation email for Product updates."
      )
    ).resolves.toBeTruthy();
  });

  it("explains double opt-in confirmation when adding contacts to a double opt-in list", async () => {
    server.use(
      http.post(
        "*/api/organizations/:organizationId/lists/:listId/subscriptions",
        () =>
          HttpResponse.json({
            added: 2,
            alreadySubscribed: 0,
            leftPending: 0,
            leftUnsubscribed: 0,
          })
      ),
      ...audience({ lists: [NEWS, UPDATES] })
    );

    renderPage();

    fireEvent.click(
      await screen.findByRole("checkbox", {
        name: "Select every contact on this page",
      })
    );
    fireEvent.click(screen.getByRole("button", { name: "Add to list" }));

    const dialog = await screen.findByRole("dialog");

    expect(
      within(dialog).getByText(
        "They’ll get the campaigns sent to the list you choose. Anyone who unsubscribed from it stays unsubscribed."
      )
    ).toBeTruthy();

    fireEvent.click(
      within(dialog).getByRole("option", { name: /Product updates/u })
    );

    expect(
      within(dialog).getByText(
        "Contacts added to double opt-in lists stay Pending until they click their confirmation link. Anyone who unsubscribed from it stays unsubscribed."
      )
    ).toBeTruthy();

    fireEvent.submit(
      within(dialog)
        .getByRole("option", { name: /Product updates/u })
        .closest("form") ?? document.body
    );

    await expect(
      screen.findByText("Added 2 contacts to Product updates")
    ).resolves.toBeTruthy();
    expect(
      screen.getByText("Sent confirmation emails for Product updates.")
    ).toBeTruthy();
  });

  it("keeps the row menu trigger connected when opening Edit contact and restores focus to it on close", async () => {
    const planField = {
      createdAt: "2026-11-01T09:00:00.000Z",
      id: "fld_01h455vb4pex5vsknk084sn02q",
      key: "plan",
      name: "Plan",
      type: "text",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([planField])
      ),
      http.get("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.json(page([ADA]))
      )
    );

    renderPage();

    const moreButton = await screen.findByRole("button", {
      name: "More for ada@example.com",
    });

    moreButton.focus();
    fireEvent.click(moreButton);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Edit contact" })
    );

    const dialog = await screen.findByRole("dialog");

    expect(moreButton.isConnected).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    await waitFor(() => {
      expect(document.activeElement).toBe(moreButton);
    });
  });

  it("offers Edit contact and Add to list in the Contacts row menu without unbuilt actions", async () => {
    let addedPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS, UPDATES])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.json(page([ADA]))
      ),
      http.post(
        "*/api/organizations/:organizationId/lists/:listId/subscriptions",
        async ({ request }) => {
          addedPayload = await request.json();

          return HttpResponse.json({
            added: 1,
            alreadySubscribed: 0,
            leftPending: 0,
            leftUnsubscribed: 0,
          });
        }
      )
    );

    renderPage();

    const moreButton = await screen.findByRole("button", {
      name: "More for ada@example.com",
    });

    fireEvent.click(moreButton);

    const items = await screen.findAllByRole("menuitem");

    expect(items.map((item) => item.textContent)).toStrictEqual([
      "View contact",
      "Edit contact",
      "Add to list",
      "Delete contact",
    ]);
    expect(
      screen
        .getByRole("menuitem", { name: "View contact" })
        .getAttribute("href")
    ).toBe(`/contacts/${ADA.id}`);

    fireEvent.click(screen.getByRole("menuitem", { name: "Add to list" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Add 1 contact to a list",
    });

    fireEvent.submit(
      within(dialog).getByRole("listbox", { name: "Lists" }).closest("form") ??
        document.body
    );

    await expect(
      screen.findByText("Added 1 contact to Weekly news")
    ).resolves.toBeTruthy();
    expect(addedPayload).toStrictEqual({ contactIds: [ADA.id] });
  });

  it("deletes a contact from the row menu via DeleteContactDialog", async () => {
    let deletedId = "";
    let currentContacts: readonly object[] = [ADA];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.json(page(currentContacts))
      ),
      http.delete(
        "*/api/organizations/:organizationId/contacts/:contactId",
        ({ params }) => {
          deletedId = `${params.contactId}`;
          currentContacts = [];

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More for ada@example.com" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete contact" })
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete ada@example.com?",
    });

    fireEvent.submit(dialog.querySelector("form") ?? document.body);

    await expect(
      screen.findByText(/Deleted ada@.*example\.com/u)
    ).resolves.toBeTruthy();
    expect(deletedId).toBe(ADA.id);
  });

  it("keeps the toolbar and filter chip accessible when a URL custom field filter names a deleted field", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get(
        "*/api/organizations/:organizationId/contacts",
        ({ request }) => {
          const params = new URL(request.url).searchParams;

          if (params.get("fieldKey") === "removed_field") {
            return HttpResponse.json(
              { _tag: "ContactFieldNotFound" },
              { status: 404 }
            );
          }

          return HttpResponse.json(page([ADA]));
        }
      )
    );

    const onSearch = renderPage({
      fieldKey: "removed_field",
      fieldValue: "pro",
    });

    await expect(
      screen.findByText("That custom field doesn’t exist")
    ).resolves.toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Remove field filter" })
    );
    expect(onSearch).toHaveBeenCalledWith({});
  });

  it("keeps the toolbar and clear action accessible when a URL custom field filter value is invalid", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get(
        "*/api/organizations/:organizationId/contacts",
        ({ request }) => {
          const params = new URL(request.url).searchParams;

          if (params.get("fieldKey") === "seats") {
            return HttpResponse.json(
              {
                _tag: "InvalidContactFieldValue",
                detail: "Seats must be a number.",
                key: "seats",
              },
              { status: 422 }
            );
          }

          return HttpResponse.json(page([ADA]));
        }
      )
    );

    const onSearch = renderPage({
      fieldKey: "seats",
      fieldValue: "not-a-number",
    });

    await expect(
      screen.findByText("That field filter isn’t valid")
    ).resolves.toBeTruthy();
    expect(screen.getByText("Seats must be a number.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Clear field filter" }));
    expect(onSearch).toHaveBeenCalledWith({});
  });

  it("omits the contact count from the page heading while custom fields fail to load", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json(
          { _tag: "InternalError", message: "boom" },
          { status: 500 }
        )
      ),
      http.get("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.json(page([ADA, ALAN]))
      )
    );

    renderPage();

    await expect(
      screen.findByText("Your contacts didn’t load")
    ).resolves.toBeTruthy();

    const heading = screen.getByRole("heading", { level: 1 });

    expect(heading.textContent).toBe("Contacts");
  });

  it("shows LoadFailed instead of stale rows and keeps focus on Try again when retrying a failed next page", async () => {
    let pageTwoCalls = 0;
    const releaseRetry = Effect.runSync(Deferred.make<undefined>());

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get(
        "*/api/organizations/:organizationId/contacts",
        async ({ request }) => {
          const after = new URL(request.url).searchParams.get("after");

          if (after === null) {
            return HttpResponse.json({
              ...page([ADA]),
              next: ADA.id,
              total: 2,
            });
          }

          pageTwoCalls += 1;

          if (pageTwoCalls === 1) {
            return HttpResponse.json(
              { message: "Unavailable" },
              { status: 503 }
            );
          }

          await Effect.runPromise(Deferred.await(releaseRetry));

          return HttpResponse.json({
            ...page([ALAN]),
            previous: ALAN.id,
            start: 1,
            total: 2,
          });
        }
      )
    );

    renderWithOrganizations(<PagingContacts />);

    await expect(
      screen.findByRole("row", { name: /ada@example\.com/u })
    ).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));

    const retry = await screen.findByRole("button", { name: "Try again" });

    expect(screen.queryByRole("row", { name: /ada@example\.com/u })).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Contacts"
    );

    retry.focus();
    fireEvent.click(retry);

    await expect
      .poll(() => ({
        active: document.activeElement === retry,
        busy: retry.getAttribute("aria-busy"),
        heading: screen.getByRole("heading", { level: 1 }).textContent,
        label: retry.textContent,
        staleRow: screen.queryByRole("row", { name: /ada@example\.com/u }),
      }))
      .toStrictEqual({
        active: true,
        busy: "true",
        heading: "Contacts",
        label: "Trying again…",
        staleRow: null,
      });

    Effect.runSync(Deferred.succeed(releaseRetry, undefined));

    await expect(
      screen.findByRole("row", { name: /alan@example\.com/u })
    ).resolves.toBeTruthy();
  });

  it("keeps ExportContactsDialog mounted across a readiness flip and restores focus to #main when closed", async () => {
    let listDeleted = false;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contacts", () =>
        listDeleted
          ? HttpResponse.json({ _tag: "ListNotFound" }, { status: 404 })
          : HttpResponse.json(page([ADA]))
      )
    );

    renderWithOrganizations(
      <main id="main" tabIndex={-1}>
        <ContactsPage
          onSearch={() => {}}
          organization={organization}
          search={{ listId: ListIdSchema.make(NEWS.id) }}
        />
      </main>
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "More contact actions" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Export CSV" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Export contacts to CSV",
    });

    listDeleted = true;

    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    await expect(
      screen.findByText(`That list isn’t in ${ACME.name}`)
    ).resolves.toBeTruthy();

    expect(screen.getByRole("dialog", { name: "Export contacts to CSV" })).toBe(
      dialog
    );

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Export contacts to CSV" })
      ).toBeNull();
    });

    await waitFor(() => {
      expect(document.activeElement?.id).toBe("main");
    });
  });

  it("keeps AddToListDialog mounted while closing when search changes clear the row selection", async () => {
    server.use(...audience());

    renderWithOrganizations(
      <main id="main" tabIndex={-1}>
        <NavigatedContacts back={{ search: "ada" }} start={{}} />
      </main>
    );

    const row = await screen.findByRole("row", { name: /ada@example\.com/u });

    fireEvent.click(within(row).getByRole("checkbox"));
    fireEvent.click(await screen.findByRole("button", { name: "Add to list" }));

    await expect(
      screen.findByRole("dialog", { name: "Add 1 contact to a list" })
    ).resolves.toBeTruthy();

    goBack();

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    await waitFor(() => {
      expect(document.activeElement).not.toBe(document.body);
    });
  });

  it("links each contact email in the table to its contact detail page", async () => {
    server.use(...audience());

    renderWithOrganizations(
      <ContactsPage
        onSearch={() => {}}
        organization={organization}
        search={{}}
      />
    );

    const row = await screen.findByRole("row", { name: /ada@example\.com/u });
    const link = within(row).getByRole("link");

    expect(link.getAttribute("href")).toBe(`/contacts/${ADA.id}`);
  });

  it("virtualizes 200 lists in both the List filter and AddToListDialog", async () => {
    const twoHundredLists = Array.from({ length: 200 }, (_, index) => ({
      ...NEWS,
      id: `lst_01h455vb4pex5vsknk084s${String(index).padStart(4, "0")}`,
      name: `Audience list ${String(index + 1).padStart(3, "0")}`,
    }));

    let addedListId = "";

    server.use(
      ...audience({ lists: twoHundredLists }),
      http.post(
        "*/api/organizations/:organizationId/lists/:listId/subscriptions",
        ({ params }) => {
          addedListId = String(params.listId);

          return HttpResponse.json({
            added: 1,
            alreadySubscribed: 0,
            leftPending: 0,
            leftUnsubscribed: 0,
          });
        }
      )
    );

    const onSearch = renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /^List /u }));

    const filterListbox = await screen.findByRole("listbox", { name: "List" });
    const mountedFilterOptions = within(filterListbox).getAllByRole("option");

    expect(mountedFilterOptions.length).toBeGreaterThan(0);
    expect(mountedFilterOptions.length).toBeLessThan(35);

    fireEvent.change(screen.getByRole("combobox", { name: "Search list" }), {
      target: { value: "187" },
    });
    fireEvent.click(
      await screen.findByRole("option", { name: /Audience list 187/u })
    );

    expect(onSearch).toHaveBeenCalledWith({
      listId: twoHundredLists[186]?.id,
    });

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Select ada@example.com" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Add to list" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Add 1 contact to a list",
    });

    const dialogListbox = within(dialog).getByRole("listbox", {
      name: "Lists",
    });

    const mountedDialogOptions = within(dialogListbox).getAllByRole("option");

    expect(mountedDialogOptions.length).toBeGreaterThan(0);
    expect(mountedDialogOptions.length).toBeLessThan(35);

    fireEvent.change(
      within(dialog).getByRole("combobox", { name: "Search lists" }),
      { target: { value: "192" } }
    );
    fireEvent.click(
      within(dialog).getByRole("option", { name: /Audience list 192/u })
    );
    fireEvent.submit(dialogListbox.closest("form") ?? document.body);

    await waitFor(() => {
      expect(addedListId).toBe(twoHundredLists[191]?.id);
    });
  });

  it("shows Opted out, Suppressed, and Flagged indicators on all-contacts and list-filtered rows", async () => {
    const blocked = {
      ...ADA,
      addressFlags: ["disposable"],
      optedOutAt: "2026-11-21T10:00:00.000Z",
      suppression: {
        createdAt: "2026-11-21T11:00:00.000Z",
        id: "sup_01h455vb4pex5vsknk084sn02q",
        reason: "hard-bounce",
      },
    };

    server.use(...audience({ contacts: page([blocked, ALAN]) }));

    renderWithOrganizations(
      <ContactsPage
        onSearch={vi.fn<(next: ContactSearch) => void>()}
        organization={organization}
        search={{}}
      />
    );

    const allRow = await screen.findByRole("row", { name: /ada@/u });

    expect({
      flagged: within(allRow).queryByText("Flagged") !== null,
      optedOut: within(allRow).queryByText("Opted out") !== null,
      suppressed: within(allRow).queryByText("Suppressed") !== null,
    }).toStrictEqual({ flagged: true, optedOut: true, suppressed: true });

    cleanup();

    renderWithOrganizations(
      <ContactsPage
        onSearch={vi.fn<(next: ContactSearch) => void>()}
        organization={organization}
        search={{ listId: ListIdSchema.make(NEWS.id) }}
      />
    );

    const listRow = await screen.findByRole("row", { name: /ada@/u });

    expect({
      flagged: within(listRow).queryByText("Flagged") !== null,
      optedOut: within(listRow).queryByText("Opted out") !== null,
      subscribed: within(listRow).queryByText("Subscribed") !== null,
      suppressed: within(listRow).queryByText("Suppressed") !== null,
    }).toStrictEqual({
      flagged: true,
      optedOut: true,
      subscribed: true,
      suppressed: true,
    });
  });
});
