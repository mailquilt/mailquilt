import { Organization } from "@repo/domain";
import { useQueryClient } from "@tanstack/react-query";
import { fireEvent, screen, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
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
  name: "Weekly news",
  subscriptions: { pending: 386, subscribed: 1204, unsubscribed: 52 },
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
  it("shows each list's counts and opens its contacts", async () => {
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
    ).toBe(`/contacts?listId=${NEWS.id}`);
  });

  it("draws every list's make-up to the biggest list's scale", async () => {
    const SMALL = {
      confirmationEmail: CONFIRMATION_EMAIL,
      createdAt: "2026-11-03T09:00:00.000Z",
      doubleOptIn: false,
      id: "lst_01h455vb4pex5vsknk084sn02r",
      name: "Small news",
      subscriptions: { pending: 0, subscribed: 821, unsubscribed: 0 },
    };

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
      screen.findByRole("menuitem", { name: "Double opt-in" })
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
    expect(
      screen.getByRole("menuitem", { name: "Double opt-in" })
    ).toBeTruthy();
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
});
