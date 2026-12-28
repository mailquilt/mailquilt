import type { DnsHost } from "@repo/domain";

import type { DnsRecordRow } from "./dns-records.ts";

interface DnsHostMeta {
  readonly appendsOrigin: boolean;
  readonly label: string;
}

const HOST_META: Record<DnsHost, DnsHostMeta> = {
  cloudflare: { appendsOrigin: true, label: "Cloudflare" },
  digitalocean: { appendsOrigin: true, label: "DigitalOcean" },
  godaddy: { appendsOrigin: true, label: "GoDaddy" },
  hetzner: { appendsOrigin: false, label: "Hetzner" },
  namecheap: { appendsOrigin: true, label: "Namecheap" },
  porkbun: { appendsOrigin: true, label: "Porkbun" },
  route53: { appendsOrigin: false, label: "Amazon Route 53" },
  unknown: { appendsOrigin: false, label: "your DNS host" },
  vercel: { appendsOrigin: true, label: "Vercel" },
};

/** Human label and host-name rule for a detected DNS host. */
export const dnsHostMeta = (host: DnsHost | undefined) =>
  HOST_META[host ?? "unknown"];

/**
 * Whether the detected DNS host allows offering the one-time Cloudflare API
 * token shortcut (Cloudflare itself, unknown, or not yet checked).
 */
export const allowsCloudflareTokenAction = (host: DnsHost | undefined) =>
  host === undefined || host === "cloudflare" || host === "unknown";

/**
 * Formats a record's DNS name for the detected host: strips `.<zoneApex>`
 * (using `@` for the apex) when the host appends the origin automatically
 * and the zone apex is known, unless `showFull` is enabled.
 */
export const formatRecordNameForHost = (
  fqdn: string,
  zoneApex: string | null | undefined,
  host: DnsHost | undefined,
  showFull: boolean
) => {
  if (
    showFull ||
    zoneApex === null ||
    zoneApex === undefined ||
    !dnsHostMeta(host).appendsOrigin
  ) {
    return fqdn;
  }

  const normalizedName = fqdn.toLowerCase();
  const normalizedZone = zoneApex.toLowerCase();

  if (normalizedName === normalizedZone) {
    return "@";
  }

  const suffix = `.${normalizedZone}`;

  return normalizedName.endsWith(suffix) ? fqdn.slice(0, -suffix.length) : fqdn;
};

const WHITESPACE = /\s+/u;

const quoteBindTxt = (value: string) =>
  `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

const ensureTrailingDot = (host: string) =>
  host.endsWith(".") ? host : `${host}.`;

const stripTrailingDots = (value: string) => {
  let end = value.length;

  while (end > 0 && value.codePointAt(end - 1) === 46) {
    end -= 1;
  }

  return end === value.length ? value : value.slice(0, end);
};

/** Trims whitespace and trailing dots, returning a lowercase DNS hostname. */
export const normalizeDnsName = (name: string) =>
  stripTrailingDots(name.trim()).toLowerCase();

const isRecordInZone = (
  recordName: string,
  domain: string,
  zoneApex?: string | null
) => {
  const zone = normalizeDnsName(zoneApex ?? domain);
  const candidate = normalizeDnsName(recordName);

  return candidate === zone || candidate.endsWith(`.${zone}`);
};

const formatBindRecordLine = (record: DnsRecordRow) => {
  if (record.value === undefined) {
    return null;
  }

  const owner = ensureTrailingDot(record.name.trim());
  const type = record.type.toUpperCase();

  if (type === "CNAME") {
    return `${owner} 300 IN CNAME ${ensureTrailingDot(record.value.trim())}`;
  }

  if (type === "TXT") {
    return `${owner} 300 IN TXT ${quoteBindTxt(record.value)}`;
  }

  if (type === "MX") {
    const [priority, ...rest] = record.value.trim().split(WHITESPACE);
    const target = rest.join(" ");

    if (priority !== undefined && target !== "") {
      return `${owner} 300 IN MX ${priority} ${ensureTrailingDot(target)}`;
    }
  }

  return null;
};

const isApexMxRecord = (
  domain: string,
  record: DnsRecordRow,
  zoneApex?: string | null
) => {
  if (record.type.toUpperCase() !== "MX") {
    return false;
  }

  const recordName = normalizeDnsName(record.name);

  if (recordName === normalizeDnsName(domain)) {
    return true;
  }

  return (
    zoneApex !== null &&
    zoneApex !== undefined &&
    recordName === normalizeDnsName(zoneApex)
  );
};

const exportableBindRecords = (
  domain: string,
  records: readonly DnsRecordRow[],
  zoneApex?: string | null
) =>
  records.filter((record) => {
    if (record.value === undefined) {
      return false;
    }

    if (record.mark === "pass" || record.mark === "pending") {
      return false;
    }

    if (record.wrong === true || record.existing === true) {
      return false;
    }

    if (record.group === "dmarc" && record.mark === "warn") {
      return false;
    }

    if (isApexMxRecord(domain, record, zoneApex)) {
      return false;
    }

    if (!isRecordInZone(record.name, domain, zoneApex)) {
      return false;
    }

    return formatBindRecordLine(record) !== null;
  });

/**
 * Whether `trackingDomain` sits strictly beneath the DNS zone apex (falling
 * back to `domain` when no zone apex was detected yet).
 */
export const isTrackingDomainInZone = (
  trackingDomain: string,
  domain: string,
  zoneApex?: string | null
) => {
  const zone = normalizeDnsName(zoneApex ?? domain);
  const tracking = normalizeDnsName(trackingDomain);

  return tracking !== zone && tracking.endsWith(`.${zone}`);
};

/**
 * Generates an RFC 1035 BIND zone file snippet for missing records whose
 * values Mailquilt knows and that are safe to import without duplicating
 * existing DMARC/SPF records or overriding apex MX records. Optionally includes
 * a pending Tracking Domain CNAME when it falls under the same DNS zone apex.
 * Returns `null` when no safe records remain to export.
 */
export const buildBindZoneFile = (
  domain: string,
  records: readonly DnsRecordRow[],
  zoneApex?: string | null,
  trackingCname?: { readonly name: string; readonly target: string } | null
) => {
  const safeRecords = exportableBindRecords(domain, records, zoneApex);

  const includeTracking =
    trackingCname !== null &&
    trackingCname !== undefined &&
    trackingCname.target.trim() !== "" &&
    isTrackingDomainInZone(trackingCname.name, domain, zoneApex);

  if (safeRecords.length === 0 && !includeTracking) {
    return null;
  }

  const lines = [
    `; Mailquilt DNS records for ${domain}`,
    `$ORIGIN ${ensureTrailingDot(normalizeDnsName(domain))}`,
    "$TTL 300",
    "",
  ];

  for (const record of safeRecords) {
    const line = formatBindRecordLine(record);

    if (line !== null) {
      lines.push(line);
    }
  }

  if (
    includeTracking &&
    trackingCname !== null &&
    trackingCname !== undefined
  ) {
    lines.push(
      `${ensureTrailingDot(normalizeDnsName(trackingCname.name))} 300 IN CNAME ${ensureTrailingDot(normalizeDnsName(trackingCname.target))}`
    );
  }

  return `${lines.join("\n")}\n`;
};
