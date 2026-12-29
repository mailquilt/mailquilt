import { Organization } from "@repo/domain";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";

import { instanceStatusHandler } from "../layout/app.fixture.ts";
import { server } from "../test-setup.ts";
import { AddressVerificationIntegrationCard } from "./address-verification-integration-card.tsx";
import { BrandKitTab } from "./brand-kit-tab.tsx";
import { MembersTab } from "./organization-settings-tabs.tsx";
import {
  ACME,
  BOLT,
  organizationsHandler,
  renderWithOrganizations,
} from "./test-organizations.tsx";

const ADMIN_ORG = Schema.decodeUnknownSync(Organization)(ACME);

const ADDRESS_VERIFICATION_URL = `*/api/organizations/${ADMIN_ORG.id}/integrations/address-verification`;

describe("Organization settings regressions", () => {
  afterEach(cleanup);

  it("clears a prior toggle error when editing address verification settings", async () => {
    server.use(
      organizationsHandler([ACME]),
      http.get(ADDRESS_VERIFICATION_URL, () =>
        HttpResponse.json({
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
        })
      ),
      http.patch(ADDRESS_VERIFICATION_URL, () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      )
    );

    renderWithOrganizations(
      <AddressVerificationIntegrationCard organization={ADMIN_ORG} />
    );

    const masterSwitch = await screen.findByRole("switch", {
      name: /ZeroBounce/u,
    });

    fireEvent.click(masterSwitch);

    await expect(screen.findByRole("alert")).resolves.toBeDefined();

    const unmailedSwitch = screen.getByRole("switch", {
      name: /Skip previously mailed contacts/u,
    });

    fireEvent.click(unmailedSwitch);

    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("includes the field name in Brand Kit validation errors, links aria-describedby, focuses the field, and clears errors on edit", async () => {
    server.use(organizationsHandler([ACME]));

    renderWithOrganizations(<BrandKitTab organization={ADMIN_ORG} />);

    const accentInput = await screen.findByLabelText("Accent color");

    fireEvent.change(accentInput, { target: { value: "nothex" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("Accent color:");
    expect(accentInput.getAttribute("aria-invalid")).toBe("true");
    expect(accentInput.getAttribute("aria-describedby")).toBeTruthy();
    expect(document.activeElement).toBe(accentInput);

    fireEvent.change(accentInput, { target: { value: "#D4380F" } });

    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
    expect(accentInput.getAttribute("aria-invalid")).toBeNull();
  });

  it("targets the true social link row when an earlier row is blank (S28-7)", async () => {
    server.use(organizationsHandler([ACME]));

    renderWithOrganizations(<BrandKitTab organization={ADMIN_ORG} />);

    fireEvent.click(await screen.findByRole("button", { name: "Add link" }));
    fireEvent.click(screen.getByRole("button", { name: "Add link" }));

    const secondLabel = screen.getByLabelText("Social link 2 label");
    const secondUrl = screen.getByLabelText("Social link 2 URL");

    fireEvent.change(secondLabel, { target: { value: "Website" } });
    fireEvent.change(secondUrl, {
      target: { value: "http://insecure.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("Social link 2 URL:");
    expect(secondUrl.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(secondUrl);
  });

  it("routes inline member role failures to problem toasts while keeping RecentSignInRequired inline with Confirm sign-in", async () => {
    const ownerOrg = Schema.decodeUnknownSync(Organization)(BOLT);
    let failWithRecentSignIn = false;

    const members = [
      {
        createdAt: "2026-12-01T10:00:00.000Z",
        email: "ada@example.com",
        id: "mem_01h455vb4pex5vsknk084sn02q",
        name: "Ada Lovelace",
        role: "owner",
      },
      {
        createdAt: "2026-12-02T10:00:00.000Z",
        email: "grace@example.com",
        id: "mem_01h455vb4pex5vsknk084sn02r",
        name: "Grace Hopper",
        role: "member",
      },
    ];

    server.use(
      instanceStatusHandler({ magicLinkEnabled: true }),
      organizationsHandler([BOLT]),
      http.get(`*/api/organizations/${BOLT.id}/members`, () =>
        HttpResponse.json(members)
      ),
      http.get(`*/api/organizations/${BOLT.id}/invitations`, () =>
        HttpResponse.json([])
      ),
      http.put(
        `*/api/organizations/${BOLT.id}/members/mem_01h455vb4pex5vsknk084sn02r/role`,
        () =>
          failWithRecentSignIn
            ? HttpResponse.json(
                { _tag: "RecentSignInRequired" },
                { status: 403 }
              )
            : HttpResponse.json(
                { _tag: "InsufficientRole", required: "owner" },
                { status: 403 }
              )
      )
    );

    renderWithOrganizations(<MembersTab organization={ownerOrg} />);

    const roleSelect = await screen.findByLabelText("Role for Grace Hopper");

    const chooseRole = async (name: string) => {
      fireEvent.click(roleSelect);
      const option = await screen.findByRole("option", { name });
      fireEvent.pointerDown(option, { pointerType: "mouse" });
      fireEvent.pointerUp(option, { pointerType: "mouse" });
      fireEvent.click(option);
    };

    await chooseRole("Admin");
    await expect(
      screen.findByText("Only an organization owner can manage members.")
    ).resolves.toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();

    failWithRecentSignIn = true;
    await chooseRole("Owner");

    const alert = await screen.findByRole("alert");

    expect({
      alertText: alert.textContent,
      hasConfirmButton:
        within(alert).queryByRole("button", { name: "Confirm sign-in" }) !==
        null,
      staleToastCleared:
        screen.queryByText("Only an organization owner can manage members.") ===
        null,
    }).toMatchObject({
      alertText: expect.stringContaining("last 10 minutes"),
      hasConfirmButton: true,
      staleToastCleared: true,
    });
  });

  it("shows Brand Check as Off and inactive when organization.brandKit is null for both admins and members", async () => {
    const unconfiguredAdmin = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      brandKit: null,
      role: "admin",
    });

    const unconfiguredMember = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      brandKit: null,
      role: "member",
    });

    server.use(organizationsHandler([{ ...ACME, brandKit: null }]));

    renderWithOrganizations(<BrandKitTab organization={unconfiguredAdmin} />);

    const enforceSwitch = await screen.findByRole("switch", {
      name: /Require brand colors and fonts in Check Mode/u,
    });

    expect(enforceSwitch.getAttribute("aria-checked")).toBe("false");
    expect(
      screen.getByText("Guardrails stay off until you save a Brand Kit.")
    ).toBeDefined();

    cleanup();

    renderWithOrganizations(<BrandKitTab organization={unconfiguredMember} />);

    await expect(
      screen.findByText(/No brand kit has been saved yet/u)
    ).resolves.toBeDefined();

    const row = screen
      .getByText("Require brand colors and fonts in Check Mode")
      .closest("div")?.parentElement;

    expect(row?.textContent).toContain("Off");
    expect(row?.textContent).not.toContain("On");
  });
});
