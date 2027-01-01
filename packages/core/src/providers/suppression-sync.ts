import { Data, Schema } from "effect";

/** Suppression or opt-out reason pushed downstream to a connected sending provider. */
export const ProviderSuppressionReasonSchema = Schema.Literals([
  "hard-bounce",
  "complaint",
  "manual",
  "unsubscribe",
]);

export type ProviderSuppressionReason =
  typeof ProviderSuppressionReasonSchema.Type;

/** Payload sent to a provider adapter's `pushSuppression` method. */
export interface PushProviderSuppressionInput {
  readonly emailAddress: string;
  readonly reason: ProviderSuppressionReason;
}

/**
 * Typed failure returned by provider `pushSuppression` adapters so the durable
 * suppression sync queue can distinguish transient/rate-limit errors (`429`,
 * `5xx`, network timeouts) from permanent refusals (`401`, `403`, other `4xx`)
 * without leaking credentials or raw email addresses.
 */
export class ProviderSuppressionSyncError extends Data.TaggedError(
  "ProviderSuppressionSyncError"
)<{
  readonly detail: string;
  readonly retryAfterSeconds: number | null;
  readonly retryable: boolean;
  readonly statusCode: number | null;
}> {}

/**
 * Raised when a `SyncProviderSuppression` attempt fails transiently with retry
 * budget remaining so `pg-boss` retries with exponential backoff without
 * logging a fatal defect.
 */
export class ProviderSuppressionSyncDeferred extends Data.TaggedError(
  "ProviderSuppressionSyncDeferred"
)<{
  readonly detail: string;
  readonly providerConnectionId: string;
  readonly retryAfterSeconds: number | null;
}> {}
