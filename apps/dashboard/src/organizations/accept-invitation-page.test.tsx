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
import { fireEvent, render, screen } from "@testing-library/react";
import { Deferred, Effect } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { authClient } from "../auth/auth-client.ts";
import { RouterLink } from "../layout/router-link.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { AcceptInvitationPage } from "./accept-invitation-page.tsx";

const SignUpStandIn = () => {
  const { href } = useLocation();

  return <div>Sign up landed: {href}</div>;
};

const renderInvite = (token: string | undefined) => {
  const root = createRootRoute({ component: Outlet });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ["/invitations/accept"] }),
    routeTree: root.addChildren([
      createRoute({
        component: () => <AcceptInvitationPage token={token} />,
        getParentRoute: () => root,
        path: "/invitations/accept",
      }),
      createRoute({
        component: () => <div>Home landed</div>,
        getParentRoute: () => root,
        path: "/",
      }),
      createRoute({
        component: SignUpStandIn,
        getParentRoute: () => root,
        path: "/sign-up",
      }),
    ]),
  });

  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <LinkProvider component={RouterLink}>
        <Toasty>
          <RouterProvider router={router} />
        </Toasty>
      </LinkProvider>
    </QueryClientProvider>
  );
};

describe("Accept invitation page", () => {
  it("shows missing token message when no token is present", async () => {
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(null))
    );
    renderInvite(undefined);

    await expect(
      screen.findByText("Invitation not found")
    ).resolves.toBeDefined();
  });

  it("previews the invitation and lets a signed-in user accept it", async () => {
    let acceptedToken: unknown;

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: { id: "s", token: "t" },
          user: {
            email: "alex@fernhillcoffee.com",
            id: "u",
            instanceAdmin: false,
            name: "Alex",
          },
        })
      ),
      http.get("*/api/invitations/preview", () =>
        HttpResponse.json({
          expiresAt: "2026-12-11T10:00:00.000Z",
          organizationName: "Fernhill Coffee",
          role: "admin",
        })
      ),
      http.post("*/api/invitations/accept", async ({ request }) => {
        // SAFETY: acceptInvitation sends the invitation token as JSON.
        acceptedToken = ((await request.json()) as { token: string }).token;

        return HttpResponse.json({
          id: "org_01h455vb4pex5vsknk084sn02q",
          name: "Fernhill Coffee",
          postalAddress: null,
          role: "admin",
          suspendedAt: null,
          suspendedReason: null,
          trackingDomain: null,
        });
      })
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderInvite("signed-invite-token");

    await expect(
      screen.findByText("Join Fernhill Coffee")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }));

    await expect.poll(() => acceptedToken).toBe("signed-invite-token");
    await expect(screen.findByText("Home landed")).resolves.toBeDefined();
  });

  it("links a signed-out invitee to /sign-up?invited=1 without putting the token in the URL", async () => {
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(null)),
      http.get("*/api/invitations/preview", () =>
        HttpResponse.json({
          expiresAt: "2026-12-11T10:00:00.000Z",
          organizationName: "Fernhill Coffee",
          role: "member",
        })
      )
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderInvite("signed-invite-token");

    const createAccountLink = await screen.findByRole("link", {
      name: "Create an account",
    });

    expect(createAccountLink.getAttribute("href")).toBe("/sign-up?invited=1");

    fireEvent.click(createAccountLink);

    await expect(
      screen.findByText("Sign up landed: /sign-up?invited=1")
    ).resolves.toBeDefined();
  });

  it("shows a retry error state instead of signed-out links when the session check fails", async () => {
    let available = false;

    server.use(
      http.get("*/api/auth/get-session", () =>
        available
          ? HttpResponse.json({
              session: { id: "s", token: "t" },
              user: {
                email: "alex@fernhillcoffee.com",
                id: "u",
                instanceAdmin: false,
                name: "Alex",
              },
            })
          : HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      ),
      http.get("*/api/invitations/preview", () =>
        HttpResponse.json({
          expiresAt: "2026-12-11T10:00:00.000Z",
          organizationName: "Fernhill Coffee",
          role: "admin",
        })
      )
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderInvite("signed-invite-token");

    const retry = await screen.findByRole("button", { name: "Try again" });

    expect(
      screen.getByText("Mailquilt couldn’t check your session")
    ).toBeDefined();
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();

    available = true;
    fireEvent.click(retry);

    await expect(
      screen.findByRole("button", { name: "Accept invitation" })
    ).resolves.toBeDefined();
  });

  it("maps RateLimited through matchApiError when accepting an invitation is throttled", async () => {
    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: { id: "s", token: "t" },
          user: {
            email: "alex@fernhillcoffee.com",
            id: "u",
            instanceAdmin: false,
            name: "Alex",
          },
        })
      ),
      http.get("*/api/invitations/preview", () =>
        HttpResponse.json({
          expiresAt: "2026-12-11T10:00:00.000Z",
          organizationName: "Fernhill Coffee",
          role: "admin",
        })
      ),
      http.post("*/api/invitations/accept", () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 20 },
          { status: 429 }
        )
      )
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderInvite("signed-invite-token");

    fireEvent.click(
      await screen.findByRole("button", { name: "Accept invitation" })
    );

    await expect(
      screen.findByText("Too many requests. Wait 20 seconds and try again.")
    ).resolves.toBeDefined();
  });

  it("keeps Try again mounted and focused while retrying a failed session check on AcceptInvitationPage", async () => {
    let holdRetry = false;
    const releaseRetry = Effect.runSync(Deferred.make<undefined>());

    server.use(
      http.get("*/api/auth/get-session", async () => {
        if (!holdRetry) {
          return HttpResponse.json({ message: "Unavailable" }, { status: 503 });
        }

        await Effect.runPromise(Deferred.await(releaseRetry));

        return HttpResponse.json({
          session: { id: "s", token: "t" },
          user: {
            email: "alex@fernhillcoffee.com",
            id: "u",
            instanceAdmin: false,
            name: "Alex",
          },
        });
      }),
      http.get("*/api/invitations/preview", () =>
        HttpResponse.json({
          expiresAt: "2026-12-11T10:00:00.000Z",
          organizationName: "Fernhill Coffee",
          role: "admin",
        })
      )
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderInvite("signed-invite-token");

    const retry = await screen.findByRole("button", { name: "Try again" });

    holdRetry = true;
    retry.focus();
    fireEvent.click(retry);

    await expect
      .poll(() => ({
        active: document.activeElement === retry,
        busy: retry.getAttribute("aria-busy"),
        label: retry.textContent,
        loader: screen.queryByText("Checking invitation…"),
      }))
      .toStrictEqual({
        active: true,
        busy: "true",
        label: "Trying again…",
        loader: null,
      });

    Effect.runSync(Deferred.succeed(releaseRetry, undefined));

    await expect(
      screen.findByRole("button", { name: "Accept invitation" })
    ).resolves.toBeDefined();
  });
});
