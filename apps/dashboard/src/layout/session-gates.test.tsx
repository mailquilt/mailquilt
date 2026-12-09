import { Sidebar } from "@cloudflare/kumo";
import {
  QueryClientProvider,
  useMutation,
  useQuery,
} from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Deferred, Effect } from "effect";
import { delay, http, HttpResponse } from "msw";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { callApi } from "../api.ts";
import { AccountMenu } from "../auth/account-menu.tsx";
import { authClient } from "../auth/auth-client.ts";
import { SignInForm } from "../auth/sign-in-form.tsx";
import { createQueryClient } from "../router.tsx";
import { server } from "../test-setup.ts";
import { PageLoadFailed } from "./page-states.tsx";
import { SignedOutOnly, useAccount } from "./session-gates.tsx";
import { SignedInApp } from "./signed-in-app.tsx";

const SESSION = {
  session: { expiresAt: "2026-12-01T00:00:00.000Z", id: "s", userId: "u" },
  user: { email: "ada@example.com", emailVerified: true, id: "u", name: "Ada" },
};

const Home = () => {
  const account = useAccount();

  return (
    <Sidebar.Provider>
      <p>Home for {account.name}</p>
      <AccountMenu account={account} />
    </Sidebar.Provider>
  );
};

const Organizations = () => {
  const list = useQuery({
    queryFn: ({ signal }) =>
      callApi((client) => client.organizations.list(), signal),
    queryKey: ["organizations"],
  });

  const create = useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.organizations.create({ payload: { name: "Acme Weekly" } })
      ),
  });

  return (
    <>
      <p>{list.isSuccess ? "Organizations loaded" : "Loading organizations"}</p>
      <button onClick={() => create.mutate()} type="button">
        Create organization
      </button>
    </>
  );
};

const renderAt = (path: string, queryClient = createQueryClient()) => {
  const root = createRootRoute({ component: Outlet });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [path] }),
    routeTree: root.addChildren([
      createRoute({
        component: () => (
          <SignedInApp>
            <Home />
          </SignedInApp>
        ),
        getParentRoute: () => root,
        path: "/",
      }),
      createRoute({
        component: () => (
          <SignedInApp>
            <Organizations />
          </SignedInApp>
        ),
        getParentRoute: () => root,
        path: "/organizations",
      }),
      createRoute({
        component: () => (
          <SignedOutOnly>
            <SignInForm />
          </SignedOutOnly>
        ),
        getParentRoute: () => root,
        path: "/sign-in",
      }),
    ]),
  });

  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
  // WARNING: the auth client keeps one session store per module; refetch it so each test starts from its own answer.
  act(() => authClient.$store.notify("$sessionSignal"));
};

const PageLoadFailedHost = () => {
  const [showFailure, setShowFailure] = useState(true);

  return (
    <>
      <main id="main" tabIndex={-1}>
        <button onClick={() => setShowFailure(false)} type="button">
          Finish load
        </button>
      </main>
      {showFailure ? (
        <PageLoadFailed
          description="Check your connection, then try again."
          onRetry={() => null}
          retrying
          title="Mailquilt couldn’t be reached"
        />
      ) : null}
    </>
  );
};

describe("session gates", () => {
  beforeEach(() => {
    server.use(http.get("*/api/organizations", () => HttpResponse.json([])));
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("sends a signed-out person from the app to sign in", async () => {
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(null))
    );

    renderAt("/");

    await expect(
      screen.findByRole("button", { name: "Sign in" })
    ).resolves.toBeDefined();
  });

  it("sends a signed-in person from sign-in into the app", async () => {
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION))
    );

    renderAt("/sign-in");

    await expect(screen.findByText("Home for Ada")).resolves.toBeDefined();
  });

  it("takes the person into the app once sign-in succeeds", async () => {
    let signedIn = false;
    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json(signedIn ? SESSION : null)
      ),
      http.post("*/api/auth/sign-in/email", () => {
        signedIn = true;

        return HttpResponse.json({
          redirect: false,
          token: "t",
          user: SESSION.user,
        });
      })
    );

    renderAt("/sign-in");
    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "ada@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await expect(screen.findByText("Home for Ada")).resolves.toBeDefined();
  });

  it("keeps the two-factor verification step mounted after email and password sign-in and across background session refetches", async () => {
    let signedIn = false;
    let sessionChecks = 0;

    server.use(
      http.get("*/api/auth/get-session", () => {
        sessionChecks += 1;

        return HttpResponse.json(signedIn ? SESSION : null);
      }),
      http.post("*/api/auth/sign-in/email", () =>
        HttpResponse.json({ twoFactorRedirect: true })
      ),
      http.post("*/api/auth/two-factor/verify-totp", () => {
        signedIn = true;

        return HttpResponse.json({ token: "session-token" });
      })
    );

    renderAt("/sign-in");
    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "ada@example.com" },
    });
    const sessionChecksBeforeSignIn = sessionChecks;

    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    const codeField = await screen.findByLabelText("Verification code");

    // WARNING: Better Auth schedules its post-mutation $sessionSignal on a 10ms timer; wait past it to prove the 2FA form stays mounted.
    await delay(50);

    expect({
      emailField: screen.queryByLabelText("Email"),
      sameCodeField: screen.getByLabelText("Verification code") === codeField,
      sessionChecks,
    }).toStrictEqual({
      emailField: null,
      sameCodeField: true,
      sessionChecks: sessionChecksBeforeSignIn,
    });

    fireEvent.change(codeField, { target: { value: "123" } });
    act(() => authClient.$store.notify("$sessionSignal"));

    await expect.poll(() => sessionChecks).toBe(sessionChecksBeforeSignIn + 1);
    await expect
      .poll(() => authClient.$store.atoms.session?.get().isRefetching)
      .toBe(false);

    expect({
      preservedValue: screen.getByDisplayValue("123") === codeField,
      sameCodeField: screen.getByLabelText("Verification code") === codeField,
    }).toStrictEqual({
      preservedValue: true,
      sameCodeField: true,
    });

    fireEvent.change(codeField, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));

    await expect(screen.findByText("Home for Ada")).resolves.toBeDefined();
  });

  it("sends the person to sign in once sign-out succeeds", async () => {
    let signedIn = true;
    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json(signedIn ? SESSION : null)
      ),
      http.post("*/api/auth/sign-out", () => {
        signedIn = false;

        return HttpResponse.json({ success: true });
      })
    );

    renderAt("/");
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Account: Ada, ada@example.com",
      })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));

    await expect(
      screen.findByRole("button", { name: "Sign in" })
    ).resolves.toBeDefined();
  });

  it("forgets what it loaded for the person once their session ends, wherever it ended", async () => {
    let signedIn = true;
    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json(signedIn ? SESSION : null)
      )
    );
    const queryClient = createQueryClient();

    renderAt("/", queryClient);
    await screen.findByText("Home for Ada");
    queryClient.setQueryData(["organizations"], [{ name: "Acme" }]);

    signedIn = false;
    act(() => authClient.$store.notify("$sessionSignal"));

    await expect(
      screen.findByRole("button", { name: "Sign in" })
    ).resolves.toBeDefined();
    expect(queryClient.getQueryData(["organizations"])).toBeUndefined();
  });

  it.each([
    { listed: false, request: "a page's load" },
    { listed: true, request: "a save" },
  ])(
    "sends the person to sign in when $request finds their session has ended",
    async ({ listed }) => {
      let signedIn = true;

      const sessionEnded = () => {
        signedIn = false;

        return HttpResponse.json({ _tag: "SignInRequired" }, { status: 401 });
      };

      server.use(
        http.get("*/api/auth/get-session", () =>
          HttpResponse.json(signedIn ? SESSION : null)
        ),
        http.get("*/api/organizations", () =>
          listed ? HttpResponse.json([]) : sessionEnded()
        ),
        http.post("*/api/organizations", sessionEnded)
      );

      renderAt("/organizations", createQueryClient());

      if (listed) {
        await screen.findByText("Organizations loaded");
        fireEvent.click(
          screen.getByRole("button", { name: "Create organization" })
        );
      }

      await expect(
        screen.findByRole("button", { name: "Sign in" })
      ).resolves.toBeDefined();
    }
  );

  it("offers a retry instead of signing the person out when the session check fails", async () => {
    let available = false;
    server.use(
      http.get("*/api/auth/get-session", () =>
        available
          ? HttpResponse.json(SESSION)
          : HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      )
    );

    renderAt("/");
    const retry = await screen.findByRole("button", { name: "Try again" });

    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();

    available = true;
    fireEvent.click(retry);

    await expect(screen.findByText("Home for Ada")).resolves.toBeDefined();
  });

  it("waits for the session check before drawing a signed-out page", async () => {
    let releaseSession: ((value: undefined) => void) | undefined;

    // oxlint-disable-next-line promise/avoid-new -- the test holds the session response open and releases it itself.
    const sessionReady = new Promise<undefined>((resolve) => {
      releaseSession = resolve;
    });

    const sessionAtom = authClient.$store.atoms.session;

    if (!sessionAtom) {
      throw new Error("Expected Better Auth session atom to exist");
    }

    sessionAtom.set({
      ...sessionAtom.get(),
      data: null,
      error: null,
      isPending: true,
      isRefetching: false,
    });

    server.use(
      http.get("*/api/auth/get-session", async () => {
        await sessionReady;

        return HttpResponse.json(SESSION);
      })
    );

    renderAt("/sign-in");

    await expect(
      screen.findByRole("status", { name: "Loading" })
    ).resolves.toBeDefined();
    expect(document.querySelector(".mq-frame-loading")).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();

    releaseSession?.(undefined);

    await expect(screen.findByText("Home for Ada")).resolves.toBeDefined();
  });

  it("shows a retry error state on signed-out pages when the session check fails", async () => {
    let available = false;

    server.use(
      http.get("*/api/auth/get-session", () =>
        available
          ? HttpResponse.json(SESSION)
          : HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      )
    );

    renderAt("/sign-in");

    const retry = await screen.findByRole("button", { name: "Try again" });

    expect(
      screen.getByText("Mailquilt couldn’t check your session")
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();

    available = true;
    fireEvent.click(retry);

    await expect(screen.findByText("Home for Ada")).resolves.toBeDefined();
  });

  it("renders PageLoadFailed with text-only alert, busy retry button, and focus handoff to #main on unmount", async () => {
    const root = createRootRoute({ component: PageLoadFailedHost });

    const router = createRouter({
      history: createMemoryHistory({ initialEntries: ["/"] }),
      routeTree: root,
    });

    render(<RouterProvider router={router} />);

    const retry = await screen.findByRole("button", { name: "Trying again…" });

    expect(retry.getAttribute("aria-busy")).toBe("true");
    expect(retry.closest('[role="alert"]')).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain(
      "Mailquilt couldn’t be reached"
    );

    retry.focus();
    fireEvent.click(screen.getByRole("button", { name: "Finish load" }));

    await expect.poll(() => document.activeElement?.id).toBe("main");
  });

  it("keeps Try again mounted and focused in its busy state while retrying a failed session check in SignedInApp", async () => {
    let attempts = 0;
    const releaseSecondAttempt = Effect.runSync(Deferred.make<undefined>());
    const releaseThirdAttempt = Effect.runSync(Deferred.make<undefined>());

    server.use(
      http.get("*/api/auth/get-session", async () => {
        attempts += 1;

        if (attempts === 1) {
          return HttpResponse.json({ message: "Unavailable" }, { status: 503 });
        }

        if (attempts === 2) {
          await Effect.runPromise(Deferred.await(releaseSecondAttempt));

          return HttpResponse.json({ message: "Unavailable" }, { status: 503 });
        }

        await Effect.runPromise(Deferred.await(releaseThirdAttempt));

        return HttpResponse.json(SESSION);
      })
    );

    renderAt("/");

    const retry = await screen.findByRole("button", { name: "Try again" });

    retry.focus();
    expect(document.activeElement).toBe(retry);

    fireEvent.click(retry);

    await expect
      .poll(() => ({
        active: document.activeElement === retry,
        busy: retry.getAttribute("aria-busy"),
        label: retry.textContent,
        loader: document.querySelector(".mq-frame-loading"),
      }))
      .toStrictEqual({
        active: true,
        busy: "true",
        label: "Trying again…",
        loader: null,
      });

    Effect.runSync(Deferred.succeed(releaseSecondAttempt, undefined));

    await expect
      .poll(() => ({
        active: document.activeElement === retry,
        busy: retry.getAttribute("aria-busy"),
        label: retry.textContent,
      }))
      .toStrictEqual({
        active: true,
        busy: "false",
        label: "Try again",
      });

    fireEvent.click(retry);

    await expect
      .poll(() => ({
        active: document.activeElement === retry,
        busy: retry.getAttribute("aria-busy"),
      }))
      .toStrictEqual({
        active: true,
        busy: "true",
      });

    Effect.runSync(Deferred.succeed(releaseThirdAttempt, undefined));

    await expect(screen.findByText("Home for Ada")).resolves.toBeDefined();
  });

  it("keeps Try again mounted and focused in its busy state while retrying a failed session check in SignedOutOnly", async () => {
    let attempts = 0;
    const releaseSecondAttempt = Effect.runSync(Deferred.make<undefined>());
    const releaseThirdAttempt = Effect.runSync(Deferred.make<undefined>());

    server.use(
      http.get("*/api/auth/get-session", async () => {
        attempts += 1;

        if (attempts === 1) {
          return HttpResponse.json({ message: "Unavailable" }, { status: 503 });
        }

        if (attempts === 2) {
          await Effect.runPromise(Deferred.await(releaseSecondAttempt));

          return HttpResponse.json({ message: "Unavailable" }, { status: 503 });
        }

        await Effect.runPromise(Deferred.await(releaseThirdAttempt));

        return HttpResponse.json(null);
      })
    );

    renderAt("/sign-in");

    const retry = await screen.findByRole("button", { name: "Try again" });

    retry.focus();
    expect(document.activeElement).toBe(retry);

    fireEvent.click(retry);

    await expect
      .poll(() => ({
        active: document.activeElement === retry,
        busy: retry.getAttribute("aria-busy"),
        label: retry.textContent,
        loader: screen.queryByRole("status", { name: "Loading" }),
      }))
      .toStrictEqual({
        active: true,
        busy: "true",
        label: "Trying again…",
        loader: null,
      });

    Effect.runSync(Deferred.succeed(releaseSecondAttempt, undefined));

    await expect
      .poll(() => ({
        active: document.activeElement === retry,
        busy: retry.getAttribute("aria-busy"),
        label: retry.textContent,
      }))
      .toStrictEqual({
        active: true,
        busy: "false",
        label: "Try again",
      });

    fireEvent.click(retry);

    await expect
      .poll(() => ({
        active: document.activeElement === retry,
        busy: retry.getAttribute("aria-busy"),
      }))
      .toStrictEqual({
        active: true,
        busy: "true",
      });

    Effect.runSync(Deferred.succeed(releaseThirdAttempt, undefined));

    await expect(
      screen.findByRole("button", { name: "Sign in" })
    ).resolves.toBeDefined();
  });
});
