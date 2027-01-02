import type {
  CloudflareDnsPreview,
  OrganizationId,
  PublicPagesDomainCloudflareDnsApplied,
  PublicPagesDomainState,
} from "@repo/domain";
import {
  CLOUDFLARE_DNS_PUSH_LIMIT,
  PublicPagesDomainName,
  PublicPagesDomainRequired,
  PublicPagesDomainStatus,
  PublicPagesDomainUnavailable,
} from "@repo/domain";
import type { DateTime, Redacted } from "effect";
import { Duration, Effect, Option, Schema } from "effect";
import { HttpClientRequest } from "effect/http";

import { CurrentUser } from "../account/current-user.ts";
import { TrackingDomainCache } from "../delivery/tracking-domain-cache.ts";
import type { PublicPagesDomainSnapshot } from "../delivery/tracking-domain-cache.ts";
import {
  normalizeDnsHostname,
  TrackingDomainConfig,
} from "../delivery/tracking-domain-config.ts";
import {
  checkTrackingDomainCname,
  planTrackingDomainCloudflareDns,
} from "../delivery/tracking-domain.ts";
import { PublicPagesUrl, PublicUrl } from "../instance/instance-config.ts";
import { SignupPageCache } from "../lists/signup-page-cache.ts";
import { CloudflareDns } from "../providers/cloudflare-dns.ts";
import { consumeRateLimit } from "../security/rate-limiter.ts";
import {
  CurrentOrganization,
  currentOrganizationId,
} from "./current-organization.ts";
import { Organizations } from "./organizations.ts";
import type { PublicPagesDomainHostLookup } from "./organizations.ts";
import { recordSecurityEvent } from "./security-events.ts";

const CLOUDFLARE_DNS_RULE = {
  max: CLOUDFLARE_DNS_PUSH_LIMIT.max,
  window: Duration.minutes(CLOUDFLARE_DNS_PUSH_LIMIT.minutes),
};

const isPublicPagesDomainName = Schema.is(PublicPagesDomainName);

const SAFE_HOSTNAME_CHARS = /^[a-z0-9.-]+$/u;

const PUBLIC_PAGES_DOMAIN_SNAPSHOT_MAX_DOMAINS = 50_000;

const hostnameFromOrigin = (origin: string) =>
  Option.match(HttpClientRequest.toUrl(HttpClientRequest.get(origin)), {
    onNone: () => null,
    onSome: (url) => normalizeDnsHostname(url.hostname),
  });

const trimTrailingSlashes = (origin: string) => {
  let result = origin;

  while (result.endsWith("/")) {
    result = result.slice(0, -1);
  }

  return result;
};

/**
 * Returns the verified `public_pages_domain` hostname (lowercased, without
 * scheme) when configured AND verified, or `null` otherwise.
 */
export const verifiedPublicPagesDomainOf = (
  state?: {
    readonly publicPagesDomain?: string | null | undefined;
    readonly publicPagesDomainVerifiedAt?: DateTime.Utc | null | undefined;
  } | null
) => {
  const raw = state?.publicPagesDomain;

  if (
    raw === undefined ||
    raw === null ||
    state?.publicPagesDomainVerifiedAt === undefined ||
    state.publicPagesDomainVerifiedAt === null
  ) {
    return null;
  }

  const normalized = normalizeDnsHostname(raw);

  return normalized === "" ? null : normalized;
};

/**
 * Resolves the effective public-pages origin for an Organization: returns
 * `https://<public_pages_domain>` when configured and verified, falling back to
 * `defaultOrigin` (`PUBLIC_PAGES_URL`) when unset or unverified.
 */
export const resolvePublicPagesOrigin = (
  defaultOrigin: string,
  state?: {
    readonly publicPagesDomain?: string | null | undefined;
    readonly publicPagesDomainVerifiedAt?: DateTime.Utc | null | undefined;
  } | null
) => {
  const verifiedDomain = verifiedPublicPagesDomainOf(state);

  if (verifiedDomain !== null) {
    return `https://${verifiedDomain}`;
  }

  return trimTrailingSlashes(defaultOrigin);
};

/**
 * Reads the effective public-pages origin for the current Organization:
 * `https://<public_pages_domain>` when verified, otherwise `PublicPagesUrl.origin`.
 * Falls back gracefully when `Organizations` or `CurrentOrganization` is absent
 * in isolated unit tests.
 */
export const currentOrganizationPublicPagesOrigin = Effect.gen(
  function* readCurrentOrgPublicPagesOrigin() {
    const { origin } = yield* PublicPagesUrl;
    const organizations = yield* Effect.serviceOption(Organizations);

    if (
      Option.isNone(organizations) ||
      organizations.value.publicPagesDomain === undefined
    ) {
      return trimTrailingSlashes(origin);
    }

    const currentOrg = yield* Effect.serviceOption(CurrentOrganization);

    if (Option.isNone(currentOrg)) {
      return trimTrailingSlashes(origin);
    }

    const state = yield* organizations.value.publicPagesDomain;

    if (Option.isNone(state)) {
      return trimTrailingSlashes(origin);
    }

    return resolvePublicPagesOrigin(origin, {
      publicPagesDomain: state.value.domain,
      publicPagesDomainVerifiedAt: state.value.verifiedAt,
    });
  }
);

const invalidatePublicPagesDomainCaches = (organizationId: OrganizationId) =>
  Effect.gen(function* invalidateDomainCaches() {
    const trackingCache = yield* Effect.serviceOption(TrackingDomainCache);

    if (Option.isSome(trackingCache)) {
      trackingCache.value.invalidateOrganization(organizationId);
    }

    const signupCache = yield* Effect.serviceOption(SignupPageCache);

    if (Option.isSome(signupCache)) {
      signupCache.value.invalidateOrganization(organizationId);
    }
  });

/** Reads the current Organization's Public Pages Domain status and expected CNAME target. */
export const getPublicPagesDomainStatus = Effect.gen(
  function* readPublicPagesDomainStatus() {
    const organizations = yield* Organizations;
    const config = yield* TrackingDomainConfig;
    const organization = yield* organizations.current;

    let status: PublicPagesDomainState = "not_configured";

    if (organization.publicPagesDomain !== null) {
      status =
        organization.publicPagesDomainVerifiedAt === null
          ? "pending"
          : "verified";
    }

    return new PublicPagesDomainStatus({
      cnameTarget: config.cnameTarget,
      lastCheck: organization.publicPagesDomainLastCheck,
      publicPagesDomain: organization.publicPagesDomain,
      status,
      verifiedAt: organization.publicPagesDomainVerifiedAt,
    });
  }
);

/** Sets or clears the custom hostname used for an Organization's public pages. */
export const updatePublicPagesDomain = (publicPagesDomain: string | null) =>
  Effect.gen(function* savePublicPagesDomain() {
    let normalized: string | null = null;

    if (publicPagesDomain !== null) {
      normalized = normalizeDnsHostname(publicPagesDomain);

      if (!isPublicPagesDomainName(normalized)) {
        return yield* new PublicPagesDomainUnavailable();
      }

      const publicUrl = yield* PublicUrl;
      const publicPagesUrl = yield* PublicPagesUrl;
      const trackingDomainConfig = yield* TrackingDomainConfig;
      const appHostname = hostnameFromOrigin(publicUrl.origin);
      const publicPagesHostname = hostnameFromOrigin(publicPagesUrl.origin);

      if (
        normalized === appHostname ||
        normalized === publicPagesHostname ||
        normalized === trackingDomainConfig.cnameTarget
      ) {
        return yield* new PublicPagesDomainUnavailable();
      }
    }

    const organizations = yield* Organizations;

    if (organizations.updatePublicPagesDomain === undefined) {
      return yield* Effect.die(
        new Error("Organizations.updatePublicPagesDomain is not implemented")
      );
    }

    const organizationId = yield* currentOrganizationId;
    const updated = yield* organizations.updatePublicPagesDomain(normalized);

    yield* invalidatePublicPagesDomainCaches(organizationId);

    return updated;
  });

/** Removes the current Organization's custom public pages domain. */
export const removePublicPagesDomain = updatePublicPagesDomain(null).pipe(
  Effect.catchTags({
    PublicPagesDomainMatchesTrackingDomain: Effect.die,
    PublicPagesDomainUnavailable: Effect.die,
  })
);

/**
 * Resolves live DNS CNAME records for the current Organization's configured
 * Public Pages Domain against `TrackingDomainConfig.cnameTarget`, persists the
 * verification status and diagnostics, and returns the updated Organization.
 */
export const verifyPublicPagesDomain = Effect.gen(
  function* verifyOrgPublicPagesDomain() {
    const organizations = yield* Organizations;
    const config = yield* TrackingDomainConfig;
    const organization = yield* organizations.current;

    if (organization.publicPagesDomain === null) {
      return yield* new PublicPagesDomainRequired();
    }

    if (organizations.savePublicPagesDomainCheck === undefined) {
      return yield* Effect.die(
        new Error("Organizations.savePublicPagesDomainCheck is not implemented")
      );
    }

    const check = yield* checkTrackingDomainCname(
      organization.publicPagesDomain,
      config.cnameTarget
    );

    const updated = yield* organizations.savePublicPagesDomainCheck(
      organization.publicPagesDomain,
      check
    );

    yield* invalidatePublicPagesDomainCaches(organization.id);

    return updated;
  }
);

/**
 * Previews or applies the Public Pages Domain CNAME record to Cloudflare DNS
 * using an ephemeral `Redacted` API token (ADR 0023). Never persists the token,
 * always sets `proxied: false`, never overwrites conflicting records, and
 * enforces a per-user 10/10min rate limit.
 */
export const publishPublicPagesDomainToCloudflare = (input: {
  readonly apiToken: Redacted.Redacted<string>;
  readonly mode: "preview" | "apply";
}) =>
  Effect.gen(function* publishPublicPagesCnameToCloudflare() {
    const user = yield* CurrentUser;

    yield* consumeRateLimit(
      `cloudflare-dns:user:${user.id}`,
      CLOUDFLARE_DNS_RULE
    );

    const organizations = yield* Organizations;
    const config = yield* TrackingDomainConfig;
    const cloudflareDns = yield* CloudflareDns;
    const organization = yield* organizations.current;

    if (organization.publicPagesDomain === null) {
      return yield* new PublicPagesDomainRequired();
    }

    if (organizations.savePublicPagesDomainCheck === undefined) {
      return yield* Effect.die(
        new Error("Organizations.savePublicPagesDomainCheck is not implemented")
      );
    }

    const saveCheck = organizations.savePublicPagesDomainCheck;
    const { publicPagesDomain } = organization;

    const zone = yield* cloudflareDns.findZone(
      input.apiToken,
      publicPagesDomain
    );

    const existing = yield* cloudflareDns.listRecords(
      input.apiToken,
      zone.id,
      publicPagesDomain
    );

    const actions = planTrackingDomainCloudflareDns(
      publicPagesDomain,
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
        `Published CNAME record for public pages domain ${publicPagesDomain} to Cloudflare zone "${zone.name}".`
      );
    }

    const refreshed = yield* checkTrackingDomainCname(
      publicPagesDomain,
      config.cnameTarget
    ).pipe(
      Effect.flatMap((check) => saveCheck(publicPagesDomain, check)),
      Effect.catchTag("DnsLookupFailed", () => Effect.succeed(organization)),
      Effect.catchTag("OrganizationNotFound", () =>
        Effect.succeed(organization)
      ),
      Effect.catchTag("InsufficientRole", () => Effect.succeed(organization))
    );

    yield* invalidatePublicPagesDomainCaches(organization.id);

    return {
      actions,
      appliedCount,
      mode: "apply" as const,
      organization: refreshed,
      skippedCount,
      zoneName: zone.name,
    } satisfies typeof PublicPagesDomainCloudflareDnsApplied.Type;
  });

/**
 * Classifies an incoming HTTP `Host` header against configured Organization
 * `public_pages_domain` rows, backed by `TrackingDomainCache` when available.
 */
export const lookupPublicPagesDomainHost = (rawHostname: string) =>
  Effect.gen(function* resolvePublicPagesHost() {
    const trimmed = rawHostname.trim();

    if (trimmed === "" || trimmed.includes("..")) {
      return { kind: "none" } satisfies PublicPagesDomainHostLookup;
    }

    const normalized = normalizeDnsHostname(trimmed);

    if (
      normalized === "" ||
      !SAFE_HOSTNAME_CHARS.test(normalized) ||
      !isPublicPagesDomainName(normalized)
    ) {
      return { kind: "none" } satisfies PublicPagesDomainHostLookup;
    }

    const organizations = yield* Effect.serviceOption(Organizations);

    if (Option.isNone(organizations)) {
      return { kind: "none" } satisfies PublicPagesDomainHostLookup;
    }

    const load = () => {
      if (organizations.value.lookupPublicPagesDomainHost !== undefined) {
        return organizations.value.lookupPublicPagesDomainHost(normalized);
      }

      if (
        organizations.value.findActiveOrganizationByPublicPagesDomain !==
        undefined
      ) {
        return organizations.value
          .findActiveOrganizationByPublicPagesDomain(normalized)
          .pipe(
            Effect.map(
              Option.match<PublicPagesDomainHostLookup, OrganizationId>({
                onNone: () => ({ kind: "none" }),
                onSome: (organizationId) => ({
                  kind: "active",
                  organizationId,
                }),
              })
            )
          );
      }

      return Effect.succeed<PublicPagesDomainHostLookup>({ kind: "none" });
    };

    const cache = yield* Effect.serviceOption(TrackingDomainCache);

    if (Option.isSome(cache)) {
      if (
        cache.value.getOrLoadPublicPagesDomainSnapshot !== undefined &&
        organizations.value.listPublicPagesDomains !== undefined
      ) {
        const listDomains = organizations.value.listPublicPagesDomains;

        const snapshot = yield* cache.value.getOrLoadPublicPagesDomainSnapshot(
          () =>
            listDomains(PUBLIC_PAGES_DOMAIN_SNAPSHOT_MAX_DOMAINS + 1).pipe(
              Effect.map((rows) => {
                const complete =
                  rows.length <= PUBLIC_PAGES_DOMAIN_SNAPSHOT_MAX_DOMAINS;

                const bounded = complete
                  ? rows
                  : rows.slice(0, PUBLIC_PAGES_DOMAIN_SNAPSHOT_MAX_DOMAINS);

                const hosts = new Map<string, PublicPagesDomainHostLookup>();

                for (const entry of bounded) {
                  const key = normalizeDnsHostname(entry.domain);

                  if (key !== "") {
                    hosts.set(key, entry.lookup);
                  }
                }

                return { complete, hosts } satisfies PublicPagesDomainSnapshot;
              })
            )
        );

        const matched = snapshot.hosts.get(normalized);

        if (matched !== undefined) {
          return matched;
        }

        if (snapshot.complete) {
          return { kind: "none" } satisfies PublicPagesDomainHostLookup;
        }
      }

      if (cache.value.getOrLoadPublicPagesDomainHost !== undefined) {
        return yield* cache.value.getOrLoadPublicPagesDomainHost(
          normalized,
          load
        );
      }
    }

    return yield* load();
  });
