import { http, HttpResponse } from "msw";

import { authClient } from "../auth/auth-client.ts";

/** Default self-hosted `InstanceStatus` JSON payload for dashboard tests. */
export const makeInstanceStatus = (
  overrides: Partial<{
    readonly domainConnectEnabled: boolean;
    readonly hosted: boolean;
    readonly imageUploadsEnabled: boolean;
    readonly magicLinkEnabled: boolean;
    readonly publicPagesOrigin: string | null;
    readonly setUp: boolean;
    readonly signUp: "closed" | "invite-only" | "open";
    readonly socialProviders: {
      readonly github: boolean;
      readonly google: boolean;
    };
    readonly telemetryEnvDisabled: boolean;
    readonly trackingCnameTarget: string | null;
    readonly turnstileSiteKey: string | null;
  }> = {}
) => ({
  domainConnectEnabled: false,
  hosted: false,
  imageUploadsEnabled: false,
  magicLinkEnabled: false,
  publicPagesOrigin: null,
  setUp: true,
  signUp: "invite-only" as const,
  socialProviders: { github: false, google: false },
  telemetryEnvDisabled: false,
  securityLogRetentionDays: 365,
  trackingCnameTarget: null,
  authCaptchaProvider: "none",
  hcaptchaSiteKey: null,
  turnstileSiteKey: null,
  ...overrides,
});

/** MSW handler for `GET /api/instance` with optional overrides. */
export const instanceStatusHandler = (
  overrides?: Parameters<typeof makeInstanceStatus>[0]
) =>
  http.get("*/api/instance", () =>
    HttpResponse.json(makeInstanceStatus(overrides))
  );

/** MSW handler for `GET /api/instance/update` with optional overrides. */
export const instanceUpdateHandler = (
  overrides?: Partial<{
    readonly currentVersion: string | null;
    readonly latestVersion: string | null;
    readonly releaseUrl: string | null;
    readonly updateAvailable: boolean;
  }>
) =>
  http.get("*/api/instance/update", () =>
    HttpResponse.json({
      currentVersion: "0.9.0",
      latestVersion: null,
      releaseUrl: null,
      updateAvailable: false,
      ...overrides,
    })
  );

/** Zeroed sidebar counts payload for dashboard shell tests. */
export const EMPTY_SIDEBAR_COUNTS = {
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
} as const;

/** Default signed-in session for Ada. */
export const ADA_SESSION = {
  session: { expiresAt: "2026-12-01T00:00:00.000Z", id: "s1", userId: "u1" },
  user: {
    email: "ada@example.com",
    emailVerified: true,
    id: "u1",
    instanceAdmin: false,
    name: "Ada",
  },
};

/** Default signed-in session for Grace (second account for isolation tests). */
export const GRACE_SESSION = {
  session: { expiresAt: "2026-12-01T00:00:00.000Z", id: "s2", userId: "u2" },
  user: {
    email: "grace@example.com",
    emailVerified: true,
    id: "u2",
    instanceAdmin: false,
    name: "Grace",
  },
};

/** Empty organization-scoped MSW handlers shared by shell and signed-in app tests. */
export const emptyOrgEndpoints = (
  instanceOverrides?: Parameters<typeof makeInstanceStatus>[0]
) => [
  instanceStatusHandler(instanceOverrides),
  http.get("*/api/invitations/pending", () => HttpResponse.json([])),
  http.get("*/api/organizations/:organizationId/sidebar-counts", () =>
    HttpResponse.json(EMPTY_SIDEBAR_COUNTS)
  ),
  http.get("*/api/organizations/:organizationId/automations", () =>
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
  http.get("*/api/organizations/:organizationId/templates", () =>
    HttpResponse.json({
      next: null,
      previous: null,
      start: 0,
      templates: [],
      total: 0,
    })
  ),
  http.get("*/api/organizations/:organizationId/provider-connections", () =>
    HttpResponse.json([])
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
];

/** Resets Better Auth's nanostore session atom back to its initial pending state. */
export const resetSessionAtom = () => {
  const sessionAtom = authClient.$store.atoms.session;

  if (!sessionAtom) {
    throw new Error("Expected Better Auth session atom to exist");
  }

  const current = sessionAtom.get();

  sessionAtom.set({
    ...current,
    data: null,
    error: null,
    isPending: true,
    isRefetching: false,
  });
};
