/**
 * Pure DNS deliverability parser, evaluator, sample generator, and
 * client-side DNS-over-HTTPS (DoH) client for Cloudflare 1.1.1.1 with
 * Google 8.8.8.8 fallback.
 */

export const COMMON_DKIM_SELECTORS = [
  "s1",
  "s2",
  "selector1",
  "selector2",
  "google",
  "k1",
  "dkim",
  "default",
  "resend",
  "mail",
] as const;

const SPF_MAX_LOOKUPS = 10;

const MAX_SPF_RECURSIVE_LOOKUPS = 15;
const MAX_DMARC_LABELS = 7;
const MAX_DOMAIN_LENGTH = 253;
const MAX_LABEL_LENGTH = 63;
const DEFAULT_DOH_TIMEOUT_MS = 4500;

const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const SELECTOR_LABEL_RE = /^[a-z0-9_-]{1,63}$/u;
const SPF_PREFIX_RE = /^v=spf1(?:\s|$)/iu;
const DMARC_PREFIX_RE = /^v=DMARC1(?:\s*;|\s*$)/u;
const BIMI_PREFIX_RE = /^v=bimi1(?:\s|;|$)/iu;
const DKIM_VERSION_PREFIX_RE = /^v=DKIM1(?:\s*;|\s*$)/u;
const BASE64_KEY_RE = /^[A-Za-z0-9+/]+={0,2}$/u;
const WHITESPACE_RE = /\s+/gu;
const DIGITS_ONLY_RE = /^\d+$/u;
const MX_RECORD_RE = /^(?<priority>\d{1,5})\s+(?<exchange>\S+)$/u;

const DNS_RECORD_TYPE_TXT = 16;
const DNS_RECORD_TYPE_CNAME = 5;
const DNS_RECORD_TYPE_MX = 15;
const DNS_STATUS_NOERROR = 0;
const DNS_STATUS_NXDOMAIN = 3;

const CLOUDFLARE_DOH_URL = "https://cloudflare-dns.com/dns-query";
const GOOGLE_DOH_URL = "https://dns.google/resolve";
const EMPTY_TXT_RECORDS: readonly string[] = [];

type CheckStatus = "fail" | "muted" | "pass" | "warn";

type DmarcPolicy = "none" | "quarantine" | "reject";

type DnsVerdict = "attention" | "blocked" | "ready";

type ResolverLabel = "Cloudflare 1.1.1.1 DoH" | "Google 8.8.8.8 DoH";

type JsonValue =
  | boolean
  | JsonObject
  | null
  | number
  | readonly JsonValue[]
  | string;

interface JsonObject {
  readonly [key: string]: JsonValue | undefined;
}

interface MxRecord {
  readonly exchange: string;
  readonly priority: number;
}

interface DkimProbeResult {
  readonly record: string;
  readonly selector: string;
  readonly viaCname: boolean;
}

interface DnsCheckItem {
  readonly badge: string;
  readonly detail: string;
  readonly id: "bimi" | "dkim" | "dmarc" | "mx" | "spf";
  readonly name: string;
  readonly raw?: string;
  readonly status: CheckStatus;
  readonly subtitle: string;
}

interface DnsComplianceRow {
  readonly label: string;
  readonly status: "fail" | "neutral" | "pass" | "warn";
  readonly value: string;
}

interface DnsSnapshotRow {
  readonly label: string;
  readonly value: string;
}

interface DnsFixCard {
  readonly copyAriaLabel?: string;
  readonly copyLabel?: string;
  readonly copyValue?: string;
  readonly description: string;
  readonly raw?: string;
  readonly title: string;
}

export interface DnsDeliverabilityReport {
  readonly checks: readonly DnsCheckItem[];
  readonly complianceRows: readonly DnsComplianceRow[];
  readonly dkimSelector: string | null;
  readonly dmarcPolicy: DmarcPolicy | null;
  readonly domain: string;
  readonly elapsedMs: number;
  readonly fixCards: readonly DnsFixCard[];
  readonly lookupCount: number;
  readonly mxCount: number;
  readonly resolver: ResolverLabel;
  readonly rightHeading: string;
  readonly rightSubtitle: string;
  readonly sectionHeading: string;
  readonly snapshotRows: readonly DnsSnapshotRow[];
  readonly verdict: DnsVerdict;
  readonly verdictLabel: "BULK READY" | "FIX REQUIRED" | "NEEDS CHECK";
}

interface DohAnswer {
  readonly data?: string;
  readonly name?: string;
  readonly type?: number;
}

interface DohQueryResult {
  readonly answers: readonly DohAnswer[];
  readonly ok: true;
  readonly resolver: ResolverLabel;
  readonly status: number;
}

interface DohQueryFailure {
  readonly message: string;
  readonly ok: false;
}

const isStringValue = (value: JsonValue | undefined): value is string =>
  Object.prototype.toString.call(value) === "[object String]";

const isNumberValue = (value: JsonValue | undefined): value is number =>
  Object.prototype.toString.call(value) === "[object Number]" &&
  Number.isFinite(value);

const isJsonObject = (value: JsonValue | undefined): value is JsonObject =>
  Object.prototype.toString.call(value) === "[object Object]";

const parseJsonText = (raw: string) => {
  try {
    // SAFETY: JSON.parse output is by definition a JSON value tree.
    const value = JSON.parse(raw) as JsonValue;

    return { ok: true as const, value };
  } catch {
    return { ok: false as const };
  }
};

const stripSingleTrailingDot = (value: string) =>
  value.endsWith(".") ? value.slice(0, -1) : value;

const filterMatchingRecords = (
  txtRecords: readonly string[],
  pattern: RegExp
) => {
  const matches: string[] = [];

  for (const entry of txtRecords) {
    const trimmed = entry.trim();

    if (pattern.test(trimmed)) {
      matches.push(trimmed);
    }
  }

  return matches;
};

/**
 * Validate and normalize a user-entered sending domain hostname.
 * Rejects protocols, spaces, paths, ports, and invalid RFC labels.
 */
export const normalizeDomainInput = (raw: string) => {
  const cleaned = stripSingleTrailingDot(raw.trim()).toLowerCase();

  if (!cleaned) {
    return {
      error: "Enter a sending domain such as fernhillcoffee.com.",
      ok: false as const,
    };
  }

  if (cleaned.includes("://")) {
    return {
      error:
        "Enter only the hostname such as fernhillcoffee.com (omit https:// and any path).",
      ok: false as const,
    };
  }

  if (
    cleaned.includes(" ") ||
    cleaned.includes("\t") ||
    cleaned.includes("/") ||
    cleaned.includes("?") ||
    cleaned.includes("#") ||
    cleaned.includes(":")
  ) {
    return {
      error:
        "Enter a valid domain hostname such as fernhillcoffee.com (no spaces, protocol, port, or path).",
      ok: false as const,
    };
  }

  if (cleaned.length > MAX_DOMAIN_LENGTH) {
    return {
      error: "Domain hostname must be 253 characters or fewer.",
      ok: false as const,
    };
  }

  if (cleaned.startsWith(".") || cleaned.endsWith(".")) {
    return {
      error: "Enter a valid domain hostname such as fernhillcoffee.com.",
      ok: false as const,
    };
  }

  const labels = cleaned.split(".");

  if (labels.length < 2) {
    return {
      error:
        "Enter a full domain with a top-level label, such as fernhillcoffee.com.",
      ok: false as const,
    };
  }

  for (const label of labels) {
    if (
      label.length === 0 ||
      label.length > MAX_LABEL_LENGTH ||
      !DOMAIN_LABEL_RE.test(label)
    ) {
      return {
        error:
          "Enter a valid domain hostname such as fernhillcoffee.com (letters, numbers, and internal hyphens only).",
        ok: false as const,
      };
    }
  }

  return {
    domain: cleaned,
    ok: true as const,
  };
};

/**
 * Validate and normalize an optional DKIM selector input.
 * Returns `{ ok: true, selector: null }` for empty input.
 */
export const normalizeSelectorInput = (raw: string) => {
  const cleaned = raw.trim().toLowerCase();

  if (!cleaned) {
    return {
      ok: true as const,
      selector: null,
    };
  }

  if (cleaned.length > MAX_DOMAIN_LENGTH) {
    return {
      error: "DKIM selector must be 253 characters or fewer.",
      ok: false as const,
    };
  }

  if (cleaned.startsWith(".") || cleaned.endsWith(".")) {
    return {
      error:
        "Enter a valid DKIM selector such as s1, google, or selector1._domainkey prefix.",
      ok: false as const,
    };
  }

  const labels = cleaned.split(".");

  for (const label of labels) {
    if (
      label.length === 0 ||
      label.length > MAX_LABEL_LENGTH ||
      !SELECTOR_LABEL_RE.test(label)
    ) {
      return {
        error:
          "DKIM selector labels may contain only letters, numbers, hyphens, and underscores.",
        ok: false as const,
      };
    }
  }

  return {
    ok: true as const,
    selector: cleaned,
  };
};

/**
 * Unquote and concatenate adjacent quoted TXT chunks returned by DNS-over-HTTPS JSON APIs.
 */
export const parseTxtData = (raw: string) => {
  const trimmed = raw.trim();

  if (!trimmed.startsWith('"')) {
    return trimmed;
  }

  const parts: string[] = [];
  let inQuotes = false;
  let current = "";
  let index = 0;

  while (index < trimmed.length) {
    const ch = trimmed[index];

    if (inQuotes) {
      if (ch === "\\" && index + 1 < trimmed.length) {
        current += trimmed[index + 1] ?? "";
        index += 2;
        continue;
      }

      if (ch === '"') {
        parts.push(current);
        current = "";
        inQuotes = false;
        index += 1;
        continue;
      }

      current += ch ?? "";
      index += 1;
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    }

    index += 1;
  }

  if (inQuotes && current.length > 0) {
    parts.push(current);
  }

  return parts.join("");
};

const parseTagPairs = (record: string) => {
  const pairs: (readonly [string, string])[] = [];

  for (const segment of record.split(";")) {
    const eqIndex = segment.indexOf("=");

    if (eqIndex <= 0) {
      continue;
    }

    const key = segment.slice(0, eqIndex).trim().toLowerCase();
    const value = segment.slice(eqIndex + 1).trim();

    if (key) {
      pairs.push([key, value]);
    }
  }

  return pairs;
};

const parseTagMap = (record: string) => new Map(parseTagPairs(record));

// WARNING: RFC 6376 and RFC 7489 treat repeated tags in DKIM/DMARC records as invalid.
const repeatsATag = (record: string) => {
  const pairs = parseTagPairs(record);

  return pairs.length !== new Map(pairs).size;
};

/**
 * Return the `_dmarc.<name>` hostnames walked for a domain under DMARCbis / RFC 7489,
 * starting at the domain itself and stepping up parent labels short of the TLD.
 */
export const dmarcNamesFor = (domain: string) => {
  const labels = domain.split(".");
  const longest = Math.min(labels.length - 1, MAX_DMARC_LABELS);

  const parents = Array.from({ length: Math.max(longest - 1, 0) }, (_, index) =>
    labels.slice(-(longest - index)).join(".")
  );

  return [domain, ...parents].map((name) => `_dmarc.${name}`);
};

const extractSpfDirectives = (record: string) => {
  const tokens = record.trim().split(/\s+/u).slice(1);
  let allQualifier: string | null = null;
  let hasRedirect = false;

  for (const token of tokens) {
    const lower = token.toLowerCase();

    if (lower.startsWith("redirect=")) {
      hasRedirect = true;
      continue;
    }

    if (lower === "all") {
      allQualifier = "+all";
      continue;
    }

    if (
      lower === "+all" ||
      lower === "-all" ||
      lower === "~all" ||
      lower === "?all"
    ) {
      allQualifier = lower;
    }
  }

  return { allQualifier, hasRedirect };
};

const countLocalSpfMechanisms = (record: string) => {
  const { allQualifier } = extractSpfDirectives(record);
  const tokens = record.trim().split(/\s+/u).slice(1);
  const includes: string[] = [];
  let redirect: string | null = null;
  let localCount = 0;

  for (const token of tokens) {
    const raw = token.trim();
    const lower = raw.toLowerCase();

    if (lower.startsWith("redirect=")) {
      // WARNING: RFC 7208 §6.1 ignores redirect= when an all mechanism is present in the same record.
      if (allQualifier === null) {
        const target = raw.slice("redirect=".length).trim();

        if (target) {
          redirect = stripSingleTrailingDot(target.toLowerCase());
          localCount += 1;
        }
      }

      continue;
    }

    const stripped =
      lower.startsWith("+") ||
      lower.startsWith("-") ||
      lower.startsWith("~") ||
      lower.startsWith("?")
        ? raw.slice(1)
        : raw;

    const strippedLower = stripped.toLowerCase();

    if (strippedLower.startsWith("include:")) {
      const target = stripped.slice("include:".length).trim();

      if (target) {
        includes.push(stripSingleTrailingDot(target.toLowerCase()));
        localCount += 1;
      }

      continue;
    }

    if (
      strippedLower === "a" ||
      strippedLower.startsWith("a:") ||
      strippedLower.startsWith("a/") ||
      strippedLower === "mx" ||
      strippedLower.startsWith("mx:") ||
      strippedLower.startsWith("mx/") ||
      strippedLower === "ptr" ||
      strippedLower.startsWith("ptr:") ||
      strippedLower.startsWith("exists:")
    ) {
      localCount += 1;
    }
  }

  return { includes, localCount, redirect };
};

type SpfReason =
  | "duplicate"
  | "missing"
  | "missing-all"
  | "over-limit"
  | "plus-all"
  | "question-all";

const evaluateSpfInternal = (
  txtRecords: readonly string[],
  lookupCount: number
) => {
  const spfRecords = filterMatchingRecords(txtRecords, SPF_PREFIX_RE);

  if (spfRecords.length === 0) {
    return {
      check: {
        badge: "FAIL",
        detail:
          "No v=spf1 TXT record found. Publish an SPF record authorizing your sending provider before sending bulk campaigns.",
        id: "spf",
        name: "SPF",
        status: "fail",
        subtitle: "TXT, missing",
      } satisfies DnsCheckItem,
      reason: "missing" as const satisfies SpfReason,
    };
  }

  if (spfRecords.length > 1) {
    return {
      check: {
        badge: "FAIL",
        detail: `Found ${spfRecords.length} v=spf1 records. RFC 7208 permits only one SPF record per hostname; duplicates cause SPF PermError.`,
        id: "spf",
        name: "SPF",
        raw: spfRecords.join("\n"),
        status: "fail",
        subtitle: `TXT, ${spfRecords.length} records`,
      } satisfies DnsCheckItem,
      reason: "duplicate" as const satisfies SpfReason,
    };
  }

  const [record = ""] = spfRecords;
  const subtitle = `TXT, ${lookupCount} / ${SPF_MAX_LOOKUPS} lookups`;

  if (lookupCount > SPF_MAX_LOOKUPS) {
    return {
      check: {
        badge: "FAIL",
        detail: `Recursive includes resolve to ${lookupCount} DNS lookups, exceeding RFC 7208's 10-lookup ceiling and triggering SPF PermError (Gmail 550 5.7.27).`,
        id: "spf",
        name: "SPF",
        raw: record,
        status: "fail",
        subtitle,
      } satisfies DnsCheckItem,
      reason: "over-limit" as const satisfies SpfReason,
    };
  }

  const { allQualifier, hasRedirect } = extractSpfDirectives(record);

  if (allQualifier === "+all") {
    return {
      check: {
        badge: "FAIL",
        detail:
          "Record uses +all, which allows any IP address on the internet to pass SPF for this domain. Replace +all with ~all or -all.",
        id: "spf",
        name: "SPF",
        raw: record,
        status: "fail",
        subtitle,
      } satisfies DnsCheckItem,
      reason: "plus-all" as const satisfies SpfReason,
    };
  }

  if (allQualifier === "?all") {
    return {
      check: {
        badge: "WARN",
        detail:
          "Record ends with neutral qualifier (?all), offering no spoofing protection. Switch to ~all (softfail) or -all (hardfail).",
        id: "spf",
        name: "SPF",
        raw: record,
        status: "warn",
        subtitle,
      } satisfies DnsCheckItem,
      reason: "question-all" as const satisfies SpfReason,
    };
  }

  if (allQualifier === null) {
    if (hasRedirect) {
      return {
        check: {
          badge: "PASS",
          detail: `Single valid SPF record delegating evaluation via redirect= within RFC 7208's ${SPF_MAX_LOOKUPS}-lookup limit.`,
          id: "spf",
          name: "SPF",
          raw: record,
          status: "pass",
          subtitle,
        } satisfies DnsCheckItem,
        reason: null,
      };
    }

    return {
      check: {
        badge: "WARN",
        detail:
          "Record omits a trailing ~all or -all mechanism. Add ~all so receivers know how to treat unlisted senders.",
        id: "spf",
        name: "SPF",
        raw: record,
        status: "warn",
        subtitle,
      } satisfies DnsCheckItem,
      reason: "missing-all" as const satisfies SpfReason,
    };
  }

  const qualifierPhrase =
    allQualifier === "-all"
      ? "hardfail qualifier (-all)"
      : "softfail qualifier (~all)";

  const limitPhrase =
    lookupCount <= 8
      ? "well under RFC 7208's 10-lookup limit"
      : "within RFC 7208's 10-lookup limit";

  return {
    check: {
      badge: "PASS",
      detail: `Single valid SPF record with ${qualifierPhrase} ${limitPhrase}.`,
      id: "spf",
      name: "SPF",
      raw: record,
      status: "pass",
      subtitle,
    } satisfies DnsCheckItem,
    reason: null,
  };
};

/**
 * Evaluate apex TXT records for SPF syntax, duplicate records, qualifier safety,
 * and RFC 7208's 10-lookup ceiling.
 */
export const evaluateSpf = (
  txtRecords: readonly string[],
  lookupCount: number
) => evaluateSpfInternal(txtRecords, lookupCount).check;

const isDmarcPolicy = (value: string): value is DmarcPolicy =>
  value === "none" || value === "quarantine" || value === "reject";

interface DmarcEvaluation {
  readonly check: DnsCheckItem;
  readonly pct: string | null;
  readonly policy: DmarcPolicy | null;
  readonly rua: string | null;
  readonly zeroPct: boolean;
}

const evaluateDmarcTags = (
  record: string,
  queriedName: string,
  subtitle: string,
  inherited: boolean
) => {
  const tags = parseTagMap(record);
  const rawDomainPolicy = (tags.get("p") ?? "").toLowerCase();
  const hasSpTag = tags.has("sp");
  const rawSubdomainPolicy = (tags.get("sp") ?? "").toLowerCase();
  const pct = tags.get("pct") ?? "100";
  const rua = tags.get("rua") ?? null;

  if (
    !isDmarcPolicy(rawDomainPolicy) ||
    (hasSpTag && !isDmarcPolicy(rawSubdomainPolicy))
  ) {
    return {
      check: {
        badge: "FAIL",
        detail:
          "DMARC record is missing a valid p= (or sp=) policy (must be none, quarantine, or reject).",
        id: "dmarc",
        name: "DMARC",
        raw: record,
        status: "fail",
        subtitle,
      },
      pct,
      policy: null,
      rua,
      zeroPct: false,
    } satisfies DmarcEvaluation;
  }

  const effectivePolicy =
    inherited && hasSpTag && isDmarcPolicy(rawSubdomainPolicy)
      ? rawSubdomainPolicy
      : rawDomainPolicy;

  const inheritedNote = inherited
    ? ` Inherited from ${queriedName}${hasSpTag ? ` via sp=${effectivePolicy}` : ""}.`
    : "";

  const pctValue = DIGITS_ONLY_RE.test(pct) ? Number(pct) : null;
  const zeroPct = effectivePolicy !== "none" && pctValue === 0;

  if (zeroPct) {
    return {
      check: {
        badge: "PCT=0",
        detail: `Policy p=${effectivePolicy} sets pct=0, so enforcement applies to 0% of mail (effectively monitoring).${inheritedNote} Raise pct toward 100 once alignment is confirmed.`,
        id: "dmarc",
        name: "DMARC",
        raw: record,
        status: "warn",
        subtitle,
      },
      pct,
      policy: effectivePolicy,
      rua,
      zeroPct: true,
    } satisfies DmarcEvaluation;
  }

  if (effectivePolicy === "none") {
    const ruaNote = rua
      ? "Aggregate reporting (rua=) is configured."
      : "Add a rua= mailto address so you can review alignment reports.";

    return {
      check: {
        badge: "PASS",
        detail: `Monitoring policy (p=none) clears bulk-sender baselines.${inheritedNote} ${ruaNote} Plan to tighten toward p=quarantine or p=reject once aligned.`,
        id: "dmarc",
        name: "DMARC",
        raw: record,
        status: "pass",
        subtitle,
      },
      pct,
      policy: effectivePolicy,
      rua,
      zeroPct: false,
    } satisfies DmarcEvaluation;
  }

  const ruaSentence = rua
    ? "with aggregate reporting (rua=) configured."
    : "without aggregate reporting (rua=).";

  return {
    check: {
      badge: "PASS",
      detail: `Enforced policy (p=${effectivePolicy}) ${ruaSentence}${inheritedNote} Meets Gmail, Yahoo, and Outlook bulk rules.`,
      id: "dmarc",
      name: "DMARC",
      raw: record,
      status: "pass",
      subtitle,
    },
    pct,
    policy: effectivePolicy,
    rua,
    zeroPct: false,
  } satisfies DmarcEvaluation;
};

/**
 * Evaluate `_dmarc.<domain>` (or inherited parent `_dmarc.<parent>`) TXT records
 * against Gmail, Yahoo, and Outlook bulk-sender rules.
 */
export const evaluateDmarc = (
  domain: string,
  txtRecords: readonly string[],
  options?: {
    readonly inherited?: boolean | undefined;
    readonly queriedName?: string | undefined;
  }
) => {
  const inherited = options?.inherited ?? false;
  const queriedName = options?.queriedName ?? `_dmarc.${domain}`;
  const subtitle = inherited ? `${queriedName} (inherited)` : queriedName;
  const dmarcRecords = filterMatchingRecords(txtRecords, DMARC_PREFIX_RE);

  if (dmarcRecords.length === 0) {
    return {
      check: {
        badge: "FAIL",
        detail:
          "No DMARC TXT record found on this domain or parent tree. Required by Gmail (550 5.7.26) and Outlook.com (550 5.7.515) for domains sending over 5,000 emails/day.",
        id: "dmarc",
        name: "DMARC",
        status: "fail",
        subtitle,
      },
      pct: null,
      policy: null,
      rua: null,
      zeroPct: false,
    } satisfies DmarcEvaluation;
  }

  if (dmarcRecords.length > 1) {
    return {
      check: {
        badge: "FAIL",
        detail: `Found ${dmarcRecords.length} v=DMARC1 records on ${queriedName}. Publish only one DMARC record per hostname.`,
        id: "dmarc",
        name: "DMARC",
        raw: dmarcRecords.join("\n"),
        status: "fail",
        subtitle,
      },
      pct: null,
      policy: null,
      rua: null,
      zeroPct: false,
    } satisfies DmarcEvaluation;
  }

  const [record = ""] = dmarcRecords;

  if (repeatsATag(record)) {
    return {
      check: {
        badge: "FAIL",
        detail: `DMARC record on ${queriedName} repeats a tag, making it invalid under RFC 7489.`,
        id: "dmarc",
        name: "DMARC",
        raw: record,
        status: "fail",
        subtitle,
      },
      pct: null,
      policy: null,
      rua: null,
      zeroPct: false,
    } satisfies DmarcEvaluation;
  }

  return evaluateDmarcTags(record, queriedName, subtitle, inherited);
};

const isDkimRecordSyntax = (record: string) => {
  if (repeatsATag(record)) {
    return false;
  }

  const tags = parseTagMap(record);
  const hasPublicKeyTag = tags.has("p");
  const validVersion = !tags.has("v") || DKIM_VERSION_PREFIX_RE.test(record);

  return hasPublicKeyTag && validVersion;
};

const evaluateSingleDkimMatch = (match: DkimProbeResult) => {
  if (repeatsATag(match.record)) {
    return {
      check: {
        badge: "INVALID",
        detail: `Selector ${match.selector} repeats a DKIM tag, which receivers discard under RFC 6376.`,
        id: "dkim",
        name: "DKIM",
        raw: match.record,
        status: "fail",
        subtitle: `${match.selector}._domainkey`,
      } satisfies DnsCheckItem,
      kind: "invalid" as const,
      selector: match.selector,
    };
  }

  const tags = parseTagMap(match.record);

  const validVersion =
    !tags.has("v") || DKIM_VERSION_PREFIX_RE.test(match.record);

  const publicKey = tags.get("p");
  const keyType = (tags.get("k") ?? "rsa").toUpperCase();

  const routeNote = match.viaCname
    ? "CNAME to TXT active"
    : "TXT record active";

  if (!validVersion || publicKey === undefined) {
    return {
      check: {
        badge: "INVALID",
        detail: `Record answered on selector ${match.selector}, but is not a valid DKIM public key record.`,
        id: "dkim",
        name: "DKIM",
        raw: match.record,
        status: "fail",
        subtitle: `${match.selector}._domainkey`,
      } satisfies DnsCheckItem,
      kind: "invalid" as const,
      selector: match.selector,
    };
  }

  const compactKey = publicKey.replaceAll(WHITESPACE_RE, "");

  if (compactKey.length === 0) {
    return {
      check: {
        badge: "REVOKED",
        detail: `Selector ${match.selector} publishes an empty p= value, which explicitly revokes this DKIM key.`,
        id: "dkim",
        name: "DKIM",
        raw: match.record,
        status: "fail",
        subtitle: `${match.selector}._domainkey`,
      } satisfies DnsCheckItem,
      kind: "revoked" as const,
      selector: match.selector,
    };
  }

  if (!BASE64_KEY_RE.test(compactKey)) {
    return {
      check: {
        badge: "INVALID",
        detail: `Selector ${match.selector} publishes a p= value that is not valid base64 key material.`,
        id: "dkim",
        name: "DKIM",
        raw: match.record,
        status: "fail",
        subtitle: `${match.selector}._domainkey`,
      } satisfies DnsCheckItem,
      kind: "invalid" as const,
      selector: match.selector,
    };
  }

  return {
    check: {
      badge: "PASS",
      detail: `Valid ${keyType} public key found on selector ${match.selector} (${routeNote}).`,
      id: "dkim",
      name: "DKIM",
      raw: match.record,
      status: "pass",
      subtitle: `${match.selector}._domainkey`,
    } satisfies DnsCheckItem,
    kind: "valid" as const,
    selector: match.selector,
  };
};

interface DkimEvaluation {
  readonly activeSelector: string | null;
  readonly check: DnsCheckItem;
}

/**
 * Evaluate probed DKIM selector records (either auto-detected common selectors
 * or a single user-specified custom selector).
 */
export const evaluateDkim = (
  matches: readonly DkimProbeResult[],
  customSelector: string | null
) => {
  if (customSelector !== null) {
    const match = matches.find(
      (entry) => entry.selector.toLowerCase() === customSelector.toLowerCase()
    );

    if (!match) {
      return {
        activeSelector: null,
        check: {
          badge: "NOT FOUND",
          detail: `No DKIM TXT or CNAME record answered on ${customSelector}._domainkey. Double-check the selector name from your sending provider or a message DKIM-Signature header.`,
          id: "dkim",
          name: "DKIM",
          status: "fail",
          subtitle: `${customSelector}._domainkey`,
        },
      } satisfies DkimEvaluation;
    }

    const evaluated = evaluateSingleDkimMatch(match);

    return {
      activeSelector: evaluated.kind === "valid" ? evaluated.selector : null,
      check: evaluated.check,
    } satisfies DkimEvaluation;
  }

  if (matches.length === 0) {
    return {
      activeSelector: null,
      check: {
        badge: "NOT FOUND",
        detail:
          "No common selector answered. If you use Amazon SES Easy DKIM or Postmark custom selectors, paste your selector above to verify it directly.",
        id: "dkim",
        name: "DKIM",
        status: "warn",
        subtitle: `${COMMON_DKIM_SELECTORS.length} common selectors checked`,
      },
    } satisfies DkimEvaluation;
  }

  const evaluatedList = matches.map((match) => evaluateSingleDkimMatch(match));
  const validMatches = evaluatedList.filter((item) => item.kind === "valid");
  const [firstValid] = validMatches;

  if (firstValid) {
    const extraCount = validMatches.length - 1;

    const extraNote =
      extraCount > 0
        ? ` Also detected ${extraCount} additional active ${extraCount === 1 ? "selector" : "selectors"}.`
        : "";

    return {
      activeSelector: firstValid.selector,
      check: {
        ...firstValid.check,
        detail: `${firstValid.check.detail}${extraNote}`,
      },
    } satisfies DkimEvaluation;
  }

  const [firstFailure] = evaluatedList;

  if (firstFailure) {
    return {
      activeSelector: null,
      check: firstFailure.check,
    } satisfies DkimEvaluation;
  }

  return {
    activeSelector: null,
    check: {
      badge: "NOT FOUND",
      detail:
        "No common selector answered. If you use Amazon SES Easy DKIM or Postmark custom selectors, paste your selector above to verify it directly.",
      id: "dkim",
      name: "DKIM",
      status: "warn",
      subtitle: `${COMMON_DKIM_SELECTORS.length} common selectors checked`,
    },
  } satisfies DkimEvaluation;
};

type MxReason = "missing" | "null-mx";

const evaluateMxInternal = (records: readonly MxRecord[]) => {
  if (records.length === 0) {
    return {
      check: {
        badge: "MISSING",
        detail:
          "No MX records published. Replies and bounce feedback cannot reach this domain.",
        id: "mx",
        name: "MX",
        status: "warn",
        subtitle: "0 mail servers",
      } satisfies DnsCheckItem,
      count: 0,
      reason: "missing" as const satisfies MxReason,
    };
  }

  const [first] = records;

  if (
    records.length === 1 &&
    first !== undefined &&
    first.priority === 0 &&
    (first.exchange === "." || first.exchange === "")
  ) {
    return {
      check: {
        badge: "NULL MX",
        detail:
          "Domain publishes a Null MX record (RFC 7505), explicitly declaring that it does not accept inbound mail.",
        id: "mx",
        name: "MX",
        raw: "0 .",
        status: "warn",
        subtitle: "Null MX (0 .)",
      } satisfies DnsCheckItem,
      count: 0,
      reason: "null-mx" as const satisfies MxReason,
    };
  }

  const sorted = records.toSorted((a, b) => {
    if (a.priority !== b.priority) {
      return a.priority - b.priority;
    }

    return a.exchange.localeCompare(b.exchange);
  });

  const formattedLines = sorted.map((record) => {
    const cleanHost =
      record.exchange === "."
        ? "."
        : stripSingleTrailingDot(record.exchange.toLowerCase());

    return `${record.priority} ${cleanHost}`;
  });

  const serverWord = sorted.length === 1 ? "mail server" : "mail servers";

  const detail =
    sorted.length === 1
      ? "Domain publishes a valid MX record for inbound mail and replies."
      : "Active MX hosts accept replies and bounce feedback for this domain.";

  return {
    check: {
      badge: "PASS",
      detail,
      id: "mx",
      name: "MX",
      raw: formattedLines.join("\n"),
      status: "pass",
      subtitle: `${sorted.length} ${serverWord}`,
    } satisfies DnsCheckItem,
    count: sorted.length,
    reason: null,
  };
};

/**
 * Evaluate and sort MX records ascending by priority, rendering one host per line.
 */
export const evaluateMx = (records: readonly MxRecord[]) => {
  const result = evaluateMxInternal(records);

  return {
    check: result.check,
    count: result.count,
  };
};

type BimiReason = "bad-url" | "weak-dmarc";

const evaluateBimiInternal = (
  txtRecords: readonly string[],
  dmarcPolicy: DmarcPolicy | null
) => {
  const bimiRecords = filterMatchingRecords(txtRecords, BIMI_PREFIX_RE);

  if (bimiRecords.length === 0) {
    const detail =
      dmarcPolicy === null || dmarcPolicy === "none"
        ? "Requires DMARC at p=quarantine or p=reject first."
        : "No BIMI record published. Optional brand-logo standard; never required for inbox placement.";

    return {
      check: {
        badge: "OPTIONAL",
        detail,
        id: "bimi",
        name: "BIMI",
        status: "muted",
        subtitle: "default._bimi",
      } satisfies DnsCheckItem,
      reason: null,
    };
  }

  const [record = ""] = bimiRecords;
  const tags = parseTagMap(record);
  const logoUrl = tags.get("l") ?? "";

  if (!logoUrl.toLowerCase().startsWith("https://")) {
    return {
      check: {
        badge: "WARN",
        detail:
          "BIMI record found, but its l= logo URL must use https:// pointing to an SVG Tiny PS asset.",
        id: "bimi",
        name: "BIMI",
        raw: record,
        status: "warn",
        subtitle: "default._bimi",
      } satisfies DnsCheckItem,
      reason: "bad-url" as const satisfies BimiReason,
    };
  }

  if (dmarcPolicy === null || dmarcPolicy === "none") {
    return {
      check: {
        badge: "WARN",
        detail:
          "BIMI record is present, but supporting inboxes require DMARC at p=quarantine or p=reject before displaying brand logos.",
        id: "bimi",
        name: "BIMI",
        raw: record,
        status: "warn",
        subtitle: "default._bimi",
      } satisfies DnsCheckItem,
      reason: "weak-dmarc" as const satisfies BimiReason,
    };
  }

  return {
    check: {
      badge: "PASS",
      detail:
        "Valid BIMI logo URL published alongside an enforced DMARC policy. Supporting inboxes may also require a VMC certificate.",
      id: "bimi",
      name: "BIMI",
      raw: record,
      status: "pass",
      subtitle: "default._bimi",
    } satisfies DnsCheckItem,
    reason: null,
  };
};

/**
 * Evaluate optional `default._bimi.<domain>` TXT records without blocking bulk clearance.
 */
export const evaluateBimi = (
  txtRecords: readonly string[],
  dmarcPolicy: DmarcPolicy | null
) => evaluateBimiInternal(txtRecords, dmarcPolicy).check;

const resolveVerdict = (checks: readonly DnsCheckItem[]) => {
  const blockers = checks.filter((check) => check.status === "fail").length;
  const warnings = checks.filter((check) => check.status === "warn").length;

  if (blockers > 0) {
    return {
      blockers,
      verdict: "blocked" as const,
      verdictLabel: "FIX REQUIRED" as const,
      warnings,
    };
  }

  if (warnings > 0) {
    return {
      blockers,
      verdict: "attention" as const,
      verdictLabel: "NEEDS CHECK" as const,
      warnings,
    };
  }

  return {
    blockers,
    verdict: "ready" as const,
    verdictLabel: "BULK READY" as const,
    warnings,
  };
};

const resolveRuleRow = (
  label: string,
  spf: DnsCheckItem,
  dmarc: DnsCheckItem,
  dkim: DnsCheckItem
) => {
  if (
    spf.status === "fail" ||
    dmarc.status === "fail" ||
    dkim.status === "fail"
  ) {
    return { label, status: "fail", value: "FAIL" } satisfies DnsComplianceRow;
  }

  if (
    spf.status === "warn" ||
    dmarc.status === "warn" ||
    dkim.status === "warn"
  ) {
    return {
      label,
      status: "warn",
      value: "CHECK",
    } satisfies DnsComplianceRow;
  }

  return { label, status: "pass", value: "PASS" } satisfies DnsComplianceRow;
};

const buildComplianceRows = (
  spf: DnsCheckItem,
  dmarc: DnsCheckItem,
  dkim: DnsCheckItem,
  lookupCount: number
) =>
  [
    resolveRuleRow("Gmail bulk rules (550 5.7.26 / 5.7.27)", spf, dmarc, dkim),
    resolveRuleRow("Outlook.com bulk rules (550 5.7.515)", spf, dmarc, dkim),
    resolveRuleRow("Yahoo Mail sender requirements", spf, dmarc, dkim),
    {
      label: "SPF lookup budget",
      status: lookupCount > SPF_MAX_LOOKUPS ? "fail" : "neutral",
      value: `${lookupCount} / ${SPF_MAX_LOOKUPS}`,
    },
  ] satisfies readonly DnsComplianceRow[];

const buildSpfFixCard = (
  reason: SpfReason,
  domain: string,
  stepNumber: number
) => {
  const cleanSpf = "v=spf1 include:amazonses.com ~all";

  if (reason === "missing") {
    return {
      copyAriaLabel: `Copy starter SPF TXT record for ${domain}`,
      copyLabel: "Copy TXT",
      copyValue: cleanSpf,
      description: `Publish a single v=spf1 TXT record on ${domain} authorizing your sending provider (replace include:amazonses.com with your relay's include):`,
      raw: cleanSpf,
      title: `${stepNumber}. Publish an SPF record`,
    } satisfies DnsFixCard;
  }

  if (reason === "duplicate") {
    return {
      copyAriaLabel: `Copy single-record SPF template for ${domain}`,
      copyLabel: "Copy TXT",
      copyValue: cleanSpf,
      description: `Merge every v=spf1 TXT record on ${domain} into one combined record. Multiple SPF records trigger RFC 7208 PermError:`,
      raw: cleanSpf,
      title: `${stepNumber}. Merge duplicate SPF records into one`,
    } satisfies DnsFixCard;
  }

  if (reason === "plus-all") {
    return {
      copyAriaLabel: `Copy hardened SPF TXT record for ${domain}`,
      copyLabel: "Copy TXT",
      copyValue: cleanSpf,
      description: `Replace +all on ${domain} with ~all (softfail) or -all (hardfail) so unauthorized servers cannot pass SPF:`,
      raw: cleanSpf,
      title: `${stepNumber}. Replace +all with ~all or -all`,
    } satisfies DnsFixCard;
  }

  if (reason === "question-all") {
    return {
      description: `Switch the trailing ?all qualifier on ${domain} to ~all (softfail) or -all (hardfail) so receivers treat unlisted senders as unauthorized.`,
      title: `${stepNumber}. Tighten SPF from ?all to ~all or -all`,
    } satisfies DnsFixCard;
  }

  if (reason === "missing-all") {
    return {
      description: `Add a trailing ~all (softfail) or -all (hardfail) mechanism to your SPF TXT record on ${domain}.`,
      title: `${stepNumber}. Add a trailing ~all or -all to SPF`,
    } satisfies DnsFixCard;
  }

  return {
    copyAriaLabel: `Copy minimal subdomain SPF TXT record for ${domain}`,
    copyLabel: "Copy TXT",
    copyValue: cleanSpf,
    description: `Remove unused ESP includes, or move marketing campaigns to a clean subdomain like news.${domain} with a minimal SPF record:`,
    raw: cleanSpf,
    title: `${stepNumber}. Trim SPF under 10 lookups`,
  } satisfies DnsFixCard;
};

const buildFixCards = (input: {
  bimiReason: BimiReason | null;
  dkim: DnsCheckItem;
  dmarc: DnsCheckItem;
  dmarcPolicy: DmarcPolicy | null;
  dmarcZeroPct: boolean;
  domain: string;
  mxReason: MxReason | null;
  spfReason: SpfReason | null;
  verdict: DnsVerdict;
}) => {
  const cards: DnsFixCard[] = [];

  if (input.dmarc.status === "fail") {
    const starterDmarc = `v=DMARC1; p=none; rua=mailto:dmarc@${input.domain}`;

    cards.push({
      copyAriaLabel: `Copy starter DMARC TXT record for ${input.domain}`,
      copyLabel: "Copy TXT",
      copyValue: starterDmarc,
      description: `Add a TXT record on _dmarc.${input.domain}. Start with p=none to collect reports without blocking mail, then move to p=quarantine.`,
      raw: starterDmarc,
      title: `${cards.length + 1}. Publish a starter DMARC record`,
    });
  } else if (input.dmarcZeroPct && input.dmarcPolicy !== null) {
    const raisedDmarc = `v=DMARC1; p=${input.dmarcPolicy}; pct=100; rua=mailto:dmarc@${input.domain}`;

    cards.push({
      copyAriaLabel: `Copy DMARC pct=100 TXT record for ${input.domain}`,
      copyLabel: "Copy TXT",
      copyValue: raisedDmarc,
      description: `Raise pct=0 toward pct=100 on _dmarc.${input.domain} once aggregate reports confirm aligned traffic across every sending service:`,
      raw: raisedDmarc,
      title: `${cards.length + 1}. Raise DMARC pct above 0%`,
    });
  }

  if (input.spfReason !== null) {
    cards.push(
      buildSpfFixCard(input.spfReason, input.domain, cards.length + 1)
    );
  }

  if (input.dkim.status === "fail" || input.dkim.status === "warn") {
    cards.push({
      description:
        "Bulk rules require both SPF and DKIM. Open a recent sent email's raw headers, find DKIM-Signature: s=..., and paste that selector above to verify its public key.",
      title: `${cards.length + 1}. Verify or publish your DKIM selector`,
    });
  }

  if (input.mxReason === "missing") {
    cards.push({
      description: `Publish MX records on ${input.domain} if it receives replies or bounce feedback. For a send-only subdomain, publish a Null MX record (0 .) or set Reply-To to a domain with active MX hosts.`,
      title: `${cards.length + 1}. Add MX records or confirm send-only setup`,
    });
  } else if (input.mxReason === "null-mx") {
    cards.push({
      description:
        "Null MX (0 .) tells receivers this hostname never accepts inbound mail. That is fine for a send-only subdomain as long as campaigns set a monitored Reply-To address on a domain with MX.",
      title: `${cards.length + 1}. Confirm Reply-To for Null MX domain`,
    });
  }

  if (input.bimiReason === "bad-url") {
    cards.push({
      description: `Update the l= tag on default._bimi.${input.domain} to an https:// URL serving a valid SVG Tiny PS logo file.`,
      title: `${cards.length + 1}. Fix BIMI logo URL`,
    });
  } else if (input.bimiReason === "weak-dmarc") {
    const quarantineDmarc = `v=DMARC1; p=quarantine; pct=100; rua=mailto:dmarc@${input.domain}`;

    cards.push({
      copyAriaLabel: `Copy p=quarantine DMARC TXT record for ${input.domain}`,
      copyLabel: "Copy TXT",
      copyValue: quarantineDmarc,
      description: `Inboxes ignore BIMI records until DMARC is enforced at p=quarantine or p=reject. Tighten _dmarc.${input.domain} once alignment reports are clean:`,
      raw: quarantineDmarc,
      title: `${cards.length + 1}. Enforce DMARC to activate BIMI`,
    });
  }

  if (cards.length === 0 && input.dmarcPolicy === "none") {
    const quarantineDmarc = `v=DMARC1; p=quarantine; pct=100; rua=mailto:dmarc@${input.domain}`;

    cards.push({
      copyAriaLabel: `Copy p=quarantine DMARC TXT record for ${input.domain}`,
      copyLabel: "Copy TXT",
      copyValue: quarantineDmarc,
      description:
        "Your domain clears baseline bulk-sender rules with p=none. Once aggregate reports show aligned traffic across every sending service, move to p=quarantine:",
      raw: quarantineDmarc,
      title: "Next step: tighten DMARC to p=quarantine",
    });
  } else if (cards.length === 0 && input.dmarcPolicy === "quarantine") {
    cards.push({
      description:
        "Your domain passes every bulk-sender requirement with p=quarantine. Once aggregate reports confirm 100% alignment across every sending service, tightening to p=reject blocks spoofed mail outright.",
      title: "Next step: move DMARC to p=reject",
    });
  } else if (cards.length === 0 && input.verdict === "ready") {
    cards.push({
      description:
        "All core bulk-sender checks pass with an enforced p=reject policy. Keep monitoring aggregate DMARC reports whenever you add a new sending tool.",
      title: "All core checks passing",
    });
  }

  return cards;
};

/**
 * Assemble a complete deliverability report from parsed DNS check outputs.
 */
export const buildDnsDeliverabilityReport = (input: {
  readonly bimiTxtRecords: readonly string[];
  readonly customSelector: string | null;
  readonly dkimMatches: readonly DkimProbeResult[];
  readonly dmarcInherited?: boolean;
  readonly dmarcQueriedName?: string;
  readonly dmarcTxtRecords: readonly string[];
  readonly domain: string;
  readonly elapsedMs: number;
  readonly mxRecords: readonly MxRecord[];
  readonly resolver: ResolverLabel;
  readonly spfLookupCount: number;
  readonly spfTxtRecords: readonly string[];
}) => {
  const spfResult = evaluateSpfInternal(
    input.spfTxtRecords,
    input.spfLookupCount
  );

  const dmarcResult = evaluateDmarc(input.domain, input.dmarcTxtRecords, {
    inherited: input.dmarcInherited,
    queriedName: input.dmarcQueriedName,
  });

  const dkimResult = evaluateDkim(input.dkimMatches, input.customSelector);
  const mxResult = evaluateMxInternal(input.mxRecords);

  const bimiResult = evaluateBimiInternal(
    input.bimiTxtRecords,
    dmarcResult.policy
  );

  const checks: readonly DnsCheckItem[] = [
    spfResult.check,
    dmarcResult.check,
    dkimResult.check,
    mxResult.check,
    bimiResult.check,
  ];

  const { blockers, verdict, verdictLabel, warnings } = resolveVerdict(checks);
  const hasActionItems = blockers > 0 || warnings > 0;

  const summaryParts: string[] = [];

  if (blockers > 0) {
    summaryParts.push(`${blockers} ${blockers === 1 ? "BLOCKER" : "BLOCKERS"}`);
  }

  if (warnings > 0) {
    summaryParts.push(`${warnings} ${warnings === 1 ? "CHECK" : "CHECKS"}`);
  }

  const dmarcSnapshot = dmarcResult.policy
    ? `p=${dmarcResult.policy} (${dmarcResult.pct ?? "100"}%)`
    : "Missing";

  const dkimSnapshot = dkimResult.activeSelector
    ? `${dkimResult.activeSelector}._domainkey`
    : "Not detected";

  const mxSnapshot = mxResult.count > 0 ? `${mxResult.count} found` : "None";

  return {
    checks,
    complianceRows: buildComplianceRows(
      spfResult.check,
      dmarcResult.check,
      dkimResult.check,
      input.spfLookupCount
    ),
    dkimSelector: dkimResult.activeSelector,
    dmarcPolicy: dmarcResult.policy,
    domain: input.domain,
    elapsedMs: Math.max(0, Math.round(input.elapsedMs)),
    fixCards: buildFixCards({
      bimiReason: bimiResult.reason,
      dkim: dkimResult.check,
      dmarc: dmarcResult.check,
      dmarcPolicy: dmarcResult.policy,
      dmarcZeroPct: dmarcResult.zeroPct,
      domain: input.domain,
      mxReason: mxResult.reason,
      spfReason: spfResult.reason,
      verdict,
    }),
    lookupCount: input.spfLookupCount,
    mxCount: mxResult.count,
    resolver: input.resolver,
    rightHeading: hasActionItems ? "ACTIONABLE FIXES" : "COMPLIANCE & NOTES",
    rightSubtitle: hasActionItems ? "COPY-PASTE DNS" : "ALL CORE CHECKS PASS",
    sectionHeading: hasActionItems
      ? `ACTIONABLE FIXES (${summaryParts.join(", ")})`
      : "BULK-SENDER COMPLIANCE",
    snapshotRows: [
      { label: "Domain", value: input.domain },
      { label: "DMARC policy", value: dmarcSnapshot },
      { label: "Verified DKIM selector", value: dkimSnapshot },
      { label: "Active MX hosts", value: mxSnapshot },
    ],
    verdict,
    verdictLabel,
  } satisfies DnsDeliverabilityReport;
};

/**
 * Sample healthy passing domain matching the approved mockup (`fernhillcoffee.com`).
 */
export const buildHealthyDnsSample = () => ({
  report: buildDnsDeliverabilityReport({
    bimiTxtRecords: [],
    customSelector: "s1",
    dkimMatches: [
      {
        record:
          "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA",
        selector: "s1",
        viaCname: true,
      },
    ],
    dmarcTxtRecords: [
      "v=DMARC1; p=quarantine; pct=100; rua=mailto:dmarc@fernhillcoffee.com",
    ],
    domain: "fernhillcoffee.com",
    elapsedMs: 118,
    mxRecords: [
      { exchange: "aspmx.l.google.com", priority: 10 },
      { exchange: "alt1.aspmx.l.google.com", priority: 20 },
    ],
    resolver: "Cloudflare 1.1.1.1 DoH",
    spfLookupCount: 3,
    spfTxtRecords: [
      "v=spf1 include:amazonses.com include:_spf.google.com ~all",
    ],
  }),
  selector: "s1",
});

/**
 * Sample failing domain matching the approved mockup (`northstarpress.example`).
 */
export const buildFailingDnsSample = () => ({
  report: buildDnsDeliverabilityReport({
    bimiTxtRecords: [],
    customSelector: null,
    dkimMatches: [],
    dmarcTxtRecords: [],
    domain: "northstarpress.example",
    elapsedMs: 164,
    mxRecords: [{ exchange: "mail.northstarpress.example", priority: 10 }],
    resolver: "Cloudflare 1.1.1.1 DoH",
    spfLookupCount: 12,
    spfTxtRecords: [
      "v=spf1 include:_spf.google.com include:spf.protection.outlook.com include:servers.mcsv.net include:sendgrid.net include:amazonses.com ~all",
    ],
  }),
  selector: "",
});

const parseDohAnswers = (rawAnswers: JsonValue | undefined) => {
  const answers: DohAnswer[] = [];

  if (!Array.isArray(rawAnswers)) {
    return answers;
  }

  for (const item of rawAnswers) {
    if (!isJsonObject(item)) {
      continue;
    }

    const answer: {
      -readonly [K in keyof DohAnswer]: DohAnswer[K];
    } = {};

    if (isStringValue(item.data)) {
      answer.data = item.data;
    }

    if (isStringValue(item.name)) {
      answer.name = item.name;
    }

    if (isNumberValue(item.type)) {
      answer.type = item.type;
    }

    answers.push(answer);
  }

  return answers;
};

const createTimedSignal = (timeoutMs: number, parentSignal?: AbortSignal) => {
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => {
    controller.abort(parentSignal?.reason);
  };

  if (parentSignal?.aborted) {
    controller.abort(parentSignal.reason);
  } else {
    parentSignal?.addEventListener("abort", onParentAbort, { once: true });
  }

  const timerId = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  return {
    cleanup: () => {
      globalThis.clearTimeout(timerId);
      parentSignal?.removeEventListener("abort", onParentAbort);
    },
    didTimeOut: () => timedOut,
    signal: controller.signal,
  };
};

const fetchSingleDoh = async (
  baseUrl: string,
  resolver: ResolverLabel,
  qname: string,
  recordType: "MX" | "TXT",
  fetchImpl: typeof globalThis.fetch,
  timeoutMs: number,
  parentSignal?: AbortSignal
) => {
  if (parentSignal?.aborted) {
    return {
      message: "DNS lookup cancelled.",
      ok: false as const,
    } satisfies DohQueryFailure;
  }

  const url = `${baseUrl}?name=${encodeURIComponent(qname)}&type=${recordType}`;
  const timed = createTimedSignal(timeoutMs, parentSignal);

  try {
    const response = await fetchImpl(url, {
      headers: {
        Accept: "application/dns-json",
      },
      signal: timed.signal,
    });

    if (!response.ok) {
      return {
        message: `${resolver} returned HTTP ${response.status}.`,
        ok: false as const,
      } satisfies DohQueryFailure;
    }

    const rawText = await response.text();
    const parsed = parseJsonText(rawText);

    if (!parsed.ok || !isJsonObject(parsed.value)) {
      return {
        message: `${resolver} returned an unreadable JSON payload.`,
        ok: false as const,
      } satisfies DohQueryFailure;
    }

    const status = isNumberValue(parsed.value.Status) ? parsed.value.Status : 0;

    if (status !== DNS_STATUS_NOERROR && status !== DNS_STATUS_NXDOMAIN) {
      return {
        message: `${resolver} returned DNS error status ${status}.`,
        ok: false as const,
      } satisfies DohQueryFailure;
    }

    const answers = parseDohAnswers(parsed.value.Answer);

    return {
      answers,
      ok: true as const,
      resolver,
      status,
    } satisfies DohQueryResult;
  } catch (error) {
    if (parentSignal?.aborted) {
      return {
        message: "DNS lookup cancelled.",
        ok: false as const,
      } satisfies DohQueryFailure;
    }

    if (timed.didTimeOut()) {
      return {
        message: `${resolver} timed out after ${timeoutMs} ms.`,
        ok: false as const,
      } satisfies DohQueryFailure;
    }

    const reason =
      error instanceof Error ? error.message : "Network request failed.";

    return {
      message: `${resolver} failed: ${reason}`,
      ok: false as const,
    } satisfies DohQueryFailure;
  } finally {
    timed.cleanup();
  }
};

const queryDohWithFallback = async (
  qname: string,
  recordType: "MX" | "TXT",
  fetchImpl: typeof globalThis.fetch,
  timeoutMs: number,
  signal?: AbortSignal
) => {
  if (signal?.aborted) {
    return {
      message: "DNS lookup cancelled.",
      ok: false as const,
    } satisfies DohQueryFailure;
  }

  const primary = await fetchSingleDoh(
    CLOUDFLARE_DOH_URL,
    "Cloudflare 1.1.1.1 DoH",
    qname,
    recordType,
    fetchImpl,
    timeoutMs,
    signal
  );

  if (primary.ok || signal?.aborted) {
    return primary;
  }

  const fallback = await fetchSingleDoh(
    GOOGLE_DOH_URL,
    "Google 8.8.8.8 DoH",
    qname,
    recordType,
    fetchImpl,
    timeoutMs,
    signal
  );

  if (fallback.ok) {
    return fallback;
  }

  return {
    message: `Could not reach Cloudflare 1.1.1.1 or Google 8.8.8.8 DoH for ${qname}. Check your connection and try again.`,
    ok: false as const,
  } satisfies DohQueryFailure;
};

const extractTxtStrings = (answers: readonly DohAnswer[]) => {
  const records: string[] = [];

  for (const answer of answers) {
    if (answer.type === DNS_RECORD_TYPE_TXT && answer.data !== undefined) {
      records.push(parseTxtData(answer.data));
    }
  }

  return records;
};

const extractMxRecords = (answers: readonly DohAnswer[]) => {
  const records: MxRecord[] = [];

  for (const answer of answers) {
    if (answer.type !== DNS_RECORD_TYPE_MX || answer.data === undefined) {
      continue;
    }

    const match = MX_RECORD_RE.exec(answer.data.trim());
    const rawPriority = match?.groups?.priority;
    const rawExchange = match?.groups?.exchange;

    if (rawPriority !== undefined && rawExchange !== undefined) {
      records.push({
        exchange: rawExchange,
        priority: Math.trunc(Number(rawPriority)),
      });
    }
  }

  return records;
};

const resolveSpfLookupCount = async (
  rootDomain: string,
  rootTxtRecords: readonly string[],
  fetchImpl: typeof globalThis.fetch,
  timeoutMs: number,
  signal?: AbortSignal
) => {
  const [rootSpf] = filterMatchingRecords(rootTxtRecords, SPF_PREFIX_RE);

  if (!rootSpf || signal?.aborted) {
    return 0;
  }

  const visited = new Set<string>([rootDomain.toLowerCase()]);
  let recursiveQueries = 0;

  const rootParsed = countLocalSpfMechanisms(rootSpf);
  let total = rootParsed.localCount;

  if (total > SPF_MAX_LOOKUPS) {
    return total;
  }

  const frontier: string[] = [...rootParsed.includes];

  if (rootParsed.redirect !== null) {
    frontier.push(rootParsed.redirect);
  }

  const processBatch = async (targets: readonly string[]) => {
    if (signal?.aborted || total > SPF_MAX_LOOKUPS) {
      return;
    }

    const uniqueBatch: string[] = [];

    for (const target of targets) {
      if (
        visited.has(target) ||
        recursiveQueries >= MAX_SPF_RECURSIVE_LOOKUPS
      ) {
        continue;
      }

      visited.add(target);
      recursiveQueries += 1;
      uniqueBatch.push(target);
    }

    if (uniqueBatch.length === 0) {
      return;
    }

    const responses = await Promise.all(
      uniqueBatch.map((target) =>
        queryDohWithFallback(target, "TXT", fetchImpl, timeoutMs, signal)
      )
    );

    if (signal?.aborted) {
      return;
    }

    const nextTargets: string[] = [];

    for (const response of responses) {
      if (!response.ok) {
        continue;
      }

      const [nestedSpf] = filterMatchingRecords(
        extractTxtStrings(response.answers),
        SPF_PREFIX_RE
      );

      if (!nestedSpf) {
        continue;
      }

      const parsed = countLocalSpfMechanisms(nestedSpf);

      total += parsed.localCount;
      nextTargets.push(...parsed.includes);

      if (parsed.redirect !== null) {
        nextTargets.push(parsed.redirect);
      }
    }

    if (nextTargets.length > 0 && total <= SPF_MAX_LOOKUPS) {
      await processBatch(nextTargets);
    }
  };

  await processBatch(frontier);

  return total;
};

const resolveDmarcWithTreeWalk = async (
  domain: string,
  fetchImpl: typeof globalThis.fetch,
  timeoutMs: number,
  signal?: AbortSignal
) => {
  const names = dmarcNamesFor(domain);
  const [ownName = `_dmarc.${domain}`] = names;

  if (signal?.aborted) {
    return {
      inherited: false,
      queriedName: ownName,
      txtRecords: EMPTY_TXT_RECORDS,
    };
  }

  const responses = await Promise.all(
    names.map((name) =>
      queryDohWithFallback(name, "TXT", fetchImpl, timeoutMs, signal)
    )
  );

  for (const [index, response] of responses.entries()) {
    const name = names[index] ?? ownName;

    if (!response.ok) {
      continue;
    }

    const txtRecords = extractTxtStrings(response.answers);
    const matches = filterMatchingRecords(txtRecords, DMARC_PREFIX_RE);

    if (matches.length > 0) {
      return {
        inherited: index > 0,
        queriedName: name,
        txtRecords,
      };
    }
  }

  return {
    inherited: false,
    queriedName: ownName,
    txtRecords: EMPTY_TXT_RECORDS,
  };
};

const probeDkimSelector = async (
  domain: string,
  selector: string,
  requireDkimSyntax: boolean,
  fetchImpl: typeof globalThis.fetch,
  timeoutMs: number,
  signal?: AbortSignal
) => {
  const qname = `${selector}._domainkey.${domain}`;

  const response = await queryDohWithFallback(
    qname,
    "TXT",
    fetchImpl,
    timeoutMs,
    signal
  );

  if (!response.ok) {
    return null;
  }

  const viaCname = response.answers.some(
    (answer) => answer.type === DNS_RECORD_TYPE_CNAME
  );

  const txtRecords = extractTxtStrings(response.answers);

  const validSyntaxRecord = txtRecords.find((record) =>
    isDkimRecordSyntax(record)
  );

  const dkimRecord = requireDkimSyntax
    ? validSyntaxRecord
    : (validSyntaxRecord ?? txtRecords[0]);

  if (!dkimRecord) {
    return null;
  }

  return {
    record: dkimRecord,
    selector,
    viaCname,
  } satisfies DkimProbeResult;
};

const pickResolver = (
  apexTxt: DohQueryFailure | DohQueryResult,
  apexMx: DohQueryFailure | DohQueryResult
) => {
  if (apexTxt.ok) {
    return apexTxt.resolver;
  }

  if (apexMx.ok) {
    return apexMx.resolver;
  }

  return "Cloudflare 1.1.1.1 DoH" satisfies ResolverLabel;
};

const ABORTED_LOOKUP_RESULT = {
  kind: "aborted" as const,
  message: "DNS lookup cancelled.",
  ok: false as const,
};

const checkApexLookupOutcome = (
  domain: string,
  apexTxt: DohQueryFailure | DohQueryResult,
  apexMx: DohQueryFailure | DohQueryResult
) => {
  if (!(apexTxt.ok || apexMx.ok)) {
    return {
      kind: "network" as const,
      message: apexTxt.message,
      ok: false as const,
    };
  }

  const resolver = pickResolver(apexTxt, apexMx);

  const isApexNxDomain =
    apexTxt.ok &&
    apexTxt.status === DNS_STATUS_NXDOMAIN &&
    apexMx.ok &&
    apexMx.status === DNS_STATUS_NXDOMAIN;

  if (isApexNxDomain) {
    return {
      kind: "nxdomain" as const,
      message: `DNS lookup returned NXDOMAIN for ${domain} via ${resolver}. Check the spelling and try again.`,
      ok: false as const,
    };
  }

  return { ok: true as const, resolver };
};

/**
 * Inspect live DNS records for a domain directly from the browser via DoH
 * (Cloudflare 1.1.1.1 primary with Google 8.8.8.8 fallback).
 */
export const inspectDomainDns = async (
  domain: string,
  customSelector: string | null,
  options?: {
    readonly fetchImpl?: typeof globalThis.fetch;
    readonly nowImpl?: () => number;
    readonly signal?: AbortSignal;
    readonly timeoutMs?: number;
  }
) => {
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  const nowImpl = options?.nowImpl ?? (() => performance.now());
  const timeoutMs = options?.timeoutMs ?? DEFAULT_DOH_TIMEOUT_MS;
  const { signal } = options ?? {};
  const startedAt = nowImpl();

  if (signal?.aborted) {
    return ABORTED_LOOKUP_RESULT;
  }

  const selectorsToProbe =
    customSelector === null ? COMMON_DKIM_SELECTORS : [customSelector];

  const requireDkimSyntax = customSelector === null;

  const [apexTxt, apexMx, dmarcLookup, bimiTxt, ...dkimProbes] =
    await Promise.all([
      queryDohWithFallback(domain, "TXT", fetchImpl, timeoutMs, signal),
      queryDohWithFallback(domain, "MX", fetchImpl, timeoutMs, signal),
      resolveDmarcWithTreeWalk(domain, fetchImpl, timeoutMs, signal),
      queryDohWithFallback(
        `default._bimi.${domain}`,
        "TXT",
        fetchImpl,
        timeoutMs,
        signal
      ),
      ...selectorsToProbe.map((selector) =>
        probeDkimSelector(
          domain,
          selector,
          requireDkimSyntax,
          fetchImpl,
          timeoutMs,
          signal
        )
      ),
    ]);

  if (signal?.aborted) {
    return ABORTED_LOOKUP_RESULT;
  }

  const apexCheck = checkApexLookupOutcome(domain, apexTxt, apexMx);

  if (!apexCheck.ok) {
    return apexCheck;
  }

  const spfTxtRecords = apexTxt.ok ? extractTxtStrings(apexTxt.answers) : [];
  const mxRecords = apexMx.ok ? extractMxRecords(apexMx.answers) : [];
  const bimiTxtRecords = bimiTxt.ok ? extractTxtStrings(bimiTxt.answers) : [];

  const dkimMatches = dkimProbes.filter(
    (entry): entry is DkimProbeResult => entry !== null
  );

  const spfLookupCount = await resolveSpfLookupCount(
    domain,
    spfTxtRecords,
    fetchImpl,
    timeoutMs,
    signal
  );

  if (signal?.aborted) {
    return ABORTED_LOOKUP_RESULT;
  }

  return {
    ok: true as const,
    report: buildDnsDeliverabilityReport({
      bimiTxtRecords,
      customSelector,
      dkimMatches,
      dmarcInherited: dmarcLookup.inherited,
      dmarcQueriedName: dmarcLookup.queriedName,
      dmarcTxtRecords: dmarcLookup.txtRecords,
      domain,
      elapsedMs: nowImpl() - startedAt,
      mxRecords,
      resolver: apexCheck.resolver,
      spfLookupCount,
      spfTxtRecords,
    }),
  };
};
