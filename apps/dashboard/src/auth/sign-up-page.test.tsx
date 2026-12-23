import { LinkProvider } from "@cloudflare/kumo";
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
import { act, fireEvent, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { RouterLink } from "../layout/router-link.tsx";
import { SignedOutPages } from "../layout/signed-out-pages.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { authClient } from "./auth-client.ts";
import { SignUpPage } from "./sign-up-page.tsx";

const CheckYourInboxStandIn = () => {
  const { state } = useLocation();

  return <p>Check your inbox: {state.verificationEmail}</p>;
};

const renderSignUp = ({
  hosted = false,
  initialPath = "/sign-up",
  publicPagesOrigin = null,
  signUp,
  socialProviders = { github: false, google: false },
  turnstileSiteKey = null,
}: {
  readonly hosted?: boolean;
  readonly initialPath?: string;
  readonly publicPagesOrigin?: string | null;
  readonly signUp: "invite-only" | "open";
  readonly socialProviders?: {
    readonly github: boolean;
    readonly google: boolean;
  };
  readonly turnstileSiteKey?: string | null;
}) => {
  server.use(
    http.get("*/api/instance", () =>
      HttpResponse.json({
        hosted,
        imageUploadsEnabled: false,
        magicLinkEnabled: false,
        publicPagesOrigin,
        setUp: true,
        signUp,
        socialProviders,
        telemetryEnvDisabled: false,
        trackingCnameTarget: null,
        turnstileSiteKey,
      })
    ),
    http.get("*/api/auth/get-session", () => HttpResponse.json(null))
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
      initialEntries: [initialPath],
    }),
    routeTree: root.addChildren([
      signedOut.addChildren([
        createRoute({
          component: SignUpPage,
          getParentRoute: () => signedOut,
          path: "/sign-up",
        }),
        createRoute({
          component: CheckYourInboxStandIn,
          getParentRoute: () => signedOut,
          path: "/check-your-inbox",
        }),
        createRoute({
          component: () => <p>Sign in</p>,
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
};

const fillAndSubmit = (
  email = "ada@example.com",
  buttonLabel = "Create account"
) => {
  fireEvent.change(screen.getByLabelText("Your name"), {
    target: { value: "Ada" },
  });
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: email },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "correct horse battery staple" },
  });
  fireEvent.click(screen.getByRole("button", { name: buttonLabel }));
};

describe("sign-up page", () => {
  it("shows sign-up closed on an invite-only install and omits legal links", async () => {
    renderSignUp({
      hosted: true,
      publicPagesOrigin: "https://pages.mailquilt.test",
      signUp: "invite-only",
    });

    await expect(
      screen.findByRole("heading", { name: "Sign-up is closed" })
    ).resolves.toBeDefined();
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(
      screen.queryByText("By signing up, you agree to our", { exact: false })
    ).toBeNull();
  });

  it("shows the standard self-hosted sign-up copy without trial terms, social buttons, or legal links", async () => {
    server.use(
      http.post("*/api/auth/sign-up/email", () =>
        HttpResponse.json({ token: null, user: {} })
      )
    );

    renderSignUp({
      hosted: false,
      publicPagesOrigin: null,
      signUp: "open",
      socialProviders: { github: true, google: true },
    });

    await expect(
      screen.findByText(
        "It takes a minute. You’ll confirm your email address to finish."
      )
    ).resolves.toBeDefined();
    expect({
      github: screen.queryByRole("button", { name: "Continue with GitHub" }),
      google: screen.queryByRole("button", { name: "Continue with Google" }),
      legal: screen.queryByText("By signing up, you agree to our", {
        exact: false,
      }),
      trial: screen.queryByText("14-day free trial", { exact: false }),
    }).toStrictEqual({
      github: null,
      google: null,
      legal: null,
      trial: null,
    });

    fillAndSubmit("ada@example.com");

    await expect(
      screen.findByText("Check your inbox: ada@example.com")
    ).resolves.toBeDefined();
  });

  it("shows hosted trial copy, social buttons, Turnstile, and external legal links", async () => {
    const publicPagesOrigin = "https://pages.mailquilt.test";

    renderSignUp({
      hosted: true,
      publicPagesOrigin,
      signUp: "open",
      socialProviders: { github: true, google: true },
      turnstileSiteKey: "0x4HOSTEDSITEKEY",
    });

    await expect(
      screen.findByText(
        "Start your 14-day free trial. No credit card required, up to 10,000 emails and 2 organizations."
      )
    ).resolves.toBeDefined();

    expect({
      divider: screen.getByText("or with email").textContent,
      github: screen.getByRole("button", { name: "Continue with GitHub" })
        .textContent,
      google: screen.getByRole("button", { name: "Continue with Google" })
        .textContent,
      submit: screen.getByRole("button", { name: "Start 14-day free trial" })
        .textContent,
    }).toMatchObject({
      divider: "or with email",
      github: expect.stringContaining("Continue with GitHub"),
      google: expect.stringContaining("Continue with Google"),
      submit: "Start 14-day free trial",
    });

    const termsLink = screen.getByRole("link", { name: /Terms/u });
    const privacyLink = screen.getByRole("link", { name: /Privacy/u });
    const aupLink = screen.getByRole("link", { name: /Acceptable Use/u });

    const legalLinks = [
      { link: termsLink, path: "/legal/terms" },
      { link: privacyLink, path: "/legal/privacy" },
      { link: aupLink, path: "/legal/acceptable-use" },
    ].map(({ link, path }) => ({
      hasMinHeight: link.className.includes("min-h-6"),
      href: link.getAttribute("href"),
      path,
      rel: link.getAttribute("rel"),
      target: link.getAttribute("target"),
    }));

    expect(legalLinks).toStrictEqual(
      ["/legal/terms", "/legal/privacy", "/legal/acceptable-use"].map(
        (path) => ({
          hasMinHeight: true,
          href: `${publicPagesOrigin}${path}`,
          path,
          rel: "noopener noreferrer",
          target: "_blank",
        })
      )
    );
  });

  it("shows the hosted legal footer on /sign-up/ with a trailing slash", async () => {
    renderSignUp({
      hosted: true,
      initialPath: "/sign-up/",
      publicPagesOrigin: "https://pages.mailquilt.test",
      signUp: "open",
    });

    await expect(
      screen.findByText("By signing up, you agree to our", { exact: false })
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: /Terms/u }).getAttribute("href")
    ).toBe("https://pages.mailquilt.test/legal/terms");
  });

  it("omits the legal footer on hosted sign-up when publicPagesOrigin is null", async () => {
    renderSignUp({
      hosted: true,
      publicPagesOrigin: null,
      signUp: "open",
    });

    await expect(
      screen.findByRole("heading", { name: "Create your account" })
    ).resolves.toBeDefined();
    expect(
      screen.queryByText("By signing up, you agree to our", { exact: false })
    ).toBeNull();
  });
});
