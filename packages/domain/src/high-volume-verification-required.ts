import { Schema } from "effect";

/**
 * Purchasing extra 10M/month send-volume blocks above 10M/month requires
 * one-time instance-admin verification (`billing_accounts.high_volume_verified_at`).
 */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class HighVolumeVerificationRequired extends Schema.TaggedError<HighVolumeVerificationRequired>()(
  "HighVolumeVerificationRequired",
  {
    detail: Schema.String,
  }
) {}
