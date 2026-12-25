import { OrganizationIdSchema } from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Redacted, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { authClient } from "../auth/auth-client.ts";
import { SetupSteps } from "../home/setup-steps.tsx";
import { AppShell } from "../layout/app-shell.tsx";
import { SignedInApp } from "../layout/signed-in-app.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import {
  useCreateOrganization,
  useDeleteOrganization,
  useOrganizations,
  usePublishTrackingDomainCloudflareDns,
  useUpdateOrganizationName,
  useUpdatePostalAddress,
  useUpdateTrackingDomain,
  useVerifyTrackingDomain,
} from "./organizations.tsx";
import { ACME, BOLT, renderInAppRouter } from "./test-organizations.tsx";

const DEFAULT_HANDLERS = [
  http.get("*/api/instance", () =>
    HttpResponse.json({
      hosted: false,
      imageUploadsEnabled: false,
      magicLinkEnabled: false,
      setUp: true,
      signUp: "invite-only",
      socialProviders: { github: false, google: false },
      publicPagesOrigin: null,
      telemetryEnvDisabled: false,
      trackingCnameTarget: null,
      turnstileSiteKey: null,
    })
  ),
  http.get("*/api/invitations/pending", () => HttpResponse.json([])),
  http.get("*/api/organizations/:organizationId/sidebar-counts", () =>
    HttpResponse.json({
      automations: 0,
      campaigns: 0,
      campaignsCapped: false,
      contactFields: 0,
      contacts: 0,
      contactsCapped: false,
      domains: 0,
      lists: 0,
      providers: 0,
      segments: 0,
      suppressions: 0,
      suppressionsCapped: false,
      tags: 0,
      templates: 0,
      templatesCapped: false,
    })
  ),
  http.get("*/api/organizations/:organizationId/automations", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/contacts", () =>
    HttpResponse.json({
      contacts: [],
      next: null,
      previous: null,
      start: 0,
      total: 0,
    })
  ),
  http.get("*/api/organizations/:organizationId/contact-fields", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/lists", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/segments", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/tags", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/provider-connections", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/campaigns", () =>
    HttpResponse.json({
      campaigns: [],
      next: null,
      previous: null,
      start: 0,
      total: 0,
    })
  ),
  http.get("*/api/organizations/:organizationId/campaigns/overview", () =>
    HttpResponse.json({
      delivered: { campaigns: 0, sent: 0, total: 0 },
      drafts: 0,
      hasActiveCampaign: false,
      nextScheduled: null,
      total: 0,
    })
  ),
  http.get("*/api/organizations/:organizationId/sending-domains", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/suppressions", () =>
    HttpResponse.json({
      next: null,
      previous: null,
      start: 0,
      suppressions: [],
      total: 0,
    })
  ),
  http.get("*/api/organizations/:organizationId/templates", () =>
    HttpResponse.json({
      next: null,
      previous: null,
      start: 0,
      templates: [],
      total: 0,
    })
  ),
];

const SESSION = {
  session: { expiresAt: "2026-12-01T00:00:00.000Z", id: "s", userId: "u" },
  user: { email: "ada@example.com", emailVerified: true, id: "u", name: "Ada" },
};

const GRACE_SESSION = {
  session: { expiresAt: "2026-12-01T00:00:00.000Z", id: "t", userId: "g" },
  user: {
    email: "grace@example.com",
    emailVerified: true,
    id: "g",
    name: "Grace",
  },
};

const LATE = {
  id: "org_01h455vb4pex5vsknk084sn02s",
  name: "Late Gazette",
  onboardingGoal: null,
  ownBillingAccount: true,
  postalAddress: null,
  role: "owner",
  suspendedAt: null,
  suspendedReason: null,
  trackingDomain: null,
  trackingDomainLastCheck: null,
  trackingDomainVerifiedAt: null,
} as const;

const SignedInShell = () => (
  <SignedInApp>
    <AppShell>
      <SetupSteps />
    </AppShell>
  </SignedInApp>
);

const BillingInvalidationHarness = () => {
  const create = useCreateOrganization();
  const rename = useUpdateOrganizationName(OrganizationIdSchema.make(ACME.id));
  const remove = useDeleteOrganization(OrganizationIdSchema.make(BOLT.id));

  return (
    <>
      <button
        onClick={() => create.mutate({ name: "Created Org" })}
        type="button"
      >
        Create org
      </button>
      <button onClick={() => rename.mutate("Acme Renamed")} type="button">
        Rename org
      </button>
      <button onClick={() => remove.mutate()} type="button">
        Delete org
      </button>
    </>
  );
};

const ActiveOrgDisplay = () => {
  const { active } = useOrganizations();

  return <p>Active: {active?.name ?? "none"}</p>;
};

const ACME_ID = Schema.decodeUnknownSync(OrganizationIdSchema)(ACME.id);

const TrackingRaceHarness = () => {
  const { active } = useOrganizations();
  const verify = useVerifyTrackingDomain(ACME_ID);
  const update = useUpdateTrackingDomain(ACME_ID);
  const publish = usePublishTrackingDomainCloudflareDns(ACME_ID);
  const rename = useUpdateOrganizationName(ACME_ID);
  const updatePostalAddress = useUpdatePostalAddress(ACME_ID);

  return (
    <div>
      <p>Name: {active?.name ?? "none"}</p>
      <p>Address: {active?.postalAddress ?? "none"}</p>
      <p>Domain: {active?.trackingDomain ?? "none"}</p>
      <p>Status: {active?.trackingDomainLastCheck?.status ?? "unchecked"}</p>
      <p>Verify: {verify.status}</p>
      <button onClick={() => verify.mutate()} type="button">
        Verify
      </button>
      <button onClick={() => update.mutate("new.acme.example")} type="button">
        Update domain
      </button>
      <button
        onClick={() =>
          publish.mutate({
            apiToken: Redacted.make("test-token-aaaa"),
            mode: "apply",
          })
        }
        type="button"
      >
        Apply Cloudflare DNS
      </button>
      <button onClick={() => rename.mutate("Acme Renamed")} type="button">
        Rename
      </button>
      <button
        onClick={() => updatePostalAddress.mutate("99 New Street")}
        type="button"
      >
        Update address
      </button>
    </div>
  );
};

describe("organizations", () => {
  beforeEach(() => {
    server.use(...DEFAULT_HANDLERS);
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("shows the signed-in pages only once it knows the person's organizations", async () => {
    let listed = false;
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", async () => {
        await vi.waitUntil(() => listed, { timeout: 5000 });

        return HttpResponse.json([ACME]);
      })
    );

    renderInAppRouter(<SignedInShell />);
    act(() => authClient.$store.notify("$sessionSignal"));

    await expect.poll(() => screen.queryByText("Loading")).not.toBeNull();
    expect(
      screen.queryByRole("list", { name: /^Steps to your first campaign/u })
    ).toBeNull();

    listed = true;

    await expect(
      screen.findByRole("list", {
        name: "Steps to your first campaign, 1 of 5 done",
      })
    ).resolves.toBeDefined();
  });

  it("keeps the sidebar and account while organizations can't be loaded, and says so in the page", async () => {
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", () => HttpResponse.error())
    );

    renderInAppRouter(<SignedInShell />);
    act(() => authClient.$store.notify("$sessionSignal"));

    await expect(
      screen.findByRole("heading", { name: "Your organizations didn’t load" })
    ).resolves.toBeDefined();
    expect(screen.getByRole("navigation", { name: "Main" })).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Account: Ada, ada@example.com" })
    ).toBeDefined();
    expect(
      screen.queryByRole("list", { name: /Steps to your first campaign/u })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /^Organization:/u })
    ).toBeNull();
  });

  it("tries again, showing progress and keeping keyboard focus, and fills the page once organizations load", async () => {
    let available = false;
    let listed = false;
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", async () => {
        if (!available) {
          return HttpResponse.error();
        }

        await vi.waitUntil(() => listed, { timeout: 5000 });

        return HttpResponse.json([ACME]);
      })
    );

    renderInAppRouter(<SignedInShell />);
    act(() => authClient.$store.notify("$sessionSignal"));
    const retry = await screen.findByRole("button", { name: "Try again" });

    available = true;
    retry.focus();
    fireEvent.click(retry);

    const trying = await screen.findByRole("button", {
      name: /Trying again…/u,
    });

    expect(trying.getAttribute("aria-busy")).toBe("true");
    expect(trying).toHaveProperty("disabled", false);
    expect(document.activeElement).toBe(trying);

    listed = true;

    await expect(
      screen.findByRole("list", {
        name: "Steps to your first campaign, 1 of 5 done",
      })
    ).resolves.toBeDefined();
  });

  it("never shows a create that answers after sign-out in the next account's organizations", async () => {
    let session: typeof SESSION | typeof GRACE_SESSION | null = SESSION;
    let createAsked = false;
    let answerCreate = false;
    let createSettled = false;
    const shown = new Set<string>();

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(session)),
      http.get("*/api/organizations", async () => {
        if (session === SESSION) {
          return HttpResponse.json([ACME]);
        }

        // WARNING: a refetch that answers at once replaces what the late create wrote before React draws it, so any list fetch after the late create answers waits until it has drawn, or for a second if it never does.
        if (answerCreate) {
          await vi
            .waitUntil(() => shown.has(LATE.name), { timeout: 1000 })
            .catch(() => {});
        }

        return HttpResponse.json([BOLT]);
      }),
      http.post("*/api/organizations", async () => {
        createAsked = true;
        await vi.waitUntil(() => answerCreate, { timeout: 5000 });

        return HttpResponse.json(LATE, { status: 201 });
      })
    );

    const Organizations = () => {
      const { organizations } = useOrganizations();
      const create = useCreateOrganization();

      for (const organization of organizations) {
        shown.add(organization.name);
      }

      return (
        <>
          <ul aria-label="Organizations">
            {organizations.map((organization) => (
              <li key={organization.id}>{organization.name}</li>
            ))}
          </ul>
          <button
            onClick={async () => {
              await create.mutateAsync({ name: LATE.name });
              createSettled = true;
            }}
            type="button"
          >
            Create
          </button>
        </>
      );
    };

    const router = createRouter({
      history: createMemoryHistory(),
      routeTree: createRootRoute({
        component: () => (
          <SignedInApp>
            <Organizations />
          </SignedInApp>
        ),
      }),
    });

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );
    act(() => authClient.$store.notify("$sessionSignal"));

    await screen.findByText(ACME.name);
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await vi.waitUntil(() => createAsked);

    session = null;
    act(() => authClient.$store.notify("$sessionSignal"));
    await expect
      .poll(() => screen.queryByRole("list", { name: "Organizations" }))
      .toBeNull();

    session = GRACE_SESSION;
    act(() => authClient.$store.notify("$sessionSignal"));
    await screen.findByText(BOLT.name);

    answerCreate = true;
    await vi.waitUntil(() => createSettled);

    expect(shown).not.toContain(LATE.name);
    expect(
      screen.getByRole("list", { name: "Organizations" }).textContent
    ).toBe(BOLT.name);
  });

  it("invalidates all organization billing queries on create, rename, and delete", async () => {
    const queryClient = createTestQueryClient();
    const acmeBillingKey = ["organizations", ACME.id, "billing"] as const;
    const boltBillingKey = ["organizations", BOLT.id, "billing"] as const;

    const primeBillingCaches = () => {
      queryClient.setQueryData(acmeBillingKey, { cached: "acme" });
      queryClient.setQueryData(boltBillingKey, { cached: "bolt" });
    };

    const billingInvalidationState = () => ({
      acme: queryClient.getQueryState(acmeBillingKey)?.isInvalidated,
      bolt: queryClient.getQueryState(boltBillingKey)?.isInvalidated,
    });

    primeBillingCaches();

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: { id: "s1", token: "t1" },
          user: {
            email: "ada@example.com",
            id: "u1",
            instanceAdmin: false,
            name: "Ada",
          },
        })
      ),
      http.get("*/api/organizations", () => HttpResponse.json([ACME, BOLT])),
      http.post("*/api/organizations", () =>
        HttpResponse.json(
          {
            ...ACME,
            id: "org_01h455vb4pex5vsknk084sn02z",
            name: "Created Org",
          },
          { status: 201 }
        )
      ),
      http.put(`*/api/organizations/${ACME.id}/name`, () =>
        HttpResponse.json({ ...ACME, name: "Acme Renamed" })
      ),
      http.delete(
        `*/api/organizations/${BOLT.id}`,
        () => new HttpResponse(null, { status: 204 })
      ),
      ...DEFAULT_HANDLERS
    );

    const router = createRouter({
      history: createMemoryHistory(),
      routeTree: createRootRoute({
        component: () => (
          <SignedInApp>
            <BillingInvalidationHarness />
          </SignedInApp>
        ),
      }),
    });

    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );
    act(() => authClient.$store.notify("$sessionSignal"));

    fireEvent.click(await screen.findByRole("button", { name: "Create org" }));
    await expect
      .poll(billingInvalidationState)
      .toStrictEqual({ acme: true, bolt: true });

    primeBillingCaches();
    expect(billingInvalidationState()).toStrictEqual({
      acme: false,
      bolt: false,
    });

    fireEvent.click(screen.getByRole("button", { name: "Rename org" }));
    await expect
      .poll(billingInvalidationState)
      .toStrictEqual({ acme: true, bolt: true });

    primeBillingCaches();
    expect(billingInvalidationState()).toStrictEqual({
      acme: false,
      bolt: false,
    });

    fireEvent.click(screen.getByRole("button", { name: "Delete org" }));
    await expect
      .poll(billingInvalidationState)
      .toStrictEqual({ acme: true, bolt: true });
  });

  it("ignores remembered organization storage bound to a different user", async () => {
    localStorage.setItem(
      "mailquilt.organization",
      JSON.stringify({ organizationId: BOLT.id, userId: "other-user" })
    );
    sessionStorage.setItem(
      "mailquilt.organization",
      JSON.stringify({ organizationId: BOLT.id, userId: "other-user" })
    );

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: { id: "s2", token: "t2" },
          user: {
            email: "ada@example.com",
            id: "ada-user",
            instanceAdmin: false,
            name: "Ada",
          },
        })
      ),
      http.get("*/api/organizations", () => HttpResponse.json([ACME, BOLT])),
      ...DEFAULT_HANDLERS
    );

    const router = createRouter({
      history: createMemoryHistory(),
      routeTree: createRootRoute({
        component: () => (
          <SignedInApp>
            <ActiveOrgDisplay />
          </SignedInApp>
        ),
      }),
    });

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );
    act(() => authClient.$store.notify("$sessionSignal"));

    await expect(
      screen.findByText(`Active: ${ACME.name}`)
    ).resolves.toBeDefined();
  });

  it("clears remembered organization when the organizations list becomes empty", async () => {
    localStorage.setItem(
      "mailquilt.organization",
      JSON.stringify({ organizationId: BOLT.id, userId: "ada-user" })
    );
    sessionStorage.setItem(
      "mailquilt.organization",
      JSON.stringify({ organizationId: BOLT.id, userId: "ada-user" })
    );

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: { id: "s2", token: "t2" },
          user: {
            email: "ada@example.com",
            id: "ada-user",
            instanceAdmin: false,
            name: "Ada",
          },
        })
      ),
      http.get("*/api/organizations", () => HttpResponse.json([])),
      ...DEFAULT_HANDLERS
    );

    const router = createRouter({
      history: createMemoryHistory(),
      routeTree: createRootRoute({
        component: () => (
          <SignedInApp>
            <ActiveOrgDisplay />
          </SignedInApp>
        ),
      }),
    });

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );
    act(() => authClient.$store.notify("$sessionSignal"));

    await expect(screen.findByText("Active: none")).resolves.toBeDefined();
    await expect
      .poll(() => localStorage.getItem("mailquilt.organization"))
      .toBeNull();
    expect(sessionStorage.getItem("mailquilt.organization")).toBeNull();
  });

  it("drops a stale verifyTrackingDomain response after updateTrackingDomain changes the domain", async () => {
    const verifyPending = Promise.withResolvers<Response>();

    const orgWithOldDomain = {
      ...ACME,
      trackingDomain: "old.acme.example",
      trackingDomainLastCheck: null,
      trackingDomainVerifiedAt: null,
    };

    const orgWithNewDomain = {
      ...ACME,
      trackingDomain: "new.acme.example",
      trackingDomainLastCheck: null,
      trackingDomainVerifiedAt: null,
    };

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: { id: "s2", token: "t2" },
          user: {
            email: "ada@example.com",
            id: "ada-user",
            instanceAdmin: false,
            name: "Ada",
          },
        })
      ),
      http.get("*/api/organizations", () =>
        HttpResponse.json([orgWithOldDomain])
      ),
      http.post(
        `*/api/organizations/${ACME.id}/tracking-domain/verify`,
        () => verifyPending.promise
      ),
      http.put(`*/api/organizations/${ACME.id}/tracking-domain`, () =>
        HttpResponse.json(orgWithNewDomain)
      ),
      ...DEFAULT_HANDLERS
    );

    const router = createRouter({
      history: createMemoryHistory(),
      routeTree: createRootRoute({
        component: () => (
          <SignedInApp>
            <TrackingRaceHarness />
          </SignedInApp>
        ),
      }),
    });

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );
    act(() => authClient.$store.notify("$sessionSignal"));

    await screen.findByText("Domain: old.acme.example");
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    fireEvent.click(screen.getByRole("button", { name: "Update domain" }));
    await screen.findByText("Domain: new.acme.example");

    verifyPending.resolve(HttpResponse.json(orgWithOldDomain));
    await Promise.resolve();
    await Promise.resolve();

    expect(screen.getByText("Domain: new.acme.example")).toBeDefined();
  });

  it("drops a stale verifyTrackingDomain response after publishTrackingDomainCloudflareDns applies", async () => {
    let verifyStarted = false;
    const verifyPending = Promise.withResolvers<Response>();

    const initialOrg = {
      ...ACME,
      trackingDomain: "track.acme.example",
      trackingDomainLastCheck: null,
      trackingDomainVerifiedAt: null,
    };

    const unverifiedOrg = {
      ...initialOrg,
      trackingDomainLastCheck: {
        checkedAt: "2026-12-25T10:05:00.000Z",
        cnameTarget: "links.mailquilt.example",
        dnsHost: "cloudflare",
        dnsZoneApex: "acme.example",
        foundTargets: [],
        problem: "missing",
        status: "unverified",
      },
      trackingDomainVerifiedAt: null,
    };

    const verifiedOrg = {
      ...initialOrg,
      trackingDomainLastCheck: {
        checkedAt: "2026-12-25T10:05:00.000Z",
        cnameTarget: "links.mailquilt.example",
        dnsHost: "cloudflare",
        dnsZoneApex: "acme.example",
        foundTargets: ["links.mailquilt.example"],
        problem: null,
        status: "verified",
      },
      trackingDomainVerifiedAt: "2026-12-25T10:05:00.000Z",
    };

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: { id: "s2", token: "t2" },
          user: {
            email: "ada@example.com",
            id: "ada-user",
            instanceAdmin: false,
            name: "Ada",
          },
        })
      ),
      http.get("*/api/organizations", () => HttpResponse.json([initialOrg])),
      http.post(`*/api/organizations/${ACME.id}/tracking-domain/verify`, () => {
        verifyStarted = true;

        return verifyPending.promise;
      }),
      http.post(
        `*/api/organizations/${ACME.id}/tracking-domain/cloudflare-dns`,
        () =>
          HttpResponse.json({
            actions: [],
            appliedCount: 1,
            mode: "apply",
            organization: verifiedOrg,
            skippedCount: 0,
            zoneName: "acme.example",
          })
      ),
      ...DEFAULT_HANDLERS
    );

    const router = createRouter({
      history: createMemoryHistory(),
      routeTree: createRootRoute({
        component: () => (
          <SignedInApp>
            <TrackingRaceHarness />
          </SignedInApp>
        ),
      }),
    });

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );
    act(() => authClient.$store.notify("$sessionSignal"));

    await screen.findByText("Status: unchecked");
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    await vi.waitUntil(() => verifyStarted);
    fireEvent.click(
      screen.getByRole("button", { name: "Apply Cloudflare DNS" })
    );
    await screen.findByText("Status: verified");

    verifyPending.resolve(HttpResponse.json(unverifiedOrg));
    await screen.findByText("Verify: success");

    expect(screen.getByText("Status: verified")).toBeDefined();
  });

  it("preserves concurrent name and postalAddress updates when verifyTrackingDomain completes", async () => {
    let verifyStarted = false;
    const verifyPending = Promise.withResolvers<Response>();

    const initialOrg = {
      ...ACME,
      name: "Acme",
      postalAddress: "1 Old Street",
      trackingDomain: "track.acme.example",
      trackingDomainLastCheck: null,
      trackingDomainVerifiedAt: null,
    };

    const renamedOrg = {
      ...initialOrg,
      name: "Acme Renamed",
    };

    const updatedAddressOrg = {
      ...renamedOrg,
      postalAddress: "99 New Street",
    };

    const verifiedStaleOrg = {
      ...initialOrg,
      trackingDomainLastCheck: {
        checkedAt: "2026-12-25T10:05:00.000Z",
        cnameTarget: "links.mailquilt.example",
        dnsHost: "cloudflare",
        dnsZoneApex: "acme.example",
        foundTargets: ["links.mailquilt.example"],
        problem: null,
        status: "verified",
      },
      trackingDomainVerifiedAt: "2026-12-25T10:05:00.000Z",
    };

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: { id: "s2", token: "t2" },
          user: {
            email: "ada@example.com",
            id: "ada-user",
            instanceAdmin: false,
            name: "Ada",
          },
        })
      ),
      http.get("*/api/organizations", () => HttpResponse.json([initialOrg])),
      http.post(`*/api/organizations/${ACME.id}/tracking-domain/verify`, () => {
        verifyStarted = true;

        return verifyPending.promise;
      }),
      http.put(`*/api/organizations/${ACME.id}/name`, () =>
        HttpResponse.json(renamedOrg)
      ),
      http.put(`*/api/organizations/${ACME.id}/postal-address`, () =>
        HttpResponse.json(updatedAddressOrg)
      ),
      ...DEFAULT_HANDLERS
    );

    const router = createRouter({
      history: createMemoryHistory(),
      routeTree: createRootRoute({
        component: () => (
          <SignedInApp>
            <TrackingRaceHarness />
          </SignedInApp>
        ),
      }),
    });

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );
    act(() => authClient.$store.notify("$sessionSignal"));

    await screen.findByText("Name: Acme");
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    await vi.waitUntil(() => verifyStarted);
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    await screen.findByText("Name: Acme Renamed");
    fireEvent.click(screen.getByRole("button", { name: "Update address" }));
    await screen.findByText("Address: 99 New Street");

    verifyPending.resolve(HttpResponse.json(verifiedStaleOrg));
    await screen.findByText("Status: verified");

    expect(screen.getByText("Name: Acme Renamed")).toBeDefined();
    expect(screen.getByText("Address: 99 New Street")).toBeDefined();
  });

  it("ignores verifyTrackingDomain responses older than the cached trackingDomainLastCheck", async () => {
    const verifyPending = Promise.withResolvers<Response>();

    const newerVerifiedOrg = {
      ...ACME,
      trackingDomain: "track.acme.example",
      trackingDomainLastCheck: {
        checkedAt: "2026-12-25T10:10:00.000Z",
        cnameTarget: "links.mailquilt.example",
        dnsHost: "cloudflare",
        dnsZoneApex: "acme.example",
        foundTargets: ["links.mailquilt.example"],
        problem: null,
        status: "verified",
      },
      trackingDomainVerifiedAt: "2026-12-25T10:10:00.000Z",
    };

    const olderUnverifiedOrg = {
      ...ACME,
      trackingDomain: "track.acme.example",
      trackingDomainLastCheck: {
        checkedAt: "2026-12-25T10:00:00.000Z",
        cnameTarget: "links.mailquilt.example",
        dnsHost: "cloudflare",
        dnsZoneApex: "acme.example",
        foundTargets: [],
        problem: "missing",
        status: "unverified",
      },
      trackingDomainVerifiedAt: null,
    };

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: { id: "s2", token: "t2" },
          user: {
            email: "ada@example.com",
            id: "ada-user",
            instanceAdmin: false,
            name: "Ada",
          },
        })
      ),
      http.get("*/api/organizations", () =>
        HttpResponse.json([newerVerifiedOrg])
      ),
      http.post(
        `*/api/organizations/${ACME.id}/tracking-domain/verify`,
        () => verifyPending.promise
      ),
      ...DEFAULT_HANDLERS
    );

    const router = createRouter({
      history: createMemoryHistory(),
      routeTree: createRootRoute({
        component: () => (
          <SignedInApp>
            <TrackingRaceHarness />
          </SignedInApp>
        ),
      }),
    });

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );
    act(() => authClient.$store.notify("$sessionSignal"));

    await screen.findByText("Status: verified");
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));

    verifyPending.resolve(HttpResponse.json(olderUnverifiedOrg));
    await screen.findByText("Verify: success");

    expect(screen.getByText("Status: verified")).toBeDefined();
  });
});
