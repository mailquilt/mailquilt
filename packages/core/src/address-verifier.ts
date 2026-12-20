import type {
  AddressFlag,
  AddressVerificationSettings,
  AddressVerificationStatus,
  AddressVerificationUnavailable,
  AddressVerificationVendor,
  InvalidIntegrationApiKey,
} from "@repo/domain";
import { VENDOR_ADDRESS_FLAGS } from "@repo/domain";
import { Context } from "effect";
import type { Effect, Redacted } from "effect";

/** Normalized verdict returned by an `AddressVerifier` adapter. */
export type AddressVerificationVerdict = AddressVerificationStatus;

const VENDOR_FLAG_SET: ReadonlySet<string> = new Set(VENDOR_ADDRESS_FLAGS);

const ALL_FLAG_ORDER: readonly AddressFlag[] = [
  "disposable",
  "no_mx",
  "role",
  "vendor-invalid",
  "vendor-catch-all",
  "vendor-unknown",
];

/**
 * Strips vendor flags from `flags` while preserving built-in hygiene flags
 * (`disposable`, `no_mx`, `role`).
 */
export const builtInAddressFlags = (flags: readonly AddressFlag[]) =>
  flags.filter((flag) => !VENDOR_FLAG_SET.has(flag));

/**
 * Merges a new verification verdict with existing built-in flags according to
 * the Organization's verification policy. On `"import"`, an invalid verdict
 * blocks the row when `actionOnInvalid === "block"`; on `"signup"`, the
 * Contact has already been accepted asynchronously so invalid addresses are
 * always flagged with `vendor-invalid`.
 */
export const applyVerificationVerdict = (input: {
  readonly existingFlags: readonly AddressFlag[];
  readonly mode: "import" | "signup";
  readonly settings: AddressVerificationSettings;
  readonly verdict: AddressVerificationVerdict;
}) => {
  const baseFlags = builtInAddressFlags(input.existingFlags);

  if (input.verdict === "invalid") {
    if (input.mode === "import" && input.settings.actionOnInvalid === "block") {
      return {
        reason: "vendor-invalid" as const,
        status: "blocked" as const,
      };
    }

    const next = new Set<AddressFlag>([...baseFlags, "vendor-invalid"]);

    return {
      flags: ALL_FLAG_ORDER.filter((flag) => next.has(flag)),
      status: "allowed" as const,
    };
  }

  if (input.verdict === "catch-all") {
    const next = new Set<AddressFlag>(
      input.settings.actionOnCatchAll === "flag"
        ? [...baseFlags, "vendor-catch-all"]
        : baseFlags
    );

    return {
      flags: ALL_FLAG_ORDER.filter((flag) => next.has(flag)),
      status: "allowed" as const,
    };
  }

  if (input.verdict === "unknown") {
    const next = new Set<AddressFlag>([...baseFlags, "vendor-unknown"]);

    return {
      flags: ALL_FLAG_ORDER.filter((flag) => next.has(flag)),
      status: "allowed" as const,
    };
  }

  const next = new Set<AddressFlag>(baseFlags);

  return {
    flags: ALL_FLAG_ORDER.filter((flag) => next.has(flag)),
    status: "allowed" as const,
  };
};

/**
 * Vendor-neutral port for optional customer-owned third-party email address
 * verification integrations (ZeroBounce, MillionVerifier, and Bouncer). API
 * keys are passed strictly as `Redacted` values and never returned or logged.
 */
export class AddressVerifier extends Context.Service<
  AddressVerifier,
  {
    /** Validates that the supplied vendor API key is accepted before saving. */
    readonly validateCredentials: (
      vendor: AddressVerificationVendor,
      apiKey: Redacted.Redacted<string>
    ) => Effect.Effect<
      void,
      InvalidIntegrationApiKey | AddressVerificationUnavailable
    >;
    /** Verifies one email address against the vendor and returns a normalized verdict. */
    readonly verify: (
      vendor: AddressVerificationVendor,
      apiKey: Redacted.Redacted<string>,
      email: string
    ) => Effect.Effect<
      AddressVerificationVerdict,
      InvalidIntegrationApiKey | AddressVerificationUnavailable
    >;
  }
>()("@repo/core/AddressVerifier") {}
