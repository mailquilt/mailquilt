import { Organization } from "@repo/domain";
import { fireEvent, screen, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { server } from "../test-setup.ts";
import { PostalAddressDialog } from "./postal-address-dialog.tsx";
import {
  BOLT,
  organizationsHandler,
  renderWithOrganizations,
} from "./test-organizations.tsx";

const BOLT_ORG = Schema.decodeUnknownSync(Organization)(BOLT);
const POSTAL_ADDRESS_URL = `*/api/organizations/${BOLT.id}/postal-address`;

const DialogHost = ({
  onSaved,
}: {
  readonly onSaved?: (saved: Organization) => void;
}) => {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <>
      <button onClick={() => setOpen(true)} ref={triggerRef} type="button">
        Edit address
      </button>
      <PostalAddressDialog
        finalFocus={triggerRef}
        onOpenChange={setOpen}
        onSaved={onSaved}
        open={open}
        organization={BOLT_ORG}
      />
    </>
  );
};

describe(PostalAddressDialog, () => {
  it("validates empty input, resets API errors on edit, saves trimmed address, calls onSaved, and restores focus", async () => {
    const savedPayloads: unknown[] = [];
    const onSaved = vi.fn<(saved: Organization) => void>();
    let failFirst = true;

    const updatedOrg = {
      ...BOLT,
      postalAddress: "14 Mill Lane\nBristol BS1 4XE",
    };

    server.use(
      organizationsHandler([BOLT]),
      http.put(POSTAL_ADDRESS_URL, async ({ request }) => {
        if (failFirst) {
          failFirst = false;

          return HttpResponse.json(
            { _tag: "InsufficientRole", required: "admin" },
            { status: 403 }
          );
        }

        savedPayloads.push(await request.json());

        return HttpResponse.json(updatedOrg);
      })
    );

    renderWithOrganizations(<DialogHost onSaved={onSaved} />);

    const trigger = await screen.findByRole("button", { name: "Edit address" });

    fireEvent.click(trigger);

    const dialog = await screen.findByRole("dialog", {
      name: "Add postal address",
    });

    const textarea = within(dialog).getByRole("textbox", {
      name: "Postal address",
    });

    await expect.poll(() => document.activeElement).toBe(textarea);

    const placeholderShown = dialog.textContent?.includes(
      "Your postal address goes here"
    );

    fireEvent.change(textarea, { target: { value: "   " } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save postal address" })
    );

    const validationAlert = await within(dialog).findByRole("alert");

    const validationState = {
      focusedTextarea: document.activeElement === textarea,
      message: validationAlert.textContent,
      savedPayloads: [...savedPayloads],
    };

    fireEvent.change(textarea, {
      target: { value: "  14 Mill Lane\nBristol BS1 4XE  " },
    });

    const previewUpdated = dialog.textContent?.includes(
      "Bolt Weekly, 14 Mill Lane, Bristol BS1 4XE"
    );

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save postal address" })
    );

    await within(dialog).findByText(
      "Only an organization owner or admin can change the postal address."
    );

    fireEvent.change(textarea, {
      target: { value: "14 Mill Lane\nBristol BS1 4XE" },
    });

    const errorCleared =
      within(dialog).queryByText(
        "Only an organization owner or admin can change the postal address."
      ) === null;

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save postal address" })
    );

    await screen.findByText("Saved the postal address");
    await expect
      .poll(() => screen.queryByRole("dialog", { name: "Add postal address" }))
      .toBeNull();
    await expect.poll(() => document.activeElement).toBe(trigger);

    expect({
      errorCleared,
      placeholderShown,
      previewUpdated,
      savedPayloads,
      validationState,
    }).toStrictEqual({
      errorCleared: true,
      placeholderShown: true,
      previewUpdated: true,
      savedPayloads: [{ postalAddress: "14 Mill Lane\nBristol BS1 4XE" }],
      validationState: {
        focusedTextarea: true,
        message: "Enter your organization’s postal address.",
        savedPayloads: [],
      },
    });
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({
        id: BOLT.id,
        postalAddress: "14 Mill Lane\nBristol BS1 4XE",
      })
    );
  });
});
