import type {
  CloudflareDnsApplied,
  CloudflareDnsPreview,
  CloudflareDnsRecordInput,
  CloudflareDnsRecordType,
  PlannedDnsAction,
  ProviderConnection,
  SendingDomain,
  SendingDomainId,
} from "@repo/domain";
import { CLOUDFLARE_DNS_PUSH_LIMIT, SendFailed } from "@repo/domain";
import { Context, Duration, Effect, Option } from "effect";
import type { Redacted } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { TrackingDomainConfig } from "../delivery/tracking-domain-config.ts";
import { DeploymentMode } from "../instance/instance-config.ts";
import { captureTelemetry } from "../observability/telemetry-port.ts";
import { currentOrganizationId } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { recordSecurityEvent } from "../organizations/security-events.ts";
import { consumeRateLimit } from "../security/rate-limiter.ts";
import { checkSendingDomainDns } from "../sending-domains/sending-domain-check.ts";
import {
  invalidateSendingDomainReadyCache,
  SendingDomains,
} from "../sending-domains/sending-domains.ts";
import { ProviderConnections } from "./provider-connections.ts";

/** One existing Cloudflare DNS record returned when inspecting a zone before writing. */
export interface ExistingCloudflareDnsRecord {
  readonly content: string;
  readonly id: string;
  readonly name: string;
  readonly priority?: number | undefined;
  readonly type: string;
}

interface CreateRecordInput {
  readonly content: string;
  readonly name: string;
  priority?: number;
  readonly type: CloudflareDnsRecordType;
}

/** One Cloudflare DNS zone matching a Sending Domain. */
export interface CloudflareDnsZone {
  readonly id: string;
  readonly name: string;
}

/**
 * Port: ephemeral Cloudflare DNS zone inspection and record creation
 * (ADR 0023). Tokens are passed per call as `Redacted` values, never persisted,
 * and every created record sets `proxied: false`.
 */
export class CloudflareDns extends Context.Service<
  CloudflareDns,
  {
    readonly findZone: (
      apiToken: Redacted.Redacted<string>,
      domain: string
    ) => Effect.Effect<CloudflareDnsZone, SendFailed>;
    readonly listRecords: (
      apiToken: Redacted.Redacted<string>,
      zoneId: string,
      name: string
    ) => Effect.Effect<readonly ExistingCloudflareDnsRecord[], SendFailed>;
    readonly createRecord: (
      apiToken: Redacted.Redacted<string>,
      zoneId: string,
      record: {
        readonly content: string;
        readonly name: string;
        readonly priority?: number | undefined;
        readonly type: CloudflareDnsRecordType;
      }
    ) => Effect.Effect<void, SendFailed>;
  }
>()("@repo/core/CloudflareDns") {}

const CLOUDFLARE_DNS_RULE = {
  max: CLOUDFLARE_DNS_PUSH_LIMIT.max,
  window: Duration.minutes(CLOUDFLARE_DNS_PUSH_LIMIT.minutes),
};

const OUTER_QUOTES = /^"(?<inner>.*)"$/su;
const DMARC_PREFIX = /^v=DMARC1(?:\s*;|\s*$)/u;
const SPF_PREFIX = /^v=spf1(?:\s|$)/iu;

const stripTrailingDots = (value: string) => {
  let end = value.length;

  while (end > 0 && value.codePointAt(end - 1) === 46) {
    end -= 1;
  }

  return value.slice(0, end);
};

const normalizeName = (name: string) =>
  stripTrailingDots(name.trim().toLowerCase());

const normalizeContent = (type: string, content: string) => {
  const trimmed = content.trim();

  if (type === "TXT") {
    const match = OUTER_QUOTES.exec(trimmed);

    return match?.groups?.inner ?? trimmed;
  }

  return stripTrailingDots(trimmed.toLowerCase());
};

const belongsToSendingDomain = (name: string, sendingDomain: string) => {
  const normalizedName = normalizeName(name);
  const normalizedDomain = normalizeName(sendingDomain);

  return (
    normalizedName === normalizedDomain ||
    normalizedName.endsWith(`.${normalizedDomain}`)
  );
};

/**
 * Computes non-destructive Cloudflare DNS actions for a Sending Domain:
 * never modifies apex MX records, never adds duplicate DMARC or SPF records,
 * never overwrites conflicting DKIM records, and skips records already present.
 */
export const planCloudflareDnsChanges = (
  sendingDomain: string,
  desiredRecords: readonly (typeof CloudflareDnsRecordInput.Type)[],
  existingByName: ReadonlyMap<string, readonly ExistingCloudflareDnsRecord[]>
) => {
  const normalizedDomain = normalizeName(sendingDomain);
  const actions: (typeof PlannedDnsAction.Type)[] = [];
  const plannedByName = new Map<string, ExistingCloudflareDnsRecord[]>();

  const recordsForName = (name: string) => {
    const cached = plannedByName.get(name);

    if (cached !== undefined) {
      return cached;
    }

    const copied = [...(existingByName.get(name) ?? [])];
    plannedByName.set(name, copied);

    return copied;
  };

  for (const record of desiredRecords) {
    const name = normalizeName(record.name);
    const priority = record.type === "MX" ? (record.priority ?? 10) : null;
    const normalizedDesired = normalizeContent(record.type, record.content);
    const existing = recordsForName(name);

    if (record.type === "MX" && name === normalizedDomain) {
      actions.push({
        action: "skip-existing-conflict",
        content: record.content,
        name,
        priority,
        reason:
          "Skipped apex MX record so Mailquilt never changes your domain's main mail routing.",
        type: record.type,
      });
      continue;
    }

    const alreadyMatches = existing.some((candidate) => {
      if (candidate.type.toUpperCase() !== record.type) {
        return false;
      }

      const contentMatches =
        normalizeContent(record.type, candidate.content) === normalizedDesired;

      if (record.type === "MX") {
        return contentMatches && (candidate.priority ?? 10) === priority;
      }

      return contentMatches;
    });

    if (alreadyMatches) {
      actions.push({
        action: "already-present",
        content: record.content,
        name,
        priority,
        reason: "Already published in Cloudflare DNS.",
        type: record.type,
      });
      continue;
    }

    if (
      record.type === "TXT" &&
      name.startsWith("_dmarc.") &&
      existing.some(
        (candidate) =>
          candidate.type.toUpperCase() === "TXT" &&
          DMARC_PREFIX.test(normalizeContent("TXT", candidate.content))
      )
    ) {
      actions.push({
        action: "skip-existing-conflict",
        content: record.content,
        name,
        priority,
        reason:
          "A DMARC record already exists here; keeping it avoids breaking DMARC with duplicate records.",
        type: record.type,
      });
      continue;
    }

    if (
      record.type === "TXT" &&
      SPF_PREFIX.test(normalizedDesired) &&
      existing.some(
        (candidate) =>
          candidate.type.toUpperCase() === "TXT" &&
          SPF_PREFIX.test(normalizeContent("TXT", candidate.content))
      )
    ) {
      actions.push({
        action: "skip-existing-conflict",
        content: record.content,
        name,
        priority,
        reason:
          "An SPF record already exists here; merge it into one SPF record instead of adding a second.",
        type: record.type,
      });
      continue;
    }

    if (
      name.includes("._domainkey.") &&
      existing.some((candidate) => {
        const type = candidate.type.toUpperCase();

        return type === "CNAME" || type === "TXT";
      })
    ) {
      actions.push({
        action: "skip-existing-conflict",
        content: record.content,
        name,
        priority,
        reason:
          "Another DKIM record already exists at this name; review it in Cloudflare DNS before replacing.",
        type: record.type,
      });
      continue;
    }

    if (record.type === "CNAME" && existing.length > 0) {
      actions.push({
        action: "skip-existing-conflict",
        content: record.content,
        name,
        priority,
        reason:
          "Another DNS record already exists at this hostname. Review or remove it in Cloudflare DNS before adding the CNAME.",
        type: record.type,
      });
      continue;
    }

    actions.push({
      action: "create",
      content: record.content,
      name,
      priority,
      reason: "Will create as DNS only (not proxied).",
      type: record.type,
    });

    existing.push({
      content: record.content,
      id: `planned-${actions.length}`,
      name,
      priority: priority ?? undefined,
      type: record.type,
    });
  }

  return actions;
};

const domainOfEmail = (email: string) =>
  email.slice(email.lastIndexOf("@") + 1).toLowerCase();

const trackingRecordForZone = (
  trackingDomain: string | null | undefined,
  cnameTarget: string,
  zoneName: string
) => {
  if (trackingDomain === null || trackingDomain === undefined) {
    return;
  }

  const normalizedTracking = normalizeName(trackingDomain);
  const normalizedTarget = normalizeName(cnameTarget);
  const normalizedZone = normalizeName(zoneName);

  if (
    normalizedTracking === "" ||
    normalizedTarget === "" ||
    normalizedZone === "" ||
    normalizedTracking === normalizedZone ||
    !belongsToSendingDomain(normalizedTracking, normalizedZone)
  ) {
    return;
  }

  return {
    content: normalizedTarget,
    name: normalizedTracking,
    type: "CNAME" as const,
  } satisfies typeof CloudflareDnsRecordInput.Type;
};

const defaultRecordsFor = (
  domain: SendingDomain,
  connections: readonly ProviderConnection[],
  dmarcPolicy: "none" | "quarantine" = "none",
  trackingRecord?: typeof CloudflareDnsRecordInput.Type
) => {
  const ses = connections.find(
    (connection) =>
      connection.provider === "ses" &&
      domainOfEmail(connection.from.email) === domain.domain
  );

  const records: (typeof CloudflareDnsRecordInput.Type)[] = [];

  if (ses?.provider === "ses") {
    for (const selector of domain.dkimSelectors) {
      records.push({
        content: `${selector}.dkim.amazonses.com`,
        name: `${selector}._domainkey.${domain.domain}`,
        type: "CNAME",
      });
    }
  }

  records.push({
    content: `v=DMARC1; p=${dmarcPolicy}`,
    name: `_dmarc.${domain.domain}`,
    type: "TXT",
  });

  if (ses?.provider === "ses") {
    const returnPathInsideDomain =
      domain.returnPath !== null &&
      belongsToSendingDomain(domain.returnPath, domain.domain);

    const spfTarget = returnPathInsideDomain
      ? domain.returnPath
      : domain.domain;

    records.push({
      content: "v=spf1 include:amazonses.com ~all",
      name: spfTarget,
      type: "TXT",
    });

    if (returnPathInsideDomain && domain.returnPath !== domain.domain) {
      records.push({
        content: `feedback-smtp.${ses.ses.region}.amazonses.com`,
        name: domain.returnPath,
        priority: 10,
        type: "MX",
      });
    }
  }

  if (trackingRecord !== undefined) {
    records.push(trackingRecord);
  }

  return records;
};

/**
 * Previews or applies non-destructive DNS additions to Cloudflare DNS for a
 * Sending Domain using an ephemeral `Redacted` API token that is never
 * persisted to Postgres (ADR 0023).
 */
export const publishSendingDomainToCloudflare = (
  sendingDomainId: SendingDomainId,
  input: {
    readonly apiToken: Redacted.Redacted<string>;
    readonly dmarcPolicy?: "none" | "quarantine" | undefined;
    readonly mode: "preview" | "apply";
    readonly records?:
      | readonly (typeof CloudflareDnsRecordInput.Type)[]
      | undefined;
  }
) =>
  Effect.gen(function* publishToCloudflare() {
    const user = yield* CurrentUser;

    yield* consumeRateLimit(
      `cloudflare-dns:user:${user.id}`,
      CLOUDFLARE_DNS_RULE
    );

    const domains = yield* SendingDomains;
    const connections = yield* ProviderConnections;
    const cloudflareDns = yield* CloudflareDns;
    const organizations = yield* Organizations;
    const trackingConfig = yield* TrackingDomainConfig;
    const { hosted } = yield* DeploymentMode;

    const domain = yield* domains.get(sendingDomainId);
    const allConnections = yield* connections.all;

    const hasCustomRecords =
      input.records !== undefined && input.records.length > 0;

    if (hasCustomRecords) {
      for (const record of input.records) {
        if (!belongsToSendingDomain(record.name, domain.domain)) {
          return yield* new SendFailed({
            detail: `Record ${record.name} does not belong to ${domain.domain}.`,
            reason: "rejected",
          });
        }
      }
    }

    const zone = yield* cloudflareDns.findZone(input.apiToken, domain.domain);

    let desiredRecords: readonly (typeof CloudflareDnsRecordInput.Type)[];

    if (hasCustomRecords) {
      desiredRecords = input.records;
    } else {
      const trackingState = hosted
        ? yield* organizations.trackingDomain
        : Option.none();

      const trackingRecord =
        Option.isSome(trackingState) && trackingState.value.verifiedAt === null
          ? trackingRecordForZone(
              trackingState.value.domain,
              trackingConfig.cnameTarget,
              zone.name
            )
          : undefined;

      desiredRecords = defaultRecordsFor(
        domain,
        allConnections,
        input.dmarcPolicy ?? "none",
        trackingRecord
      );
    }

    const uniqueNames = [
      ...new Set(desiredRecords.map((record) => normalizeName(record.name))),
    ];

    const existingByName = new Map<
      string,
      readonly ExistingCloudflareDnsRecord[]
    >();

    for (const name of uniqueNames) {
      const existing = yield* cloudflareDns.listRecords(
        input.apiToken,
        zone.id,
        name
      );

      existingByName.set(name, existing);
    }

    const actions = planCloudflareDnsChanges(
      domain.domain,
      desiredRecords,
      existingByName
    );

    if (input.mode === "preview") {
      return {
        actions,
        mode: "preview" as const,
        zoneName: zone.name,
      } satisfies typeof CloudflareDnsPreview.Type;
    }

    const organizationId = yield* currentOrganizationId;
    let appliedCount = 0;
    let skippedCount = 0;

    yield* Effect.gen(function* applyDnsActions() {
      for (const action of actions) {
        if (action.action !== "create") {
          skippedCount += 1;
          continue;
        }

        const record: CreateRecordInput = {
          content: action.content,
          name: action.name,
          type: action.type,
        };

        if (action.priority !== null) {
          record.priority = action.priority;
        }

        yield* cloudflareDns.createRecord(input.apiToken, zone.id, record);

        appliedCount += 1;
      }
    }).pipe(
      Effect.tapError(() =>
        Effect.gen(function* recordPartialPublishFailure() {
          yield* captureTelemetry({
            event: "sending_domain_dns_published",
            organizationId,
            properties: {
              record_count: appliedCount,
              succeeded: false,
            },
          });

          if (appliedCount > 0) {
            yield* recordSecurityEvent(
              "sending_domain_dns_published",
              `Partially published ${appliedCount} DNS ${appliedCount === 1 ? "record" : "records"} to Cloudflare zone "${zone.name}" for ${domain.domain} before a later record failed.`
            );
          }
        })
      )
    );

    yield* captureTelemetry({
      event: "sending_domain_dns_published",
      organizationId,
      properties: {
        record_count: appliedCount,
        succeeded: true,
      },
    });

    if (appliedCount > 0) {
      yield* recordSecurityEvent(
        "sending_domain_dns_published",
        `Published ${appliedCount} DNS ${appliedCount === 1 ? "record" : "records"} to Cloudflare zone "${zone.name}" for ${domain.domain}.`
      );
    }

    const refreshed = yield* checkSendingDomainDns(domain).pipe(
      Effect.flatMap((check) =>
        domains.saveCheck(domain.id, check, {
          dkimSelectors: domain.dkimSelectors,
          returnPath: domain.returnPath,
        })
      ),
      Effect.orElseSucceed(() => domain)
    );

    yield* invalidateSendingDomainReadyCache(
      domains,
      organizationId,
      refreshed.domain
    );

    return {
      actions,
      appliedCount,
      domain: refreshed,
      mode: "apply" as const,
      skippedCount,
      zoneName: zone.name,
    } satisfies typeof CloudflareDnsApplied.Type;
  });
