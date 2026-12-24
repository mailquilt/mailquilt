import { Organization } from "@repo/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { ImportSuppressionsDialog } from "./import-suppressions-dialog.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const preventAnchorNav = (event: MouseEvent) => {
  if (event.target instanceof HTMLAnchorElement) {
    event.preventDefault();
  }
};

describe(ImportSuppressionsDialog, () => {
  it("shows preview count summary and downloads all skipped rows as formula-safe CSV", async () => {
    const createObjectUrlSpy = vi.spyOn(URL, "createObjectURL");

    document.addEventListener("click", preventAnchorNav, true);

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );

    renderWithOrganizations(
      <ImportSuppressionsDialog
        finalFocus={{ current: null }}
        onOpenChange={() => {}}
        open
        organization={organization}
      />
    );

    const csv = [
      "email",
      "valid@example.com",
      "=CMD()",
      "+bad",
      "-minus",
      "@at",
    ].join("\n");

    const file = new File([csv], "suppressions.csv", { type: "text/csv" });
    const fileInput = await screen.findByLabelText("CSV file");

    fireEvent.change(fileInput, { target: { files: [file] } });

    await screen.findByText(
      "Showing 3 of 4 skipped rows. Download the CSV for all 4."
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Download skipped rows CSV" })
    );

    await waitFor(() => {
      expect(createObjectUrlSpy).toHaveBeenCalledOnce();
    });

    const blob = createObjectUrlSpy.mock.calls[0]?.[0];
    const csvText = blob instanceof Blob ? await blob.text() : undefined;

    document.removeEventListener("click", preventAnchorNav, true);
    createObjectUrlSpy.mockRestore();

    expect(csvText).toBe(
      "row_number,column,value\r\n3,email,'=CMD()\r\n4,email,'+bad\r\n5,email,'-minus\r\n6,email,'@at\r\n"
    );
  });

  it("keeps the CSV dropzone accessible on mobile viewports", async () => {
    window.happyDOM?.setViewport({ height: 844, width: 390 });

    try {
      server.use(
        http.get("*/api/organizations", () => HttpResponse.json([ACME]))
      );

      renderWithOrganizations(
        <ImportSuppressionsDialog
          finalFocus={{ current: null }}
          onOpenChange={() => {}}
          open
          organization={organization}
        />
      );

      const dropButton = await screen.findByRole("button", {
        name: "Tap to choose a CSV file",
      });

      const dropzone = dropButton.closest(".mq-dropzone");

      expect(dropzone).not.toBeNull();
      expect(dropzone?.className).not.toContain("max-sm:hidden");
      expect(screen.getByText("Tap to choose a CSV file")).toBeTruthy();
      expect(screen.queryByText("Drop a CSV file here")).toBeNull();
    } finally {
      window.happyDOM?.setViewport({ height: 768, width: 1024 });
    }
  });
});
