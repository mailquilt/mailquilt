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

const ZEROBOUNCE_URL = `*/api/organizations/${ADMIN_ORG.id}/integrations/address-verification`;

const CONNECTED_ZEROBOUNCE = {
  createdAt: "2026-12-19T08:00:00.000Z",
  enabled: true,
  id: "int_01h455vb4pex5vsknk084sn02q",
  kind: "address-verification",
  settings: {
    actionOnCatchAll: "flag",
    actionOnInvalid: "block",
    onlyUnmailed: true,
    runOnImports: true,
    runOnSignups: true,
  },
  updatedAt: "2026-12-19T08:00:00.000Z",
  vendor: "zerobounce",
};

const DEFAULT_SETTINGS = {
  disposableImport: "flag",
  disposableSignup: "block",
  mx: "block",
  role: "flag",
};

describe("Organization settings: Address checks tab", () => {
  it("lists all 6 settings tabs in order and lets an admin edit and save policies", async () => {
    let savedPayload: AddressCheckSettings | undefined;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(ADDRESS_CHECKS_URL, () => HttpResponse.json(DEFAULT_SETTINGS)),
      http.get(ZEROBOUNCE_URL, () => HttpResponse.json(null)),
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
        "Incoming webhooks",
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
      http.get(ADDRESS_CHECKS_URL, () => HttpResponse.json(DEFAULT_SETTINGS)),
      http.get(ZEROBOUNCE_URL, () => HttpResponse.json(null))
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
      http.get(ZEROBOUNCE_URL, () => HttpResponse.json(null)),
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

  it("shows an inline error on rejected ZeroBounce keys and connects on valid keys", async () => {
    let connectAttempts = 0;
    let submittedPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(ADDRESS_CHECKS_URL, () => HttpResponse.json(DEFAULT_SETTINGS)),
      http.get(ZEROBOUNCE_URL, () => HttpResponse.json(null)),
      http.put(ZEROBOUNCE_URL, async ({ request }) => {
        connectAttempts += 1;
        submittedPayload = await request.json();

        if (connectAttempts === 1) {
          return HttpResponse.json(
            {
              _tag: "InvalidIntegrationApiKey",
              detail: "ZeroBounce rejected that API key.",
            },
            { status: 422 }
          );
        }

        return HttpResponse.json(CONNECTED_ZEROBOUNCE);
      })
    );

    renderWithOrganizations(
      <OrganizationSettingsPage
        activeTab="address-checks"
        organization={ADMIN_ORG}
      />
    );

    await screen.findByText("Direct customer-owned subprocessor");

    const keyInput = screen.getByLabelText("ZeroBounce API key");

    expect(keyInput).toHaveProperty("value", "");

    fireEvent.change(keyInput, { target: { value: "test-bad-key" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect ZeroBounce" }));

    await screen.findByText("ZeroBounce rejected that API key");

    fireEvent.change(keyInput, { target: { value: "test-key-one" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect ZeroBounce" }));

    await screen.findByText("Connected ZeroBounce integration");
    await screen.findByText("Subprocessor disclosure");

    expect(submittedPayload).toMatchObject({
      apiKey: "test-key-one",
      vendor: "zerobounce",
    });
  });

  it("pauses and dims policies, rotates API key via dialog, and disconnects via confirmation dialog", async () => {
    const patches: unknown[] = [];
    let disconnected = false;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(ADDRESS_CHECKS_URL, () => HttpResponse.json(DEFAULT_SETTINGS)),
      http.get(ZEROBOUNCE_URL, () => HttpResponse.json(CONNECTED_ZEROBOUNCE)),
      http.patch(ZEROBOUNCE_URL, async ({ request }) => {
        const body = await request.json();

        patches.push(body);

        return HttpResponse.json(CONNECTED_ZEROBOUNCE);
      }),
      http.delete(ZEROBOUNCE_URL, () => {
        disconnected = true;

        return new HttpResponse(null, { status: 204 });
      })
    );

    renderWithOrganizations(
      <OrganizationSettingsPage
        activeTab="address-checks"
        organization={ADMIN_ORG}
      />
    );

    await screen.findByText("Subprocessor disclosure");

    fireEvent.click(screen.getByRole("switch", { name: "Enable ZeroBounce" }));

    expect(
      screen.getByText(
        "Paused: save changes to stop sending addresses to ZeroBounce."
      )
    ).toBeTruthy();

    const zbSaveButton = screen
      .getAllByRole("button", { name: "Save changes" })
      .at(-1);

    if (zbSaveButton !== undefined) {
      fireEvent.click(zbSaveButton);
    }

    await screen.findByText("Saved ZeroBounce settings");

    fireEvent.click(screen.getByRole("button", { name: "Rotate API key" }));

    const rotateDialog = await screen.findByRole("dialog", {
      name: "Rotate ZeroBounce API key",
    });

    fireEvent.change(
      within(rotateDialog).getByLabelText("New ZeroBounce API key"),
      { target: { value: "test-key-two" } }
    );
    fireEvent.click(
      within(rotateDialog).getByRole("button", { name: "Save new key" })
    );

    await screen.findByText("Updated ZeroBounce API key");

    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));

    const disconnectDialog = await screen.findByRole("alertdialog", {
      name: "Disconnect ZeroBounce?",
    });

    fireEvent.click(
      within(disconnectDialog).getByRole("button", { name: "Disconnect" })
    );

    await screen.findByText("Disconnected ZeroBounce");
    await screen.findByText("Direct customer-owned subprocessor");

    expect(patches).toContainEqual(expect.objectContaining({ enabled: false }));
    expect(patches).toContainEqual(
      expect.objectContaining({ apiKey: "test-key-two" })
    );
    expect(disconnected).toBeTruthy();
  });

  it("renders a read-only connected ZeroBounce view for members without secret or disconnect controls", async () => {
    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "member" }])
      ),
      http.get(ADDRESS_CHECKS_URL, () => HttpResponse.json(DEFAULT_SETTINGS)),
      http.get(ZEROBOUNCE_URL, () => HttpResponse.json(CONNECTED_ZEROBOUNCE))
    );

    renderWithOrganizations(
      <OrganizationSettingsPage
        activeTab="address-checks"
        organization={MEMBER_ORG}
      />
    );

    await screen.findByText("Subprocessor disclosure");

    expect(
      screen.getByText(
        "Only an organization admin or owner can configure ZeroBounce."
      )
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Rotate API key" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
    expect(screen.queryAllByRole("switch")).toHaveLength(0);
  });
});
