import { Toasty } from "@cloudflare/kumo";
import { Organization } from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { AccountContext } from "../layout/session-gates.tsx";
import { ACME } from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import {
  emptyContactsPage,
  HOME_CONTACTS,
  makeTestContact,
  makeTestList,
} from "./home.fixture.ts";
import type { TestContactOverrides } from "./home.fixture.ts";
import { TestContactDialog } from "./test-contact-dialog.tsx";

const ORG = Schema.decodeUnknownSync(Organization)(ACME);

const ACCOUNT = {
  email: "ada@example.com",
  id: "u",
  instanceAdmin: false,
  name: "Ada",
} as const;

const renderDialog = (onOpenChange = vi.fn<(open: boolean) => void>()) => {
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <Toasty>
        <AccountContext value={ACCOUNT}>
          <TestContactDialog
            finalFocus={{ current: null }}
            onOpenChange={onOpenChange}
            open
            organization={ORG}
          />
        </AccountContext>
      </Toasty>
    </QueryClientProvider>
  );

  return onOpenChange;
};

describe(TestContactDialog, () => {
  it("reuses an existing single-opt-in Test recipients list and subscribes an existing contact on ContactAlreadyExists", async () => {
    const LIST_ID = "lst_01h455vb4pex5vsknk084sn02r";
    const CONTACT_ID = "cnt_01h455vb4pex5vsknk084sn02r";
    let listCreated = false;
    let addedContacts: unknown;

    server.use(
      http.get(HOME_CONTACTS, ({ request }) => {
        const search = new URL(request.url).searchParams.get("search");

        if (search === "ada@example.com") {
          return HttpResponse.json({
            ...emptyContactsPage(),
            contacts: [makeTestContact({ id: CONTACT_ID })],
            total: 1,
          });
        }

        return HttpResponse.json(emptyContactsPage());
      }),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([makeTestList({ id: LIST_ID })])
      ),
      http.post("*/api/organizations/:organizationId/lists", () => {
        listCreated = true;

        return new HttpResponse(null, { status: 500 });
      }),
      http.post(HOME_CONTACTS, () =>
        HttpResponse.json({ _tag: "ContactAlreadyExists" }, { status: 409 })
      ),
      http.post(
        `*/api/organizations/:organizationId/lists/${LIST_ID}/subscriptions`,
        async ({ request }) => {
          addedContacts = await request.json();

          return HttpResponse.json({
            added: 1,
            alreadySubscribed: 0,
            leftPending: 0,
            leftUnsubscribed: 0,
          });
        }
      )
    );

    const onOpenChange = renderDialog();

    await screen.findByLabelText("List");
    fireEvent.click(screen.getByRole("button", { name: "Add test contact" }));

    await vi.waitFor(() => {
      expect(addedContacts).toStrictEqual({ contactIds: [CONTACT_ID] });
    });
    expect(listCreated).toBeFalsy();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("creates a fresh single-opt-in Test recipients list instead of reusing a double-opt-in one", async () => {
    const DOUBLE_OPT_IN_ID = "lst_01h455vb4pex5vsknk084sn02s";
    const NEW_LIST_ID = "lst_01h455vb4pex5vsknk084sn02t";
    const listPayloads: unknown[] = [];
    const contactPayloads: unknown[] = [];

    server.use(
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([
          makeTestList({ doubleOptIn: true, id: DOUBLE_OPT_IN_ID }),
        ])
      ),
      http.post(
        "*/api/organizations/:organizationId/lists",
        async ({ request }) => {
          listPayloads.push(await request.json());

          return HttpResponse.json(makeTestList({ id: NEW_LIST_ID }), {
            status: 201,
          });
        }
      ),
      http.post(HOME_CONTACTS, async ({ request }) => {
        contactPayloads.push(await request.json());

        return HttpResponse.json(makeTestContact(), { status: 201 });
      })
    );

    renderDialog();

    await screen.findByLabelText("List");
    fireEvent.click(screen.getByRole("button", { name: "Add test contact" }));

    await vi.waitFor(() => {
      expect(listPayloads).toStrictEqual([
        { doubleOptIn: false, name: "Test recipients" },
      ]);
      expect(contactPayloads).toStrictEqual([
        { email: "ada@example.com", listIds: [NEW_LIST_ID], testContact: true },
      ]);
    });
  });

  it("lets the user pick an existing list from the list picker", async () => {
    const EXISTING_LIST_ID = "lst_01h455vb4pex5vsknk084sn02z";
    const contactPayloads: unknown[] = [];

    server.use(
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([
          makeTestList({ id: EXISTING_LIST_ID, name: "VIP Readers" }),
        ])
      ),
      http.post(HOME_CONTACTS, async ({ request }) => {
        contactPayloads.push(await request.json());

        return HttpResponse.json(makeTestContact(), { status: 201 });
      })
    );

    renderDialog();

    const listSelect = await screen.findByLabelText("List");
    fireEvent.click(listSelect);

    const vipOption = await screen.findByRole("option", {
      name: "VIP Readers",
    });

    fireEvent.pointerDown(vipOption, { pointerType: "mouse" });
    fireEvent.pointerUp(vipOption, { pointerType: "mouse" });
    fireEvent.click(vipOption);
    fireEvent.click(screen.getByRole("button", { name: "Add test contact" }));

    await expect
      .poll(() => contactPayloads)
      .toStrictEqual([
        {
          email: "ada@example.com",
          listIds: [EXISTING_LIST_ID],
          testContact: true,
        },
      ]);
  });

  it("shows specific errors and keeps the dialog open for suppressed, opted-out, unsubscribed, and pending contacts", async () => {
    const LIST_ID = "lst_01h455vb4pex5vsknk084sn02w";

    const runCase = async (options: {
      readonly addResult?: {
        readonly leftPending: number;
        readonly leftUnsubscribed: number;
      };
      readonly contactOverrides?: TestContactOverrides;
      readonly expectedText: string;
    }) => {
      server.use(
        http.get("*/api/organizations/:organizationId/lists", () =>
          HttpResponse.json([makeTestList({ id: LIST_ID })])
        ),
        http.get(HOME_CONTACTS, () =>
          HttpResponse.json({
            ...emptyContactsPage(),
            contacts: [makeTestContact(options.contactOverrides)],
            total: 1,
          })
        ),
        http.post(HOME_CONTACTS, () =>
          HttpResponse.json({ _tag: "ContactAlreadyExists" }, { status: 409 })
        ),
        http.post(
          `*/api/organizations/:organizationId/lists/${LIST_ID}/subscriptions`,
          () =>
            HttpResponse.json({
              added: 0,
              alreadySubscribed: 0,
              leftPending: options.addResult?.leftPending ?? 0,
              leftUnsubscribed: options.addResult?.leftUnsubscribed ?? 0,
            })
        )
      );

      renderDialog();

      await screen.findByLabelText("List");
      fireEvent.click(screen.getByRole("button", { name: "Add test contact" }));

      const alert = await screen.findByRole("alert");

      expect(alert.textContent).toBe(options.expectedText);
      expect(
        screen.queryByRole("dialog", { name: "Add a test contact" })
      ).not.toBeNull();
      cleanup();
    };

    await runCase({
      contactOverrides: {
        suppression: {
          createdAt: "2026-12-01T10:00:00.000Z",
          id: "sup_01h455vb4pex5vsknk084sn02q",
          reason: "manual",
        },
      },
      expectedText:
        "This email address is suppressed in this organization and can’t receive test emails. Remove the suppression or use another address.",
    });

    await runCase({
      contactOverrides: { optedOutAt: "2026-12-02T10:00:00.000Z" },
      expectedText:
        "This contact has opted out of emails from this organization and can’t be subscribed. Use another email address.",
    });

    await runCase({
      addResult: { leftPending: 0, leftUnsubscribed: 1 },
      expectedText:
        "This contact previously unsubscribed from Test recipients. Use another email address or pick a different list.",
    });

    await runCase({
      addResult: { leftPending: 1, leftUnsubscribed: 0 },
      expectedText:
        "This contact is still pending confirmation on Test recipients. Confirm their subscription or use another email address.",
    });
  });

  it("shows an error banner when creating the test list fails", async () => {
    server.use(
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.post(
        "*/api/organizations/:organizationId/lists",
        () => new HttpResponse(null, { status: 500 })
      )
    );

    renderDialog();

    await screen.findByText(/create or reuse/iu);
    fireEvent.click(screen.getByRole("button", { name: "Add test contact" }));

    await expect(screen.findByRole("alert")).resolves.toBeTruthy();
    expect(
      screen.getByRole("dialog", { name: "Add a test contact" })
    ).toBeTruthy();
  });

  it("shows loading copy without guessing empty lists and surfaces a retryable error when lists fail to load", async () => {
    let shouldFail = true;
    const LIST_ID = "lst_01h455vb4pex5vsknk084sn02y";

    server.use(
      http.get("*/api/organizations/:organizationId/lists", () => {
        if (shouldFail) {
          return new HttpResponse(null, { status: 500 });
        }

        return HttpResponse.json([
          makeTestList({ id: LIST_ID, name: "Recovered List" }),
        ]);
      })
    );

    renderDialog();

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("Your lists didn’t load");
    expect(screen.queryByText(/create or reuse/iu)).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Add test contact" })
        .hasAttribute("disabled")
    ).toBeTruthy();

    shouldFail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await expect(screen.findByLabelText("List")).resolves.toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Add test contact" })
        .hasAttribute("disabled")
    ).toBeFalsy();
  });
});
