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
const MAX_DOMAIN_LENGTH = 253;
const MAX_LABEL_LENGTH = 63;

const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const SELECTOR_LABEL_RE = /^[a-z0-9_-]{1,63}$/u;
const SPF_PREFIX_RE = /^v=spf1(?:\s|$)/iu;
const DMARC_PREFIX_RE = /^v=dmarc1(?:\s|;|$)/iu;
const BIMI_PREFIX_RE = /^v=bimi1(?:\s|;|$)/iu;
const DKIM_TAG_RE = /v=dkim1|p=/iu;
const MX_RECORD_RE = /^(?<priority>\d{1,5})\s+(?<exchange>\S+)$/u;

const DNS_RECORD_TYPE_TXT = 16;
const DNS_RECORD_TYPE_CNAME = 5;
const DNS_RECORD_TYPE_MX = 15;
const DNS_STATUS_NXDOMAIN = 3;

const CLOUDFLARE_DOH_URL = "https://cloudflare-dns.com/dns-query";
const GOOGLE_DOH_URL = "https://dns.google/resolve";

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

const parseTagMap = (record: string) => {
  const tags = new Map<string, string>();

  for (const segment of record.split(";")) {
    const eqIndex = segment.indexOf("=");

    if (eqIndex <= 0) {
      continue;
    }

    const key = segment.slice(0, eqIndex).trim().toLowerCase();
    const value = segment.slice(eqIndex + 1).trim();

    if (key && !tags.has(key)) {
      tags.set(key, value);
    }
  }

  return tags;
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
  const tokens = record.trim().split(/\s+/u).slice(1);
  const includes: string[] = [];
  let redirect: string | null = null;
  let localCount = 0;

  for (const token of tokens) {
    const raw = token.trim();
    const lower = raw.toLowerCase();

    if (lower.startsWith("redirect=")) {
      const target = raw.slice("redirect=".length).trim();

      if (target) {
        redirect = stripSingleTrailingDot(target.toLowerCase());
        localCount += 1;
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

/**
 * Evaluate apex TXT records for SPF syntax, duplicate records, qualifier safety,
 * and RFC 7208's 10-lookup ceiling.
 */
export const evaluateSpf = (
  txtRecords: readonly string[],
  lookupCount: number
) => {
  const spfRecords = filterMatchingRecords(txtRecords, SPF_PREFIX_RE);

  if (spfRecords.length === 0) {
    return {
      badge: "FAIL",
      detail:
        "No v=spf1 TXT record found. Publish an SPF record authorizing your sending provider before sending bulk campaigns.",
      id: "spf",
      name: "SPF",
      status: "fail",
      subtitle: "TXT, missing",
    } satisfies DnsCheckItem;
  }

  if (spfRecords.length > 1) {
    return {
      badge: "FAIL",
      detail: `Found ${spfRecords.length} v=spf1 records. RFC 7208 permits only one SPF record per hostname; duplicates cause SPF PermError.`,
      id: "spf",
      name: "SPF",
      raw: spfRecords.join("\n"),
      status: "fail",
      subtitle: `TXT, ${spfRecords.length} records`,
    } satisfies DnsCheckItem;
  }

  const [record = ""] = spfRecords;
  const subtitle = `TXT, ${lookupCount} / ${SPF_MAX_LOOKUPS} lookups`;

  if (lookupCount > SPF_MAX_LOOKUPS) {
    return {
      badge: "FAIL",
      detail: `Recursive includes resolve to ${lookupCount} DNS lookups, exceeding RFC 7208's 10-lookup ceiling and triggering SPF PermError (Gmail 550 5.7.27).`,
      id: "spf",
      name: "SPF",
      raw: record,
      status: "fail",
      subtitle,
    } satisfies DnsCheckItem;
  }

  const { allQualifier, hasRedirect } = extractSpfDirectives(record);

  if (allQualifier === "+all") {
    return {
      badge: "FAIL",
      detail:
        "Record uses +all, which allows any IP address on the internet to pass SPF for this domain. Replace +all with ~all or -all.",
      id: "spf",
      name: "SPF",
      raw: record,
      status: "fail",
      subtitle,
    } satisfies DnsCheckItem;
  }

  if (allQualifier === "?all") {
    return {
      badge: "WARN",
      detail:
        "Record ends with neutral qualifier (?all), offering no spoofing protection. Switch to ~all (softfail) or -all (hardfail).",
      id: "spf",
      name: "SPF",
      raw: record,
      status: "warn",
      subtitle,
    } satisfies DnsCheckItem;
  }

  if (allQualifier === null) {
    if (hasRedirect) {
      return {
        badge: "PASS",
        detail: `Single valid SPF record delegating evaluation via redirect= within RFC 7208's ${SPF_MAX_LOOKUPS}-lookup limit.`,
        id: "spf",
        name: "SPF",
        raw: record,
        status: "pass",
        subtitle,
      } satisfies DnsCheckItem;
    }

    return {
      badge: "WARN",
      detail:
        "Record omits a trailing ~all or -all mechanism. Add ~all so receivers know how to treat unlisted senders.",
      id: "spf",
      name: "SPF",
      raw: record,
      status: "warn",
      subtitle,
    } satisfies DnsCheckItem;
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
    badge: "PASS",
    detail: `Single valid SPF record with ${qualifierPhrase} ${limitPhrase}.`,
    id: "spf",
    name: "SPF",
    raw: record,
    status: "pass",
    subtitle,
  } satisfies DnsCheckItem;
};

const isDmarcPolicy = (value: string): value is DmarcPolicy =>
  value === "none" || value === "quarantine" || value === "reject";

interface DmarcEvaluation {
  readonly check: DnsCheckItem;
  readonly pct: string | null;
  readonly policy: DmarcPolicy | null;
  readonly rua: string | null;
}

/**
 * Evaluate `_dmarc.<domain>` TXT records against Gmail, Yahoo, and Outlook bulk-sender rules.
 */
export const evaluateDmarc = (
  domain: string,
  txtRecords: readonly string[]
) => {
  const subtitle = `_dmarc.${domain}`;
  const dmarcRecords = filterMatchingRecords(txtRecords, DMARC_PREFIX_RE);

  if (dmarcRecords.length === 0) {
    return {
      check: {
        badge: "FAIL",
        detail:
          "No DMARC TXT record found. Required by Gmail (550 5.7.26) and Outlook.com (550 5.7.515) for domains sending over 5,000 emails/day.",
        id: "dmarc",
        name: "DMARC",
        status: "fail",
        subtitle,
      },
      pct: null,
      policy: null,
      rua: null,
    } satisfies DmarcEvaluation;
  }

  if (dmarcRecords.length > 1) {
    return {
      check: {
        badge: "FAIL",
        detail: `Found ${dmarcRecords.length} v=DMARC1 records on ${subtitle}. Publish only one DMARC record per domain.`,
        id: "dmarc",
        name: "DMARC",
        raw: dmarcRecords.join("\n"),
        status: "fail",
        subtitle,
      },
      pct: null,
      policy: null,
      rua: null,
    } satisfies DmarcEvaluation;
  }

  const [record = ""] = dmarcRecords;
  const tags = parseTagMap(record);
  const rawPolicy = (tags.get("p") ?? "").toLowerCase();
  const pct = tags.get("pct") ?? "100";
  const rua = tags.get("rua") ?? null;

  if (!isDmarcPolicy(rawPolicy)) {
    return {
      check: {
        badge: "FAIL",
        detail:
          "DMARC record is missing a valid p= policy (must be none, quarantine, or reject).",
        id: "dmarc",
        name: "DMARC",
        raw: record,
        status: "fail",
        subtitle,
      },
      pct,
      policy: null,
      rua,
    } satisfies DmarcEvaluation;
  }

  if (rawPolicy === "none") {
    const ruaNote = rua
      ? "Aggregate reporting (rua=) is configured."
      : "Add a rua= mailto address so you can review alignment reports.";

    return {
      check: {
        badge: "PASS",
        detail: `Monitoring policy (p=none) clears bulk-sender baselines. ${ruaNote} Plan to tighten toward p=quarantine or p=reject once aligned.`,
        id: "dmarc",
        name: "DMARC",
        raw: record,
        status: "pass",
        subtitle,
      },
      pct,
      policy: rawPolicy,
      rua,
    } satisfies DmarcEvaluation;
  }

  const ruaSentence = rua
    ? "with aggregate reporting (rua=) configured."
    : "without aggregate reporting (rua=).";

  return {
    check: {
      badge: "PASS",
      detail: `Enforced policy (p=${rawPolicy}) ${ruaSentence} Meets Gmail, Yahoo, and Outlook bulk rules.`,
      id: "dmarc",
      name: "DMARC",
      raw: record,
      status: "pass",
      subtitle,
    },
    pct,
    policy: rawPolicy,
    rua,
  } satisfies DmarcEvaluation;
};

const evaluateSingleDkimMatch = (match: DkimProbeResult) => {
  const tags = parseTagMap(match.record);
  const publicKey = tags.get("p");
  const keyType = (tags.get("k") ?? "rsa").toUpperCase();

  const routeNote = match.viaCname
    ? "CNAME to TXT active"
    : "TXT record active";

  if (publicKey === undefined) {
    return {
      check: {
        badge: "INVALID",
        detail: `Record answered on selector ${match.selector}, but no p= public key tag was found.`,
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

  if (publicKey.trim().length === 0) {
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

/**
 * Evaluate and sort MX records ascending by priority, rendering one host per line.
 */
export const evaluateMx = (records: readonly MxRecord[]) => {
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
  };
};

/**
 * Evaluate optional `default._bimi.<domain>` TXT records without blocking bulk clearance.
 */
export const evaluateBimi = (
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
      badge: "OPTIONAL",
      detail,
      id: "bimi",
      name: "BIMI",
      status: "muted",
      subtitle: "default._bimi",
    } satisfies DnsCheckItem;
  }

  const [record = ""] = bimiRecords;
  const tags = parseTagMap(record);
  const logoUrl = tags.get("l") ?? "";

  if (!logoUrl.toLowerCase().startsWith("https://")) {
    return {
      badge: "WARN",
      detail:
        "BIMI record found, but its l= logo URL must use https:// pointing to an SVG Tiny PS asset.",
      id: "bimi",
      name: "BIMI",
      raw: record,
      status: "warn",
      subtitle: "default._bimi",
    } satisfies DnsCheckItem;
  }

  if (dmarcPolicy === null || dmarcPolicy === "none") {
    return {
      badge: "WARN",
      detail:
        "BIMI record is present, but supporting inboxes require DMARC at p=quarantine or p=reject before displaying brand logos.",
      id: "bimi",
      name: "BIMI",
      raw: record,
      status: "warn",
      subtitle: "default._bimi",
    } satisfies DnsCheckItem;
  }

  return {
    badge: "PASS",
    detail:
      "Valid BIMI logo URL published alongside an enforced DMARC policy. Supporting inboxes may also require a VMC certificate.",
    id: "bimi",
    name: "BIMI",
    raw: record,
    status: "pass",
    subtitle: "default._bimi",
  } satisfies DnsCheckItem;
};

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

const buildFixCards = (input: {
  dkim: DnsCheckItem;
  dmarc: DnsCheckItem;
  dmarcPolicy: DmarcPolicy | null;
  domain: string;
  spf: DnsCheckItem;
  verdict: DnsVerdict;
}) => {
  const cards: DnsFixCard[] = [];

  if (input.dmarc.status === "fail") {
    const starterDmarc = `v=DMARC1; p=none; rua=mailto:dmarc@${input.domain}`;

    cards.push({
      copyLabel: "Copy TXT",
      copyValue: starterDmarc,
      description: `Add a TXT record on _dmarc.${input.domain}. Start with p=none to collect reports without blocking mail, then move to p=quarantine.`,
      raw: starterDmarc,
      title: `${cards.length + 1}. Publish a starter DMARC record`,
    });
  }

  if (input.spf.status === "fail") {
    const cleanSpf = "v=spf1 include:amazonses.com ~all";

    cards.push({
      copyLabel: "Copy TXT",
      copyValue: cleanSpf,
      description: `Remove unused ESP includes, or move marketing campaigns to a clean subdomain like news.${input.domain} with a minimal SPF record:`,
      raw: cleanSpf,
      title: `${cards.length + 1}. Trim SPF under 10 lookups`,
    });
  }

  if (input.dkim.status === "fail" || input.dkim.status === "warn") {
    cards.push({
      description:
        "Bulk rules require both SPF and DKIM. Open a recent sent email's raw headers, find DKIM-Signature: s=..., and paste that selector above to verify its public key.",
      title: `${cards.length + 1}. Verify or publish your DKIM selector`,
    });
  }

  if (cards.length === 0 && input.dmarcPolicy === "none") {
    const quarantineDmarc = `v=DMARC1; p=quarantine; pct=100; rua=mailto:dmarc@${input.domain}`;

    cards.push({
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
  readonly dmarcTxtRecords: readonly string[];
  readonly domain: string;
  readonly elapsedMs: number;
  readonly mxRecords: readonly MxRecord[];
  readonly resolver: ResolverLabel;
  readonly spfLookupCount: number;
  readonly spfTxtRecords: readonly string[];
}) => {
  const spf = evaluateSpf(input.spfTxtRecords, input.spfLookupCount);
  const dmarcResult = evaluateDmarc(input.domain, input.dmarcTxtRecords);
  const dkimResult = evaluateDkim(input.dkimMatches, input.customSelector);
  const mxResult = evaluateMx(input.mxRecords);
  const bimi = evaluateBimi(input.bimiTxtRecords, dmarcResult.policy);

  const checks: readonly DnsCheckItem[] = [
    spf,
    dmarcResult.check,
    dkimResult.check,
    mxResult.check,
    bimi,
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
      spf,
      dmarcResult.check,
      dkimResult.check,
      input.spfLookupCount
    ),
    dkimSelector: dkimResult.activeSelector,
    dmarcPolicy: dmarcResult.policy,
    domain: input.domain,
    elapsedMs: Math.max(0, Math.round(input.elapsedMs)),
    fixCards: buildFixCards({
      dkim: dkimResult.check,
      dmarc: dmarcResult.check,
      dmarcPolicy: dmarcResult.policy,
      domain: input.domain,
      spf,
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
        record: "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A...",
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

const fetchSingleDoh = async (
  baseUrl: string,
  resolver: ResolverLabel,
  qname: string,
  recordType: "MX" | "TXT",
  fetchImpl: typeof globalThis.fetch
) => {
  const url = `${baseUrl}?name=${encodeURIComponent(qname)}&type=${recordType}`;

  try {
    const response = await fetchImpl(url, {
      headers: {
        Accept: "application/dns-json",
      },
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

    const answers = parseDohAnswers(parsed.value.Answer);
    const status = isNumberValue(parsed.value.Status) ? parsed.value.Status : 0;

    return {
      answers,
      ok: true as const,
      resolver,
      status,
    } satisfies DohQueryResult;
  } catch (error) {
    const reason =
      error instanceof Error ? error.message : "Network request failed.";

    return {
      message: `${resolver} failed: ${reason}`,
      ok: false as const,
    } satisfies DohQueryFailure;
  }
};

const queryDohWithFallback = async (
  qname: string,
  recordType: "MX" | "TXT",
  fetchImpl: typeof globalThis.fetch
) => {
  const primary = await fetchSingleDoh(
    CLOUDFLARE_DOH_URL,
    "Cloudflare 1.1.1.1 DoH",
    qname,
    recordType,
    fetchImpl
  );

  if (primary.ok) {
    return primary;
  }

  const fallback = await fetchSingleDoh(
    GOOGLE_DOH_URL,
    "Google 8.8.8.8 DoH",
    qname,
    recordType,
    fetchImpl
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
  fetchImpl: typeof globalThis.fetch
) => {
  const [rootSpf] = filterMatchingRecords(rootTxtRecords, SPF_PREFIX_RE);

  if (!rootSpf) {
    return 0;
  }

  const visited = new Set<string>([rootDomain.toLowerCase()]);
  let recursiveQueries = 0;

  const rootParsed = countLocalSpfMechanisms(rootSpf);
  let total = rootParsed.localCount;
  const frontier: string[] = [...rootParsed.includes];

  if (rootParsed.redirect !== null) {
    frontier.push(rootParsed.redirect);
  }

  const processBatch = async (targets: readonly string[]) => {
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
        queryDohWithFallback(target, "TXT", fetchImpl)
      )
    );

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

    if (nextTargets.length > 0) {
      await processBatch(nextTargets);
    }
  };

  await processBatch(frontier);

  return total;
};

const probeDkimSelector = async (
  domain: string,
  selector: string,
  fetchImpl: typeof globalThis.fetch
) => {
  const qname = `${selector}._domainkey.${domain}`;
  const response = await queryDohWithFallback(qname, "TXT", fetchImpl);

  if (!response.ok) {
    return null;
  }

  const viaCname = response.answers.some(
    (answer) => answer.type === DNS_RECORD_TYPE_CNAME
  );

  const txtRecords = extractTxtStrings(response.answers);

  const dkimRecord =
    txtRecords.find((record) => DKIM_TAG_RE.test(record)) ?? txtRecords[0];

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
  }
) => {
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  const nowImpl = options?.nowImpl ?? (() => performance.now());
  const startedAt = nowImpl();

  const selectorsToProbe =
    customSelector === null ? COMMON_DKIM_SELECTORS : [customSelector];

  const [apexTxt, apexMx, dmarcTxt, bimiTxt, ...dkimProbes] = await Promise.all(
    [
      queryDohWithFallback(domain, "TXT", fetchImpl),
      queryDohWithFallback(domain, "MX", fetchImpl),
      queryDohWithFallback(`_dmarc.${domain}`, "TXT", fetchImpl),
      queryDohWithFallback(`default._bimi.${domain}`, "TXT", fetchImpl),
      ...selectorsToProbe.map((selector) =>
        probeDkimSelector(domain, selector, fetchImpl)
      ),
    ]
  );

  if (!(apexTxt.ok || apexMx.ok)) {
    return {
      kind: "network" as const,
      message: apexTxt.message,
      ok: false as const,
    };
  }

  const isApexNxDomain =
    (apexTxt.ok ? apexTxt.status === DNS_STATUS_NXDOMAIN : false) &&
    (apexMx.ok ? apexMx.status === DNS_STATUS_NXDOMAIN : false);

  if (isApexNxDomain) {
    return {
      kind: "nxdomain" as const,
      message: `DNS lookup returned NXDOMAIN for ${domain} across Cloudflare 1.1.1.1 and Google 8.8.8.8 DoH. Check the spelling and try again.`,
      ok: false as const,
    };
  }

  const spfTxtRecords = apexTxt.ok ? extractTxtStrings(apexTxt.answers) : [];
  const mxRecords = apexMx.ok ? extractMxRecords(apexMx.answers) : [];

  const dmarcTxtRecords = dmarcTxt.ok
    ? extractTxtStrings(dmarcTxt.answers)
    : [];

  const bimiTxtRecords = bimiTxt.ok ? extractTxtStrings(bimiTxt.answers) : [];

  const dkimMatches = dkimProbes.filter(
    (entry): entry is DkimProbeResult => entry !== null
  );

  const spfLookupCount = await resolveSpfLookupCount(
    domain,
    spfTxtRecords,
    fetchImpl
  );

  const elapsedMs = nowImpl() - startedAt;

  return {
    ok: true as const,
    report: buildDnsDeliverabilityReport({
      bimiTxtRecords,
      customSelector,
      dkimMatches,
      dmarcTxtRecords,
      domain,
      elapsedMs,
      mxRecords,
      resolver: pickResolver(apexTxt, apexMx),
      spfLookupCount,
      spfTxtRecords,
    }),
  };
};
