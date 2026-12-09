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

const quoteBindTxt = (value: string) =>
  `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

const ensureTrailingDot = (host: string) =>
  host.endsWith(".") ? host : `${host}.`;

/**
 * Generates an RFC 1035 BIND zone file snippet for all records whose values
 * Mailquilt knows, ready to download in the browser and import at any DNS host
 * that supports BIND imports.
 */
export const buildBindZoneFile = (
  domain: string,
  records: readonly DnsRecordRow[]
) => {
  const lines = [
    `; Mailquilt DNS records for ${domain}`,
    `$ORIGIN ${ensureTrailingDot(domain)}`,
    "$TTL 300",
    "",
  ];

  for (const record of records) {
    if (record.value === undefined) {
      continue;
    }

    const owner = ensureTrailingDot(record.name);

    if (record.type === "CNAME") {
      lines.push(`${owner} 300 IN CNAME ${ensureTrailingDot(record.value)}`);
      continue;
    }

    if (record.type === "TXT") {
      lines.push(`${owner} 300 IN TXT ${quoteBindTxt(record.value)}`);
      continue;
    }

    if (record.type === "MX") {
      const [priority, ...rest] = record.value.trim().split(/\s+/u);
      const target = rest.join(" ");

      if (priority !== undefined && target !== "") {
        lines.push(
          `${owner} 300 IN MX ${priority} ${ensureTrailingDot(target)}`
        );
      }
    }
  }

  return `${lines.join("\n")}\n`;
};
