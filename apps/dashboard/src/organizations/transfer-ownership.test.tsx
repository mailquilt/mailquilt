import { LinkProvider, Toasty } from "@cloudflare/kumo";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useLocation,
} from "@tanstack/react-router";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { authClient } from "../auth/auth-client.ts";
import { RouterLink } from "../layout/router-link.tsx";
import { SignedOutOnly } from "../layout/session-gates.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { AcceptTransferPage } from "./accept-transfer-page.tsx";
import { OrganizationSettingsPage } from "./organization-settings-page.tsx";
import { useOrganizations } from "./organizations.tsx";
import {
  clearPendingTransferToken,
  readPendingTransferToken,
} from "./pending-transfer-token.ts";
import { BOLT, renderWithOrganizations } from "./test-organizations.tsx";

const BILLING_ACCOUNT = {
  betaMonthlyLimit: null,
  billingInterval: "monthly",
  createdAt: "2026-12-01T00:00:00.000Z",
  deleteAfter: null,
  extraBurstBlocks: 0,
  extraOrganizations: 0,
  extraVolumeBlocks: 0,
  firstSendAt: null,
  graceEndsAt: null,
  hasProviderCustomer: true,
  hasProviderSubscription: true,
  highVolumeVerificationRequestedAt: null,
  highVolumeVerifiedAt: null,
  id: "bac_01h455vb4pex5vsknk084sn02q",
  isBillingAccountOwner: true,
  monthlySendLimit: 5_000_000,
  organizationCount: 2,
  organizationLimit: 5,
  organizationReadOnly: false,
  ownerUserId: "usr_owner",
  perOrganizationMonthlySendLimit: null,
  plan: "agency",
  provider: "creem",
  readOnlySince: null,
  status: "active",
  trialEndsAt: null,
  trialExtendedAt: null,
  updatedAt: "2026-12-01T00:00:00.000Z",
} as const;

const PENDING_TRANSFER = {
  createdAt: "2026-12-30T10:00:00.000Z",
  expiresAt: "2027-01-06T10:00:00.000Z",
  id: "otr_01h455vb4pex5vsknk084sn02q",
  initiatorStaysAsAdmin: true,
  organizationId: BOLT.id,
  sourceBillingAccountId: "bac_01h455vb4pex5vsknk084sn02q",
  status: "pending",
  targetBillingAccountId: "bac_01h455vb4pex5vsknk084sn02r",
  targetOwnerEmail: "clara@northboundroasters.com",
} as const;

const TRANSFER_PREVIEW = {
  blockedReason: null,
  expiresAt: "2027-01-06T10:00:00.000Z",
  initiatorEmail: "maya@harboragency.co",
  initiatorName: "Maya Lin",
  initiatorStaysAsAdmin: true,
  organizationId: BOLT.id,
  organizationName: "Northbound Roasters",
  sourceBillingAccountName: "Harbor Digital Agency",
  targetBillingAccountName: "Northbound Coffee Co.",
  targetOrganizationCount: 2,
  targetOrganizationLimit: 5,
  targetPlan: "agency",
  targetStatus: "active",
  transferId: "otr_01h455vb4pex5vsknk084sn02q",
} as const;

const SettingsPageStandIn = ({ hosted }: { readonly hosted: boolean }) => {
  const { active } = useOrganizations();

  return active === null ? null : (
    <OrganizationSettingsPage hosted={hosted} organization={active} />
  );
};

const SignInStandIn = () => {
  const { href } = useLocation();

  return (
    <SignedOutOnly redirectTo="/">
      <div>Sign in landed: {href}</div>
    </SignedOutOnly>
  );
};

const renderAcceptTransfer = (token: string | undefined) => {
  const queryClient = createTestQueryClient();
  const root = createRootRoute({ component: Outlet });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ["/transfers/accept"] }),
    routeTree: root.addChildren([
      createRoute({
        component: () => <AcceptTransferPage token={token} />,
        getParentRoute: () => root,
        path: "/transfers/accept",
      }),
      createRoute({
        component: () => <div>Home landed</div>,
        getParentRoute: () => root,
        path: "/",
      }),
      createRoute({
        component: () => <div>Billing landed</div>,
        getParentRoute: () => root,
        path: "/billing",
      }),
      createRoute({
        component: SignInStandIn,
        getParentRoute: () => root,
        path: "/sign-in",
      }),
    ]),
  });

  render(
    <QueryClientProvider client={queryClient}>
      <LinkProvider component={RouterLink}>
        <Toasty>
          <RouterProvider router={router} />
        </Toasty>
      </LinkProvider>
    </QueryClientProvider>
  );
};

describe("Transfer ownership in Organization Settings", () => {
  it("hides Transfer ownership on self-hosted installs and for non-billing-account owners", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT]))
    );

    renderWithOrganizations(<SettingsPageStandIn hosted={false} />);

    await screen.findByRole("region", { name: "Delete organization" });
    expect(
      screen.queryByRole("region", { name: "Transfer ownership" })
    ).toBeNull();
    cleanup();

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...BOLT, ownBillingAccount: false }])
      )
    );

    renderWithOrganizations(<SettingsPageStandIn hosted />);
    await screen.findByRole("region", { name: "Delete organization" });
    expect(
      screen.queryByRole("region", { name: "Transfer ownership" })
    ).toBeNull();
  });

  it("submits a transfer request, handles non-enumerating refusal inline, and supports pending cancellation", async () => {
    let pending: typeof PENDING_TRANSFER | null = null;
    let shouldReject = true;
    const submittedPayloads: unknown[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/billing`, () =>
        HttpResponse.json({
          billingAccount: BILLING_ACCOUNT,
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      ),
      http.get(`*/api/organizations/${BOLT.id}/ownership-transfer`, () =>
        HttpResponse.json(pending)
      ),
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: true,
          recentSignIn: true,
          twoFactorEnabled: false,
        })
      ),
      http.post(
        `*/api/organizations/${BOLT.id}/ownership-transfer`,
        async ({ request }) => {
          submittedPayloads.push(await request.json());

          if (shouldReject) {
            return HttpResponse.json(
              { _tag: "OrganizationTransferNotEligible" },
              { status: 422 }
            );
          }

          pending = PENDING_TRANSFER;

          return HttpResponse.json(PENDING_TRANSFER, { status: 201 });
        }
      ),
      http.delete(
        `*/api/organizations/${BOLT.id}/ownership-transfer/${PENDING_TRANSFER.id}`,
        () => {
          pending = null;

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    renderWithOrganizations(<SettingsPageStandIn hosted />);

    const section = await screen.findByRole("region", {
      name: "Transfer ownership",
    });

    fireEvent.click(
      await within(section).findByRole("button", { name: "Transfer ownership" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Transfer organization ownership",
    });

    const emailInput = within(dialog).getByLabelText(
      /Receiving billing account owner email/u
    );

    fireEvent.change(emailInput, {
      target: { value: "clara@northboundroasters.com" },
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Send transfer request" })
    );

    await screen.findByText(
      /This billing account can’t accept another organization right now/u
    );

    shouldReject = false;

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Send transfer request" })
    );

    await screen.findByText("Ownership transfer pending");
    expect(submittedPayloads).toHaveLength(2);

    fireEvent.click(
      within(section).getByRole("button", { name: "Cancel transfer" })
    );

    const confirmDialog = await screen.findByRole("alertdialog", {
      name: "Cancel ownership transfer?",
    });

    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "Cancel transfer" })
    );

    await screen.findByText("Cancelled ownership transfer");
  });

  it("shows a retryable load error instead of flashing Transfer ownership when pending lookup fails", async () => {
    let shouldFail = true;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/billing`, () =>
        HttpResponse.json({
          billingAccount: BILLING_ACCOUNT,
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      ),
      http.get(`*/api/organizations/${BOLT.id}/ownership-transfer`, () =>
        shouldFail
          ? HttpResponse.json({ message: "Temporary failure" }, { status: 500 })
          : HttpResponse.json(null)
      )
    );

    renderWithOrganizations(<SettingsPageStandIn hosted />);

    const section = await screen.findByRole("region", {
      name: "Transfer ownership",
    });

    await within(section).findByText("Ownership transfer status didn’t load");
    expect(
      within(section).queryByRole("button", { name: "Transfer ownership" })
    ).toBeNull();

    shouldFail = false;
    fireEvent.click(within(section).getByRole("button", { name: "Try again" }));

    await within(section).findByRole("button", { name: "Transfer ownership" });
  });
});

describe("Accept organization transfer page", () => {
  it("shows Transfer link not found with signed-in email when a signed-in user visits without a token", async () => {
    clearPendingTransferToken();

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: { createdAt: "2026-12-30T10:00:00.000Z" },
          user: {
            email: "clara@northboundroasters.com",
            id: "usr_clara",
            instanceAdmin: false,
            name: "Clara Chen",
          },
        })
      )
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderAcceptTransfer(undefined);

    await screen.findByRole("heading", { name: "Transfer link not found" });
    expect(
      screen.getByText(
        (_content, element) =>
          element?.tagName === "P" &&
          element.textContent === "Signed in as clara@northboundroasters.com"
      )
    ).toBeDefined();
    expect(screen.getByRole("link", { name: "Go to Mailquilt" })).toBeDefined();
  });

  it("redirects signed-out visitors to sign-in while preserving the token in sessionStorage", async () => {
    clearPendingTransferToken();

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(null))
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderAcceptTransfer("1.tok.sig");

    await screen.findByText(
      "Sign in landed: /sign-in?next=%2Ftransfers%2Faccept"
    );
    expect(readPendingTransferToken()).toBe("1.tok.sig");
    clearPendingTransferToken();
  });

  it("shows eligible preview and completes acceptance to Home", async () => {
    const acceptedTokens: string[] = [];

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: { createdAt: "2026-12-30T10:00:00.000Z" },
          user: {
            email: "clara@northboundroasters.com",
            id: "usr_clara",
            instanceAdmin: false,
            name: "Clara Chen",
          },
        })
      ),
      http.get("*/api/transfers/preview", () =>
        HttpResponse.json(TRANSFER_PREVIEW)
      ),
      http.post("*/api/transfers/accept", async ({ request }) => {
        const body = Schema.decodeUnknownSync(
          Schema.Struct({ token: Schema.String })
        )(await request.json());

        acceptedTokens.push(body.token);

        return HttpResponse.json({
          ...BOLT,
          name: "Northbound Roasters",
          ownBillingAccount: true,
          requireTwoFactor: false,
          trackingPrivacyProfile: "standard",
          role: "owner",
        });
      })
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderAcceptTransfer("1.valid.sig");

    await screen.findByRole("heading", {
      name: "Accept organization transfer",
    });
    expect(screen.getByText("Northbound Roasters")).toBeDefined();
    expect(screen.getByText("From Harbor Digital Agency")).toBeDefined();
    expect(screen.getByText(/3 of 5 after transfer/u)).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Accept organization transfer" })
    );

    await screen.findByText("Home landed");
    expect(acceptedTokens).toStrictEqual(["1.valid.sig"]);
  });

  it("shows organization limit blocked state with Upgrade plan CTA and expired state cleanly", async () => {
    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: { createdAt: "2026-12-30T10:00:00.000Z" },
          user: {
            email: "clara@northboundroasters.com",
            id: "usr_clara",
            instanceAdmin: false,
            name: "Clara Chen",
          },
        })
      ),
      http.get("*/api/transfers/preview", () =>
        HttpResponse.json({
          ...TRANSFER_PREVIEW,
          blockedReason: "organization_limit_reached",
          targetOrganizationCount: 1,
          targetOrganizationLimit: 1,
          targetPlan: "starter",
        })
      )
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderAcceptTransfer("1.blocked.sig");

    await screen.findByText("Organization limit reached on Starter");
    expect(screen.getByRole("link", { name: "Upgrade plan" })).toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Accept organization transfer" })
    ).toBeNull();
    cleanup();

    server.use(
      http.get("*/api/transfers/preview", () =>
        HttpResponse.json(
          { _tag: "OrganizationTransferNotFound" },
          { status: 404 }
        )
      )
    );

    renderAcceptTransfer("1.expired.sig");

    await screen.findByRole("heading", {
      name: "Transfer link expired or cancelled",
    });
    expect(screen.getByRole("link", { name: "Go to Mailquilt" })).toBeDefined();
  });

  it("lets a signed-in user who hits OrganizationTransferNotFound switch accounts while preserving the pending token", async () => {
    clearPendingTransferToken();
    let signedIn = true;

    server.use(
      http.get("*/api/auth/get-session", () =>
        signedIn
          ? HttpResponse.json({
              session: { createdAt: "2026-12-30T10:00:00.000Z" },
              user: {
                email: "maya@harboragency.co",
                id: "usr_maya",
                instanceAdmin: false,
                name: "Maya Lin",
              },
            })
          : HttpResponse.json(null)
      ),
      http.post("*/api/auth/sign-out", () => {
        signedIn = false;

        return HttpResponse.json({ success: true });
      }),
      http.get("*/api/transfers/preview", () =>
        HttpResponse.json(
          { _tag: "OrganizationTransferNotFound" },
          { status: 404 }
        )
      )
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderAcceptTransfer("1.wrong-account.sig");

    await screen.findByText(
      "This transfer link has expired, was cancelled, has already been accepted, or was sent to a different account."
    );
    expect(
      screen.getByText(
        (_content, element) =>
          element?.tagName === "P" &&
          element.textContent === "Signed in as maya@harboragency.co"
      )
    ).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Use a different account" })
    );

    await screen.findByText(
      "Sign in landed: /sign-in?next=%2Ftransfers%2Faccept"
    );
    expect(readPendingTransferToken()).toBe("1.wrong-account.sig");
    clearPendingTransferToken();
  });

  it("distinguishes source vs target read-only billing accounts, flags at-limit counts under higher-precedence blocks, and surfaces sign-out errors on blocked previews", async () => {
    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: { createdAt: "2026-12-30T10:00:00.000Z" },
          user: {
            email: "clara@northboundroasters.com",
            id: "usr_clara",
            instanceAdmin: false,
            name: "Clara Chen",
          },
        })
      ),
      http.post("*/api/auth/sign-out", () =>
        HttpResponse.json({ message: "Network down" }, { status: 500 })
      ),
      http.get("*/api/transfers/preview", () =>
        HttpResponse.json({
          ...TRANSFER_PREVIEW,
          blockedReason: "billing_account_read_only",
          targetOrganizationCount: 1,
          targetOrganizationLimit: 1,
          targetPlan: "starter",
          targetStatus: "active",
        })
      )
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderAcceptTransfer("1.source-readonly.sig");

    await screen.findByText("Current owner’s billing account is read-only");
    expect({
      afterTransferShown: Boolean(screen.queryByText(/2 of 1 after transfer/u)),
      billingCtaShown: Boolean(
        screen.queryByRole("link", { name: "Go to billing" })
      ),
      sourceHeading: Boolean(
        screen.getByText(
          /The current owner’s billing account is currently read-only/u
        )
      ),
      usedCount: Boolean(screen.getByText("1 of 1 used")),
    }).toStrictEqual({
      afterTransferShown: false,
      billingCtaShown: false,
      sourceHeading: true,
      usedCount: true,
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Use a different account" })
    );

    await screen.findByText(
      "Couldn’t sign out. Check your connection, then try again."
    );
    cleanup();

    server.use(
      http.get("*/api/transfers/preview", () =>
        HttpResponse.json({
          ...TRANSFER_PREVIEW,
          blockedReason: "billing_account_read_only",
          targetStatus: "read_only",
        })
      )
    );

    renderAcceptTransfer("1.target-readonly.sig");

    await screen.findByText("Billing account is read-only");
    expect({
      billingCtaShown: Boolean(
        screen.getByRole("link", { name: "Go to billing" })
      ),
      targetHeading: Boolean(
        screen.getByText(/Your billing account is currently read-only/u)
      ),
    }).toStrictEqual({
      billingCtaShown: true,
      targetHeading: true,
    });
  });

  it("blocks acceptance with a 2FA setup link and preserves the pending transfer token when blockedReason is two_factor_required", async () => {
    clearPendingTransferToken();

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: { createdAt: "2026-12-30T10:00:00.000Z" },
          user: {
            email: "clara@northboundroasters.com",
            id: "usr_clara",
            instanceAdmin: false,
            name: "Clara Chen",
          },
        })
      ),
      http.get("*/api/transfers/preview", () =>
        HttpResponse.json({
          ...TRANSFER_PREVIEW,
          blockedReason: "two_factor_required",
        })
      )
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderAcceptTransfer("1.two-factor-required.sig");

    await screen.findByText("Two-factor authentication required");

    const setupLink = screen.getByRole("link", {
      name: "Set up two-factor authentication",
    });

    expect({
      acceptButtonShown: Boolean(
        screen.queryByRole("button", { name: "Accept organization transfer" })
      ),
      href: setupLink.getAttribute("href"),
    }).toStrictEqual({
      acceptButtonShown: false,
      href: "/account?tab=two-factor&next=%2Ftransfers%2Faccept",
    });

    fireEvent.click(setupLink);
    expect(readPendingTransferToken()).toBe("1.two-factor-required.sig");
    clearPendingTransferToken();
  });
});
