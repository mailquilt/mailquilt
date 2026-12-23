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
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { authClient } from "../auth/auth-client.ts";
import { SignInPage } from "../auth/sign-in-page.tsx";
import { SignUpPage } from "../auth/sign-up-page.tsx";
import { RouterLink } from "../layout/router-link.tsx";
import { SignedInApp } from "../layout/signed-in-app.tsx";
import { SignedOutPages } from "../layout/signed-out-pages.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { SetupPage } from "./setup-page.tsx";

const ADMIN = {
  createdAt: "2026-11-22T00:00:00.000Z",
  email: "grace@example.com",
  emailVerified: true,
  id: "u",
  image: null,
  instanceAdmin: true,
  name: "Grace",
  updatedAt: "2026-11-22T00:00:00.000Z",
};

const SESSION = {
  createdAt: "2026-11-22T00:00:00.000Z",
  expiresAt: "2026-12-22T00:00:00.000Z",
  id: "s",
  token: "t",
  updatedAt: "2026-11-22T00:00:00.000Z",
  userId: "u",
};

const InstanceSettingsStandIn = () => {
  const { state } = useLocation();

  return <p>Instance settings{state.justSetUp ? ", welcome" : ""}</p>;
};

const SignUpRouteStandIn = () => <SignUpPage />;

const renderAt = (path: string, queryClient = createTestQueryClient()) => {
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
    history: createMemoryHistory({ initialEntries: [path] }),
    routeTree: root.addChildren([
      signedOut.addChildren([
        createRoute({
          component: SetupPage,
          getParentRoute: () => signedOut,
          path: "/setup",
        }),
        createRoute({
          component: SignInPage,
          getParentRoute: () => signedOut,
          path: "/sign-in",
        }),
        createRoute({
          component: SignUpRouteStandIn,
          getParentRoute: () => signedOut,
          path: "/sign-up",
        }),
      ]),
      createRoute({
        component: () => (
          <SignedInApp>
            <p>Home</p>
          </SignedInApp>
        ),
        getParentRoute: () => root,
        path: "/",
      }),
      createRoute({
        component: () => (
          <SignedInApp>
            <InstanceSettingsStandIn />
          </SignedInApp>
        ),
        getParentRoute: () => root,
        path: "/instance",
      }),
    ]),
  });

  render(
    <QueryClientProvider client={queryClient}>
      <LinkProvider component={RouterLink}>
        <RouterProvider router={router} />
      </LinkProvider>
    </QueryClientProvider>
  );
  // WARNING: the auth client keeps one session store per module; refetch it so each test starts from its own answer.
  act(() => authClient.$store.notify("$sessionSignal"));

  return router;
};

const statusPayload = (status: {
  setUp: boolean;
  signUp: string;
  telemetryEnvDisabled?: boolean;
}) => ({
  hosted: false,
  imageUploadsEnabled: false,
  magicLinkEnabled: false,
  socialProviders: { github: false, google: false },
  publicPagesOrigin: null,
  telemetryEnvDisabled: false,
  trackingCnameTarget: null,
  turnstileSiteKey: null,
  ...status,
});

const answerStatus = (status: {
  setUp: boolean;
  signUp: string;
  telemetryEnvDisabled?: boolean;
}) =>
  server.use(
    http.get("*/api/instance", () => HttpResponse.json(statusPayload(status))),
    http.get("*/api/auth/get-session", () => HttpResponse.json(null))
  );

const fillAndSubmit = () => {
  fireEvent.change(screen.getByLabelText("Your name"), {
    target: { value: "Grace" },
  });
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "grace@example.com" },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "an instance admin's password" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create admin account" }));
};

describe("first-run setup", () => {
  it("draws a signed-out page only once the install's status is known", async () => {
    let answer: ((value: undefined) => void) | undefined;

    // oxlint-disable-next-line promise/avoid-new -- the test holds this response open and answers it itself.
    const answered = new Promise<undefined>((resolve) => {
      answer = resolve;
    });

    answerStatus({ setUp: true, signUp: "invite-only" });
    server.use(
      http.get("*/api/instance", async () => {
        await answered;

        return HttpResponse.json(
          statusPayload({
            setUp: true,
            signUp: "invite-only",
          })
        );
      })
    );
    renderAt("/sign-in");

    await screen.findByRole("status");

    expect(screen.queryByText("Mailquilt is open source.")).toBeNull();

    answer?.(undefined);

    await expect(
      screen.findByRole("heading", { name: "Sign in" })
    ).resolves.toBeDefined();
    expect(screen.getByText("Mailquilt is open source.")).toBeDefined();
  });

  it("sends every signed-out page of a fresh install to setup", async () => {
    answerStatus({ setUp: false, signUp: "invite-only" });
    renderAt("/sign-in");

    await expect(
      screen.findByRole("heading", { name: "Set up this Mailquilt" })
    ).resolves.toBeDefined();
  });

  it("makes the admin, signs them in and opens Instance settings with a welcome, even after the app first saw them signed out", async () => {
    let madeAdmin: unknown;
    let signedIn = false;
    answerStatus({ setUp: false, signUp: "invite-only" });
    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json(signedIn ? { session: SESSION, user: ADMIN } : null)
      ),
      http.post("*/api/instance/setup", async ({ request }) => {
        madeAdmin = await request.json();

        return new HttpResponse(null, { status: 204 });
      }),
      http.post("*/api/auth/sign-in/email", () => {
        signedIn = true;

        return HttpResponse.json({ redirect: false, token: "t", user: ADMIN });
      }),
      http.get("*/api/organizations", () => HttpResponse.json([]))
    );
    renderAt("/");
    await screen.findByLabelText("Your name");
    fillAndSubmit();

    await expect(
      screen.findByText("Instance settings, welcome")
    ).resolves.toBeDefined();
    expect(madeAdmin).toStrictEqual({
      email: "grace@example.com",
      name: "Grace",
      password: "an instance admin's password",
      telemetryEnabled: true,
    });
  });

  it("lets a self-hoster opt out of anonymous telemetry during setup and hides the checkbox in hosted mode", async () => {
    let madeAdmin: unknown;
    answerStatus({ setUp: false, signUp: "invite-only" });
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(null)),
      http.post("*/api/instance/setup", async ({ request }) => {
        madeAdmin = await request.json();

        return new HttpResponse(null, { status: 204 });
      }),
      http.post("*/api/auth/sign-in/email", () =>
        HttpResponse.json(
          { code: "INVALID", message: "try again" },
          { status: 401 }
        )
      )
    );

    renderAt("/setup");

    const checkbox = await screen.findByRole("checkbox", {
      name: "Send anonymous usage telemetry",
    });

    expect(checkbox.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByText("Send anonymous usage telemetry"));
    expect(checkbox.getAttribute("aria-checked")).toBe("false");
    fillAndSubmit();

    await expect(
      screen.findByRole("heading", { name: "Sign in" })
    ).resolves.toBeDefined();
    expect(madeAdmin).toStrictEqual({
      email: "grace@example.com",
      name: "Grace",
      password: "an instance admin's password",
      telemetryEnabled: false,
    });

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({
          ...statusPayload({
            setUp: false,
            signUp: "open",
          }),
          hosted: true,
        })
      )
    );
    renderAt("/setup");
    await screen.findByLabelText("Your name");
    expect(
      screen.queryByRole("checkbox", { name: "Send anonymous usage telemetry" })
    ).toBeNull();
  });

  it("isn't sent back to setup by a status answer that left before setup finished", async () => {
    let statusRequests = 0;
    let answerLate: ((value: undefined) => void) | undefined;

    // oxlint-disable-next-line promise/avoid-new -- the test holds the late status answer open and releases it itself.
    const lateAnswer = new Promise<undefined>((resolve) => {
      answerLate = resolve;
    });

    const queryClient = createTestQueryClient();
    answerStatus({ setUp: false, signUp: "invite-only" });
    server.use(
      http.get("*/api/instance", async () => {
        statusRequests += 1;

        if (statusRequests > 1) {
          await lateAnswer;
        }

        return HttpResponse.json(
          statusPayload({
            setUp: false,
            signUp: "invite-only",
          })
        );
      }),
      http.post(
        "*/api/instance/setup",
        () => new HttpResponse(null, { status: 204 })
      ),
      http.post("*/api/auth/sign-in/email", () =>
        HttpResponse.json(
          { code: "TOO_MANY_REQUESTS", message: "Too many requests" },
          { status: 429 }
        )
      )
    );
    renderAt("/setup", queryClient);
    await screen.findByLabelText("Your name");

    void queryClient.refetchQueries({ queryKey: ["instance"] });
    await expect.poll(() => statusRequests).toBe(2);
    fillAndSubmit();
    await screen.findByRole("heading", { name: "Sign in" });

    answerLate?.(undefined);
    await expect.poll(() => queryClient.isFetching()).toBe(0);
    await act(() => lateAnswer);

    expect(screen.getByRole("heading", { name: "Sign in" })).toBeDefined();
    expect(screen.queryByLabelText("Your name")).toBeNull();
  });

  it("sends the new admin to sign in, saying their account is ready, when its own sign-in fails", async () => {
    answerStatus({ setUp: false, signUp: "invite-only" });
    server.use(
      http.post(
        "*/api/instance/setup",
        () => new HttpResponse(null, { status: 204 })
      ),
      http.post("*/api/auth/sign-in/email", () =>
        HttpResponse.json(
          { code: "TOO_MANY_REQUESTS", message: "Too many requests" },
          { status: 429 }
        )
      )
    );
    renderAt("/setup");
    await screen.findByLabelText("Your name");
    fillAndSubmit();

    await expect(
      screen.findByText(
        "Your admin account is ready. Sign in with it to continue."
      )
    ).resolves.toBeDefined();
  });

  it("sends the new admin to sign in, saying their account is ready, when the network drops during its own sign-in", async () => {
    answerStatus({ setUp: false, signUp: "invite-only" });
    server.use(
      http.post(
        "*/api/instance/setup",
        () => new HttpResponse(null, { status: 204 })
      ),
      http.post("*/api/auth/sign-in/email", () => HttpResponse.error())
    );
    renderAt("/setup");
    await screen.findByLabelText("Your name");
    fillAndSubmit();

    await expect(
      screen.findByText(
        "Your admin account is ready. Sign in with it to continue."
      )
    ).resolves.toBeDefined();
  });

  it("says when someone else finished setup first, and offers sign-in", async () => {
    answerStatus({ setUp: false, signUp: "invite-only" });
    server.use(
      http.post("*/api/instance/setup", () =>
        HttpResponse.json({ _tag: "SetupClosed" }, { status: 409 })
      )
    );
    renderAt("/setup");
    await screen.findByLabelText("Your name");
    fillAndSubmit();

    await expect(
      screen.findByText("Someone else just finished setup.")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await expect(
      screen.findByRole("heading", { name: "Sign in" })
    ).resolves.toBeDefined();
  });

  it("sends anyone who reaches setup after it has run to sign in", async () => {
    answerStatus({ setUp: true, signUp: "invite-only" });
    renderAt("/setup");

    await expect(
      screen.findByRole("heading", { name: "Sign in" })
    ).resolves.toBeDefined();
  });

  it("closes sign-up, and offers no new account at sign-in, while the install is invite-only", async () => {
    answerStatus({ setUp: true, signUp: "invite-only" });
    renderAt("/sign-up");

    await expect(
      screen.findByRole("heading", { name: "Sign-up is closed" })
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("link", { name: "Sign in" }));
    await screen.findByRole("heading", { name: "Sign in" });

    expect(
      screen.queryByRole("link", { name: "Create an account" })
    ).toBeNull();
  });

  it("offers a new account at sign-in while sign-up is open", async () => {
    answerStatus({ setUp: true, signUp: "open" });
    renderAt("/sign-in");

    await expect(
      screen.findByRole("link", { name: "Create an account" })
    ).resolves.toBeDefined();
  });

  it("keeps Try again focused while retrying a failed install status check", async () => {
    let attempts = 0;
    let releaseRetry: ((value: undefined) => void) | undefined;

    // oxlint-disable-next-line promise/avoid-new -- the test holds the retry response open and releases it itself.
    const retryReady = new Promise<undefined>((resolve) => {
      releaseRetry = resolve;
    });

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(null)),
      http.get("*/api/instance", async () => {
        attempts += 1;

        if (attempts <= 2) {
          return HttpResponse.json({ message: "Unavailable" }, { status: 503 });
        }

        await retryReady;

        return HttpResponse.json(
          statusPayload({
            setUp: true,
            signUp: "invite-only",
          })
        );
      })
    );

    const queryClient = createTestQueryClient({ retry: true });

    renderAt("/sign-in", queryClient);

    const retry = await screen.findByRole("button", { name: "Try again" });

    retry.focus();
    expect(document.activeElement).toBe(retry);

    fireEvent.click(retry);

    await expect.poll(() => attempts).toBe(3);
    expect(screen.queryByRole("status")).toBeNull();
    expect(document.activeElement).toBe(retry);

    releaseRetry?.(undefined);

    await expect(
      screen.findByRole("heading", { name: "Sign in" })
    ).resolves.toBeDefined();
  });

  it("shows a clear message when first-run setup rejects a compromised password", async () => {
    answerStatus({ setUp: false, signUp: "invite-only" });
    server.use(
      http.post("*/api/instance/setup", () =>
        HttpResponse.json({ _tag: "PasswordCompromised" }, { status: 400 })
      )
    );
    renderAt("/setup");
    await screen.findByLabelText("Your name");
    fillAndSubmit();

    await expect(
      screen.findByText(
        "This password has appeared in a data breach. Choose a different password."
      )
    ).resolves.toBeDefined();
    expect(
      screen.queryByText(
        "Mailquilt couldn’t be reached. Check your connection, then try again."
      )
    ).toBeNull();
  });

  it("requires Turnstile on hosted first-run setup and forwards x-turnstile-token to post-setup sign-in", async () => {
    let setupCalls = 0;
    let capturedSignInToken: string | null = null;
    let signedIn = false;
    let widgetCallback: ((token: string) => void) | undefined;

    window.turnstile = {
      remove: () => {},
      render: (_container, options) => {
        widgetCallback = options.callback;

        return "setup-widget-1";
      },
      reset: () => {},
    };

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({
          hosted: true,
          imageUploadsEnabled: false,
          magicLinkEnabled: false,
          setUp: false,
          signUp: "open",
          socialProviders: { github: false, google: false },
          publicPagesOrigin: null,
          telemetryEnvDisabled: false,
          trackingCnameTarget: null,
          turnstileSiteKey: "0x4HOSTEDSETUPKEY",
        })
      ),
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json(signedIn ? { session: SESSION, user: ADMIN } : null)
      ),
      http.post("*/api/instance/setup", () => {
        setupCalls += 1;

        return new HttpResponse(null, { status: 204 });
      }),
      http.post("*/api/auth/sign-in/email", ({ request }) => {
        capturedSignInToken = request.headers.get("x-turnstile-token");
        signedIn = true;

        return HttpResponse.json({ redirect: false, token: "t", user: ADMIN });
      }),
      http.get("*/api/organizations", () => HttpResponse.json([]))
    );

    try {
      renderAt("/setup");
      await screen.findByLabelText("Your name");
      fillAndSubmit();

      await expect(
        screen.findByText("Complete the verification challenge and try again.")
      ).resolves.toBeDefined();
      expect(setupCalls).toBe(0);

      widgetCallback?.("hosted-setup-turnstile-token");
      fireEvent.click(
        screen.getByRole("button", { name: "Create admin account" })
      );

      await expect(
        screen.findByText("Instance settings, welcome")
      ).resolves.toBeDefined();
      expect(setupCalls).toBe(1);
      expect(capturedSignInToken).toBe("hosted-setup-turnstile-token");
    } finally {
      delete window.turnstile;
    }
  });

  it("sends the new admin to sign in when post-setup session refresh returns no session or fails", async () => {
    let signedIn = false;
    let sessionAvailable = false;

    answerStatus({ setUp: false, signUp: "invite-only" });
    server.use(
      http.get("*/api/auth/get-session", () => {
        if (!signedIn) {
          return HttpResponse.json(null);
        }

        if (!sessionAvailable) {
          return HttpResponse.json({ message: "Unavailable" }, { status: 503 });
        }

        return HttpResponse.json(null);
      }),
      http.post(
        "*/api/instance/setup",
        () => new HttpResponse(null, { status: 204 })
      ),
      http.post("*/api/auth/sign-in/email", () => {
        signedIn = true;

        return HttpResponse.json({ redirect: false, token: "t", user: ADMIN });
      })
    );
    renderAt("/setup");
    await screen.findByLabelText("Your name");
    fillAndSubmit();

    await expect(
      screen.findByText("Mailquilt couldn’t check your session")
    ).resolves.toBeDefined();
    expect(screen.queryByText("Instance settings, welcome")).toBeNull();

    // WARNING: let Better Auth's 10ms post-sign-in $sessionSignal settle before retrying so a late 503 cannot detach the button.
    await delay(25);
    const retry = await screen.findByRole("button", { name: "Try again" });

    sessionAvailable = true;
    fireEvent.click(retry);

    await expect(
      screen.findByText(
        "Your admin account is ready. Sign in with it to continue."
      )
    ).resolves.toBeDefined();
  });

  it("opens Instance settings when get-session has network latency and Better Auth's signal races refreshSession", async () => {
    let signedIn = false;
    let inFlightSignedInFetches = 0;

    answerStatus({ setUp: false, signUp: "invite-only" });
    server.use(
      http.get("*/api/auth/get-session", async () => {
        if (signedIn) {
          inFlightSignedInFetches += 1;

          try {
            await delay(25);

            return HttpResponse.json({ session: SESSION, user: ADMIN });
          } finally {
            inFlightSignedInFetches -= 1;
          }
        }

        return HttpResponse.json(null);
      }),
      http.post(
        "*/api/instance/setup",
        () => new HttpResponse(null, { status: 204 })
      ),
      http.post("*/api/auth/sign-in/email", () => {
        signedIn = true;

        return HttpResponse.json({ redirect: false, token: "t", user: ADMIN });
      }),
      http.get("*/api/organizations", () => HttpResponse.json([]))
    );
    renderAt("/");
    await screen.findByLabelText("Your name");
    fillAndSubmit();

    await expect(
      screen.findByText("Instance settings, welcome")
    ).resolves.toBeDefined();

    // WARNING: let Better Auth's 10ms post-sign-in $sessionSignal refetch settle before afterEach so it cannot leak an authenticated session into the next test.
    await delay(20);
    await expect.poll(() => inFlightSignedInFetches).toBe(0);
  });

  it("sets and clears the twoFactorRedirect search parameter around the two-factor sign-in step", async () => {
    answerStatus({ setUp: true, signUp: "invite-only" });
    server.use(
      http.post("*/api/auth/sign-in/email", () =>
        HttpResponse.json({ twoFactorRedirect: true })
      )
    );

    const router = renderAt("/sign-in");

    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "grace@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "an instance admin's password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await screen.findByLabelText("Verification code");
    await expect
      .poll(() => router.state.location.searchStr)
      .toBe("?twoFactorRedirect=true");

    fireEvent.click(screen.getByRole("button", { name: "Back to sign in" }));

    await screen.findByLabelText("Email");
    await expect.poll(() => router.state.location.searchStr).toBe("");
  });

  it("shows an env-disabled notice instead of a checked telemetry toggle when telemetryEnvDisabled is true", async () => {
    answerStatus({
      setUp: false,
      signUp: "invite-only",
      telemetryEnvDisabled: true,
    });
    server.use(http.get("*/api/organizations", () => HttpResponse.json([])));

    renderAt("/");

    await expect(
      screen.findByText("Anonymous usage telemetry is disabled")
    ).resolves.toBeDefined();
    expect(
      screen.queryByRole("checkbox", { name: "Send anonymous usage telemetry" })
    ).toBeNull();
    expect(screen.getByText("DISABLE_TELEMETRY")).toBeDefined();
  });
});
