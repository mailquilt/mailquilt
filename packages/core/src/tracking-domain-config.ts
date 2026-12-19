import { Context } from "effect";

const TRAILING_DOT = /\.$/u;

/** Normalizes a DNS hostname by trimming whitespace, stripping one trailing dot, and lowercasing. */
export const normalizeDnsHostname = (hostname: string) =>
  hostname.trim().replace(TRAILING_DOT, "").toLowerCase();

/**
 * Expected CNAME target hostname for custom Organization Tracking Domains
 * (`TRACKING_CNAME_TARGET`, defaulting to `PUBLIC_PAGES_URL` hostname).
 */
export class TrackingDomainConfig extends Context.Service<
  TrackingDomainConfig,
  {
    /** Lowercased expected CNAME target hostname without a trailing dot. */
    readonly cnameTarget: string;
  }
>()("@repo/core/TrackingDomainConfig") {}
