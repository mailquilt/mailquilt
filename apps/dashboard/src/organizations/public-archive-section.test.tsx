import { Organization, PublicArchiveSettingsInput } from "@repo/domain";
import type { PublicArchiveSettingsInputValue } from "@repo/domain";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { server } from "../test-setup.ts";
import { PublicArchiveSection } from "./public-archive-section.tsx";
import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "./test-organizations.tsx";

const ADMIN_ORG = Schema.decodeUnknownSync(Organization)(ACME);

const MEMBER_ORG = Schema.decodeUnknownSync(Organization)({
  ...ACME,
  publicArchiveEnabled: true,
  publicArchiveSlug: "acme-dispatch",
  role: "member",
});

describe(PublicArchiveSection, () => {
  afterEach(cleanup);

  it("enables the public web archive, validates slug, and shows copyable archive and RSS URLs", async () => {
    let savedPayload: PublicArchiveSettingsInputValue | null = null;

    server.use(
      organizationsHandler(),
      http.patch(
        "*/api/organizations/:organizationId/archive-settings",
        async ({ request }) => {
          savedPayload = Schema.decodeUnknownSync(PublicArchiveSettingsInput)(
            await request.json()
          );

          return HttpResponse.json({
            ...ACME,
            publicArchiveDescription: "Weekly release notes",
            publicArchiveEnabled: true,
            publicArchiveSlug: "acme-dispatch",
            publicArchiveTitle: "Acme Dispatch",
          });
        }
      )
    );

    renderWithOrganizations(
      <PublicArchiveSection
        organization={ADMIN_ORG}
        publicPagesOrigin="https://pages.mailquilt.test"
      />
    );

    fireEvent.click(
      await screen.findByRole("switch", {
        name: "Enable public web archive and RSS feed",
      })
    );
    fireEvent.change(screen.getByLabelText("Archive slug"), {
      target: { value: "acme-dispatch" },
    });
    fireEvent.change(screen.getByLabelText("Archive title (optional)"), {
      target: { value: "Acme Dispatch" },
    });
    fireEvent.change(screen.getByLabelText("Archive description (optional)"), {
      target: { value: "Weekly release notes" },
    });

    expect(
      screen.getByText("https://pages.mailquilt.test/archive/acme-dispatch")
    ).toBeDefined();
    expect(
      screen.getByText(
        "https://pages.mailquilt.test/archive/acme-dispatch/rss.xml"
      )
    ).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Save archive settings" })
    );

    await expect(
      screen.findByText("Saved public archive settings")
    ).resolves.toBeDefined();

    expect(savedPayload).toStrictEqual({
      description: "Weekly release notes",
      enabled: true,
      slug: "acme-dispatch",
      title: "Acme Dispatch",
    });
  });

  it("renders a read-only summary for non-admin members", async () => {
    server.use(organizationsHandler());

    renderWithOrganizations(
      <PublicArchiveSection
        organization={MEMBER_ORG}
        publicPagesOrigin="https://pages.mailquilt.test"
      />
    );

    await expect(
      screen.findByText("Enabled at /archive/acme-dispatch")
    ).resolves.toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Save archive settings" })
    ).toBeNull();
  });

  it("reconciles clean drafts with background organization refetches while preserving dirty edits", async () => {
    server.use(organizationsHandler());

    const refetched = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      publicArchiveEnabled: true,
      publicArchiveSlug: "synced-slug",
      publicArchiveTitle: "Synced Archive",
    });

    const refetchedAgain = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      publicArchiveEnabled: true,
      publicArchiveSlug: "server-update",
    });

    const Harness = () => {
      const [org, setOrg] = useState(ADMIN_ORG);

      return (
        <div>
          <button
            onClick={() => {
              setOrg(refetched);
            }}
            type="button"
          >
            Sync first
          </button>
          <button
            onClick={() => {
              setOrg(refetchedAgain);
            }}
            type="button"
          >
            Sync second
          </button>
          <PublicArchiveSection
            organization={org}
            publicPagesOrigin="https://pages.mailquilt.test"
          />
        </div>
      );
    };

    renderWithOrganizations(<Harness />);

    const slugInput =
      await screen.findByLabelText<HTMLInputElement>("Archive slug");

    expect(slugInput.value).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "Sync first" }));

    expect(screen.getByLabelText<HTMLInputElement>("Archive slug").value).toBe(
      "synced-slug"
    );

    fireEvent.change(screen.getByLabelText("Archive slug"), {
      target: { value: "unsaved-edit" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Sync second" }));

    expect(screen.getByLabelText<HTMLInputElement>("Archive slug").value).toBe(
      "unsaved-edit"
    );
  });

  it("links inline validation errors with aria-describedby and focuses the invalid field on submit", async () => {
    server.use(organizationsHandler());

    renderWithOrganizations(
      <PublicArchiveSection
        organization={ADMIN_ORG}
        publicPagesOrigin="https://pages.mailquilt.test"
      />
    );

    fireEvent.click(
      await screen.findByRole("switch", {
        name: "Enable public web archive and RSS feed",
      })
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Save archive settings" })
    );

    const slugInput = screen.getByLabelText("Archive slug");
    const errorId = slugInput.getAttribute("aria-describedby");

    expect(slugInput.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(slugInput);
    expect(errorId).toBeTruthy();
    expect(
      errorId
        ? document.querySelector(`#${CSS.escape(errorId)}`)?.textContent
        : null
    ).toBe("Enter a URL slug before enabling the public archive.");
  });

  it("shows a problem toast when clipboard copying is rejected", async () => {
    server.use(organizationsHandler());

    const originalClipboard = navigator.clipboard;

    // oxlint-disable-next-line landmines-testing/no-test-doubles -- happy-dom has no API to force clipboard rejection.
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: () => Promise.reject(new Error("Permission denied")),
      },
    });

    try {
      renderWithOrganizations(
        <PublicArchiveSection
          organization={MEMBER_ORG}
          publicPagesOrigin="https://pages.mailquilt.test"
        />
      );

      const copyButtons = await screen.findAllByRole("button", {
        name: "Copy",
      });

      if (copyButtons[0] !== undefined) {
        fireEvent.click(copyButtons[0]);
      }

      await expect(
        screen.findByText("Couldn’t copy URL")
      ).resolves.toBeDefined();
    } finally {
      // oxlint-disable-next-line landmines-testing/no-test-doubles -- restores navigator.clipboard after simulating denial.
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: originalClipboard,
      });
    }
  });
});
