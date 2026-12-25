import { Contact, Organization, Tag } from "@repo/domain";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { DateTime, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { BulkTagsDialog } from "../tags/bulk-tags-dialog.tsx";
import type { ContactSearch } from "./contact-search.ts";
import { ContactTagsCard } from "./contact-tags-card.tsx";
import { ContactsPage } from "./contacts-page.tsx";
import { EditContactDialog } from "./edit-contact-dialog.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const CREATED_AT = DateTime.makeUnsafe("2026-11-12T09:00:00.000Z");

const NameBody = Schema.Struct({ name: Schema.String });

const BulkTagBody = Schema.Struct({
  contactIds: Schema.Array(Schema.String),
  tagIds: Schema.Array(Schema.String),
});

const VIP_RAW = {
  contactCount: 2,
  createdAt: "2026-11-12T09:00:00.000Z",
  id: "tag_01h455vb4pex5vsknk084sn02a",
  name: "VIP customer",
};

const WHOLESALE_RAW = {
  contactCount: 1,
  createdAt: "2026-11-12T09:00:00.000Z",
  id: "tag_01h455vb4pex5vsknk084sn02b",
  name: "Wholesale",
};

const VIP = Schema.decodeUnknownSync(Tag)({
  ...VIP_RAW,
  createdAt: CREATED_AT,
});

const WHOLESALE = Schema.decodeUnknownSync(Tag)({
  ...WHOLESALE_RAW,
  createdAt: CREATED_AT,
});

const NO_ENGAGEMENT = {
  bounced: 0,
  clicked: 0,
  complained: 0,
  lastClickedAt: null,
  lastOpenedAt: null,
  lastSentAt: null,
  opened: 0,
  sent: 0,
  unsubscribed: 0,
};

const ADA_RAW = {
  createdAt: "2026-11-21T09:00:00.000Z",
  email: "ada@example.com",
  engagement: NO_ENGAGEMENT,
  addressFlags: [],
  addressVerificationStatus: null,
  addressVerifiedAt: null,
  fields: {},
  id: "cnt_01h455vb4pex5vsknk084sn02q",
  optedOutAt: null,
  subscriptions: [],
  suppression: null,
  tags: [{ id: VIP_RAW.id, name: VIP_RAW.name }],
};

const ALAN_RAW = {
  createdAt: "2026-11-20T09:00:00.000Z",
  email: "alan@example.com",
  engagement: NO_ENGAGEMENT,
  addressFlags: [],
  addressVerificationStatus: null,
  addressVerifiedAt: null,
  fields: {},
  id: "cnt_01h455vb4pex5vsknk084sn02p",
  optedOutAt: null,
  subscriptions: [],
  suppression: null,
  tags: [],
};

const ADA = Schema.decodeUnknownSync(Contact)({
  ...ADA_RAW,
  createdAt: CREATED_AT,
});

describe("ContactTagsCard and Contacts page tag workflows", () => {
  it("attaches an existing tag, creates a tag inline, and detaches a tag chip", async () => {
    const attached: string[] = [];
    const detached: string[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.post(
        "*/api/organizations/:organizationId/contacts/:contactId/tags/:tagId",
        ({ params }) => {
          attached.push(String(params.tagId));

          return HttpResponse.json(ADA_RAW);
        }
      ),
      http.delete(
        "*/api/organizations/:organizationId/contacts/:contactId/tags/:tagId",
        ({ params }) => {
          detached.push(String(params.tagId));

          return HttpResponse.json({ ...ADA_RAW, tags: [] });
        }
      ),
      http.post(
        "*/api/organizations/:organizationId/tags",
        async ({ request }) => {
          const body = Schema.decodeUnknownSync(NameBody)(await request.json());

          return HttpResponse.json(
            {
              contactCount: 0,
              createdAt: "2026-11-12T09:00:00.000Z",
              id: "tag_01h455vb4pex5vsknk084sn02c",
              name: body.name,
            },
            { status: 201 }
          );
        }
      )
    );

    renderWithOrganizations(
      <ContactTagsCard
        contact={ADA}
        organization={organization}
        tags={[VIP, WHOLESALE]}
      />
    );

    await expect(screen.findByText("1 of 50")).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Add tag" }));

    const wholesaleOption = await screen.findByRole("option", {
      name: /Wholesale/u,
    });

    fireEvent.click(wholesaleOption);

    await waitFor(() => {
      expect(attached).toContain(WHOLESALE_RAW.id);
    });

    fireEvent.click(screen.getByRole("button", { name: "Add tag" }));

    const searchInput = await screen.findByRole("combobox", {
      name: "Search add tag",
    });

    fireEvent.change(searchInput, { target: { value: "Roast club" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });

    await waitFor(() => {
      expect(attached).toContain("tag_01h455vb4pex5vsknk084sn02c");
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Remove VIP customer tag" })
    );

    await waitFor(() => {
      expect(detached).toContain(VIP_RAW.id);
    });
  });

  it("filters contacts by tag via virtualized picker and supports split bulk Tag and Untag actions", async () => {
    const bulkRequests: {
      action: "attach" | "detach";
      contactIds: readonly string[];
      tagIds: readonly string[];
    }[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([VIP_RAW, WHOLESALE_RAW])
      ),
      http.get("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.json({
          contacts: [ADA_RAW, ALAN_RAW],
          next: null,
          previous: null,
          start: 0,
          total: 2,
        })
      ),
      http.post(
        "*/api/organizations/:organizationId/contacts/tags/attach",
        async ({ request }) => {
          const body = Schema.decodeUnknownSync(BulkTagBody)(
            await request.json()
          );

          bulkRequests.push({ action: "attach", ...body });

          return HttpResponse.json({
            alreadyAttached: 0,
            attached: body.contactIds.length * body.tagIds.length,
          });
        }
      ),
      http.post(
        "*/api/organizations/:organizationId/contacts/tags/detach",
        async ({ request }) => {
          const body = Schema.decodeUnknownSync(BulkTagBody)(
            await request.json()
          );

          bulkRequests.push({ action: "detach", ...body });

          return HttpResponse.json({
            detached: body.contactIds.length * body.tagIds.length,
            notAttached: 0,
          });
        }
      )
    );

    const onSearch = vi.fn<(next: ContactSearch) => void>();

    renderWithOrganizations(
      <ContactsPage
        onSearch={onSearch}
        organization={organization}
        search={{}}
      />
    );

    fireEvent.click(await screen.findByRole("button", { name: /^Tag /u }));
    fireEvent.click(
      await screen.findByRole("option", { name: /VIP customer/u })
    );

    expect(onSearch).toHaveBeenCalledWith({ tagId: VIP_RAW.id });

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Select ada@example.com" })
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Select alan@example.com" })
    );

    const selectionBar = await screen.findByRole("region", {
      name: "Selected contacts",
    });

    fireEvent.click(within(selectionBar).getByRole("button", { name: "Tag" }));

    const tagDialog = await screen.findByRole("dialog", {
      name: "Tag 2 contacts",
    });

    fireEvent.click(
      within(tagDialog).getByRole("option", { name: /Wholesale/u })
    );
    fireEvent.click(
      within(tagDialog).getByRole("button", { name: "Apply 1 tag" })
    );

    await waitFor(() => {
      expect(bulkRequests).toContainEqual({
        action: "attach",
        contactIds: [ADA_RAW.id, ALAN_RAW.id],
        tagIds: [WHOLESALE_RAW.id],
      });
    });

    fireEvent.click(
      within(selectionBar).getByRole("button", { name: "Untag" })
    );

    const untagDialog = await screen.findByRole("dialog", {
      name: "Untag 2 contacts",
    });

    fireEvent.click(
      within(untagDialog).getByRole("option", { name: /VIP customer/u })
    );
    fireEvent.click(
      within(untagDialog).getByRole("button", { name: "Remove 1 tag" })
    );

    await waitFor(() => {
      expect(bulkRequests).toContainEqual({
        action: "detach",
        contactIds: [ADA_RAW.id, ALAN_RAW.id],
        tagIds: [VIP_RAW.id],
      });
    });
  });

  it("shows missing-tag empty state when a URL tagId does not exist", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([])
      ),
      http.get(
        "*/api/organizations/:organizationId/contacts",
        ({ request }) => {
          const params = new URL(request.url).searchParams;

          if (params.get("tagId") !== null) {
            return HttpResponse.json({ _tag: "TagNotFound" }, { status: 404 });
          }

          return HttpResponse.json({
            contacts: [],
            next: null,
            previous: null,
            start: 0,
            total: 0,
          });
        }
      )
    );

    const onSearch = vi.fn<(next: ContactSearch) => void>();

    renderWithOrganizations(
      <ContactsPage
        onSearch={onSearch}
        organization={organization}
        search={{ tagId: VIP.id }}
      />
    );

    await expect(
      screen.findByText(`That tag isn’t in ${organization.name}`)
    ).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Show all contacts" }));
    expect(onSearch).toHaveBeenCalledWith({});
  });

  it("stages tag changes in EditContactDialog until Save changes and discards them on Cancel", async () => {
    const attached: string[] = [];
    const detached: string[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.post(
        "*/api/organizations/:organizationId/contacts/tags/attach",
        async ({ request }) => {
          const body = Schema.decodeUnknownSync(BulkTagBody)(
            await request.json()
          );

          attached.push(...body.tagIds);

          return HttpResponse.json({
            alreadyAttached: 0,
            attached: body.contactIds.length * body.tagIds.length,
          });
        }
      ),
      http.post(
        "*/api/organizations/:organizationId/contacts/tags/detach",
        async ({ request }) => {
          const body = Schema.decodeUnknownSync(BulkTagBody)(
            await request.json()
          );

          detached.push(...body.tagIds);

          return HttpResponse.json({
            detached: body.contactIds.length * body.tagIds.length,
            notAttached: 0,
          });
        }
      )
    );

    const ada = Schema.decodeUnknownSync(Contact)({
      ...ADA_RAW,
      createdAt: CREATED_AT,
    });

    const onOpenChange = vi.fn<(open: boolean) => void>();

    renderWithOrganizations(
      <EditContactDialog
        contact={ada}
        customFields={[]}
        finalFocus={{ current: null }}
        onOpenChange={onOpenChange}
        open
        organization={organization}
        tags={[VIP, WHOLESALE]}
      />
    );

    const dialog = await screen.findByRole("dialog", { name: "Edit contact" });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Remove VIP customer tag" })
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Add tag" }));
    fireEvent.click(await screen.findByRole("option", { name: /Wholesale/u }));

    expect({ attached, detached }).toStrictEqual({
      attached: [],
      detached: [],
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(onOpenChange.mock.calls.map(([next]) => next)).toStrictEqual([
      false,
    ]);
    expect({ attached, detached }).toStrictEqual({
      attached: [],
      detached: [],
    });

    cleanup();

    renderWithOrganizations(
      <EditContactDialog
        contact={ada}
        customFields={[]}
        finalFocus={{ current: null }}
        onOpenChange={onOpenChange}
        open
        organization={organization}
        tags={[VIP, WHOLESALE]}
      />
    );

    const secondDialog = await screen.findByRole("dialog", {
      name: "Edit contact",
    });

    fireEvent.click(
      within(secondDialog).getByRole("button", {
        name: "Remove VIP customer tag",
      })
    );
    fireEvent.click(
      within(secondDialog).getByRole("button", { name: "Add tag" })
    );
    fireEvent.click(await screen.findByRole("option", { name: /Wholesale/u }));
    fireEvent.click(
      within(secondDialog).getByRole("button", { name: "Save changes" })
    );

    await waitFor(() => {
      expect({ attached, detached }).toStrictEqual({
        attached: [WHOLESALE_RAW.id],
        detached: [VIP_RAW.id],
      });
    });
  });

  it("stages inline tag creation in EditContactDialog until Save changes and reports partial-save errors", async () => {
    const createdNames: string[] = [];
    let attachCalls = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.post(
        "*/api/organizations/:organizationId/tags",
        async ({ request }) => {
          const body = Schema.decodeUnknownSync(NameBody)(await request.json());
          createdNames.push(body.name);

          return HttpResponse.json(
            {
              contactCount: 0,
              createdAt: "2026-11-12T09:00:00.000Z",
              id: "tag_01h455vb4pex5vsknk084sn099",
              name: body.name,
            },
            { status: 201 }
          );
        }
      ),
      http.post(
        "*/api/organizations/:organizationId/contacts/tags/attach",
        () => {
          attachCalls += 1;

          return HttpResponse.json(
            { _tag: "ContactTagLimitReached" },
            { status: 409 }
          );
        }
      )
    );

    renderWithOrganizations(
      <EditContactDialog
        contact={ADA}
        customFields={[]}
        finalFocus={{ current: null }}
        onOpenChange={() => {}}
        open
        organization={organization}
        tags={[VIP]}
      />
    );

    const dialog = await screen.findByRole("dialog", { name: "Edit contact" });

    fireEvent.click(within(dialog).getByRole("button", { name: "Add tag" }));

    const search = await screen.findByPlaceholderText("Search or create tag");

    fireEvent.change(search, { target: { value: "Early adopter" } });
    fireEvent.click(
      await screen.findByRole("option", { name: /\+ Create “Early adopter”/u })
    );

    await screen.findByRole("button", { name: "Remove Early adopter tag" });
    expect(createdNames).toStrictEqual([]);

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save changes" })
    );

    await waitFor(() => {
      expect(createdNames).toStrictEqual(["Early adopter"]);
      expect(attachCalls).toBe(1);
    });

    await expect(
      screen.findByText(/Saved new tags, but couldn’t finish saving:/u)
    ).resolves.toBeDefined();
  });

  it("restores focus to the search input when clicking Clear selection in BulkTagsDialog", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );

    renderWithOrganizations(
      <BulkTagsDialog
        contactIds={[ADA.id]}
        finalFocus={{ current: null }}
        mode="attach"
        onOpenChange={() => {}}
        open
        organization={organization}
        tags={[VIP]}
      />
    );

    const dialog = await screen.findByRole("dialog", { name: "Tag 1 contact" });

    const searchInput = within(dialog).getByRole("combobox", {
      name: "Search tags",
    });

    fireEvent.click(within(dialog).getByRole("option", { name: /VIP/u }));
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Clear selection" })
    );

    expect(document.activeElement).toBe(searchInput);
  });
});
