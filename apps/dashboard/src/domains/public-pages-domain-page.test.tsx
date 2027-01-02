import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  instanceStatusHandler,
  makeInstanceStatus,
} from "../layout/app.fixture.ts";
import {
  parentRouteForOrganizationSwitch,
  useOrganizations,
} from "../organizations/organizations.tsx";
import {
  BOLT,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { PublicPagesDomainPage } from "./public-pages-domain-page.tsx";

const PUBLIC_PAGES_DOMAIN = `*/api/organizations/${BOLT.id}/public-pages-domain`;
const VERIFY_PUBLIC_PAGES_DOMAIN = `${PUBLIC_PAGES_DOMAIN}/verify`;
const CLOUDFLARE_DNS = `${PUBLIC_PAGES_DOMAIN}/cloudflare-dns`;

const INSTANCE_STATUS = makeInstanceStatus({
  hosted: true,
  signUp: "open",
  trackingCnameTarget: "pages.mailquilt.test",
});

const Page = () => {
  const { active } = useOrganizations();

  return active === null ? null : (
    <PublicPagesDomainPage organization={active} />
  );
};

const setupInstance = () => instanceStatusHandler(INSTANCE_STATUS);

const UNVERIFIED_CHECK = {
  checkedAt: "2026-12-19T12:00:00.000Z",
  cnameTarget: "pages.mailquilt.test",
  dnsHost: "cloudflare",
  dnsZoneApex: "fernhillcoffee.com",
  foundTargets: [],
  problem: "missing",
  status: "unverified",
} as const;

const VERIFIED_CHECK = {
  checkedAt: "2026-12-19T12:05:00.000Z",
  cnameTarget: "pages.mailquilt.test",
  dnsHost: "cloudflare",
  dnsZoneApex: "fernhillcoffee.com",
  foundTargets: ["pages.mailquilt.test"],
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

describe(PublicPagesDomainPage, () => {
  afterEach(() => {
    vi.useRealTimers();
    setDocumentVisibility("visible");
    cleanup();
  });

  it("guides an admin through step 1 save, step 2 CNAME display, live verification, and removal", async () => {
    const savedBodies: unknown[] = [];
    let verifyCalls = 0;
    let removeCalls = 0;

    const savedOrg = {
      ...BOLT,
      publicPagesDomain: "pages.fernhillcoffee.com",
      publicPagesDomainLastCheck: null,
      publicPagesDomainVerifiedAt: null,
    };

    const unverifiedOrg = {
      ...savedOrg,
      publicPagesDomainLastCheck: UNVERIFIED_CHECK,
    };

    const verifiedOrg = {
      ...savedOrg,
      publicPagesDomainLastCheck: VERIFIED_CHECK,
      publicPagesDomainVerifiedAt: VERIFIED_CHECK.checkedAt,
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.put(PUBLIC_PAGES_DOMAIN, async ({ request }) => {
        savedBodies.push(await request.json());

        return HttpResponse.json(savedOrg);
      }),
      http.post(VERIFY_PUBLIC_PAGES_DOMAIN, () => {
        verifyCalls += 1;

        return HttpResponse.json(
          verifyCalls === 1 ? unverifiedOrg : verifiedOrg
        );
      }),
      http.delete(PUBLIC_PAGES_DOMAIN, () => {
        removeCalls += 1;

        return HttpResponse.json(BOLT);
      })
    );

    renderWithOrganizations(<Page />);

    await screen.findByRole("heading", { name: "Public pages domain" });
    expect(screen.getByText("Not configured")).toBeDefined();

    const input = screen.getByRole("textbox", { name: "Public pages domain" });

    fireEvent.change(input, {
      target: { value: "pages.fernhillcoffee.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save domain" }));

    await screen.findByText("Pending verification");
    await screen.findByRole("button", { name: "Copy the CNAME target" });
    expect({
      hasTarget: document.body.textContent?.includes("pages.mailquilt.test"),
      savedBodies,
      verifyCalls,
    }).toStrictEqual({
      hasTarget: true,
      savedBodies: [{ publicPagesDomain: "pages.fernhillcoffee.com" }],
      verifyCalls: 1,
    });

    fireEvent.click(screen.getByRole("button", { name: "Verify DNS" }));
    await screen.findByText("Public pages domain verified");
    expect({
      verifiedLabels: screen.getAllByText("Verified").length >= 1,
      verifyCalls,
    }).toStrictEqual({
      verifiedLabels: true,
      verifyCalls: 2,
    });

    fireEvent.click(screen.getByRole("button", { name: "Remove domain" }));

    const dialog = await screen.findByRole("alertdialog");

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Remove domain" })
    );

    await screen.findByText("Public pages domain removed");
    expect({
      notConfiguredShown: screen.queryByText("Not configured") !== null,
      removeCalls,
    }).toStrictEqual({
      notConfiguredShown: true,
      removeCalls: 1,
    });
  });

  it("shows a clear inline error when the requested domain matches tracking_domain and clears on edit", async () => {
    const orgWithTracking = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () =>
        HttpResponse.json([orgWithTracking])
      ),
      http.put(PUBLIC_PAGES_DOMAIN, () =>
        HttpResponse.json(
          { _tag: "PublicPagesDomainMatchesTrackingDomain" },
          { status: 409 }
        )
      )
    );

    renderWithOrganizations(<Page />);

    const input = await screen.findByRole("textbox", {
      name: "Public pages domain",
    });

    fireEvent.change(input, {
      target: { value: "track.fernhillcoffee.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save domain" }));

    await expect(
      screen.findByText(
        "Public pages domain must be different from your tracking domain. Choose a separate subdomain."
      )
    ).resolves.toBeDefined();

    fireEvent.change(input, {
      target: { value: "pages.fernhillcoffee.com" },
    });

    await waitFor(() => {
      expect(
        screen.queryByText(
          "Public pages domain must be different from your tracking domain. Choose a separate subdomain."
        )
      ).toBeNull();
    });
  });

  it("supports ephemeral 1-click Cloudflare DNS preview and apply", async () => {
    const pendingOrg = {
      ...BOLT,
      publicPagesDomain: "pages.fernhillcoffee.com",
      publicPagesDomainLastCheck: UNVERIFIED_CHECK,
      publicPagesDomainVerifiedAt: null,
    };

    const verifiedOrg = {
      ...pendingOrg,
      publicPagesDomainLastCheck: VERIFIED_CHECK,
      publicPagesDomainVerifiedAt: VERIFIED_CHECK.checkedAt,
    };

    const requests: unknown[] = [];

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([pendingOrg])),
      http.post(CLOUDFLARE_DNS, async ({ request }) => {
        const body = Schema.decodeUnknownSync(
          Schema.Struct({ mode: Schema.Literals(["preview", "apply"]) })
        )(await request.json());

        requests.push(body);

        if (body.mode === "preview") {
          return HttpResponse.json({
            actions: [
              {
                action: "create",
                content: "pages.mailquilt.test",
                name: "pages.fernhillcoffee.com",
                priority: null,
                reason: "No existing record found at this hostname.",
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
              content: "pages.mailquilt.test",
              name: "pages.fernhillcoffee.com",
              priority: null,
              reason: "Created.",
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

    fireEvent.click(
      await screen.findByRole("button", { name: "Add CNAME to Cloudflare" })
    );

    const dialog = await screen.findByRole("dialog");
    const tokenInput = within(dialog).getByPlaceholderText("Paste token");

    fireEvent.change(tokenInput, {
      target: { value: "cf-ephemeral-token-1234567890" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Preview changes" })
    );

    await expect(
      within(dialog).findByText("Planned change for zone fernhillcoffee.com")
    ).resolves.toBeDefined();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add CNAME & verify" })
    );

    await expect(
      screen.findByText("Public pages domain verified")
    ).resolves.toBeDefined();
    expect(requests).toHaveLength(2);
  });

  it("renders a read-only view for members with no mutating controls", async () => {
    const memberOrg = {
      ...BOLT,
      publicPagesDomain: "pages.fernhillcoffee.com",
      publicPagesDomainLastCheck: VERIFIED_CHECK,
      publicPagesDomainVerifiedAt: VERIFIED_CHECK.checkedAt,
      role: "member" as const,
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([memberOrg]))
    );

    renderWithOrganizations(<Page />);

    await expect(
      screen.findByText(
        "Only an organization owner or admin can change the public pages domain."
      )
    ).resolves.toBeDefined();
    expect(screen.queryByRole("button", { name: "Save domain" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Verify DNS" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove domain" })).toBeNull();
  });

  it("preserves /settings/public-pages-domain when switching organizations", () => {
    expect(
      parentRouteForOrganizationSwitch("/settings/public-pages-domain")
    ).toBeNull();
  });

  it("polls DNS verification every 60s across 30s clock ticks, pauses when hidden, and cleans up on unmount", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let verifyCalls = 0;

    const releaseFirstVerify = Deferred.makeUnsafe<undefined>();

    const savedOrg = {
      ...BOLT,
      publicPagesDomain: "pages.fernhillcoffee.com",
      publicPagesDomainLastCheck: null,
      publicPagesDomainVerifiedAt: null,
    };

    const checkedOrg = {
      ...savedOrg,
      publicPagesDomainLastCheck: UNVERIFIED_CHECK,
    };

    server.use(
      setupInstance(),
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.put(PUBLIC_PAGES_DOMAIN, () => HttpResponse.json(savedOrg)),
      http.post(VERIFY_PUBLIC_PAGES_DOMAIN, async () => {
        verifyCalls += 1;

        if (verifyCalls === 1) {
          await Effect.runPromise(Deferred.await(releaseFirstVerify));
        }

        return HttpResponse.json(checkedOrg);
      })
    );

    renderWithOrganizations(<Page />);

    const input = await screen.findByRole("textbox", {
      name: "Public pages domain",
    });

    fireEvent.change(input, {
      target: { value: "pages.fernhillcoffee.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save domain" }));

    await screen.findByText("Public pages domain saved");
    await expect.poll(() => verifyCalls).toBe(1);

    Deferred.doneUnsafe(releaseFirstVerify, Effect.succeed(undefined));
    await screen.findByRole("button", { name: "Add CNAME to Cloudflare" });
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
});
