import { ListIdSchema, Organization } from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { ListDetailPage } from "./list-detail-page.tsx";
import {
  consistentListDetailSearch,
  decodeListDetailSearch,
} from "./list-detail-search.ts";
import type { ListDetailSearch } from "./list-detail-search.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const LIST_ID = Schema.decodeSync(ListIdSchema)(
  "lst_01h455vb4pex5vsknk084sn02q"
);

const OTHER_LIST_ID = Schema.decodeSync(ListIdSchema)(
  "lst_01h455vb4pex5vsknk084sn02r"
);

const CONFIRMATION_EMAIL = {
  body: "Confirm that you want to receive emails from this list.",
  buttonLabel: "Confirm subscription",
  providerConnectionId: null,
  subject: "Confirm your subscription",
};

const WEEKLY_LIST = {
  confirmationEmail: CONFIRMATION_EMAIL,
  createdAt: "2026-11-12T09:00:00.000Z",
  doubleOptIn: true,
  id: LIST_ID,
  lastImportedAt: null,
  lastSentAt: null,
  name: "Weekly roast notes",
  signupFormUrl: "https://pages.mailquilt.app/subscribe/weekly-roast",
  subscriptions: { pending: 94, subscribed: 1248, unsubscribed: 78 },
};

const EMPTY_LIST = {
  ...WEEKLY_LIST,
  doubleOptIn: false,
  signupFormUrl: null,
  subscriptions: { pending: 0, subscribed: 0, unsubscribed: 0 },
};

const OTHER_LIST = {
  ...WEEKLY_LIST,
  id: OTHER_LIST_ID,
  name: "Wholesale buyers",
  signupFormUrl: null,
};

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
  subscriptions: [
    {
      consentSource: "double-opt-in",
      consentedAt: "2026-11-21T09:00:00.000Z",
      createdAt: "2026-11-21T09:00:00.000Z",
      listId: LIST_ID,
      listName: WEEKLY_LIST.name,
      status: "subscribed",
      updatedAt: "2026-11-21T09:00:00.000Z",
    },
  ],
  suppression: null,
  tags: [],
};

const page = (contacts: readonly object[]) => ({
  contacts,
  next: null,
  previous: null,
  start: 0,
  total: contacts.length,
});

const renderDetail = ({
  contacts = page([ADA]),
  list = WEEKLY_LIST,
  search = {},
}: {
  contacts?: object;
  list?: object;
  search?: ListDetailSearch;
} = {}) => {
  const onSearch = vi.fn<(next: ListDetailSearch) => void>();

  server.use(
    http.get("*/api/organizations", () => HttpResponse.json([ACME])),
    http.get("*/api/organizations/:organizationId/lists/:listId", () =>
      HttpResponse.json(list)
    ),
    http.get("*/api/organizations/:organizationId/lists", () =>
      HttpResponse.json([list, OTHER_LIST])
    ),
    http.get("*/api/organizations/:organizationId/tags", () =>
      HttpResponse.json([])
    ),
    http.get("*/api/organizations/:organizationId/contact-fields", () =>
      HttpResponse.json([])
    ),
    http.get("*/api/organizations/:organizationId/contacts", () =>
      HttpResponse.json(contacts)
    )
  );

  renderWithOrganizations(
    <ListDetailPage
      listId={LIST_ID}
      onSearch={onSearch}
      organization={organization}
      search={search}
    />
  );

  return onSearch;
};

describe("list detail page", () => {
  it("renders the tabless header and 2-cell intake strip without omitted cards or field filter", async () => {
    renderDetail();

    await expect(
      screen.findByRole("heading", {
        level: 1,
        name: /Weekly roast notes.*1,420/u,
      })
    ).resolves.toBeTruthy();

    const strip = screen.getByRole("region", { name: "List settings summary" });

    expect(strip.textContent).toContain("Signup form");
    expect(strip.textContent).toContain("/subscribe/weekly-roast");
    expect([
      within(strip).getByRole("link", { name: "Edit" }).getAttribute("href"),
      within(strip)
        .getByRole("link", { name: "Settings" })
        .getAttribute("href"),
    ]).toStrictEqual([
      `/lists/${LIST_ID}/signup-form`,
      `/lists/${LIST_ID}/double-opt-in`,
    ]);
    expect([
      screen.queryByText(/Subscription make-up/iu),
      screen.queryByRole("button", { name: /Filter by field/iu }),
    ]).toStrictEqual([null, null]);
  });

  it("filters by segmented status tabs and opens the scoped Contacts row menu", async () => {
    const onSearch = renderDetail();

    const table = await screen.findByRole("table", {
      name: "Contacts on Weekly roast notes",
    });

    const tabs = screen.getAllByRole("tab");

    expect(tabs.map((tab) => tab.textContent)).toStrictEqual([
      "All1,420",
      "Subscribed1,248",
      "Pending94",
      "Unsubscribed78",
    ]);

    fireEvent.click(screen.getByRole("tab", { name: /Pending/u }));
    expect(onSearch).toHaveBeenCalledWith({ status: "pending" });

    fireEvent.click(
      within(table).getByRole("button", { name: "More for ada@example.com" })
    );

    const items = await screen.findAllByRole("menuitem");

    expect(items.map((item) => item.textContent)).toStrictEqual([
      "View contact",
      "Edit contact",
      "Add to list",
      "Unsubscribe from list",
      "Delete contact",
    ]);
    expect(
      screen
        .getByRole("menuitem", { name: "View contact" })
        .getAttribute("href")
    ).toBe(`/contacts/${ADA.id}`);
  });

  it("deletes a contact from the scoped row menu via DeleteContactDialog", async () => {
    let deletedId = "";
    let currentContacts: readonly object[] = [ADA];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(WEEKLY_LIST)
      ),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([WEEKLY_LIST])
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

    renderWithOrganizations(
      <ListDetailPage
        listId={LIST_ID}
        onSearch={vi.fn<(next: ListDetailSearch) => void>()}
        organization={organization}
        search={{}}
      />
    );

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

  it("renders the empty state and hides Copy signup link when the signup form is off", async () => {
    renderDetail({ contacts: page([]), list: EMPTY_LIST });

    await expect(
      screen.findByText("No one is on Weekly roast notes yet")
    ).resolves.toBeTruthy();
    expect([
      screen.getByRole("link", { name: "Set up" }).getAttribute("href"),
      screen
        .getByRole("link", { name: "Set up signup form" })
        .getAttribute("href"),
    ]).toStrictEqual([
      `/lists/${LIST_ID}/signup-form`,
      `/lists/${LIST_ID}/signup-form`,
    ]);
    expect(screen.getAllByRole("button", { name: "Add contact" })).toHaveLength(
      1
    );

    fireEvent.click(screen.getByRole("button", { name: "More list actions" }));

    const menuItems = await screen.findAllByRole("menuitem");

    expect(menuItems.map((item) => item.textContent)).toStrictEqual([
      "Rename list",
      "Delete list",
    ]);
  });

  it("renames the list and explains blocking active Campaigns on 409 ListInUse", async () => {
    const decodeRenameBody = Schema.decodeUnknownSync(
      Schema.Struct({ name: Schema.String })
    );

    let currentList = WEEKLY_LIST;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(currentList)
      ),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([currentList])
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
      http.put(
        "*/api/organizations/:organizationId/lists/:listId",
        async ({ request }) => {
          const body = decodeRenameBody(await request.json());
          currentList = { ...currentList, name: body.name };

          return HttpResponse.json(currentList);
        }
      ),
      http.delete("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(
          {
            _tag: "ListInUse",
            automations: [],
            campaigns: [
              {
                id: "cmp_01h455vb4pex5vsknk084sn02q",
                status: "sending",
                subject: "December roaster’s letter",
              },
              {
                id: "cmp_01h455vb4pex5vsknk084sn02r",
                status: "scheduled",
                subject: "Winter single-origin drop",
              },
            ],
            incomingWebhooks: [],
            segments: [],
          },
          { status: 409 }
        )
      )
    );

    renderWithOrganizations(
      <ListDetailPage
        listId={LIST_ID}
        onSearch={vi.fn<(next: ListDetailSearch) => void>()}
        organization={organization}
        search={{}}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "More list actions" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Rename list" })
    );

    const nameInput = await screen.findByLabelText("List name");

    fireEvent.change(nameInput, { target: { value: "Friday coffee notes" } });
    fireEvent.submit(nameInput.closest("form") ?? document.body);

    await expect(
      screen.findByText("Renamed to Friday coffee notes")
    ).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "More list actions" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete list" })
    );

    const confirmDialog = await screen.findByRole("alertdialog", {
      name: "Delete Friday coffee notes?",
    });

    fireEvent.submit(confirmDialog.querySelector("form") ?? document.body);

    await expect(
      screen.findByText("Can’t delete Friday coffee notes yet")
    ).resolves.toBeTruthy();

    const blockers = screen.getByRole("list", { name: "Blocking campaigns" });
    const links = within(blockers).getAllByRole("link", { name: "Open" });

    expect(blockers.textContent).toContain("December roaster’s letter");
    expect(links.map((link) => link.getAttribute("href"))).toStrictEqual([
      "/campaigns/cmp_01h455vb4pex5vsknk084sn02q",
      "/campaigns/cmp_01h455vb4pex5vsknk084sn02r",
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", {
          name: "Can’t delete Friday coffee notes yet",
        })
      ).toBeNull();
    });
  });

  it("decodes and normalizes List detail URL search params", () => {
    const parsed = consistentListDetailSearch(
      decodeListDetailSearch({
        after: "cnt_01h455vb4pex5vsknk084sn02q",
        before: "cnt_01h455vb4pex5vsknk084sn02p",
        search: "  ada ",
        status: "pending",
      })
    );

    expect(parsed).toStrictEqual({
      after: "cnt_01h455vb4pex5vsknk084sn02q",
      search: "ada",
      status: "pending",
    });

    const invalid = consistentListDetailSearch(
      decodeListDetailSearch({
        after: "not-a-contact-id",
        status: "bogus",
      })
    );

    expect(invalid).toStrictEqual({});
  });

  it("loads organization tags in EditContactDialog and reflects live updates while open", async () => {
    const vipTag = {
      contactCount: 1,
      createdAt: "2026-11-12T09:00:00.000Z",
      id: "tag_01h455vb4pex5vsknk084sn02q",
      name: "VIP customer",
    };

    let currentTags: { readonly id: string; readonly name: string }[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(WEEKLY_LIST)
      ),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([WEEKLY_LIST])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([vipTag])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.json(page([{ ...ADA, tags: currentTags }]))
      ),
      http.post(
        "*/api/organizations/:organizationId/contacts/:contactId/tags/:tagId",
        () => {
          currentTags = [{ id: vipTag.id, name: vipTag.name }];

          return HttpResponse.json({ ...ADA, tags: currentTags });
        }
      )
    );

    renderWithOrganizations(
      <ListDetailPage
        listId={LIST_ID}
        onSearch={vi.fn<(next: ListDetailSearch) => void>()}
        organization={organization}
        search={{}}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "More for ada@example.com" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Edit contact" })
    );

    const dialog = await screen.findByRole("dialog", { name: "Edit contact" });

    fireEvent.click(within(dialog).getByRole("button", { name: "Add tag" }));

    expect(
      screen.queryByText("No tags yet. Type a name to create one.")
    ).toBeNull();

    fireEvent.click(
      await screen.findByRole("option", { name: /VIP customer/u })
    );

    await expect(
      within(dialog).findByRole("button", { name: "Remove VIP customer tag" })
    ).resolves.toBeTruthy();
  });

  it("shows Opted out, Suppressed, and Flagged indicators, unsubscribes subscribed or pending rows only, supports Import CSV, Export CSV, and bulk Tag/Untag, and adapts live empty copy", async () => {
    const vipTag = {
      contactCount: 1,
      createdAt: "2026-11-12T09:00:00.000Z",
      id: "tag_01h455vb4pex5vsknk084sn02q",
      name: "VIP customer",
    };

    const blockedContact = {
      ...ADA,
      addressFlags: ["role"],
      email: "alex@example.com",
      id: "cnt_01h455vb4pex5vsknk084sn02p",
      optedOutAt: "2026-11-21T10:00:00.000Z",
      suppression: {
        createdAt: "2026-11-21T11:00:00.000Z",
        id: "sup_01h455vb4pex5vsknk084sn02q",
        reason: "hard-bounce",
      },
    };

    const unsubscribedContact = {
      ...ADA,
      email: "grace@example.com",
      id: "cnt_01h455vb4pex5vsknk084sn02n",
      subscriptions: [
        {
          ...ADA.subscriptions[0],
          status: "unsubscribed",
        },
      ],
    };

    let unsubscribedListId = "";
    let attachPayload: unknown;
    let detachPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(WEEKLY_LIST)
      ),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([WEEKLY_LIST, OTHER_LIST])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([vipTag])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.json(page([blockedContact, unsubscribedContact]))
      ),
      http.post(
        "*/api/organizations/:organizationId/contacts/:contactId/subscriptions/:listId/unsubscribe",
        ({ params }) => {
          unsubscribedListId = `${params.listId}`;

          return HttpResponse.json({
            ...blockedContact,
            subscriptions: [
              {
                ...blockedContact.subscriptions[0],
                status: "unsubscribed",
              },
            ],
          });
        }
      ),
      http.post(
        "*/api/organizations/:organizationId/contacts/tags/attach",
        async ({ request }) => {
          attachPayload = await request.json();

          return HttpResponse.json({ alreadyAttached: 0, attached: 1 });
        }
      ),
      http.post(
        "*/api/organizations/:organizationId/contacts/tags/detach",
        async ({ request }) => {
          detachPayload = await request.json();

          return HttpResponse.json({ detached: 1, notAttached: 0 });
        }
      )
    );

    renderWithOrganizations(
      <ListDetailPage
        listId={LIST_ID}
        onSearch={vi.fn<(next: ListDetailSearch) => void>()}
        organization={organization}
        search={{}}
      />
    );

    const blockedRow = await screen.findByRole("row", { name: /alex@/u });

    expect({
      flagged: within(blockedRow).queryByText("Flagged") !== null,
      importHref: screen
        .getByRole("link", { name: "Import CSV" })
        .getAttribute("href"),
      optedOut: within(blockedRow).queryByText("Opted out") !== null,
      subscribed: within(blockedRow).queryByText("Subscribed") !== null,
      suppressed: within(blockedRow).queryByText("Suppressed") !== null,
    }).toStrictEqual({
      flagged: true,
      importHref: "/contacts/import",
      optedOut: true,
      subscribed: true,
      suppressed: true,
    });

    fireEvent.click(screen.getByRole("button", { name: "More list actions" }));
    await expect(
      screen.findByRole("menuitem", { name: "Export CSV" })
    ).resolves.toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Export CSV" }));

    const exportDialog = await screen.findByRole("dialog", {
      name: "Export contacts to CSV",
    });

    const exportContainsList =
      exportDialog.textContent?.includes("List: Weekly roast notes") ?? false;

    fireEvent.click(
      within(exportDialog).getByRole("button", { name: "Cancel" })
    );
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Export contacts to CSV" })
      ).toBeNull();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "More for grace@example.com" })
    );
    await screen.findByRole("menuitem", { name: "Delete contact" });

    const unsubItemOnUnsubscribed = screen.queryByRole("menuitem", {
      name: "Unsubscribe from list",
    });

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "More for alex@example.com" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Unsubscribe from list" })
    );

    const unsubDialog = await screen.findByRole("dialog", {
      name: "Unsubscribe from Weekly roast notes?",
    });

    fireEvent.click(
      within(unsubDialog).getByRole("button", { name: "Unsubscribe" })
    );
    await waitFor(() => {
      expect(unsubscribedListId).toBe(LIST_ID);
    });

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Select alex@example.com" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Tag" }));

    const tagDialog = await screen.findByRole("dialog", {
      name: "Tag 1 contact",
    });

    fireEvent.click(
      within(tagDialog).getByRole("option", { name: /VIP customer/u })
    );
    fireEvent.submit(tagDialog.querySelector("form") ?? document.body);
    await waitFor(() => {
      expect(attachPayload).toStrictEqual({
        contactIds: [blockedContact.id],
        tagIds: [vipTag.id],
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Untag" }));

    const untagDialog = await screen.findByRole("dialog", {
      name: "Untag 1 contact",
    });

    fireEvent.click(
      within(untagDialog).getByRole("option", { name: /VIP customer/u })
    );
    fireEvent.submit(untagDialog.querySelector("form") ?? document.body);
    await waitFor(() => {
      expect(detachPayload).toStrictEqual({
        contactIds: [blockedContact.id],
        tagIds: [vipTag.id],
      });
    });

    expect({ exportContainsList, unsubItemOnUnsubscribed }).toStrictEqual({
      exportContainsList: true,
      unsubItemOnUnsubscribed: null,
    });
  });

  it("adapts empty-state copy when the signup form is already live", async () => {
    renderDetail({
      contacts: page([]),
      list: {
        ...EMPTY_LIST,
        signupFormUrl: WEEKLY_LIST.signupFormUrl,
      },
    });

    await expect(
      screen.findByText("No one is on Weekly roast notes yet")
    ).resolves.toBeTruthy();
    expect(screen.queryByText(/turn on its signup form/iu)).toBeNull();
    expect(screen.getByText(/share its signup form link/iu)).toBeTruthy();
  });

  it("shows blocking incoming webhooks alongside campaigns on 409 ListInUse", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(WEEKLY_LIST)
      ),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([WEEKLY_LIST])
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
      http.delete("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(
          {
            _tag: "ListInUse",
            automations: [],
            campaigns: [
              {
                id: "cmp_01h455vb4pex5vsknk084sn02q",
                status: "scheduled",
                subject: "Winter single-origin drop",
              },
            ],
            incomingWebhooks: [
              {
                id: "whk_01h455vb4pex5vsknk084sn02q",
                name: "Tally order form",
              },
            ],
            segments: [],
          },
          { status: 409 }
        )
      )
    );

    renderWithOrganizations(
      <ListDetailPage
        listId={LIST_ID}
        onSearch={vi.fn<(next: ListDetailSearch) => void>()}
        organization={organization}
        search={{}}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "More list actions" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete list" })
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete Weekly roast notes?",
    });

    fireEvent.submit(dialog.querySelector("form") ?? document.body);

    const webhooksList = await screen.findByRole("list", {
      name: "Blocking incoming webhooks",
    });

    expect(webhooksList.textContent).toContain("Tally order form");
    expect(
      within(webhooksList)
        .getByRole("link", { name: "Open" })
        .getAttribute("href")
    ).toBe("/settings/webhooks/whk_01h455vb4pex5vsknk084sn02q");
    expect(
      screen.getByText(
        "This list is still used by active campaigns and incoming webhooks. Finish, update, or archive them first, then try deleting this list again."
      )
    ).toBeTruthy();
  });
});
