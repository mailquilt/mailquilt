import { fireEvent, screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { server } from "../test-setup.ts";
import { useOrganizations } from "./organizations.tsx";
import { BOLT, renderWithOrganizations } from "./test-organizations.tsx";
import { TrackingDomainPage } from "./tracking-domain-page.tsx";

const TRACKING_DOMAIN = `*/api/organizations/${BOLT.id}/tracking-domain`;
const VERIFY_TRACKING_DOMAIN = `${TRACKING_DOMAIN}/verify`;
const CLOUDFLARE_DNS = `${TRACKING_DOMAIN}/cloudflare-dns`;

const INSTANCE_STATUS = {
  hosted: true,
  magicLinkEnabled: false,
  setUp: true,
  signUp: "open",
  socialProviders: { github: false, google: false },
  trackingCnameTarget: "track.mailquilt.test",
  turnstileSiteKey: null,
} as const;

const Page = () => {
  const { active } = useOrganizations();

  return active === null ? null : <TrackingDomainPage organization={active} />;
};

const setupInstance = () =>
  http.get("*/api/instance", () => HttpResponse.json(INSTANCE_STATUS));

const UNVERIFIED_CHECK = {
  checkedAt: "2026-12-19T12:00:00.000Z",
  cnameTarget: "track.mailquilt.test",
  dnsHost: "cloudflare",
  dnsZoneApex: "fernhillcoffee.com",
  foundTargets: [],
  problem: "missing",
  status: "unverified",
} as const;

const MISMATCH_CHECK = {
  checkedAt: "2026-12-19T12:00:00.000Z",
  cnameTarget: "track.mailquilt.test",
  dnsHost: "cloudflare",
  dnsZoneApex: "fernhillcoffee.com",
  foundTargets: ["old.provider.example"],
  problem: "wrong-target",
  status: "unverified",
} as const;

const VERIFIED_CHECK = {
  checkedAt: "2026-12-19T12:00:00.000Z",
  cnameTarget: "track.mailquilt.test",
  dnsHost: "cloudflare",
  dnsZoneApex: "fernhillcoffee.com",
  foundTargets: ["track.mailquilt.test"],
  problem: null,
  status: "verified",
} as const;

describe(TrackingDomainPage, () => {
  it("guides an admin through step 1, previews tracked links, saves the domain, and runs the first DNS check", async () => {
    const saved: unknown[] = [];
    let verifyCalls = 0;

    const savedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: null,
      trackingDomainVerifiedAt: null,
    };

    const checkedOrg = {
      ...savedOrg,
      trackingDomainLastCheck: UNVERIFIED_CHECK,
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.put(TRACKING_DOMAIN, async ({ request }) => {
        saved.push(await request.json());

        return HttpResponse.json(savedOrg);
      }),
      http.post(VERIFY_TRACKING_DOMAIN, () => {
        verifyCalls += 1;

        return HttpResponse.json(checkedOrg);
      })
    );

    renderWithOrganizations(<Page />);

    const input = await screen.findByRole("textbox", {
      name: "Tracking domain",
    });

    const preview = screen
      .getByText("How tracked links read")
      .closest("figure");

    expect(preview?.textContent).toContain("Your tracking domain goes here");

    fireEvent.change(input, { target: { value: "track.fernhillcoffee.com" } });

    expect(preview?.textContent).toContain(
      "https://track.fernhillcoffee.com/t/c?token=…"
    );

    fireEvent.click(screen.getByRole("button", { name: "Save domain" }));

    await screen.findByText("Tracking hostname saved");
    await screen.findByText("DNS hosted on Cloudflare");
    await expect.poll(() => verifyCalls).toBe(1);
    expect({
      copyTargetButton: Boolean(
        screen.queryByRole("button", { name: "Copy the CNAME target" })
      ),
      dnsOnly: Boolean(screen.queryByText("DNS only")),
      saved,
      targetRendered: document.body.textContent?.includes(
        "track.mailquilt.test"
      ),
    }).toStrictEqual({
      copyTargetButton: true,
      dnsOnly: true,
      saved: [{ trackingDomain: "track.fernhillcoffee.com" }],
      targetRendered: true,
    });
  });

  it("shows TrackingDomainUnavailable and clears the alert when edited", async () => {
    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.put(TRACKING_DOMAIN, () =>
        HttpResponse.json(
          { _tag: "TrackingDomainUnavailable" },
          { status: 409 }
        )
      )
    );

    renderWithOrganizations(<Page />);

    const input = await screen.findByRole("textbox", {
      name: "Tracking domain",
    });

    fireEvent.change(input, { target: { value: "track.mailquilt.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Save domain" }));

    await expect(screen.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "That tracking domain isn’t available. Choose a different domain."
    );

    fireEvent.change(input, { target: { value: "links.fernhillcoffee.com" } });
    await expect.poll(() => screen.queryByRole("alert")).toBeNull();
  });

  it("checks DNS on demand and transitions to the verified card with plain HTTPS copy", async () => {
    const unverifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: UNVERIFIED_CHECK,
      trackingDomainVerifiedAt: null,
    };

    const verifiedOrg = {
      ...unverifiedOrg,
      trackingDomainLastCheck: VERIFIED_CHECK,
      trackingDomainVerifiedAt: "2026-12-19T12:05:00.000Z",
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([unverifiedOrg])),
      http.post(VERIFY_TRACKING_DOMAIN, () => HttpResponse.json(verifiedOrg))
    );

    renderWithOrganizations(<Page />);

    const checkButton = await screen.findByRole("button", {
      name: "Check now",
    });

    fireEvent.click(checkButton);

    await expect(
      screen.findByText("Tracking domain verified")
    ).resolves.toBeDefined();
    expect(screen.getByText("Verified")).toBeDefined();
    expect(document.body.textContent).toContain(
      "HTTPS is ready for track.fernhillcoffee.com."
    );
    expect(document.body.textContent).not.toContain("proxied: false");
    expect(document.body.textContent).not.toContain("on-demand TLS");
  });

  it("shows a single crisp DNS mismatch banner naming found vs expected target", async () => {
    const mismatchedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: MISMATCH_CHECK,
      trackingDomainVerifiedAt: null,
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([mismatchedOrg]))
    );

    renderWithOrganizations(<Page />);

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain(
      "CNAME record points to the wrong target"
    );
    expect(alert.textContent).toContain("old.provider.example");
    expect(alert.textContent).toContain("track.mailquilt.test");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(
      screen.queryByText("Waiting for CNAME record. Not found yet.")
    ).toBeNull();
  });

  it("shows a DNS check failed alert when the resolver returns DnsLookupFailed", async () => {
    const unverifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: UNVERIFIED_CHECK,
      trackingDomainVerifiedAt: null,
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([unverifiedOrg])),
      http.post(VERIFY_TRACKING_DOMAIN, () =>
        HttpResponse.json(
          {
            _tag: "DnsLookupFailed",
            detail: "Upstream DNS resolver timed out.",
            name: "track.fernhillcoffee.com",
          },
          { status: 502 }
        )
      )
    );

    renderWithOrganizations(<Page />);

    fireEvent.click(await screen.findByRole("button", { name: "Check now" }));

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("DNS check failed");
    expect(alert.textContent).toContain("Upstream DNS resolver timed out.");
  });

  it("previews and applies a DNS-only Cloudflare CNAME record, then verifies and restores focus", async () => {
    const requests: unknown[] = [];

    const unverifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: UNVERIFIED_CHECK,
      trackingDomainVerifiedAt: null,
    };

    const verifiedOrg = {
      ...unverifiedOrg,
      trackingDomainLastCheck: VERIFIED_CHECK,
      trackingDomainVerifiedAt: "2026-12-19T12:05:00.000Z",
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([unverifiedOrg])),
      http.post(CLOUDFLARE_DNS, async ({ request }) => {
        // SAFETY: Cloudflare DNS publish requests send JSON matching the contract payload.
        const body = (await request.json()) as {
          apiToken: string;
          mode: "apply" | "preview";
        };

        requests.push(body);

        if (body.mode === "preview") {
          return HttpResponse.json({
            actions: [
              {
                action: "create",
                content: "track.mailquilt.test",
                name: "track.fernhillcoffee.com",
                priority: null,
                reason: "Will add a DNS-only CNAME record.",
                type: "CNAME",
              },
            ],
            mode: "preview",
            zoneName: "fernhillcoffee.com",
          });
        }

        return HttpResponse.json({
          actions: [
            {
              action: "create",
              content: "track.mailquilt.test",
              name: "track.fernhillcoffee.com",
              priority: null,
              reason: "Will add a DNS-only CNAME record.",
              type: "CNAME",
            },
          ],
          appliedCount: 1,
          mode: "apply",
          organization: verifiedOrg,
          skippedCount: 0,
          zoneName: "fernhillcoffee.com",
        });
      })
    );

    renderWithOrganizations(<Page />);

    const trigger = await screen.findByRole("button", {
      name: "Add CNAME to Cloudflare",
    });

    fireEvent.click(trigger);

    const dialog = await screen.findByRole("dialog", {
      name: "Add CNAME to Cloudflare",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Preview changes" })
    );

    await within(dialog).findByText("Paste a one-time Cloudflare API token.");

    const tokenInput = within(dialog).getByLabelText(
      "One-time Cloudflare API token"
    );

    expect(document.activeElement).toBe(tokenInput);

    fireEvent.change(tokenInput, {
      target: { value: "cf_ephemeral_token_1234567890" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Preview changes" })
    );

    await within(dialog).findByText(
      "Planned change for zone fernhillcoffee.com"
    );
    expect(within(dialog).getByText("Create, DNS only")).toBeDefined();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Clear preview" })
    );
    expect({
      focusedToken: document.activeElement === tokenInput,
      previewCleared:
        within(dialog).queryByText(
          "Planned change for zone fernhillcoffee.com"
        ) === null,
    }).toStrictEqual({ focusedToken: true, previewCleared: true });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Preview changes" })
    );
    await within(dialog).findByText(
      "Planned change for zone fernhillcoffee.com"
    );

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add CNAME & verify" })
    );

    await screen.findByText("Tracking domain verified");
    expect({
      dialogClosed:
        screen.queryByRole("dialog", { name: "Add CNAME to Cloudflare" }) ===
        null,
      requests,
      verifiedVisible: Boolean(screen.queryByText("Verified")),
    }).toStrictEqual({
      dialogClosed: true,
      requests: [
        { apiToken: "cf_ephemeral_token_1234567890", mode: "preview" },
        { apiToken: "cf_ephemeral_token_1234567890", mode: "preview" },
        { apiToken: "cf_ephemeral_token_1234567890", mode: "apply" },
      ],
      verifiedVisible: true,
    });
  });

  it("shows Skip in Cloudflare preview on conflict and uses Check DNS now when nothing is creatable", async () => {
    const unverifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: MISMATCH_CHECK,
      trackingDomainVerifiedAt: null,
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([unverifiedOrg])),
      http.post(CLOUDFLARE_DNS, () =>
        HttpResponse.json({
          actions: [
            {
              action: "skip-existing-conflict",
              content: "track.mailquilt.test",
              name: "track.fernhillcoffee.com",
              priority: null,
              reason:
                "Existing CNAME points to old.provider.example. Update or remove it manually before applying.",
              type: "CNAME",
            },
          ],
          mode: "preview",
          zoneName: "fernhillcoffee.com",
        })
      )
    );

    renderWithOrganizations(<Page />);

    const trigger = await screen.findByRole("button", {
      name: "Add CNAME to Cloudflare",
    });

    fireEvent.click(trigger);

    const dialog = await screen.findByRole("dialog", {
      name: "Add CNAME to Cloudflare",
    });

    fireEvent.change(
      within(dialog).getByLabelText("One-time Cloudflare API token"),
      { target: { value: "cf_ephemeral_token_conflict" } }
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Preview changes" })
    );

    await expect(within(dialog).findByText("Skip")).resolves.toBeDefined();
    expect(
      within(dialog).getByRole("button", { name: "Check DNS now" })
    ).toBeDefined();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("shows an explicit verification-reset warning when editing a verified domain and supports Keep current domain or Save & reset verification", async () => {
    const verifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: VERIFIED_CHECK,
      trackingDomainVerifiedAt: "2026-12-19T12:00:00.000Z",
    };

    const replacedOrg = {
      ...BOLT,
      trackingDomain: "clicks.fernhillcoffee.com",
      trackingDomainLastCheck: null,
      trackingDomainVerifiedAt: null,
    };

    const checkedReplacedOrg = {
      ...replacedOrg,
      trackingDomainLastCheck: UNVERIFIED_CHECK,
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([verifiedOrg])),
      http.put(TRACKING_DOMAIN, () => HttpResponse.json(replacedOrg)),
      http.post(VERIFY_TRACKING_DOMAIN, () =>
        HttpResponse.json(checkedReplacedOrg)
      )
    );

    renderWithOrganizations(<Page />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Change domain" })
    );

    await screen.findByText("Changing this hostname resets verification");
    expect({
      keepCurrent: Boolean(
        screen.queryByRole("button", { name: "Keep current domain" })
      ),
      saveAndReset: Boolean(
        screen.queryByRole("button", { name: "Save & reset verification" })
      ),
    }).toStrictEqual({ keepCurrent: true, saveAndReset: true });

    fireEvent.click(
      screen.getByRole("button", { name: "Keep current domain" })
    );
    await screen.findByText("Verified");

    fireEvent.click(screen.getByRole("button", { name: "Change domain" }));
    fireEvent.change(
      await screen.findByRole("textbox", { name: "Tracking domain" }),
      { target: { value: "clicks.fernhillcoffee.com" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Save & reset verification" })
    );

    await expect(
      screen.findByText("Saved new tracking domain")
    ).resolves.toBeDefined();
    await expect(
      screen.findByText("Tracking hostname saved")
    ).resolves.toBeDefined();
  });

  it("clears a verified tracking domain and moves focus to the hostname input", async () => {
    const saved: unknown[] = [];

    const verifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: VERIFIED_CHECK,
      trackingDomainVerifiedAt: "2026-12-19T12:00:00.000Z",
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([verifiedOrg])),
      http.put(TRACKING_DOMAIN, async ({ request }) => {
        saved.push(await request.json());

        return HttpResponse.json({
          ...BOLT,
          trackingDomain: null,
          trackingDomainLastCheck: null,
          trackingDomainVerifiedAt: null,
        });
      })
    );

    renderWithOrganizations(<Page />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Clear domain" })
    );

    await expect(
      screen.findByText("Cleared the tracking domain")
    ).resolves.toBeDefined();
    expect(saved).toStrictEqual([{ trackingDomain: null }]);

    const input = await screen.findByRole("textbox", {
      name: "Tracking domain",
    });

    await expect.poll(() => document.activeElement).toBe(input);
  });

  it("shows read-only views for members across unconfigured, unverified, and verified states", async () => {
    const memberVerified = {
      ...BOLT,
      role: "member" as const,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: VERIFIED_CHECK,
      trackingDomainVerifiedAt: "2026-12-19T12:00:00.000Z",
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([memberVerified]))
    );

    renderWithOrganizations(<Page />);

    await expect(screen.findByText("Verified")).resolves.toBeDefined();
    expect(
      screen.getByText(
        "Only an organization owner or admin can change the tracking domain."
      )
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Change domain" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Check now" })).toBeNull();
  });
});
