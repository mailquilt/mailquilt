const MAX_LABEL_LENGTH = 63;

const MAX_DISPLAY_NAME_LENGTH = 64;

const FALLBACK_DOMAIN = "mailquilt.invalid";

const NON_LABEL_CHARS = /[^a-z0-9-]+/gu;

const NON_DOMAIN_CHARS = /[^a-z0-9.-]+/gu;

const MULTI_DOTS = /\.{2,}/gu;

const MULTI_SPACES = /\s+/gu;

const FORBIDDEN_PHRASE_CHARS = new Set([
  '"',
  "\\",
  "<",
  ">",
  "(",
  ")",
  ";",
  ":",
]);

const trimEdgeChars = (value: string, edgeChars: ReadonlySet<string>) => {
  let start = 0;
  let end = value.length;

  while (start < end && edgeChars.has(value[start] ?? "")) {
    start += 1;
  }

  while (end > start && edgeChars.has(value[end - 1] ?? "")) {
    end -= 1;
  }

  return value.slice(start, end);
};

const HYPHEN_EDGE = new Set(["-"]);

const DOMAIN_EDGE = new Set([".", "-"]);

const sanitizeLabel = (value: string | null | undefined, fallback: string) => {
  const cleaned = trimEdgeChars(
    trimEdgeChars(
      (value ?? "")
        .trim()
        .toLowerCase()
        .replaceAll("_", "-")
        .replaceAll(NON_LABEL_CHARS, "-"),
      HYPHEN_EDGE
    ).slice(0, MAX_LABEL_LENGTH),
    HYPHEN_EDGE
  );

  return cleaned === "" ? fallback : cleaned;
};

const sanitizeDomain = (fromEmail: string) => {
  const trimmed = fromEmail.trim().toLowerCase();
  const atIndex = trimmed.lastIndexOf("@");
  const raw = atIndex === -1 ? trimmed : trimmed.slice(atIndex + 1);

  const cleaned = trimEdgeChars(
    raw.replaceAll(NON_DOMAIN_CHARS, "").replaceAll(MULTI_DOTS, "."),
    DOMAIN_EDGE
  );

  return cleaned === "" ? FALLBACK_DOMAIN : cleaned;
};

const sanitizeDisplayName = (value: string | null | undefined) => {
  if (value === null || value === undefined) {
    return "";
  }

  let out = "";

  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;

    if (code >= 0x20 && code <= 0x7e && !FORBIDDEN_PHRASE_CHARS.has(ch)) {
      out += ch;
    } else if (code < 0x20 || code === 0x7f) {
      out += " ";
    }
  }

  return out
    .replaceAll(MULTI_SPACES, " ")
    .trim()
    .slice(0, MAX_DISPLAY_NAME_LENGTH)
    .trim();
};

/**
 * Formats a deterministic RFC 2919 `List-Id` header value for marketing sends
 * (Campaigns and Automation Send Steps), scoped to the primary List, Segment,
 * or Automation ID, Organization ID, and From domain. Strictly printable ASCII
 * and header-safe; never emit on Transactional Messages.
 */
export const formatMarketingListId = (input: {
  readonly displayName?: string | null | undefined;
  readonly fromEmail: string;
  readonly organizationId: string;
  readonly scopeId?: string | null | undefined;
}) => {
  const scopeLabel = sanitizeLabel(input.scopeId, "marketing");
  const orgLabel = sanitizeLabel(input.organizationId, "org");
  const domain = sanitizeDomain(input.fromEmail);
  const identifier = `<${scopeLabel}.${orgLabel}.${domain}>`;
  const phrase = sanitizeDisplayName(input.displayName);

  return phrase === "" ? identifier : `"${phrase}" ${identifier}`;
};

const normalizedEmailAndDomain = (email: string) => {
  const normalized = email.trim().toLowerCase();
  const atIndex = normalized.lastIndexOf("@");

  if (atIndex === -1) {
    return null;
  }

  const domain = normalized.slice(atIndex + 1).replace(/\.$/u, "");

  if (domain === "") {
    return null;
  }

  return { domain, email: normalized };
};

/**
 * Detects when a Campaign (or Campaign default connection) and the
 * Organization's Transactional default share the same sending domain or exact
 * `From:` address. Separate subdomains (e.g., `mail.example.com` vs
 * `example.com` or `tx.example.com`) return `null`.
 */
export const checkMarketingTransactionalDomainOverlap = (input: {
  readonly campaignFromEmail: string;
  readonly transactionalFromEmail: string;
}) => {
  const campaign = normalizedEmailAndDomain(input.campaignFromEmail);
  const transactional = normalizedEmailAndDomain(input.transactionalFromEmail);

  if (campaign === null || transactional === null) {
    return null;
  }

  if (campaign.email === transactional.email) {
    return {
      domain: campaign.domain,
      email: campaign.email,
      kind: "same-address" as const,
    };
  }

  if (campaign.domain === transactional.domain) {
    return {
      domain: campaign.domain,
      email: campaign.email,
      kind: "same-domain" as const,
    };
  }

  return null;
};
