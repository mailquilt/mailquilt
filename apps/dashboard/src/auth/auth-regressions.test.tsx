import { LinkProvider } from "@cloudflare/kumo";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useSearch,
} from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RouterLink } from "../layout/router-link.tsx";
import { SignedOutPages } from "../layout/signed-out-pages.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { authClient } from "./auth-client.ts";
import { NewAccountForm } from "./new-account-form.tsx";
import { ResetPasswordPage } from "./reset-password-page.tsx";
import { SendLinkForm } from "./send-link-form.tsx";
import { SignInForm } from "./sign-in-form.tsx";
import { SignUpForm } from "./sign-up-form.tsx";
import { installMockTurnstile } from "./test-turnstile.ts";

const decodeResetSearch = Schema.decodeUnknownSync(
  Schema.Struct({
    token: Schema.optionalKey(Schema.String),
  })
);

const ResetHarness = () => {
  const { token } = decodeResetSearch(useSearch({ strict: false }));

  return <ResetPasswordPage token={token} />;
};

const rootRoute = createRootRoute({ component: Outlet });

const signedOutRoute = createRoute({
  component: () => (
    <SignedOutPages>
      <Outlet />
    </SignedOutPages>
  ),
  getParentRoute: () => rootRoute,
  id: "signed-out",
});

const resetRouteRef = createRoute({
  component: ResetHarness,
  getParentRoute: () => signedOutRoute,
  path: "/reset-password",
  validateSearch: decodeResetSearch,
});

const signInRoute = createRoute({
  component: () => <p>Sign in screen</p>,
  getParentRoute: () => signedOutRoute,
  path: "/sign-in",
});

describe("auth regressions", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("maps CAPTCHA_FAILED in SendLinkForm via authErrorMessage (S30-3)", async () => {
    const turnstile = installMockTurnstile("send-link-widget");

    server.use(
      http.post("*/api/auth/send-verification-email", () =>
        HttpResponse.json(
          { code: "CAPTCHA_FAILED", message: "Captcha failed" },
          { status: 403 }
        )
      )
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <SendLinkForm onSent={() => {}} turnstileSiteKey="0x4AAAAAA_site_key" />
      </QueryClientProvider>
    );

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.com" },
    });
    turnstile.complete("token-1");
    fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));

    await expect(
      screen.findByText("Complete the verification challenge and try again.")
    ).resolves.toBeDefined();
  });

  it("clears the Turnstile token after MagicLink success so Send another link requires a fresh token (S2A-1)", async () => {
    const turnstile = installMockTurnstile("sign-in-magic-widget");
    let requests = 0;

    server.use(
      http.post("*/api/auth/sign-in/magic-link", () => {
        requests += 1;

        return HttpResponse.json({ status: true });
      })
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <SignInForm magicLinkEnabled turnstileSiteKey="0x4AAAAAA_site_key" />
      </QueryClientProvider>
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Email me a sign-in link instead" })
    );
    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "ada@example.com" },
    });
    turnstile.complete("magic-token-1");
    fireEvent.click(screen.getByRole("button", { name: "Send sign-in link" }));

    await screen.findByText("We sent a sign-in link to ada@example.com.");
    fireEvent.click(screen.getByRole("button", { name: "Send another link" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Send sign-in link" })
    );

    await expect(
      screen.findByText("Complete the verification challenge and try again.")
    ).resolves.toBeDefined();
    expect(requests).toBe(1);
  });

  it("clears stale signIn error when switching modes in SignInForm (S2B-4)", async () => {
    server.use(
      http.post("*/api/auth/sign-in/email", () =>
        HttpResponse.json(
          { code: "INVALID_EMAIL_OR_PASSWORD" },
          { status: 401 }
        )
      )
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <SignInForm magicLinkEnabled />
      </QueryClientProvider>
    );

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "wrong-password-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await screen.findByText("The email or password is incorrect.");

    fireEvent.click(
      screen.getByRole("button", { name: "Email me a sign-in link instead" })
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Sign in with password instead",
      })
    );

    expect(
      screen.queryByText("The email or password is incorrect.")
    ).toBeNull();
  });

  it("disables controls rendered in afterFields while NewAccountForm is busy (S25-4)", () => {
    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <NewAccountForm
          afterFields={<input aria-label="Extra field" type="text" />}
          busy
          busyLabel="Creating account…"
          onSubmit={() => {}}
          problem={null}
          submitLabel="Create account"
        />
      </QueryClientProvider>
    );

    const extra = screen.getByLabelText<HTMLInputElement>("Extra field");
    expect(extra.closest("fieldset")?.hasAttribute("disabled")).toBeTruthy();
  });

  it("prevents concurrent email sign-up while social OAuth sign-in is pending (S30-4)", async () => {
    const turnstile = installMockTurnstile("signup-shared-widget");
    const socialDeferred = Promise.withResolvers<Response>();
    let emailRequests = 0;

    server.use(
      http.post("*/api/auth/sign-in/social", () => socialDeferred.promise),
      http.post("*/api/auth/sign-up/email", () => {
        emailRequests += 1;

        return HttpResponse.json({ user: { id: "u1" } });
      })
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <SignUpForm
          hosted
          onSignedUp={() => {}}
          socialProviders={{ github: false, google: true }}
          turnstileSiteKey="0x4AAAAAA_site_key"
        />
      </QueryClientProvider>
    );

    turnstile.complete("shared-token-1");
    fireEvent.click(
      screen.getByRole("button", { name: "Continue with Google" })
    );

    await waitFor(() => {
      expect(
        screen
          .getByLabelText<HTMLInputElement>("Email")
          .closest("fieldset")
          ?.hasAttribute("disabled")
      ).toBeTruthy();
    });

    fireEvent.submit(
      screen.getByRole("button", { name: "Start 14-day free trial" })
    );
    expect(emailRequests).toBe(0);

    socialDeferred.resolve(
      HttpResponse.json({ code: "access_denied" }, { status: 400 })
    );

    await waitFor(() => {
      expect(
        screen
          .getByLabelText<HTMLInputElement>("Email")
          .closest("fieldset")
          ?.hasAttribute("disabled")
      ).toBeFalsy();
    });
  });

  it("ignores stale in-flight resetPassword completion after switching to a new token (S30-2)", async () => {
    const oldDeferred = Promise.withResolvers<Response>();

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({
          hosted: false,
          imageUploadsEnabled: false,
          magicLinkEnabled: true,
          publicPagesOrigin: null,
          setUp: true,
          signUp: "invite-only",
          socialProviders: { github: false, google: false },
          telemetryEnvDisabled: false,
          securityLogRetentionDays: 365,
          trackingCnameTarget: null,
          authCaptchaProvider: "none",
          hcaptchaSiteKey: null,
          turnstileSiteKey: null,
        })
      ),
      http.post("*/api/auth/reset-password", () => oldDeferred.promise),
      http.get("*/api/auth/get-session", () => HttpResponse.json(null))
    );

    const router = createRouter({
      history: createMemoryHistory({
        initialEntries: ["/reset-password?token=old-token"],
      }),
      routeTree: rootRoute.addChildren([
        signedOutRoute.addChildren([resetRouteRef, signInRoute]),
      ]),
    });

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <LinkProvider component={RouterLink}>
          <RouterProvider router={router} />
        </LinkProvider>
      </QueryClientProvider>
    );
    act(() => authClient.$store.notify("$sessionSignal"));

    fireEvent.change(await screen.findByLabelText("New password"), {
      target: { value: "a-very-strong-password-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));

    await act(async () => {
      await router.navigate({
        search: { token: "new-token" },
        to: "/reset-password",
      });
    });

    oldDeferred.resolve(HttpResponse.json({ status: true }));

    await waitFor(() => {
      expect(screen.getByLabelText("New password")).toBeDefined();
    });
    expect(screen.queryByText(/password has been reset/iu)).toBeNull();
  });

  it("does not leak stale in-flight resetPassword errors onto a new token (S30-2)", async () => {
    const oldDeferred = Promise.withResolvers<Response>();

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({
          hosted: false,
          imageUploadsEnabled: false,
          magicLinkEnabled: true,
          publicPagesOrigin: null,
          setUp: true,
          signUp: "invite-only",
          socialProviders: { github: false, google: false },
          telemetryEnvDisabled: false,
          securityLogRetentionDays: 365,
          trackingCnameTarget: null,
          authCaptchaProvider: "none",
          hcaptchaSiteKey: null,
          turnstileSiteKey: null,
        })
      ),
      http.post("*/api/auth/reset-password", () => oldDeferred.promise),
      http.get("*/api/auth/get-session", () => HttpResponse.json(null))
    );

    const router = createRouter({
      history: createMemoryHistory({
        initialEntries: ["/reset-password?token=old-token"],
      }),
      routeTree: rootRoute.addChildren([
        signedOutRoute.addChildren([resetRouteRef, signInRoute]),
      ]),
    });

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <LinkProvider component={RouterLink}>
          <RouterProvider router={router} />
        </LinkProvider>
      </QueryClientProvider>
    );
    act(() => authClient.$store.notify("$sessionSignal"));

    fireEvent.change(await screen.findByLabelText("New password"), {
      target: { value: "a-very-strong-password-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));

    await act(async () => {
      await router.navigate({
        search: { token: "new-token" },
        to: "/reset-password",
      });
    });

    oldDeferred.resolve(
      HttpResponse.json(
        { code: "EXPIRED_TOKEN", message: "Expired" },
        { status: 400 }
      )
    );

    await waitFor(() => {
      expect(screen.getByLabelText("New password")).toBeDefined();
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
