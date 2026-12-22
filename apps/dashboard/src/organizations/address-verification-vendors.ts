import type { AddressVerificationVendor } from "@repo/domain";

/** Display metadata for a supported third-party address verification vendor. */
export interface AddressVerificationVendorInfo {
  readonly host: string;
  readonly keyHelper: string;
  readonly name: string;
  readonly radioDescription: string;
}

/** Ordered list of supported third-party address verification vendors for UI pickers. */
export const ADDRESS_VERIFICATION_VENDOR_ORDER = [
  "zerobounce",
  "millionverifier",
  "bouncer",
] as const satisfies readonly AddressVerificationVendor[];

const ADDRESS_VERIFICATION_VENDORS: Record<
  AddressVerificationVendor,
  AddressVerificationVendorInfo
> = {
  bouncer: {
    host: "api.usebouncer.com",
    keyHelper:
      "Sent via x-api-key header only. Encrypted at rest and write-only.",
    name: "Bouncer",
    radioDescription:
      "EU-hosted in Frankfurt. Sends addresses to api.usebouncer.com with an x-api-key header.",
  },
  millionverifier: {
    host: "api.millionverifier.com",
    keyHelper: "Encrypted at rest and write-only. Never shown again or logged.",
    name: "MillionVerifier",
    radioDescription:
      "Sends addresses to api.millionverifier.com using your MillionVerifier API key.",
  },
  zerobounce: {
    host: "api.zerobounce.net",
    keyHelper: "Encrypted at rest and write-only. Never shown again or logged.",
    name: "ZeroBounce",
    radioDescription:
      "Sends addresses to api.zerobounce.net using your ZeroBounce API key.",
  },
};

/** Returns display metadata for a configured or selected address verification vendor. */
export const addressVerificationVendorInfo = (
  vendor: AddressVerificationVendor
) => ADDRESS_VERIFICATION_VENDORS[vendor];
