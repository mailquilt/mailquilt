import { Organization } from "@repo/domain";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";

import { server } from "../test-setup.ts";
import { AddressVerificationIntegrationCard } from "./address-verification-integration-card.tsx";
import { BrandKitTab } from "./brand-kit-tab.tsx";
import {
  ACME,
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
    fireEvent.click(screen.getByRole("button", { name: "Save brand kit" }));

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
    fireEvent.click(screen.getByRole("button", { name: "Save brand kit" }));

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("Social link 2 URL:");
    expect(secondUrl.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(secondUrl);
  });
});
