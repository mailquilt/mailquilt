import {
  ContactIdSchema,
  List,
  ListIdSchema,
  Organization,
} from "@repo/domain";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { DateTime, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { AddToListDialog } from "../lists/add-to-list-dialog.tsx";
import { AddContactDialog } from "./add-contact-dialog.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const CONTACTS = "*/api/organizations/:organizationId/contacts";

const makeList = (suffix: string, name: string) =>
  Schema.decodeUnknownSync(List)({
    confirmationEmail: {
      body: "Confirm subscription.",
      buttonLabel: "Confirm",
      providerConnectionId: null,
      subject: "Confirm",
    },
    createdAt: DateTime.makeUnsafe("2026-11-02T09:00:00.000Z"),
    doubleOptIn: false,
    id: `lst_01h455vb4pex5vsknk084sn${suffix.padStart(3, "0")}`,
    lastImportedAt: null,
    lastSentAt: null,
    name,
    signupFormUrl: null,
    subscriptions: { pending: 0, subscribed: 5, unsubscribed: 0 },
  });

const NEWS = makeList("02q", "Weekly news");
const UPDATES = makeList("02r", "Product updates");

const ReopenableAddContact = () => {
  const [open, setOpen] = useState(false);

  const [preselected, setPreselected] = useState<readonly (typeof NEWS.id)[]>(
    []
  );

  return (
    <>
      <button
        onClick={() => {
          setPreselected([NEWS.id]);
          setOpen(true);
        }}
        type="button"
      >
        Open with news
      </button>
      <button onClick={() => setOpen(false)} type="button">
        Close dialog
      </button>
      <AddContactDialog
        finalFocus={{ current: null }}
        lists={[NEWS, UPDATES]}
        onOpenChange={setOpen}
        open={open}
        organization={organization}
        preselected={preselected}
      />
    </>
  );
};

const DeferredListsAddToList = () => {
  const [lists, setLists] = useState<readonly (typeof NEWS)[]>([]);

  return (
    <>
      <button onClick={() => setLists([NEWS, UPDATES])} type="button">
        Load lists
      </button>
      <AddToListDialog
        contactIds={[ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q")]}
        finalFocus={{ current: null }}
        lists={lists}
        onOpenChange={() => {}}
        open
        organization={organization}
      />
    </>
  );
};

const renderDialog = () =>
  renderWithOrganizations(
    <AddContactDialog
      finalFocus={{ current: null }}
      lists={[]}
      onOpenChange={() => {}}
      open
      organization={organization}
      preselected={[]}
    />
  );

const submitEmail = async (email: string) => {
  const input = await screen.findByLabelText("Email address");
  fireEvent.change(input, { target: { value: email } });
  fireEvent.submit(input.closest("form") ?? document.body);
};

describe("AddContactDialog error handling", () => {
  it("shows a rate-limit message instead of a connection error when adding a contact is rate limited", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.post(CONTACTS, () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 30 },
          { status: 429 }
        )
      )
    );
    renderDialog();

    await submitEmail("ada@example.com");

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("Too many requests");
    expect(alert.textContent).toContain("30 seconds");
    expect(alert.textContent).not.toContain("Check your connection");
  });

  it("explains when a chosen list was deleted", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.post(CONTACTS, () =>
        HttpResponse.json({ _tag: "ListNotFound" }, { status: 404 })
      )
    );
    renderDialog();

    await submitEmail("ada@example.com");

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("list");
    expect(alert.textContent).not.toContain("Check your connection");
  });

  it("shows server detail for InvalidContactFieldValue and focuses Email on ContactAlreadyExists", async () => {
    let attempt = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.post(CONTACTS, () => {
        attempt += 1;

        if (attempt === 1) {
          return HttpResponse.json(
            {
              _tag: "InvalidContactFieldValue",
              detail: "Plan must be a text value.",
              key: "plan",
            },
            { status: 422 }
          );
        }

        return HttpResponse.json(
          { _tag: "ContactAlreadyExists" },
          { status: 409 }
        );
      })
    );

    renderDialog();

    await submitEmail("ada@example.com");

    await expect(
      screen.findByText("Plan must be a text value.")
    ).resolves.toBeTruthy();

    const emailInput = screen.getByLabelText("Email address");

    fireEvent.submit(emailInput.closest("form") ?? document.body);

    await expect(
      screen.findByText(
        `${organization.name} already has a contact with this address.`
      )
    ).resolves.toBeTruthy();
    expect(document.activeElement).toBe(emailInput);
  });

  it("applies updated preselected lists on open and resets form state on quick reopen", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );

    renderWithOrganizations(<ReopenableAddContact />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Open with news" })
    );

    const newsOption = await screen.findByRole("option", {
      name: /Weekly news/u,
    });

    expect(newsOption.getAttribute("aria-selected")).toBe("true");

    const emailInput = screen.getByLabelText("Email address");

    fireEvent.change(emailInput, { target: { value: "stale@example.com" } });
    fireEvent.click(
      screen.getByRole("button", { hidden: true, name: "Close dialog" })
    );
    fireEvent.click(
      screen.getByRole("button", { hidden: true, name: "Open with news" })
    );

    await waitFor(() => {
      const reopened = screen.getByLabelText("Email address");

      expect(reopened instanceof HTMLInputElement ? reopened.value : "").toBe(
        ""
      );
    });
  });

  it("enforces the 100-list limit when adding a contact", async () => {
    const manyLists = Array.from({ length: 101 }, (_, index) =>
      makeList(String(index).padStart(3, "a"), `List ${index + 1}`)
    );

    const preselected100 = manyLists
      .slice(0, 100)
      .map((item) => ListIdSchema.make(item.id));

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );

    renderWithOrganizations(
      <AddContactDialog
        finalFocus={{ current: null }}
        lists={manyLists}
        onOpenChange={() => {}}
        open
        organization={organization}
        preselected={preselected100}
      />
    );

    const mountedOptions = await screen.findAllByRole("option");

    expect(mountedOptions.length).toBeGreaterThan(0);
    expect(mountedOptions.length).toBeLessThan(35);

    const searchInput = screen.getByRole("combobox", { name: "Search lists" });

    fireEvent.change(searchInput, { target: { value: "List 101" } });

    const extraOption = await screen.findByRole("option", {
      name: /List 101/u,
    });

    fireEvent.click(extraOption);

    expect(extraOption.getAttribute("aria-disabled")).toBe("true");
    expect(extraOption.getAttribute("aria-selected")).not.toBe("true");
  });
});

describe(AddToListDialog, () => {
  it("selects the first available list when lists load after mount and maps RateLimited errors", async () => {
    let submittedListId: string | undefined;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.post(
        "*/api/organizations/:organizationId/lists/:listId/subscriptions",
        ({ params }) => {
          submittedListId = String(params.listId);

          return HttpResponse.json(
            { _tag: "RateLimited", retryAfterSeconds: 15 },
            { status: 429 }
          );
        }
      )
    );

    renderWithOrganizations(<DeferredListsAddToList />);

    fireEvent.click(
      await screen.findByRole("button", { hidden: true, name: "Load lists" })
    );

    const newsOption = await screen.findByRole("option", {
      name: /Weekly news/u,
    });

    fireEvent.submit(newsOption.closest("form") ?? document.body);

    const alert = await screen.findByRole("alert");

    expect(submittedListId).toBe(NEWS.id);
    expect(alert.textContent).toContain("Too many requests");
    expect(alert.textContent).toContain("15 seconds");
  });

  it("labels double opt-in and single opt-in lists in AddContactDialog and AddToListDialog pickers", async () => {
    const doubleOptInList = Schema.decodeUnknownSync(List)({
      ...UPDATES,
      doubleOptIn: true,
    });

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );

    renderWithOrganizations(
      <AddContactDialog
        finalFocus={{ current: null }}
        lists={[NEWS, doubleOptInList]}
        onOpenChange={() => {}}
        open
        organization={organization}
        preselected={[]}
      />
    );

    const singleContactOption = await screen.findByRole("option", {
      name: /Weekly news/u,
    });

    const doubleContactOption = await screen.findByRole("option", {
      name: /Product updates/u,
    });

    expect({
      doubleDetail: doubleContactOption.textContent,
      singleDetail: singleContactOption.textContent,
    }).toStrictEqual({
      doubleDetail: expect.stringContaining("Double opt-in"),
      singleDetail: expect.stringContaining("Single opt-in"),
    });

    cleanup();

    renderWithOrganizations(
      <AddToListDialog
        contactIds={[ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q")]}
        finalFocus={{ current: null }}
        lists={[NEWS, doubleOptInList]}
        onOpenChange={() => {}}
        open
        organization={organization}
      />
    );

    const singleListOption = await screen.findByRole("option", {
      name: /Weekly news/u,
    });

    const doubleListOption = await screen.findByRole("option", {
      name: /Product updates/u,
    });

    expect({
      doubleDetail: doubleListOption.textContent,
      singleDetail: singleListOption.textContent,
    }).toStrictEqual({
      doubleDetail: expect.stringContaining("Double opt-in"),
      singleDetail: expect.stringContaining("Single opt-in"),
    });
  });
});
