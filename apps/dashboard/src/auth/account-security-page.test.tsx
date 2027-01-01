import { Toasty } from "@cloudflare/kumo";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { AccountContext } from "../layout/session-gates.tsx";
import type { Account } from "../layout/session-gates.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { AccountSecurityPage } from "./account-security-page.tsx";
import type { AccountSecurityTab } from "./account-security-page.tsx";
import { authClient } from "./auth-client.ts";

const renderPage = ({
  activeTab = "two-factor",
  twoFactorEnabled = false,
}: {
  readonly activeTab?: AccountSecurityTab;
  readonly twoFactorEnabled?: boolean;
} = {}) => {
  server.use(
    http.get("*/api/instance", () =>
      HttpResponse.json({
        hosted: false,
        imageUploadsEnabled: false,
        magicLinkEnabled: false,
        publicPagesOrigin: null,
        setUp: true,
        signUp: "open",
        socialProviders: { github: false, google: false },
        telemetryEnvDisabled: false,
        securityLogRetentionDays: 365,
        trackingCnameTarget: null,
        authCaptchaProvider: "none",
        hcaptchaSiteKey: null,
        turnstileSiteKey: null,
      })
    )
  );

  const account: Account = {
    email: "priya@fernhillcoffee.com",
    id: "usr_1",
    instanceAdmin: false,
    name: "Priya Shah",
    twoFactorEnabled,
  };

  const root = createRootRoute({ component: Outlet });

  const router = createRouter({
    history: createMemoryHistory({
      initialEntries: [
        activeTab === "sessions" ? "/account?tab=sessions" : "/account",
      ],
    }),
    routeTree: root.addChildren([
      createRoute({
        component: () => <AccountSecurityPage activeTab={activeTab} />,
        getParentRoute: () => root,
        path: "/account",
      }),
    ]),
  });

  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <Toasty>
        <AccountContext value={account}>
          <RouterProvider router={router} />
        </AccountContext>
      </Toasty>
    </QueryClientProvider>
  );
};

describe("Account security page", () => {
  it("sets up TOTP two-factor with a local SVG QR code, verifies 6-digit code, and reveals backup codes once", async () => {
    const refreshSeen = Promise.withResolvers<string>();

    server.use(
      http.post("*/api/auth/two-factor/enable", () =>
        HttpResponse.json({
          backupCodes: ["a84k-9m2p", "c31v-7x4n"],
          totpURI:
            "otpauth://totp/Mailquilt:priya@fernhillcoffee.com?secret=JBSWY3DPEHPK3PXP&issuer=Mailquilt",
        })
      ),
      http.post("*/api/auth/two-factor/verify-totp", () =>
        HttpResponse.json({ status: true })
      ),
      http.get("*/api/auth/get-session", () => {
        refreshSeen.resolve(
          screen.queryByText("a84k-9m2p")
            ? "refresh-after-codes"
            : "refresh-early"
        );

        return HttpResponse.json(null);
      })
    );

    renderPage({ twoFactorEnabled: false });

    fireEvent.change(await screen.findByLabelText("Current password"), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Set up authenticator app" })
    );

    const qr = await screen.findByRole("img", {
      name: "Authenticator app QR code",
    });

    expect(qr.tagName.toLowerCase()).toBe("svg");
    expect(screen.getByText("JBSW Y3DP EHPK 3PXP")).toBeDefined();

    fireEvent.change(screen.getByLabelText("Verification code"), {
      target: { value: "482910" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify and enable" }));

    await expect(screen.findByText("a84k-9m2p")).resolves.toBeDefined();
    expect(screen.getByText("c31v-7x4n")).toBeDefined();
    await expect
      .poll(() => document.activeElement?.tagName.toLowerCase())
      .toBe("h2");
    await expect(refreshSeen.promise).resolves.toBe("refresh-after-codes");
  });

  it("lists active sessions, marks current device, and revokes single or other sessions", async () => {
    let revokedToken: unknown;
    let revokedOthers = false;

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: { id: "ses_1", token: "tok_current" },
          user: {
            email: "priya@fernhillcoffee.com",
            id: "usr_1",
            instanceAdmin: false,
            name: "Priya Shah",
          },
        })
      ),
      http.get("*/api/auth/list-sessions", () =>
        HttpResponse.json([
          {
            createdAt: "2026-12-04T10:00:00.000Z",
            id: "ses_1",
            ipAddress: "203.0.113.10",
            token: "tok_current",
            updatedAt: "2026-12-04T10:05:00.000Z",
            userAgent:
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
          },
          {
            createdAt: "2026-12-02T09:00:00.000Z",
            id: "ses_2",
            ipAddress: "198.51.100.4",
            token: "tok_other",
            updatedAt: "2026-12-02T09:00:00.000Z",
            userAgent:
              "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
          },
        ])
      ),
      http.post("*/api/auth/revoke-session", async ({ request }) => {
        // SAFETY: revokeSession sends the session token as JSON.
        revokedToken = ((await request.json()) as { token: string }).token;

        return HttpResponse.json({ status: true });
      }),
      http.post("*/api/auth/revoke-other-sessions", () => {
        revokedOthers = true;

        return HttpResponse.json({ status: true });
      })
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderPage({ activeTab: "sessions" });

    await expect(screen.findByText("Current session")).resolves.toBeDefined();
    expect({
      desktop: screen.getByText("macOS, Safari").textContent,
      lastActiveCount: screen.getAllByText(/Last active /u).length,
      mobile: screen.getByText("iOS, Mobile Safari").textContent,
    }).toStrictEqual({
      desktop: "macOS, Safari",
      lastActiveCount: 2,
      mobile: "iOS, Mobile Safari",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Revoke iOS, Mobile Safari" })
    );
    await screen.findByText("Revoked session");
    expect(revokedToken).toBe("tok_other");

    fireEvent.click(
      screen.getByRole("button", { name: "Revoke other sessions" })
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: "Revoke other sessions",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Revoke other sessions" })
    );
    await screen.findByText("Revoked all other sessions");
    expect(revokedOthers).toBeTruthy();
  });

  it("shows a retry state when active sessions fail to load", async () => {
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(null)),
      http.get("*/api/auth/list-sessions", () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      )
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderPage({ activeTab: "sessions" });

    await expect(
      screen.findByText("Active sessions didn’t load")
    ).resolves.toBeDefined();
    expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
  });

  it("notifies the session signal when an auth request returns 401 UNAUTHORIZED", async () => {
    let notified = false;

    const unsubscribe = authClient.$store.atoms.$sessionSignal?.listen(() => {
      notified = true;
    });

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(null)),
      http.post("*/api/auth/two-factor/enable", () =>
        HttpResponse.json(
          { code: "UNAUTHORIZED", message: "Unauthorized" },
          { status: 401 }
        )
      )
    );

    renderPage({ twoFactorEnabled: false });

    fireEvent.change(await screen.findByLabelText("Current password"), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Set up authenticator app" })
    );

    await expect.poll(() => notified).toBeTruthy();

    unsubscribe?.();
  });

  it("shows clear guidance when a passwordless account tries to set up two-factor authentication", async () => {
    server.use(
      http.post("*/api/auth/two-factor/enable", () =>
        HttpResponse.json(
          { code: "PASSWORD_NOT_SET", message: "No password set" },
          { status: 400 }
        )
      )
    );

    renderPage({ twoFactorEnabled: false });

    await expect(
      screen.findByText(
        /Setting up two-factor authentication requires an account password/u
      )
    ).resolves.toBeDefined();

    fireEvent.change(screen.getByLabelText("Current password"), {
      target: { value: "any-password" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Set up authenticator app" })
    );

    await expect(
      screen.findByText(
        "This account doesn’t have a password because it was created with a social provider or magic link. Two-factor authentication currently requires a password-based account."
      )
    ).resolves.toBeDefined();
  });

  it("guards Cancel while verifying TOTP and clears the code when cancelling", async () => {
    const { promise: verifyPending, resolve: releaseVerify } =
      Promise.withResolvers<undefined>();

    server.use(
      http.post("*/api/auth/two-factor/enable", () =>
        HttpResponse.json({
          backupCodes: ["a84k-9m2p"],
          totpURI:
            "otpauth://totp/Mailquilt:priya@fernhillcoffee.com?secret=JBSWY3DPEHPK3PXP&issuer=Mailquilt",
        })
      ),
      http.post("*/api/auth/two-factor/verify-totp", async () => {
        await verifyPending;

        return HttpResponse.json(
          { code: "INVALID_CODE", message: "Invalid code" },
          { status: 400 }
        );
      })
    );

    renderPage({ twoFactorEnabled: false });

    fireEvent.change(await screen.findByLabelText("Current password"), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Set up authenticator app" })
    );

    const codeInput = await screen.findByLabelText("Verification code");
    fireEvent.change(codeInput, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify and enable" }));

    const cancelButton = screen.getByRole("button", { name: "Cancel" });
    await expect
      .poll(() => cancelButton.getAttribute("aria-disabled"))
      .toBe("true");
    fireEvent.click(cancelButton);
    expect(screen.getByLabelText("Verification code")).toBeDefined();

    releaseVerify(undefined);

    await expect(
      screen.findByText(
        "That verification code didn’t match. Check it and try again."
      )
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await expect(
      screen.findByRole("button", { name: "Set up authenticator app" })
    ).resolves.toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Set up authenticator app" })
    );

    const freshCodeInput = await screen.findByLabelText("Verification code");

    expect(freshCodeInput).toHaveProperty("value", "");
  });

  it("shows RECENT_SIGN_IN_REQUIRED and disables two-factor authentication through DisableTwoFactorDialog", async () => {
    let attempt = 0;

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(null)),
      http.post("*/api/auth/two-factor/disable", () => {
        attempt += 1;

        if (attempt === 1) {
          return HttpResponse.json(
            {
              code: "RECENT_SIGN_IN_REQUIRED",
              message: "Recent sign-in required",
            },
            { status: 403 }
          );
        }

        return HttpResponse.json({ status: true });
      })
    );

    renderPage({ twoFactorEnabled: true });

    fireEvent.click(
      await screen.findByRole("button", { name: "Disable two-factor" })
    );

    const passwordInput = await screen.findByLabelText("Current password");
    fireEvent.change(passwordInput, {
      target: { value: "correct horse battery staple" },
    });

    const submitButtons = screen.getAllByRole("button", {
      name: "Disable two-factor",
    });

    const dialogConfirm = submitButtons.at(-1);

    if (!dialogConfirm) {
      throw new Error("Expected dialog confirm button");
    }

    await expect(
      screen.findByText(
        "Disabling two-factor authentication requires a sign-in within the last 10 minutes."
      )
    ).resolves.toBeDefined();

    fireEvent.click(dialogConfirm);

    await expect(
      screen.findByText(
        "This action requires a sign-in within the last 10 minutes. Confirm your sign-in to continue."
      )
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("button", { name: "Confirm sign-in" })
    ).toBeDefined();

    fireEvent.click(dialogConfirm);

    await expect(
      screen.findByRole("button", { name: "Set up authenticator app" })
    ).resolves.toBeDefined();
  });

  it("regenerates backup codes and displays errors in RegenerateCodesDialog", async () => {
    let attempt = 0;

    server.use(
      http.post("*/api/auth/two-factor/generate-backup-codes", () => {
        attempt += 1;

        if (attempt === 1) {
          return HttpResponse.json(
            { code: "INVALID_PASSWORD", message: "Invalid password" },
            { status: 400 }
          );
        }

        return HttpResponse.json({
          backupCodes: ["new1-2345", "new6-7890"],
        });
      })
    );

    renderPage({ twoFactorEnabled: true });

    fireEvent.click(
      await screen.findByRole("button", { name: "Regenerate backup codes" })
    );

    fireEvent.change(await screen.findByLabelText("Current password"), {
      target: { value: "wrong-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Generate new codes" }));

    await expect(
      screen.findByText("Your password is incorrect.")
    ).resolves.toBeDefined();

    fireEvent.change(screen.getByLabelText("Current password"), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Generate new codes" }));

    await expect(screen.findByText("new1-2345")).resolves.toBeDefined();
    expect(screen.getByText("new6-7890")).toBeDefined();
  });

  it("shows session revocation errors, clears stale sibling errors on success, and guards concurrent revocations", async () => {
    let revokeOthersCalls = 0;

    const { promise: revokeOthersPending, resolve: releaseRevokeOthers } =
      Promise.withResolvers<undefined>();

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: { id: "ses_1", token: "tok_current" },
          user: {
            email: "priya@fernhillcoffee.com",
            id: "usr_1",
            instanceAdmin: false,
            name: "Priya Shah",
          },
        })
      ),
      http.get("*/api/auth/list-sessions", () =>
        HttpResponse.json([
          {
            createdAt: "2026-12-04T10:00:00.000Z",
            id: "ses_1",
            ipAddress: "203.0.113.10",
            token: "tok_current",
            updatedAt: "2026-12-04T10:05:00.000Z",
            userAgent:
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15",
          },
          {
            createdAt: "2026-12-02T09:00:00.000Z",
            id: "ses_2",
            ipAddress: "198.51.100.4",
            token: "tok_other",
            updatedAt: "2026-12-02T09:00:00.000Z",
            userAgent:
              "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1",
          },
        ])
      ),
      http.post("*/api/auth/revoke-session", () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      ),
      http.post("*/api/auth/revoke-other-sessions", async () => {
        revokeOthersCalls += 1;
        await revokeOthersPending;

        return HttpResponse.json({ status: true });
      })
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderPage({ activeTab: "sessions" });

    const singleRevoke = await screen.findByRole("button", {
      name: "Revoke iOS, Mobile Safari",
    });

    fireEvent.click(singleRevoke);

    await expect(
      screen.findByText(
        "Mailquilt couldn’t revoke that session. Check your connection, then try again."
      )
    ).resolves.toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Revoke other sessions" })
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: "Revoke other sessions",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Revoke other sessions" })
    );

    await expect.poll(() => revokeOthersCalls).toBe(1);
    expect(
      screen.queryByText(
        "Mailquilt couldn’t revoke that session. Check your connection, then try again."
      )
    ).toBeNull();
    expect(singleRevoke.getAttribute("aria-disabled")).toBe("true");

    releaseRevokeOthers(undefined);

    await expect
      .poll(() => singleRevoke.getAttribute("aria-disabled"))
      .toBeNull();
    expect(
      screen.queryByText(
        "Mailquilt couldn’t revoke that session. Check your connection, then try again."
      )
    ).toBeNull();
  });

  it("waits for instance status before rendering AccountSecurityPage tabs", async () => {
    const { promise: statusGate, resolve: releaseStatus } =
      Promise.withResolvers<undefined>();

    const account: Account = {
      email: "priya@fernhillcoffee.com",
      id: "usr_1",
      instanceAdmin: false,
      name: "Priya Shah",
      twoFactorEnabled: false,
    };

    const root = createRootRoute({ component: Outlet });

    const router = createRouter({
      history: createMemoryHistory({ initialEntries: ["/account"] }),
      routeTree: root.addChildren([
        createRoute({
          component: () => <AccountSecurityPage activeTab="two-factor" />,
          getParentRoute: () => root,
          path: "/account",
        }),
      ]),
    });

    server.use(
      http.get("*/api/instance", async () => {
        await statusGate;

        return HttpResponse.json({
          hosted: true,
          imageUploadsEnabled: false,
          magicLinkEnabled: true,
          publicPagesOrigin: null,
          setUp: true,
          signUp: "open",
          socialProviders: { github: false, google: false },
          telemetryEnvDisabled: false,
          securityLogRetentionDays: 365,
          trackingCnameTarget: null,
          authCaptchaProvider: "none",
          hcaptchaSiteKey: null,
          turnstileSiteKey: null,
        });
      })
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <Toasty>
          <AccountContext value={account}>
            <RouterProvider router={router} />
          </AccountContext>
        </Toasty>
      </QueryClientProvider>
    );

    expect(
      screen.queryByRole("heading", { name: "Account security" })
    ).toBeNull();

    releaseStatus(undefined);

    await screen.findByRole("heading", { name: "Account security" });
    expect(screen.getByRole("tab", { name: "Emails" })).toBeDefined();
  });

  it("shows a retry error state when instance status fails instead of assuming self-hosted", async () => {
    const account: Account = {
      email: "priya@fernhillcoffee.com",
      id: "usr_1",
      instanceAdmin: false,
      name: "Priya Shah",
      twoFactorEnabled: false,
    };

    const root = createRootRoute({ component: Outlet });

    const router = createRouter({
      history: createMemoryHistory({ initialEntries: ["/account?tab=emails"] }),
      routeTree: root.addChildren([
        createRoute({
          component: () => <AccountSecurityPage activeTab="emails" />,
          getParentRoute: () => root,
          path: "/account",
        }),
      ]),
    });

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      )
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <Toasty>
          <AccountContext value={account}>
            <RouterProvider router={router} />
          </AccountContext>
        </Toasty>
      </QueryClientProvider>
    );

    await screen.findByText("Account security settings didn’t load");
    expect(screen.queryByRole("tab", { name: "Emails" })).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
  });

  it("holds SPA Return to organization until session refresh confirms 2FA and surfaces retry plus reload fallback on failure", async () => {
    const releaseFailedRefresh = Promise.withResolvers<undefined>();
    const releaseRetryRefresh = Promise.withResolvers<undefined>();
    let failRefresh = true;
    let successfulRefreshes = 0;

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({
          authCaptchaProvider: "none",
          hcaptchaSiteKey: null,
          hosted: false,
          imageUploadsEnabled: false,
          magicLinkEnabled: false,
          publicPagesOrigin: null,
          securityLogRetentionDays: 365,
          setUp: true,
          signUp: "open",
          socialProviders: { github: false, google: false },
          telemetryEnvDisabled: false,
          trackingCnameTarget: null,
          turnstileSiteKey: null,
        })
      ),
      http.post("*/api/auth/two-factor/enable", () =>
        HttpResponse.json({
          backupCodes: ["k91p-2m8x"],
          totpURI:
            "otpauth://totp/Mailquilt:priya@fernhillcoffee.com?secret=JBSWY3DPEHPK3PXP&issuer=Mailquilt",
        })
      ),
      http.post("*/api/auth/two-factor/verify-totp", () =>
        HttpResponse.json({ status: true })
      ),
      http.get("*/api/auth/get-session", async () => {
        if (failRefresh) {
          await releaseFailedRefresh.promise;

          return HttpResponse.json({ message: "Unavailable" }, { status: 503 });
        }

        await releaseRetryRefresh.promise;
        successfulRefreshes += 1;

        return HttpResponse.json({
          session: { id: "ses_1", token: "tok_1" },
          user: {
            email: "priya@fernhillcoffee.com",
            id: "usr_1",
            instanceAdmin: false,
            name: "Priya Shah",
            twoFactorEnabled: true,
          },
        });
      })
    );

    const baseAccount: Account = {
      email: "priya@fernhillcoffee.com",
      id: "usr_1",
      instanceAdmin: false,
      name: "Priya Shah",
      twoFactorEnabled: false,
    };

    const root = createRootRoute({ component: Outlet });

    const router = createRouter({
      history: createMemoryHistory({
        initialEntries: ["/account?tab=two-factor&next=%2Fcampaigns"],
      }),
      routeTree: root.addChildren([
        createRoute({
          component: () => (
            <AccountSecurityPage activeTab="two-factor" returnTo="/campaigns" />
          ),
          getParentRoute: () => root,
          path: "/account",
        }),
      ]),
    });

    const queryClient = createTestQueryClient();

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <Toasty>
          <AccountContext value={baseAccount}>
            <RouterProvider router={router} />
          </AccountContext>
        </Toasty>
      </QueryClientProvider>
    );

    fireEvent.change(await screen.findByLabelText("Current password"), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Set up authenticator app" })
    );
    fireEvent.change(await screen.findByLabelText("Verification code"), {
      target: { value: "482910" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify and enable" }));

    await screen.findByText("k91p-2m8x");
    expect(
      screen.queryByRole("link", { name: "Return to organization" })
    ).toBeNull();

    releaseFailedRefresh.resolve(undefined);

    await screen.findByText(
      "Two-factor authentication is enabled, but Mailquilt couldn’t refresh your session."
    );
    expect(
      screen.getByRole("button", { name: "Reload and return" })
    ).toBeDefined();

    failRefresh = false;

    const retryButton = screen.getByRole("button", {
      name: "Retry session refresh",
    });

    retryButton.focus();
    fireEvent.click(retryButton);

    await expect.poll(() => retryButton.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(retryButton);

    releaseRetryRefresh.resolve(undefined);

    await expect.poll(() => successfulRefreshes).toBeGreaterThan(0);

    rerender(
      <QueryClientProvider client={queryClient}>
        <Toasty>
          <AccountContext value={{ ...baseAccount, twoFactorEnabled: true }}>
            <RouterProvider router={router} />
          </AccountContext>
        </Toasty>
      </QueryClientProvider>
    );

    const returnLink = await screen.findByRole("link", {
      name: "Return to organization",
    });

    expect(returnLink.getAttribute("href")).toBe("/campaigns");
    expect(document.activeElement).toBe(returnLink);
  });
});
