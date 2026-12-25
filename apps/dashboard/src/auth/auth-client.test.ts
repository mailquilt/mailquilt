import {
  CAPTCHA_FAILED,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  Organization,
  PASSWORD_COMPROMISED,
  RECENT_SIGN_IN_REQUIRED,
  RECENT_SIGN_IN_WINDOW_MINUTES,
  SIGN_UP_CLOSED,
} from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { createElement, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AccountContext } from "../layout/session-gates.tsx";
import { OrganizationsContext } from "../organizations/organizations.tsx";
import { BOLT } from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import {
  authClient,
  authErrorMessage,
  isAuthSessionExpired,
  PASSWORD_COMPROMISED_MESSAGE,
  SignInCallbackErrorSchema,
  signInCallbackErrorMessage,
  useRetryableSession,
} from "./auth-client.ts";
import { peekSignInReturnPath } from "./next-path.ts";
import {
  signOutAndReturnErrorMessage,
  useSignOutAndReturn,
} from "./step-up-api.ts";

const BOLT_ORG = Schema.decodeUnknownSync(Organization)(BOLT);

const SignOutProbe = () => {
  const mutation = useSignOutAndReturn();
  const [errorText, setErrorText] = useState<string | null>(null);

  const handleSignOut = async () => {
    try {
      await mutation.mutateAsync();
    } catch (error) {
      setErrorText(
        signOutAndReturnErrorMessage(
          error instanceof Error ? error : new Error(String(error))
        )
      );
    }
  };

  return createElement(
    "div",
    null,
    createElement(
      "button",
      {
        onClick: () => {
          void handleSignOut();
        },
        type: "button",
      },
      "Sign out probe"
    ),
    errorText === null ? null : createElement("p", { role: "alert" }, errorText)
  );
};

describe(isAuthSessionExpired, () => {
  it("treats UNAUTHORIZED and non-excluded 401 errors as expired sessions", () => {
    expect(isAuthSessionExpired({ code: "UNAUTHORIZED" })).toBeTruthy();
    expect(
      isAuthSessionExpired({ code: "UNAUTHORIZED", status: 403 })
    ).toBeTruthy();
    expect(isAuthSessionExpired({ status: 401 })).toBeTruthy();
    expect(
      isAuthSessionExpired({ code: "SESSION_EXPIRED", status: 401 })
    ).toBeTruthy();
  });

  it.each([
    "INVALID_EMAIL_OR_PASSWORD",
    "INVALID_PASSWORD",
    "INVALID_CODE",
    "INVALID_BACKUP_CODE",
    "INVALID_TWO_FACTOR_COOKIE",
  ] as const)(
    "excludes 401 credential or verification code error %s",
    (code) => {
      expect(isAuthSessionExpired({ code, status: 401 })).toBeFalsy();
    }
  );

  it("returns false for non-401 errors without UNAUTHORIZED code", () => {
    expect(isAuthSessionExpired({})).toBeFalsy();
    expect(isAuthSessionExpired({ status: 403 })).toBeFalsy();
    expect(
      isAuthSessionExpired({ code: "FORBIDDEN", status: 403 })
    ).toBeFalsy();
    expect(isAuthSessionExpired({ status: 500 })).toBeFalsy();
  });
});

describe(authErrorMessage, () => {
  it.each([
    [{ status: 429 }, "Too many attempts. Try again later."],
    [
      { code: "INVALID_EMAIL_OR_PASSWORD", status: 401 },
      "The email or password is incorrect.",
    ],
    [
      { code: SIGN_UP_CLOSED, status: 403 },
      "Sign-up has just closed on this Mailquilt. Ask the person who runs it to give you access.",
    ],
    [
      { code: "PASSWORD_TOO_SHORT", status: 400 },
      `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`,
    ],
    [
      { code: "PASSWORD_TOO_LONG", status: 400 },
      `Use a password of at most ${MAX_PASSWORD_LENGTH} characters.`,
    ],
    [
      { code: "EXPIRED_TOKEN", status: 400 },
      "This link has expired. Request a new link to continue.",
    ],
    [
      { code: "INVALID_TOKEN", status: 400 },
      "This link doesn’t work. Request a new link to continue.",
    ],
    [{ code: PASSWORD_COMPROMISED, status: 400 }, PASSWORD_COMPROMISED_MESSAGE],
    [
      { code: "PASSWORD_NOT_SET", status: 400 },
      "This account doesn’t have a password because it was created with a social provider or magic link. Two-factor authentication currently requires a password-based account.",
    ],
    [
      { code: CAPTCHA_FAILED, status: 403 },
      "Complete the verification challenge and try again.",
    ],
    [
      { code: RECENT_SIGN_IN_REQUIRED, status: 403 },
      `This action requires a sign-in within the last ${RECENT_SIGN_IN_WINDOW_MINUTES} minutes. Confirm your sign-in to continue.`,
    ],
    [
      { code: "INVALID_TWO_FACTOR_COOKIE", status: 401 },
      "Your verification window expired. Sign in again to continue.",
    ],
    [
      { code: "INVALID_CODE", status: 401 },
      "That verification code didn’t match. Check it and try again.",
    ],
    [
      { code: "INVALID_BACKUP_CODE", status: 401 },
      "That verification code didn’t match. Check it and try again.",
    ],
    [
      { code: "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE", status: 429 },
      "Too many attempts. Try again later.",
    ],
    [
      { code: "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE", status: 400 },
      "Too many incorrect codes. Sign in again to request a new one.",
    ],
    [{ code: "INVALID_PASSWORD", status: 401 }, "Your password is incorrect."],
    [
      { code: "UNAUTHORIZED", status: 401 },
      "You’ve been signed out. Sign in again to continue.",
    ],
    [{ status: 401 }, "You’ve been signed out. Sign in again to continue."],
    [{ status: 500 }, "Something went wrong. Try again."],
  ] as const)("maps %o to plain copy", (authError, expected) => {
    expect(authErrorMessage(authError)).toBe(expected);
  });
});

describe(signInCallbackErrorMessage, () => {
  it("decodes every allow-listed callback error literal to a non-empty message", () => {
    for (const rawCode of SignInCallbackErrorSchema.literals) {
      const decoded = Schema.decodeUnknownSync(SignInCallbackErrorSchema)(
        rawCode
      );

      expect(signInCallbackErrorMessage(decoded).length).toBeGreaterThan(0);
    }
  });

  it.each([
    [
      SIGN_UP_CLOSED,
      "Sign-up is invite-only on this Mailquilt. Ask the person who runs it to invite you.",
    ],
    [
      "account_not_linked",
      "Mailquilt couldn’t link that social account. Verify your email address or sign in with email first.",
    ],
    ["unable_to_create_user", "Sign-in couldn’t be completed. Try again."],
    ["unable_to_create_session", "Sign-in couldn’t be completed. Try again."],
    ["unable_to_update_account", "Sign-in couldn’t be completed. Try again."],
    ["state_invalid", "Your sign-in session expired. Try signing in again."],
    [
      "internal_server_error",
      "Something went wrong during sign-in. Try again.",
    ],
    ["access_denied", "Sign-in was cancelled. Try again when you’re ready."],
  ] as const)("maps callback error %s", (code, expected) => {
    expect(signInCallbackErrorMessage(code)).toBe(expected);
  });
});

describe(useRetryableSession, () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps the failure state mounted during retry and clears it once a session settles", async () => {
    const retryDeferred = Promise.withResolvers<Response>();
    let mode: "error" | "retrying" | "signed-out" = "error";

    server.use(
      http.get("*/api/auth/get-session", () => {
        if (mode === "error") {
          return HttpResponse.json({ message: "Unavailable" }, { status: 503 });
        }

        if (mode === "retrying") {
          return retryDeferred.promise;
        }

        return HttpResponse.json(null);
      })
    );

    const { result } = renderHook(() => useRetryableSession());

    act(() => {
      authClient.$store.notify("$sessionSignal");
    });

    await waitFor(() => {
      expect({
        isFailed: result.current.isFailed,
        isLoadingFirstTime: result.current.isLoadingFirstTime,
        isRetrying: result.current.isRetrying,
        isSignedOut: result.current.isSignedOut,
      }).toStrictEqual({
        isFailed: true,
        isLoadingFirstTime: false,
        isRetrying: false,
        isSignedOut: false,
      });
    });

    mode = "retrying";

    act(() => {
      result.current.retry();
    });

    await waitFor(() => {
      expect({
        isFailed: result.current.isFailed,
        isLoadingFirstTime: result.current.isLoadingFirstTime,
        isRetrying: result.current.isRetrying,
      }).toStrictEqual({
        isFailed: true,
        isLoadingFirstTime: false,
        isRetrying: true,
      });
    });

    retryDeferred.resolve(
      HttpResponse.json({
        session: {
          expiresAt: "2026-12-29T08:00:00.000Z",
          id: "s1",
          userId: "u1",
        },
        user: {
          email: "ada@example.com",
          emailVerified: true,
          id: "u1",
          instanceAdmin: false,
          name: "Ada",
        },
      })
    );

    await waitFor(() => {
      expect({
        hasData: result.current.data !== null,
        isFailed: result.current.isFailed,
        isRetrying: result.current.isRetrying,
        isSignedOut: result.current.isSignedOut,
      }).toStrictEqual({
        hasData: true,
        isFailed: false,
        isRetrying: false,
        isSignedOut: false,
      });
    });

    mode = "signed-out";

    act(() => {
      authClient.$store.notify("$sessionSignal");
    });

    await waitFor(() => {
      expect({
        isFailed: result.current.isFailed,
        isSignedOut: result.current.isSignedOut,
      }).toStrictEqual({
        isFailed: false,
        isSignedOut: true,
      });
    });
  });
});

describe("useSignOutAndReturn cleanup on network failure", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it("clears reauth-organization and return path when sign-out fails with a network error", async () => {
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(null)),
      http.post("*/api/auth/sign-out", () => HttpResponse.error())
    );

    const root = createRootRoute({ component: Outlet });

    const router = createRouter({
      history: createMemoryHistory({
        initialEntries: ["/settings?tab=api-keys"],
      }),
      routeTree: root.addChildren([
        createRoute({
          component: () =>
            createElement(
              AccountContext,
              {
                value: {
                  email: "ada@example.com",
                  id: "u1",
                  instanceAdmin: false,
                  name: "Ada",
                },
              },
              createElement(
                OrganizationsContext,
                {
                  value: {
                    acknowledgeFallback: () => {},
                    active: BOLT_ORG,
                    choose: () => {},
                    clearChoice: () => {},
                    fallbackNotice: null,
                    organizations: [BOLT_ORG],
                    retry: () => {},
                    retrying: false,
                    status: "ready",
                    suppressFallback: () => {},
                  },
                },
                createElement(SignOutProbe)
              )
            ),
          getParentRoute: () => root,
          path: "/settings",
        }),
      ]),
    });

    render(
      createElement(
        QueryClientProvider,
        { client: createTestQueryClient() },
        createElement(RouterProvider, { router })
      )
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Sign out probe" })
    );

    const alert = await screen.findByRole("alert");

    expect({
      alertText: alert.textContent,
      reauthOrg: sessionStorage.getItem("mailquilt.reauth-organization"),
      returnPath: peekSignInReturnPath(),
    }).toStrictEqual({
      alertText: "Couldn’t sign out. Check your connection, then try again.",
      reauthOrg: null,
      returnPath: null,
    });
  });
});
