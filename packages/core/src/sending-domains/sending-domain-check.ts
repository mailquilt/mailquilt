import type {
  DkimCheck,
  DmarcCheck,
  DnsHost,
  ReturnPathCheck,
  SendingDomainCheck,
  SpfCheck,
} from "@repo/domain";
import { DnsLookupFailed } from "@repo/domain";
import { DateTime, Effect } from "effect";
import { Dns } from "effect/net";

/** What a Sending Domain's DNS is checked for. */
export interface SendingDomainToCheck {
  readonly domain: string;
  readonly dkimSelectors: readonly [string, ...string[]];
  readonly returnPath: string | null;
}

// WARNING: DMARCbis looks up at most 8 names, so a long domain jumps from itself to its last 7 labels, bounding DNS lookup depth.
const MAX_DMARC_LABELS = 7;

// WARNING: RFC 7489 §6.6.1 / DMARCbis require exact case-sensitive `v=DMARC1` at the start without whitespace around `=`.
const DMARC_RECORD = /^v=DMARC1(?:\s*;|\s*$)/u;

// WARNING: RFC 6376 §3.6.1 requires `v=DKIM1` to be exact case-sensitive and the first tag when present.
const DKIM_VERSION_PREFIX = /^v=DKIM1(?:\s*;|\s*$)/u;

const SPF_RECORD = /^v=spf1(?:\s|$)/iu;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/u;

const WHITESPACE = /\s+/gu;

// WARNING: an MX record naming the root (RFC 7505's null MX) says the domain takes no mail, so it can't receive bounces.
const NULL_MX = ".";

const POLICIES = ["none", "quarantine", "reject"] as const;

export const DNS_FAILURES: Record<Dns.DnsErrorReason, string> = {
  BadName: "The name isn't one DNS can look up.",
  InvalidResponse: "The DNS server's answer couldn't be read.",
  NotFound: "The name has no records.",
  Refused: "The DNS server refused the lookup or couldn't be reached.",
  ServerFailure: "The DNS server failed to answer.",
  Temporary: "The DNS server failed to answer.",
  Timeout: "The DNS lookup timed out.",
  Unknown: "The DNS lookup failed.",
  Unsupported: "This deployment can't look up DNS records.",
};

const lookupFailed = (name: string) => (error: Dns.DnsError) =>
  error.reason === "NotFound"
    ? Effect.succeed([])
    : Effect.fail(
        new DnsLookupFailed({ detail: DNS_FAILURES[error.reason], name })
      );

const txtRecords = (name: string) =>
  Effect.gen(function* txtRecordsAt() {
    const dns = yield* Dns.Dns;

    return yield* dns.resolve(name, "TXT").pipe(
      Effect.map((records) => records.map((record) => record.chunks.join(""))),
      Effect.catchTag("DnsError", lookupFailed(name))
    );
  });

const hasMxRecords = (name: string) =>
  Effect.gen(function* mxRecordsAt() {
    const dns = yield* Dns.Dns;

    const exchanges = yield* dns.resolve(name, "MX").pipe(
      Effect.map((records) => records.map((record) => record.exchange)),
      Effect.catchTag("DnsError", lookupFailed(name))
    );

    return exchanges.some((exchange) => exchange !== NULL_MX);
  });

const tagPairsOf = (record: string) =>
  record.split(";").flatMap((part) => {
    const equals = part.indexOf("=");

    return equals === -1
      ? []
      : [
          [
            part.slice(0, equals).trim().toLowerCase(),
            part.slice(equals + 1).trim(),
          ] as const,
        ];
  });

const tagsOf = (record: string) => new Map(tagPairsOf(record));

// WARNING: RFC 6376 makes a DKIM record that repeats a tag invalid as a whole, so receivers discard it whichever value is a key.
const repeatsATag = (record: string) =>
  tagPairsOf(record).length !== tagsOf(record).size;

/**
 * Whether one DKIM selector's TXT records publish a key: `missing` with no
 * records, `revoked` when its only keys are empty, and `invalid` when none
 * of them is a DKIM key.
 */
export const dkimProblemOf = (records: readonly string[]) => {
  if (records.length === 0) {
    return "missing" as const;
  }

  const keys = records.flatMap((record) => {
    if (repeatsATag(record)) {
      return [];
    }

    const tags = tagsOf(record);
    const key = tags.get("p");
    const isDkim = !tags.has("v") || DKIM_VERSION_PREFIX.test(record);

    return key !== undefined && isDkim ? [key.replaceAll(WHITESPACE, "")] : [];
  });

  if (keys.some((key) => BASE64.test(key))) {
    return null;
  }

  return keys.includes("") ? ("revoked" as const) : ("invalid" as const);
};

const checkDkim = (domain: string, selector: string) =>
  Effect.gen(function* checkDkimSelector() {
    const name = `${selector}._domainkey.${domain}`;
    const problem = dkimProblemOf(yield* txtRecords(name));

    return {
      name,
      problem,
      selector,
      status: problem === null ? "pass" : "fail",
    } satisfies typeof DkimCheck.Type;
  });

/**
 * The names a domain's DMARC policy is looked for at, in order: its own,
 * then each parent's, short of the top-level domain (DMARCbis's tree walk).
 */
export const dmarcNamesFor = (domain: string) => {
  const labels = domain.split(".");
  const longest = Math.min(labels.length - 1, MAX_DMARC_LABELS);

  const parents = Array.from({ length: Math.max(longest - 1, 0) }, (_, index) =>
    labels.slice(-(longest - index)).join(".")
  );

  return [domain, ...parents].map((name) => `_dmarc.${name}`);
};

const policyOf = (value: string | undefined) => {
  const policy = value?.toLowerCase();

  return POLICIES.find((known) => known === policy);
};

/**
 * What the DMARC records found at `name` say for the domain: `ownDomain`
 * when they're the domain's own, else a parent's, whose subdomain policy
 * (`sp`) applies if it has one. Several records, no valid `p`, or an `sp`
 * that isn't valid, are `invalid`: receivers then apply no DMARC policy.
 */
export const dmarcCheckOf = (
  name: string,
  records: readonly string[],
  ownDomain: boolean
) => {
  const [record, ...others] = records;

  if (record === undefined || others.length > 0) {
    return {
      check: {
        name,
        policy: null,
        problem: record === undefined ? "missing" : "invalid",
        record: record === undefined ? null : records.join("\n"),
        status: "fail",
      } satisfies typeof DmarcCheck.Type,
      strictSpf: false,
    };
  }

  if (!DMARC_RECORD.test(record) || repeatsATag(record)) {
    return {
      check: {
        name,
        policy: null,
        problem: "invalid",
        record,
        status: "fail",
      } satisfies typeof DmarcCheck.Type,
      strictSpf: false,
    };
  }

  const tags = tagsOf(record);
  const domainPolicy = policyOf(tags.get("p"));

  const subdomainPolicy = tags.has("sp")
    ? policyOf(tags.get("sp"))
    : domainPolicy;

  const strictSpf = tags.get("aspf")?.toLowerCase() === "s";

  if (domainPolicy === undefined || subdomainPolicy === undefined) {
    return {
      check: {
        name,
        policy: null,
        problem: "invalid",
        record,
        status: "fail",
      } satisfies typeof DmarcCheck.Type,
      strictSpf,
    };
  }

  const policy = ownDomain ? domainPolicy : subdomainPolicy;

  return {
    check: {
      name,
      policy,
      problem: policy === "none" ? "policy-none" : null,
      record,
      status: policy === "none" ? "warn" : "pass",
    } satisfies typeof DmarcCheck.Type,
    strictSpf,
  };
};

const checkDmarc = (domain: string) =>
  Effect.gen(function* checkDmarcPolicy() {
    const names = dmarcNamesFor(domain);

    for (const [index, name] of names.entries()) {
      const records = (yield* txtRecords(name)).filter((record) =>
        DMARC_RECORD.test(record)
      );

      if (records.length > 0) {
        return dmarcCheckOf(name, records, index === 0);
      }
    }

    return dmarcCheckOf(names[0] ?? `_dmarc.${domain}`, [], true);
  });

/** How a name's TXT records publish SPF: `missing` with none, `several` with more than one. */
export const spfCheckOf = (name: string, records: readonly string[]) => {
  const spf = records.filter((record) => SPF_RECORD.test(record));
  const [record] = spf;

  if (record === undefined) {
    return {
      name,
      problem: "missing",
      record: null,
      status: "warn",
    } satisfies typeof SpfCheck.Type;
  }

  if (spf.length > 1) {
    return {
      name,
      problem: "several",
      record: spf.join("\n"),
      status: "warn",
    } satisfies typeof SpfCheck.Type;
  }

  return {
    name,
    problem: null,
    record,
    status: "pass",
  } satisfies typeof SpfCheck.Type;
};

/**
 * Whether bounces sent to `returnPath` count toward DMARC for `domain`: it's
 * the domain or under it, or only the domain itself when DMARC asks for
 * strict SPF alignment.
 */
export const returnPathAligned = (
  returnPath: string,
  domain: string,
  strictSpf: boolean
) => {
  const normalizedReturnPath = returnPath.toLowerCase();
  const normalizedDomain = domain.toLowerCase();

  return (
    normalizedReturnPath === normalizedDomain ||
    (!strictSpf && normalizedReturnPath.endsWith(`.${normalizedDomain}`))
  );
};

const returnPathCheckOf = (
  domain: SendingDomainToCheck,
  strictSpf: boolean,
  hasMx: boolean
) => {
  if (domain.returnPath === null) {
    return null;
  }

  const aligned = returnPathAligned(
    domain.returnPath,
    domain.domain,
    strictSpf
  );

  return {
    aligned,
    hasMx,
    name: domain.returnPath,
    status: aligned && hasMx ? "pass" : "warn",
  } satisfies typeof ReturnPathCheck.Type;
};

const MAX_NS_WALK_LABELS = 5;

const TRAILING_DOT = /\.$/u;

const NS_HOST_PATTERNS: readonly {
  readonly host: DnsHost;
  readonly pattern: RegExp;
}[] = [
  { host: "cloudflare", pattern: /\.ns\.cloudflare\.com$/u },
  { host: "route53", pattern: /\.awsdns-\d+\.[a-z]+$/u },
  { host: "godaddy", pattern: /\.domaincontrol\.com$/u },
  {
    host: "namecheap",
    pattern: /\.(?:registrar-servers|namecheaphosting)\.com$/u,
  },
  { host: "porkbun", pattern: /\.porkbun\.com$/u },
  { host: "vercel", pattern: /\.vercel-dns\.com$/u },
  { host: "digitalocean", pattern: /\.digitalocean\.com$/u },
  { host: "hetzner", pattern: /\.hetzner\.(?:com|de)$/u },
];

/** Classifies a Sending Domain's DNS host from its authoritative `NS` host names. */
export const classifyDnsHost = (nameservers: readonly string[]) => {
  for (const raw of nameservers) {
    const normalized = raw.trim().toLowerCase().replace(TRAILING_DOT, "");

    for (const entry of NS_HOST_PATTERNS) {
      if (entry.pattern.test(normalized)) {
        return entry.host;
      }
    }
  }

  return "unknown" as const;
};

const nsCandidateNames = (domain: string) => {
  const labels = domain.split(".");
  const maxSteps = Math.min(Math.max(labels.length - 1, 1), MAX_NS_WALK_LABELS);

  return Array.from({ length: maxSteps }, (_, offset) =>
    labels.slice(offset).join(".")
  );
};

/** Detects a domain's authoritative DNS host and zone apex by walking parent `NS` records. */
export const detectDnsHost = (domain: string) =>
  Effect.gen(function* detectHost() {
    const dns = yield* Dns.Dns;

    for (const candidate of nsCandidateNames(domain)) {
      const records = yield* dns
        .resolve(candidate, "NS")
        .pipe(Effect.orElseSucceed(() => []));

      if (records.length > 0) {
        return {
          dnsHost: classifyDnsHost(records.map((record) => record.host)),
          dnsZoneApex: candidate.toLowerCase(),
        };
      }
    }

    return {
      dnsHost: "unknown" as const,
      dnsZoneApex: null,
    };
  });

const sendingDomainStatusOf = (
  check: Omit<
    typeof SendingDomainCheck.Type,
    "checkedAt" | "dnsHost" | "dnsZoneApex" | "status"
  >
) => {
  if (
    check.dkim.some((selector) => selector.status === "fail") ||
    check.dmarc.status === "fail"
  ) {
    return "blocked" as const;
  }

  return check.dmarc.status === "warn" ||
    check.spf.status === "warn" ||
    check.returnPath?.status === "warn"
    ? ("warning" as const)
    : ("ready" as const);
};

const resolveStandbyKey = (check: typeof DkimCheck.Type) =>
  check.problem === "revoked"
    ? ({
        ...check,
        problem: null,
        status: "pass",
      } satisfies typeof DkimCheck.Type)
    : check;

const acceptStandbyRotationKeys = (
  checks: readonly [typeof DkimCheck.Type, ...(typeof DkimCheck.Type)[]]
) => {
  if (!checks.some((check) => check.status === "pass")) {
    return checks;
  }

  // WARNING: providers such as Amazon SES Easy DKIM publish multiple rotation CNAMEs where only the active slot carries a public key and standby slots intentionally resolve to an empty `p=`.
  const [first, ...rest] = checks;

  return [resolveStandbyKey(first), ...rest.map(resolveStandbyKey)] as const;
};

/** Options for `checkSendingDomainDns`. */
export interface CheckSendingDomainDnsOptions {
  readonly existingHost?:
    | {
        readonly dnsHost: DnsHost;
        readonly dnsZoneApex: string | null;
      }
    | undefined;
  readonly skipDnsHostDetection?: boolean | undefined;
}

/**
 * Checks a Sending Domain's DNS now: each DKIM selector's key, DMARC's
 * policy, SPF on the return path or else the domain, and the return path's
 * alignment and MX records. A name with no records is a result; a lookup
 * that fails, such as a timeout, fails the whole check.
 */
export const checkSendingDomainDns = (
  domain: SendingDomainToCheck,
  options?: CheckSendingDomainDnsOptions
) =>
  Effect.gen(function* checkDns() {
    const [firstSelector, ...otherSelectors] = domain.dkimSelectors;
    const spfName = domain.returnPath ?? domain.domain;

    const resolveHostDetection = options?.skipDnsHostDetection
      ? Effect.succeed(
          options.existingHost ?? {
            dnsHost: "unknown" as const,
            dnsZoneApex: null,
          }
        )
      : detectDnsHost(domain.domain);

    // WARNING: lookups run one at a time, as some networks drop DNS queries sent at once over UDP and each lost one waits out its timeout.
    const { dkim, dmarc, hostDetection, spf, hasMx } = yield* Effect.all({
      dkim: Effect.all([
        checkDkim(domain.domain, firstSelector),
        ...otherSelectors.map((selector) => checkDkim(domain.domain, selector)),
      ]),
      dmarc: checkDmarc(domain.domain),
      hasMx:
        domain.returnPath === null
          ? Effect.succeed(false)
          : hasMxRecords(domain.returnPath),
      hostDetection: resolveHostDetection,
      spf: txtRecords(spfName).pipe(
        Effect.map((records) => spfCheckOf(spfName, records))
      ),
    });

    const results = {
      dkim: acceptStandbyRotationKeys(dkim),
      dmarc: dmarc.check,
      returnPath: returnPathCheckOf(domain, dmarc.strictSpf, hasMx),
      spf,
    };

    return {
      ...results,
      checkedAt: yield* DateTime.now,
      dnsHost: hostDetection.dnsHost,
      dnsZoneApex: hostDetection.dnsZoneApex,
      status: sendingDomainStatusOf(results),
    } satisfies typeof SendingDomainCheck.Type;
  });
