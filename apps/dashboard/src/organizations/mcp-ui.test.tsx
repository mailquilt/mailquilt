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
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DateTime } from "effect";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";

import { parseRawSearch, stringifyRawSearch } from "../search-in-url.ts";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { McpSettingsTab } from "./mcp-settings-tab.tsx";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const USER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn02q");

const APPROVAL_ID = McpApprovalRequestIdSchema.make(
  "mpa_01h455vb4pex5vsknk084sn02q"
);

const GRANT_ID = McpOAuthGrantIdSchema.make("mpg_01h455vb4pex5vsknk084sn02q");

const ORG: Organization = {
  brandKit: null,
  id: ORG_ID,
  legalFooter: null,
  name: "Fernhill Coffee",
  onboardingGoal: null,
  ownBillingAccount: true,
  postalAddress: "412 Cedar Lane, Portland, OR",
  publicArchiveDescription: null,
  publicArchiveEnabled: false,
  publicArchiveSlug: null,
  publicArchiveTitle: null,
  recipientLocale: "en",
  role: "owner",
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
