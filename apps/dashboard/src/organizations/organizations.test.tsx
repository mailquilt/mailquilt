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
import { beforeEach, describe, expect, it, vi } from "vitest";

import { authClient } from "../auth/auth-client.ts";
import { ADA_SESSION, emptyOrgEndpoints } from "../layout/app.fixture.ts";
import { SignedInApp } from "../layout/signed-in-app.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import {
  useCreateOrganization,
  useDeleteOrganization,
  useOrganizations,
  usePublishTrackingDomainCloudflareDns,
  useUpdateBrandKit,
  useUpdateOrganizationName,
  useUpdatePostalAddress,
  useUpdateTrackingDomain,
  useVerifyTrackingDomain,
} from "./organizations.tsx";
import { ACME, BOLT, organizationsHandler } from "./test-organizations.tsx";

const DEFAULT_HANDLERS = emptyOrgEndpoints();

const ADA_ID = "ada-user";

const ADA_STORED_SESSION = {
  ...ADA_SESSION,
  session: { ...ADA_SESSION.session, id: "s2", userId: ADA_ID },
  user: { ...ADA_SESSION.user, id: ADA_ID },
};

const ACME_ID = Schema.decodeUnknownSync(OrganizationIdSchema)(ACME.id);

const trackingCheck = (
  status: "unverified" | "verified",
  checkedAt = "2026-12-25T10:05:00.000Z"
) => ({
  checkedAt,
  cnameTarget: "links.mailquilt.example",
  dnsHost: "cloudflare",
  dnsZoneApex: "acme.example",
  foundTargets: status === "verified" ? ["links.mailquilt.example"] : [],
  problem: status === "verified" ? null : "missing",
  status,
});

const renderSignedIn = (
  ui: React.ReactNode,
  queryClient = createTestQueryClient()
) => {
  const router = createRouter({
    history: createMemoryHistory(),
    routeTree: createRootRoute({
      component: () => <SignedInApp>{ui}</SignedInApp>,
    }),
  });

  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
  act(() => authClient.$store.notify("$sessionSignal"));
};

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
    server.use(
      ...DEFAULT_HANDLERS,
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json(ADA_STORED_SESSION)
      )
    );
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
      http.get("*/api/auth/get-session", () => HttpResponse.json(ADA_SESSION)),
      organizationsHandler([ACME, BOLT]),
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
      )
    );

    renderSignedIn(<BillingInvalidationHarness />, queryClient);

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
    const stored = JSON.stringify({
      organizationId: BOLT.id,
      userId: "other-user",
    });

    localStorage.setItem("mailquilt.organization", stored);
    sessionStorage.setItem("mailquilt.organization", stored);
    server.use(organizationsHandler([ACME, BOLT]));

    renderSignedIn(<ActiveOrgDisplay />);

    await expect(
      screen.findByText(`Active: ${ACME.name}`)
    ).resolves.toBeDefined();
  });

  it("clears remembered organization when the organizations list becomes empty", async () => {
    const stored = JSON.stringify({
      organizationId: BOLT.id,
      userId: ADA_ID,
    });

    localStorage.setItem("mailquilt.organization", stored);
    sessionStorage.setItem("mailquilt.organization", stored);
    server.use(organizationsHandler([]));

    renderSignedIn(<ActiveOrgDisplay />);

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
      ...orgWithOldDomain,
      trackingDomain: "new.acme.example",
    };

    server.use(
      organizationsHandler([orgWithOldDomain]),
      http.post(
        `*/api/organizations/${ACME.id}/tracking-domain/verify`,
        () => verifyPending.promise
      ),
      http.put(`*/api/organizations/${ACME.id}/tracking-domain`, () =>
        HttpResponse.json(orgWithNewDomain)
      )
    );

    renderSignedIn(<TrackingRaceHarness />);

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
      trackingDomainLastCheck: trackingCheck("unverified"),
      trackingDomainVerifiedAt: null,
    };

    const verifiedOrg = {
      ...initialOrg,
      trackingDomainLastCheck: trackingCheck("verified"),
      trackingDomainVerifiedAt: "2026-12-25T10:05:00.000Z",
    };

    server.use(
      organizationsHandler([initialOrg]),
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
      )
    );

    renderSignedIn(<TrackingRaceHarness />);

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

    const renamedOrg = { ...initialOrg, name: "Acme Renamed" };
    const updatedAddressOrg = { ...renamedOrg, postalAddress: "99 New Street" };

    const verifiedStaleOrg = {
      ...initialOrg,
      trackingDomainLastCheck: trackingCheck("verified"),
      trackingDomainVerifiedAt: "2026-12-25T10:05:00.000Z",
    };

    server.use(
      organizationsHandler([initialOrg]),
      http.post(`*/api/organizations/${ACME.id}/tracking-domain/verify`, () => {
        verifyStarted = true;

        return verifyPending.promise;
      }),
      http.put(`*/api/organizations/${ACME.id}/name`, () =>
        HttpResponse.json(renamedOrg)
      ),
      http.put(`*/api/organizations/${ACME.id}/postal-address`, () =>
        HttpResponse.json(updatedAddressOrg)
      )
    );

    renderSignedIn(<TrackingRaceHarness />);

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
      trackingDomainLastCheck: trackingCheck(
        "verified",
        "2026-12-25T10:10:00.000Z"
      ),
      trackingDomainVerifiedAt: "2026-12-25T10:10:00.000Z",
    };

    const olderUnverifiedOrg = {
      ...ACME,
      trackingDomain: "track.acme.example",
      trackingDomainLastCheck: trackingCheck(
        "unverified",
        "2026-12-25T10:00:00.000Z"
      ),
      trackingDomainVerifiedAt: null,
    };

    server.use(
      organizationsHandler([newerVerifiedOrg]),
      http.post(
        `*/api/organizations/${ACME.id}/tracking-domain/verify`,
        () => verifyPending.promise
      )
    );

    renderSignedIn(<TrackingRaceHarness />);

    await screen.findByText("Status: verified");
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));

    verifyPending.resolve(HttpResponse.json(olderUnverifiedOrg));
    await screen.findByText("Verify: success");

    expect(screen.getByText("Status: verified")).toBeDefined();
  });

  it("invalidates campaign preview queries after renaming the organization or updating its brand kit", async () => {
    const queryClient = createTestQueryClient();

    const previewKey = [
      "organizations",
      ACME_ID,
      "campaigns",
      "one",
      "cmp_1",
      "preview",
    ] as const;

    const PreviewHarness = () => {
      const rename = useUpdateOrganizationName(ACME_ID);
      const saveBrand = useUpdateBrandKit(ACME_ID);

      return (
        <div>
          <button onClick={() => rename.mutate("Acme Updated")} type="button">
            Rename org
          </button>
          <button onClick={() => saveBrand.mutate(null)} type="button">
            Reset brand
          </button>
          <span>
            {rename.isSuccess ? "renamed" : ""}
            {saveBrand.isSuccess ? "branded" : ""}
          </span>
        </div>
      );
    };

    server.use(
      organizationsHandler([ACME]),
      http.put(`*/api/organizations/${ACME.id}/name`, () =>
        HttpResponse.json({ ...ACME, name: "Acme Updated" })
      ),
      http.patch(`*/api/organizations/${ACME.id}/brand-kit`, () =>
        HttpResponse.json({ ...ACME, brandKit: null })
      )
    );

    queryClient.setQueryData(previewKey, { html: "<p>cached</p>" });
    renderSignedIn(<PreviewHarness />, queryClient);

    fireEvent.click(await screen.findByRole("button", { name: "Rename org" }));
    await screen.findByText(/renamed/u);

    expect(queryClient.getQueryState(previewKey)?.isInvalidated).toBeTruthy();

    queryClient.setQueryData(previewKey, { html: "<p>cached 2</p>" });
    fireEvent.click(screen.getByRole("button", { name: "Reset brand" }));
    await screen.findByText(/branded/u);

    expect(queryClient.getQueryState(previewKey)?.isInvalidated).toBeTruthy();
  });
});
