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
  invited = false,
  signUp,
}: {
  readonly invited?: boolean;
  readonly signUp: "invite-only" | "open";
}) => {
  server.use(
    http.get("*/api/instance", () =>
      HttpResponse.json({
        hosted: false,
        magicLinkEnabled: false,
        setUp: true,
        signUp,
        socialProviders: { github: false, google: false },
        turnstileSiteKey: null,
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
      initialEntries: [invited ? "/sign-up?invited=1" : "/sign-up"],
    }),
    routeTree: root.addChildren([
      signedOut.addChildren([
        createRoute({
          component: () => <SignUpPage invited={invited} />,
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

const fillAndSubmit = (email = "ada@example.com") => {
  fireEvent.change(screen.getByLabelText("Your name"), {
    target: { value: "Ada" },
  });
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: email },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "correct horse battery staple" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
};

describe("sign-up page", () => {
  it("shows sign-up closed for uninvited visitors on an invite-only install", async () => {
    renderSignUp({ invited: false, signUp: "invite-only" });

    await expect(
      screen.findByRole("heading", { name: "Sign-up is closed" })
    ).resolves.toBeDefined();
    expect(screen.queryByLabelText("Email")).toBeNull();
  });

  it("lets an invited visitor create an account on an invite-only install", async () => {
    server.use(
      http.post("*/api/auth/sign-up/email", () =>
        HttpResponse.json({ token: null, user: {} })
      )
    );

    renderSignUp({ invited: true, signUp: "invite-only" });

    await expect(
      screen.findByRole("heading", { name: "Create your account" })
    ).resolves.toBeDefined();
    expect(
      screen.getByText("Use the email address your invitation was sent to.")
    ).toBeDefined();

    fillAndSubmit("invited@example.com");

    await expect(
      screen.findByText("Check your inbox: invited@example.com")
    ).resolves.toBeDefined();
  });

  it("shows the sign-up closed error when an uninvited email submits via the invited flow", async () => {
    server.use(
      http.post("*/api/auth/sign-up/email", () =>
        HttpResponse.json(
          {
            code: "SIGN_UP_CLOSED",
            message: "Sign-up is invite-only on this Mailquilt.",
          },
          { status: 403 }
        )
      )
    );

    renderSignUp({ invited: true, signUp: "invite-only" });
    await screen.findByLabelText("Email");
    fillAndSubmit("stranger@example.com");

    await expect(
      screen.findByText(
        "Sign-up has just closed on this Mailquilt. Ask the person who runs it to give you access."
      )
    ).resolves.toBeDefined();
  });

  it("shows the standard sign-up copy on an open install", async () => {
    renderSignUp({ invited: false, signUp: "open" });

    await expect(
      screen.findByText(
        "It takes a minute. You’ll confirm your email address to finish."
      )
    ).resolves.toBeDefined();
  });
});
