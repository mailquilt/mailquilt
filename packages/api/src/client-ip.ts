import { normalizeConsentIp, scrubConsentUserAgent } from "@repo/domain";
import type { ConsentProof } from "@repo/domain";
import { Option } from "effect";
import type { HttpServerRequest } from "effect/http";

/**
 * Extracts the client's IP address from the configured trusted proxy header
 * (such as `cf-connecting-ip` on Cloudflare or `CLIENT_IP_HEADER` on Docker),
 * or falls back to the directly connected peer when no header is configured.
 */
export const clientIpFromHeaderOrPeer = (
  request: HttpServerRequest.HttpServerRequest,
  header: Option.Option<string>
) =>
  Option.match(header, {
    onNone: () => request.remoteAddress,
    onSome: (name) => Option.fromNullishOr(request.headers[name]),
  });

/**
 * Extracts normalized client IP and scrubbed User-Agent proof for a public
 * recipient-initiated consent action.
 */
export const consentProofFromRequest = (
  request: HttpServerRequest.HttpServerRequest,
  header: Option.Option<string>
) =>
  ({
    ipAddress: normalizeConsentIp(
      Option.getOrNull(clientIpFromHeaderOrPeer(request, header))
    ),
    userAgent: scrubConsentUserAgent(request.headers["user-agent"]),
  }) satisfies ConsentProof;
