import { AutomationDraftSchema, Organization } from "@repo/domain";
import { fireEvent, screen, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { AutomationsPage } from "./automations-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);
const decodeDraft = Schema.decodeUnknownSync(AutomationDraftSchema);

const LIST_ROAST = {
  confirmationEmail: {
    body: "Confirm your subscription.",
    buttonLabel: "Confirm",
    providerConnectionId: null,
    subject: "Confirm",
  },
  createdAt: "2026-11-01T09:00:00.000Z",
  doubleOptIn: false,
  id: "lst_01h455vb4pex5vsknk084sn02q",
  lastImportedAt: null,
  lastSentAt: null,
  name: "Morning Roast Dispatch",
  signupFormUrl: null,
  subscriptions: { pending: 0, subscribed: 120, unsubscribed: 0 },
};

const TAG_ENGAGED = {
  contactCount: 12,
  createdAt: "2026-11-01T09:00:00.000Z",
  id: "tag_01h455vb4pex5vsknk084sn02q",
  name: "Engaged",
};

const ACTIVE_SUMMARY = {
  createdAt: "2026-11-10T09:00:00.000Z",
  id: "aut_01h455vb4pex5vsknk084sn02q",
  name: "New contact welcome",
  providerConnectionId: null,
  publishedVersionId: "auv_01h455vb4pex5vsknk084sn02q",
  publishedVersionNumber: 2,
  status: "active",
  triggerKind: "list_joined",
  updatedAt: "2026-11-12T09:00:00.000Z",
};

const PAUSED_SUMMARY = {
  createdAt: "2026-11-08T09:00:00.000Z",
  id: "aut_01h455vb4pex5vsknk084sn02r",
  name: "Post-purchase check-in",
  providerConnectionId: null,
  publishedVersionId: "auv_01h455vb4pex5vsknk084sn02r",
  publishedVersionNumber: 1,
  status: "paused",
  triggerKind: "event_recorded",
  updatedAt: "2026-11-11T09:00:00.000Z",
};

const DRAFT_SUMMARY = {
  createdAt: "2026-11-09T09:00:00.000Z",
  id: "aut_01h455vb4pex5vsknk084sn02s",
  name: "Re-engage quiet readers",
  providerConnectionId: null,
  publishedVersionId: null,
  publishedVersionNumber: null,
  status: "draft",
  triggerKind: "tag_added",
  updatedAt: "2026-11-10T09:00:00.000Z",
};

const ARCHIVED_SUMMARY = {
  createdAt: "2026-10-01T09:00:00.000Z",
  id: "aut_01h455vb4pex5vsknk084sn02t",
  name: "Spring launch waitlist",
  providerConnectionId: null,
  publishedVersionId: "auv_01h455vb4pex5vsknk084sn02t",
  publishedVersionNumber: 3,
  status: "archived",
  triggerKind: "list_joined",
  updatedAt: "2026-10-15T09:00:00.000Z",
};

const baseHandlers = () => [
  http.get("*/api/organizations", () => HttpResponse.json([ACME])),
  http.get("*/api/organizations/:organizationId/lists", () =>
    HttpResponse.json([LIST_ROAST])
  ),
  http.get("*/api/organizations/:organizationId/tags", () =>
    HttpResponse.json([TAG_ENGAGED])
  ),
  http.get("*/api/organizations/:organizationId/contact-fields", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/provider-connections", () =>
    HttpResponse.json([])
  ),
];

describe("automations index page", () => {
  it("shows empty state and creates a new automation draft via dialog", async () => {
    let createdPayload: ReturnType<typeof decodeDraft> | null = null;

    server.use(
      ...baseHandlers(),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([])
      ),
      http.post(
        "*/api/organizations/:organizationId/automations",
        async ({ request }) => {
          createdPayload = decodeDraft(await request.json());

          return HttpResponse.json(
            {
              createdAt: "2026-11-15T09:00:00.000Z",
              draftDefinition: {
                entryStepId: null,
                steps: [],
                trigger: {
                  kind: "list_joined",
                  listId: LIST_ROAST.id,
                  reEntry: "once",
                },
              },
              id: "aut_01h455vb4pex5vsknk084sn02z",
              name: "Welcome flow",
              providerConnectionId: null,
              publishedVersion: null,
              publishedVersionId: null,
              status: "draft",
              updatedAt: "2026-11-15T09:00:00.000Z",
            },
            { status: 201 }
          );
        }
      )
    );

    const router = renderWithOrganizations(
      <AutomationsPage organization={organization} />
    );

    await expect(
      screen.findByRole("heading", { name: "No automations yet" })
    ).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "New automation" }));

    const nameInput = await screen.findByLabelText("Automation name");
    fireEvent.change(nameInput, { target: { value: "Welcome flow" } });
    fireEvent.submit(nameInput.closest("form") ?? document.body);

    await expect(
      screen.findByText("Created Welcome flow")
    ).resolves.toBeTruthy();
    expect(createdPayload).toMatchObject({
      definition: {
        entryStepId: null,
        steps: [],
        trigger: {
          kind: "list_joined",
          listId: LIST_ROAST.id,
          reEntry: "once",
        },
      },
      name: "Welcome flow",
    });
    expect(router.state.location.pathname).toBe(
      "/automations/aut_01h455vb4pex5vsknk084sn02z"
    );
  });

  it("filters automations by status tabs and search", async () => {
    server.use(
      ...baseHandlers(),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([
          ACTIVE_SUMMARY,
          PAUSED_SUMMARY,
          DRAFT_SUMMARY,
          ARCHIVED_SUMMARY,
        ])
      )
    );

    renderWithOrganizations(<AutomationsPage organization={organization} />);

    const table = await screen.findByRole("table", { name: "Automations" });
    expect(within(table).getAllByRole("row")).toHaveLength(5);

    fireEvent.click(screen.getByRole("tab", { name: "Draft" }));
    expect(within(table).getByText("Re-engage quiet readers")).toBeTruthy();
    expect(within(table).queryByText("New contact welcome")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "All" }));
    fireEvent.change(screen.getByLabelText("Filter automations"), {
      target: { value: "welcome" },
    });
    expect(within(table).getByText("New contact welcome")).toBeTruthy();
    expect(within(table).queryByText("Post-purchase check-in")).toBeNull();
  });

  it("supports pausing and archiving automations from row actions", async () => {
    let items = [ACTIVE_SUMMARY, PAUSED_SUMMARY];

    server.use(
      ...baseHandlers(),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json(items)
      ),
      http.post(
        `*/api/organizations/:organizationId/automations/${ACTIVE_SUMMARY.id}/pause`,
        () => {
          items = items.map((item) =>
            item.id === ACTIVE_SUMMARY.id ? { ...item, status: "paused" } : item
          );

          return HttpResponse.json({
            createdAt: ACTIVE_SUMMARY.createdAt,
            draftDefinition: {
              entryStepId: null,
              steps: [],
              trigger: {
                kind: "list_joined",
                listId: LIST_ROAST.id,
                reEntry: "once",
              },
            },
            id: ACTIVE_SUMMARY.id,
            name: ACTIVE_SUMMARY.name,
            providerConnectionId: null,
            publishedVersion: null,
            publishedVersionId: ACTIVE_SUMMARY.publishedVersionId,
            status: "paused",
            updatedAt: ACTIVE_SUMMARY.updatedAt,
          });
        }
      ),
      http.post(
        `*/api/organizations/:organizationId/automations/${PAUSED_SUMMARY.id}/archive`,
        () => {
          items = items.map((item) =>
            item.id === PAUSED_SUMMARY.id
              ? { ...item, status: "archived" }
              : item
          );

          return HttpResponse.json({
            createdAt: PAUSED_SUMMARY.createdAt,
            draftDefinition: {
              entryStepId: null,
              steps: [],
              trigger: {
                eventName: "order_placed",
                kind: "event_recorded",
                reEntry: "once",
              },
            },
            id: PAUSED_SUMMARY.id,
            name: PAUSED_SUMMARY.name,
            providerConnectionId: null,
            publishedVersion: null,
            publishedVersionId: PAUSED_SUMMARY.publishedVersionId,
            status: "archived",
            updatedAt: PAUSED_SUMMARY.updatedAt,
          });
        }
      )
    );

    renderWithOrganizations(<AutomationsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", {
        name: "More actions for New contact welcome",
      })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Pause" }));
    await expect(
      screen.findByText("Paused New contact welcome")
    ).resolves.toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", {
        name: "More actions for Post-purchase check-in",
      })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Archive" }));

    const confirmDialog = await screen.findByRole("alertdialog", {
      name: "Archive automation",
    });

    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "Archive automation" })
    );
    await expect(
      screen.findByText("Archived Post-purchase check-in")
    ).resolves.toBeTruthy();
  });

  it("shows LoadFailed and retries when loading automations fails", async () => {
    let attempts = 0;

    server.use(
      ...baseHandlers(),
      http.get("*/api/organizations/:organizationId/automations", () => {
        attempts += 1;

        if (attempts === 1) {
          return HttpResponse.error();
        }

        return HttpResponse.json([ACTIVE_SUMMARY]);
      })
    );

    renderWithOrganizations(<AutomationsPage organization={organization} />);

    await expect(
      screen.findByText("Your automations didn’t load")
    ).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await expect(
      screen.findByText("New contact welcome")
    ).resolves.toBeTruthy();
  });

  it("opens New automation pre-filled with the event trigger when initialEventName is passed and clears ?event= on dismiss", async () => {
    server.use(
      ...baseHandlers(),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([ACTIVE_SUMMARY])
      )
    );

    const router = renderWithOrganizations(
      <AutomationsPage
        initialEventName="waitlist_submitted"
        organization={organization}
      />,
      { initialEntries: ["/automations?event=waitlist_submitted"] }
    );

    const navigateSpy = vi.spyOn(router, "navigate");

    const dialog = await screen.findByRole("dialog", {
      name: "New automation",
    });

    const eventInput =
      within(dialog).getByLabelText<HTMLInputElement>("Event name");

    expect(eventInput.value).toBe("waitlist_submitted");

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(navigateSpy).toHaveBeenCalledExactlyOnceWith({
      replace: true,
      search: {},
      to: "/automations",
    });
  });

  it("navigates directly to the new automation without clearing ?event= when creating from initialEventName", async () => {
    const createdId = "aut_01h455vb4pex5vsknk084sn02z";

    server.use(
      ...baseHandlers(),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([ACTIVE_SUMMARY])
      ),
      http.post("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json(
          {
            createdAt: "2026-11-15T09:00:00.000Z",
            draftDefinition: {
              entryStepId: null,
              steps: [],
              trigger: {
                eventName: "waitlist_submitted",
                kind: "event_recorded",
                reEntry: "once",
              },
            },
            id: createdId,
            name: "Waitlist welcome",
            providerConnectionId: null,
            publishedVersion: null,
            publishedVersionId: null,
            status: "draft",
            updatedAt: "2026-11-15T09:00:00.000Z",
          },
          { status: 201 }
        )
      )
    );

    const router = renderWithOrganizations(
      <AutomationsPage
        initialEventName="waitlist_submitted"
        organization={organization}
      />,
      { initialEntries: ["/automations?event=waitlist_submitted"] }
    );

    const navigateSpy = vi.spyOn(router, "navigate");
    const navigated = Promise.withResolvers<boolean>();

    const unsubscribe = router.subscribe("onBeforeNavigate", () => {
      navigated.resolve(true);
    });

    try {
      const dialog = await screen.findByRole("dialog", {
        name: "New automation",
      });

      fireEvent.change(within(dialog).getByLabelText("Automation name"), {
        target: { value: "Waitlist welcome" },
      });
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Create automation" })
      );

      await navigated.promise;
      await expect(
        screen.findByText("Created Waitlist welcome")
      ).resolves.toBeTruthy();

      expect(navigateSpy).toHaveBeenCalledExactlyOnceWith({
        params: { automationId: createdId },
        to: "/automations/$automationId",
      });
    } finally {
      unsubscribe();
    }
  });

  it("does not auto-open New automation over LoadFailed when initialEventName is passed", async () => {
    server.use(
      ...baseHandlers(),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json({ message: "Boom" }, { status: 500 })
      )
    );

    renderWithOrganizations(
      <AutomationsPage
        initialEventName="waitlist_submitted"
        organization={organization}
      />,
      { initialEntries: ["/automations?event=waitlist_submitted"] }
    );

    await expect
      .poll(() => screen.queryByText("Your automations didn’t load"))
      .not.toBeNull();
    expect(screen.queryByRole("dialog", { name: "New automation" })).toBeNull();
  });
});
