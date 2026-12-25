import { Organization, SegmentIdSchema } from "@repo/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { NewSegmentPage, SegmentDetailPage } from "./segment-builder-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const WEEKLY_LIST = {
  confirmationEmail: {
    body: "Confirm",
    buttonLabel: "Confirm",
    providerConnectionId: null,
    subject: "Confirm",
  },
  createdAt: "2026-11-01T09:00:00.000Z",
  doubleOptIn: false,
  id: "lst_01h455vb4pex5vsknk084sn02q",
  lastImportedAt: null,
  lastSentAt: null,
  name: "Weekly Roast",
  signupFormUrl: null,
  subscriptions: { pending: 0, subscribed: 42, unsubscribed: 0 },
};

const WHOLESALE_TAG = {
  contactCount: 14,
  createdAt: "2026-11-01T09:00:00.000Z",
  id: "tag_01h455vb4pex5vsknk084sn02q",
  name: "wholesale",
};

const PLAN_FIELD = {
  createdAt: "2026-11-01T09:00:00.000Z",
  id: "fld_01h455vb4pex5vsknk084sn02q",
  key: "plan",
  name: "Plan",
  type: "text",
};

const ADA_CONTACT = {
  addressFlags: [],
  addressVerificationStatus: null,
  addressVerifiedAt: null,
  createdAt: "2026-11-10T09:00:00.000Z",
  email: "ada@lovelace.example",
  engagement: {
    bounced: 0,
    clicked: 2,
    complained: 0,
    lastClickedAt: "2026-12-15T09:00:00.000Z",
    lastOpenedAt: "2026-12-16T09:00:00.000Z",
    lastSentAt: "2026-12-15T08:00:00.000Z",
    opened: 5,
    sent: 6,
    unsubscribed: 0,
  },
  fields: { plan: "Pro" },
  id: "cnt_01h455vb4pex5vsknk084sn02q",
  optedOutAt: null,
  subscriptions: [
    {
      consentSource: "member",
      consentedAt: "2026-11-10T09:00:00.000Z",
      createdAt: "2026-11-10T09:00:00.000Z",
      listId: WEEKLY_LIST.id,
      listName: WEEKLY_LIST.name,
      status: "subscribed",
      updatedAt: "2026-11-10T09:00:00.000Z",
    },
  ],
  suppression: null,
  tags: [{ id: WHOLESALE_TAG.id, name: WHOLESALE_TAG.name }],
};

const SAVED_SEGMENT = {
  createdAt: "2026-12-01T09:00:00.000Z",
  definition: {
    match: "all" as const,
    rules: [
      {
        kind: "list_subscription" as const,
        listId: WEEKLY_LIST.id,
        operator: "subscribed" as const,
      },
      {
        kind: "group" as const,
        match: "any" as const,
        rules: [
          {
            kind: "tag" as const,
            operator: "has" as const,
            tagId: WHOLESALE_TAG.id,
          },
          {
            fieldKey: "plan",
            kind: "field" as const,
            operator: "eq" as const,
            value: "Pro",
          },
        ],
      },
    ],
  },
  id: "seg_01h455vb4pex5vsknk084sn02q",
  name: "Active wholesale readers",
  updatedAt: "2026-12-18T09:00:00.000Z",
};

const mockBuilderEndpoints = () => [
  http.get("*/api/organizations", () => HttpResponse.json([ACME])),
  http.get("*/api/organizations/:organizationId/lists", () =>
    HttpResponse.json([WEEKLY_LIST])
  ),
  http.get("*/api/organizations/:organizationId/tags", () =>
    HttpResponse.json([WHOLESALE_TAG])
  ),
  http.get("*/api/organizations/:organizationId/contact-fields", () =>
    HttpResponse.json([PLAN_FIELD])
  ),
  http.get("*/api/organizations/:organizationId/segments", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/incoming-webhooks", () =>
    HttpResponse.json([])
  ),
  http.post("*/api/organizations/:organizationId/segments/preview", () =>
    HttpResponse.json({
      contacts: [ADA_CONTACT],
      emailable: 1,
      next: null,
      previous: null,
      start: 0,
      total: 1,
    })
  ),
];

describe("Segment builder pages", () => {
  it("creates a new segment with live preview and navigates to its detail page", async () => {
    let createdPayload: unknown;

    server.use(
      ...mockBuilderEndpoints(),
      http.post(
        "*/api/organizations/:organizationId/segments",
        async ({ request }) => {
          createdPayload = await request.json();

          return HttpResponse.json(SAVED_SEGMENT, { status: 201 });
        }
      )
    );

    const router = renderWithOrganizations(
      <NewSegmentPage organization={organization} />
    );

    await expect(
      screen.findByRole("link", { name: "ada@lovelace.example" })
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        "1 emailable (subscribed to at least one list; excludes suppressed and opted-out)"
      )
    ).toBeDefined();
    expect(screen.getByText("1 of 25 rules")).toBeDefined();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Weekly subscribers" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    expect(screen.getByText("2 of 25 rules")).toBeDefined();

    const valueInput = screen.getByLabelText("Value");
    fireEvent.change(valueInput, { target: { value: "@example.com" } });

    fireEvent.click(screen.getByRole("button", { name: "Save segment" }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/segments/${SAVED_SEGMENT.id}`
      )
    );

    expect(createdPayload).toStrictEqual({
      definition: {
        match: "all",
        rules: [
          {
            kind: "list_subscription",
            listId: WEEKLY_LIST.id,
            operator: "subscribed",
          },
          {
            kind: "group",
            match: "any",
            rules: [
              {
                kind: "email",
                operator: "contains",
                value: "@example.com",
              },
            ],
          },
        ],
      },
      name: "Weekly subscribers",
    });
  });

  it("loads an existing segment with nested sub-groups and updates it", async () => {
    let updatedPayload: unknown;

    server.use(
      ...mockBuilderEndpoints(),
      http.get("*/api/organizations/:organizationId/segments/:segmentId", () =>
        HttpResponse.json(SAVED_SEGMENT)
      ),
      http.put(
        "*/api/organizations/:organizationId/segments/:segmentId",
        async ({ request }) => {
          updatedPayload = await request.json();

          return HttpResponse.json({
            ...SAVED_SEGMENT,
            name: "Renamed wholesale readers",
          });
        }
      )
    );

    renderWithOrganizations(
      <SegmentDetailPage
        organization={organization}
        segmentId={SegmentIdSchema.make(SAVED_SEGMENT.id)}
      />
    );

    await expect(
      screen.findByDisplayValue("Active wholesale readers")
    ).resolves.toBeDefined();
    expect(screen.getByText("3 of 25 rules")).toBeDefined();
    await expect(
      screen.findByRole("link", { name: "ada@lovelace.example" })
    ).resolves.toBeDefined();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Renamed wholesale readers" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save segment" }));

    await expect(
      screen.findByText("Saved Renamed wholesale readers")
    ).resolves.toBeDefined();
    expect(updatedPayload).toMatchObject({
      name: "Renamed wholesale readers",
    });
  });

  it("surfaces blocking active Campaigns on 409 SegmentInUse from the detail Delete button", async () => {
    server.use(
      ...mockBuilderEndpoints(),
      http.get("*/api/organizations/:organizationId/segments/:segmentId", () =>
        HttpResponse.json(SAVED_SEGMENT)
      ),
      http.delete(
        "*/api/organizations/:organizationId/segments/:segmentId",
        () =>
          HttpResponse.json(
            {
              _tag: "SegmentInUse",
              campaigns: [
                {
                  id: "cmp_01h455vb4pex5vsknk084sn02q",
                  status: "scheduled",
                  subject: "December wholesale restock",
                },
              ],
            },
            { status: 409 }
          )
      )
    );

    renderWithOrganizations(
      <SegmentDetailPage
        organization={organization}
        segmentId={SegmentIdSchema.make(SAVED_SEGMENT.id)}
      />
    );

    await screen.findByDisplayValue("Active wholesale readers");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Delete “Active wholesale readers”?",
    });

    fireEvent.submit(dialog.querySelector("form") ?? document.body);

    await expect(
      screen.findByText("Can’t delete “Active wholesale readers”")
    ).resolves.toBeDefined();
    expect(screen.getByText("December wholesale restock")).toBeDefined();
  });

  it("builds an event predicate with time window toggle, property filter add/remove, live preview, and save", async () => {
    const previewPayloads: unknown[] = [];
    let createdPayload: unknown;

    server.use(
      http.post(
        "*/api/organizations/:organizationId/segments/preview",
        async ({ request }) => {
          previewPayloads.push(await request.json());

          return HttpResponse.json({
            contacts: [ADA_CONTACT],
            emailable: 1,
            next: null,
            previous: null,
            start: 0,
            total: 1,
          });
        }
      ),
      http.post(
        "*/api/organizations/:organizationId/segments",
        async ({ request }) => {
          createdPayload = await request.json();

          return HttpResponse.json(
            {
              ...SAVED_SEGMENT,
              name: "Recent wholesale buyers",
            },
            { status: 201 }
          );
        }
      ),
      ...mockBuilderEndpoints()
    );

    renderWithOrganizations(<NewSegmentPage organization={organization} />);

    await screen.findByRole("link", { name: "ada@lovelace.example" });

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Recent wholesale buyers" },
    });

    fireEvent.click(screen.getByRole("button", { name: /^Attribute /u }));
    fireEvent.change(
      screen.getByRole("combobox", { name: "Search attribute" }),
      {
        target: { value: "Event" },
      }
    );
    fireEvent.click(await screen.findByRole("option", { name: "Event" }));

    const eventNameInput = screen.getByLabelText("Event name");
    expect(eventNameInput.getAttribute("placeholder")).toBe(
      "e.g. order_placed"
    );

    fireEvent.change(eventNameInput, { target: { value: "order_placed" } });

    fireEvent.click(screen.getByRole("button", { name: /^Time window /u }));
    fireEvent.click(await screen.findByRole("option", { name: "Within last" }));

    fireEvent.change(screen.getByLabelText("Days"), {
      target: { value: "14" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Filter by property" }));
    expect(
      screen.getAllByRole("button", { name: "Remove condition" })
    ).toHaveLength(1);

    fireEvent.change(screen.getByLabelText("Property name"), {
      target: { value: "plan" },
    });
    fireEvent.change(screen.getByLabelText("Property value"), {
      target: { value: "wholesale" },
    });

    await waitFor(() => {
      expect(previewPayloads).toContainEqual({
        definition: {
          match: "all",
          rules: [
            {
              eventName: "order_placed",
              kind: "event",
              operator: "occurred",
              property: { key: "plan", value: "wholesale" },
              withinDays: 14,
            },
          ],
        },
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Remove property" }));
    fireEvent.click(screen.getByRole("button", { name: /^Time window /u }));
    fireEvent.click(await screen.findByRole("option", { name: "Any time" }));

    expect({
      daysInput: screen.queryByLabelText("Days"),
      filterButtonVisible:
        screen.queryByRole("button", { name: "Filter by property" }) !== null,
      propertyNameInput: screen.queryByLabelText("Property name"),
    }).toStrictEqual({
      daysInput: null,
      filterButtonVisible: true,
      propertyNameInput: null,
    });

    fireEvent.click(screen.getByRole("button", { name: /^Operator /u }));
    fireEvent.click(
      await screen.findByRole("option", { name: "has not occurred" })
    );

    fireEvent.click(screen.getByRole("button", { name: "Save segment" }));

    await waitFor(() => {
      expect(createdPayload).toStrictEqual({
        definition: {
          match: "all",
          rules: [
            {
              eventName: "order_placed",
              kind: "event",
              operator: "not_occurred",
            },
          ],
        },
        name: "Recent wholesale buyers",
      });
    });
  });

  it("shows inline field errors and a top banner on invalid event rules and pauses preview", async () => {
    let previewCalls = 0;
    let createCalls = 0;

    server.use(
      http.post("*/api/organizations/:organizationId/segments/preview", () => {
        previewCalls += 1;

        return HttpResponse.json({
          contacts: [ADA_CONTACT],
          emailable: 1,
          next: null,
          previous: null,
          start: 0,
          total: 1,
        });
      }),
      http.post("*/api/organizations/:organizationId/segments", () => {
        createCalls += 1;

        return HttpResponse.json(SAVED_SEGMENT, { status: 201 });
      }),
      ...mockBuilderEndpoints()
    );

    renderWithOrganizations(<NewSegmentPage organization={organization} />);

    await screen.findByRole("link", { name: "ada@lovelace.example" });

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Invalid event check" },
    });

    fireEvent.click(screen.getByRole("button", { name: /^Attribute /u }));
    fireEvent.change(
      screen.getByRole("combobox", { name: "Search attribute" }),
      {
        target: { value: "Event" },
      }
    );
    fireEvent.click(await screen.findByRole("option", { name: "Event" }));

    const callsBeforeInvalidEdit = previewCalls;

    const eventNameInput = screen.getByLabelText("Event name");
    fireEvent.change(eventNameInput, { target: { value: "Order Placed!" } });

    fireEvent.click(screen.getByRole("button", { name: /^Time window /u }));
    fireEvent.click(await screen.findByRole("option", { name: "Within last" }));
    const daysInput = screen.getByLabelText("Days");
    fireEvent.change(daysInput, { target: { value: "4000" } });

    fireEvent.click(screen.getByRole("button", { name: "Filter by property" }));
    fireEvent.change(screen.getByLabelText("Property name"), {
      target: { value: "plan" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Save segment" }));

    expect({
      daysInvalid: daysInput.getAttribute("aria-invalid"),
      eventNameInvalid: eventNameInput.getAttribute("aria-invalid"),
      propertyValueInvalid: screen
        .getByLabelText("Property value")
        .getAttribute("aria-invalid"),
    }).toStrictEqual({
      daysInvalid: "true",
      eventNameInvalid: "true",
      propertyValueInvalid: "true",
    });

    expect({
      bannerVisible:
        screen.queryByText(
          "Fix the highlighted event rules before saving this segment."
        ) !== null,
      previewPaused:
        screen.queryByText("Finish the rules above to preview") !== null,
      propertyValueErrorVisible:
        screen.queryByText(
          "Enter a value for the property filter, or remove the property filter."
        ) !== null,
    }).toStrictEqual({
      bannerVisible: true,
      previewPaused: true,
      propertyValueErrorVisible: true,
    });

    expect({ createCalls, previewCalls }).toStrictEqual({
      createCalls: 0,
      previewCalls: callsBeforeInvalidEdit,
    });
  });

  it("loads an existing event-based segment, edits it, and saves a lossless round-trip", async () => {
    let updatedPayload: unknown;

    const eventSegment = {
      createdAt: "2026-12-01T09:00:00.000Z",
      definition: {
        match: "all" as const,
        rules: [
          {
            eventName: "order_placed",
            kind: "event" as const,
            operator: "occurred" as const,
            property: { key: "tier", value: 2 },
            withinDays: 30,
          },
          {
            eventName: "churn_requested",
            kind: "event" as const,
            operator: "not_occurred" as const,
            withinDays: 90,
          },
        ],
      },
      id: "seg_01h455vb4pex5vsknk084sn02r",
      name: "Active wholesale buyers",
      updatedAt: "2026-12-18T09:00:00.000Z",
    };

    server.use(
      ...mockBuilderEndpoints(),
      http.get("*/api/organizations/:organizationId/segments/:segmentId", () =>
        HttpResponse.json(eventSegment)
      ),
      http.put(
        "*/api/organizations/:organizationId/segments/:segmentId",
        async ({ request }) => {
          updatedPayload = await request.json();

          return HttpResponse.json(eventSegment);
        }
      )
    );

    renderWithOrganizations(
      <SegmentDetailPage
        organization={organization}
        segmentId={SegmentIdSchema.make(eventSegment.id)}
      />
    );

    await screen.findByDisplayValue("Active wholesale buyers");
    expect({
      days: screen
        .getAllByLabelText("Days")
        .map((input) => input.getAttribute("value")),
      eventNames: screen
        .getAllByLabelText("Event name")
        .map((input) => input.getAttribute("value")),
      propertyKey: screen.getByLabelText("Property name").getAttribute("value"),
      propertyValue: screen
        .getByLabelText("Property value")
        .getAttribute("value"),
    }).toStrictEqual({
      days: ["30", "90"],
      eventNames: ["order_placed", "churn_requested"],
      propertyKey: "tier",
      propertyValue: "2",
    });

    fireEvent.click(
      screen.getByRole("button", { name: /^Property value type /u })
    );
    fireEvent.click(await screen.findByRole("option", { name: "Boolean" }));
    fireEvent.click(screen.getByRole("button", { name: "Save segment" }));

    await expect(
      screen.findByText("Saved Active wholesale buyers")
    ).resolves.toBeDefined();
    expect(updatedPayload).toStrictEqual({
      definition: {
        match: "all",
        rules: [
          {
            eventName: "order_placed",
            kind: "event",
            operator: "occurred",
            property: { key: "tier", value: true },
            withinDays: 30,
          },
          {
            eventName: "churn_requested",
            kind: "event",
            operator: "not_occurred",
            withinDays: 90,
          },
        ],
      },
      name: "Active wholesale buyers",
    });
  });

  it("transfers focus cleanly when toggling Filter by property and Remove property", async () => {
    server.use(...mockBuilderEndpoints());

    renderWithOrganizations(<NewSegmentPage organization={organization} />);

    await screen.findByRole("link", { name: "ada@lovelace.example" });

    fireEvent.click(screen.getByRole("button", { name: /^Attribute /u }));
    fireEvent.change(
      screen.getByRole("combobox", { name: "Search attribute" }),
      {
        target: { value: "Event" },
      }
    );
    fireEvent.click(await screen.findByRole("option", { name: "Event" }));

    const addPropertyButton = await screen.findByRole("button", {
      name: "Filter by property",
    });

    addPropertyButton.focus();
    fireEvent.click(addPropertyButton);

    const propertyNameInput = await screen.findByLabelText("Property name");

    expect(document.activeElement).toBe(propertyNameInput);

    const removePropertyButton = screen.getByRole("button", {
      name: "Remove property",
    });

    removePropertyButton.focus();
    fireEvent.click(removePropertyButton);

    const restoredAddButton = await screen.findByRole("button", {
      name: "Filter by property",
    });

    expect(document.activeElement).toBe(restoredAddButton);
  });

  it("renders LoadFailed when custom fields fail to load instead of showing Deleted field", async () => {
    let failFields = true;

    server.use(...mockBuilderEndpoints());
    server.use(
      http.get("*/api/organizations/:organizationId/segments/:segmentId", () =>
        HttpResponse.json(SAVED_SEGMENT)
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () => {
        if (failFields) {
          return HttpResponse.json({ _tag: "InternalError" }, { status: 500 });
        }

        return HttpResponse.json([PLAN_FIELD]);
      })
    );

    renderWithOrganizations(
      <SegmentDetailPage
        organization={organization}
        segmentId={SegmentIdSchema.make(SAVED_SEGMENT.id)}
      />
    );

    await screen.findByText("Couldn’t load custom fields");
    expect(screen.queryByText("Deleted field")).toBeNull();

    failFields = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await screen.findByDisplayValue("Active wholesale readers");
    expect(
      screen.getByRole("link", { name: "Use in campaign" }).getAttribute("href")
    ).toBe(`/campaigns/new?segmentId=${SAVED_SEGMENT.id}`);
  });

  it("provides event name suggestions from saved segments and incoming webhooks", async () => {
    server.use(...mockBuilderEndpoints());
    server.use(
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([
          {
            ...SAVED_SEGMENT,
            definition: {
              match: "all",
              rules: [
                {
                  eventName: "order_placed",
                  kind: "event",
                  operator: "occurred",
                },
              ],
            },
          },
        ])
      ),
      http.get("*/api/organizations/:organizationId/incoming-webhooks", () =>
        HttpResponse.json([
          {
            authHeader: null,
            authMode: "hmac-custom",
            captureMode: false,
            createdAt: "2026-12-01T09:00:00.000Z",
            enabled: true,
            endpointUrl: "https://mailquilt.test/wh",
            id: "whk_01h455vb4pex5vsknk084sn02q",
            lastReceivedAt: null,
            mapping: {
              customFields: {},
              dynamicTagPath: null,
              emailPath: "email",
              event: { name: "signup_completed", properties: {} },
              listId: null,
              tagIds: [],
            },
            name: "Signups",
            sampleCount: 0,
            updatedAt: "2026-12-01T09:00:00.000Z",
          },
        ])
      )
    );

    renderWithOrganizations(<NewSegmentPage organization={organization} />);

    await screen.findByRole("link", { name: "ada@lovelace.example" });

    fireEvent.click(screen.getByRole("button", { name: /^Attribute /u }));
    fireEvent.change(
      screen.getByRole("combobox", { name: "Search attribute" }),
      { target: { value: "Event" } }
    );
    fireEvent.click(await screen.findByRole("option", { name: "Event" }));

    await waitFor(() => {
      const listId = screen.getByLabelText("Event name").getAttribute("list");

      const datalist =
        listId === null ? null : document.querySelector(`#${listId}`);

      const options = [...(datalist?.querySelectorAll("option") ?? [])].map(
        (option) => option.getAttribute("value")
      );

      expect(options).toStrictEqual(["order_placed", "signup_completed"]);
    });
  });

  it("does not request incoming webhooks when signed in as a member", async () => {
    const memberOrg = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      role: "member",
    });

    let webhookRequests = 0;

    server.use(
      ...mockBuilderEndpoints(),
      http.get("*/api/organizations/:organizationId/incoming-webhooks", () => {
        webhookRequests += 1;

        return HttpResponse.json([]);
      })
    );

    renderWithOrganizations(<NewSegmentPage organization={memberOrg} />);

    await screen.findByRole("link", { name: "ada@lovelace.example" });

    fireEvent.click(screen.getByRole("button", { name: /^Attribute /u }));
    fireEvent.change(
      screen.getByRole("combobox", { name: "Search attribute" }),
      { target: { value: "Event" } }
    );
    fireEvent.click(await screen.findByRole("option", { name: "Event" }));
    await screen.findByLabelText("Event name");

    expect(webhookRequests).toBe(0);
  });

  it("focuses the segment name input when saving without a name", async () => {
    server.use(...mockBuilderEndpoints());

    renderWithOrganizations(<NewSegmentPage organization={organization} />);

    await screen.findByRole("link", { name: "ada@lovelace.example" });

    fireEvent.click(screen.getByRole("button", { name: "Save segment" }));

    const nameInput = screen.getByLabelText("Name");

    expect(nameInput.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(nameInput);
  });

  it("focuses the first invalid event input when saving with invalid event rules", async () => {
    server.use(...mockBuilderEndpoints());

    renderWithOrganizations(<NewSegmentPage organization={organization} />);

    await screen.findByRole("link", { name: "ada@lovelace.example" });

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Event check" },
    });

    fireEvent.click(screen.getByRole("button", { name: /^Attribute /u }));
    fireEvent.change(
      screen.getByRole("combobox", { name: "Search attribute" }),
      { target: { value: "Event" } }
    );
    fireEvent.click(await screen.findByRole("option", { name: "Event" }));

    const eventNameInput = screen.getByLabelText("Event name");

    fireEvent.change(eventNameInput, { target: { value: "Bad Event!" } });
    fireEvent.click(screen.getByRole("button", { name: "Save segment" }));

    await waitFor(() => {
      expect(document.activeElement).toBe(eventNameInput);
    });
  });

  it("focuses a non-empty invalid days rule when saving", async () => {
    server.use(...mockBuilderEndpoints());

    renderWithOrganizations(<NewSegmentPage organization={organization} />);

    await screen.findByRole("link", { name: "ada@lovelace.example" });

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Invalid days check" },
    });

    fireEvent.click(screen.getByRole("button", { name: /^Attribute /u }));
    fireEvent.change(
      screen.getByRole("combobox", { name: "Search attribute" }),
      { target: { value: "Last opened" } }
    );
    fireEvent.click(await screen.findByRole("option", { name: "Last opened" }));

    const daysInput = screen.getByLabelText("Days");

    fireEvent.change(daysInput, { target: { value: "4000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save segment" }));

    await waitFor(() => {
      expect(daysInput.getAttribute("aria-invalid")).toBe("true");
      expect(document.activeElement).toBe(daysInput);
    });
  });

  it("focuses an empty tag picker rule when saving", async () => {
    server.use(...mockBuilderEndpoints());
    server.use(
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<NewSegmentPage organization={organization} />);

    await screen.findByRole("link", { name: "ada@lovelace.example" });

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Empty tag check" },
    });

    fireEvent.click(screen.getByRole("button", { name: /^Attribute /u }));
    fireEvent.change(
      screen.getByRole("combobox", { name: "Search attribute" }),
      { target: { value: "Tag" } }
    );
    fireEvent.click(await screen.findByRole("option", { name: "Tag" }));

    const tagPicker = screen.getByRole("button", { name: /^Tag /u });

    fireEvent.click(screen.getByRole("button", { name: "Save segment" }));

    await waitFor(() => {
      expect(tagPicker.dataset.invalid).toBe("");
      expect(document.activeElement).toBe(tagPicker);
    });
  });

  it("focuses an earlier invalid non-event rule before a later invalid event rule", async () => {
    server.use(...mockBuilderEndpoints());

    renderWithOrganizations(<NewSegmentPage organization={organization} />);

    await screen.findByRole("link", { name: "ada@lovelace.example" });

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "DOM order check" },
    });

    fireEvent.click(screen.getByRole("button", { name: /^Attribute /u }));
    fireEvent.change(
      screen.getByRole("combobox", { name: "Search attribute" }),
      { target: { value: "Last opened" } }
    );
    fireEvent.click(await screen.findByRole("option", { name: "Last opened" }));

    const daysInput = screen.getByLabelText("Days");

    fireEvent.change(daysInput, { target: { value: "4000" } });

    await waitFor(() => {
      expect(
        screen.queryByRole("combobox", { name: "Search attribute" })
      ).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: "Add condition" }));

    const attributeButtons = screen.getAllByRole("button", {
      name: /^Attribute /u,
    });

    fireEvent.click(attributeButtons[1] ?? document.body);
    fireEvent.change(
      screen.getByRole("combobox", { name: "Search attribute" }),
      { target: { value: "Event" } }
    );
    fireEvent.click(await screen.findByRole("option", { name: "Event" }));

    const eventNameInput = screen.getByLabelText("Event name");

    fireEvent.change(eventNameInput, { target: { value: "Bad Event!" } });
    fireEvent.click(screen.getByRole("button", { name: "Save segment" }));

    await waitFor(() => {
      expect(daysInput.getAttribute("aria-invalid")).toBe("true");
      expect(eventNameInput.getAttribute("aria-invalid")).toBe("true");
      expect(document.activeElement).toBe(daysInput);
    });
  });

  it("renders a single Save segment button at the bottom of the form on narrow viewports", async () => {
    window.happyDOM?.setViewport({ height: 844, width: 390 });

    try {
      server.use(...mockBuilderEndpoints());

      renderWithOrganizations(<NewSegmentPage organization={organization} />);

      await screen.findByRole("link", { name: "ada@lovelace.example" });

      const saveButtons = screen.getAllByRole("button", {
        name: "Save segment",
      });

      expect(saveButtons).toHaveLength(1);
      expect(saveButtons[0]?.closest(".mq-form-end")).not.toBeNull();
    } finally {
      window.happyDOM?.setViewport({ height: 768, width: 1024 });
    }
  });

  it("clears stale save error on edit, warns when supporting suggestion queries fail, and drops stale preview when rules become invalid", async () => {
    server.use(
      http.get("*/api/organizations/:organizationId/incoming-webhooks", () =>
        HttpResponse.json(
          { _tag: "InsufficientRole", required: "admin" },
          { status: 403 }
        )
      ),
      http.post("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json(
          {
            _tag: "InvalidSegmentDefinition",
            detail: "Server rejected segment.",
          },
          { status: 422 }
        )
      ),
      ...mockBuilderEndpoints()
    );

    renderWithOrganizations(<NewSegmentPage organization={organization} />);

    await screen.findByText(
      /Couldn’t load event name suggestions from incoming webhooks/u
    );
    await screen.findByRole("link", { name: "ada@lovelace.example" });

    const nameInput = screen.getByLabelText("Name");

    fireEvent.change(nameInput, { target: { value: "Broken segment" } });
    fireEvent.click(screen.getByRole("button", { name: "Save segment" }));

    await screen.findByText("Server rejected segment.");

    fireEvent.change(nameInput, { target: { value: "Fixed segment" } });
    expect(screen.queryByText("Server rejected segment.")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Add condition" }));
    await screen.findByText(/Finish the rules above to preview/u);
    expect(
      screen.queryByRole("link", { name: "ada@lovelace.example" })
    ).toBeNull();
  });

  it("wires aria-describedby on invalid SearchablePicker value and attribute triggers", async () => {
    const missingTagSegment = {
      ...SAVED_SEGMENT,
      definition: {
        match: "all" as const,
        rules: [
          {
            kind: "tag" as const,
            operator: "has" as const,
            tagId: "tag_01h455vb4pex5vsknk084sn0zz",
          },
          {
            fieldKey: "deleted_field",
            kind: "field" as const,
            operator: "is_set" as const,
          },
        ],
      },
    };

    server.use(
      ...mockBuilderEndpoints(),
      http.get(
        `*/api/organizations/:organizationId/segments/${missingTagSegment.id}`,
        () => HttpResponse.json(missingTagSegment)
      )
    );

    renderWithOrganizations(
      <SegmentDetailPage
        organization={organization}
        segmentId={SegmentIdSchema.make(missingTagSegment.id)}
      />
    );

    await screen.findByLabelText("Name");
    fireEvent.click(screen.getByRole("button", { name: "Save segment" }));

    const tagTrigger = await screen.findByRole("button", {
      name: /^Tag Choose tag/u,
    });

    const tagErrorId = tagTrigger.getAttribute("aria-describedby");

    expect(tagErrorId).toBeTruthy();
    expect(
      document.querySelector(`[id="${tagErrorId ?? ""}"]`)?.textContent
    ).toBe("This tag no longer exists. Replace or remove this condition.");

    const attributeTriggers = screen.getAllByRole("button", {
      name: /^Attribute /u,
    });

    const [, unknownAttrTrigger] = attributeTriggers;
    const attrErrorId = unknownAttrTrigger?.getAttribute("aria-describedby");

    expect(attrErrorId).toBeTruthy();
    expect(
      document.querySelector(`[id="${attrErrorId ?? ""}"]`)?.textContent
    ).toContain("deleted_field");
  });

  it("disables Remove group when the sole top-level item is a sub-group with multiple rules", async () => {
    server.use(...mockBuilderEndpoints());

    renderWithOrganizations(<NewSegmentPage organization={organization} />);

    await screen.findByRole("link", { name: "ada@lovelace.example" });

    fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    fireEvent.click(screen.getByRole("button", { name: "Condition" }));

    const removeButtons = screen.getAllByRole("button", {
      name: "Remove condition",
    });

    fireEvent.click(removeButtons[0] ?? document.body);

    const removeGroupButton = screen.getByRole("button", {
      name: "Remove group",
    });

    expect(removeGroupButton.hasAttribute("disabled")).toBeTruthy();
  });

  it("preserves edits typed while saving and adopts server-trimmed name when unchanged", async () => {
    const firstSaveGate = Effect.runSync(Deferred.make<boolean>());
    let firstSaveStarted = false;
    let saveCount = 0;

    server.use(
      ...mockBuilderEndpoints(),
      http.get(
        `*/api/organizations/:organizationId/segments/${SAVED_SEGMENT.id}`,
        () => HttpResponse.json(SAVED_SEGMENT)
      ),
      http.put(
        `*/api/organizations/:organizationId/segments/${SAVED_SEGMENT.id}`,
        async ({ request }) => {
          saveCount += 1;

          const body = Schema.decodeUnknownSync(
            Schema.Struct({
              definition: Schema.Unknown,
              name: Schema.String,
            })
          )(await request.json());

          if (saveCount === 1) {
            firstSaveStarted = true;
            await Effect.runPromise(Deferred.await(firstSaveGate));
          }

          return HttpResponse.json({
            ...SAVED_SEGMENT,
            definition: body.definition,
            name: body.name.trim(),
          });
        }
      )
    );

    renderWithOrganizations(
      <SegmentDetailPage
        organization={organization}
        segmentId={SegmentIdSchema.make(SAVED_SEGMENT.id)}
      />
    );

    const nameInput = await screen.findByLabelText<HTMLInputElement>("Name");

    fireEvent.change(nameInput, { target: { value: "  First save  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save segment" }));

    await waitFor(() => {
      expect(firstSaveStarted).toBeTruthy();
    });

    fireEvent.change(nameInput, { target: { value: "Typed while saving" } });
    await Effect.runPromise(Deferred.succeed(firstSaveGate, true));

    await screen.findByText("Saved First save");
    expect(nameInput.value).toBe("Typed while saving");

    fireEvent.change(nameInput, { target: { value: "  Trimmed save  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save segment" }));

    await screen.findByText("Saved Trimmed save");
    expect(nameInput.value).toBe("Trimmed save");
  });

  it("keeps MatchingContactsCard pagination cursor on referential-only context refetches", async () => {
    const queryClientModule = await import("../../test-query-client.ts");
    const queryClient = queryClientModule.createTestQueryClient();

    let previewCalls = 0;

    server.use(
      http.get(
        `*/api/organizations/:organizationId/segments/${SAVED_SEGMENT.id}`,
        () => HttpResponse.json(SAVED_SEGMENT)
      ),
      http.post("*/api/organizations/:organizationId/segments/preview", () => {
        previewCalls += 1;

        return HttpResponse.json({
          contacts: [ADA_CONTACT],
          emailable: 2,
          next: "cnt_01h455vb4pex5vsknk084sn02r",
          previous:
            previewCalls === 1 ? null : "cnt_01h455vb4pex5vsknk084sn02q",
          start: previewCalls === 1 ? 0 : 1,
          total: 2,
        });
      }),
      ...mockBuilderEndpoints()
    );

    renderWithOrganizations(
      <SegmentDetailPage
        organization={organization}
        segmentId={SegmentIdSchema.make(SAVED_SEGMENT.id)}
      />,
      { queryClient }
    );

    await screen.findByRole("link", { name: "ada@lovelace.example" });

    const pager = screen.getByRole("navigation", {
      name: "Pages of matching contacts",
    });

    const nextButton = [...pager.querySelectorAll("button")].at(-1);

    fireEvent.click(nextButton ?? document.body);

    await waitFor(() => {
      expect(previewCalls).toBe(2);
    });

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    try {
      await queryClient.invalidateQueries({
        queryKey: ["organizations", organization.id, "audience", "lists"],
      });
      await vi.advanceTimersByTimeAsync(500);

      expect(previewCalls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
