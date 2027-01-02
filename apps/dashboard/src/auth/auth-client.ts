import { CAPTCHA_TOKEN_HEADER } from "@repo/contract";
import {
  CAPTCHA_FAILED,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  PASSWORD_COMPROMISED,
  RECENT_SIGN_IN_REQUIRED,
  RECENT_SIGN_IN_WINDOW_MINUTES,
  SIGN_UP_CLOSED,
} from "@repo/domain";
import {
  inferAdditionalFields,
  magicLinkClient,
  twoFactorClient,
} from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { Schema } from "effect";
import { useCallback, useState } from "react";

/** Fetch options attaching the canonical captcha token header when a token is present. */
export const turnstileFetchOptions = (token: string | null) =>
  token ? { headers: { [CAPTCHA_TOKEN_HEADER]: token } } : undefined;

const sessionFetchListeners = new Set<() => void>();

/**
 * Subscribes to every `GET /api/auth/get-session` request started by
 * `authClient`, regardless of what triggered it (`$sessionSignal`, cross-tab
 * `storage` events, window focus, `online`, or direct `refetch`).
 */
export const onSessionFetchStart = (listener: () => void) => {
  sessionFetchListeners.add(listener);

  return () => {
    sessionFetchListeners.delete(listener);
  };
};

/**
 * Better Auth's client for the endpoints our router allows, on the origin
 * that served the dashboard. The session's user says whether they are the
 * instance admin and whether two-factor authentication is enabled.
 */
export const authClient = createAuthClient({
  basePath: "/api/auth",
  fetchOptions: {
    customFetchImpl: (input, init) => globalThis.fetch(input, init),
    onRequest: (context) => {
      const pathname =
        context.url instanceof URL
          ? context.url.pathname
          : new URL(context.url, "http://localhost").pathname;

      if (
        (context.method?.toUpperCase() ?? "GET") === "GET" &&
        pathname.endsWith("/get-session")
      ) {
        for (const listener of sessionFetchListeners) {
          listener();
        }
      }
    },
  },
  plugins: [
    inferAdditionalFields({
      user: {
        instanceAdmin: { input: false, type: "boolean" },
        twoFactorEnabled: { input: false, type: "boolean" },
        uiLocale: { input: false, required: false, type: "string" },
      },
    }),
    magicLinkClient(),
    twoFactorClient(),
  ],
});

/**
 * Wraps `authClient.useSession()` so retrying a failed session check keeps the
 * failure state mounted (with `isRetrying: true`) instead of flipping back to
 * initial loading and dropping keyboard focus off Try again. Better Auth resets
 * `isPending: true` and `error: null` on every refetch when `data === null`;
 * this hook remembers the failure until a fetch settles cleanly with a session
 * or as signed out.
 */
export const useRetryableSession = () => {
  const session = authClient.useSession();
  const [hasFailed, setHasFailed] = useState(() => session.error !== null);
  const [activeRetries, setActiveRetries] = useState(0);
  const retryRequested = activeRetries > 0;

  const settledWithoutError =
    !retryRequested &&
    !session.isPending &&
    !session.isRefetching &&
    session.error === null;

  if (session.data === null && session.error !== null && !hasFailed) {
    setHasFailed(true);
  } else if ((session.data !== null || settledWithoutError) && hasFailed) {
    setHasFailed(false);
  }

  const isFailed =
    session.data === null &&
    (session.error !== null || (hasFailed && !settledWithoutError));

  const isLoadingFirstTime = session.isPending && !isFailed;
  const isRetrying = isFailed && (retryRequested || session.isRefetching);
  const isSignedOut = !isLoadingFirstTime && session.data === null && !isFailed;

  const { refetch } = session;

  const retry = useCallback(() => {
    setActiveRetries((count) => count + 1);

    void refetch().finally(() => {
      setActiveRetries((count) => Math.max(0, count - 1));
    });
  }, [refetch]);

  return {
    data: session.data,
    error: session.error,
    isFailed,
    isLoadingFirstTime,
    isRefetching: session.isRefetching,
    isRetrying,
    isSignedOut,
    refetch,
    retry,
  };
};

/**
 * Tells Better Auth's session atom to re-check the session, so `SignedInOnly`
 * sends the person to `/sign-in` once the server confirms the session ended.
 */
export const notifySignInRequired = () => {
  authClient.$store.notify("$sessionSignal");
};

interface SessionRefreshResult {
  readonly ok: boolean;
  readonly hasSession: boolean;
  readonly userId: string | null;
  readonly error: unknown;
}

const waitForSessionSettle = (
  sessionAtom: NonNullable<typeof authClient.$store.atoms.session>
) =>
  // oxlint-disable-next-line promise/avoid-new -- awaits Better Auth's nanostores session atom callback when a concurrent signal supersedes refetch().
  new Promise<void>((resolve) => {
    if (!sessionAtom.get().isRefetching) {
      resolve();

      return;
    }

    const unsubscribe = sessionAtom.listen((value) => {
      if (!value.isRefetching) {
        unsubscribe();
        resolve();
      }
    });

    if (!sessionAtom.get().isRefetching) {
      unsubscribe();
      resolve();
    }
  });

/**
 * Refetches Better Auth's session atom and reports whether the check succeeded
 * and returned an active session. Better Auth's `refetch()` resolves even on
 * HTTP or network errors, writing the failure to the atom instead of rejecting,
 * and resolves early when a concurrent `$sessionSignal` fetch supersedes and
 * aborts the in-flight request — so we wait until the atom stops refetching.
 */
export const refreshSession = async () => {
  const sessionAtom = authClient.$store.atoms.session;

  if (!sessionAtom) {
    return {
      error: new Error("Session store unavailable"),
      hasSession: false,
      ok: false,
      userId: null,
    } satisfies SessionRefreshResult;
  }

  await sessionAtom.get().refetch();
  await waitForSessionSettle(sessionAtom);
  const { data, error } = sessionAtom.get();

  return {
    error,
    hasSession: data !== null,
    ok: error === null,
    userId: data?.user.id ?? null,
  } satisfies SessionRefreshResult;
};

/**
 * Whether a Better Auth error response means the viewer's session has ended,
 * excluding credential/code verification errors that also use HTTP 401.
 */
export const isAuthSessionExpired = (error: AuthError) =>
  error.code === "UNAUTHORIZED" ||
  (error.status === 401 &&
    error.code !== "INVALID_EMAIL_OR_PASSWORD" &&
    error.code !== "INVALID_PASSWORD" &&
    error.code !== "INVALID_CODE" &&
    error.code !== "INVALID_BACKUP_CODE" &&
    error.code !== "INVALID_TWO_FACTOR_COOKIE");

/** Where the verification link lands after Better Auth checks it. */
export const EMAIL_VERIFIED_PATH = "/email-verified";

interface AuthError {
  readonly status?: number | undefined;
  readonly code?: string | undefined;
}

/** Shown when an auth request fails before Mailquilt answers it. */
export const UNREACHABLE_MESSAGE =
  "Mailquilt couldn’t be reached. Check your connection, then try again.";

/** Shown when a chosen password appears in Have I Been Pwned. */
export const PASSWORD_COMPROMISED_MESSAGE =
  "This password has appeared in a data breach. Choose a different password.";

export const SignInCallbackErrorSchema = Schema.Literals([
  SIGN_UP_CLOSED,
  "EMAIL_NOT_VERIFIED",
  "EXPIRED_TOKEN",
  "INVALID_TOKEN",
  "access_denied",
  "account_already_linked_to_different_user",
  "account_not_linked",
  "email_does_not_match",
  "email_not_found",
  "email_not_verified",
  "failed_to_create_session",
  "failed_to_create_user",
  "internal_server_error",
  "invalid_callback_request",
  "invalid_code",
  "new_user_signup_disabled",
  "no_code",
  "oauth_provider_not_found",
  "state_invalid",
  "state_mismatch",
  "state_not_found",
  "unable_to_create_session",
  "unable_to_create_user",
  "unable_to_get_user_info",
  "unable_to_link_account",
  "unable_to_update_account",
  "user_not_found",
]);

export type SignInCallbackError = typeof SignInCallbackErrorSchema.Type;

const SIGN_IN_CALLBACK_ERROR_MESSAGES: Record<SignInCallbackError, string> = {
  [SIGN_UP_CLOSED]:
    "Sign-up is invite-only on this Mailquilt. Ask the person who runs it to invite you.",
  EMAIL_NOT_VERIFIED:
    "Your social provider account must have a verified email address to sign in.",
  EXPIRED_TOKEN:
    "That sign-in link has expired. Request a new link to sign in.",
  INVALID_TOKEN:
    "That sign-in link is invalid or has already been used. Request a new link to sign in.",
  access_denied: "Sign-in was cancelled. Try again when you’re ready.",
  account_already_linked_to_different_user:
    "That social account is already linked to a different Mailquilt account.",
  account_not_linked:
    "Mailquilt couldn’t link that social account. Verify your email address or sign in with email first.",
  email_does_not_match:
    "Your social provider email doesn’t match this account.",
  email_not_found:
    "Your social provider didn’t share an email address. Try another sign-in method.",
  email_not_verified:
    "Your social provider account must have a verified email address to sign in.",
  failed_to_create_session: "Sign-in couldn’t be completed. Try again.",
  failed_to_create_user: "Sign-in couldn’t be completed. Try again.",
  internal_server_error: "Something went wrong during sign-in. Try again.",
  invalid_callback_request:
    "Sign-in couldn’t be completed. Try signing in again.",
  invalid_code: "Sign-in couldn’t be completed. Try signing in again.",
  new_user_signup_disabled:
    "Sign-up is invite-only on this Mailquilt. Ask the person who runs it to invite you.",
  no_code: "Sign-in couldn’t be completed. Try signing in again.",
  oauth_provider_not_found:
    "That sign-in provider isn’t available on this Mailquilt.",
  state_invalid: "Your sign-in session expired. Try signing in again.",
  state_mismatch: "Your sign-in session expired. Try signing in again.",
  state_not_found: "Your sign-in session expired. Try signing in again.",
  unable_to_create_session: "Sign-in couldn’t be completed. Try again.",
  unable_to_create_user: "Sign-in couldn’t be completed. Try again.",
  unable_to_get_user_info:
    "Mailquilt couldn’t read your profile from the social provider. Try again.",
  unable_to_link_account:
    "Mailquilt couldn’t link that social account. Try signing in with email instead.",
  unable_to_update_account: "Sign-in couldn’t be completed. Try again.",
  user_not_found: "Sign-in couldn’t be completed. Try again.",
};

export const signInCallbackErrorMessage = (code: SignInCallbackError) =>
  SIGN_IN_CALLBACK_ERROR_MESSAGES[code];

/**
 * What to tell the person about a failed auth request. Sign-in never says
 * whether the email or the password was wrong.
 */
export const authErrorMessage = (error: AuthError) => {
  if (error.status === 429) {
    return "Too many attempts. Try again later.";
  }

  if (error.code === "INVALID_EMAIL_OR_PASSWORD") {
    return "The email or password is incorrect.";
  }

  if (error.code === SIGN_UP_CLOSED) {
    return "Sign-up has just closed on this Mailquilt. Ask the person who runs it to give you access.";
  }

  if (error.code === "PASSWORD_TOO_SHORT") {
    return `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`;
  }

  if (error.code === "PASSWORD_TOO_LONG") {
    return `Use a password of at most ${MAX_PASSWORD_LENGTH} characters.`;
  }

  if (error.code === "EXPIRED_TOKEN") {
    return "This link has expired. Request a new link to continue.";
  }

  if (error.code === "INVALID_TOKEN") {
    return "This link doesn’t work. Request a new link to continue.";
  }

  if (error.code === PASSWORD_COMPROMISED) {
    return PASSWORD_COMPROMISED_MESSAGE;
  }

  if (error.code === "PASSWORD_NOT_SET") {
    return "This account doesn’t have a password because it was created with a social provider or magic link. Two-factor authentication currently requires a password-based account.";
  }

  if (error.code === CAPTCHA_FAILED) {
    return "Complete the verification challenge and try again.";
  }

  if (error.code === RECENT_SIGN_IN_REQUIRED) {
    return `This action requires a sign-in within the last ${RECENT_SIGN_IN_WINDOW_MINUTES} minutes. Confirm your sign-in to continue.`;
  }

  if (error.code === "INVALID_TWO_FACTOR_COOKIE") {
    return "Your verification window expired. Sign in again to continue.";
  }

  if (error.code === "INVALID_CODE" || error.code === "INVALID_BACKUP_CODE") {
    return "That verification code didn’t match. Check it and try again.";
  }

  if (error.code === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE") {
    return "Too many incorrect codes. Sign in again to request a new one.";
  }

  if (error.code === "INVALID_PASSWORD") {
    return "Your password is incorrect.";
  }

  if (isAuthSessionExpired(error)) {
    return "You’ve been signed out. Sign in again to continue.";
  }

  return "Something went wrong. Try again.";
};
