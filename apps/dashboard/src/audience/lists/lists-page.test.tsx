import { useQueryClient } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { AUDIENCE_ORG, makeListFixture } from "../audience.fixture.ts";
import { ListsPage } from "./lists-page.tsx";

const organization = AUDIENCE_ORG;

const NEWS = makeListFixture();

const SMALL = makeListFixture({
  createdAt: "2026-11-03T09:00:00.000Z",
  id: "lst_01h455vb4pex5vsknk084sn02r",
  name: "Small news",
  signupFormUrl: null,
  subscriptions: { pending: 0, subscribed: 821, unsubscribed: 0 },
});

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
  it("shows each list's counts, sets aria-rowindex, and links each row to its List detail page", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS, SMALL])
      )
    );

    renderWithOrganizations(<ListsPage organization={organization} />);

    const row = await screen.findByRole("row", { name: /Weekly news/u });
    const secondRow = screen.getByRole("row", { name: /Small news/u });

    expect(row.textContent).toContain("1,204");
    expect(row.textContent).toContain("386");
    expect([
      row.getAttribute("aria-rowindex"),
      secondRow.getAttribute("aria-rowindex"),
    ]).toStrictEqual(["2", "3"]);
    expect(
      within(row)
        .getByRole("link", { name: "Weekly news" })
        .getAttribute("href")
    ).toBe(`/lists/${NEWS.id}`);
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
      "Rename list",
      "Copy signup link",
      "Delete list",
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
      "Rename list",
      "Delete list",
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
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Rename list" })
    );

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
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete list" })
    );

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
      screen.getByRole("link", { name: /^Open /u }).getAttribute("href")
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
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete list" })
    );

    const secondConfirm = await screen.findByRole("dialog", {
      name: "Delete Weekly news?",
    });

    fireEvent.submit(secondConfirm.querySelector("form") ?? document.body);

    await expect(
      screen.findByText("Deleted Weekly news")
    ).resolves.toBeTruthy();
    await expect(screen.findByText("No lists yet")).resolves.toBeTruthy();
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
});
