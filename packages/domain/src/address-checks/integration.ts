import { Schema } from "effect";

import { IntegrationIdSchema } from "../ids.ts";
import { MAX_CREDENTIAL_LENGTH } from "../providers/provider-connection.ts";

/** Number of days a third-party address verification result is reused before re-verifying. */
export const ADDRESS_VERIFICATION_CACHE_DAYS = 90;

/** Per-user rate limit for validating third-party integration API keys. */
export const INTEGRATION_VERIFY_LIMIT = { max: 20, minutes: 10 } as const;

const IntegrationKindSchema = Schema.Literals(["address-verification"]);

/** Supported third-party address verification vendors. */
export const AddressVerificationVendorSchema = Schema.Literals([
  "zerobounce",
  "millionverifier",
  "bouncer",
]);

export type AddressVerificationVendor =
  typeof AddressVerificationVendorSchema.Type;

const AddressVerificationInvalidActionSchema = Schema.Literals([
  "block",
  "flag",
]);

export type AddressVerificationInvalidAction =
  typeof AddressVerificationInvalidActionSchema.Type;

const AddressVerificationCatchAllActionSchema = Schema.Literals([
  "flag",
  "allow",
]);

export type AddressVerificationCatchAllAction =
  typeof AddressVerificationCatchAllActionSchema.Type;

/**
 * Per-Organization policy for an optional customer-owned address verification
 * Integration.
 */
export const AddressVerificationSettingsSchema = Schema.Struct({
  /** How catch-all domains are handled (`flag` attaches `vendor-catch-all`, `allow` leaves unflagged). */
  actionOnCatchAll: AddressVerificationCatchAllActionSchema,
  /** How invalid addresses are handled on imports (`block` skips the row, `flag` attaches `vendor-invalid`). */
  actionOnInvalid: AddressVerificationInvalidActionSchema,
  /** Skip Contacts who already have `sent_count > 0` without bounces. */
  onlyUnmailed: Schema.Boolean,
  /** Run verification during Contact CSV imports. */
  runOnImports: Schema.Boolean,
  /** Run verification asynchronously in the background after public signup forms accept a Contact. */
  runOnSignups: Schema.Boolean,
}).annotate({ identifier: "AddressVerificationSettings" });

export type AddressVerificationSettings =
  typeof AddressVerificationSettingsSchema.Type;

/** Default settings when an Organization connects a third-party address verifier. */
export const DEFAULT_ADDRESS_VERIFICATION_SETTINGS = {
  actionOnCatchAll: "flag",
  actionOnInvalid: "block",
  onlyUnmailed: true,
  runOnImports: true,
  runOnSignups: true,
} as const satisfies AddressVerificationSettings;

const HEADER_SAFE_CREDENTIAL = /^[\u0020-\u007E]+$/u;

/**
 * Write-only API key for a third-party Integration, held as `Redacted` so it
 * never reaches logs or API responses.
 */
export const IntegrationApiKey = Schema.RedactedFromValue(
  Schema.Trim.check(
    Schema.isNonEmpty({ message: "Enter an API key." }),
    Schema.isMaxLength(MAX_CREDENTIAL_LENGTH, {
      message: `Use at most ${MAX_CREDENTIAL_LENGTH} characters.`,
    }),
    Schema.isPattern(HEADER_SAFE_CREDENTIAL, {
      message: "Use only printable ASCII characters without line breaks.",
    })
  )
);

/**
 * Configured third-party address verification Integration for an Organization.
 * Never returns the stored API key.
 */
export class AddressVerificationIntegration extends Schema.Class<AddressVerificationIntegration>(
  "AddressVerificationIntegration"
)({
  createdAt: Schema.DateTimeUtc,
  enabled: Schema.Boolean,
  id: IntegrationIdSchema,
  kind: IntegrationKindSchema,
  settings: AddressVerificationSettingsSchema,
  updatedAt: Schema.DateTimeUtc,
  vendor: AddressVerificationVendorSchema,
}) {}

/** Payload to connect (or replace) an Organization's address verification Integration. */
export const ConnectAddressVerificationInput = Schema.Struct({
  apiKey: IntegrationApiKey,
  enabled: Schema.optionalKey(Schema.Boolean),
  settings: Schema.optionalKey(AddressVerificationSettingsSchema),
  vendor: AddressVerificationVendorSchema,
});

/** Payload to update an existing address verification Integration's toggle, policy, or rotated API key. */
export const UpdateAddressVerificationInput = Schema.Struct({
  apiKey: Schema.optionalKey(IntegrationApiKey),
  enabled: Schema.optionalKey(Schema.Boolean),
  settings: Schema.optionalKey(AddressVerificationSettingsSchema),
});
