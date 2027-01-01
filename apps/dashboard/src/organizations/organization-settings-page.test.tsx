import { CampaignIdSchema } from "@repo/domain";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { instanceStatusHandler } from "../layout/app.fixture.ts";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { OrganizationSettingsPage } from "./organization-settings-page.tsx";
import type { OrganizationSettingsTab } from "./organization-settings-page.tsx";
import { useOrganizations } from "./organizations.tsx";
import {
  BOLT,
  organizationsHandler,
  renderWithOrganizations,
} from "./test-organizations.tsx";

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

  it("renders one consolidated campaign footer preview on Settings and updates it after saving the postal address", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.put(POSTAL_ADDRESS, () =>
        HttpResponse.json({
          ...BOLT,
          postalAddress: "1 Main Street\n\nSpringfield",
        })
      )
    );
    renderWithOrganizations(<Page />);

    const caption = await screen.findByText(
      "Localized campaign footer preview"
    );

    expect(screen.queryByText("How it ends every campaign")).toBeNull();
    expect(screen.getAllByRole("figure")).toHaveLength(1);

    const footer = caption.closest("figure") ?? caption;

    expect(footer.textContent).toContain("Your postal address goes here");

    await typeAddress("1 Main Street\n\nSpringfield");
    save();

    await screen.findByText("Saved the postal address");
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

    await expect.poll(() => screen.queryByRole("alert")).toBeNull();
  });

  it("shows tracking domain summary states (not configured, awaiting CNAME, and DNS mismatch) linking to /settings/tracking-domain", async () => {
    server.use(organizationsHandler([BOLT]));
    renderWithOrganizations(<Page />);

    let region = await screen.findByRole("region", { name: "Tracking domain" });

    const notConfigured = {
      hasPlaceholder:
        within(region).queryByText("Your tracking domain goes here") !== null,
      href: within(region)
        .getByRole("link", { name: "Set up tracking domain" })
        .getAttribute("href"),
      status: within(region).queryByText("Not configured") !== null,
    };

    cleanup();
    server.use(
      organizationsHandler([
        {
          ...BOLT,
          trackingDomain: "track.fernhillcoffee.com",
          trackingDomainLastCheck: null,
          trackingDomainVerifiedAt: null,
        },
      ])
    );
    renderWithOrganizations(
      <Page trackingCnameTarget="track.mailquilt.test" />
    );

    region = await screen.findByRole("region", { name: "Tracking domain" });

    const awaiting = {
      hasDomain:
        within(region).queryByText(
          (_content, element) =>
            element?.textContent === "track.fernhillcoffee.com"
        ) !== null,
      hasLinkPreview:
        within(region).queryByText(
          "https://track.fernhillcoffee.com/t/c?token=…"
        ) !== null,
      hasTarget:
        within(region).queryByText(
          (_content, element) => element?.textContent === "track.mailquilt.test"
        ) !== null,
      hasTlsCopy:
        within(region).queryByText(
          /configure TLS in your reverse proxy for HTTPS\./u
        ) !== null,
      href: within(region)
        .getByRole("link", { name: "Verify DNS" })
        .getAttribute("href"),
      status: within(region).queryByText("Awaiting CNAME") !== null,
    };

    cleanup();
    server.use(
      organizationsHandler([
        {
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
        },
      ])
    );
    renderWithOrganizations(<Page />);

    region = await screen.findByRole("region", { name: "Tracking domain" });

    const mismatch = {
      href: within(region)
        .getByRole("link", { name: "Verify DNS" })
        .getAttribute("href"),
      status: within(region).queryByText("DNS mismatch") !== null,
    };

    expect({ awaiting, mismatch, notConfigured }).toStrictEqual({
      awaiting: {
        hasDomain: true,
        hasLinkPreview: true,
        hasTarget: true,
        hasTlsCopy: true,
        href: "/settings/tracking-domain",
        status: true,
      },
      mismatch: {
        href: "/settings/tracking-domain",
        status: true,
      },
      notConfigured: {
        hasPlaceholder: false,
        href: "/settings/tracking-domain",
        status: true,
      },
    });
  });

  it("shows Verified and Manage with self-hosted TLS copy or hosted HTTPS issuance copy", async () => {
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
      organizationsHandler([verified]),
      http.get(`*/api/organizations/${BOLT.id}/billing`, () =>
        HttpResponse.json({
          billingAccount: null,
          billingConfigured: false,
          hosted: true,
          usage: null,
        })
      ),
      http.get(`*/api/organizations/${BOLT.id}/ownership-transfer`, () =>
        HttpResponse.json(null)
      )
    );
    renderWithOrganizations(<Page />);

    let region = await screen.findByRole("region", { name: "Tracking domain" });

    expect(within(region).getByText("Verified")).toBeDefined();
    expect(region.textContent).toContain(
      "CNAME verified. Configure TLS in your reverse proxy for HTTPS."
    );
    expect(
      within(region).getByRole("link", { name: "Manage" }).getAttribute("href")
    ).toBe("/settings/tracking-domain");

    cleanup();
    renderWithOrganizations(<Page hosted />);

    region = await screen.findByRole("region", { name: "Tracking domain" });
    expect(region.textContent).toContain(
      "CNAME verified. HTTPS certificates issue on first request."
    );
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
      instanceStatusHandler(),
      organizationsHandler([BOLT]),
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

  it("shows read-only tracking domain and organization name sections for regular members", async () => {
    server.use(
      organizationsHandler([
        { ...BOLT, role: "member" as const, trackingDomain: null },
      ])
    );
    renderWithOrganizations(<Page />);

    const trackingRegion = await screen.findByRole("region", {
      name: "Tracking domain",
    });

    expect(within(trackingRegion).getByText("Not configured")).toBeDefined();
    expect(
      within(trackingRegion).getByText(
        "Only an organization owner or admin can set up a tracking domain."
      )
    ).toBeDefined();
    expect(within(trackingRegion).queryByRole("link")).toBeNull();

    const nameRegion = screen.getByRole("region", {
      name: "Organization name",
    });

    expect(
      within(nameRegion).getByText(
        "Only an organization owner or admin can rename this organization."
      )
    ).toBeDefined();
    expect(within(nameRegion).queryByRole("textbox")).toBeNull();
  });

  it("wires Kumo Tabs with roving tabIndex, tabpanel linkage, and omits dangling aria-controls on inactive tabs", async () => {
    server.use(
      organizationsHandler([BOLT]),
      http.get(`*/api/organizations/${BOLT.id}/billing`, () =>
        HttpResponse.json({
          billingAccount: null,
          billingConfigured: false,
          hosted: true,
          usage: null,
        })
      ),
      http.get(`*/api/organizations/${BOLT.id}/ownership-transfer`, () =>
        HttpResponse.json(null)
      )
    );
    renderWithOrganizations(<Page hosted />);

    const generalTab = await screen.findByRole("tab", { name: "General" });
    const membersTab = screen.getByRole("tab", { name: "Members" });
    const apiKeysTab = screen.getByRole("tab", { name: "API keys" });
    const securityTab = screen.getByRole("tab", { name: "Security" });
    const panel = screen.getByRole("tabpanel");

    expect({
      apiKeysControls: apiKeysTab.getAttribute("aria-controls"),
      billingTab: screen.queryByRole("tab", { name: "Billing" }),
      generalControls: generalTab.getAttribute("aria-controls"),
      generalSelected: generalTab.getAttribute("aria-selected"),
      generalTabIndex: generalTab.getAttribute("tabindex"),
      membersControls: membersTab.getAttribute("aria-controls"),
      membersTabIndex: membersTab.getAttribute("tabindex"),
      panelLabelledBy: panel.getAttribute("aria-labelledby"),
      securityControls: securityTab.getAttribute("aria-controls"),
    }).toStrictEqual({
      apiKeysControls: null,
      billingTab: null,
      generalControls: panel.id,
      generalSelected: "true",
      generalTabIndex: "0",
      membersControls: null,
      membersTabIndex: "-1",
      panelLabelledBy: generalTab.id,
      securityControls: null,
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
    expect(screen.queryByRole("tab", { name: "Security" })).not.toBeNull();
    expect(screen.getByText("Incoming webhooks are restricted")).toBeDefined();
    expect(
      screen.getByRole("tabpanel").getAttribute("aria-labelledby")
    ).toBeNull();
  });

  it("shows API keys, Incoming webhooks, and Security for organization admins", async () => {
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
    expect(screen.queryByRole("tab", { name: "Security" })).not.toBeNull();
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

  it("lets admins pick a recipient locale, insert the § 5 DDG Impressum template, preview RTL, and save", async () => {
    const saved: unknown[] = [];

    const RECIPIENT_SETTINGS = `*/api/organizations/${BOLT.id}/recipient-settings`;

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([
          { ...BOLT, postalAddress: "Musterstraße 1\n10115 Berlin" },
        ])
      ),
      http.put(RECIPIENT_SETTINGS, async ({ request }) => {
        const body = await request.json();

        saved.push(body);

        return HttpResponse.json({
          ...BOLT,
          legalFooter: "Angaben gemäß § 5 DDG\nMusterfirma GmbH",
          postalAddress: "Musterstraße 1\n10115 Berlin",
          recipientLocale: "de",
        });
      })
    );

    renderWithOrganizations(<Page />);

    const section = await screen.findByRole("region", {
      name: "Recipient language & legal footer",
    });

    fireEvent.click(
      within(section).getByRole("button", { name: /Recipient language/u })
    );

    const search = await screen.findByRole("combobox", {
      name: "Search recipient language",
    });

    fireEvent.change(search, { target: { value: "Arabic" } });
    fireEvent.click(
      await screen.findByRole("option", { name: /العربية \(Arabic\)/u })
    );

    const previewBox = section.querySelector<HTMLElement>("[lang='ar']");

    expect({
      rtlChip: within(section).getByText("RTL").textContent,
      rtlDir: previewBox?.getAttribute("dir"),
      rtlText: previewBox?.textContent?.includes("إلغاء الاشتراك"),
    }).toStrictEqual({
      rtlChip: "RTL",
      rtlDir: "rtl",
      rtlText: true,
    });

    fireEvent.click(
      within(section).getByRole("button", { name: /Recipient language/u })
    );

    const searchDe = await screen.findByRole("combobox", {
      name: "Search recipient language",
    });

    fireEvent.change(searchDe, { target: { value: "Deutsch" } });
    fireEvent.click(
      await screen.findByRole("option", { name: /Deutsch \(German\)/u })
    );

    fireEvent.click(
      within(section).getByRole("button", {
        name: "Insert § 5 DDG Impressum template",
      })
    );

    const legalInput = within(section).getByRole<HTMLTextAreaElement>(
      "textbox",
      { name: "Legal footer / Impressum" }
    );

    const templateValue = legalInput.value;

    fireEvent.change(legalInput, {
      target: { value: "  Angaben gemäß § 5 DDG\nMusterfirma GmbH  " },
    });

    const germanPreview = section.querySelector<HTMLElement>("[lang='de']");

    fireEvent.click(
      within(section).getByRole("button", { name: "Save changes" })
    );

    await screen.findByText("Saved recipient language and legal footer");

    expect({
      germanPreviewHasImpressum: germanPreview?.textContent?.includes(
        "Angaben gemäß § 5 DDG"
      ),
      germanPreviewHasUnsub: germanPreview?.textContent?.includes("Abmelden"),
      saved,
      templateHasDdg: templateValue.includes("Angaben gemäß § 5 DDG"),
    }).toStrictEqual({
      germanPreviewHasImpressum: true,
      germanPreviewHasUnsub: true,
      saved: [
        {
          grievanceOfficerContact: null,
          legalFooter: "Angaben gemäß § 5 DDG\nMusterfirma GmbH",
          privacyNoticeUrl: null,
          recipientLocale: "de",
        },
      ],
      templateHasDdg: true,
    });
  });

  it("shows read-only recipient language and legal footer for non-admin members", async () => {
    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([
          {
            ...BOLT,
            grievanceOfficerContact: "DPO: Priya Rao (dpo@bolt.example)",
            legalFooter: "Angaben gemäß § 5 DDG",
            postalAddress: "1 High Street",
            privacyNoticeUrl: "https://bolt.example/privacy",
            recipientLocale: "ar",
            role: "member",
          },
        ])
      )
    );

    renderWithOrganizations(<Page />);

    const section = await screen.findByRole("region", {
      name: "Recipient language & legal footer",
    });

    expect({
      hasGrievance: within(section).getByText(
        "DPO: Priya Rao (dpo@bolt.example)"
      ).textContent,
      hasLegal: within(section).getAllByText("Angaben gemäß § 5 DDG").length,
      hasLocale: within(section).getByText("العربية (Arabic)").textContent,
      hasPrivacy: within(section).getByText("https://bolt.example/privacy")
        .textContent,
      hasRoleNote: within(section).getByText(
        "Only an organization owner or admin can change recipient language and legal footer settings."
      ).textContent,
      hasRtl: within(section).getByText("RTL").textContent,
      hasSave: within(section).queryByRole("button", { name: "Save changes" }),
      hasTextboxes: within(section).queryAllByRole("textbox").length,
      previewFigures: screen.getAllByRole("figure").length,
    }).toStrictEqual({
      hasGrievance: "DPO: Priya Rao (dpo@bolt.example)",
      hasLegal: 2,
      hasLocale: "العربية (Arabic)",
      hasPrivacy: "https://bolt.example/privacy",
      hasRoleNote:
        "Only an organization owner or admin can change recipient language and legal footer settings.",
      hasRtl: "RTL",
      hasSave: null,
      hasTextboxes: 0,
      previewFigures: 1,
    });
  });

  it("shows a clear length error when the legal footer exceeds 2,000 characters", async () => {
    let saves = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.put(`*/api/organizations/${BOLT.id}/recipient-settings`, () => {
        saves += 1;

        return HttpResponse.json(BOLT);
      })
    );

    renderWithOrganizations(<Page />);

    const section = await screen.findByRole("region", {
      name: "Recipient language & legal footer",
    });

    const legalInput = within(section).getByRole("textbox", {
      name: "Legal footer / Impressum",
    });

    fireEvent.change(legalInput, {
      target: { value: "a".repeat(2001) },
    });
    fireEvent.click(
      within(section).getByRole("button", { name: "Save changes" })
    );

    const alert = await within(section).findByRole("alert");

    expect(alert.textContent).toBe("Use at most 2000 characters.");
    expect(saves).toBe(0);
  });

  it("saves transactional body retention (0-365 days), shows the 0-day immediate redact chip, and validates bounds", async () => {
    const saved: number[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.put(
        `*/api/organizations/${BOLT.id}/transactional-settings`,
        async ({ request }) => {
          const body = Schema.decodeUnknownSync(
            Schema.Struct({ bodyRetentionDays: Schema.Number })
          )(await request.json());

          saved.push(body.bodyRetentionDays);

          return HttpResponse.json({
            ...BOLT,
            transactionalBodyRetentionDays: body.bodyRetentionDays,
          });
        }
      )
    );

    renderWithOrganizations(<Page />);

    const section = await screen.findByRole("region", {
      name: "Transactional messages",
    });

    const input = within(section).getByLabelText("Body retention (0–365 days)");

    fireEvent.change(input, { target: { value: "400" } });
    fireEvent.click(
      within(section).getByRole("button", { name: "Save changes" })
    );

    await within(section).findByText("Enter a whole number from 0 to 365.");
    expect(saved).toStrictEqual([]);

    fireEvent.change(input, { target: { value: "0" } });
    expect(
      within(section).getByText("Immediate redact-on-delivery")
    ).toBeDefined();

    fireEvent.click(
      within(section).getByRole("button", { name: "Save changes" })
    );

    await screen.findByText("Saved transactional body retention");
    expect(saved).toStrictEqual([0]);
  });

  it("shows read-only transactional body retention for non-admin members", async () => {
    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([
          {
            ...BOLT,
            role: "member",
            transactionalBodyRetentionDays: 0,
          },
        ])
      )
    );

    renderWithOrganizations(<Page />);

    const section = await screen.findByRole("region", {
      name: "Transactional messages",
    });

    expect(within(section).getByText("0 days")).toBeDefined();
    expect(
      within(section).getByText("Immediate redact-on-delivery")
    ).toBeDefined();
    expect(
      within(section).queryByRole("button", { name: "Save changes" })
    ).toBeNull();
  });
});
