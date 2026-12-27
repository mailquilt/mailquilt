import { List } from "@repo/domain";
import { fireEvent, screen, within } from "@testing-library/react";
import { DateTime, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { AUDIENCE_ORG, makeListFixture } from "../audience.fixture.ts";
import { DeleteListDialog } from "./delete-list-dialog.tsx";

const NEWS_LIST = Schema.decodeUnknownSync(List)({
  ...makeListFixture(),
  createdAt: DateTime.makeUnsafe("2026-11-02T09:00:00.000Z"),
});

const renderDialog = () =>
  renderWithOrganizations(
    <DeleteListDialog
      finalFocus={{ current: null }}
      list={NEWS_LIST}
      onOpenChange={() => {}}
      open
      organization={AUDIENCE_ORG}
    />
  );

describe(DeleteListDialog, () => {
  it.each([
    {
      blockers: {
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
      expectedCopy:
        "Active campaigns still use this list. Cancel them or wait until they finish sending, then try deleting it again.",
      expectedHref: "/campaigns/cmp_01h455vb4pex5vsknk084sn02q",
      expectedListName: "Blocking campaigns",
      expectedText: "December roaster’s letter",
      kind: "campaigns",
    },
    {
      blockers: {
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
      expectedCopy:
        "Saved segments still reference this list in their rules. Update or delete those segments first, then try deleting this list again.",
      expectedHref: "/segments/seg_01h455vb4pex5vsknk084sn02q",
      expectedListName: "Blocking segments",
      expectedText: "Active wholesale readers",
      kind: "segments",
    },
    {
      blockers: {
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
      expectedCopy:
        "Active or paused automations still trigger on this list. Archive them or change their trigger first, then try deleting this list again.",
      expectedHref: "/automations/aut_01h455vb4pex5vsknk084sn02q",
      expectedListName: "Blocking automations",
      expectedText: "Welcome series",
      kind: "automations",
    },
    {
      blockers: {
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
      expectedCopy:
        "Incoming webhooks still map contacts to this list. Update or remove those webhooks first, then try deleting this list again.",
      expectedHref: "/settings/webhooks/whk_01h455vb4pex5vsknk084sn02q",
      expectedListName: "Blocking incoming webhooks",
      expectedText: "Typeform signup",
      kind: "incoming webhooks",
    },
  ] as const)(
    "renders blocking $kind on 409 ListInUse",
    async ({
      blockers,
      expectedCopy,
      expectedHref,
      expectedListName,
      expectedText,
    }) => {
      server.use(
        http.get("*/api/organizations", () => HttpResponse.json([ACME])),
        http.delete("*/api/organizations/:organizationId/lists/:listId", () =>
          HttpResponse.json({ _tag: "ListInUse", ...blockers }, { status: 409 })
        )
      );

      renderDialog();

      const confirmDialog = await screen.findByRole("dialog", {
        name: `Delete ${NEWS_LIST.name}?`,
      });

      fireEvent.submit(confirmDialog.querySelector("form") ?? document.body);

      await expect(
        screen.findByRole("dialog", {
          name: `Can’t delete ${NEWS_LIST.name} yet`,
        })
      ).resolves.toBe(confirmDialog);

      const blockersList = screen.getByRole("list", {
        name: expectedListName,
      });

      expect(blockersList.textContent).toContain(expectedText);
      expect(
        within(blockersList)
          .getByRole("link", { name: /^Open /u })
          .getAttribute("href")
      ).toBe(expectedHref);
      expect(screen.getByText(expectedCopy)).toBeDefined();
    }
  );

  it("renders combined blocker copy when multiple blocker kinds exist", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.delete("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(
          {
            _tag: "ListInUse",
            automations: [],
            campaigns: [
              {
                id: "cmp_01h455vb4pex5vsknk084sn02q",
                status: "scheduled",
                subject: "Winter drop",
              },
            ],
            incomingWebhooks: [
              {
                id: "whk_01h455vb4pex5vsknk084sn02q",
                name: "Tally order form",
              },
            ],
            segments: [],
          },
          { status: 409 }
        )
      )
    );

    renderDialog();

    const confirmDialog = await screen.findByRole("dialog", {
      name: `Delete ${NEWS_LIST.name}?`,
    });

    fireEvent.submit(confirmDialog.querySelector("form") ?? document.body);

    await expect(
      screen.findByText(
        "This list is still used by active campaigns and incoming webhooks. Finish, update, or archive them first, then try deleting this list again."
      )
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("list", { name: "Blocking campaigns" })
    ).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Open Winter drop" })
    ).toBeDefined();
    expect(
      screen.getByRole("list", { name: "Blocking incoming webhooks" })
    ).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Open Tally order form" })
    ).toBeDefined();
  });

  it("surfaces 404 ListNotFound clearly and preserves mobile alertdialog guardrails before 409 transition", async () => {
    window.happyDOM?.setViewport({ height: 844, width: 390 });

    try {
      let attempt = 0;

      server.use(
        http.get("*/api/organizations", () => HttpResponse.json([ACME])),
        http.delete("*/api/organizations/:organizationId/lists/:listId", () => {
          attempt += 1;

          if (attempt === 1) {
            return HttpResponse.json({ _tag: "ListNotFound" }, { status: 404 });
          }

          return HttpResponse.json(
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
          );
        })
      );

      renderDialog();

      const confirmDialog = await screen.findByRole("alertdialog", {
        name: `Delete ${NEWS_LIST.name}?`,
      });

      const swipeViewport = confirmDialog.closest<HTMLElement>(
        "[data-base-ui-swipe-ignore]"
      );

      expect(swipeViewport?.dataset.baseUiSwipeIgnore).toBeDefined();

      fireEvent.submit(confirmDialog.querySelector("form") ?? document.body);

      await expect(
        screen.findByText(
          "This list no longer exists. Someone may have already deleted it."
        )
      ).resolves.toBeDefined();

      fireEvent.submit(confirmDialog.querySelector("form") ?? document.body);

      await expect(
        screen.findByRole("dialog", {
          name: `Can’t delete ${NEWS_LIST.name} yet`,
        })
      ).resolves.toBe(confirmDialog);
      expect(
        screen.getByRole("link", { name: "Open Active wholesale readers" })
      ).toBeDefined();
    } finally {
      window.happyDOM?.setViewport({ height: 768, width: 1024 });
    }
  });
});
