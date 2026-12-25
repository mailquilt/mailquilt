import { Organization } from "@repo/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { SegmentsPage } from "./segments-page.tsx";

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

const ACTIVE_SEGMENT = {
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
        kind: "tag" as const,
        operator: "has" as const,
        tagId: WHOLESALE_TAG.id,
      },
      {
        kind: "address_flag" as const,
        operator: "clean" as const,
      },
    ],
  },
  id: "seg_01h455vb4pex5vsknk084sn02q",
  name: "Active wholesale readers",
  updatedAt: "2026-12-18T09:00:00.000Z",
};

const EU_SEGMENT = {
  createdAt: "2026-12-05T09:00:00.000Z",
  definition: {
    match: "any" as const,
    rules: [
      {
        kind: "email" as const,
        operator: "ends_with" as const,
        value: ".de",
      },
    ],
  },
  id: "seg_01h455vb4pex5vsknk084sn02r",
  name: "EU Pro customers",
  updatedAt: "2026-12-12T09:00:00.000Z",
};

const mockSupportEndpoints = () => [
  http.get("*/api/organizations", () => HttpResponse.json([ACME])),
  http.get("*/api/organizations/:organizationId/lists", () =>
    HttpResponse.json([WEEKLY_LIST])
  ),
  http.get("*/api/organizations/:organizationId/tags", () =>
    HttpResponse.json([WHOLESALE_TAG])
  ),
  http.get("*/api/organizations/:organizationId/contact-fields", () =>
    HttpResponse.json([])
  ),
];

describe(SegmentsPage, () => {
  it("renders plain-text segment rows with readable rule summaries and filters by search", async () => {
    server.use(
      ...mockSupportEndpoints(),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([ACTIVE_SEGMENT, EU_SEGMENT])
      )
    );

    renderWithOrganizations(<SegmentsPage organization={organization} />);

    const link = await screen.findByRole("link", {
      name: "Active wholesale readers",
    });

    expect(link.getAttribute("href")).toBe(`/segments/${ACTIVE_SEGMENT.id}`);
    expect(
      screen.getByText(
        "List Weekly Roast, Tag wholesale, Address flag has no flags"
      )
    ).toBeDefined();
    expect(screen.getByText("EU Pro customers")).toBeDefined();

    fireEvent.change(screen.getByLabelText("Search segments"), {
      target: { value: "EU Pro" },
    });

    expect(screen.queryByText("Active wholesale readers")).toBeNull();
    expect(screen.getByText("EU Pro customers")).toBeDefined();
  });

  it("shows blocking active Campaigns on 409 SegmentInUse and deletes once clear", async () => {
    let currentSegments: readonly object[] = [ACTIVE_SEGMENT];
    let attempts = 0;

    server.use(
      ...mockSupportEndpoints(),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json(currentSegments)
      ),
      http.delete(
        "*/api/organizations/:organizationId/segments/:segmentId",
        () => {
          attempts += 1;

          if (attempts === 1) {
            return HttpResponse.json(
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
            );
          }

          currentSegments = [];

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    renderWithOrganizations(<SegmentsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", {
        name: "More for Active wholesale readers",
      })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const confirmDialog = await screen.findByRole("dialog", {
      name: "Delete “Active wholesale readers”?",
    });

    fireEvent.submit(confirmDialog.querySelector("form") ?? document.body);

    await expect(
      screen.findByText("Can’t delete “Active wholesale readers”")
    ).resolves.toBeTruthy();
    expect(
      screen.getByRole("dialog", {
        name: "Can’t delete “Active wholesale readers”",
      })
    ).toBe(confirmDialog);
    expect(screen.getByText("December wholesale restock")).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Open" }).getAttribute("href")
    ).toBe("/campaigns/cmp_01h455vb4pex5vsknk084sn02q");

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", {
          name: "Can’t delete “Active wholesale readers”",
        })
      ).toBeNull();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "More for Active wholesale readers" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const secondConfirm = await screen.findByRole("dialog", {
      name: "Delete “Active wholesale readers”?",
    });

    fireEvent.submit(secondConfirm.querySelector("form") ?? document.body);

    expect({
      deletedToast:
        (await screen.findByText("Deleted Active wholesale readers")) !== null,
      emptyState: (await screen.findByText("No segments yet")) !== null,
    }).toStrictEqual({
      deletedToast: true,
      emptyState: true,
    });
  });

  it("navigates to /campaigns/new?segmentId=<id> from Use in campaign menu item", async () => {
    server.use(
      ...mockSupportEndpoints(),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([ACTIVE_SEGMENT])
      )
    );

    const router = renderWithOrganizations(
      <SegmentsPage organization={organization} />
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: "More for Active wholesale readers",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Use in campaign" })
    );

    await waitFor(() => {
      expect(router.state.location.href).toBe(
        `/campaigns/new?segmentId=${ACTIVE_SEGMENT.id}`
      );
    });
  });

  it("shows a load error instead of labeling rules as deleted when lists or tags fail to load", async () => {
    let failTags = true;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        failTags
          ? HttpResponse.json({ _tag: "InternalError" }, { status: 500 })
          : HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([ACTIVE_SEGMENT])
      )
    );

    renderWithOrganizations(<SegmentsPage organization={organization} />);

    await screen.findByText("Couldn’t load tags");
    expect(screen.queryByText(/deleted tag/u)).toBeNull();
    expect(screen.queryByText(/deleted list/u)).toBeNull();

    failTags = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await screen.findByRole("link", { name: "Active wholesale readers" });
  });
});
