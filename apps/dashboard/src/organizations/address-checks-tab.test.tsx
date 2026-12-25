import type {
  AddressCheckSettings,
  AddressVerificationVendor,
} from "@repo/domain";
import { AddressCheckSettingsSchema, Organization } from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { OrganizationSettingsPage } from "./organization-settings-page.tsx";
import { ACME, renderWithOrganizations } from "./test-organizations.tsx";

const ADMIN_ORG = Schema.decodeUnknownSync(Organization)(ACME);

const MEMBER_ORG = Schema.decodeUnknownSync(Organization)({
  ...ACME,
  role: "member",
});

const ADDRESS_CHECKS_URL = `*/api/organizations/${ADMIN_ORG.id}/settings/address-checks`;

const ADDRESS_VERIFICATION_URL = `*/api/organizations/${ADMIN_ORG.id}/integrations/address-verification`;

const connectedIntegration = (vendor: AddressVerificationVendor) => ({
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
  vendor,
});

const CONNECTED_ZEROBOUNCE = connectedIntegration("zerobounce");
const CONNECTED_MILLIONVERIFIER = connectedIntegration("millionverifier");
const CONNECTED_BOUNCER = connectedIntegration("bouncer");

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
      http.get(ADDRESS_VERIFICATION_URL, () => HttpResponse.json(null)),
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

    const roleGroup = screen.getByRole("radiogroup", {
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
      http.get(ADDRESS_VERIFICATION_URL, () => HttpResponse.json(null))
    );

    renderWithOrganizations(
      <OrganizationSettingsPage
        activeTab="address-checks"
        organization={MEMBER_ORG}
      />
    );

    await screen.findByText("Built-in address checks");
    await screen.findByText(
      "Only an organization admin or owner can connect an address verification provider."
    );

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
      http.get(ADDRESS_VERIFICATION_URL, () => HttpResponse.json(null)),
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

    const mxGroup = screen.getByRole("radiogroup", {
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
      http.get(ADDRESS_VERIFICATION_URL, () => HttpResponse.json(null)),
      http.put(ADDRESS_VERIFICATION_URL, async ({ request }) => {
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

  it("persists pause immediately with rollback on error, rotates API key via dialog, and disconnects via confirmation dialog", async () => {
    const PatchBodySchema = Schema.Struct({
      apiKey: Schema.optionalKey(Schema.String),
      enabled: Schema.optionalKey(Schema.Boolean),
    });

    type PatchBody = typeof PatchBodySchema.Type;

    const patches: PatchBody[] = [];
    let currentIntegration = CONNECTED_ZEROBOUNCE;
    let failNextPatch = true;
    let disconnected = false;

    const { promise: firstPatchGate, resolve: releaseFirstPatch } =
      Promise.withResolvers<undefined>();

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(ADDRESS_CHECKS_URL, () => HttpResponse.json(DEFAULT_SETTINGS)),
      http.get(ADDRESS_VERIFICATION_URL, () =>
        HttpResponse.json(currentIntegration)
      ),
      http.patch(ADDRESS_VERIFICATION_URL, async ({ request }) => {
        const body = Schema.decodeUnknownSync(PatchBodySchema)(
          await request.json()
        );

        patches.push(body);

        if (failNextPatch) {
          failNextPatch = false;
          await firstPatchGate;

          return HttpResponse.json(
            { _tag: "AddressVerificationUnavailable" },
            { status: 503 }
          );
        }

        if (body.enabled !== undefined) {
          currentIntegration = {
            ...currentIntegration,
            enabled: body.enabled,
          };
        }

        return HttpResponse.json(currentIntegration);
      }),
      http.delete(ADDRESS_VERIFICATION_URL, () => {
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

    const importSwitch = screen.getByRole("switch", {
      name: "Verify during Contact imports",
    });

    fireEvent.click(importSwitch);

    const masterSwitch = screen.getByRole("switch", {
      name: "Enable ZeroBounce",
    });

    fireEvent.click(masterSwitch);

    await expect
      .poll(() => masterSwitch.getAttribute("aria-busy"))
      .toBe("true");
    releaseFirstPatch(undefined);

    await screen.findByRole("alert");

    expect({
      masterChecked: masterSwitch.getAttribute("aria-checked"),
      pausedLabel: screen.queryByText("Paused"),
      policyDirty: screen.getByText("You have unsaved ZeroBounce settings.")
        .textContent,
    }).toStrictEqual({
      masterChecked: "true",
      pausedLabel: null,
      policyDirty: "You have unsaved ZeroBounce settings.",
    });

    fireEvent.click(masterSwitch);

    await screen.findByText("Paused ZeroBounce");

    expect({
      footer: screen.getByText(
        "Paused: you have unsaved ZeroBounce policy changes."
      ).textContent,
      masterChecked: masterSwitch.getAttribute("aria-checked"),
    }).toStrictEqual({
      footer: "Paused: you have unsaved ZeroBounce policy changes.",
      masterChecked: "false",
    });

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

    expect({
      disconnected,
      enabledPatch: patches.find((patch) => patch.enabled !== undefined),
      rotatePatch: patches.find((patch) => patch.apiKey !== undefined),
    }).toMatchObject({
      disconnected: true,
      enabledPatch: { enabled: false },
      rotatePatch: { apiKey: "test-key-two" },
    });
  });

  it("renders a read-only connected ZeroBounce view for members without secret or disconnect controls", async () => {
    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "member" }])
      ),
      http.get(ADDRESS_CHECKS_URL, () => HttpResponse.json(DEFAULT_SETTINGS)),
      http.get(ADDRESS_VERIFICATION_URL, () =>
        HttpResponse.json(CONNECTED_ZEROBOUNCE)
      )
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

  it("lets an admin switch providers, clears stale errors, and connects Bouncer with vendor-specific dialogs", async () => {
    let attempts = 0;
    let submittedPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(ADDRESS_CHECKS_URL, () => HttpResponse.json(DEFAULT_SETTINGS)),
      http.get(ADDRESS_VERIFICATION_URL, () => HttpResponse.json(null)),
      http.put(ADDRESS_VERIFICATION_URL, async ({ request }) => {
        attempts += 1;
        submittedPayload = await request.json();

        if (attempts === 1) {
          return HttpResponse.json(
            {
              _tag: "InvalidIntegrationApiKey",
              detail: "Bouncer rejected that API key.",
            },
            { status: 422 }
          );
        }

        return HttpResponse.json(CONNECTED_BOUNCER);
      })
    );

    renderWithOrganizations(
      <OrganizationSettingsPage
        activeTab="address-checks"
        organization={ADMIN_ORG}
      />
    );

    await screen.findByText("Direct customer-owned subprocessor");

    const providerGroup = screen.getByRole("radiogroup", {
      name: "Verification provider",
    });

    fireEvent.click(within(providerGroup).getByText("Bouncer"));

    const bouncerInput = screen.getByLabelText("Bouncer API key");

    expect(
      screen.getByText(
        "Sent via x-api-key header only. Encrypted at rest and write-only."
      )
    ).toBeTruthy();

    fireEvent.change(bouncerInput, { target: { value: "bad-bouncer-key" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect Bouncer" }));

    await screen.findByText("Bouncer rejected that API key");
    await screen.findByText(
      "Check the key in your Bouncer dashboard and try again. Nothing was saved."
    );

    fireEvent.click(within(providerGroup).getByText("MillionVerifier"));
    expect({
      errorCleared: screen.queryByText("Bouncer rejected that API key"),
      keyValue: screen
        .getByLabelText("MillionVerifier API key")
        .getAttribute("value"),
    }).toStrictEqual({
      errorCleared: null,
      keyValue: "",
    });

    fireEvent.click(within(providerGroup).getByText("Bouncer"));
    fireEvent.change(screen.getByLabelText("Bouncer API key"), {
      target: { value: "valid-bouncer-key" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect Bouncer" }));

    await screen.findByText("Connected Bouncer integration");
    await screen.findByText("Subprocessor disclosure");

    expect({
      badge: screen.getByText("Bouncer").textContent,
      disclosure: screen.getByText(
        "Email addresses go directly to Bouncer (api.usebouncer.com) under your own account. Your stored API key is sealed and write-only."
      ).textContent,
      heading: screen.getByText("Third-party address verification").textContent,
      payload: submittedPayload,
      switchExists: Boolean(
        screen.getByRole("switch", { name: "Enable Bouncer" })
      ),
    }).toMatchObject({
      badge: "Bouncer",
      disclosure:
        "Email addresses go directly to Bouncer (api.usebouncer.com) under your own account. Your stored API key is sealed and write-only.",
      heading: "Third-party address verification",
      payload: {
        apiKey: "valid-bouncer-key",
        vendor: "bouncer",
      },
      switchExists: true,
    });

    fireEvent.click(screen.getByRole("button", { name: "Rotate API key" }));
    await screen.findByRole("dialog", { name: "Rotate Bouncer API key" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await screen.findByRole("alertdialog", { name: "Disconnect Bouncer?" });
  });

  it("connects MillionVerifier with the expected PUT payload and displays its disclosure host", async () => {
    let submittedPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(ADDRESS_CHECKS_URL, () => HttpResponse.json(DEFAULT_SETTINGS)),
      http.get(ADDRESS_VERIFICATION_URL, () => HttpResponse.json(null)),
      http.put(ADDRESS_VERIFICATION_URL, async ({ request }) => {
        submittedPayload = await request.json();

        return HttpResponse.json(CONNECTED_MILLIONVERIFIER);
      })
    );

    renderWithOrganizations(
      <OrganizationSettingsPage
        activeTab="address-checks"
        organization={ADMIN_ORG}
      />
    );

    await screen.findByText("Direct customer-owned subprocessor");

    const providerGroup = screen.getByRole("radiogroup", {
      name: "Verification provider",
    });

    fireEvent.click(within(providerGroup).getByText("MillionVerifier"));
    fireEvent.change(screen.getByLabelText("MillionVerifier API key"), {
      target: { value: "mv-test-key" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Connect MillionVerifier" })
    );

    await screen.findByText("Connected MillionVerifier integration");
    await screen.findByText("Subprocessor disclosure");

    expect(submittedPayload).toMatchObject({
      apiKey: "mv-test-key",
      vendor: "millionverifier",
    });
    expect(screen.getByText("MillionVerifier")).toBeTruthy();
    expect(
      screen.getByText(
        "Email addresses go directly to MillionVerifier (api.millionverifier.com) under your own account. Your stored API key is sealed and write-only."
      )
    ).toBeTruthy();
  });

  it("disables vendor switching while connecting and rejects invalid ASCII keys client-side", async () => {
    const pendingConnect = Promise.withResolvers<Response>();

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(ADDRESS_CHECKS_URL, () => HttpResponse.json(DEFAULT_SETTINGS)),
      http.get(ADDRESS_VERIFICATION_URL, () => HttpResponse.json(null)),
      http.put(ADDRESS_VERIFICATION_URL, () => pendingConnect.promise)
    );

    renderWithOrganizations(
      <OrganizationSettingsPage
        activeTab="address-checks"
        organization={ADMIN_ORG}
      />
    );

    await screen.findByText("Direct customer-owned subprocessor");

    const providerGroup = screen.getByRole("radiogroup", {
      name: "Verification provider",
    });

    fireEvent.click(within(providerGroup).getByText("Bouncer"));

    fireEvent.change(screen.getByLabelText("Bouncer API key"), {
      target: { value: "bad-key-✓" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect Bouncer" }));

    await screen.findByText(
      "API keys can contain only printable ASCII characters without line breaks."
    );

    fireEvent.change(screen.getByLabelText("Bouncer API key"), {
      target: { value: "valid-bouncer-key" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect Bouncer" }));

    await screen.findByRole("button", { name: "Connecting…" });

    expect(providerGroup.dataset.disabled).toBeDefined();

    fireEvent.click(within(providerGroup).getByText("MillionVerifier"));
    expect(screen.getByLabelText("Bouncer API key")).toBeTruthy();

    pendingConnect.resolve(HttpResponse.json(CONNECTED_BOUNCER));

    await screen.findByText("Connected Bouncer integration");
  });

  it("reconciles reverted clean policy drafts when a background refetch updates settings", async () => {
    let currentSettings = {
      ...DEFAULT_SETTINGS,
      mx: "flag",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(ADDRESS_CHECKS_URL, () => HttpResponse.json(currentSettings)),
      http.get(ADDRESS_VERIFICATION_URL, () => HttpResponse.json(null))
    );

    const queryClient = createTestQueryClient();

    renderWithOrganizations(
      <OrganizationSettingsPage
        activeTab="address-checks"
        organization={ADMIN_ORG}
      />,
      { queryClient }
    );

    const mxGroup = await screen.findByRole("radiogroup", {
      name: "Domain MX check",
    });

    fireEvent.click(within(mxGroup).getByRole("radio", { name: "Block" }));
    fireEvent.click(within(mxGroup).getByRole("radio", { name: "Flag" }));

    currentSettings = { ...DEFAULT_SETTINGS, mx: "off" };
    await queryClient.invalidateQueries({
      queryKey: ["organizations", ACME.id, "settings", "address-checks"],
    });

    await expect
      .poll(() =>
        within(mxGroup)
          .getByRole("radio", { name: "Off" })
          .getAttribute("aria-checked")
      )
      .toBe("true");
    expect(
      screen
        .getByRole("button", { name: "Save changes" })
        .hasAttribute("disabled")
    ).toBeTruthy();
  });
});
