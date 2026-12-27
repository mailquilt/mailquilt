import { ContentBlock, Organization } from "@repo/domain";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { InsertContentBlockButton } from "./content-blocks-dialog.tsx";
import { TemplateVariablesPanel } from "./template-variables-panel.tsx";

const ORG = Schema.decodeUnknownSync(Organization)(ACME);

const SAMPLE_BLOCK_JSON = {
  category: "cta",
  content: "<p>Click here</p>",
  createdAt: "2026-12-01T09:00:00.000Z",
  format: "html",
  id: "blk_01h455vb4pex5vsknk084sn02q",
  name: "CTA Block",
  updatedAt: "2026-12-01T09:00:00.000Z",
} as const;

const SAMPLE_BLOCK = Schema.decodeUnknownSync(Schema.toCodecJson(ContentBlock))(
  SAMPLE_BLOCK_JSON
);

describe("templates regressions", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders separate error alerts for variable key and description errors (S34-1)", () => {
    render(
      <TemplateVariablesPanel
        onChange={() => {}}
        variables={[
          {
            description: "x".repeat(205),
            id: "row-1",
            key: "bad key!",
            required: false,
            type: "string",
          },
        ]}
      />
    );

    const keyInput = screen.getByLabelText("Variable 1 key");
    const descInput = screen.getByLabelText("Description for bad key!");
    const keyErrId = keyInput.getAttribute("aria-describedby");
    const descErrId = descInput.getAttribute("aria-describedby");

    expect(keyErrId).toBeTruthy();
    expect(descErrId).toBeTruthy();
    expect(keyErrId).not.toBe(descErrId);
    expect(screen.getAllByRole("alert")).toHaveLength(2);
  });

  it("resets the Edit block form when deleting the currently edited block (S34-2)", async () => {
    let blocks: (typeof SAMPLE_BLOCK_JSON)[] = [SAMPLE_BLOCK_JSON];

    server.use(
      organizationsHandler([ORG]),
      http.get(`*/api/organizations/${ACME.id}/blocks`, () =>
        HttpResponse.json(blocks)
      ),
      http.delete(
        `*/api/organizations/${ACME.id}/blocks/${SAMPLE_BLOCK.id}`,
        () => {
          blocks = [];

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    renderWithOrganizations(
      <InsertContentBlockButton
        defaultFormat="html"
        onInsert={() => {}}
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

    await within(dialog).findByText("CTA Block");
    fireEvent.click(within(dialog).getByRole("button", { name: "Edit" }));
    expect(
      within(dialog).getByRole("tab", { name: "Edit block" })
    ).toBeDefined();

    fireEvent.click(within(dialog).getByRole("tab", { name: "Insert block" }));
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete CTA Block" })
    );

    await waitFor(() => {
      expect(
        within(dialog).getByRole("tab", { name: "New block" })
      ).toBeDefined();
    });
  });
});
