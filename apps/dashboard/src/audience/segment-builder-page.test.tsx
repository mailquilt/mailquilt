import { Organization, SegmentIdSchema } from "@repo/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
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
      screen.findByText("ada@lovelace.example")
    ).resolves.toBeDefined();
    expect(screen.getByText("1 emailable (subscribed)")).toBeDefined();
    expect(screen.getByText("1 of 25 rules (max depth 2)")).toBeDefined();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Weekly subscribers" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    expect(screen.getByText("2 of 25 rules (max depth 2)")).toBeDefined();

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
    expect(screen.getByText("3 of 25 rules (max depth 2)")).toBeDefined();
    await expect(
      screen.findByText("ada@lovelace.example")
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

    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete “Active wholesale readers”?",
    });

    fireEvent.submit(dialog.querySelector("form") ?? document.body);

    await expect(
      screen.findByText("Can’t delete “Active wholesale readers”")
    ).resolves.toBeDefined();
    expect(screen.getByText("December wholesale restock")).toBeDefined();
  });
});
