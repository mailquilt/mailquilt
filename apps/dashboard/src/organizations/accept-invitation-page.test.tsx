import { LinkProvider, Toasty } from "@cloudflare/kumo";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { authClient } from "../auth/auth-client.ts";
import { RouterLink } from "../layout/router-link.tsx";
import { AcceptInvitationPage } from "./accept-invitation-page.tsx";

const api = setupServer();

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
    ]),
  });

  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <LinkProvider component={RouterLink}>
        <Toasty>
          <RouterProvider router={router} />
        </Toasty>
      </LinkProvider>
    </QueryClientProvider>
  );
};

describe("Accept invitation page", () => {
  beforeAll(() => api.listen({ onUnhandledFrame: "error" }));
  afterEach(() => {
    cleanup();
    api.resetHandlers();
  });

  afterAll(() => api.close());

  it("shows missing token message when no token is present", async () => {
    api.use(http.get("*/api/auth/get-session", () => HttpResponse.json(null)));
    renderInvite(undefined);

    await expect(
      screen.findByText("Invitation not found")
    ).resolves.toBeDefined();
  });

  it("previews the invitation and lets a signed-in user accept it", async () => {
    let acceptedToken: unknown;

    api.use(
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
});
