import { ToastProvider } from "@cloudflare/kumo";
import {
  McpApprovalRequestIdSchema,
  McpOAuthGrantIdSchema,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
import type {
  McpApprovalRequest,
  McpOAuthAuthorizePreview,
  McpOAuthGrant,
  Organization,
} from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { DateTime } from "effect";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";

import { authClient } from "../auth/auth-client.ts";
import { parseRawSearch, stringifyRawSearch } from "../search-in-url.ts";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { useApproveMcpApproval } from "./mcp-api.ts";
import { McpOAuthAuthorizePage } from "./mcp-oauth-authorize-page.tsx";
import { McpSettingsTab } from "./mcp-settings-tab.tsx";
import { organizationsQueryKey } from "./organizations.tsx";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const USER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn02q");

const APPROVAL_ID = McpApprovalRequestIdSchema.make(
  "mpa_01h455vb4pex5vsknk084sn02q"
);

const GRANT_ID = McpOAuthGrantIdSchema.make("mpg_01h455vb4pex5vsknk084sn02q");

const ORG: Organization = {
  brandKit: null,
  id: ORG_ID,
  grievanceOfficerContact: null,
  legalFooter: null,
  privacyNoticeUrl: null,
  name: "Fernhill Coffee",
  onboardingGoal: null,
  ownBillingAccount: true,
  requireTwoFactor: false,
  trackingPrivacyProfile: "standard",
  postalAddress: "412 Cedar Lane, Portland, OR",
  preferenceCenterShowBrandLogo: false,
  preferenceCenterShowFrequency: true,
  publicArchiveDescription: null,
  publicArchiveEnabled: false,
  publicArchiveSlug: null,
  publicArchiveTitle: null,
  publicPagesDomain: null,
  publicPagesDomainLastCheck: null,
  publicPagesDomainVerifiedAt: null,
  recipientLocale: "en",
  role: "owner",
  snoozePresetsDays: [7, 30, 60],
  suspendedAt: null,
  suspendedReason: null,
  trackingDomain: null,
  trackingDomainLastCheck: null,
  trackingDomainVerifiedAt: null,
  transactionalBodyRetentionDays: 30,
};

const SAMPLE_APPROVAL: McpApprovalRequest = {
  actionType: "campaign_start",
  clientId: "https://claude.ai/oauth/mcp.json",
  clientName: "Claude Desktop",
  createdAt: DateTime.makeUnsafe("2026-04-01T12:00:00.000Z"),
  decidedAt: null,
  decidedByUserId: null,
  decisionNote: null,
  expiresAt: DateTime.makeUnsafe("2026-04-02T12:00:00.000Z"),
  id: APPROVAL_ID,
  payload: {
    campaignName: "Spring Espresso Release",
    fromEmail: "roastery@fernhillcoffee.com",
    kind: "campaign_start",
    preflightSummary: "Ready: 1,240 recipients, DKIM and DMARC verified.",
    recipientCount: 1240,
    snapshotDigest:
      "0000000000000000000000000000000000000000000000000000000000000000",
    subject: "Spring Espresso Release",
  },
  requestedByUserId: USER_ID,
  status: "pending",
  targetId: "cmp_01h455vb4pex5vsknk084sn02q",
};

const SAMPLE_GRANT: McpOAuthGrant = {
  accessTokenExpiresAt: DateTime.makeUnsafe("2026-04-01T13:00:00.000Z"),
  clientHost: "claude.ai",
  clientId: "https://claude.ai/oauth/mcp.json",
  clientName: "Claude Desktop",
  createdAt: DateTime.makeUnsafe("2026-03-28T10:00:00.000Z"),
  id: GRANT_ID,
  lastUsedAt: DateTime.makeUnsafe("2026-04-01T12:00:00.000Z"),
  refreshTokenExpiresAt: DateTime.makeUnsafe("2026-05-01T00:00:00.000Z"),
  revokedAt: null,
  scopes: ["mcp:read", "mcp:write"],
  userEmail: "owner@fernhillcoffee.com",
  userId: USER_ID,
};

const renderMcpSettings = () => {
  const queryClient = createTestQueryClient();

  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <McpSettingsTab
          highlightedApprovalId={APPROVAL_ID}
          organization={ORG}
        />
      </ToastProvider>
    </QueryClientProvider>
  );
};

describe(McpSettingsTab, () => {
  it("renders pending human approvals and connected MCP clients, approves via dialog, and keeps focus off document.body when the row unmounts", async () => {
    const approveCalls: unknown[] = [];
    let approved = false;

    server.use(
      http.get(`*/api/organizations/${ORG_ID}/mcp/approvals`, () =>
        HttpResponse.json([
          approved
            ? {
                ...SAMPLE_APPROVAL,
                createdAt: "2026-04-01T12:00:00.000Z",
                decidedAt: "2026-04-01T12:05:00.000Z",
                decidedByUserId: USER_ID,
                decisionNote: "Looks good",
                expiresAt: "2026-04-02T12:00:00.000Z",
                status: "approved",
              }
            : {
                ...SAMPLE_APPROVAL,
                createdAt: "2026-04-01T12:00:00.000Z",
                expiresAt: "2026-04-02T12:00:00.000Z",
              },
        ])
      ),
      http.get(`*/api/organizations/${ORG_ID}/mcp/grants`, () =>
        HttpResponse.json([
          {
            ...SAMPLE_GRANT,
            accessTokenExpiresAt: "2026-04-01T13:00:00.000Z",
            createdAt: "2026-03-28T10:00:00.000Z",
            lastUsedAt: "2026-04-01T12:00:00.000Z",
            refreshTokenExpiresAt: "2026-05-01T00:00:00.000Z",
          },
        ])
      ),
      http.post(
        `*/api/organizations/${ORG_ID}/mcp/approvals/${APPROVAL_ID}/approve`,
        async ({ request }) => {
          approveCalls.push(await request.json());
          approved = true;

          return HttpResponse.json({
            ...SAMPLE_APPROVAL,
            createdAt: "2026-04-01T12:00:00.000Z",
            decidedAt: "2026-04-01T12:05:00.000Z",
            decidedByUserId: USER_ID,
            decisionNote: "Looks good",
            expiresAt: "2026-04-02T12:00:00.000Z",
            status: "approved",
          });
        }
      )
    );

    renderMcpSettings();

    await expect(
      screen.findByText("Spring Espresso Release")
    ).resolves.toBeTruthy();

    expect({
      host: screen.getByText("claude.ai").textContent,
      scope: screen.getByText("mcp:write").textContent,
    }).toStrictEqual({
      host: "claude.ai",
      scope: "mcp:write",
    });

    fireEvent.click(screen.getByRole("button", { name: "Approve & execute" }));

    const noteInput = await screen.findByLabelText("Optional audit note");
    fireEvent.change(noteInput, { target: { value: "Looks good" } });

    const buttons = screen.getAllByRole("button", {
      name: "Approve & execute",
    });

    const confirmButton = buttons.at(-1);

    if (confirmButton !== undefined) {
      fireEvent.click(confirmButton);
    }

    await waitFor(() => {
      expect(approveCalls).toHaveLength(1);
    });

    await expect(
      screen.findByText(/No pending approval requests/u)
    ).resolves.toBeTruthy();

    const heading = screen.getByRole("heading", {
      name: "Pending human approvals",
    });

    expect(heading.getAttribute("tabindex")).toBe("-1");
  });

  it("surfaces planVolumeLimitMessage when approving an MCP campaign request hits PlanVolumeLimitReached", async () => {
    server.use(
      http.get(`*/api/organizations/${ORG_ID}/mcp/approvals`, () =>
        HttpResponse.json([
          {
            ...SAMPLE_APPROVAL,
            createdAt: "2026-04-01T12:00:00.000Z",
            expiresAt: "2026-04-02T12:00:00.000Z",
          },
        ])
      ),
      http.get(`*/api/organizations/${ORG_ID}/mcp/grants`, () =>
        HttpResponse.json([])
      ),
      http.post(
        `*/api/organizations/${ORG_ID}/mcp/approvals/${APPROVAL_ID}/approve`,
        () =>
          HttpResponse.json(
            {
              _tag: "PlanVolumeLimitReached",
              allowance: 100_000,
              limit: 100_000,
              plan: "starter",
              scope: "account",
              sentCount: 100_000,
            },
            { status: 409 }
          )
      )
    );

    renderMcpSettings();

    await screen.findByText("Spring Espresso Release");
    fireEvent.click(screen.getByRole("button", { name: "Approve & execute" }));

    const buttons = await screen.findAllByRole("button", {
      name: "Approve & execute",
    });

    const confirmButton = buttons.at(-1);

    if (confirmButton !== undefined) {
      fireEvent.click(confirmButton);
    }

    await screen.findByText(
      /Your monthly send cap has been reached \(100,000 of 100,000 emails sent\)/u
    );
    expect(
      screen.queryByText(/Mailquilt couldn’t complete that action/u)
    ).toBeNull();
  });

  it("shows calm empty states when there are no pending approvals or grants", async () => {
    server.use(
      http.get(`*/api/organizations/${ORG_ID}/mcp/approvals`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ORG_ID}/mcp/grants`, () =>
        HttpResponse.json([])
      )
    );

    renderMcpSettings();

    await expect(
      screen.findByText(/No pending approval requests/u)
    ).resolves.toBeTruthy();
    expect(
      screen.getByText(/No MCP clients have been authorized/u)
    ).toBeTruthy();
  });

  it("keeps loaded settings sections as direct siblings of adjacent sections without an extra wrapper div", async () => {
    server.use(
      http.get(`*/api/organizations/${ORG_ID}/mcp/approvals`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ORG_ID}/mcp/grants`, () =>
        HttpResponse.json([])
      )
    );

    const queryClient = createTestQueryClient();

    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <div data-testid="settings-stack">
            <section aria-label="AI writing assistant" />
            <McpSettingsTab
              highlightedApprovalId={APPROVAL_ID}
              organization={ORG}
            />
          </div>
        </ToastProvider>
      </QueryClientProvider>
    );

    await expect(
      screen.findByText(/No pending approval requests/u)
    ).resolves.toBeTruthy();

    const stack = container.querySelector('[data-testid="settings-stack"]');
    const directSections = stack?.querySelectorAll(":scope > section") ?? [];

    expect(directSections).toHaveLength(3);
  });

  it("blocks non-admin members without requesting approvals or grants", async () => {
    let approvalsCalled = 0;
    let grantsCalled = 0;

    server.use(
      http.get(`*/api/organizations/${ORG_ID}/mcp/approvals`, () => {
        approvalsCalled += 1;

        return HttpResponse.json([]);
      }),
      http.get(`*/api/organizations/${ORG_ID}/mcp/grants`, () => {
        grantsCalled += 1;

        return HttpResponse.json([]);
      })
    );

    const queryClient = createTestQueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <McpSettingsTab organization={{ ...ORG, role: "member" }} />
        </ToastProvider>
      </QueryClientProvider>
    );

    await expect(
      screen.findByText("MCP and agents are restricted")
    ).resolves.toBeDefined();
    expect({ approvalsCalled, grantsCalled }).toStrictEqual({
      approvalsCalled: 0,
      grantsCalled: 0,
    });
  });

  it("renders the restricted state when the API returns InsufficientRole", async () => {
    server.use(
      http.get(`*/api/organizations/${ORG_ID}/mcp/approvals`, () =>
        HttpResponse.json(
          { _tag: "InsufficientRole", required: "admin" },
          { status: 403 }
        )
      ),
      http.get(`*/api/organizations/${ORG_ID}/mcp/grants`, () =>
        HttpResponse.json([])
      )
    );

    renderMcpSettings();

    await expect(
      screen.findByText("MCP and agents are restricted")
    ).resolves.toBeDefined();
  });

  it("keeps loading until both approvals and grants settle instead of flashing an empty state", async () => {
    const grantsGate = Promise.withResolvers<undefined>();

    server.use(
      http.get(`*/api/organizations/${ORG_ID}/mcp/approvals`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ORG_ID}/mcp/grants`, async () => {
        await grantsGate.promise;

        return HttpResponse.json([]);
      })
    );

    renderMcpSettings();

    await expect(
      screen.findByText("Loading MCP access and approvals")
    ).resolves.toBeDefined();

    const loadingRegion = screen.getByRole("region", {
      name: "Pending human approvals",
    });

    expect({
      approvalsEmptyShown:
        screen.queryByText(/No pending approval requests/u) !== null,
      grantsEmptyShown:
        screen.queryByText(/No MCP clients have been authorized/u) !== null,
      loaderInSection:
        within(loadingRegion).queryByText(
          "Loading MCP access and approvals"
        ) !== null,
    }).toStrictEqual({
      approvalsEmptyShown: false,
      grantsEmptyShown: false,
      loaderInSection: true,
    });

    grantsGate.resolve(undefined);

    await expect(
      screen.findByText(/No pending approval requests/u)
    ).resolves.toBeDefined();
    expect(
      screen.getByText(/No MCP clients have been authorized/u)
    ).toBeDefined();
  });
});

const ApproveMcpHarness = ({
  onState,
}: {
  readonly onState: (text: string) => void;
}) => {
  const approve = useApproveMcpApproval(ORG_ID);

  return (
    <button
      onClick={() => {
        approve.mutate(
          { approvalId: APPROVAL_ID },
          {
            onError: () => onState("error"),
            onSuccess: () => onState("success"),
          }
        );
      }}
      type="button"
    >
      Approve
    </button>
  );
};

describe("useApproveMcpApproval cache invalidation", () => {
  it("invalidates campaigns, automations, and sidebar counts on success and billing on PlanVolumeLimitReached", async () => {
    const events: string[] = [];
    let shouldLimitError = false;

    server.use(
      http.post(
        `*/api/organizations/${ORG_ID}/mcp/approvals/${APPROVAL_ID}/approve`,
        () =>
          shouldLimitError
            ? HttpResponse.json(
                {
                  _tag: "PlanVolumeLimitReached",
                  allowance: 10_000,
                  limit: 11_000,
                  plan: "starter",
                  scope: "account",
                  sentCount: 11_000,
                },
                { status: 409 }
              )
            : HttpResponse.json({
                ...SAMPLE_APPROVAL,
                createdAt: "2026-04-01T12:00:00.000Z",
                decidedAt: "2026-04-01T12:05:00.000Z",
                decidedByUserId: USER_ID,
                expiresAt: "2026-04-02T12:00:00.000Z",
                status: "approved",
              })
      )
    );

    const queryClient = createTestQueryClient();

    queryClient.setQueryData(
      ["organizations", ORG_ID, "campaigns", "pages"],
      []
    );
    queryClient.setQueryData(
      ["organizations", ORG_ID, "automations", "list"],
      []
    );
    queryClient.setQueryData(["organizations", ORG_ID, "sidebar-counts"], {});
    queryClient.setQueryData(["organizations", ORG_ID, "billing"], {});

    render(
      <QueryClientProvider client={queryClient}>
        <ApproveMcpHarness onState={(text) => events.push(text)} />
      </QueryClientProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(events).toStrictEqual(["success"]);
    });

    expect({
      automations: queryClient.getQueryState([
        "organizations",
        ORG_ID,
        "automations",
        "list",
      ])?.isInvalidated,
      billing: queryClient.getQueryState(["organizations", ORG_ID, "billing"])
        ?.isInvalidated,
      campaigns: queryClient.getQueryState([
        "organizations",
        ORG_ID,
        "campaigns",
        "pages",
      ])?.isInvalidated,
      sidebar: queryClient.getQueryState([
        "organizations",
        ORG_ID,
        "sidebar-counts",
      ])?.isInvalidated,
    }).toStrictEqual({
      automations: true,
      billing: false,
      campaigns: true,
      sidebar: true,
    });

    shouldLimitError = true;
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(events).toStrictEqual(["success", "error"]);
    });

    expect(
      queryClient.getQueryState(["organizations", ORG_ID, "billing"])
        ?.isInvalidated
    ).toBeTruthy();
  });
});

describe(McpOAuthAuthorizePage, () => {
  const PARAMS = {
    client_id: "https://claude.ai/oauth/mcp.json",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    code_challenge_method: "S256",
    redirect_uri: "https://claude.ai/api/mcp/auth_callback",
    response_type: "code",
    scope: "mcp:read",
    state: "state-1",
  };

  const renderAuthorizePage = (queryClient = createTestQueryClient()) => {
    const root = createRootRoute({
      component: () => (
        <main id="main" tabIndex={-1}>
          <Outlet />
        </main>
      ),
    });

    const router = createRouter({
      history: createMemoryHistory({ initialEntries: ["/oauth/authorize"] }),
      routeTree: root.addChildren([
        createRoute({
          component: () => <McpOAuthAuthorizePage params={PARAMS} />,
          getParentRoute: () => root,
          path: "/oauth/authorize",
        }),
        createRoute({
          component: () => <p>Sign-in page</p>,
          getParentRoute: () => root,
          path: "/sign-in",
        }),
      ]),
    });

    return render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </QueryClientProvider>
    );
  };

  it("renders a retryable PageLoadFailed screen when session loading fails instead of redirecting to /sign-in", async () => {
    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      )
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderAuthorizePage();

    await expect(
      screen.findByText("Mailquilt couldn’t check your session")
    ).resolves.toBeDefined();
    expect(screen.queryByText("Sign-in page")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
  });

  it("keys organizations by the signed-in user id and shows inline loading inside AuthLayout", async () => {
    const previewGate = Promise.withResolvers<undefined>();

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: { id: "s1", userId: USER_ID },
          user: {
            email: "owner@fernhillcoffee.com",
            id: USER_ID,
            instanceAdmin: false,
            name: "Owner",
          },
        })
      ),
      http.get("*/api/organizations", () => HttpResponse.json([ORG])),
      http.get("*/api/oauth/authorize/preview", async () => {
        await previewGate.promise;

        return HttpResponse.json({
          clientHost: "claude.ai",
          clientId: "https://claude.ai/oauth/mcp.json",
          clientName: "Claude Desktop",
          clientUri: "https://claude.ai",
          redirectUri: "https://claude.ai/api/mcp/auth_callback",
          scopes: ["mcp:read"],
          state: "state-1",
        });
      })
    );

    const queryClient = createTestQueryClient();

    await authClient.$store.atoms.session?.get().refetch();
    renderAuthorizePage(queryClient);

    await expect(
      screen.findByRole("heading", { name: "Authorize MCP client" })
    ).resolves.toBeDefined();
    expect(screen.getByRole("status", { name: "Loading" })).toBeDefined();

    await waitFor(() => {
      expect(
        queryClient.getQueryData(organizationsQueryKey(USER_ID))
      ).toHaveLength(1);
    });

    previewGate.resolve(undefined);

    await expect(
      screen.findByRole("heading", { name: "Authorize Claude Desktop" })
    ).resolves.toBeDefined();
  });
});

describe("McpOAuthAuthorizePreview type parity", () => {
  it("shapes verified preview metadata cleanly", () => {
    const onRedirect = vi.fn<(url: string) => void>();

    const preview: McpOAuthAuthorizePreview = {
      clientHost: "claude.ai",
      clientId: "https://claude.ai/oauth/mcp.json",
      clientName: "Claude Desktop",
      clientUri: "https://claude.ai",
      redirectUri: "https://claude.ai/api/mcp/auth_callback",
      scopes: ["mcp:read"],
      state: "state-1",
    };

    expect(preview.scopes).toStrictEqual(["mcp:read"]);
    expect(onRedirect).not.toHaveBeenCalled();
  });

  it.each([
    "123456",
    "true",
    "false",
    "null",
    '{"csrf":1}',
    "12345678901234567890",
  ])(
    "preserves OAuth state %s verbatim through raw URL search serialization",
    (rawState) => {
      const query = stringifyRawSearch({
        client_id: "https://client.example/oauth.json",
        state: rawState,
      });

      const parsed = parseRawSearch(query);

      expect(parsed.state).toBe(rawState);
      expect(parsed.client_id).toBe("https://client.example/oauth.json");
    }
  );
});
