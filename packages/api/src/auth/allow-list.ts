/** Better Auth is mounted here (ADR 0004). */
export const AUTH_BASE_PATH = "/api/auth";

const ALLOWED_OAUTH_CALLBACK = /^\/callback\/(?:google|github)$/u;
const RESET_PASSWORD_CALLBACK = /^\/reset-password\/[^/]+$/u;

/**
 * The Better Auth endpoints Mailquilt uses, by method and path below
 * `AUTH_BASE_PATH`. Our router forwards only these; every other request
 * returns 404 before it reaches Better Auth.
 */
export const ALLOWED_AUTH_ENDPOINTS = [
  { method: "POST", path: "/sign-up/email" },
  { method: "POST", path: "/sign-in/email" },
  { method: "POST", path: "/sign-in/magic-link" },
  { method: "GET", path: "/magic-link/verify" },
  { method: "POST", path: "/sign-in/social" },
  { method: "GET", path: "/callback/:id" },
  { method: "POST", path: "/sign-out" },
  { method: "GET", path: "/get-session" },
  { method: "GET", path: "/list-sessions" },
  { method: "POST", path: "/revoke-session" },
  { method: "POST", path: "/revoke-other-sessions" },
  { method: "GET", path: "/verify-email" },
  { method: "POST", path: "/send-verification-email" },
  { method: "POST", path: "/request-password-reset" },
  { method: "GET", path: "/reset-password/:token" },
  { method: "POST", path: "/reset-password" },
  { method: "POST", path: "/two-factor/enable" },
  { method: "POST", path: "/two-factor/verify-totp" },
  { method: "POST", path: "/two-factor/verify-backup-code" },
  { method: "POST", path: "/two-factor/generate-backup-codes" },
  { method: "POST", path: "/two-factor/disable" },
] as const;

const matchesAllowedPath = (endpointPath: string, requestPath: string) => {
  if (endpointPath === requestPath) {
    return true;
  }

  if (endpointPath === "/callback/:id") {
    return ALLOWED_OAUTH_CALLBACK.test(requestPath);
  }

  if (endpointPath === "/reset-password/:token") {
    return RESET_PASSWORD_CALLBACK.test(requestPath);
  }

  return false;
};

export const isAllowedAuthEndpoint = (method: string, path: string) =>
  ALLOWED_AUTH_ENDPOINTS.some(
    (endpoint) =>
      endpoint.method === method && matchesAllowedPath(endpoint.path, path)
  );

/**
 * Every other endpoint Better Auth 1.7 serves, so Better Auth refuses them
 * too if a request ever gets past our router. A test fails when a Better Auth
 * upgrade adds an endpoint that is on neither list.
 */
export const DISABLED_AUTH_PATHS = [
  "/account-info",
  "/change-email",
  "/change-password",
  // WARNING: account deletion is not shipped yet (needs UI, re-confirmation, and last instance-admin handling); keep /delete-user disabled until then.
  "/delete-user",
  "/delete-user/callback",
  "/error",
  "/get-access-token",
  "/link-social",
  "/list-accounts",
  "/ok",
  "/refresh-token",
  "/revoke-sessions",
  // WARNING: allowing /two-factor/get-totp-uri lets a stolen session and password read back an active TOTP secret; keep it disabled.
  "/two-factor/get-totp-uri",
  "/two-factor/send-otp",
  "/two-factor/verify-otp",
  "/unlink-account",
  "/update-session",
  "/update-user",
  "/verify-password",
];
