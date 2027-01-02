import { Schema } from "effect";

/**
 * Recipient-chosen marketing email cadence.
 *
 * @public
 */
export const EMAIL_FREQUENCIES = ["all", "weekly", "monthly"] as const;

/**
 * Validated marketing email cadence preference for a Contact.
 *
 * @public
 */
export const EmailFrequencySchema = Schema.Literals(EMAIL_FREQUENCIES);

/** @public */
export type EmailFrequency = typeof EmailFrequencySchema.Type;
