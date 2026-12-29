import { BrandKitSchema, Organization } from "@repo/domain";
import type { ContentBlock } from "@repo/domain";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { EmailPreflightCard } from "./campaigns/email-preflight-card.tsx";
import { BrandKitTab } from "./organizations/brand-kit-tab.tsx";
import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "./organizations/test-organizations.tsx";
import { InsertContentBlockButton } from "./templates/content-blocks-dialog.tsx";
import { server } from "./test-setup.ts";

const ORG = Schema.decodeSync(Organization)(ACME);

describe("Content authoring UI", () => {
  it("edits and saves Organization Brand Kit colors and footer address", async () => {
    let savedPayload: { readonly brandKit: unknown } | undefined;

    server.use(
      organizationsHandler([ACME]),
      http.patch(
        `*/api/organizations/${ACME.id}/brand-kit`,
        async ({ request }) => {
          const decoded = Schema.decodeUnknownSync(
            Schema.Struct({ brandKit: Schema.NullOr(BrandKitSchema) })
          )(await request.json());

          savedPayload = decoded;

          return HttpResponse.json({
            ...ACME,
            brandKit: decoded.brandKit,
          });
        }
      )
    );

    renderWithOrganizations(<BrandKitTab organization={ORG} />);

    fireEvent.change(await screen.findByLabelText("Primary color"), {
      target: { value: "#1F2937" },
    });
    fireEvent.change(screen.getByLabelText("Brand footer line (optional)"), {
      target: { value: "Acme Co., Austin, TX" },
    });
    fireEvent.click(
      screen.getByRole("switch", {
        name: "Lock email style panel for non-admins",
      })
    );

    const saveButtons = screen.getAllByRole("button", { name: "Save changes" });

    expect(saveButtons).toHaveLength(1);
    const [saveButton] = saveButtons;

    if (saveButton === undefined) {
      throw new Error("Expected Save changes button");
    }

    fireEvent.click(saveButton);

    await expect(screen.findByText("Saved brand kit")).resolves.toBeDefined();
    expect(savedPayload).toMatchObject({
      brandKit: {
        enforceBrandInCheck: false,
        footerAddress: "Acme Co., Austin, TX",
        lockEmailStyleForMembers: true,
        maxHtmlKilobytes: 102,
        primaryColor: "#1F2937",
      },
    });
  });

  it("renders Brand guardrails read-only summary for member role without Save changes button", async () => {
    const memberOrg = Schema.decodeSync(Organization)({
      ...ACME,
      brandKit: {
        accentColor: "#B45309",
        backgroundColor: "#FAF8F5",
        enforceBrandInCheck: true,
        fontFamily: "system-sans",
        footerAddress: "Fernhill Roasters, Portland, OR",
        lockEmailStyleForMembers: true,
        logoUrl: null,
        maxHtmlKilobytes: 102,
        primaryColor: "#1F2937",
        socialLinks: [],
        textColor: "#18181B",
      },
      role: "member",
    });

    server.use(organizationsHandler([ACME]));

    renderWithOrganizations(<BrandKitTab organization={memberOrg} />);

    await expect(screen.findByText("Brand guardrails")).resolves.toBeDefined();
    expect(screen.getByText("102 KB")).toBeDefined();
    expect(
      screen.getByText(
        "Only an organization owner or admin can change the brand kit and guardrails."
      )
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });

  it("lists saved blocks, creates a new block, and inserts a block in one click", async () => {
    const blocks = [
      {
        category: "cta",
        content: "[[Upgrade now]](https://acme.example/upgrade)",
        createdAt: "2026-12-01T09:00:00.000Z",
        format: "markdown",
        id: "blk_01h455vb4pex5vsknk084sn02q",
        name: "Upgrade CTA",
        updatedAt: "2026-12-01T09:00:00.000Z",
      },
    ];

    const onInsert = vi.fn<(block: ContentBlock, snippet: string) => void>();

    server.use(
      organizationsHandler([ACME]),
      http.get(`*/api/organizations/${ACME.id}/blocks`, () =>
        HttpResponse.json([
          ...blocks,
          {
            category: "custom",
            content: '{"type":"text","text":"Visual block"}',
            createdAt: "2026-12-01T09:00:00.000Z",
            format: "visual",
            id: "blk_01h455vb4pex5vsknk084sn02r",
            name: "Visual Block",
            updatedAt: "2026-12-01T09:00:00.000Z",
          },
        ])
      )
    );

    renderWithOrganizations(
      <InsertContentBlockButton
        defaultFormat="markdown"
        onInsert={onInsert}
        organizationId={ORG.id}
        targetFormat="html"
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Insert block" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Saved content blocks",
    });

    await within(dialog).findByText("Upgrade CTA");

    const [, visualInsertButton] = within(dialog).getAllByRole("button", {
      name: "Insert",
    });

    fireEvent.click(within(dialog).getByRole("tab", { name: "New block" }));

    expect({
      hasCategorySelect: Boolean(
        within(dialog).queryByRole("combobox", { name: "Category" })
      ),
      hasDuplicateNewBlockButton: Boolean(
        within(dialog).queryByRole("button", { name: "New block" })
      ),
      hasFormatSelect: Boolean(
        within(dialog).queryByRole("combobox", { name: "Format" })
      ),
      hasNewBlockTab: Boolean(
        within(dialog).queryByRole("tab", { name: "New block" })
      ),
      visualDisabled: Boolean(visualInsertButton?.hasAttribute("disabled")),
    }).toStrictEqual({
      hasCategorySelect: true,
      hasDuplicateNewBlockButton: false,
      hasFormatSelect: true,
      hasNewBlockTab: true,
      visualDisabled: true,
    });

    fireEvent.click(within(dialog).getByRole("tab", { name: "Insert block" }));

    const [insertAfterSwitch] = within(dialog).getAllByRole("button", {
      name: "Insert",
    });

    if (insertAfterSwitch !== undefined) {
      fireEvent.click(insertAfterSwitch);
    }

    expect(onInsert).toHaveBeenCalledOnce();
    expect(onInsert.mock.calls[0]?.[0]).toMatchObject({
      id: "blk_01h455vb4pex5vsknk084sn02q",
      name: "Upgrade CTA",
    });
    expect(onInsert.mock.calls[0]?.[1]).toMatch(
      /href="[^"]*acme\.example\/upgrade"/u
    );
  });

  it("resets content block edit state when the dialog closes and reopens", async () => {
    server.use(
      organizationsHandler([ACME]),
      http.get(`*/api/organizations/${ACME.id}/blocks`, () =>
        HttpResponse.json([
          {
            category: "cta",
            content: "[[Upgrade now]](https://acme.example/upgrade)",
            createdAt: "2026-12-01T09:00:00.000Z",
            format: "markdown",
            id: "blk_01h455vb4pex5vsknk084sn02q",
            name: "Upgrade CTA",
            updatedAt: "2026-12-01T09:00:00.000Z",
          },
        ])
      )
    );

    renderWithOrganizations(
      <InsertContentBlockButton
        defaultFormat="markdown"
        onInsert={vi.fn<(block: ContentBlock, snippet: string) => void>()}
        organizationId={ORG.id}
        targetFormat="html"
      />
    );

    const trigger = await screen.findByRole("button", { name: "Insert block" });
    fireEvent.click(trigger);

    const dialog = await screen.findByRole("dialog", {
      name: "Saved content blocks",
    });

    await within(dialog).findByText("Upgrade CTA");
    fireEvent.click(within(dialog).getByRole("button", { name: "Edit" }));

    expect(
      within(dialog).getByRole("tab", { name: "Edit block" })
    ).toBeDefined();

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Saved content blocks" })
      ).toBeNull();
    });

    fireEvent.click(trigger);

    const reopened = await screen.findByRole("dialog", {
      name: "Saved content blocks",
    });

    const newBlockTab = within(reopened).queryByRole("tab", {
      name: "New block",
    });

    const staleEditTab = within(reopened).queryByRole("tab", {
      name: "Edit block",
    });

    if (newBlockTab !== null) {
      fireEvent.click(newBlockTab);
    }

    const nameInput =
      within(reopened).queryByLabelText<HTMLInputElement>("Block name");

    const contentInput =
      within(reopened).queryByLabelText<HTMLTextAreaElement>("Block content");

    expect({
      contentValue: contentInput?.value ?? null,
      hasNewBlockTab: newBlockTab !== null,
      hasStaleEditTab: staleEditTab !== null,
      nameValue: nameInput?.value ?? null,
    }).toStrictEqual({
      contentValue: "",
      hasNewBlockTab: true,
      hasStaleEditTab: false,
      nameValue: "",
    });
  });

  it("surfaces live size, link, image, and spam warnings in EmailPreflightCard and allows collapsing", () => {
    render(
      <EmailPreflightCard
        html='<p><a href="http://insecure.example">Click</a> <img src="https://cdn.acme.example/pic.png"></p>'
        organization={ORG}
        preheader={null}
        subject="FREE MONEY NOW!!!"
      />
    );

    expect(screen.getByText(/warnings found/u)).toBeDefined();
    expect(screen.getByText(/Non-HTTPS/u)).toBeDefined();
    expect(screen.getByText(/Images missing alt attribute/u)).toBeDefined();

    const toggle = screen.getByRole("button", { expanded: true });
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(/Non-HTTPS/u)).toBeNull();
  });
});
