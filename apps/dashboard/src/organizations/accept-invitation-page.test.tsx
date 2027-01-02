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
import { SignedOutOnly } from "../layout/session-gates.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { AcceptInvitationPage } from "./accept-invitation-page.tsx";
import { organizationsQueryKey } from "./organizations.tsx";
import {
  readPendingInvitationToken,
  savePendingInvitationToken,
} from "./pending-invitation-token.ts";

const INSTANCE_STATUS = {
  hosted: false,
  imageUploadsEnabled: false,
  magicLinkEnabled: true,
  setUp: true,
  signUp: "invite-only",
  socialProviders: { github: false, google: false },
  publicPagesOrigin: null,
  telemetryEnvDisabled: false,
  securityLogRetentionDays: 365,
  trackingCnameTarget: null,
  authCaptchaProvider: "none",
  hcaptchaSiteKey: null,
  turnstileSiteKey: null,
} as const;

const SignInStandIn = () => {
  const { href } = useLocation();

  return (
    <SignedOutOnly redirectTo="/">
      <div>Sign in landed: {href}</div>
    </SignedOutOnly>
  );
};

const renderInvite = (
  token: string | undefined,
  queryClient = createTestQueryClient()
) => {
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

describe("Accept invitation page", () => {
  it("shows missing token message when no token is present", async () => {
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(null)),
      http.get("*/api/instance", () => HttpResponse.json(INSTANCE_STATUS))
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
      http.get("*/api/instance", () => HttpResponse.json(INSTANCE_STATUS)),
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
          brandKit: null,
          id: "org_01h455vb4pex5vsknk084sn02q",
          grievanceOfficerContact: null,
          legalFooter: null,
          privacyNoticeUrl: null,
          name: "Fernhill Coffee",
          onboardingGoal: null,
          ownBillingAccount: false,
          requireTwoFactor: false,
          trackingPrivacyProfile: "standard",
          postalAddress: null,
          preferenceCenterShowBrandLogo: true,
          preferenceCenterShowFrequency: true,
          publicArchiveDescription: null,
          publicArchiveEnabled: false,
          publicArchiveSlug: null,
          publicArchiveTitle: null,
          publicPagesDomain: null,
          publicPagesDomainLastCheck: null,
          publicPagesDomainVerifiedAt: null,
          recipientLocale: "en",
          role: "admin",
          snoozePresetsDays: [7, 30, 60],
          suspendedAt: null,
          suspendedReason: null,
          trackingDomain: null,
          trackingDomainLastCheck: null,
          trackingDomainVerifiedAt: null,
          transactionalBodyRetentionDays: 30,
        });
      })
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderInvite("signed-invite-token");

    await expect(
      screen.findByText("Join Fernhill Coffee")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }));

    await expect(screen.findByText("Home landed")).resolves.toBeDefined();
    expect(acceptedToken).toBe("signed-invite-token");
  });

  it("lets a signed-out invitee create an account and join in one step", async () => {
    let signedIn = false;

    interface AcceptNewAccountBody {
      readonly name: string;
      readonly password: string;
      readonly token: string;
    }

    let payloadReceived: AcceptNewAccountBody | null = null;

    server.use(
      http.get("*/api/auth/get-session", () =>
        signedIn
          ? HttpResponse.json({
              session: { id: "s", token: "t" },
              user: {
                email: "priya@fernhillcoffee.com",
                id: "u",
                instanceAdmin: false,
                name: "Priya Nair",
              },
            })
          : HttpResponse.json(null)
      ),
      http.get("*/api/instance", () => HttpResponse.json(INSTANCE_STATUS)),
      http.get("*/api/invitations/preview", () =>
        HttpResponse.json({
          expiresAt: "2026-12-11T10:00:00.000Z",
          organizationName: "Fernhill Coffee",
          role: "admin",
        })
      ),
      http.post("*/api/invitations/accept-new-account", async ({ request }) => {
        // SAFETY: acceptNewAccount sends JSON matching the contract payload.
        payloadReceived = (await request.json()) as AcceptNewAccountBody;
        signedIn = true;

        return HttpResponse.json(
          {
            brandKit: null,
            id: "org_01h455vb4pex5vsknk084sn02q",
            grievanceOfficerContact: null,
            legalFooter: null,
            privacyNoticeUrl: null,
            name: "Fernhill Coffee",
            onboardingGoal: null,
            ownBillingAccount: false,
            requireTwoFactor: false,
            trackingPrivacyProfile: "standard",
            postalAddress: null,
            preferenceCenterShowBrandLogo: true,
            preferenceCenterShowFrequency: true,
            publicArchiveDescription: null,
            publicArchiveEnabled: false,
            publicArchiveSlug: null,
            publicArchiveTitle: null,
            publicPagesDomain: null,
            publicPagesDomainLastCheck: null,
            publicPagesDomainVerifiedAt: null,
            recipientLocale: "en",
            role: "admin",
            snoozePresetsDays: [7, 30, 60],
            suspendedAt: null,
            suspendedReason: null,
            trackingDomain: null,
            trackingDomainLastCheck: null,
            trackingDomainVerifiedAt: null,
            transactionalBodyRetentionDays: 30,
          },
          { status: 201 }
        );
      })
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderInvite("signed-invite-token");

    fireEvent.change(await screen.findByLabelText("Your name"), {
      target: { value: "  Priya Nair  " },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "strong-invite-password-987" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Create account and join" })
    );

    await expect(screen.findByText("Home landed")).resolves.toBeDefined();
    expect(payloadReceived).toStrictEqual({
      name: "Priya Nair",
      password: "strong-invite-password-987",
      token: "signed-invite-token",
    });
  });

  it("hands off to /sign-in?next=/invitations/accept without putting the token in the URL when an account already exists", async () => {
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(null)),
      http.get("*/api/instance", () => HttpResponse.json(INSTANCE_STATUS)),
      http.get("*/api/invitations/preview", () =>
        HttpResponse.json({
          expiresAt: "2026-12-11T10:00:00.000Z",
          organizationName: "Fernhill Coffee",
          role: "member",
        })
      ),
      http.post("*/api/invitations/accept-new-account", () =>
        HttpResponse.json({ _tag: "AccountAlreadyExists" }, { status: 409 })
      )
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderInvite("signed-invite-token");

    fireEvent.change(await screen.findByLabelText("Your name"), {
      target: { value: "Priya Nair" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "strong-invite-password-987" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Create account and join" })
    );

    await expect(
      screen.findByText("An account already exists for this email address")
    ).resolves.toBeDefined();

    const signInButton = screen.getByRole("button", {
      name: "Sign in to accept",
    });

    expect(document.activeElement).toBe(signInButton);
    expect(screen.queryByText(/Create your account below/u)).toBeNull();

    fireEvent.click(signInButton);

    await expect(
      screen.findByText("Sign in landed: /sign-in?next=%2Finvitations%2Faccept")
    ).resolves.toBeDefined();
    expect(readPendingInvitationToken()).toBe("signed-invite-token");
  });

  it("redirects a signed-in user to / when no invitation token is in the URL or sessionStorage", async () => {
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
      http.get("*/api/instance", () => HttpResponse.json(INSTANCE_STATUS))
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderInvite(undefined);

    await expect(screen.findByText("Home landed")).resolves.toBeDefined();
  });

  it("shows a retry error state when install status fails for a signed-out invitee", async () => {
    let available = false;

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(null)),
      http.get("*/api/instance", () =>
        available
          ? HttpResponse.json(INSTANCE_STATUS)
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
      screen.getByText("Mailquilt couldn’t load sign-up settings")
    ).toBeDefined();
    expect(screen.queryByLabelText("Your name")).toBeNull();

    available = true;
    fireEvent.click(retry);

    await expect(screen.findByLabelText("Your name")).resolves.toBeDefined();
  });

  it("reads the remembered token after returning from sign-in without a token query param", async () => {
    savePendingInvitationToken("remembered-invite-token");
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
      http.get("*/api/instance", () => HttpResponse.json(INSTANCE_STATUS)),
      http.get("*/api/invitations/preview", ({ request }) => {
        const url = new URL(request.url);
        expect(url.searchParams.get("token")).toBe("remembered-invite-token");

        return HttpResponse.json({
          expiresAt: "2026-12-11T10:00:00.000Z",
          organizationName: "Fernhill Coffee",
          role: "admin",
        });
      }),
      http.post("*/api/invitations/accept", async ({ request }) => {
        // SAFETY: acceptInvitation sends the invitation token as JSON.
        acceptedToken = ((await request.json()) as { token: string }).token;

        return HttpResponse.json({
          brandKit: null,
          id: "org_01h455vb4pex5vsknk084sn02q",
          grievanceOfficerContact: null,
          legalFooter: null,
          privacyNoticeUrl: null,
          name: "Fernhill Coffee",
          onboardingGoal: null,
          ownBillingAccount: false,
          requireTwoFactor: false,
          trackingPrivacyProfile: "standard",
          postalAddress: null,
          preferenceCenterShowBrandLogo: true,
          preferenceCenterShowFrequency: true,
          publicArchiveDescription: null,
          publicArchiveEnabled: false,
          publicArchiveSlug: null,
          publicArchiveTitle: null,
          publicPagesDomain: null,
          publicPagesDomainLastCheck: null,
          publicPagesDomainVerifiedAt: null,
          recipientLocale: "en",
          role: "admin",
          snoozePresetsDays: [7, 30, 60],
          suspendedAt: null,
          suspendedReason: null,
          trackingDomain: null,
          trackingDomainLastCheck: null,
          trackingDomainVerifiedAt: null,
          transactionalBodyRetentionDays: 30,
        });
      })
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderInvite(undefined);

    fireEvent.click(
      await screen.findByRole("button", { name: "Accept invitation" })
    );

    await expect(screen.findByText("Home landed")).resolves.toBeDefined();
    expect(acceptedToken).toBe("remembered-invite-token");
    expect(readPendingInvitationToken()).toBeNull();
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
      http.get("*/api/instance", () => HttpResponse.json(INSTANCE_STATUS)),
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
        loader: screen.queryByRole("status", { name: "Loading" }),
        namedBusy:
          screen.queryByRole("button", { name: "Trying again…" }) === retry,
      }))
      .toStrictEqual({
        active: true,
        busy: "true",
        loader: null,
        namedBusy: true,
      });

    Effect.runSync(Deferred.succeed(releaseRetry, undefined));

    await expect(
      screen.findByRole("button", { name: "Accept invitation" })
    ).resolves.toBeDefined();
  });

  it("shows an error alert when signing out to switch accounts fails", async () => {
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
      http.get("*/api/instance", () => HttpResponse.json(INSTANCE_STATUS)),
      http.get("*/api/invitations/preview", () =>
        HttpResponse.json({
          expiresAt: "2026-12-11T10:00:00.000Z",
          organizationName: "Fernhill Coffee",
          role: "admin",
        })
      ),
      http.post("*/api/auth/sign-out", () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      )
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderInvite("signed-invite-token");

    fireEvent.click(
      await screen.findByRole("button", { name: "Use a different account" })
    );

    await expect(
      screen.findByText(
        "Couldn’t sign out. Check your connection, then try again."
      )
    ).resolves.toBeDefined();
  });

  it("routes to /sign-in?next=/invitations/accept and remembers the token when switching accounts", async () => {
    let signedIn = true;

    localStorage.setItem("mailquilt.organization", "org_123");
    sessionStorage.setItem("mailquilt.organization", "org_123");
    sessionStorage.setItem(
      "mailquilt.verificationEmail",
      "wrong@fernhillcoffee.com"
    );

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json(
          signedIn
            ? {
                session: { id: "s", token: "t" },
                user: {
                  email: "wrong@fernhillcoffee.com",
                  id: "u",
                  instanceAdmin: false,
                  name: "Wrong User",
                },
              }
            : null
        )
      ),
      http.get("*/api/instance", () => HttpResponse.json(INSTANCE_STATUS)),
      http.get("*/api/invitations/preview", () =>
        HttpResponse.json({
          expiresAt: "2026-12-11T10:00:00.000Z",
          organizationName: "Fernhill Coffee",
          role: "admin",
        })
      ),
      http.post("*/api/auth/sign-out", () => {
        signedIn = false;

        return HttpResponse.json({ success: true });
      })
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderInvite("switch-invite-token");

    fireEvent.click(
      await screen.findByRole("button", { name: "Use a different account" })
    );

    await expect(
      screen.findByText("Sign in landed: /sign-in?next=%2Finvitations%2Faccept")
    ).resolves.toBeDefined();
    expect({
      homeLanded: screen.queryByText("Home landed"),
      localOrg: localStorage.getItem("mailquilt.organization"),
      pendingToken: readPendingInvitationToken(),
      sessionOrg: sessionStorage.getItem("mailquilt.organization"),
      verificationEmail: sessionStorage.getItem("mailquilt.verificationEmail"),
    }).toStrictEqual({
      homeLanded: null,
      localOrg: null,
      pendingToken: "switch-invite-token",
      sessionOrg: null,
      verificationEmail: null,
    });
  });

  it("keeps signed-in actions disabled behind loading state while post-accept invalidation finishes", async () => {
    const { promise: pendingOrgs, resolve: releaseOrgs } =
      Promise.withResolvers<undefined>();

    let acceptCalls = 0;

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: { expiresAt: "2026-12-31T00:00:00.000Z", id: "s1" },
          user: {
            email: "maya@fernhillcoffee.com",
            id: "u1",
            instanceAdmin: false,
            name: "Maya",
          },
        })
      ),
      http.get("*/api/instance", () => HttpResponse.json(INSTANCE_STATUS)),
      http.get("*/api/invitations/preview", () =>
        HttpResponse.json({
          expiresAt: "2026-12-11T10:00:00.000Z",
          organizationName: "Fernhill Coffee",
          role: "admin",
        })
      ),
      http.post("*/api/invitations/accept", () => {
        acceptCalls += 1;

        return HttpResponse.json({
          brandKit: null,
          id: "org_01h455vb4pex5vsknk084sn02q",
          grievanceOfficerContact: null,
          legalFooter: null,
          privacyNoticeUrl: null,
          name: "Fernhill Coffee",
          onboardingGoal: null,
          ownBillingAccount: false,
          requireTwoFactor: false,
          trackingPrivacyProfile: "standard",
          postalAddress: null,
          preferenceCenterShowBrandLogo: true,
          preferenceCenterShowFrequency: true,
          publicArchiveDescription: null,
          publicArchiveEnabled: false,
          publicArchiveSlug: null,
          publicArchiveTitle: null,
          publicPagesDomain: null,
          publicPagesDomainLastCheck: null,
          publicPagesDomainVerifiedAt: null,
          recipientLocale: "en",
          role: "admin",
          snoozePresetsDays: [7, 30, 60],
          suspendedAt: null,
          suspendedReason: null,
          trackingDomain: null,
          trackingDomainLastCheck: null,
          trackingDomainVerifiedAt: null,
          transactionalBodyRetentionDays: 30,
        });
      }),
      http.get("*/api/organizations", async () => {
        await pendingOrgs;

        return HttpResponse.json([]);
      })
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderInvite("signed-in-token");

    fireEvent.click(
      await screen.findByRole("button", { name: "Accept invitation" })
    );

    await expect.poll(() => acceptCalls).toBe(1);
    await expect
      .poll(() => ({
        acceptButton: screen.queryByRole("button", {
          name: "Accept invitation",
        }),
        switchButton: screen.queryByRole("button", {
          name: "Use a different account",
        }),
      }))
      .toStrictEqual({ acceptButton: null, switchButton: null });

    releaseOrgs(undefined);
    await screen.findByText("Home landed");
  });

  it("inserts the joined organization into the cached organizations list immediately even when the query is inactive", async () => {
    const joinedOrg = {
      brandKit: null,
      id: "org_01h455vb4pex5vsknk084sn02q",
      grievanceOfficerContact: null,
      legalFooter: null,
      privacyNoticeUrl: null,
      name: "Fernhill Coffee",
      onboardingGoal: null,
      ownBillingAccount: false,
      requireTwoFactor: false,
      trackingPrivacyProfile: "standard",
      postalAddress: null,
      preferenceCenterShowBrandLogo: true,
      preferenceCenterShowFrequency: true,
      publicArchiveDescription: null,
      publicArchiveEnabled: false,
      publicArchiveSlug: null,
      publicArchiveTitle: null,
      publicPagesDomain: null,
      publicPagesDomainLastCheck: null,
      publicPagesDomainVerifiedAt: null,
      recipientLocale: "en",
      role: "admin",
      snoozePresetsDays: [7, 30, 60],
      suspendedAt: null,
      suspendedReason: null,
      trackingDomain: null,
      trackingDomainLastCheck: null,
      trackingDomainVerifiedAt: null,
      transactionalBodyRetentionDays: 30,
    } as const;

    const queryClient = createTestQueryClient();

    queryClient.setQueryData(organizationsQueryKey("u1"), [
      {
        ...joinedOrg,
        id: "org_01h455vb4pex5vsknk084sn000",
        name: "Existing Org",
      },
    ]);

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: { id: "s1", userId: "u1" },
          user: {
            email: "maya@fernhillcoffee.com",
            id: "u1",
            instanceAdmin: false,
            name: "Maya",
          },
        })
      ),
      http.get("*/api/instance", () => HttpResponse.json(INSTANCE_STATUS)),
      http.get("*/api/invitations/preview", () =>
        HttpResponse.json({
          expiresAt: "2026-12-11T10:00:00.000Z",
          organizationName: "Fernhill Coffee",
          role: "admin",
        })
      ),
      http.post("*/api/invitations/accept", () => HttpResponse.json(joinedOrg))
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderInvite("signed-in-token", queryClient);

    fireEvent.click(
      await screen.findByRole("button", { name: "Accept invitation" })
    );

    await screen.findByText("Home landed");

    const cached = queryClient.getQueryData<readonly { readonly id: string }[]>(
      organizationsQueryKey("u1")
    );

    expect(cached?.map((org) => org.id)).toStrictEqual([
      "org_01h455vb4pex5vsknk084sn000",
      joinedOrg.id,
    ]);
  });
});
