import { fireEvent, screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { server } from "../test-setup.ts";
import { OrganizationSettingsPage } from "./organization-settings-page.tsx";
import { useOrganizations } from "./organizations.tsx";
import { BOLT, renderWithOrganizations } from "./test-organizations.tsx";

const POSTAL_ADDRESS = `*/api/organizations/${BOLT.id}/postal-address`;
const TRACKING_DOMAIN = `*/api/organizations/${BOLT.id}/tracking-domain`;

const Page = () => {
  const { active } = useOrganizations();

  return active === null ? null : (
    <OrganizationSettingsPage organization={active} />
  );
};

const addressField = () =>
  screen.findByRole("textbox", { name: "Postal address" });

const typeAddress = async (value: string) =>
  fireEvent.change(await addressField(), { target: { value } });

const save = () =>
  fireEvent.click(
    within(screen.getByRole("region", { name: "Postal address" })).getByRole(
      "button",
      { name: "Save changes" }
    )
  );

const trackingField = () =>
  screen.findByRole("textbox", { name: "Tracking domain" });

const typeTrackingDomain = async (value: string) =>
  fireEvent.change(await trackingField(), { target: { value } });

const saveTrackingDomain = () =>
  fireEvent.click(
    within(screen.getByRole("region", { name: "Tracking domain" })).getByRole(
      "button",
      { name: "Save changes" }
    )
  );

describe("Organization settings", () => {
  it("saves the postal address, trimmed, and says so", async () => {
    const saved: unknown[] = [];
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.put(POSTAL_ADDRESS, async ({ request }) => {
        saved.push(await request.json());

        return HttpResponse.json({
          ...BOLT,
          postalAddress: "14 Mill Lane\nBristol BS1 4XE",
        });
      })
    );
    renderWithOrganizations(<Page />);

    await typeAddress("  14 Mill Lane\nBristol BS1 4XE  ");
    save();

    await expect(
      screen.findByText("Saved the postal address")
    ).resolves.toBeDefined();
    expect(saved).toStrictEqual([
      { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
    ]);
  });

  it("refuses an address that's only spaces, says why on the field and saves nothing", async () => {
    let saves = 0;
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.put(POSTAL_ADDRESS, () => {
        saves += 1;

        return HttpResponse.json(BOLT);
      })
    );
    renderWithOrganizations(<Page />);

    await typeAddress(" \n ");
    save();

    await expect(screen.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "Enter your organization’s postal address."
    );
    expect(document.activeElement).toBe(await addressField());
    expect(saves).toBe(0);
  });

  it("shows how every campaign's footer reads with the address as it's typed", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT]))
    );
    renderWithOrganizations(<Page />);

    const caption = await screen.findByText("How it ends every campaign");
    const footer = caption.closest("figure") ?? caption;

    expect(footer.textContent).toContain("Your postal address goes here");

    await typeAddress("1 Main Street\n\nSpringfield");

    expect(footer.textContent).toContain(
      "Bolt Weekly, 1 Main Street, Springfield"
    );
  });

  it("keeps what was typed and says so when the address can't be saved, until it's changed", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.put(POSTAL_ADDRESS, () => HttpResponse.error())
    );
    renderWithOrganizations(<Page />);

    await typeAddress("1 Main Street");
    save();

    await expect(screen.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "Mailquilt couldn’t save the postal address. Check your connection, then try again."
    );
    const field = await addressField();

    expect(field.textContent).toBe("1 Main Street");

    await typeAddress("1 Main Street, Springfield");

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("saves the tracking domain, previews tracked links as typed, and says so", async () => {
    const saved: unknown[] = [];
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.put(TRACKING_DOMAIN, async ({ request }) => {
        saved.push(await request.json());

        return HttpResponse.json({
          ...BOLT,
          trackingDomain: "track.fernhillcoffee.com",
        });
      })
    );
    renderWithOrganizations(<Page />);

    const caption = await screen.findByText("How tracked links read");
    const preview = caption.closest("figure") ?? caption;

    expect(preview.textContent).toContain("Your tracking domain goes here");

    await typeTrackingDomain("track.fernhillcoffee.com");

    expect(preview.textContent).toContain(
      "https://track.fernhillcoffee.com/t/c?token=…"
    );

    saveTrackingDomain();

    await expect(
      screen.findByText("Saved the tracking domain")
    ).resolves.toBeDefined();
    expect(saved).toStrictEqual([
      { trackingDomain: "track.fernhillcoffee.com" },
    ]);
    await expect(
      screen.findByRole("button", { name: "Clear domain" })
    ).resolves.toBeDefined();
  });

  it("clears a saved tracking domain and updates the cached organization", async () => {
    const saved: unknown[] = [];

    const configured = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([configured])),
      http.put(TRACKING_DOMAIN, async ({ request }) => {
        saved.push(await request.json());

        return HttpResponse.json({ ...configured, trackingDomain: null });
      })
    );
    renderWithOrganizations(<Page />);

    const clearButton = await screen.findByRole("button", {
      name: "Clear domain",
    });

    clearButton.focus();
    fireEvent.click(clearButton);

    await expect(
      screen.findByText("Cleared the tracking domain")
    ).resolves.toBeDefined();
    expect(saved).toStrictEqual([{ trackingDomain: null }]);
    expect(screen.queryByRole("button", { name: "Clear domain" })).toBeNull();
    expect(document.activeElement).toBe(await trackingField());
  });

  it("explains when clearing the tracking domain fails and maps RateLimited via matchApiError", async () => {
    const configured = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([configured])),
      http.put(TRACKING_DOMAIN, () => HttpResponse.error()),
      http.put(POSTAL_ADDRESS, () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 45 },
          { status: 429 }
        )
      )
    );
    renderWithOrganizations(<Page />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Clear domain" })
    );

    await expect(
      screen.findByText(
        "Mailquilt couldn’t clear the tracking domain. Check your connection, then try again."
      )
    ).resolves.toBeDefined();

    await typeAddress("1 Main Street");
    save();

    await expect(
      screen.findByText("Too many requests. Wait 45 seconds and try again.")
    ).resolves.toBeDefined();
  });

  it("explains when the tracking domain cannot be saved and clears the alert once edited", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.put(TRACKING_DOMAIN, () =>
        HttpResponse.json(
          { _tag: "InsufficientRole", required: "admin" },
          { status: 403 }
        )
      )
    );
    renderWithOrganizations(<Page />);

    await typeTrackingDomain("track.fernhillcoffee.com");
    saveTrackingDomain();

    await expect(screen.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "Only an organization owner or admin can change the tracking domain."
    );

    await typeTrackingDomain("links.fernhillcoffee.com");

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("explains when the tracking domain is unavailable", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.put(TRACKING_DOMAIN, () =>
        HttpResponse.json(
          { _tag: "TrackingDomainUnavailable" },
          { status: 409 }
        )
      )
    );
    renderWithOrganizations(<Page />);

    await typeTrackingDomain("track.fernhillcoffee.com");
    saveTrackingDomain();

    await expect(screen.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "That tracking domain isn’t available. Choose a different domain."
    );
  });

  it("wires Kumo Tabs with roving tabIndex and tabpanel linkage", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT]))
    );
    renderWithOrganizations(<Page />);

    const generalTab = await screen.findByRole("tab", { name: "General" });
    const membersTab = screen.getByRole("tab", { name: "Members" });
    const panel = screen.getByRole("tabpanel");

    expect(generalTab.getAttribute("aria-selected")).toBe("true");
    expect(generalTab.getAttribute("tabindex")).toBe("0");
    expect(membersTab.getAttribute("tabindex")).toBe("-1");
    expect(generalTab.getAttribute("aria-controls")).toBe(panel.id);
    expect(panel.getAttribute("aria-labelledby")).toBe(generalTab.id);
  });

  it("omits dangling aria-controls on inactive tabs", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT]))
    );
    renderWithOrganizations(<Page />);

    const generalTab = await screen.findByRole("tab", { name: "General" });
    const membersTab = screen.getByRole("tab", { name: "Members" });
    const apiKeysTab = screen.getByRole("tab", { name: "API keys" });
    const securityTab = screen.getByRole("tab", { name: "Security log" });

    expect(generalTab.getAttribute("aria-controls")).toBe(
      screen.getByRole("tabpanel").id
    );
    expect(membersTab.getAttribute("aria-controls")).toBeNull();
    expect(apiKeysTab.getAttribute("aria-controls")).toBeNull();
    expect(securityTab.getAttribute("aria-controls")).toBeNull();
  });

  it("moves roving tabIndex across Kumo Tabs with ArrowRight, End, and Home", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT]))
    );
    renderWithOrganizations(<Page />);

    const generalTab = await screen.findByRole("tab", { name: "General" });
    const membersTab = screen.getByRole("tab", { name: "Members" });
    const securityTab = screen.getByRole("tab", { name: "Security log" });

    generalTab.focus();
    fireEvent.keyDown(generalTab, { key: "ArrowRight" });
    expect(membersTab.getAttribute("tabindex")).toBe("0");

    fireEvent.keyDown(membersTab, { key: "End" });
    expect(securityTab.getAttribute("tabindex")).toBe("0");

    fireEvent.keyDown(securityTab, { key: "Home" });
    expect(generalTab.getAttribute("tabindex")).toBe("0");
  });
});
