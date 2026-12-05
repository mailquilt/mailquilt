import {
  CAPTCHA_FAILED,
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

/** Header carrying a Cloudflare Turnstile token for hosted JSON auth requests. */
export const TURNSTILE_TOKEN_HEADER = "x-turnstile-token";

/**
 * Better Auth's client for the endpoints our router allows, on the origin
 * that served the dashboard. The session's user says whether they are the
 * instance admin and whether two-factor authentication is enabled.
 */
export const authClient = createAuthClient({
  basePath: "/api/auth",
  plugins: [
    inferAdditionalFields({
      user: {
        instanceAdmin: { input: false, type: "boolean" },
        twoFactorEnabled: { input: false, type: "boolean" },
      },
    }),
    magicLinkClient(),
    twoFactorClient(),
  ],
});

/**
 * Tells Better Auth's session atom to re-check the session, so `SignedInOnly`
 * sends the person to `/sign-in` once the server confirms the session ended.
 */
export const notifySignInRequired = () => {
  authClient.$store.notify("$sessionSignal");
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
    error.code !== "INVALID_TOTP_CODE" &&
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

  if (error.code === PASSWORD_COMPROMISED) {
    return "This password has appeared in a data breach. Choose a different password.";
  }

  if (error.code === CAPTCHA_FAILED) {
    return "Complete the verification challenge and try again.";
  }

  if (error.code === RECENT_SIGN_IN_REQUIRED) {
    return `This action requires a sign-in within the last ${RECENT_SIGN_IN_WINDOW_MINUTES} minutes. Sign out and sign back in, then try again.`;
  }

  if (error.code === "INVALID_TWO_FACTOR_COOKIE") {
    return "Your verification window expired. Sign in again to continue.";
  }

  if (
    error.code === "INVALID_CODE" ||
    error.code === "INVALID_TOTP_CODE" ||
    error.code === "INVALID_BACKUP_CODE"
  ) {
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
