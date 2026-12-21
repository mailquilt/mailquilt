import { Organization } from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import type { ContactSearch } from "./contact-search.ts";
import { ContactsPage } from "./contacts-page.tsx";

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
  lastImportedAt: null,
  lastSentAt: null,
  name: "Weekly news",
  signupFormUrl: null,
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
  addressFlags: [],
  addressVerificationStatus: null,
  addressVerifiedAt: null,
  fields: { plan: "pro" },
  id: "cnt_01h455vb4pex5vsknk084sn02q",
  optedOutAt: null,
  subscriptions: [
    {
      consentSource: "member",
      consentedAt: "2026-11-20T09:00:00.000Z",
      createdAt: "2026-11-20T09:00:00.000Z",
      listId: NEWS.id,
      listName: NEWS.name,
      status: "subscribed",
      updatedAt: "2026-11-20T09:00:00.000Z",
    },
  ],
  suppression: null,
  tags: [],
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
  http.get("*/api/organizations/:organizationId/tags", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/contact-fields", () =>
    HttpResponse.json(fields)
  ),
  http.get("*/api/organizations/:organizationId/contacts", () =>
    HttpResponse.json(contactsPage())
  ),
];

describe("Contacts search, custom-field filters, and CSV export", () => {
  it("submits email search from the toolbar and links to Custom fields and Import CSV", async () => {
    server.use(...baseHandlers());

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
      screen.getByRole("link", { name: "Import CSV" }).getAttribute("href")
    ).toBe("/contacts/import");

    fireEvent.click(
      screen.getByRole("button", { name: "More contact actions" })
    );

    const customFieldsItem = await screen.findByRole("menuitem", {
      name: "Custom fields",
    });

    expect(customFieldsItem.getAttribute("href")).toBe("/contacts/fields");

    fireEvent.change(searchInput, { target: { value: "ada@" } });
    fireEvent.submit(searchInput.closest("form") ?? document.body);

    expect(onSearch).toHaveBeenCalledWith({ search: "ada@" });
  });

  it("applies a custom-field filter from the toolbar dialog", async () => {
    server.use(...baseHandlers());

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
    server.use(...baseHandlers());

    const onSearch = vi.fn<(next: ContactSearch) => void>();

    renderWithOrganizations(
      <ContactsPage
        onSearch={onSearch}
        organization={organization}
        search={{ fieldKey: "plan", fieldValue: "pro" }}
      />
    );

    await expect(screen.findByText("Plan = pro")).resolves.toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Remove field filter" })
    );

    expect(onSearch).toHaveBeenCalledWith({});
  });

  it("edits a contact's custom field values via the Edit contact dialog", async () => {
    let savedPayload: unknown;

    server.use(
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

    const moreBtn = await screen.findByRole("button", {
      name: "More for ada@example.com",
    });

    fireEvent.click(moreBtn);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Edit contact" })
    );

    const planInput = await screen.findByLabelText("Plan");

    expect(planInput instanceof HTMLInputElement ? planInput.value : "").toBe(
      "pro"
    );

    fireEvent.change(planInput, { target: { value: "enterprise" } });
    fireEvent.submit(planInput.closest("form") ?? document.body);

    await expect(
      screen.findByText(/Saved ada@.*example\.com/u)
    ).resolves.toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Edit contact" })).toBeNull();
    });
    expect(savedPayload).toStrictEqual({ fields: { plan: "enterprise" } });
  });

  it("exports filtered contacts to CSV and reports RecentSignInRequired clearly", async () => {
    let exportUrl = "";

    server.use(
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

    fireEvent.click(
      await screen.findByRole("button", { name: "More contact actions" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Export CSV" })
    );

    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).getByText("Security notice")).toBeTruthy();

    fireEvent.submit(dialog.querySelector("form") ?? dialog);

    await expect(
      within(dialog).findByRole("button", { name: "Sign out & return here" })
    ).resolves.toBeTruthy();
    expect(exportUrl).toContain("search=ada");
    expect(exportUrl).toContain("fieldKey=plan");
    expect(exportUrl).toContain("fieldValue=pro");
  });

  it("moves focus to the search input when clearing search and to the filter button when removing a field filter", async () => {
    server.use(...baseHandlers());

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

    server.use(...baseHandlers([seatsField]));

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

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([])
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

  it("renders human-readable labels in FieldFilterDialog selects", async () => {
    server.use(...baseHandlers());

    renderWithOrganizations(
      <ContactsPage
        onSearch={vi.fn<(next: ContactSearch) => void>()}
        organization={organization}
        search={{}}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "+ Filter by field" })
    );

    const fieldTrigger = await screen.findByRole("button", {
      name: "Custom field",
    });

    const conditionTrigger = screen.getByRole("combobox", {
      name: "Condition",
    });

    expect(fieldTrigger.textContent).toContain("Plan");
    expect(fieldTrigger.textContent).not.toContain("plan");
    expect(conditionTrigger.textContent).toContain("Equals");
    expect(conditionTrigger.textContent).not.toContain("eq");
  });

  it("virtualizes 100 custom fields inside FieldFilterDialog and lets users filter by name", async () => {
    const hundredFields = Array.from({ length: 100 }, (_, index) => ({
      ...PLAN_FIELD,
      id: `fld_01h455vb4pex5vsknk084s${String(index).padStart(4, "0")}`,
      key: `field_${String(index + 1).padStart(3, "0")}`,
      name: `Custom field ${String(index + 1).padStart(3, "0")}`,
    }));

    server.use(...baseHandlers(hundredFields));

    const onSearch = vi.fn<(next: ContactSearch) => void>();

    renderWithOrganizations(
      <ContactsPage
        onSearch={onSearch}
        organization={organization}
        search={{}}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "+ Filter by field" })
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Custom field" })
    );

    const listbox = await screen.findByRole("listbox", {
      name: "Custom field",
    });

    const mountedOptions = within(listbox).getAllByRole("option");

    expect(mountedOptions.length).toBeGreaterThan(0);
    expect(mountedOptions.length).toBeLessThan(35);

    fireEvent.change(
      screen.getByRole("combobox", { name: "Search custom field" }),
      { target: { value: "087" } }
    );
    fireEvent.click(
      await screen.findByRole("option", { name: /Custom field 087/u })
    );

    const valueInput = screen.getByLabelText("Value");

    fireEvent.change(valueInput, { target: { value: "gold" } });
    fireEvent.submit(valueInput.closest("form") ?? document.body);

    expect(onSearch).toHaveBeenCalledWith({
      fieldKey: "field_087",
      fieldOp: undefined,
      fieldValue: "gold",
    });
  });

  it("resets EditContactDialog state when switching contacts before onExited runs", async () => {
    const GRACE = {
      ...ADA,
      email: "grace@example.com",
      fields: { plan: "starter" },
      id: "cnt_01h455vb4pex5vsknk084sn02r",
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
        HttpResponse.json([PLAN_FIELD])
      ),
      http.get("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.json(contactsPage([ADA, GRACE]))
      )
    );

    renderWithOrganizations(
      <ContactsPage
        onSearch={vi.fn<(next: ContactSearch) => void>()}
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

    const adaPlan = await screen.findByLabelText("Plan");

    fireEvent.change(adaPlan, { target: { value: "unsaved-edit" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(
      screen.getByRole("button", { name: "More for grace@example.com" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Edit contact" })
    );

    const gracePlan = await screen.findByLabelText("Plan");

    expect(gracePlan instanceof HTMLInputElement ? gracePlan.value : "").toBe(
      "starter"
    );
  });

  it("places date and row menu button in distinct stacked areas on phones", async () => {
    server.use(...baseHandlers());

    renderWithOrganizations(
      <ContactsPage
        onSearch={vi.fn<(next: ContactSearch) => void>()}
        organization={organization}
        search={{}}
      />
    );

    const moreBtn = await screen.findByRole("button", {
      name: "More for ada@example.com",
    });

    const row = moreBtn.closest("tr");
    const cells = row?.querySelectorAll("td") ?? [];

    const sideCells = [...cells].filter((cell) => cell.dataset.area === "side");

    expect(sideCells).toHaveLength(1);
    expect(moreBtn.closest("td")?.dataset.area).not.toBe("side");
  });

  it("does not loop when an oversized search query is entered", async () => {
    server.use(...baseHandlers());

    const onSearch = vi.fn<(next: ContactSearch) => void>();

    const ReRenderingHost = () => {
      const [, setTicks] = useState(0);

      return (
        <ContactsPage
          onSearch={(next) => {
            onSearch(next);
            setTicks((count) => count + 1);
          }}
          organization={organization}
          search={{}}
        />
      );
    };

    renderWithOrganizations(<ReRenderingHost />);

    const searchInput = await screen.findByLabelText("Search contacts");

    vi.useFakeTimers();

    try {
      const oversized = `${"a".repeat(260)}@example.com`;

      fireEvent.change(searchInput, { target: { value: oversized } });
      await vi.advanceTimersByTimeAsync(1000);

      expect(onSearch).toHaveBeenCalledOnce();

      const firstArg = onSearch.mock.calls[0]?.[0];

      expect((firstArg?.search ?? "").length).toBeLessThanOrEqual(254);
    } finally {
      vi.useRealTimers();
    }
  });

  it("confirms export with a toast when the CSV endpoint succeeds", async () => {
    let called = false;

    server.use(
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

    fireEvent.click(
      await screen.findByRole("button", { name: "More contact actions" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Export CSV" })
    );

    const dialog = await screen.findByRole("dialog");

    fireEvent.submit(dialog.querySelector("form") ?? dialog);

    await expect(screen.findByText("Exported 1 contact")).resolves.toBeTruthy();
    expect(called).toBeTruthy();
  });
});
