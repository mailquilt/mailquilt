import { Organization } from "@repo/domain";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { useState } from "react";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import type { ContactSearch } from "./contact-search.ts";
import { ContactsPage } from "./contacts-page.tsx";

const api = setupServer();

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const NEWS = {
  confirmationEmail: {
    body: "Confirm that you want to receive emails from this list.",
    buttonLabel: "Confirm subscription",
    providerConnectionId: null,
    subject: "Confirm your subscription",
  },
  createdAt: "2026-11-02T09:00:00.000Z",
  doubleOptIn: false,
  id: "lst_01h455vb4pex5vsknk084sn02q",
  name: "Weekly news",
  subscriptions: { pending: 0, subscribed: 2, unsubscribed: 0 },
};

const PLAN_FIELD = {
  createdAt: "2026-11-01T09:00:00.000Z",
  id: "fld_01h455vb4pex5vsknk084sn02q",
  key: "plan",
  name: "Plan",
  type: "text",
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
  fields: { plan: "pro" },
  id: "cnt_01h455vb4pex5vsknk084sn02q",
  subscriptions: [
    {
      consentSource: "member",
      consentedAt: "2026-11-20T09:00:00.000Z",
      createdAt: "2026-11-20T09:00:00.000Z",
      listId: NEWS.id,
      status: "subscribed",
    },
  ],
};

const contactsPage = (contacts: readonly object[] = [ADA]) => ({
  contacts,
  next: null,
  previous: null,
  start: 0,
  total: contacts.length,
});

const baseHandlers = (fields: readonly object[] = [PLAN_FIELD]) => [
  http.get("*/api/organizations", () => HttpResponse.json([ACME])),
  http.get("*/api/organizations/:organizationId/lists", () =>
    HttpResponse.json([NEWS])
  ),
  http.get("*/api/organizations/:organizationId/contact-fields", () =>
    HttpResponse.json(fields)
  ),
  http.get("*/api/organizations/:organizationId/contacts", () =>
    HttpResponse.json(contactsPage())
  ),
];

describe("Contacts search, custom-field filters, and CSV export", () => {
  beforeAll(() => api.listen({ onUnhandledFrame: "error" }));

  afterEach(() => {
    cleanup();
    api.resetHandlers();
  });

  afterAll(() => api.close());

  it("submits email search from the toolbar and links to Custom fields and Import CSV", async () => {
    api.use(...baseHandlers());

    const onSearch = vi.fn<(next: ContactSearch) => void>();

    renderWithOrganizations(
      <ContactsPage
        onSearch={onSearch}
        organization={organization}
        search={{}}
      />
    );

    const searchInput = await screen.findByLabelText("Search contacts");

    expect(
      screen.getByRole("link", { name: "Custom fields" }).getAttribute("href")
    ).toBe("/contacts/fields");
    expect(
      screen.getByRole("link", { name: "Import CSV" }).getAttribute("href")
    ).toBe("/contacts/import");

    fireEvent.change(searchInput, { target: { value: "ada@" } });
    fireEvent.submit(searchInput.closest("form") ?? document.body);

    expect(onSearch).toHaveBeenCalledWith({ search: "ada@" });
  });

  it("applies a custom-field filter from the toolbar dialog", async () => {
    api.use(...baseHandlers());

    const onSearch = vi.fn<(next: ContactSearch) => void>();

    renderWithOrganizations(
      <ContactsPage
        onSearch={onSearch}
        organization={organization}
        search={{}}
      />
    );

    const filterBtn = await screen.findByRole("button", {
      name: "+ Filter by field",
    });

    fireEvent.click(filterBtn);

    const valueInput = await screen.findByLabelText("Value");

    fireEvent.change(valueInput, { target: { value: "pro" } });
    fireEvent.submit(valueInput.closest("form") ?? document.body);

    expect(onSearch).toHaveBeenCalledWith({
      fieldKey: "plan",
      fieldOp: undefined,
      fieldValue: "pro",
    });
  });

  it("displays an active custom-field filter chip and clears it when removed", async () => {
    api.use(...baseHandlers());

    const onSearch = vi.fn<(next: ContactSearch) => void>();

    renderWithOrganizations(
      <ContactsPage
        onSearch={onSearch}
        organization={organization}
        search={{ fieldKey: "plan", fieldValue: "pro" }}
      />
    );

    await expect(screen.findByText("plan = pro")).resolves.toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Remove field filter" })
    );

    expect(onSearch).toHaveBeenCalledWith({});
  });

  it("edits a contact's custom field values via the Edit contact dialog", async () => {
    let savedPayload: unknown;

    api.use(
      ...baseHandlers(),
      http.put(
        "*/api/organizations/:organizationId/contacts/:contactId",
        async ({ request }) => {
          savedPayload = await request.json();

          return HttpResponse.json({
            ...ADA,
            fields: { plan: "enterprise" },
          });
        }
      )
    );

    renderWithOrganizations(
      <ContactsPage
        onSearch={vi.fn<(next: ContactSearch) => void>()}
        organization={organization}
        search={{}}
      />
    );

    const editBtn = await screen.findByRole("button", {
      name: "Edit ada@example.com",
    });

    fireEvent.click(editBtn);

    const planInput = await screen.findByLabelText("Plan");

    expect(planInput instanceof HTMLInputElement ? planInput.value : "").toBe(
      "pro"
    );

    fireEvent.change(planInput, { target: { value: "enterprise" } });
    fireEvent.submit(planInput.closest("form") ?? document.body);

    await waitFor(() => {
      expect(savedPayload).toStrictEqual({ fields: { plan: "enterprise" } });
    });
  });

  it("exports filtered contacts to CSV and reports RecentSignInRequired clearly", async () => {
    let exportUrl = "";

    api.use(
      ...baseHandlers(),
      http.get(
        "*/api/organizations/:organizationId/contacts/export",
        ({ request }) => {
          exportUrl = request.url;

          return HttpResponse.json(
            {
              _tag: "RecentSignInRequired",
              message: "Sign in again to export contacts.",
            },
            { status: 403 }
          );
        }
      )
    );

    renderWithOrganizations(
      <ContactsPage
        onSearch={vi.fn<(next: ContactSearch) => void>()}
        organization={organization}
        search={{ fieldKey: "plan", fieldValue: "pro", search: "ada" }}
      />
    );

    const exportBtn = await screen.findByRole("button", { name: "Export CSV" });

    fireEvent.click(exportBtn);

    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).getByText("Security notice")).toBeTruthy();

    fireEvent.submit(dialog.querySelector("form") ?? dialog);

    await expect(
      screen.findByText("Recent sign-in required")
    ).resolves.toBeTruthy();
    expect(exportUrl).toContain("search=ada");
    expect(exportUrl).toContain("fieldKey=plan");
    expect(exportUrl).toContain("fieldValue=pro");
  });

  it("moves focus to the search input when clearing search and to the filter button when removing a field filter", async () => {
    api.use(...baseHandlers());

    const onSearch = vi.fn<(next: ContactSearch) => void>();

    renderWithOrganizations(
      <ContactsPage
        onSearch={onSearch}
        organization={organization}
        search={{ fieldKey: "plan", fieldValue: "pro", search: "ada" }}
      />
    );

    const searchInput = await screen.findByLabelText("Search contacts");

    const clearSearchButton = screen.getByRole("button", {
      name: "Clear search",
    });

    fireEvent.click(clearSearchButton);

    expect(document.activeElement).toBe(searchInput);

    const filterButton = screen.getByRole("button", {
      name: "+ Filter by field",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Remove field filter" })
    );

    expect(document.activeElement).toBe(filterButton);
  });

  it("announces filter validation errors, focuses the invalid input, and refreshes drafts on reopen", async () => {
    const seatsField = {
      createdAt: "2026-11-01T09:00:00.000Z",
      id: "fld_01h455vb4pex5vsknk084sn02r",
      key: "seats",
      name: "Seats",
      type: "number",
    };

    api.use(...baseHandlers([seatsField]));

    const onSearch = vi.fn<(next: ContactSearch) => void>();

    const NavigatedContacts = () => {
      const [search, setSearch] = useState<ContactSearch>({
        fieldKey: "seats",
        fieldValue: "5",
      });

      return (
        <>
          <button
            onClick={() => setSearch({ fieldKey: "seats", fieldValue: "10" })}
            type="button"
          >
            Change filter URL
          </button>
          <ContactsPage
            onSearch={onSearch}
            organization={organization}
            search={search}
          />
        </>
      );
    };

    renderWithOrganizations(<NavigatedContacts />);

    fireEvent.click(
      await screen.findByRole("button", { name: "+ Filter by field" })
    );

    const valueInput = await screen.findByLabelText("Value");

    expect(valueInput instanceof HTMLInputElement ? valueInput.value : "").toBe(
      "5"
    );

    fireEvent.change(valueInput, { target: { value: "" } });
    fireEvent.submit(valueInput.closest("form") ?? document.body);

    const alert = await screen.findByRole("alert");

    expect(valueInput.getAttribute("aria-invalid")).toBe("true");
    expect(valueInput.getAttribute("aria-describedby")).toBe(alert.id);
    expect(document.activeElement).toBe(valueInput);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(
      screen.getByRole("button", { hidden: true, name: "Change filter URL" })
    );
    fireEvent.click(screen.getByRole("button", { name: "+ Filter by field" }));

    const refreshedInput = await screen.findByLabelText("Value");

    expect(
      refreshedInput instanceof HTMLInputElement ? refreshedInput.value : ""
    ).toBe("10");
  });

  it("shows an error state with retry when custom fields fail to load", async () => {
    let attempts = 0;

    api.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () => {
        attempts += 1;

        if (attempts === 1) {
          return HttpResponse.json(
            { _tag: "InternalError", message: "boom" },
            { status: 500 }
          );
        }

        return HttpResponse.json([PLAN_FIELD]);
      }),
      http.get("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.json(contactsPage())
      )
    );

    renderWithOrganizations(
      <ContactsPage
        onSearch={vi.fn<(next: ContactSearch) => void>()}
        organization={organization}
        search={{}}
      />
    );

    await expect(
      screen.findByText("Your contacts didn’t load")
    ).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await expect(
      screen.findByRole("button", { name: "+ Filter by field" })
    ).resolves.toBeTruthy();
  });

  it("confirms export with a toast when the CSV endpoint succeeds", async () => {
    let called = false;

    api.use(
      ...baseHandlers(),
      http.get("*/api/organizations/:organizationId/contacts/export", () => {
        called = true;

        return new HttpResponse("email,plan\nada@example.com,pro\n", {
          headers: {
            "cache-control": "no-store",
            "content-disposition": 'attachment; filename="acme-contacts.csv"',
            "content-type": "text/csv; charset=utf-8",
          },
          status: 200,
        });
      })
    );

    renderWithOrganizations(
      <ContactsPage
        onSearch={vi.fn<(next: ContactSearch) => void>()}
        organization={organization}
        search={{}}
      />
    );

    fireEvent.click(await screen.findByRole("button", { name: "Export CSV" }));

    const dialog = await screen.findByRole("dialog");

    fireEvent.submit(dialog.querySelector("form") ?? dialog);

    await expect(screen.findByText("Exported 1 contact")).resolves.toBeTruthy();
    expect(called).toBeTruthy();
  });
});
