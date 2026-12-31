import { Organization, RECIPIENT_LOCALES, SegmentIdSchema } from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { NewSegmentPage, SegmentDetailPage } from "./segment-builder-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const SAVED_SEGMENT_ID = SegmentIdSchema.make("seg_01h455vb4pex5vsknk084sn02q");

const mockBuilderEndpoints = () => [
  http.get("*/api/organizations", () => HttpResponse.json([ACME])),
  http.get("*/api/organizations/:organizationId/lists", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/tags", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/contact-fields", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/campaigns", () =>
    HttpResponse.json({
      campaigns: [],
      next: null,
      previous: null,
      start: 0,
      total: 0,
    })
  ),
  http.get("*/api/organizations/:organizationId/segments", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/incoming-webhooks", () =>
    HttpResponse.json([])
  ),
  http.post("*/api/organizations/:organizationId/segments/preview", () =>
    HttpResponse.json({
      contacts: [],
      emailable: 0,
      next: null,
      previous: null,
      start: 0,
      total: 0,
    })
  ),
];

describe("Segment builder locale multi-select picker", () => {
  it("manages Locale is_one_of summaries across 0, 1, 2-3, 4+, and Clear in the desktop popover", async () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    window.happyDOM?.setViewport({ height: 900, width: 1440 });

    try {
      server.use(...mockBuilderEndpoints());
      renderWithOrganizations(<NewSegmentPage organization={organization} />);

      fireEvent.click(
        await screen.findByRole("button", { name: /Attribute/u })
      );
      fireEvent.click(await screen.findByRole("option", { name: "Locale" }));

      const trigger = await screen.findByRole("button", {
        name: /Languages.*Choose languages…/u,
      });

      fireEvent.click(trigger);
      await screen.findByText("0 of 50 selected");

      const search = screen.getByLabelText("Search languages");
      fireEvent.change(search, { target: { value: "Arabic" } });
      fireEvent.click(await screen.findByRole("checkbox", { name: /ar/iu }));

      expect({
        bdiDir: trigger.querySelector("bdi")?.getAttribute("dir"),
        bdiText: trigger.querySelector("bdi")?.textContent,
        countVisible: screen.queryByText("1 of 50 selected") !== null,
      }).toStrictEqual({
        bdiDir: "rtl",
        bdiText: "العربية",
        countVisible: true,
      });

      fireEvent.change(search, { target: { value: "" } });
      fireEvent.click(screen.getByRole("checkbox", { name: /Deutsch/u }));
      fireEvent.click(
        screen.getByRole("checkbox", { name: /^fr\s+Français/iu })
      );

      expect(trigger.textContent).toContain("3 languages: AR, DE, FR");

      fireEvent.click(screen.getByRole("checkbox", { name: /日本語/u }));

      expect({
        countVisible: screen.queryByText("4 of 50 selected") !== null,
        summary: trigger.textContent,
      }).toStrictEqual({
        countVisible: true,
        summary: expect.stringContaining("4 languages: AR, DE, FR, +1 more"),
      });

      fireEvent.click(screen.getByRole("button", { name: "Clear" }));

      expect({
        countVisible: screen.queryByText("0 of 50 selected") !== null,
        summary: trigger.textContent,
      }).toStrictEqual({
        countVisible: true,
        summary: expect.stringContaining("Choose languages…"),
      });
    } finally {
      window.happyDOM?.setViewport({
        height: originalHeight,
        width: originalWidth,
      });
    }
  });

  it("caps Locale multi-select trigger summary cleanly when all 50 locales are selected", async () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    window.happyDOM?.setViewport({ height: 900, width: 1440 });

    try {
      server.use(
        http.get(
          `*/api/organizations/:organizationId/segments/${SAVED_SEGMENT_ID}`,
          () =>
            HttpResponse.json({
              createdAt: "2026-12-01T09:00:00.000Z",
              definition: {
                match: "all" as const,
                rules: [
                  {
                    kind: "locale" as const,
                    operator: "is_one_of" as const,
                    values: [...RECIPIENT_LOCALES],
                  },
                ],
              },
              id: SAVED_SEGMENT_ID,
              name: "All 50 locales",
              updatedAt: "2026-12-18T09:00:00.000Z",
            })
        ),
        ...mockBuilderEndpoints()
      );

      renderWithOrganizations(
        <SegmentDetailPage
          organization={organization}
          segmentId={SAVED_SEGMENT_ID}
        />
      );

      const trigger = await screen.findByRole("button", {
        name: /Languages.*50 languages:/u,
      });

      expect(trigger.textContent).toContain("+47 more");
    } finally {
      window.happyDOM?.setViewport({
        height: originalHeight,
        width: originalWidth,
      });
    }
  });

  it("opens a Drawer bottom sheet for Locale is_one_of on narrow phone viewports", async () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    window.happyDOM?.setViewport({ height: 844, width: 390 });

    try {
      server.use(...mockBuilderEndpoints());
      renderWithOrganizations(<NewSegmentPage organization={organization} />);

      fireEvent.click(
        await screen.findByRole("button", { name: /Attribute/u })
      );
      fireEvent.click(await screen.findByRole("option", { name: "Locale" }));

      const trigger = await screen.findByRole("button", {
        name: /Languages.*Choose languages…/u,
      });

      fireEvent.click(trigger);

      const sheet = await screen.findByRole("dialog", {
        name: "Select languages",
      });

      expect({
        hasClear:
          within(sheet).queryByRole("button", { name: "Clear" }) !== null,
        hasClose:
          within(sheet).queryByRole("button", {
            name: "Close language picker",
          }) !== null,
        hasZeroCount: within(sheet).queryByText("0 of 50 selected") !== null,
      }).toStrictEqual({
        hasClear: true,
        hasClose: true,
        hasZeroCount: true,
      });

      fireEvent.click(
        within(sheet).getByRole("checkbox", { name: /Deutsch/u })
      );
      expect(within(sheet).getByText("1 of 50 selected")).toBeDefined();

      fireEvent.click(within(sheet).getByRole("button", { name: "Done" }));

      await waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Select languages" })
        ).toBeNull();
      });

      expect(trigger.textContent).toMatch(/de.*Deutsch/u);
    } finally {
      window.happyDOM?.setViewport({
        height: originalHeight,
        width: originalWidth,
      });
    }
  });
});
