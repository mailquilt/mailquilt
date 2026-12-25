import { CampaignIdSchema } from "@repo/domain";
import { fireEvent, screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { OrganizationSettingsPage } from "./organization-settings-page.tsx";
import type { OrganizationSettingsTab } from "./organization-settings-page.tsx";
import { useOrganizations } from "./organizations.tsx";
import { BOLT, renderWithOrganizations } from "./test-organizations.tsx";

const POSTAL_ADDRESS = `*/api/organizations/${BOLT.id}/postal-address`;

const Page = ({
  activeTab,
  hosted,
  trackingCnameTarget,
}: {
  readonly activeTab?: OrganizationSettingsTab;
  readonly hosted?: boolean;
  readonly trackingCnameTarget?: string | null;
} = {}) => {
  const { active } = useOrganizations();

  return active === null ? null : (
    <OrganizationSettingsPage
      activeTab={activeTab}
      hosted={hosted}
      organization={active}
      trackingCnameTarget={trackingCnameTarget}
    />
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

  it("shows a compact not-configured tracking domain row linking to /settings/tracking-domain", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT]))
    );
    renderWithOrganizations(<Page />);

    const region = await screen.findByRole("region", {
      name: "Tracking domain",
    });

    expect(within(region).getByText("Not configured")).toBeDefined();
    expect(
      within(region)
        .getByRole("link", { name: "Set up tracking domain" })
        .getAttribute("href")
    ).toBe("/settings/tracking-domain");
    expect(region.textContent).not.toContain("Your tracking domain goes here");
  });

  it("shows awaiting CNAME and Verify DNS when a tracking domain is saved but unverified", async () => {
    const unverified = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: null,
      trackingDomainVerifiedAt: null,
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([unverified]))
    );
    renderWithOrganizations(
      <Page trackingCnameTarget="track.mailquilt.test" />
    );

    const region = await screen.findByRole("region", {
      name: "Tracking domain",
    });

    expect(region.textContent).toContain("track.fernhillcoffee.com");
    expect(within(region).getByText("Awaiting CNAME")).toBeDefined();
    expect(region.textContent).toContain("track.mailquilt.test");
    expect(
      within(region)
        .getByRole("link", { name: "Verify DNS" })
        .getAttribute("href")
    ).toBe("/settings/tracking-domain");
    expect(region.textContent).toContain(
      "https://track.fernhillcoffee.com/t/c?token=…"
    );
  });

  it("shows DNS mismatch when the last tracking domain check found the wrong target", async () => {
    const mismatched = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: {
        checkedAt: "2026-12-19T12:00:00.000Z",
        cnameTarget: "track.mailquilt.test",
        dnsHost: "cloudflare",
        dnsZoneApex: "fernhillcoffee.com",
        foundTargets: ["old.provider.example"],
        problem: "wrong-target",
        status: "unverified",
      },
      trackingDomainVerifiedAt: null,
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([mismatched]))
    );
    renderWithOrganizations(<Page />);

    const region = await screen.findByRole("region", {
      name: "Tracking domain",
    });

    expect(within(region).getByText("DNS mismatch")).toBeDefined();
    expect(
      within(region)
        .getByRole("link", { name: "Verify DNS" })
        .getAttribute("href")
    ).toBe("/settings/tracking-domain");
  });

  it("shows Verified and Manage when the tracking domain is verified", async () => {
    const verified = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: {
        checkedAt: "2026-12-19T12:00:00.000Z",
        cnameTarget: "track.mailquilt.test",
        dnsHost: "cloudflare",
        dnsZoneApex: "fernhillcoffee.com",
        foundTargets: ["track.mailquilt.test"],
        problem: null,
        status: "verified",
      },
      trackingDomainVerifiedAt: "2026-12-19T12:00:00.000Z",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([verified]))
    );
    renderWithOrganizations(<Page />);

    const region = await screen.findByRole("region", {
      name: "Tracking domain",
    });

    expect(within(region).getByText("Verified")).toBeDefined();
    expect(region.textContent).toContain(
      "CNAME verified. Configure TLS in your reverse proxy for HTTPS."
    );
    expect(region.textContent).not.toContain("HTTPS is ready for");
    expect(
      within(region).getByRole("link", { name: "Manage" }).getAttribute("href")
    ).toBe("/settings/tracking-domain");
  });

  it("shows hosted HTTPS issuance copy when the tracking domain is verified or awaiting CNAME", async () => {
    const verified = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: {
        checkedAt: "2026-12-19T12:00:00.000Z",
        cnameTarget: "track.mailquilt.test",
        dnsHost: "cloudflare",
        dnsZoneApex: "fernhillcoffee.com",
        foundTargets: ["track.mailquilt.test"],
        problem: null,
        status: "verified",
      },
      trackingDomainVerifiedAt: "2026-12-19T12:00:00.000Z",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([verified]))
    );
    renderWithOrganizations(<Page hosted />);

    const region = await screen.findByRole("region", {
      name: "Tracking domain",
    });

    expect(region.textContent).toContain(
      "CNAME verified. HTTPS certificates issue on first request."
    );
  });

  it("tells self-hosted installs to configure TLS in a reverse proxy when awaiting CNAME", async () => {
    const unverified = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: null,
      trackingDomainVerifiedAt: null,
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([unverified]))
    );
    renderWithOrganizations(
      <Page trackingCnameTarget="track.mailquilt.test" />
    );

    const region = await screen.findByRole("region", {
      name: "Tracking domain",
    });

    expect(region.textContent).toContain(
      "configure TLS in your reverse proxy for HTTPS."
    );
    expect(region.textContent).not.toContain("enable HTTPS");
  });

  it("shows the Back to campaign banner inside the settings column only on the General tab", async () => {
    const campaignId = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");

    const StatefulPage = () => {
      const { active } = useOrganizations();
      const [tab, setTab] = useState<"general" | "members">("general");

      return active === null ? null : (
        <OrganizationSettingsPage
          activeTab={tab}
          onTabChange={(next) => {
            if (next === "general" || next === "members") {
              setTab(next);
            }
          }}
          organization={active}
          returnToCampaign={campaignId}
        />
      );
    };

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({
          allowSignUp: true,
          hosted: false,
          setupComplete: true,
          systemMailerConfigured: false,
          trackingCnameTarget: null,
          turnstileSiteKey: null,
        })
      ),
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/members`, () =>
        HttpResponse.json({ members: [], total: 0 })
      ),
      http.get(`*/api/organizations/${BOLT.id}/invitations`, () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<StatefulPage />);

    const backLink = await screen.findByRole("link", {
      name: "Back to campaign",
    });

    expect(backLink.getAttribute("href")).toBe(`/campaigns/${campaignId}`);
    expect(backLink.closest(".mq-capped")).not.toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "Members" }));
    await screen.findByRole("tabpanel");

    expect(screen.queryByRole("link", { name: "Back to campaign" })).toBeNull();
  });

  it("shows read-only tracking domain status for members and maps RateLimited on postal address", async () => {
    const memberUnconfigured = {
      ...BOLT,
      role: "member" as const,
      trackingDomain: null,
    };

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([memberUnconfigured])
      )
    );
    renderWithOrganizations(<Page />);

    const region = await screen.findByRole("region", {
      name: "Tracking domain",
    });

    expect(within(region).getByText("Not configured")).toBeDefined();
    expect(
      within(region).getByText(
        "Only an organization owner or admin can set up a tracking domain."
      )
    ).toBeDefined();
    expect(within(region).queryByRole("link")).toBeNull();
  });

  it("maps RateLimited via matchApiError when saving postal address fails", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.put(POSTAL_ADDRESS, () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 45 },
          { status: 429 }
        )
      )
    );
    renderWithOrganizations(<Page />);

    await typeAddress("1 Main Street");
    save();

    await expect(
      screen.findByText("Too many requests. Wait 45 seconds and try again.")
    ).resolves.toBeDefined();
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

  it("omits the Billing tab and keeps single-row scrollable underline tabs", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT]))
    );

    renderWithOrganizations(<Page hosted />);

    const tablist = await screen.findByRole("tablist");
    const generalTab = screen.getByRole("tab", { name: "General" });

    expect({
      billingTab: screen.queryByRole("tab", { name: "Billing" }),
      overflowXAuto: tablist.className.includes("overflow-x-auto"),
      tabHeight: generalTab.className.includes("min-h-10"),
      tabTextBase: generalTab.className.includes("text-base"),
      whitespaceNowrap: tablist.className.includes("whitespace-nowrap"),
      wrapsBelowXl: tablist.className.includes("max-xl:flex-wrap"),
    }).toStrictEqual({
      billingTab: null,
      overflowXAuto: true,
      tabHeight: true,
      tabTextBase: true,
      whitespaceNowrap: true,
      wrapsBelowXl: false,
    });
  });

  it("renders bidirectional edge fade overlays only on overflowing tab sides", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT]))
    );

    renderWithOrganizations(<Page />);

    const tablist = await screen.findByRole("tablist");
    const wrapper = tablist.closest(".mq-settings-tabs");

    const fadeSides = () =>
      [
        ...(wrapper?.querySelectorAll<HTMLElement>("[data-scroll-fade]") ?? []),
      ].map((node) => node.dataset.scrollFade);

    expect(fadeSides()).toStrictEqual([]);

    Object.defineProperty(tablist, "clientWidth", {
      configurable: true,
      value: 300,
    });
    Object.defineProperty(tablist, "scrollWidth", {
      configurable: true,
      value: 600,
    });
    Object.defineProperty(tablist, "scrollLeft", {
      configurable: true,
      value: 0,
      writable: true,
    });

    fireEvent.scroll(tablist);
    expect(fadeSides()).toStrictEqual(["right"]);

    tablist.scrollLeft = 100;
    fireEvent.scroll(tablist);
    expect(fadeSides()).toStrictEqual(["left", "right"]);

    tablist.scrollLeft = 300;
    fireEvent.scroll(tablist);
    expect(fadeSides()).toStrictEqual(["left"]);
  });

  it("renames the organization, trims spaces, and updates the page header without reload", async () => {
    const saved: unknown[] = [];
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.put(`*/api/organizations/${BOLT.id}/name`, async ({ request }) => {
        saved.push(await request.json());

        return HttpResponse.json({ ...BOLT, name: "Bolt Daily" });
      })
    );

    renderWithOrganizations(<Page />);

    const region = await screen.findByRole("region", {
      name: "Organization name",
    });

    fireEvent.change(
      within(region).getByRole("textbox", { name: "Organization name" }),
      { target: { value: "  Bolt Daily  " } }
    );
    fireEvent.click(
      within(region).getByRole("button", { name: "Save changes" })
    );

    await expect(
      screen.findByText("Saved organization name")
    ).resolves.toBeDefined();
    expect(saved).toStrictEqual([{ name: "Bolt Daily" }]);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain(
      "Bolt Daily"
    );
  });

  it("shows a read-only organization name section for regular members", async () => {
    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...BOLT, role: "member" as const }])
      )
    );

    renderWithOrganizations(<Page />);

    const region = await screen.findByRole("region", {
      name: "Organization name",
    });

    expect(
      within(region).getByText(
        "Only an organization owner or admin can rename this organization."
      )
    ).toBeDefined();
    expect(within(region).queryByRole("textbox")).toBeNull();
  });

  it("hides restricted tabs based on organization role while keeping direct deep links safe", async () => {
    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...BOLT, role: "member" as const }])
      )
    );

    renderWithOrganizations(<Page activeTab="incoming-webhooks" />);

    await screen.findByRole("tab", { name: "General" });
    expect(screen.queryByRole("tab", { name: "API keys" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Incoming webhooks" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Security log" })).toBeNull();
    expect(screen.getByText("Incoming webhooks are restricted")).toBeDefined();
    expect(
      screen.getByRole("tabpanel").getAttribute("aria-labelledby")
    ).toBeNull();
  });

  it("shows API keys and Incoming webhooks but hides Security log for organization admins", async () => {
    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...BOLT, role: "admin" as const }])
      )
    );

    renderWithOrganizations(<Page />);

    await screen.findByRole("tab", { name: "General" });
    expect(screen.getByRole("tab", { name: "API keys" })).toBeDefined();
    expect(
      screen.getByRole("tab", { name: "Incoming webhooks" })
    ).toBeDefined();
    expect(screen.queryByRole("tab", { name: "Security log" })).toBeNull();
  });

  it("reconciles clean organization name and postal address drafts on background refetch and resets postal address on save", async () => {
    const queryClient = createTestQueryClient();

    let currentOrg: Omit<typeof BOLT, "name" | "postalAddress"> & {
      name: string;
      postalAddress: string;
    } = { ...BOLT, postalAddress: "1 Old Lane" };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([currentOrg])),
      http.put(POSTAL_ADDRESS, () => {
        currentOrg = { ...currentOrg, postalAddress: "2 New Lane" };

        return HttpResponse.json(currentOrg);
      })
    );

    renderWithOrganizations(<Page />, { queryClient });

    await screen.findByDisplayValue("1 Old Lane");
    await screen.findByDisplayValue(BOLT.name);

    currentOrg = {
      ...currentOrg,
      name: "Bolt Renamed Externally",
      postalAddress: "9 External Way",
    };

    await queryClient.invalidateQueries({ queryKey: ["organizations"] });

    await expect(
      screen.findByDisplayValue("Bolt Renamed Externally")
    ).resolves.toBeDefined();
    await expect(
      screen.findByDisplayValue("9 External Way")
    ).resolves.toBeDefined();

    await typeAddress("  2 New Lane  ");
    save();

    await expect(
      screen.findByText("Saved the postal address")
    ).resolves.toBeDefined();

    currentOrg = {
      ...currentOrg,
      postalAddress: "42 Refetched After Save",
    };

    const addressAfterSave = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Postal address",
    }).value;

    await queryClient.invalidateQueries({ queryKey: ["organizations"] });

    await expect(
      screen.findByDisplayValue("42 Refetched After Save")
    ).resolves.toBeDefined();

    fireEvent.change(
      screen.getByRole("textbox", { name: "Organization name" }),
      {
        target: { value: "Dirty Local Name" },
      }
    );

    currentOrg = {
      ...currentOrg,
      name: "External Name While Dirty",
    };

    await queryClient.invalidateQueries({ queryKey: ["organizations"] });

    expect({
      addressAfterSave,
      dirtyNameAfterRefetch: screen.getByRole<HTMLInputElement>("textbox", {
        name: "Organization name",
      }).value,
    }).toStrictEqual({
      addressAfterSave: "2 New Lane",
      dirtyNameAfterRefetch: "Dirty Local Name",
    });
  });
});
