import {
  act,
  cleanup,
  fireEvent,
  screen,
  within,
} from "@testing-library/react";
import { Deferred, Effect } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { server } from "../test-setup.ts";
import { useOrganizations } from "./organizations.tsx";
import { BOLT, renderWithOrganizations } from "./test-organizations.tsx";
import { TrackingDomainPage } from "./tracking-domain-page.tsx";

const TRACKING_DOMAIN = `*/api/organizations/${BOLT.id}/tracking-domain`;
const VERIFY_TRACKING_DOMAIN = `${TRACKING_DOMAIN}/verify`;
const CLOUDFLARE_DNS = `${TRACKING_DOMAIN}/cloudflare-dns`;

const INSTANCE_STATUS = {
  hosted: true,
  imageUploadsEnabled: false,
  magicLinkEnabled: false,
  setUp: true,
  signUp: "open",
  socialProviders: { github: false, google: false },
  publicPagesOrigin: null,
  telemetryEnvDisabled: false,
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

const setDocumentVisibility = (value: DocumentVisibilityState) => {
  // oxlint-disable-next-line landmines-testing/no-test-doubles -- happy-dom has no API to toggle document.visibilityState.
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value,
  });
};

describe(TrackingDomainPage, () => {
  afterEach(() => {
    vi.useRealTimers();
    setDocumentVisibility("visible");
  });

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
      "CNAME verified. HTTPS certificates issue on first request."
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
    await expect
      .poll(() =>
        screen.queryByRole("dialog", { name: "Add CNAME to Cloudflare" })
      )
      .toBeNull();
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

    const dialog = await screen.findByRole("alertdialog");

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Clear domain" })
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

  it("sends only one verify request when saving a domain, polls every 60s across 30s clock ticks, pauses when hidden, and cleans up on unmount", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let verifyCalls = 0;

    const releaseFirstVerify = Deferred.makeUnsafe<undefined>();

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
      http.put(TRACKING_DOMAIN, () => HttpResponse.json(savedOrg)),
      http.post(VERIFY_TRACKING_DOMAIN, async () => {
        verifyCalls += 1;

        if (verifyCalls === 1) {
          await Effect.runPromise(Deferred.await(releaseFirstVerify));
        }

        return HttpResponse.json(checkedOrg);
      })
    );

    renderWithOrganizations(<Page />);

    const input = await screen.findByRole("textbox", {
      name: "Tracking domain",
    });

    fireEvent.change(input, { target: { value: "track.fernhillcoffee.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save domain" }));

    await screen.findByText("Tracking hostname saved");
    await expect.poll(() => verifyCalls).toBe(1);

    Deferred.doneUnsafe(releaseFirstVerify, Effect.succeed(undefined));
    await screen.findByText("DNS hosted on Cloudflare");
    const afterFirstSettled = verifyCalls;

    await act(() => vi.advanceTimersByTimeAsync(30_000));
    const after30s = verifyCalls;

    await act(() => vi.advanceTimersByTimeAsync(30_000));
    await expect.poll(() => verifyCalls).toBe(2);

    setDocumentVisibility("hidden");
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    const whileHidden = verifyCalls;

    setDocumentVisibility("visible");
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    await expect.poll(() => verifyCalls).toBe(3);

    cleanup();
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    const afterUnmount = verifyCalls;

    expect({
      after30s,
      afterFirstSettled,
      afterUnmount,
      whileHidden,
    }).toStrictEqual({
      after30s: 1,
      afterFirstSettled: 1,
      afterUnmount: 3,
      whileHidden: 2,
    });
  });

  it("moves keyboard focus across Save, Change domain, Cancel, and Check now transitions", async () => {
    const savedUnverifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: null,
      trackingDomainVerifiedAt: null,
    };

    const checkedUnverifiedOrg = {
      ...savedUnverifiedOrg,
      trackingDomainLastCheck: UNVERIFIED_CHECK,
    };

    const verifiedOrg = {
      ...savedUnverifiedOrg,
      trackingDomainLastCheck: VERIFIED_CHECK,
      trackingDomainVerifiedAt: "2026-12-19T12:05:00.000Z",
    };

    let verifyStep = 0;

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.put(TRACKING_DOMAIN, () => HttpResponse.json(savedUnverifiedOrg)),
      http.post(VERIFY_TRACKING_DOMAIN, () => {
        verifyStep += 1;

        return HttpResponse.json(
          verifyStep === 1 ? checkedUnverifiedOrg : verifiedOrg
        );
      })
    );

    renderWithOrganizations(<Page />);

    const initialInput = await screen.findByRole("textbox", {
      name: "Tracking domain",
    });

    fireEvent.change(initialInput, {
      target: { value: "track.fernhillcoffee.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save domain" }));

    const step2Heading = await screen.findByRole("heading", {
      level: 2,
      name: "Step 2, next: Point your CNAME record",
    });

    await expect.poll(() => document.activeElement).toBe(step2Heading);
    await screen.findByText("DNS hosted on Cloudflare");

    fireEvent.click(screen.getByRole("button", { name: "Change domain" }));

    const unverifiedEditInput = await screen.findByRole("textbox", {
      name: "Tracking domain",
    });

    await expect.poll(() => document.activeElement).toBe(unverifiedEditInput);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    const unverifiedChangeButton = await screen.findByRole("button", {
      name: "Change domain",
    });

    await expect
      .poll(() => document.activeElement)
      .toBe(unverifiedChangeButton);

    fireEvent.click(screen.getByRole("button", { name: "Check now" }));

    const verifiedHeading = await screen.findByRole("heading", {
      level: 2,
      name: "track.fernhillcoffee.com",
    });

    await expect.poll(() => document.activeElement).toBe(verifiedHeading);
  });

  it("moves keyboard focus across verified Change domain, Keep current domain, Save & reset verification, and Cloudflare apply", async () => {
    const verifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: VERIFIED_CHECK,
      trackingDomainVerifiedAt: "2026-12-19T12:05:00.000Z",
    };

    const replacedOrg = {
      ...BOLT,
      trackingDomain: "clicks.fernhillcoffee.com",
      trackingDomainLastCheck: null,
      trackingDomainVerifiedAt: null,
    };

    const verifiedReplacedOrg = {
      ...replacedOrg,
      trackingDomainLastCheck: VERIFIED_CHECK,
      trackingDomainVerifiedAt: "2026-12-19T12:10:00.000Z",
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([verifiedOrg])),
      http.put(TRACKING_DOMAIN, () => HttpResponse.json(replacedOrg)),
      http.post(VERIFY_TRACKING_DOMAIN, () =>
        HttpResponse.json({
          ...replacedOrg,
          trackingDomainLastCheck: UNVERIFIED_CHECK,
        })
      ),
      http.post(CLOUDFLARE_DNS, async ({ request }) => {
        // SAFETY: test handler reads JSON matching the Cloudflare publish contract.
        const body = (await request.json()) as { mode: "apply" | "preview" };

        if (body.mode === "preview") {
          return HttpResponse.json({
            actions: [
              {
                action: "create",
                content: "track.mailquilt.test",
                name: "clicks.fernhillcoffee.com",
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
              name: "clicks.fernhillcoffee.com",
              priority: null,
              reason: "Will add a DNS-only CNAME record.",
              type: "CNAME",
            },
          ],
          appliedCount: 1,
          mode: "apply",
          organization: verifiedReplacedOrg,
          skippedCount: 0,
          zoneName: "fernhillcoffee.com",
        });
      })
    );

    renderWithOrganizations(<Page />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Change domain" })
    );

    const verifiedEditInput = await screen.findByRole("textbox", {
      name: "Tracking domain",
    });

    await expect.poll(() => document.activeElement).toBe(verifiedEditInput);

    fireEvent.click(
      screen.getByRole("button", { name: "Keep current domain" })
    );

    const verifiedChangeButton = await screen.findByRole("button", {
      name: "Change domain",
    });

    await expect.poll(() => document.activeElement).toBe(verifiedChangeButton);

    fireEvent.click(verifiedChangeButton);

    const replaceInput = await screen.findByRole("textbox", {
      name: "Tracking domain",
    });

    fireEvent.change(replaceInput, {
      target: { value: "clicks.fernhillcoffee.com" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save & reset verification" })
    );

    const resetStep2Heading = await screen.findByRole("heading", {
      level: 2,
      name: "Step 2, next: Point your CNAME record",
    });

    await expect.poll(() => document.activeElement).toBe(resetStep2Heading);
    await screen.findByText("DNS hosted on Cloudflare");

    fireEvent.click(
      screen.getByRole("button", { name: "Add CNAME to Cloudflare" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Add CNAME to Cloudflare",
    });

    fireEvent.change(
      within(dialog).getByLabelText("One-time Cloudflare API token"),
      { target: { value: "cf_focus_token_123456" } }
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Preview changes" })
    );
    await within(dialog).findByText(
      "Planned change for zone fernhillcoffee.com"
    );

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add CNAME & verify" })
    );

    const verifiedAfterCloudflare = await screen.findByRole("heading", {
      level: 2,
      name: "clicks.fernhillcoffee.com",
    });

    await expect
      .poll(() =>
        screen.queryByRole("dialog", { name: "Add CNAME to Cloudflare" })
      )
      .toBeNull();
    await expect
      .poll(() => document.activeElement)
      .toBe(verifiedAfterCloudflare);
  });

  it("preserves multi-part TLDs like .co.uk until dnsZoneApex and an origin-appending dnsHost are known", async () => {
    const ukOrgUnknownZone = {
      ...BOLT,
      trackingDomain: "track.fernhill.co.uk",
      trackingDomainLastCheck: {
        checkedAt: "2026-12-19T12:00:00.000Z",
        cnameTarget: "track.mailquilt.test",
        dnsHost: "unknown" as const,
        dnsZoneApex: null,
        foundTargets: [],
        problem: "missing" as const,
        status: "unverified" as const,
      },
      trackingDomainVerifiedAt: null,
    };

    const ukOrgCloudflare = {
      ...ukOrgUnknownZone,
      trackingDomainLastCheck: {
        checkedAt: "2026-12-19T12:01:00.000Z",
        cnameTarget: "track.mailquilt.test",
        dnsHost: "cloudflare" as const,
        dnsZoneApex: "fernhill.co.uk",
        foundTargets: [],
        problem: "missing" as const,
        status: "unverified" as const,
      },
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () =>
        HttpResponse.json([ukOrgUnknownZone])
      ),
      http.post(VERIFY_TRACKING_DOMAIN, () =>
        HttpResponse.json(ukOrgCloudflare)
      )
    );

    renderWithOrganizations(<Page />);

    const copyNameBefore = await screen.findByRole("button", {
      name: "Copy the CNAME name",
    });

    expect(copyNameBefore.closest("dd")?.textContent).toBe(
      "track.fernhill.co.uk"
    );

    fireEvent.click(screen.getByRole("button", { name: "Check now" }));

    await screen.findByText("DNS hosted on Cloudflare");
    expect(
      screen.getByRole("button", { name: "Copy the CNAME name" }).closest("dd")
        ?.textContent
    ).toBe("track");
  });

  it("gates on initial instance status load and never renders a fake placeholder inside CopyValue when trackingCnameTarget is null", async () => {
    const releaseInstance = Deferred.makeUnsafe<undefined>();

    const unverifiedNoCheck = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: null,
      trackingDomainVerifiedAt: null,
    };

    server.use(
      http.get("*/api/instance", async () => {
        await Effect.runPromise(Deferred.await(releaseInstance));

        return HttpResponse.json({
          ...INSTANCE_STATUS,
          trackingCnameTarget: null,
        });
      }),
      http.get("*/api/organizations", () =>
        HttpResponse.json([unverifiedNoCheck])
      ),
      http.post(VERIFY_TRACKING_DOMAIN, () =>
        HttpResponse.json(unverifiedNoCheck)
      )
    );

    renderWithOrganizations(<Page />);

    await expect(
      screen.findByText("Loading tracking domain settings")
    ).resolves.toBeDefined();
    expect(document.body.textContent).not.toContain("your Mailquilt endpoint");

    Deferred.doneUnsafe(releaseInstance, Effect.succeed(undefined));

    await screen.findByText("Point your CNAME record");
    expect({
      copyTargetButton: screen.queryByRole("button", {
        name: "Copy the CNAME target",
      }),
      hasPlaceholder: document.body.textContent?.includes(
        "your Mailquilt endpoint"
      ),
    }).toStrictEqual({
      copyTargetButton: null,
      hasPlaceholder: false,
    });
  });

  it("shows non-Cloudflare DNS helper copy when another DNS host is detected", async () => {
    const route53Org = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: {
        checkedAt: "2026-12-19T12:00:00.000Z",
        cnameTarget: "track.mailquilt.test",
        dnsHost: "route53" as const,
        dnsZoneApex: "fernhillcoffee.com",
        foundTargets: [],
        problem: "missing" as const,
        status: "unverified" as const,
      },
      trackingDomainVerifiedAt: null,
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([route53Org]))
    );

    renderWithOrganizations(<Page />);

    await expect(
      screen.findByText("DNS hosted on Amazon Route 53")
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        "Copy the CNAME record below into your Amazon Route 53 DNS settings. If you manage DNS on Cloudflare, you can add it with a one-time token."
      )
    ).toBeDefined();

    const guideLink = screen.getByRole("link", {
      name: "Read the guide (opens in a new tab)",
    });

    expect({
      href: guideLink.getAttribute("href"),
      rel: guideLink.getAttribute("rel"),
      target: guideLink.getAttribute("target"),
    }).toStrictEqual({
      href: "https://mailquilt.com/docs/deliverability/tracking-domains",
      rel: "noopener noreferrer",
      target: "_blank",
    });
  });

  it("shows reverse-proxy TLS copy on self-hosted installs when the CNAME is verified", async () => {
    const verifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: VERIFIED_CHECK,
      trackingDomainVerifiedAt: "2026-12-19T12:05:00.000Z",
    };

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({ ...INSTANCE_STATUS, hosted: false })
      ),
      http.get("*/api/organizations", () => HttpResponse.json([verifiedOrg]))
    );

    renderWithOrganizations(<Page />);

    await screen.findByText("Verified");
    expect(document.body.textContent).toContain(
      "CNAME verified. Configure TLS in your reverse proxy for HTTPS."
    );
    expect(document.body.textContent).not.toContain(
      "HTTPS certificates issue on first request."
    );
  });

  it("cancelling the clear domain confirmation leaves the domain untouched and keeps focus on Clear domain", async () => {
    let putCalls = 0;

    const verifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: VERIFIED_CHECK,
      trackingDomainVerifiedAt: "2026-12-19T12:05:00.000Z",
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([verifiedOrg])),
      http.put(TRACKING_DOMAIN, () => {
        putCalls += 1;

        return HttpResponse.json(verifiedOrg);
      })
    );

    renderWithOrganizations(<Page />);

    const clearButton = await screen.findByRole("button", {
      name: "Clear domain",
    });

    fireEvent.click(clearButton);

    const dialog = await screen.findByRole("alertdialog");

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await expect.poll(() => screen.queryByRole("alertdialog")).toBeNull();
    expect(putCalls).toBe(0);
    await expect.poll(() => document.activeElement).toBe(clearButton);
  });

  it("shows clear domain errors only inside the dialog and resets them on cancel", async () => {
    const verifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: VERIFIED_CHECK,
      trackingDomainVerifiedAt: "2026-12-19T12:05:00.000Z",
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([verifiedOrg])),
      http.put(TRACKING_DOMAIN, () =>
        HttpResponse.json({ _tag: "ServerError" }, { status: 500 })
      )
    );

    renderWithOrganizations(<Page />);

    const clearButton = await screen.findByRole("button", {
      name: "Clear domain",
    });

    fireEvent.click(clearButton);

    const dialog = await screen.findByRole("alertdialog");

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Clear domain" })
    );

    await within(dialog).findByRole("alert");
    expect(screen.getAllByRole("alert")).toHaveLength(1);

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await expect.poll(() => screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("toggles between shortened and full CNAME host name on TrackingDomainPage", async () => {
    const cloudflareOrg = {
      ...BOLT,
      trackingDomain: "track.fernhill.co.uk",
      trackingDomainLastCheck: {
        checkedAt: "2026-12-19T12:01:00.000Z",
        cnameTarget: "track.mailquilt.test",
        dnsHost: "cloudflare" as const,
        dnsZoneApex: "fernhill.co.uk",
        foundTargets: [],
        problem: "missing" as const,
        status: "unverified" as const,
      },
      trackingDomainVerifiedAt: null,
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([cloudflareOrg]))
    );

    renderWithOrganizations(<Page />);

    const toggle = await screen.findByRole("button", {
      name: "Show full host name",
    });

    expect(
      screen.getByRole("button", { name: "Copy the CNAME name" }).closest("dd")
        ?.textContent
    ).toBe("track");

    fireEvent.click(toggle);

    expect(
      screen.getByRole("button", { name: "Copy the CNAME name" }).closest("dd")
        ?.textContent
    ).toBe("track.fernhill.co.uk");

    fireEvent.click(
      screen.getByRole("button", { name: "Shorten for Cloudflare" })
    );

    expect(
      screen.getByRole("button", { name: "Copy the CNAME name" }).closest("dd")
        ?.textContent
    ).toBe("track");
  });

  it("toggles visibility of the one-time Cloudflare API token on the tracking domain dialog", async () => {
    const unverifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: {
        checkedAt: "2026-12-19T12:00:00.000Z",
        cnameTarget: "track.mailquilt.test",
        dnsHost: "cloudflare" as const,
        dnsZoneApex: "fernhillcoffee.com",
        foundTargets: [],
        problem: "missing" as const,
        status: "unverified" as const,
      },
      trackingDomainVerifiedAt: null,
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([unverifiedOrg]))
    );

    renderWithOrganizations(<Page />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add CNAME to Cloudflare" })
    );

    const dialog = await screen.findByRole("dialog");

    const input = within(dialog).getByLabelText(
      "One-time Cloudflare API token"
    );

    expect(input.getAttribute("type")).toBe("password");

    const showButton = within(dialog).getByRole("button", {
      name: "Show token",
    });

    expect(showButton.hasAttribute("aria-pressed")).toBeFalsy();
    fireEvent.click(showButton);
    expect(input.getAttribute("type")).toBe("text");

    const hideButton = within(dialog).getByRole("button", {
      name: "Hide token",
    });

    expect(hideButton.hasAttribute("aria-pressed")).toBeFalsy();
    fireEvent.click(hideButton);
    expect(input.getAttribute("type")).toBe("password");
  });

  it("resets Cloudflare API token visibility when closing and reopening the tracking dialog", async () => {
    const unverifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: {
        checkedAt: "2026-12-19T12:00:00.000Z",
        cnameTarget: "track.mailquilt.test",
        dnsHost: "cloudflare" as const,
        dnsZoneApex: "fernhillcoffee.com",
        foundTargets: [],
        problem: "missing" as const,
        status: "unverified" as const,
      },
      trackingDomainVerifiedAt: null,
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([unverifiedOrg]))
    );

    renderWithOrganizations(<Page />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add CNAME to Cloudflare" })
    );

    const dialog = await screen.findByRole("dialog");

    fireEvent.click(within(dialog).getByRole("button", { name: "Show token" }));
    expect(
      within(dialog)
        .getByLabelText("One-time Cloudflare API token")
        .getAttribute("type")
    ).toBe("text");

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Add CNAME to Cloudflare" })
    );

    const reopenedDialog = await screen.findByRole("dialog");

    expect(
      within(reopenedDialog)
        .getByLabelText("One-time Cloudflare API token")
        .getAttribute("type")
    ).toBe("password");
    expect(
      within(reopenedDialog).getByRole("button", { name: "Show token" })
    ).toBeTruthy();
  });

  it("shows a Cloudflare grey-cloud hint when a CNAME is missing on Cloudflare DNS", async () => {
    const unverifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: {
        checkedAt: "2026-12-19T12:00:00.000Z",
        cnameTarget: "track.mailquilt.test",
        dnsHost: "cloudflare" as const,
        dnsZoneApex: "fernhillcoffee.com",
        foundTargets: [],
        problem: "missing" as const,
        status: "unverified" as const,
      },
      trackingDomainVerifiedAt: null,
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([unverifiedOrg]))
    );

    renderWithOrganizations(<Page />);

    await expect(
      screen.findByText(/DNS only \(grey cloud\)/u)
    ).resolves.toBeTruthy();
  });

  it("explains that changing or clearing a hosted tracking domain immediately stops previously sent links with no fallback host", async () => {
    const verifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: VERIFIED_CHECK,
      trackingDomainVerifiedAt: "2026-12-19T12:05:00.000Z",
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([verifiedOrg]))
    );

    renderWithOrganizations(<Page />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Clear domain" })
    );

    const dialog = await screen.findByRole("alertdialog");

    expect(dialog.textContent).toContain(
      "immediately stops previously sent open and click links"
    );
    expect(dialog.textContent).toContain(
      "disables open and click tracking with no fallback host"
    );

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await expect.poll(() => screen.queryByRole("alertdialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Change domain" }));

    expect(document.body.textContent).toContain(
      "stop working immediately after saving, even if the old DNS record stays in place"
    );
    expect(document.body.textContent).toContain(
      "Open and click tracking stay paused until the new hostname passes CNAME verification."
    );
  });

  it("disables token input and visibility toggle while Cloudflare DNS preview is pending", async () => {
    const unverifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: {
        checkedAt: "2026-12-19T12:00:00.000Z",
        cnameTarget: "track.mailquilt.test",
        dnsHost: "cloudflare" as const,
        dnsZoneApex: "fernhillcoffee.com",
        foundTargets: [],
        problem: "missing" as const,
        status: "unverified" as const,
      },
      trackingDomainVerifiedAt: null,
    };

    const { promise: pending, resolve: release } =
      Promise.withResolvers<undefined>();

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([unverifiedOrg])),
      http.post(`${TRACKING_DOMAIN}/cloudflare-dns`, async () => {
        await pending;

        return HttpResponse.json({
          actions: [],
          mode: "preview",
          zoneName: "fernhillcoffee.com",
        });
      })
    );

    renderWithOrganizations(<Page />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add CNAME to Cloudflare" })
    );

    const dialog = await screen.findByRole("dialog");

    const tokenInput = within(dialog).getByLabelText(
      "One-time Cloudflare API token"
    );

    const toggleButton = within(dialog).getByRole("button", {
      name: "Show token",
    });

    fireEvent.change(tokenInput, { target: { value: "test-token-aaaa" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Preview changes" })
    );

    await expect
      .poll(() => ({
        inputDisabled: tokenInput.hasAttribute("disabled"),
        toggleDisabled: toggleButton.hasAttribute("disabled"),
      }))
      .toStrictEqual({ inputDisabled: true, toggleDisabled: true });

    release(undefined);

    await expect
      .poll(() => ({
        inputDisabled: tokenInput.hasAttribute("disabled"),
        toggleDisabled: toggleButton.hasAttribute("disabled"),
      }))
      .toStrictEqual({ inputDisabled: false, toggleDisabled: false });
  });

  it("shows a field error for non-ASCII Cloudflare tokens instead of sending a request", async () => {
    let requests = 0;

    const unverifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: UNVERIFIED_CHECK,
      trackingDomainVerifiedAt: null,
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([unverifiedOrg])),
      http.post(CLOUDFLARE_DNS, () => {
        requests += 1;

        return HttpResponse.json({
          actions: [],
          mode: "preview",
          zoneName: "fernhillcoffee.com",
        });
      })
    );

    renderWithOrganizations(<Page />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add CNAME to Cloudflare" })
    );

    const dialog = await screen.findByRole("dialog");

    fireEvent.change(
      within(dialog).getByLabelText("One-time Cloudflare API token"),
      { target: { value: "bad-token-é" } }
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Preview changes" })
    );

    await within(dialog).findByRole("alert");
    expect(requests).toBe(0);
  });

  it("renders VerifyStatusBanner for members viewing a wrong-target tracking domain", async () => {
    const memberOrg = {
      ...BOLT,
      role: "member" as const,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: MISMATCH_CHECK,
      trackingDomainVerifiedAt: null,
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([memberOrg]))
    );

    renderWithOrganizations(<Page />);

    const banner = await screen.findByRole("alert");
    const bannerText = (banner.textContent ?? "").replaceAll("\u200B", "");

    expect(bannerText).toContain("old.provider.example");
  });

  it("re-runs the initial DNS check after failed check -> Change domain -> Cancel", async () => {
    let verifyCalls = 0;

    const uncheckedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: null,
      trackingDomainVerifiedAt: null,
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([uncheckedOrg])),
      http.post(VERIFY_TRACKING_DOMAIN, () => {
        verifyCalls += 1;

        return HttpResponse.json({ message: "Unavailable" }, { status: 503 });
      })
    );

    renderWithOrganizations(<Page />);

    await expect.poll(() => verifyCalls).toBe(1);
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: "Change domain" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await expect.poll(() => verifyCalls).toBe(2);
  });

  it("waits on instance status even when lastCheck exists and shows LoadFailed when instance status fails", async () => {
    const checkedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: VERIFIED_CHECK,
      trackingDomainVerifiedAt: "2026-12-19T12:00:00.000Z",
    };

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      ),
      http.get("*/api/organizations", () => HttpResponse.json([checkedOrg]))
    );

    renderWithOrganizations(<Page />);

    await screen.findByText("Tracking domain settings didn’t load");
    expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
  });
});
