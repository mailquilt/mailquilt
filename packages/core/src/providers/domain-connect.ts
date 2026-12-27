import { createSign } from "node:crypto";

import type {
  DomainConnectDiscovery,
  DomainConnectStartResult,
  ProviderConnection,
  SendingDomain,
  SendingDomainConnectCompleteResult,
  SendingDomainId,
  TrackingDomainConnectCompleteResult,
} from "@repo/domain";
import {
  DOMAIN_CONNECT_LIMIT,
  DOMAIN_CONNECT_SENDING_SERVICE_ID,
  DOMAIN_CONNECT_STATE_TTL_MINUTES,
  DOMAIN_CONNECT_TRACKING_SERVICE_ID,
  DomainConnectStateInvalid,
  DomainConnectUnavailable,
  DomainName,
  TrackingDomainRequired,
} from "@repo/domain";
import {
  Context,
  DateTime,
  Duration,
  Effect,
  Option,
  Redacted,
  Schema,
} from "effect";

import { CurrentUser } from "../account/current-user.ts";
import {
  normalizeDnsHostname,
  TrackingDomainConfig,
} from "../delivery/tracking-domain-config.ts";
import { verifyTrackingDomain } from "../delivery/tracking-domain.ts";
import { PublicUrl } from "../instance/instance-config.ts";
import { currentOrganizationId } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { recordSecurityEvent } from "../organizations/security-events.ts";
import { consumeRateLimit } from "../security/rate-limiter.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import {
  checkSendingDomain,
  SendingDomains,
} from "../sending-domains/sending-domains.ts";
import { DomainConnectConfig } from "./domain-connect-config.ts";
import type { DomainConnectSigningConfig } from "./domain-connect-config.ts";
import { ProviderConnections } from "./provider-connections.ts";

/** Validated Domain Connect settings discovered for a domain's authoritative zone. */
export interface DomainConnectSettings {
  readonly providerId: string;
  readonly providerName: string;
  readonly urlSyncUX: string;
  readonly zoneDomain: string;
}

/**
 * Port: discovers whether a domain's DNS provider advertises Domain Connect
 * Sync UX via `_domainconnect.<zone>` TXT and `GET https://<urlAPI>/v2/<zone>/settings`
 * over `OutboundGuard` IP-pinned HTTPS (ADR 0046). Fails open to `Option.none()`.
 */
export class DomainConnect extends Context.Service<
  DomainConnect,
  {
    readonly discover: (
      domain: string
    ) => Effect.Effect<Option.Option<DomainConnectSettings>>;
  }
>()("@repo/core/DomainConnect") {}

const DOMAIN_CONNECT_RULE = {
  max: DOMAIN_CONNECT_LIMIT.max,
  window: Duration.minutes(DOMAIN_CONNECT_LIMIT.minutes),
};

const hasControlOrWhitespace = (value: string) => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index) ?? 0;

    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }

  return false;
};

const isDomainName = Schema.is(DomainName);

const stripTrailingSlash = (value: string) => {
  let end = value.length;

  while (end > 0 && value.codePointAt(end - 1) === 47) {
    end -= 1;
  }

  return value.slice(0, end);
};

/**
 * Validates a `_domainconnect` TXT `urlAPI` hostname: must be a bare public
 * DNS hostname without scheme, port, path, credentials, or control characters.
 */
export const validateDomainConnectUrlApi = (raw: string) => {
  const trimmed = raw.trim();

  if (
    trimmed === "" ||
    hasControlOrWhitespace(trimmed) ||
    trimmed.includes("/") ||
    trimmed.includes(":") ||
    trimmed.includes("@") ||
    trimmed.includes("?") ||
    trimmed.includes("#")
  ) {
    return null;
  }

  const normalized = normalizeDnsHostname(trimmed);

  return isDomainName(normalized) ? normalized : null;
};

/**
 * Validates a Domain Connect `urlSyncUX` base URL: must be strict `https://`
 * on the default port (443), carry a valid domain hostname (no IP literals or
 * embedded credentials), and omit query strings, fragments, and control
 * characters.
 */
export const validateDomainConnectSyncUxUrl = (raw: string) => {
  const trimmed = raw.trim();

  if (trimmed === "" || hasControlOrWhitespace(trimmed)) {
    return null;
  }

  const parsed = URL.parse(trimmed);

  if (
    parsed === null ||
    parsed.protocol !== "https:" ||
    (parsed.port !== "" && parsed.port !== "443") ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    !isDomainName(normalizeDnsHostname(parsed.hostname))
  ) {
    return null;
  }

  return stripTrailingSlash(parsed.toString());
};

/**
 * Computes the DNS label of `fqdn` relative to `zoneDomain` (`"@"` for the
 * zone apex itself), or `null` when `fqdn` does not sit inside `zoneDomain`.
 */
export const relativeHostLabel = (fqdn: string, zoneDomain: string) => {
  const normalizedFqdn = normalizeDnsHostname(fqdn);
  const normalizedZone = normalizeDnsHostname(zoneDomain);

  if (normalizedFqdn === "" || normalizedZone === "") {
    return null;
  }

  if (normalizedFqdn === normalizedZone) {
    return "@";
  }

  const suffix = `.${normalizedZone}`;

  if (!normalizedFqdn.endsWith(suffix)) {
    return null;
  }

  return normalizedFqdn.slice(0, -suffix.length);
};

const RFC3986_EXTRA_ENCODE = /[!'()*]/gu;

const encodeRfc3986 = (value: string) =>
  encodeURIComponent(value).replaceAll(
    RFC3986_EXTRA_ENCODE,
    (char) => `%${(char.codePointAt(0) ?? 0).toString(16).toUpperCase()}`
  );

const signDomainConnectQuery = (
  canonicalQuery: string,
  privateKeyPem: Redacted.Redacted<string>
) => {
  const signer = createSign("RSA-SHA256");

  signer.update(canonicalQuery, "utf-8");
  signer.end();

  return signer.sign(Redacted.value(privateKeyPem), "base64");
};

/**
 * Builds and RSA-SHA256 signs a Domain Connect Sync UX apply URL using a
 * canonical, lexicographically sorted RFC 3986 query string. Re-validates
 * `urlSyncUX` as strict HTTPS on default port 443 before returning.
 */
export const buildSignedDomainConnectUrl = (input: {
  readonly params:
    | ReadonlyMap<string, string>
    | Readonly<Record<string, string>>;
  readonly serviceId: string;
  readonly signing: DomainConnectSigningConfig;
  readonly urlSyncUX: string;
}) => {
  const safeSyncBase = validateDomainConnectSyncUxUrl(input.urlSyncUX);

  if (safeSyncBase === null) {
    return null;
  }

  const rawEntries =
    input.params instanceof Map
      ? [...input.params.entries()]
      : Object.entries(input.params);

  const canonicalQuery = rawEntries
    .filter(([key]) => key !== "sig" && key !== "key")
    .map(([key, value]) => [encodeRfc3986(key), encodeRfc3986(value)] as const)
    .toSorted(([keyA, valueA], [keyB, valueB]) => {
      if (keyA !== keyB) {
        return keyA < keyB ? -1 : 1;
      }

      if (valueA === valueB) {
        return 0;
      }

      return valueA < valueB ? -1 : 1;
    })
    .map(([key, value]) => `${key}=${value}`)
    .join("&");

  const signature = signDomainConnectQuery(
    canonicalQuery,
    input.signing.privateKeyPem
  );

  const signedSuffix = `sig=${encodeRfc3986(signature)}&key=${encodeRfc3986(input.signing.keyLabel)}`;

  const finalQuery =
    canonicalQuery === "" ? signedSuffix : `${canonicalQuery}&${signedSuffix}`;

  return `${safeSyncBase}/v2/domainTemplates/providers/${encodeRfc3986(input.signing.providerId)}/services/${encodeRfc3986(input.serviceId)}/apply?${finalQuery}`;
};

const DomainConnectStatePayload = Schema.Union([
  Schema.Struct({
    domain: DomainName,
    kind: Schema.Literal("tracking"),
    organizationId: Schema.String,
    providerName: Schema.String,
    userId: Schema.String,
  }),
  Schema.Struct({
    domain: DomainName,
    kind: Schema.Literal("sending"),
    organizationId: Schema.String,
    providerName: Schema.String,
    sendingDomainId: Schema.String,
    userId: Schema.String,
  }),
]);

const decodeStatePayload = Schema.decodeUnknownOption(
  Schema.fromJsonString(DomainConnectStatePayload)
);

const signDomainConnectState = (
  payload: typeof DomainConnectStatePayload.Type
) =>
  Effect.gen(function* signState() {
    const tokens = yield* SignedTokens;
    const now = yield* DateTime.now;

    const expiresAt = DateTime.add(now, {
      minutes: DOMAIN_CONNECT_STATE_TTL_MINUTES,
    });

    return yield* tokens.sign("domain-connect", JSON.stringify(payload), {
      expiresAt,
    });
  });

const verifyDomainConnectState = (state: string) =>
  Effect.gen(function* verifyState() {
    const tokens = yield* SignedTokens;

    const raw = yield* tokens.verify("domain-connect", state).pipe(
      Effect.mapError(
        () =>
          new DomainConnectStateInvalid({
            detail:
              "This Domain Connect session expired or is no longer valid. Start setup again or click Check now.",
          })
      )
    );

    const decoded = decodeStatePayload(raw);

    if (Option.isNone(decoded)) {
      return yield* new DomainConnectStateInvalid({
        detail:
          "This Domain Connect session could not be verified. Start setup again or click Check now.",
      });
    }

    return decoded.value;
  });

const UNAVAILABLE_DISCOVERY = {
  available: false,
  providerName: null,
} satisfies typeof DomainConnectDiscovery.Type;

const NOT_CONFIGURED = new DomainConnectUnavailable({
  detail: "Domain Connect is not configured on this Mailquilt installation.",
});

const NOT_SUPPORTED = (domain: string) =>
  new DomainConnectUnavailable({
    detail: `Your DNS provider for ${domain} does not advertise Domain Connect automatic setup.`,
  });

const domainOfEmail = (email: string) =>
  email.slice(email.lastIndexOf("@") + 1).toLowerCase();

const addSesDkimGroups = (
  domain: SendingDomain,
  zoneDomain: string,
  groupIds: string[],
  params: Map<string, string>
) => {
  const selectors = domain.dkimSelectors.slice(0, 3);

  for (const [index, selector] of selectors.entries()) {
    const dkimStatus = domain.check?.dkim.find(
      (entry) => entry.selector === selector
    )?.status;

    if (dkimStatus === "pass") {
      continue;
    }

    const slot = index + 1;

    const dkimHost = relativeHostLabel(
      `${selector}._domainkey.${domain.domain}`,
      zoneDomain
    );

    if (dkimHost !== null) {
      groupIds.push(`dkim${slot}`);
      params.set(`dkim${slot}Host`, dkimHost);
      params.set(`dkim${slot}Target`, `${selector}.dkim.amazonses.com`);
    }
  }
};

const addSesTemplateGroups = (input: {
  readonly domain: SendingDomain;
  readonly groupIds: string[];
  readonly params: Map<string, string>;
  readonly sesRegion: string;
  readonly zoneDomain: string;
}) => {
  const { domain, groupIds, params, sesRegion, zoneDomain } = input;

  addSesDkimGroups(domain, zoneDomain, groupIds, params);

  const returnPathInsideDomain =
    domain.returnPath !== null &&
    relativeHostLabel(domain.returnPath, domain.domain) !== null;

  const needsSpf =
    domain.check === null || domain.check.spf.problem === "missing";

  if (needsSpf) {
    const spfTarget = returnPathInsideDomain
      ? domain.returnPath
      : domain.domain;

    const spfHost = relativeHostLabel(spfTarget, zoneDomain);

    if (spfHost !== null) {
      groupIds.push("spf");
      params.set("spfHost", spfHost);
      params.set("spfRule", "include:amazonses.com");
    }
  }

  const needsReturnPathMx = domain.check?.returnPath?.hasMx !== true;

  if (
    needsReturnPathMx &&
    returnPathInsideDomain &&
    domain.returnPath !== domain.domain
  ) {
    const returnPathHost = relativeHostLabel(domain.returnPath, zoneDomain);

    if (returnPathHost !== null) {
      groupIds.push("return-path");
      params.set("returnPathHost", returnPathHost);
      params.set("returnPathMx", `feedback-smtp.${sesRegion}.amazonses.com`);
    }
  }
};

const sendingDomainTemplateParams = (input: {
  readonly connections: readonly ProviderConnection[];
  readonly dmarcPolicy: "none" | "quarantine";
  readonly domain: SendingDomain;
  readonly redirectUri: string;
  readonly state: string;
  readonly zoneDomain: string;
}) => {
  const { connections, dmarcPolicy, domain, redirectUri, state, zoneDomain } =
    input;

  if (relativeHostLabel(domain.domain, zoneDomain) === null) {
    return null;
  }

  const ses = connections.find(
    (connection) =>
      connection.provider === "ses" &&
      domainOfEmail(connection.from.email) === domain.domain
  );

  const groupIds: string[] = [];

  const params = new Map<string, string>([
    ["domain", zoneDomain],
    ["redirect_uri", redirectUri],
    ["state", state],
  ]);

  if (ses?.provider === "ses") {
    addSesTemplateGroups({
      domain,
      groupIds,
      params,
      sesRegion: ses.ses.region,
      zoneDomain,
    });
  }

  const needsDmarc =
    domain.check === null || domain.check.dmarc.record === null;

  if (needsDmarc) {
    const dmarcHost = relativeHostLabel(`_dmarc.${domain.domain}`, zoneDomain);

    if (dmarcHost !== null) {
      groupIds.push("dmarc");
      params.set("dmarcHost", dmarcHost);
      params.set("dmarcPolicy", dmarcPolicy);
    }
  }

  if (groupIds.length === 0) {
    return null;
  }

  params.set("groupId", groupIds.join(","));

  return params;
};

/** Checks whether Domain Connect Sync UX is available for the Organization's Tracking Domain. */
export const getTrackingDomainConnect = Effect.gen(
  function* discoverTrackingDomainConnect() {
    const user = yield* CurrentUser;

    yield* consumeRateLimit(
      `domain-connect:user:${user.id}`,
      DOMAIN_CONNECT_RULE
    );

    const organizations = yield* Organizations;
    const organization = yield* organizations.current;

    if (organization.trackingDomain === null) {
      return yield* new TrackingDomainRequired();
    }

    const { signing } = yield* DomainConnectConfig;

    if (Option.isNone(signing)) {
      return UNAVAILABLE_DISCOVERY;
    }

    const domainConnect = yield* DomainConnect;

    const discovered = yield* domainConnect.discover(
      organization.trackingDomain
    );

    if (Option.isNone(discovered)) {
      return UNAVAILABLE_DISCOVERY;
    }

    const host = relativeHostLabel(
      organization.trackingDomain,
      discovered.value.zoneDomain
    );

    if (host === null || host === "@") {
      return UNAVAILABLE_DISCOVERY;
    }

    return {
      available: true,
      providerName: discovered.value.providerName,
    } satisfies typeof DomainConnectDiscovery.Type;
  }
);

/** Generates a signed Domain Connect Sync UX redirect URL for the Organization's Tracking Domain CNAME. */
export const startTrackingDomainConnect = Effect.gen(
  function* startTrackingConnect() {
    const user = yield* CurrentUser;

    yield* consumeRateLimit(
      `domain-connect:user:${user.id}`,
      DOMAIN_CONNECT_RULE
    );

    const organizations = yield* Organizations;
    const organization = yield* organizations.current;

    if (organization.trackingDomain === null) {
      return yield* new TrackingDomainRequired();
    }

    const { signing } = yield* DomainConnectConfig;

    if (Option.isNone(signing)) {
      return yield* NOT_CONFIGURED;
    }

    const domainConnect = yield* DomainConnect;

    const discovered = yield* domainConnect.discover(
      organization.trackingDomain
    );

    if (Option.isNone(discovered)) {
      return yield* NOT_SUPPORTED(organization.trackingDomain);
    }

    const host = relativeHostLabel(
      organization.trackingDomain,
      discovered.value.zoneDomain
    );

    if (host === null || host === "@") {
      return yield* new DomainConnectUnavailable({
        detail:
          "Tracking domains must be a subdomain beneath your DNS zone apex to use Domain Connect.",
      });
    }

    const trackingConfig = yield* TrackingDomainConfig;
    const publicUrl = yield* PublicUrl;
    const organizationId = yield* currentOrganizationId;

    const state = yield* signDomainConnectState({
      domain: organization.trackingDomain,
      kind: "tracking",
      organizationId,
      providerName: discovered.value.providerName,
      userId: user.id,
    });

    const redirectUri = `${stripTrailingSlash(publicUrl.origin)}/settings/tracking-domain`;

    const url = buildSignedDomainConnectUrl({
      params: {
        domain: discovered.value.zoneDomain,
        host,
        redirect_uri: redirectUri,
        state,
        target: normalizeDnsHostname(trackingConfig.cnameTarget),
      },
      serviceId: DOMAIN_CONNECT_TRACKING_SERVICE_ID,
      signing: signing.value,
      urlSyncUX: discovered.value.urlSyncUX,
    });

    if (url === null) {
      return yield* NOT_SUPPORTED(organization.trackingDomain);
    }

    return {
      providerName: discovered.value.providerName,
      url,
    } satisfies typeof DomainConnectStartResult.Type;
  }
);

/**
 * Verifies the HMAC-signed Domain Connect return `state` token for the
 * Organization's Tracking Domain and runs a live DNS CNAME check (never
 * marking DNS verified without live resolution).
 */
export const completeTrackingDomainConnect = (state: string) =>
  Effect.gen(function* completeTrackingConnect() {
    const user = yield* CurrentUser;

    yield* consumeRateLimit(
      `domain-connect:user:${user.id}`,
      DOMAIN_CONNECT_RULE
    );

    const organizations = yield* Organizations;
    const organization = yield* organizations.current;
    const organizationId = yield* currentOrganizationId;

    if (organization.trackingDomain === null) {
      return yield* new TrackingDomainRequired();
    }

    const verifiedState = yield* verifyDomainConnectState(state);

    if (
      verifiedState.kind !== "tracking" ||
      verifiedState.organizationId !== organizationId ||
      verifiedState.userId !== user.id ||
      verifiedState.domain !== organization.trackingDomain
    ) {
      return yield* new DomainConnectStateInvalid({
        detail:
          "This Domain Connect return link does not match your current session or tracking domain.",
      });
    }

    const updated = yield* verifyTrackingDomain;

    yield* recordSecurityEvent(
      "tracking_domain_dns_published",
      `Completed Domain Connect return check via ${verifiedState.providerName} for tracking domain ${organization.trackingDomain}.`
    );

    return {
      organization: updated,
      providerName: verifiedState.providerName,
    } satisfies typeof TrackingDomainConnectCompleteResult.Type;
  });

/** Checks whether Domain Connect Sync UX is available for a Sending Domain. */
export const getSendingDomainConnect = (sendingDomainId: SendingDomainId) =>
  Effect.gen(function* discoverSendingDomainConnect() {
    const user = yield* CurrentUser;

    yield* consumeRateLimit(
      `domain-connect:user:${user.id}`,
      DOMAIN_CONNECT_RULE
    );

    const domains = yield* SendingDomains;
    const domain = yield* domains.get(sendingDomainId);
    const { signing } = yield* DomainConnectConfig;

    if (Option.isNone(signing)) {
      return UNAVAILABLE_DISCOVERY;
    }

    const domainConnect = yield* DomainConnect;
    const discovered = yield* domainConnect.discover(domain.domain);

    if (Option.isNone(discovered)) {
      return UNAVAILABLE_DISCOVERY;
    }

    const connections = yield* ProviderConnections;
    const allConnections = yield* connections.all;

    const templateParams = sendingDomainTemplateParams({
      connections: allConnections,
      dmarcPolicy: "none",
      domain,
      redirectUri: "",
      state: "",
      zoneDomain: discovered.value.zoneDomain,
    });

    if (templateParams === null) {
      return UNAVAILABLE_DISCOVERY;
    }

    return {
      available: true,
      providerName: discovered.value.providerName,
    } satisfies typeof DomainConnectDiscovery.Type;
  });

/** Generates a signed Domain Connect Sync UX redirect URL for a Sending Domain. */
export const startSendingDomainConnect = (
  sendingDomainId: SendingDomainId,
  input: { readonly dmarcPolicy?: "none" | "quarantine" | undefined }
) =>
  Effect.gen(function* startSendingConnect() {
    const user = yield* CurrentUser;

    yield* consumeRateLimit(
      `domain-connect:user:${user.id}`,
      DOMAIN_CONNECT_RULE
    );

    const domains = yield* SendingDomains;
    const domain = yield* domains.get(sendingDomainId);
    const { signing } = yield* DomainConnectConfig;

    if (Option.isNone(signing)) {
      return yield* NOT_CONFIGURED;
    }

    const domainConnect = yield* DomainConnect;
    const discovered = yield* domainConnect.discover(domain.domain);

    if (Option.isNone(discovered)) {
      return yield* NOT_SUPPORTED(domain.domain);
    }

    const connections = yield* ProviderConnections;
    const allConnections = yield* connections.all;
    const publicUrl = yield* PublicUrl;
    const organizationId = yield* currentOrganizationId;

    const state = yield* signDomainConnectState({
      domain: domain.domain,
      kind: "sending",
      organizationId,
      providerName: discovered.value.providerName,
      sendingDomainId: domain.id,
      userId: user.id,
    });

    const redirectUri = `${stripTrailingSlash(publicUrl.origin)}/domains/${domain.id}`;

    const params = sendingDomainTemplateParams({
      connections: allConnections,
      dmarcPolicy: input.dmarcPolicy ?? "none",
      domain,
      redirectUri,
      state,
      zoneDomain: discovered.value.zoneDomain,
    });

    if (params === null) {
      return yield* new DomainConnectUnavailable({
        detail:
          "All Domain Connect DNS records for this domain are already configured.",
      });
    }

    const url = buildSignedDomainConnectUrl({
      params,
      serviceId: DOMAIN_CONNECT_SENDING_SERVICE_ID,
      signing: signing.value,
      urlSyncUX: discovered.value.urlSyncUX,
    });

    if (url === null) {
      return yield* NOT_SUPPORTED(domain.domain);
    }

    return {
      providerName: discovered.value.providerName,
      url,
    } satisfies typeof DomainConnectStartResult.Type;
  });

/**
 * Verifies the HMAC-signed Domain Connect return `state` token for a Sending
 * Domain and runs a live DNS check (never marking DNS verified without live
 * resolution).
 */
export const completeSendingDomainConnect = (
  sendingDomainId: SendingDomainId,
  state: string
) =>
  Effect.gen(function* completeSendingConnect() {
    const user = yield* CurrentUser;

    yield* consumeRateLimit(
      `domain-connect:user:${user.id}`,
      DOMAIN_CONNECT_RULE
    );

    const domains = yield* SendingDomains;
    const domain = yield* domains.get(sendingDomainId);
    const organizationId = yield* currentOrganizationId;
    const verifiedState = yield* verifyDomainConnectState(state);

    if (
      verifiedState.kind !== "sending" ||
      verifiedState.organizationId !== organizationId ||
      verifiedState.userId !== user.id ||
      verifiedState.sendingDomainId !== domain.id ||
      verifiedState.domain !== domain.domain
    ) {
      return yield* new DomainConnectStateInvalid({
        detail:
          "This Domain Connect return link does not match your current session or sending domain.",
      });
    }

    const refreshed = yield* checkSendingDomain(domain.id);

    yield* recordSecurityEvent(
      "sending_domain_dns_published",
      `Completed Domain Connect return check via ${verifiedState.providerName} for sending domain ${domain.domain}.`
    );

    return {
      domain: refreshed,
      providerName: verifiedState.providerName,
    } satisfies typeof SendingDomainConnectCompleteResult.Type;
  });
