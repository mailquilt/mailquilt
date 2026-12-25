import { AutomationDraftSchema, Organization } from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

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

const TAG_UNENGAGED = {
  contactCount: 4,
  createdAt: "2026-11-02T09:00:00.000Z",
  id: "tag_01h455vb4pex5vsknk084sn02r",
  name: "Unengaged",
};

const DEFAULT_PROVIDER = {
  bounceMailbox: null,
  createdAt: "2026-11-01T09:00:00.000Z",
  defaultForCampaigns: true,
  defaultForTransactional: false,
  emailsPerMinute: null,
  from: { email: "hello@acme.example", name: "Acme Newsletter" },
  id: "pcn_01h455vb4pex5vsknk084sn02q",
  name: "Postmark Production",
  provider: "smtp",
  signsIn: true,
  smtp: {
    host: "smtp.postmarkapp.com",
    port: 587,
    security: "starttls",
  },
  webhookConfigured: false,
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

const EventReopenHarness = () => {
  const [eventName, setEventName] = useState<string | undefined>("purchase");

  return (
    <>
      <button onClick={() => setEventName(undefined)} type="button">
        Clear event param
      </button>
      <button onClick={() => setEventName("signup")} type="button">
        Open signup event
      </button>
      <AutomationsPage
        initialEventName={eventName}
        organization={organization}
      />
    </>
  );
};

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

const createdAutomationResponse = (
  payload: ReturnType<typeof decodeDraft>
) => ({
  createdAt: "2026-11-15T09:00:00.000Z",
  draftDefinition: {
    ...payload.definition,
    steps: payload.definition.steps.map((step) =>
      step.kind === "send" ? { ...step, document: step.document ?? null } : step
    ),
  },
  id: "aut_01h455vb4pex5vsknk084sn02z",
  name: payload.name,
  providerConnectionId: payload.providerConnectionId ?? null,
  publishedVersion: null,
  publishedVersionId: null,
  status: "draft",
  updatedAt: "2026-11-15T09:00:00.000Z",
});

describe("automations starter blueprints", () => {
  afterEach(() => {
    window.happyDOM?.setViewport({ height: 768, width: 1024 });
  });

  it("shows Browse blueprints in the empty state", async () => {
    server.use(
      ...baseHandlers(),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<AutomationsPage organization={organization} />);

    await expect(
      screen.findByRole("button", { name: "Browse blueprints" })
    ).resolves.toBeTruthy();
    expect(screen.getByRole("button", { name: "New automation" })).toBeTruthy();
  });

  it("shows Browse blueprints in the populated header", async () => {
    server.use(
      ...baseHandlers(),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([ACTIVE_SUMMARY])
      )
    );

    renderWithOrganizations(<AutomationsPage organization={organization} />);

    await expect(
      screen.findByText("New contact welcome")
    ).resolves.toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Browse blueprints" })
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "New automation" })).toBeTruthy();
  });

  it("switches blueprints across the desktop rail with arrow keys and creates a Welcome series draft", async () => {
    window.happyDOM?.setViewport({ height: 900, width: 1440 });
    let createdPayload: ReturnType<typeof decodeDraft> | null = null;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([LIST_ROAST])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([TAG_ENGAGED, TAG_UNENGAGED])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([DEFAULT_PROVIDER])
      ),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([])
      ),
      http.post(
        "*/api/organizations/:organizationId/automations",
        async ({ request }) => {
          createdPayload = decodeDraft(await request.json());

          return HttpResponse.json(createdAutomationResponse(createdPayload), {
            status: 201,
          });
        }
      )
    );

    const router = renderWithOrganizations(
      <AutomationsPage organization={organization} />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Browse blueprints" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Automation blueprints",
    });

    expect(
      within(dialog).getByText(/Postmark Production/u).textContent
    ).toContain("Postmark Production");

    const nav = within(dialog).getByRole("navigation", {
      name: "Automation blueprints",
    });

    const welcomeBtn = within(nav).getByRole("button", {
      name: /Welcome series/u,
    });

    fireEvent.keyDown(welcomeBtn, { key: "ArrowDown" });
    await expect(
      within(dialog).findByRole("heading", { name: "Single welcome email" })
    ).resolves.toBeTruthy();

    fireEvent.keyDown(
      within(nav).getByRole("button", { name: /Single welcome email/u }),
      { key: "Home" }
    );
    await expect(
      within(dialog).findByRole("heading", { name: "Welcome series" })
    ).resolves.toBeTruthy();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create draft" })
    );

    await expect(
      screen.findByText("Created Welcome series")
    ).resolves.toBeTruthy();

    expect({
      pathname: router.state.location.pathname,
      payload: createdPayload,
    }).toMatchObject({
      pathname: "/automations/aut_01h455vb4pex5vsknk084sn02z",
      payload: {
        definition: {
          entryStepId: "send_1",
          trigger: {
            kind: "list_joined",
            listId: LIST_ROAST.id,
            reEntry: "once",
          },
        },
        name: "Welcome series",
        providerConnectionId: DEFAULT_PROVIDER.id,
      },
    });
  });

  it("creates a Re-engagement draft with distinct trigger and target tags and open tracking", async () => {
    window.happyDOM?.setViewport({ height: 900, width: 1440 });
    const captured: ReturnType<typeof decodeDraft>[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([LIST_ROAST])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([TAG_ENGAGED, TAG_UNENGAGED])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([DEFAULT_PROVIDER])
      ),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([ACTIVE_SUMMARY])
      ),
      http.post(
        "*/api/organizations/:organizationId/automations",
        async ({ request }) => {
          const payload = decodeDraft(await request.json());
          captured.push(payload);

          return HttpResponse.json(createdAutomationResponse(payload), {
            status: 201,
          });
        }
      )
    );

    renderWithOrganizations(<AutomationsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Browse blueprints" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Automation blueprints",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: /Re-engagement check-in/u })
    );

    expect(within(dialog).getByText("Trigger tag").textContent).toBe(
      "Trigger tag"
    );
    expect(within(dialog).getByText("Tag to apply").textContent).toBe(
      "Tag to apply"
    );

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create draft" })
    );

    await expect(
      screen.findByText("Created Re-engagement check-in")
    ).resolves.toBeTruthy();

    const createdPayload = captured.at(0);

    const sendStep = createdPayload?.definition.steps.find(
      (step) => step.id === "send_1"
    );

    const addTagStep = createdPayload?.definition.steps.find(
      (step) => step.id === "add_tag_1"
    );

    expect({
      name: createdPayload?.name,
      targetTagId: addTagStep?.kind === "add_tag" ? addTagStep.tagId : null,
      trackOpens: sendStep?.kind === "send" ? sendStep.trackOpens : false,
      trigger: createdPayload?.definition.trigger,
    }).toStrictEqual({
      name: "Re-engagement check-in",
      targetTagId: TAG_UNENGAGED.id,
      trackOpens: true,
      trigger: {
        kind: "tag_added",
        reEntry: "once",
        tagId: TAG_ENGAGED.id,
      },
    });
  });

  it("switches blueprints via the mobile select picker and creates a Product onboarding drip draft", async () => {
    window.happyDOM?.setViewport({ height: 844, width: 390 });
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

          return HttpResponse.json(createdAutomationResponse(createdPayload), {
            status: 201,
          });
        }
      )
    );

    renderWithOrganizations(<AutomationsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Browse blueprints" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Automation blueprints",
    });

    const select = within(dialog).getByLabelText(
      "Choose an automation blueprint"
    );

    fireEvent.change(select, { target: { value: "product-onboarding" } });

    const eventInput = within(dialog).getByLabelText("Event name");
    fireEvent.change(eventInput, { target: { value: "trial_started" } });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create draft" })
    );

    await expect(
      screen.findByText("Created Product onboarding drip")
    ).resolves.toBeTruthy();

    expect(createdPayload).toMatchObject({
      definition: {
        trigger: {
          eventName: "trial_started",
          kind: "event_recorded",
          reEntry: "once",
        },
      },
      name: "Product onboarding drip",
      providerConnectionId: null,
    });
  });

  it("disables Create draft and navigates cleanly to /lists when no lists exist", async () => {
    window.happyDOM?.setViewport({ height: 900, width: 1440 });

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([])
      )
    );

    const router = renderWithOrganizations(
      <AutomationsPage organization={organization} />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Browse blueprints" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Automation blueprints",
    });

    expect(
      within(dialog)
        .getByRole("button", { name: "Create draft" })
        .matches(":disabled")
    ).toBeTruthy();
    expect(
      within(dialog).getByText(/Create a list first to trigger on list join/u)
    ).toBeTruthy();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create a list" })
    );

    expect(router.state.location.pathname).toBe("/lists");
  });

  it("disables Create draft and navigates cleanly to /tags when no tags exist on Re-engagement", async () => {
    window.happyDOM?.setViewport({ height: 900, width: 1440 });

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([LIST_ROAST])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([])
      )
    );

    const router = renderWithOrganizations(
      <AutomationsPage organization={organization} />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Browse blueprints" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Automation blueprints",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: /Re-engagement check-in/u })
    );

    expect(
      within(dialog)
        .getByRole("button", { name: "Create draft" })
        .matches(":disabled")
    ).toBeTruthy();
    expect(
      within(dialog).getByText(
        /Create a tag first to use Re-engagement check-in/u
      )
    ).toBeTruthy();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create a tag" })
    );

    expect(router.state.location.pathname).toBe("/tags");
  });

  it("allows draft creation when no provider is connected and surfaces validation and API errors", async () => {
    window.happyDOM?.setViewport({ height: 900, width: 1440 });
    let shouldFail = true;

    server.use(
      ...baseHandlers(),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([])
      ),
      http.post(
        "*/api/organizations/:organizationId/automations",
        async ({ request }) => {
          if (shouldFail) {
            return HttpResponse.json({ message: "Boom" }, { status: 500 });
          }

          const payload = decodeDraft(await request.json());

          return HttpResponse.json(createdAutomationResponse(payload), {
            status: 201,
          });
        }
      )
    );

    renderWithOrganizations(<AutomationsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Browse blueprints" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Automation blueprints",
    });

    const createButton = within(dialog).getByRole("button", {
      name: "Create draft",
    });

    expect({
      disabled: createButton.matches(":disabled"),
      providerNotice:
        within(dialog).queryByText(
          "No provider connected yet. You can edit the draft and connect one before publishing."
        ) !== null,
    }).toStrictEqual({
      disabled: false,
      providerNotice: true,
    });

    const nameInput = within(dialog).getByLabelText("Automation name");
    fireEvent.change(nameInput, { target: { value: "   " } });
    fireEvent.click(createButton);

    await expect(
      within(dialog).findByText("Enter an automation name.")
    ).resolves.toBeTruthy();
    expect(nameInput.getAttribute("aria-invalid")).toBe("true");

    fireEvent.change(nameInput, { target: { value: "Welcome series" } });
    fireEvent.click(createButton);

    await expect(
      within(dialog).findByText(
        "Mailquilt couldn’t create this draft. Check your connection, then try again."
      )
    ).resolves.toBeTruthy();

    shouldFail = false;
    fireEvent.click(createButton);

    await expect(
      screen.findByText("Created Welcome series")
    ).resolves.toBeTruthy();
  });

  it("keeps the blueprint dialog open when pressing Escape inside an open SearchablePicker", async () => {
    window.happyDOM?.setViewport({ height: 900, width: 1440 });
    server.use(
      ...baseHandlers(),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([DEFAULT_PROVIDER])
      ),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<AutomationsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Browse blueprints" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Automation blueprints",
    });

    fireEvent.click(
      await within(dialog).findByRole("button", { name: /^Trigger list /u })
    );

    const searchInput = await screen.findByRole("combobox", {
      name: "Search trigger list",
    });

    fireEvent.change(searchInput, { target: { value: "roast" } });
    fireEvent.keyDown(searchInput, { key: "Escape" });

    expect({
      dialogStillOpen:
        screen.queryByRole("dialog", { name: "Automation blueprints" }) !==
        null,
      queryCleared:
        searchInput instanceof HTMLInputElement ? searchInput.value : null,
    }).toStrictEqual({
      dialogStillOpen: true,
      queryCleared: "",
    });

    fireEvent.keyDown(searchInput, { key: "Escape" });

    await waitFor(() => {
      expect(
        screen.queryByRole("combobox", { name: "Search trigger list" })
      ).toBeNull();
    });

    expect(
      screen.queryByRole("dialog", { name: "Automation blueprints" })
    ).not.toBeNull();
  });

  it("surfaces supporting query failures with retry while keeping automations visible", async () => {
    let failLists = true;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        failLists
          ? HttpResponse.json({ message: "Boom" }, { status: 500 })
          : HttpResponse.json([LIST_ROAST])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([TAG_ENGAGED])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([DEFAULT_PROVIDER])
      ),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([ACTIVE_SUMMARY])
      )
    );

    renderWithOrganizations(<AutomationsPage organization={organization} />);

    await screen.findByRole("link", { name: "New contact welcome" });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn’t load lists");

    fireEvent.click(screen.getByRole("button", { name: "Browse blueprints" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Automation blueprints",
    });

    expect(
      within(within(dialog).getByRole("alert")).getByText(/Lists didn’t load/u)
    ).toBeTruthy();
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Close automation blueprints",
      })
    );

    failLists = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(screen.queryByText(/Couldn’t load lists/u)).toBeNull();
    });
  });

  it("reopens the New automation dialog when navigated again with a new event query", async () => {
    server.use(
      ...baseHandlers(),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([ACTIVE_SUMMARY])
      )
    );

    renderWithOrganizations(<EventReopenHarness />);

    const firstDialog = await screen.findByRole("dialog", {
      name: "New automation",
    });

    expect(within(firstDialog).getByLabelText("Event name")).toHaveProperty(
      "value",
      "purchase"
    );

    fireEvent.click(
      within(firstDialog).getByRole("button", { name: "Cancel" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear event param" }));
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "New automation" })
      ).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: "Open signup event" }));

    const secondDialog = await screen.findByRole("dialog", {
      name: "New automation",
    });

    expect(within(secondDialog).getByLabelText("Event name")).toHaveProperty(
      "value",
      "signup"
    );
  });

  it("guards concurrent pause requests per row without clearing another row busy state", async () => {
    const secondSummary = {
      ...ACTIVE_SUMMARY,
      id: "aut_01h455vb4pex5vsknk084sn02r",
      name: "Second Series",
    };

    const pausedIds: string[] = [];
    const statuses = new Map<string, "active" | "paused">();
    const firstGate = Promise.withResolvers<undefined>();
    const secondGate = Promise.withResolvers<undefined>();

    server.use(
      ...baseHandlers(),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([
          {
            ...ACTIVE_SUMMARY,
            status: statuses.get(ACTIVE_SUMMARY.id) ?? "active",
          },
          {
            ...secondSummary,
            status: statuses.get(secondSummary.id) ?? "active",
          },
        ])
      ),
      http.post(
        "*/api/organizations/:organizationId/automations/:automationId/pause",
        async ({ params }) => {
          const id = String(params.automationId);
          pausedIds.push(id);

          await (id === ACTIVE_SUMMARY.id
            ? firstGate.promise
            : secondGate.promise);

          statuses.set(id, "paused");

          const base =
            id === ACTIVE_SUMMARY.id ? ACTIVE_SUMMARY : secondSummary;

          return HttpResponse.json({
            createdAt: base.createdAt,
            draftDefinition: {
              entryStepId: null,
              steps: [],
              trigger: {
                kind: "list_joined",
                listId: LIST_ROAST.id,
                reEntry: "once",
              },
            },
            id: base.id,
            name: base.name,
            providerConnectionId: null,
            publishedVersion: null,
            publishedVersionId: null,
            status: "paused",
            updatedAt: base.updatedAt,
          });
        }
      )
    );

    renderWithOrganizations(<AutomationsPage organization={organization} />);

    const firstMenu = await screen.findByRole("button", {
      name: "More actions for New contact welcome",
    });

    const secondMenu = await screen.findByRole("button", {
      name: "More actions for Second Series",
    });

    fireEvent.click(firstMenu);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Pause" }));

    await waitFor(() => {
      expect(firstMenu.getAttribute("aria-busy")).toBe("true");
    });

    fireEvent.click(firstMenu);
    const pauseItem = await screen.findByRole("menuitem", { name: "Pause" });
    fireEvent.click(pauseItem);

    expect({
      pauseDisabled: pauseItem.getAttribute("aria-disabled"),
      pausedIds,
    }).toStrictEqual({
      pauseDisabled: "true",
      pausedIds: [ACTIVE_SUMMARY.id],
    });

    fireEvent.keyDown(pauseItem, { key: "Escape" });

    fireEvent.click(secondMenu);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Pause" }));

    await waitFor(() => {
      expect({
        firstBusy: firstMenu.getAttribute("aria-busy"),
        pausedIds,
        secondBusy: secondMenu.getAttribute("aria-busy"),
      }).toStrictEqual({
        firstBusy: "true",
        pausedIds: [ACTIVE_SUMMARY.id, secondSummary.id],
        secondBusy: "true",
      });
    });

    secondGate.resolve(undefined);

    await waitFor(() => {
      expect({
        firstBusy: firstMenu.getAttribute("aria-busy"),
        secondBusy: secondMenu.getAttribute("aria-busy"),
        secondToast: screen.queryByText("Paused Second Series") !== null,
      }).toStrictEqual({
        firstBusy: "true",
        secondBusy: null,
        secondToast: true,
      });
    });

    firstGate.resolve(undefined);
    await screen.findByText("Paused New contact welcome");

    fireEvent.click(firstMenu);

    const firstResumeItem = await screen.findByRole("menuitem", {
      name: "Resume",
    });

    fireEvent.keyDown(firstResumeItem, { key: "Escape" });

    fireEvent.click(secondMenu);

    const secondResumeItem = await screen.findByRole("menuitem", {
      name: "Resume",
    });

    expect({
      firstBusy: firstMenu.getAttribute("aria-busy"),
      firstResumeDisabled: firstResumeItem.getAttribute("aria-disabled"),
      secondBusy: secondMenu.getAttribute("aria-busy"),
      secondResumeDisabled: secondResumeItem.getAttribute("aria-disabled"),
    }).toStrictEqual({
      firstBusy: null,
      firstResumeDisabled: null,
      secondBusy: null,
      secondResumeDisabled: null,
    });
  });

  it("routes blueprint invalid event error to Event name and focuses it", async () => {
    window.happyDOM?.setViewport({ height: 900, width: 1440 });
    server.use(
      ...baseHandlers(),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([DEFAULT_PROVIDER])
      ),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<AutomationsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Browse blueprints" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Automation blueprints",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: /Product onboarding drip/u })
    );

    const eventInput = await within(dialog).findByLabelText("Event name");
    fireEvent.change(eventInput, { target: { value: "Invalid Event!" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create draft" })
    );

    await expect(
      within(dialog).findByText(
        "Enter an event name using lowercase letters, numbers, dots, underscores, or hyphens."
      )
    ).resolves.toBeTruthy();
    expect(document.activeElement).toBe(eventInput);
  });

  it("reconciles New automation list picker when lists load after a retry", async () => {
    let failLists = true;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        failLists
          ? HttpResponse.json({ message: "Boom" }, { status: 500 })
          : HttpResponse.json([LIST_ROAST])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([TAG_ENGAGED])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([DEFAULT_PROVIDER])
      ),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([ACTIVE_SUMMARY])
      )
    );

    renderWithOrganizations(<AutomationsPage organization={organization} />);

    const alert = await screen.findByRole("alert");
    failLists = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(screen.queryByText(/Couldn’t load lists/u)).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: "New automation" }));

    const dialog = await screen.findByRole("dialog", {
      name: "New automation",
    });

    await waitFor(() => {
      expect(within(dialog).getByText(LIST_ROAST.name)).toBeTruthy();
    });
  });
});
