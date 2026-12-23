import { LinkProvider } from "@cloudflare/kumo";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { RouterLink } from "../layout/router-link.tsx";
import { SignedOutPages } from "../layout/signed-out-pages.tsx";
import { droppedIfInvalid } from "../search-in-url.ts";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import {
  authClient,
  PASSWORD_COMPROMISED_MESSAGE,
  UNREACHABLE_MESSAGE,
} from "./auth-client.ts";
import { ResetPasswordPage } from "./reset-password-page.tsx";

const TestResetSearch = Schema.Struct({
  error: Schema.optionalKey(
    droppedIfInvalid(Schema.Literals(["EXPIRED_TOKEN", "INVALID_TOKEN"]))
  ),
  token: Schema.optionalKey(droppedIfInvalid(Schema.NonEmptyString)),
});

const decodeTestResetSearch = Schema.decodeUnknownSync(TestResetSearch);

const ResetRouteHarness = () => {
  const { error, token } = decodeTestResetSearch(useSearch({ strict: false }));
  const navigate = useNavigate();

  return (
    <ResetPasswordPage
      error={error}
      onTokenCaptured={() => {
        void navigate({
          replace: true,
          search: error ? { error } : {},
          to: "/reset-password",
        });
      }}
      token={token}
    />
  );
};

const renderResetPassword = ({
  initialUrl = "/reset-password?token=valid-reset-token",
  magicLinkEnabled = true,
  signedIn = false,
}: {
  readonly initialUrl?: string;
  readonly magicLinkEnabled?: boolean;
  readonly signedIn?: boolean;
} = {}) => {
  let sessionFetchCount = 0;

  server.use(
    http.get("*/api/instance", () =>
      HttpResponse.json({
        hosted: false,
        imageUploadsEnabled: false,
        magicLinkEnabled,
        setUp: true,
        signUp: "invite-only",
        socialProviders: { github: false, google: false },
        publicPagesOrigin: null,
        telemetryEnvDisabled: false,
        trackingCnameTarget: null,
        turnstileSiteKey: null,
      })
    ),
    http.get("*/api/auth/get-session", () => {
      sessionFetchCount += 1;

      return HttpResponse.json(
        signedIn
          ? {
              session: { id: "ses_1", userId: "usr_1" },
              user: {
                email: "ada@example.com",
                id: "usr_1",
                instanceAdmin: false,
                name: "Ada",
              },
            }
          : null
      );
    })
  );

  const root = createRootRoute({ component: Outlet });

  const signedOut = createRoute({
    component: () => (
      <SignedOutPages>
        <Outlet />
      </SignedOutPages>
    ),
    getParentRoute: () => root,
    id: "signed-out",
  });

  const resetRoute = createRoute({
    component: ResetRouteHarness,
    getParentRoute: () => signedOut,
    path: "/reset-password",
    validateSearch: decodeTestResetSearch,
  });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [initialUrl] }),
    routeTree: root.addChildren([
      signedOut.addChildren([
        resetRoute,
        createRoute({
          component: () => <p>Forgot password screen</p>,
          getParentRoute: () => signedOut,
          path: "/forgot-password",
        }),
        createRoute({
          component: () => <p>Sign in screen</p>,
          getParentRoute: () => signedOut,
          path: "/sign-in",
        }),
      ]),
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

  return {
    getSessionFetchCount: () => sessionFetchCount,
    router,
  };
};

describe("reset-password page", () => {
  it("works when signed in, strips token from the URL bar, submits the captured token, refreshes session, and focuses confirmation", async () => {
    let capturedBody: unknown;

    server.use(
      http.post("*/api/auth/reset-password", async ({ request }) => {
        capturedBody = await request.json();

        return HttpResponse.json({ status: true });
      })
    );

    const { getSessionFetchCount, router } = renderResetPassword({
      initialUrl: "/reset-password?token=secret-reset-tok-123",
      signedIn: true,
    });

    await screen.findByRole("heading", { name: "Choose a new password" });
    await expect.poll(() => router.state.location.href).toBe("/reset-password");

    const beforeSubmitSessionCount = getSessionFetchCount();

    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));

    await screen.findByRole("heading", { name: "Password updated" });

    expect(capturedBody).toStrictEqual({
      newPassword: "correct horse battery staple",
      token: "secret-reset-tok-123",
    });
    expect(getSessionFetchCount()).toBeGreaterThan(beforeSubmitSessionCount);
    expect(document.activeElement).toBe(screen.getByRole("status"));
    expect(
      screen.getByRole("link", { name: "Sign in" }).getAttribute("href")
    ).toBe("/sign-in");
  });

  it("renders expired link state with Request a new link when System Mailer is configured", async () => {
    const first = renderResetPassword({
      initialUrl: "/reset-password?error=EXPIRED_TOKEN",
      magicLinkEnabled: true,
    });

    await expect(
      screen.findByRole("heading", { name: "This link has expired" })
    ).resolves.toBeDefined();
    expect(
      screen
        .getByRole("link", { name: "Request a new link" })
        .getAttribute("href")
    ).toBe("/forgot-password");
    expect(
      screen.getByRole("link", { name: "Sign in" }).getAttribute("href")
    ).toBe("/sign-in");
    expect(first.router.state.location.href).toBe(
      "/reset-password?error=EXPIRED_TOKEN"
    );
  });

  it("omits Request a new link when no token is provided and System Mailer is unavailable", async () => {
    renderResetPassword({
      initialUrl: "/reset-password",
      magicLinkEnabled: false,
    });

    await expect(
      screen.findByRole("heading", { name: "This link doesn’t work" })
    ).resolves.toBeDefined();
    expect(
      screen.queryByRole("link", { name: "Request a new link" })
    ).toBeNull();
    expect(
      screen.getByRole("link", { name: "Sign in" }).getAttribute("href")
    ).toBe("/sign-in");
  });

  it("validates short passwords and maps breached, too-long, rate-limited, and unreachable errors", async () => {
    server.use(
      http.post("*/api/auth/reset-password", () =>
        HttpResponse.json(
          {
            code: "PASSWORD_COMPROMISED",
            message: "Password appeared in a data breach",
          },
          { status: 400 }
        )
      )
    );

    renderResetPassword({
      initialUrl: "/reset-password?token=tok-breach",
      magicLinkEnabled: true,
    });

    const passwordInput = await screen.findByLabelText("New password");

    fireEvent.change(passwordInput, { target: { value: "short" } });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));
    await expect(
      screen.findByText("Use a password of at least 8 characters.")
    ).resolves.toBeDefined();

    fireEvent.change(passwordInput, {
      target: { value: "password123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));
    await expect(
      screen.findByText(PASSWORD_COMPROMISED_MESSAGE)
    ).resolves.toBeDefined();

    server.use(
      http.post("*/api/auth/reset-password", () =>
        HttpResponse.json(
          { code: "PASSWORD_TOO_LONG", message: "Password too long" },
          { status: 400 }
        )
      )
    );
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));
    await expect(
      screen.findByText("Use a password of at most 128 characters.")
    ).resolves.toBeDefined();

    server.use(
      http.post("*/api/auth/reset-password", () =>
        HttpResponse.json({ message: "Too many requests" }, { status: 429 })
      )
    );
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));
    await expect(
      screen.findByText("Too many attempts. Try again later.")
    ).resolves.toBeDefined();

    server.use(
      http.post("*/api/auth/reset-password", () => HttpResponse.error())
    );
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));
    await expect(screen.findByText(UNREACHABLE_MESSAGE)).resolves.toBeDefined();
  });

  it("transitions to the expired link state and focuses status when resetPassword returns EXPIRED_TOKEN", async () => {
    server.use(
      http.post("*/api/auth/reset-password", () =>
        HttpResponse.json(
          { code: "EXPIRED_TOKEN", message: "Expired token" },
          { status: 400 }
        )
      )
    );

    renderResetPassword({
      initialUrl: "/reset-password?token=tok-expired-midway",
      magicLinkEnabled: true,
    });

    fireEvent.change(await screen.findByLabelText("New password"), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));

    await expect(
      screen.findByRole("heading", { name: "This link has expired" })
    ).resolves.toBeDefined();
    expect(document.activeElement).toBe(screen.getByRole("status"));
  });

  it("transitions to a self-contained invalid/expired state when resetPassword returns INVALID_TOKEN", async () => {
    server.use(
      http.post("*/api/auth/reset-password", () =>
        HttpResponse.json(
          { code: "INVALID_TOKEN", message: "Invalid token" },
          { status: 400 }
        )
      )
    );

    renderResetPassword({
      initialUrl: "/reset-password?token=tok-invalid-midway",
      magicLinkEnabled: true,
    });

    fireEvent.change(await screen.findByLabelText("New password"), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));

    await expect(
      screen.findByRole("heading", { name: "This link doesn’t work" })
    ).resolves.toBeDefined();
    expect(screen.getByRole("status").textContent).toMatch(
      /This password reset link may have expired after one hour/u
    );
    expect(document.activeElement).toBe(screen.getByRole("status"));
  });

  it("syncs phase and token when search parameters change while mounted", async () => {
    const { router } = renderResetPassword({
      initialUrl: "/reset-password?error=EXPIRED_TOKEN",
      magicLinkEnabled: true,
    });

    await expect(
      screen.findByRole("heading", { name: "This link has expired" })
    ).resolves.toBeDefined();

    await router.navigate({
      search: { token: "fresh-mounted-token" },
      to: "/reset-password",
    });

    await expect(
      screen.findByRole("heading", { name: "Choose a new password" })
    ).resolves.toBeDefined();
    await expect.poll(() => router.state.location.href).toBe("/reset-password");

    await router.navigate({
      search: { error: "EXPIRED_TOKEN" },
      to: "/reset-password",
    });

    await expect(
      screen.findByRole("heading", { name: "This link has expired" })
    ).resolves.toBeDefined();
  });
});
