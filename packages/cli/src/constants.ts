/** Current Mailquilt CLI package version. */
export const CLI_VERSION = "0.13.0";

/** Deterministic process exit codes emitted by the Mailquilt CLI. */
export const EXIT_CODES = {
  ERROR: 1,
  OK: 0,
  REVISION_CONFLICT: 3,
  USAGE: 2,
} as const;

/** Environment variables recognized by the Mailquilt CLI. */
export const ENV_VARS = {
  API_KEY: "MAILQUILT_API_KEY",
  CONFIG_PATH: "MAILQUILT_CONFIG_PATH",
  ORG_ID: "MAILQUILT_ORG_ID",
  URL: "MAILQUILT_URL",
} as const;

/** Default directory used by `templates pull` and `templates push`. */
export const DEFAULT_TEMPLATES_DIR = "./mailquilt/templates";

/** Lockfile name written inside the templates directory. */
export const LOCKFILE_NAME = "mailquilt-templates.lock.json";

/** Default local TCP port for `webhooks listen`. */
export const DEFAULT_WEBHOOK_PORT = 4040;

/** Default bind host for `webhooks listen`. */
export const DEFAULT_WEBHOOK_HOST = "127.0.0.1";
