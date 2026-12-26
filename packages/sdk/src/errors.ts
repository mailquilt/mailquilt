import type { MailquiltErrorTag } from "./generated/types.ts";
import type { JsonValue } from "./json.ts";

/**
 * Structured error code returned by Mailquilt API endpoints (`_tag`), retaining
 * full autocomplete for all known bearer-endpoint error tags while allowing
 * forward-compatible custom or HTTP fallback codes.
 * @public
 */
export type MailquiltErrorCode =
  | MailquiltErrorTag
  | (string & Record<never, never>);

/**
 * HTTP status codes considered transient and safe to retry when the request is
 * idempotent or carries an explicit `Idempotency-Key`.
 * @public
 */
export const RETRYABLE_STATUS_CODES: ReadonlySet<number> = new Set([
  408, 429, 502, 503, 504,
]);

/** Input payload used to construct a `MailquiltApiError`. @public */
export interface MailquiltApiErrorInit {
  readonly code: MailquiltErrorCode;
  readonly details?: JsonValue | undefined;
  readonly isRetryable: boolean;
  readonly message: string;
  readonly method: string;
  readonly path: string;
  readonly requestId: string | null;
  readonly retryAfterSeconds: number | null;
  readonly status: number;
}

/**
 * Structured error thrown when a Mailquilt HTTP API request returns a non-2xx
 * response. Never includes `Authorization` headers or API keys.
 * @public
 */
export class MailquiltApiError extends Error {
  readonly code: MailquiltErrorCode;
  readonly details: JsonValue | undefined;
  readonly isRetryable: boolean;
  readonly method: string;
  readonly path: string;
  readonly requestId: string | null;
  readonly retryAfterSeconds: number | null;
  readonly status: number;

  constructor(init: MailquiltApiErrorInit) {
    super(init.message);
    this.name = "MailquiltApiError";
    this.status = init.status;
    this.code = init.code;
    this.details = init.details;
    this.requestId = init.requestId;
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.method = init.method;
    this.path = init.path;
    this.isRetryable = init.isRetryable;
  }

  /** Type-safe discriminator checking whether `error.code` matches a Mailquilt `_tag`. */
  isTag<TTag extends MailquiltErrorCode>(
    tag: TTag
  ): this is MailquiltApiError & { readonly code: TTag } {
    return this.code === tag;
  }

  toJSON() {
    return {
      code: this.code,
      details: this.details,
      isRetryable: this.isRetryable,
      message: this.message,
      method: this.method,
      name: this.name,
      path: this.path,
      requestId: this.requestId,
      retryAfterSeconds: this.retryAfterSeconds,
      status: this.status,
    };
  }
}

/** Type guard checking whether an unknown caught value is a `MailquiltApiError`. @public */
export const isMailquiltApiError = (
  value: unknown
): value is MailquiltApiError => value instanceof MailquiltApiError;

/**
 * Type guard checking whether an unknown caught value is a `MailquiltApiError`
 * with a specific Mailquilt `_tag` code (for example `"TemplateRevisionConflict"`
 * or `"TemplateVariablesInvalid"`).
 * @public
 */
export const hasErrorTag = <TTag extends MailquiltErrorCode>(
  value: unknown,
  tag: TTag
): value is MailquiltApiError & { readonly code: TTag } =>
  value instanceof MailquiltApiError && value.code === tag;
