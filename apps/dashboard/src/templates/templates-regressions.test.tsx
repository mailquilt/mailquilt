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
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { InsertContentBlockButton } from "./content-blocks-dialog.tsx";
import { createRetryableModuleLoader } from "./mailquilt-editor-host.tsx";
import { insertBlockSnippetForFormat } from "./template-editor-page.tsx";
import { TemplateVariablesPanel } from "./template-variables-panel.tsx";
import type { EditableTemplateVariable } from "./template-variables-panel.tsx";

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

const StatefulVariablesPanel = () => {
  const [variables, setVariables] = useState<
    readonly EditableTemplateVariable[]
  >([]);

  return (
    <TemplateVariablesPanel onChange={setVariables} variables={variables} />
  );
};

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

  it("inserts MJML content blocks inside mj-column or mj-body when unfocused (S34-3)", () => {
    const mjmlWithColumn =
      "<mjml><mj-body><mj-section><mj-column><mj-text>Hi</mj-text></mj-column></mj-section></mj-body></mjml>";

    const unfocused = insertBlockSnippetForFormat(
      mjmlWithColumn,
      "<p>Footer</p>",
      "mjml",
      null,
      false
    );

    expect(unfocused.value).toContain("<mj-text>\n<p>Footer</p>\n</mj-text>");
    expect(unfocused.value.indexOf("<p>Footer</p>")).toBeLessThan(
      unfocused.value.indexOf("</mj-column>")
    );

    const mjmlBodyOnly = "<mjml><mj-body></mj-body></mjml>";

    const wrappedSection = insertBlockSnippetForFormat(
      mjmlBodyOnly,
      "<p>Body</p>",
      "mjml",
      null,
      false
    );

    expect(wrappedSection.value).toContain("<mj-section>");
    expect(wrappedSection.value.indexOf("<p>Body</p>")).toBeLessThan(
      wrappedSection.value.indexOf("</mj-body>")
    );
  });

  it("avoids double-wrapping MJML snippets when cursor is already inside mj-text (S34-3)", () => {
    const mjmlWithColumn =
      "<mjml><mj-body><mj-section><mj-column><mj-text>Hi</mj-text></mj-column></mj-section></mj-body></mjml>";

    const textarea = document.createElement("textarea");

    textarea.value = mjmlWithColumn;
    const insideTextOffset = mjmlWithColumn.indexOf("Hi") + 2;

    textarea.selectionStart = insideTextOffset;
    textarea.selectionEnd = insideTextOffset;

    const insideText = insertBlockSnippetForFormat(
      mjmlWithColumn,
      "<strong> there</strong>",
      "mjml",
      textarea,
      true
    );

    expect(insideText.value).toContain(
      "Hi\n<strong> there</strong>\n</mj-text>"
    );
    expect(insideText.value.match(/<mj-text>/gu)).toHaveLength(1);
  });

  it("defers blank-row variable errors until blur while keeping newly added rows calm and flagging duplicates immediately", () => {
    render(<StatefulVariablesPanel />);

    fireEvent.click(screen.getByRole("button", { name: "Add variable" }));

    const firstKey = screen.getByLabelText("Variable 1 key");

    const beforeBlur = {
      alerts: screen.queryAllByRole("alert").length,
      ariaInvalid: firstKey.getAttribute("aria-invalid"),
      focused: document.activeElement === firstKey,
      placeholder: firstKey.getAttribute("placeholder"),
    };

    fireEvent.blur(firstKey);

    const afterBlur = {
      alertText: screen.getByRole("alert").textContent,
      ariaInvalid: firstKey.getAttribute("aria-invalid"),
    };

    fireEvent.click(screen.getByRole("button", { name: "Add variable" }));

    const secondKey = screen.getByLabelText("Variable 2 key");

    const afterSecondAdd = {
      alerts: screen.getAllByRole("alert").length,
      ariaInvalid: secondKey.getAttribute("aria-invalid"),
      focused: document.activeElement === secondKey,
    };

    fireEvent.change(firstKey, { target: { value: "customer_id" } });
    fireEvent.change(secondKey, { target: { value: "CUSTOMER_ID" } });

    expect({
      afterBlur,
      afterSecondAdd,
      beforeBlur,
      duplicateAlert: screen.getByRole("alert").textContent,
    }).toStrictEqual({
      afterBlur: {
        alertText: "Enter a variable key or remove this row.",
        ariaInvalid: "true",
      },
      afterSecondAdd: {
        alerts: 1,
        ariaInvalid: null,
        focused: true,
      },
      beforeBlur: {
        alerts: 0,
        ariaInvalid: null,
        focused: true,
        placeholder: "e.g. customer_id",
      },
      duplicateAlert: "Duplicate variable key “CUSTOMER_ID”.",
    });
  });

  it("renders an error banner with Try again instead of the empty state when saved blocks fail to load", async () => {
    let attempts = 0;

    server.use(
      organizationsHandler([ORG]),
      http.get(`*/api/organizations/${ACME.id}/blocks`, () => {
        attempts += 1;

        if (attempts === 1) {
          return HttpResponse.json(
            { _tag: "InternalServerError", detail: "Temporary failure" },
            { status: 500 }
          );
        }

        return HttpResponse.json([SAMPLE_BLOCK_JSON]);
      })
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

    await expect(
      within(dialog).findByText("Couldn’t load saved blocks")
    ).resolves.toBeDefined();
    expect(within(dialog).queryByText("No saved blocks yet")).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));

    await expect(within(dialog).findByText("CTA Block")).resolves.toBeDefined();
    expect(attempts).toBe(2);
  });

  it("restricts new content blocks to HTML and Markdown and clarifies legacy visual snippet rows", async () => {
    server.use(
      organizationsHandler([ORG]),
      http.get(`*/api/organizations/${ACME.id}/blocks`, () =>
        HttpResponse.json([
          {
            category: "custom",
            content: '{"type":"text","text":"Legacy"}',
            createdAt: "2026-12-01T09:00:00.000Z",
            format: "visual",
            id: "blk_01h455vb4pex5vsknk084sn02r",
            name: "Legacy visual snippet",
            updatedAt: "2026-12-01T09:00:00.000Z",
          },
        ])
      )
    );

    renderWithOrganizations(
      <InsertContentBlockButton
        defaultFormat="visual"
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

    await expect(
      within(dialog).findByText(
        "Visual JSON snippets can’t be inserted here. Save visual rows from the visual editor instead."
      )
    ).resolves.toBeDefined();

    fireEvent.click(within(dialog).getByRole("tab", { name: "New block" }));

    const formatPicker = within(dialog).getByRole("combobox", {
      name: "Format",
    });

    expect(formatPicker.textContent).toBe("Markdown");
    fireEvent.click(formatPicker);

    const options = await screen.findAllByRole("option");
    const optionLabels = options.map((item) => item.textContent);

    expect(optionLabels).toStrictEqual(["HTML", "Markdown"]);
  });

  it("clears the cached module promise after a transient load failure so retry succeeds", async () => {
    let attempts = 0;

    const load = createRetryableModuleLoader(() => {
      attempts += 1;

      if (attempts === 1) {
        return Promise.reject(new Error("Chunk load failed"));
      }

      return Promise.resolve({ loaded: true });
    });

    await expect(load()).rejects.toThrow("Chunk load failed");
    await expect(load()).resolves.toStrictEqual({ loaded: true });
    expect(attempts).toBe(2);
  });
});
