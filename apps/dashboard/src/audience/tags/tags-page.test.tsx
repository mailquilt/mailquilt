import { Organization } from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { TagsPage } from "./tags-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const NameBody = Schema.Struct({ name: Schema.String });

const makeTag = (
  index: number,
  overrides: Partial<{ contactCount: number; name: string }> = {}
) => ({
  contactCount: overrides.contactCount ?? index,
  createdAt: "2026-11-12T09:00:00.000Z",
  id: `tag_01h455vb4pex5vsknk084s${String(index).padStart(4, "0")}`,
  name: overrides.name ?? `Tag ${String(index + 1).padStart(3, "0")}`,
});

const VIP = makeTag(0, { contactCount: 412, name: "VIP customer" });
const WHOLESALE = makeTag(1, { contactCount: 19, name: "Wholesale" });

describe("tags page", () => {
  it("shows empty state and lets a member create a tag", async () => {
    let tags: object[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json(tags)
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([])
      ),
      http.post(
        "*/api/organizations/:organizationId/tags",
        async ({ request }) => {
          const body = Schema.decodeUnknownSync(NameBody)(await request.json());
          const created = makeTag(0, { contactCount: 0, name: body.name });
          tags = [created];

          return HttpResponse.json(created, { status: 201 });
        }
      )
    );

    renderWithOrganizations(<TagsPage organization={organization} />);

    await expect(screen.findByText("No tags yet")).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "New tag" }));

    const dialog = await screen.findByRole("dialog");

    fireEvent.change(within(dialog).getByLabelText("Tag name"), {
      target: { value: "VIP customer" },
    });
    fireEvent.submit(
      within(dialog).getByLabelText("Tag name").closest("form") ?? document.body
    );

    await expect(
      screen.findByRole("link", { name: "VIP customer" })
    ).resolves.toBeTruthy();
    expect(
      screen.getByRole("link", { name: "VIP customer" }).getAttribute("href")
    ).toContain(`tagId=${VIP.id}`);
  });

  it("shows inline validation error on case-insensitive duplicate tag name", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([VIP])
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([])
      ),
      http.post("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json({ _tag: "TagAlreadyExists" }, { status: 409 })
      )
    );

    renderWithOrganizations(<TagsPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "New tag" }));

    const dialog = await screen.findByRole("dialog");

    fireEvent.change(within(dialog).getByLabelText("Tag name"), {
      target: { value: "vip customer" },
    });
    fireEvent.submit(
      within(dialog).getByLabelText("Tag name").closest("form") ?? document.body
    );

    await expect(
      within(dialog).findByText(
        `${organization.name} already has a tag with this name.`
      )
    ).resolves.toBeTruthy();
  });

  it("virtualizes 500 tags with no permanent cap banner and narrows via search", async () => {
    const fiveHundred = Array.from({ length: 500 }, (_, index) =>
      makeTag(index, {
        contactCount: index % 25,
        name: `Customer tag ${String(index + 1).padStart(3, "0")}`,
      })
    );

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json(fiveHundred)
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<TagsPage organization={organization} />);

    const table = await screen.findByRole("table", { name: "Tags" });

    expect(screen.queryByText(/Tag limit reached/u)).toBeNull();

    const mountedLinks = within(table).getAllByRole("link");

    expect(mountedLinks.length).toBeGreaterThan(0);
    expect(mountedLinks.length).toBeLessThan(40);

    fireEvent.change(screen.getByLabelText("Search tags"), {
      target: { value: "487" },
    });

    await waitFor(() => {
      const filteredLinks = within(table).getAllByRole("link");

      expect(filteredLinks.map((node) => node.textContent)).toStrictEqual([
        "Customer tag 487",
      ]);
    });
  });

  it("surfaces the 500-tag limit as a problem toast only when submitting New tag", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([VIP])
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([])
      ),
      http.post("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json(
          { _tag: "TagLimitReached", limit: 500 },
          { status: 409 }
        )
      )
    );

    renderWithOrganizations(<TagsPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "New tag" }));
    const dialog = await screen.findByRole("dialog");

    fireEvent.change(within(dialog).getByLabelText("Tag name"), {
      target: { value: "Roast club" },
    });
    fireEvent.submit(
      within(dialog).getByLabelText("Tag name").closest("form") ?? document.body
    );

    await expect(
      screen.findByText("Tag limit reached (500 of 500)")
    ).resolves.toBeTruthy();
    expect(
      screen.getByText("Delete an unused tag before creating another.")
    ).toBeTruthy();
  });

  it("renames and deletes a tag from its row menu", async () => {
    let tags = [VIP, WHOLESALE];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json(tags)
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([])
      ),
      http.put(
        "*/api/organizations/:organizationId/tags/:tagId",
        async ({ params, request }) => {
          const body = Schema.decodeUnknownSync(NameBody)(await request.json());

          tags = tags.map((item) =>
            item.id === params.tagId ? { ...item, name: body.name } : item
          );

          const updated = tags.find((item) => item.id === params.tagId);

          return HttpResponse.json(updated);
        }
      ),
      http.delete(
        "*/api/organizations/:organizationId/tags/:tagId",
        ({ params }) => {
          tags = tags.filter((item) => item.id !== params.tagId);

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    renderWithOrganizations(<TagsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "More for VIP customer" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));

    const renameDialog = await screen.findByRole("dialog");

    fireEvent.change(within(renameDialog).getByLabelText("Tag name"), {
      target: { value: "Top buyer" },
    });
    fireEvent.submit(
      within(renameDialog).getByLabelText("Tag name").closest("form") ??
        document.body
    );

    await expect(
      screen.findByRole("link", { name: "Top buyer" })
    ).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "More for Top buyer" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const deleteDialog = await screen.findByRole("dialog", {
      name: "Delete “Top buyer”?",
    });

    expect(deleteDialog.textContent).toContain(
      "This removes the tag from 412 contacts. Those contacts and their list subscriptions stay untouched."
    );

    fireEvent.click(
      within(deleteDialog).getByRole("button", { name: "Delete tag" })
    );

    await waitFor(() => {
      expect(screen.queryByRole("link", { name: "Top buyer" })).toBeNull();
    });
  });

  it("warns about segments referencing a tag inside DeleteTagDialog", async () => {
    const segment = {
      createdAt: "2026-11-01T09:00:00.000Z",
      definition: {
        match: "all",
        rules: [
          {
            kind: "tag",
            operator: "has",
            tagId: VIP.id,
          },
        ],
      },
      id: "seg_01h455vb4pex5vsknk084sn02q",
      name: "VIP buyers",
      updatedAt: "2026-11-01T09:00:00.000Z",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([VIP, WHOLESALE])
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([segment])
      )
    );

    renderWithOrganizations(<TagsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "More for VIP customer" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Delete “VIP customer”?",
    });

    await expect(
      within(dialog).findByText("Used in 1 segment")
    ).resolves.toBeTruthy();
    expect(
      within(dialog)
        .getByRole("link", { name: "VIP buyers" })
        .getAttribute("href")
    ).toBe(`/segments/${segment.id}`);
  });

  it("shows the tag usage count, sorts by most contacts, and filters to unused tags", async () => {
    const unused = makeTag(2, { contactCount: 0, name: "Alpha unused" });

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([VIP, WHOLESALE, unused])
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<TagsPage organization={organization} />);

    const table = await screen.findByRole("table", { name: "Tags" });

    expect(screen.getByText(/3 of 500 used/u)).toBeTruthy();
    expect(
      within(table)
        .getAllByRole("link")
        .map((node) => node.textContent)
    ).toStrictEqual(["Alpha unused", "VIP customer", "Wholesale"]);

    fireEvent.click(screen.getByRole("combobox", { name: "Sort tags" }));

    const mostContacts = await screen.findByRole("option", {
      name: "Most contacts",
    });

    fireEvent.pointerDown(mostContacts, { pointerType: "mouse" });
    fireEvent.pointerUp(mostContacts, { pointerType: "mouse" });
    fireEvent.click(mostContacts);

    await waitFor(() => {
      expect(
        within(table)
          .getAllByRole("link")
          .map((node) => node.textContent)
      ).toStrictEqual(["VIP customer", "Wholesale", "Alpha unused"]);
    });

    fireEvent.click(screen.getByRole("button", { name: "Unused (1)" }));

    await waitFor(() => {
      expect(
        within(table)
          .getAllByRole("link")
          .map((node) => node.textContent)
      ).toStrictEqual(["Alpha unused"]);
    });
  });

  it("shows an empty state when filtering to unused tags and every tag is used", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([VIP, WHOLESALE])
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<TagsPage organization={organization} />);

    await screen.findByRole("table", { name: "Tags" });

    fireEvent.click(screen.getByRole("button", { name: "Unused (0)" }));

    await expect(screen.findByText("No matching tags")).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Show all tags" }));

    await expect(
      screen.findByRole("table", { name: "Tags" })
    ).resolves.toBeTruthy();
  });

  it("shows blocking incoming webhooks when deleting a tag returns 409 TagInUse", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([VIP, WHOLESALE])
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([])
      ),
      http.delete(`*/api/organizations/:organizationId/tags/${VIP.id}`, () =>
        HttpResponse.json(
          {
            _tag: "TagInUse",
            incomingWebhooks: [
              {
                id: "whk_01h455vb4pex5vsknk084sn02q",
                name: "Checkout webhook",
              },
            ],
          },
          { status: 409 }
        )
      )
    );

    renderWithOrganizations(<TagsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "More for VIP customer" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Delete “VIP customer”?",
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete tag" }));

    const blockersList = await screen.findByRole("list", {
      name: "Blocking incoming webhooks",
    });

    expect(blockersList.textContent).toContain("Checkout webhook");
    expect(blockersList.textContent).toContain("Incoming webhook");
    expect(
      within(blockersList)
        .getByRole("link", { name: "Open" })
        .getAttribute("href")
    ).toBe("/settings/webhooks/whk_01h455vb4pex5vsknk084sn02q");
    expect(
      screen.getByText(
        "Incoming webhooks still attach this tag in their mapping. Update or remove those webhooks first, then try deleting this tag again."
      )
    ).toBeDefined();
  });

  it("handles 409 TagInUse with an empty blocking webhooks list", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([VIP])
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([])
      ),
      http.delete(`*/api/organizations/:organizationId/tags/${VIP.id}`, () =>
        HttpResponse.json(
          {
            _tag: "TagInUse",
            incomingWebhooks: [],
          },
          { status: 409 }
        )
      )
    );

    renderWithOrganizations(<TagsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "More for VIP customer" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Delete “VIP customer”?",
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete tag" }));

    await expect(
      screen.findByText("Can’t delete “VIP customer” yet")
    ).resolves.toBeTruthy();
    expect(
      screen.getByText(
        "Incoming webhooks still attach this tag in their mapping. Update or remove those webhooks first, then try deleting this tag again."
      )
    ).toBeTruthy();
  });

  it("preserves mobile alertdialog role on DeleteTagDialog before transitioning in-place to dialog on 409 TagInUse", async () => {
    window.happyDOM?.setViewport({ height: 844, width: 390 });

    try {
      server.use(
        http.get("*/api/organizations", () => HttpResponse.json([ACME])),
        http.get("*/api/organizations/:organizationId/tags", () =>
          HttpResponse.json([VIP])
        ),
        http.get("*/api/organizations/:organizationId/segments", () =>
          HttpResponse.json([])
        ),
        http.delete(`*/api/organizations/:organizationId/tags/${VIP.id}`, () =>
          HttpResponse.json(
            {
              _tag: "TagInUse",
              incomingWebhooks: [],
            },
            { status: 409 }
          )
        )
      );

      renderWithOrganizations(<TagsPage organization={organization} />);

      fireEvent.click(
        await screen.findByRole("button", { name: "More for VIP customer" })
      );
      fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

      const confirmDialog = await screen.findByRole("alertdialog", {
        name: "Delete “VIP customer”?",
      });

      fireEvent.click(
        within(confirmDialog).getByRole("button", { name: "Delete tag" })
      );

      await expect(
        screen.findByRole("dialog", { name: "Can’t delete “VIP customer” yet" })
      ).resolves.toBeTruthy();
    } finally {
      window.happyDOM?.setViewport({ height: 768, width: 1024 });
    }
  });
});
