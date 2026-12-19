import type { AddressCheckSettings } from "@repo/domain";
import { AddressCheckSettingsSchema, Organization } from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { server } from "../test-setup.ts";
import { OrganizationSettingsPage } from "./organization-settings-page.tsx";
import { ACME, renderWithOrganizations } from "./test-organizations.tsx";

const ADMIN_ORG = Schema.decodeUnknownSync(Organization)(ACME);

const MEMBER_ORG = Schema.decodeUnknownSync(Organization)({
  ...ACME,
  role: "member",
});

const ADDRESS_CHECKS_URL = `*/api/organizations/${ADMIN_ORG.id}/settings/address-checks`;

const DEFAULT_SETTINGS = {
  disposableImport: "flag",
  disposableSignup: "block",
  mx: "block",
  role: "flag",
};

describe("Organization settings: Address checks tab", () => {
  it("lists all 5 settings tabs in order and lets an admin edit and save policies", async () => {
    let savedPayload: AddressCheckSettings | undefined;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(ADDRESS_CHECKS_URL, () => HttpResponse.json(DEFAULT_SETTINGS)),
      http.put(ADDRESS_CHECKS_URL, async ({ request }) => {
        const body = Schema.decodeUnknownSync(AddressCheckSettingsSchema)(
          await request.json()
        );

        savedPayload = body;

        return HttpResponse.json(body);
      })
    );

    renderWithOrganizations(
      <OrganizationSettingsPage
        activeTab="address-checks"
        organization={ADMIN_ORG}
      />
    );

    await screen.findByText("Built-in address checks");

    const tabs = screen.getAllByRole("tab");

    const saveButton = screen.getByRole("button", { name: "Save changes" });

    expect({
      saveInitiallyDisabled: saveButton.hasAttribute("disabled"),
      subtitle: screen.getByText(
        "Syntax is always on. Never probes recipient SMTP servers on port 25."
      ).textContent,
      tabs: tabs.map((tab) => tab.textContent?.trim()),
    }).toStrictEqual({
      saveInitiallyDisabled: true,
      subtitle:
        "Syntax is always on. Never probes recipient SMTP servers on port 25.",
      tabs: [
        "General",
        "Members",
        "API keys",
        "Address checks",
        "Security log",
      ],
    });

    const roleGroup = screen.getByRole("group", {
      name: "Role addresses",
    });

    fireEvent.click(within(roleGroup).getByRole("radio", { name: "Block" }));

    expect({
      dirtyHint: screen.getByText("You have unsaved policy changes.")
        .textContent,
      saveEnabled: !saveButton.hasAttribute("disabled"),
    }).toStrictEqual({
      dirtyHint: "You have unsaved policy changes.",
      saveEnabled: true,
    });

    fireEvent.click(saveButton);

    await screen.findByText("Saved address check policies");

    await waitFor(() => {
      expect(
        screen
          .getByRole("button", { name: "Save changes" })
          .hasAttribute("disabled")
      ).toBeTruthy();
    });

    expect(savedPayload).toStrictEqual({
      ...DEFAULT_SETTINGS,
      role: "block",
    });
  });

  it("renders a calm read-only view for members without radio groups or Save button", async () => {
    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "member" }])
      ),
      http.get(ADDRESS_CHECKS_URL, () => HttpResponse.json(DEFAULT_SETTINGS))
    );

    renderWithOrganizations(
      <OrganizationSettingsPage
        activeTab="address-checks"
        organization={MEMBER_ORG}
      />
    );

    await screen.findByText("Built-in address checks");

    expect({
      blockChips: screen.getAllByText("Block").length,
      flagChips: screen.getAllByText("Flag").length,
      footer: screen.getByText(
        "Only an organization admin or owner can change address check policies."
      ).textContent,
      radios: screen.queryAllByRole("radio").length,
      saveButton: screen.queryByRole("button", { name: "Save changes" }),
    }).toStrictEqual({
      blockChips: 2,
      flagChips: 2,
      footer:
        "Only an organization admin or owner can change address check policies.",
      radios: 0,
      saveButton: null,
    });
  });

  it("shows LoadFailed with retry when settings fail to load and an error banner when saving fails", async () => {
    let attempts = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(ADDRESS_CHECKS_URL, () => {
        attempts += 1;

        if (attempts === 1) {
          return HttpResponse.error();
        }

        return HttpResponse.json(DEFAULT_SETTINGS);
      }),
      http.put(ADDRESS_CHECKS_URL, () => HttpResponse.error())
    );

    renderWithOrganizations(
      <OrganizationSettingsPage
        activeTab="address-checks"
        organization={ADMIN_ORG}
      />
    );

    await screen.findByText("Address check settings didn’t load");

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await screen.findByText("Built-in address checks");

    const mxGroup = screen.getByRole("group", {
      name: "Domain MX check",
    });

    fireEvent.click(within(mxGroup).getByRole("radio", { name: "Flag" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await expect(screen.findByRole("alert")).resolves.toBeTruthy();
  });
});
