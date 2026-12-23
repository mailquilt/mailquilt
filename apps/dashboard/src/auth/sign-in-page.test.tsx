import { LinkProvider } from "@cloudflare/kumo";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";

import { RouterLink } from "../layout/router-link.tsx";
import { SignedOutPages } from "../layout/signed-out-pages.tsx";
import { Route as EmailVerifiedRoute } from "../routes/_auth/email-verified.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { authClient } from "./auth-client.ts";
import {
  clearVerificationEmail,
  readVerificationEmail,
  rememberVerificationEmail,
} from "./check-inbox.tsx";
import { SignInPage } from "./sign-in-page.tsx";

const SESSION = {
  session: { expiresAt: "2026-12-01T00:00:00.000Z", id: "s", userId: "u" },
  user: { email: "ada@example.com", emailVerified: true, id: "u", name: "Ada" },
};

const EmailVerifiedComponent = EmailVerifiedRoute.options.component;

if (EmailVerifiedComponent === undefined) {
  throw new Error("The /email-verified route has no component to render");
}

const emailFieldValue = () => {
  const input = screen.getByLabelText("Email");

  return input instanceof HTMLInputElement ? input.value : undefined;
};

const renderAuthRouter = ({
  initialEntry,
  session,
}: {
  readonly initialEntry: string;
  readonly session: typeof SESSION | null;
}) => {
  server.use(
    http.get("*/api/instance", () =>
      HttpResponse.json({
        hosted: false,
        imageUploadsEnabled: false,
        magicLinkEnabled: true,
        setUp: true,
        signUp: "open",
        socialProviders: { github: false, google: false },
        publicPagesOrigin: null,
        telemetryEnvDisabled: false,
        trackingCnameTarget: null,
        turnstileSiteKey: null,
      })
    ),
    http.get("*/api/auth/get-session", () => HttpResponse.json(session))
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

  const router = createRouter({
    history: createMemoryHistory({
      initialEntries: [initialEntry],
    }),
    routeTree: root.addChildren([
      createRoute({
        component: () => <p>Home landed</p>,
        getParentRoute: () => root,
        path: "/",
      }),
      signedOut.addChildren([
        createRoute({
          component: EmailVerifiedComponent,
          getParentRoute: () => signedOut,
          path: "/email-verified",
          validateSearch: EmailVerifiedRoute.options.validateSearch,
        }),
        createRoute({
          component: () => {
            const search = new URLSearchParams(router.state.location.searchStr);

            return <SignInPage verified={search.get("verified") === "1"} />;
          },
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
  // WARNING: the auth client keeps one session store per module; refetch it so each test starts from its own answer.
  act(() => authClient.$store.notify("$sessionSignal"));

  return router;
};

describe("email verification redirect and sign-in verified state", () => {
  afterEach(() => {
    clearVerificationEmail();
  });

  it("redirects /email-verified to / when auto-sign-in created a session", async () => {
    renderAuthRouter({ initialEntry: "/email-verified", session: SESSION });

    await expect(screen.findByText("Home landed")).resolves.toBeDefined();
  });

  it("redirects /email-verified to /sign-in?verified=1 when signed out and preserves the remembered email", async () => {
    rememberVerificationEmail("ada@example.com");

    const router = renderAuthRouter({
      initialEntry: "/email-verified",
      session: null,
    });

    await expect(screen.findByText("Email verified")).resolves.toBeDefined();
    expect({
      emailValue: emailFieldValue(),
      pathname: router.state.location.pathname,
      search: router.state.location.searchStr,
      storedEmail: readVerificationEmail(),
    }).toStrictEqual({
      emailValue: "ada@example.com",
      pathname: "/sign-in",
      search: "?verified=1",
      storedEmail: "ada@example.com",
    });
  });

  it("shows non-repetitive confirmation copy, pre-fills remembered email, and hides sign-up link on /sign-in?verified=1", async () => {
    rememberVerificationEmail("ada@example.com");

    renderAuthRouter({
      initialEntry: "/sign-in?verified=1",
      session: null,
    });

    await expect(screen.findByText("Email verified")).resolves.toBeDefined();
    expect({
      bannerDescription: screen.getByText("Your email address is confirmed."),
      createAccountLink: screen.queryByRole("link", {
        name: "Create an account",
      }),
      headingDescription: screen.getByText(
        "Sign in to set up your organization and start sending."
      ),
      prefilledEmail: emailFieldValue(),
      signUpPrompt: screen.queryByText("New to Mailquilt?", { exact: false }),
    }).toStrictEqual({
      bannerDescription: expect.anything(),
      createAccountLink: null,
      headingDescription: expect.anything(),
      prefilledEmail: "ada@example.com",
      signUpPrompt: null,
    });
  });

  it("keeps the sign-up link and blank email field on standard /sign-in", async () => {
    rememberVerificationEmail("ada@example.com");

    renderAuthRouter({
      initialEntry: "/sign-in",
      session: null,
    });

    await expect(
      screen.findByRole("link", { name: "Create an account" })
    ).resolves.toBeDefined();
    expect(emailFieldValue()).toBe("");
  });
});
