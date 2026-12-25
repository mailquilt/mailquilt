import { Organization } from "@repo/domain";
import { useQueryClient } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { ListsPage } from "./lists-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const CONFIRMATION_EMAIL = {
  body: "Confirm that you want to receive emails from this list. If you didn’t ask to join, you can ignore this email.",
  buttonLabel: "Confirm subscription",
  providerConnectionId: null,
  subject: "Confirm your subscription",
};

const NEWS = {
  confirmationEmail: CONFIRMATION_EMAIL,
  createdAt: "2026-11-02T09:00:00.000Z",
  doubleOptIn: false,
  id: "lst_01h455vb4pex5vsknk084sn02q",
  lastImportedAt: null,
  lastSentAt: null,
  name: "Weekly news",
  signupFormUrl: "https://pages.mailquilt.app/subscribe/weekly-news",
  subscriptions: { pending: 386, subscribed: 1204, unsubscribed: 52 },
};

const SMALL = {
  confirmationEmail: CONFIRMATION_EMAIL,
  createdAt: "2026-11-03T09:00:00.000Z",
  doubleOptIn: false,
  id: "lst_01h455vb4pex5vsknk084sn02r",
  lastImportedAt: null,
  lastSentAt: null,
  name: "Small news",
  signupFormUrl: null,
  subscriptions: { pending: 0, subscribed: 821, unsubscribed: 0 },
};

const RefreshableLists = () => {
  const queryClient = useQueryClient();

  return (
    <>
      <button
        onClick={() => {
          void queryClient.invalidateQueries();
        }}
        type="button"
      >
        Refresh lists
      </button>
      <ListsPage organization={organization} />
    </>
  );
};

describe("lists page", () => {
  it("shows each list's counts and links each row to its List detail page", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      )
    );

    renderWithOrganizations(<ListsPage organization={organization} />);

    const row = await screen.findByRole("row", { name: /Weekly news/u });

    expect(row.textContent).toContain("1,204");
    expect(row.textContent).toContain("386");
    expect(
      within(row)
        .getByRole("link", { name: "Weekly news" })
        .getAttribute("href")
    ).toBe(`/lists/${NEWS.id}`);
  });

  it("draws every list's make-up to the biggest list's scale", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS, SMALL])
      )
    );

    renderWithOrganizations(<ListsPage organization={organization} />);

    const row = await screen.findByRole("row", { name: /Small news/u });
    const subscribed = row.querySelector('[data-status="subscribed"]');

    expect(
      subscribed instanceof HTMLElement
        ? subscribed.style.getPropertyValue("--mq-share")
        : undefined
    ).toBe("50%");
  });

  it("creates the first list from the empty page", async () => {
    let lists: readonly object[] = [];
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json(lists)
      ),
      http.post("*/api/organizations/:organizationId/lists", () => {
        lists = [NEWS];

        return HttpResponse.json(NEWS, { status: 201 });
      })
    );

    renderWithOrganizations(<ListsPage organization={organization} />);

    await expect(screen.findByText("No lists yet")).resolves.toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New list" }));
    fireEvent.change(await screen.findByLabelText("List name"), {
      target: { value: "Weekly news" },
    });
    fireEvent.submit(
      screen.getByLabelText("List name").closest("form") ?? document.body
    );

    await expect(
      screen.findByText("Created Weekly news")
    ).resolves.toBeTruthy();
    await expect(
      screen.findByRole("row", { name: /Weekly news/u })
    ).resolves.toBeTruthy();
  });

  it("renders Copy signup link only when signupFormUrl is non-null without N+1 requests", async () => {
    let signupFormRequests = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS, SMALL])
      ),
      http.get(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        () => {
          signupFormRequests += 1;

          return HttpResponse.json({}, { status: 500 });
        }
      )
    );

    renderWithOrganizations(<ListsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "More for Weekly news" })
    );

    const newsItems = await screen.findAllByRole("menuitem");

    expect(newsItems.map((item) => item.textContent)).toStrictEqual([
      "View list",
      "Rename",
      "Copy signup link",
      "Delete",
    ]);

    fireEvent.click(screen.getByRole("menuitem", { name: "Copy signup link" }));

    await expect(screen.findByText("Copied signup link")).resolves.toBeTruthy();
    await expect(navigator.clipboard.readText()).resolves.toBe(
      NEWS.signupFormUrl
    );

    fireEvent.click(
      screen.getByRole("button", { name: "More for Small news" })
    );

    const smallItems = await screen.findAllByRole("menuitem");

    expect(smallItems.map((item) => item.textContent)).toStrictEqual([
      "View list",
      "Rename",
      "Delete",
    ]);
    expect(signupFormRequests).toBe(0);
  });

  it("renames a list from the row menu", async () => {
    let currentLists: readonly object[] = [NEWS];
    let renamedPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json(currentLists)
      ),
      http.put(
        "*/api/organizations/:organizationId/lists/:listId",
        async ({ request }) => {
          renamedPayload = await request.json();
          const updated = { ...NEWS, name: "Weekly roast notes" };
          currentLists = [updated];

          return HttpResponse.json(updated);
        }
      )
    );

    renderWithOrganizations(<ListsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "More for Weekly news" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));

    const nameInput = await screen.findByLabelText("List name");

    fireEvent.change(nameInput, { target: { value: "Weekly roast notes" } });
    fireEvent.submit(nameInput.closest("form") ?? document.body);

    await expect(
      screen.findByText("Renamed to Weekly roast notes")
    ).resolves.toBeTruthy();
    expect(renamedPayload).toStrictEqual({
      doubleOptIn: false,
      name: "Weekly roast notes",
    });
  });

  it("handles 409 ListInUse and successful deletion from the row menu", async () => {
    let currentLists: readonly object[] = [NEWS];
    let deleteAttempts = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json(currentLists)
      ),
      http.delete("*/api/organizations/:organizationId/lists/:listId", () => {
        deleteAttempts += 1;

        if (deleteAttempts === 1) {
          return HttpResponse.json(
            {
              _tag: "ListInUse",
              automations: [],
              campaigns: [
                {
                  id: "cmp_01h455vb4pex5vsknk084sn02q",
                  status: "sending",
                  subject: "December roaster’s letter",
                },
              ],
              incomingWebhooks: [],
              segments: [],
            },
            { status: 409 }
          );
        }

        currentLists = [];

        return new HttpResponse(null, { status: 204 });
      })
    );

    renderWithOrganizations(<ListsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "More for Weekly news" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const confirmDialog = await screen.findByRole("dialog", {
      name: "Delete Weekly news?",
    });

    fireEvent.submit(confirmDialog.querySelector("form") ?? document.body);

    await expect(
      screen.findByText("Can’t delete Weekly news yet")
    ).resolves.toBeTruthy();
    expect(
      screen.getByRole("dialog", { name: "Can’t delete Weekly news yet" })
    ).toBe(confirmDialog);
    expect(
      screen.getByRole("link", { name: "Open" }).getAttribute("href")
    ).toBe("/campaigns/cmp_01h455vb4pex5vsknk084sn02q");

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Can’t delete Weekly news yet" })
      ).toBeNull();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "More for Weekly news" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const secondConfirm = await screen.findByRole("dialog", {
      name: "Delete Weekly news?",
    });

    fireEvent.submit(secondConfirm.querySelector("form") ?? document.body);

    await expect(
      screen.findByText("Deleted Weekly news")
    ).resolves.toBeTruthy();
    await expect(screen.findByText("No lists yet")).resolves.toBeTruthy();
  });

  it("shows blocking segments in DeleteListDialog on 409 ListInUse", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.delete("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(
          {
            _tag: "ListInUse",
            automations: [],
            campaigns: [],
            incomingWebhooks: [],
            segments: [
              {
                id: "seg_01h455vb4pex5vsknk084sn02q",
                name: "Active wholesale readers",
              },
            ],
          },
          { status: 409 }
        )
      )
    );

    renderWithOrganizations(<ListsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "More for Weekly news" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const confirmDialog = await screen.findByRole("dialog", {
      name: "Delete Weekly news?",
    });

    fireEvent.submit(confirmDialog.querySelector("form") ?? document.body);

    await expect(
      screen.findByText("Can’t delete Weekly news yet")
    ).resolves.toBeTruthy();
    expect(
      screen.getByRole("dialog", { name: "Can’t delete Weekly news yet" })
    ).toBe(confirmDialog);
    expect(screen.getByText("Active wholesale readers")).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Open" }).getAttribute("href")
    ).toBe("/segments/seg_01h455vb4pex5vsknk084sn02q");
  });

  it("keeps an open row DropdownMenu mounted when a refetch changes the biggest list count", async () => {
    let currentLists = [NEWS];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json(currentLists)
      )
    );

    renderWithOrganizations(<RefreshableLists />);

    const moreTrigger = await screen.findByRole("button", {
      name: "More for Weekly news",
    });

    fireEvent.click(moreTrigger);

    await expect(
      screen.findByRole("menuitem", { name: "View list" })
    ).resolves.toBeTruthy();

    currentLists = [
      {
        ...NEWS,
        subscriptions: { pending: 386, subscribed: 5000, unsubscribed: 52 },
      },
    ];
    fireEvent.click(
      screen.getByRole("button", { hidden: true, name: "Refresh lists" })
    );

    await expect(screen.findAllByText("5,000")).resolves.toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "View list" })).toBeTruthy();
  });

  it("maps RateLimited errors through matchApiError in NewListDialog", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.post("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 12 },
          { status: 429 }
        )
      )
    );

    renderWithOrganizations(<ListsPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "New list" }));

    const nameInput = await screen.findByLabelText("List name");

    fireEvent.change(nameInput, { target: { value: "Weekly news" } });
    fireEvent.submit(nameInput.closest("form") ?? document.body);

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("Too many requests");
    expect(alert.textContent).toContain("12 seconds");
  });

  it("virtualizes 200 lists into a windowed DOM subset and narrows via search", async () => {
    const twoHundred = Array.from({ length: 200 }, (_, index) => ({
      ...NEWS,
      id: `lst_01h455vb4pex5vsknk084s${String(index).padStart(4, "0")}`,
      name: `Audience list ${String(index + 1).padStart(3, "0")}`,
    }));

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json(twoHundred)
      )
    );

    renderWithOrganizations(<ListsPage organization={organization} />);

    const table = await screen.findByRole("table", { name: "Lists" });
    const mountedLinks = within(table).getAllByRole("link");

    expect(mountedLinks.length).toBeGreaterThan(0);
    expect(mountedLinks.length).toBeLessThan(40);

    fireEvent.change(screen.getByLabelText("Search lists"), {
      target: { value: "187" },
    });

    await waitFor(() => {
      const filteredLinks = within(table).getAllByRole("link");

      expect(filteredLinks.map((node) => node.textContent)).toStrictEqual([
        "Audience list 187",
      ]);
    });
  });

  it("shows blocking automations when deleting a list returns 409 ListInUse", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.delete(`*/api/organizations/:organizationId/lists/${NEWS.id}`, () =>
        HttpResponse.json(
          {
            _tag: "ListInUse",
            automations: [
              {
                id: "aut_01h455vb4pex5vsknk084sn02q",
                name: "Welcome series",
                status: "active",
              },
            ],
            campaigns: [],
            incomingWebhooks: [],
            segments: [],
          },
          { status: 409 }
        )
      )
    );

    renderWithOrganizations(<ListsPage organization={organization} />);

    const moreTrigger = await screen.findByRole("button", {
      name: `More for ${NEWS.name}`,
    });

    fireEvent.click(moreTrigger);

    const deleteItem = await screen.findByRole("menuitem", { name: "Delete" });

    fireEvent.click(deleteItem);

    const dialog = await screen.findByRole("dialog", {
      name: `Delete ${NEWS.name}?`,
    });

    fireEvent.submit(dialog.querySelector("form") ?? document.body);

    const blockersList = await screen.findByRole("list", {
      name: "Blocking automations",
    });

    expect(blockersList.textContent).toContain("Welcome series");
    expect(blockersList.textContent).toContain("Active automation");
    expect(
      within(blockersList)
        .getByRole("link", { name: "Open" })
        .getAttribute("href")
    ).toBe("/automations/aut_01h455vb4pex5vsknk084sn02q");
    expect(
      screen.getByText(
        "Active or paused automations still trigger on this list. Archive them or change their trigger first, then try deleting this list again."
      )
    ).toBeDefined();
  });

  it("sets aria-rowindex on virtualized rows and shows delete errors clearly", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS, SMALL])
      ),
      http.delete("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json({ _tag: "ListNotFound" }, { status: 404 })
      )
    );

    renderWithOrganizations(<ListsPage organization={organization} />);

    const firstRow = await screen.findByRole("row", { name: /Weekly news/u });
    const secondRow = screen.getByRole("row", { name: /Small news/u });

    expect([
      firstRow.getAttribute("aria-rowindex"),
      secondRow.getAttribute("aria-rowindex"),
    ]).toStrictEqual(["2", "3"]);

    fireEvent.click(
      screen.getByRole("button", { name: `More for ${NEWS.name}` })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const dialog = await screen.findByRole("dialog", {
      name: `Delete ${NEWS.name}?`,
    });

    fireEvent.submit(dialog.querySelector("form") ?? document.body);

    await expect(
      screen.findByText(
        "This list no longer exists. Someone may have already deleted it."
      )
    ).resolves.toBeDefined();
  });

  it("preserves mobile alertdialog and swipe-ignore guardrails on DeleteListDialog before switching to dialog on 409 ListInUse", async () => {
    window.happyDOM?.setViewport({ height: 844, width: 390 });

    try {
      server.use(
        http.get("*/api/organizations", () => HttpResponse.json([ACME])),
        http.get("*/api/organizations/:organizationId/lists", () =>
          HttpResponse.json([NEWS])
        ),
        http.delete("*/api/organizations/:organizationId/lists/:listId", () =>
          HttpResponse.json(
            {
              _tag: "ListInUse",
              automations: [],
              campaigns: [],
              incomingWebhooks: [],
              segments: [
                {
                  id: "seg_01h455vb4pex5vsknk084sn02q",
                  name: "Active wholesale readers",
                },
              ],
            },
            { status: 409 }
          )
        )
      );

      renderWithOrganizations(<ListsPage organization={organization} />);

      fireEvent.click(
        await screen.findByRole("button", { name: "More for Weekly news" })
      );
      fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

      const confirmDialog = await screen.findByRole("alertdialog", {
        name: "Delete Weekly news?",
      });

      const swipeViewport = confirmDialog.closest<HTMLElement>(
        "[data-base-ui-swipe-ignore]"
      );

      expect(swipeViewport?.dataset.baseUiSwipeIgnore).toBeDefined();

      fireEvent.submit(confirmDialog.querySelector("form") ?? document.body);

      await expect(
        screen.findByRole("dialog", { name: "Can’t delete Weekly news yet" })
      ).resolves.toBe(confirmDialog);
    } finally {
      window.happyDOM?.setViewport({ height: 768, width: 1024 });
    }
  });

  it("shows blocking incoming webhooks when deleting a list returns 409 ListInUse", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.delete(`*/api/organizations/:organizationId/lists/${NEWS.id}`, () =>
        HttpResponse.json(
          {
            _tag: "ListInUse",
            automations: [],
            campaigns: [],
            incomingWebhooks: [
              {
                id: "whk_01h455vb4pex5vsknk084sn02q",
                name: "Typeform signup",
              },
            ],
            segments: [],
          },
          { status: 409 }
        )
      )
    );

    renderWithOrganizations(<ListsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: `More for ${NEWS.name}` })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const dialog = await screen.findByRole("dialog", {
      name: `Delete ${NEWS.name}?`,
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete list" })
    );

    const blockersList = await screen.findByRole("list", {
      name: "Blocking incoming webhooks",
    });

    expect(blockersList.textContent).toContain("Typeform signup");
    expect(blockersList.textContent).toContain("Incoming webhook");
    expect(
      within(blockersList)
        .getByRole("link", { name: "Open" })
        .getAttribute("href")
    ).toBe("/settings/webhooks/whk_01h455vb4pex5vsknk084sn02q");
    expect(
      screen.getByText(
        "Incoming webhooks still map contacts to this list. Update or remove those webhooks first, then try deleting this list again."
      )
    ).toBeDefined();
  });
});
