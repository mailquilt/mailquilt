import type {
  CloudflareDnsPreview,
  PlannedDnsAction,
  TrackingDomainCheck,
  TrackingDomainCloudflareDnsApplied,
} from "@repo/domain";
import {
  CLOUDFLARE_DNS_PUSH_LIMIT,
  DnsLookupFailed,
  DomainName,
  TrackingDomainRequired,
} from "@repo/domain";
import { DateTime, Duration, Effect, Option, Schema } from "effect";
import type { Redacted } from "effect";
import { HttpClientRequest } from "effect/http";
import { Dns } from "effect/net";

import { CurrentUser } from "../account/current-user.ts";
import { PublicPagesUrl } from "../instance/public-pages-url.ts";
import { PublicUrl } from "../instance/public-url.ts";
import { Organizations } from "../organizations/organizations.ts";
import { recordSecurityEvent } from "../organizations/security-events.ts";
import { CloudflareDns } from "../providers/cloudflare-dns.ts";
import type { ExistingCloudflareDnsRecord } from "../providers/cloudflare-dns.ts";
import { consumeRateLimit } from "../security/rate-limiter.ts";
import {
  detectDnsHost,
  DNS_FAILURES,
} from "../sending-domains/sending-domain-check.ts";
import { TrackingDomainCache } from "./tracking-domain-cache.ts";
import {
  normalizeDnsHostname,
  TrackingDomainConfig,
} from "./tracking-domain-config.ts";

const CLOUDFLARE_DNS_RULE = {
  max: CLOUDFLARE_DNS_PUSH_LIMIT.max,
  window: Duration.minutes(CLOUDFLARE_DNS_PUSH_LIMIT.minutes),
};

const isDomainName = Schema.is(DomainName);

const SAFE_HOSTNAME_CHARS = /^[a-z0-9.-]+$/u;

const TLS_ALLOW_SNAPSHOT_MAX_DOMAINS = 50_000;

const hostnameFromOrigin = (origin: string) =>
  Option.match(HttpClientRequest.toUrl(HttpClientRequest.get(origin)), {
    onNone: () => null,
    onSome: (url) => normalizeDnsHostname(url.hostname),
  });

const resolveCnameTargets = (name: string) =>
  Effect.gen(function* cnameRecordsAt() {
    const dns = yield* Dns.Dns;

    return yield* dns.resolve(name, "CNAME").pipe(
      Effect.map((records) => {
        const seen = new Set<string>();
        const targets: string[] = [];

        for (const record of records) {
          const normalized = normalizeDnsHostname(record.target);

          if (normalized !== "" && !seen.has(normalized)) {
            seen.add(normalized);
            targets.push(normalized);
          }
        }

        return targets;
      }),
      Effect.catchTag("DnsError", (error) =>
        error.reason === "NotFound"
          ? Effect.succeed<readonly string[]>([])
          : Effect.fail(
              new DnsLookupFailed({ detail: DNS_FAILURES[error.reason], name })
            )
      )
    );
  });

/**
 * Checks a Tracking Domain's live CNAME record against `expectedTarget`
 * (case-insensitive, trailing-dot normalized) and detects its DNS host via NS
 * lookup. A missing record returns `unverified` with `problem: "missing"`; a
 * resolver failure fails with `DnsLookupFailed`.
 */
export const checkTrackingDomainCname = (
  trackingDomain: string,
  expectedTarget: string
) =>
  Effect.gen(function* checkTrackingCname() {
    const normalizedDomain = normalizeDnsHostname(trackingDomain);
    const normalizedTarget = normalizeDnsHostname(expectedTarget);

    // WARNING: run lookups sequentially so networks that drop concurrent UDP DNS queries don't time out.
    const foundTargets = yield* resolveCnameTargets(normalizedDomain);
    const hostDetection = yield* detectDnsHost(normalizedDomain);
    const matched = foundTargets.includes(normalizedTarget);

    let problem: "missing" | "wrong-target" | null = null;

    if (!matched) {
      problem = foundTargets.length === 0 ? "missing" : "wrong-target";
    }

    return {
      checkedAt: yield* DateTime.now,
      cnameTarget: normalizedTarget,
      dnsHost: hostDetection.dnsHost,
      dnsZoneApex: hostDetection.dnsZoneApex,
      foundTargets: [...foundTargets],
      problem,
      status: matched ? "verified" : "unverified",
    } satisfies typeof TrackingDomainCheck.Type;
  });

/**
 * Resolves live DNS CNAME records for the current Organization's configured
 * Tracking Domain against `TrackingDomainConfig.cnameTarget`, persists the
 * verification status and diagnostics, and returns the updated Organization.
 */
export const verifyTrackingDomain = Effect.gen(
  function* verifyOrganizationTrackingDomain() {
    const organizations = yield* Organizations;
    const config = yield* TrackingDomainConfig;
    const organization = yield* organizations.current;

    if (organization.trackingDomain === null) {
      return yield* new TrackingDomainRequired();
    }

    const check = yield* checkTrackingDomainCname(
      organization.trackingDomain,
      config.cnameTarget
    );

    const updated = yield* organizations.saveTrackingDomainCheck(
      organization.trackingDomain,
      check
    );

    const cache = yield* Effect.serviceOption(TrackingDomainCache);

    if (Option.isSome(cache)) {
      cache.value.invalidateOrganization(organization.id);
    }

    return updated;
  }
);

/**
 * Computes the single non-destructive Cloudflare DNS action for a Tracking
 * Domain CNAME: skips if already present, skips if any conflicting record
 * exists at the hostname (CNAME cannot coexist with other records), and
 * otherwise plans a DNS-only (`proxied: false`) create.
 */
export const planTrackingDomainCloudflareDns = (
  trackingDomain: string,
  expectedTarget: string,
  existingRecords: readonly ExistingCloudflareDnsRecord[]
) => {
  const name = normalizeDnsHostname(trackingDomain);
  const content = normalizeDnsHostname(expectedTarget);

  const alreadyMatches = existingRecords.some(
    (candidate) =>
      candidate.type.toUpperCase() === "CNAME" &&
      normalizeDnsHostname(candidate.content) === content
  );

  if (alreadyMatches) {
    return [
      {
        action: "already-present",
        content,
        name,
        priority: null,
        reason: "Already published in Cloudflare DNS.",
        type: "CNAME",
      },
    ] satisfies (typeof PlannedDnsAction.Type)[];
  }

  if (existingRecords.length > 0) {
    return [
      {
        action: "skip-existing-conflict",
        content,
        name,
        priority: null,
        reason:
          "Another DNS record already exists at this hostname. Review or remove it in Cloudflare DNS before adding the CNAME.",
        type: "CNAME",
      },
    ] satisfies (typeof PlannedDnsAction.Type)[];
  }

  return [
    {
      action: "create",
      content,
      name,
      priority: null,
      reason:
        "No existing record found at this hostname. Mailquilt will create it as DNS only and verify DNS right away.",
      type: "CNAME",
    },
  ] satisfies (typeof PlannedDnsAction.Type)[];
};

/**
 * Previews or applies the Tracking Domain CNAME record to Cloudflare DNS using
 * an ephemeral `Redacted` API token (ADR 0023). Never persists the token,
 * always sets `proxied: false`, never overwrites conflicting records, and
 * enforces a per-user 10/10min rate limit.
 */
export const publishTrackingDomainToCloudflare = (input: {
  readonly apiToken: Redacted.Redacted<string>;
  readonly mode: "preview" | "apply";
}) =>
  Effect.gen(function* publishTrackingCnameToCloudflare() {
    const user = yield* CurrentUser;

    yield* consumeRateLimit(
      `cloudflare-dns:user:${user.id}`,
      CLOUDFLARE_DNS_RULE
    );

    const organizations = yield* Organizations;
    const config = yield* TrackingDomainConfig;
    const cloudflareDns = yield* CloudflareDns;
    const organization = yield* organizations.current;

    if (organization.trackingDomain === null) {
      return yield* new TrackingDomainRequired();
    }

    const { trackingDomain } = organization;
    const zone = yield* cloudflareDns.findZone(input.apiToken, trackingDomain);

    const existing = yield* cloudflareDns.listRecords(
      input.apiToken,
      zone.id,
      trackingDomain
    );

    const actions = planTrackingDomainCloudflareDns(
      trackingDomain,
      config.cnameTarget,
      existing
    );

    if (input.mode === "preview") {
      return {
        actions,
        mode: "preview" as const,
        zoneName: zone.name,
      } satisfies typeof CloudflareDnsPreview.Type;
    }

    let appliedCount = 0;
    let skippedCount = 0;

    for (const action of actions) {
      if (action.action !== "create") {
        skippedCount += 1;
        continue;
      }

      yield* cloudflareDns.createRecord(input.apiToken, zone.id, {
        content: action.content,
        name: action.name,
        type: "CNAME",
      });

      appliedCount += 1;
    }

    if (appliedCount > 0) {
      yield* recordSecurityEvent(
        "tracking_domain_dns_published",
        `Published CNAME record for tracking domain ${trackingDomain} to Cloudflare zone "${zone.name}".`
      );
    }

    const refreshed = yield* checkTrackingDomainCname(
      trackingDomain,
      config.cnameTarget
    ).pipe(
      Effect.flatMap((check) =>
        organizations.saveTrackingDomainCheck(trackingDomain, check)
      ),
      Effect.catchTag("DnsLookupFailed", () => Effect.succeed(organization)),
      Effect.catchTag("OrganizationNotFound", () =>
        Effect.succeed(organization)
      ),
      Effect.catchTag("InsufficientRole", () => Effect.succeed(organization))
    );

    const cache = yield* Effect.serviceOption(TrackingDomainCache);

    if (Option.isSome(cache)) {
      cache.value.invalidateOrganization(organization.id);
    }

    return {
      actions,
      appliedCount,
      mode: "apply" as const,
      organization: refreshed,
      skippedCount,
      zoneName: zone.name,
    } satisfies typeof TrackingDomainCloudflareDnsApplied.Type;
  });

/**
 * Whether `rawDomain` is authorized for automated reverse-proxy TLS
 * provisioning (`GET /api/internal/tls-allow`). Returns `true` if and only if
 * the normalized hostname matches `APP_URL`, `PUBLIC_PAGES_URL`, or an active
 * (non-suspended) Organization's verified `tracking_domain`.
 */
export const isTlsDomainAllowed = (rawDomain: string) =>
  Effect.gen(function* checkTlsAllow() {
    const trimmed = rawDomain.trim();

    if (trimmed === "" || trimmed.includes("..")) {
      return false;
    }

    const normalized = normalizeDnsHostname(trimmed);

    if (normalized === "" || !SAFE_HOSTNAME_CHARS.test(normalized)) {
      return false;
    }

    const publicUrl = yield* PublicUrl;
    const publicPagesUrl = yield* PublicPagesUrl;
    const appHostname = hostnameFromOrigin(publicUrl.origin);
    const publicPagesHostname = hostnameFromOrigin(publicPagesUrl.origin);

    if (normalized === appHostname || normalized === publicPagesHostname) {
      return true;
    }

    if (!isDomainName(normalized)) {
      return false;
    }

    const organizations = yield* Organizations;
    const cache = yield* Effect.serviceOption(TrackingDomainCache);

    if (Option.isSome(cache)) {
      if (organizations.listVerifiedTrackingDomains !== undefined) {
        const listDomains = organizations.listVerifiedTrackingDomains;

        const snapshot = yield* cache.value.getOrLoadTlsAllowedSnapshot(() =>
          listDomains(TLS_ALLOW_SNAPSHOT_MAX_DOMAINS + 1).pipe(
            Effect.map((rows) => {
              const complete = rows.length <= TLS_ALLOW_SNAPSHOT_MAX_DOMAINS;

              const domains = new Set(
                complete ? rows : rows.slice(0, TLS_ALLOW_SNAPSHOT_MAX_DOMAINS)
              );

              return { complete, domains };
            })
          )
        );

        if (snapshot.domains.has(normalized)) {
          return true;
        }

        if (snapshot.complete) {
          return false;
        }
      }

      return yield* cache.value.getOrLoadTlsAllowed(normalized, () =>
        organizations.isVerifiedTrackingDomainAllowed(normalized)
      );
    }

    return yield* organizations.isVerifiedTrackingDomainAllowed(normalized);
  });
