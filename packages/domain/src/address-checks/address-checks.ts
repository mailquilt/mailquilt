import { Schema } from "effect";

const AddressCheckActionSchema = Schema.Literals(["block", "flag", "off"]);

export type AddressCheckAction = typeof AddressCheckActionSchema.Type;

/**
 * Per-Organization policy for Mailquilt's built-in address hygiene checks.
 * Syntax is always enforced; recipient SMTP servers on port 25 are never probed.
 */
export const AddressCheckSettingsSchema = Schema.Struct({
  /** Check whether the domain publishes MX (or A/AAAA fallback) records. */
  mx: AddressCheckActionSchema,
  /** Check public signup form submissions against the bundled disposable-domain list. */
  disposableSignup: AddressCheckActionSchema,
  /** Check Contact CSV imports and API writes against the bundled disposable-domain list. */
  disposableImport: AddressCheckActionSchema,
  /** Detect shared role-based inboxes (info@, sales@, support@, etc.). */
  role: AddressCheckActionSchema,
}).annotate({ identifier: "AddressCheckSettings" });

export type AddressCheckSettings = typeof AddressCheckSettingsSchema.Type;

/** Default built-in address check policy for new and existing Organizations. */
export const DEFAULT_ADDRESS_CHECK_SETTINGS = {
  disposableImport: "flag",
  disposableSignup: "block",
  mx: "block",
  role: "flag",
} as const satisfies AddressCheckSettings;

const ADDRESS_FLAGS = [
  "disposable",
  "no_mx",
  "role",
  "vendor-invalid",
  "vendor-catch-all",
  "vendor-unknown",
] as const;

export const AddressFlagSchema = Schema.Literals(ADDRESS_FLAGS);

export type AddressFlag = typeof AddressFlagSchema.Type;

/** Normalized flags written by third-party address verification integrations. */
export const VENDOR_ADDRESS_FLAGS = [
  "vendor-invalid",
  "vendor-catch-all",
  "vendor-unknown",
] as const satisfies readonly AddressFlag[];

/** Normalized verdict stored in `contacts.address_verification_status`. */
export const AddressVerificationStatusSchema = Schema.Literals([
  "valid",
  "invalid",
  "catch-all",
  "unknown",
]);

export type AddressVerificationStatus =
  typeof AddressVerificationStatusSchema.Type;

const TRAILING_DOT = /\.$/u;

/** Splits an email address on its last `@` into local part and normalized domain. */
export const splitEmailAddress = (email: string) => {
  const trimmed = email.trim();
  const at = trimmed.lastIndexOf("@");

  if (at <= 0 || at === trimmed.length - 1) {
    return null;
  }

  const local = trimmed.slice(0, at);

  const domain = trimmed
    .slice(at + 1)
    .toLowerCase()
    .replace(TRAILING_DOT, "");

  if (domain.length === 0 || domain.includes("@")) {
    return null;
  }

  return { domain, local };
};

const ROLE_ADDRESS_PREFIXES: ReadonlySet<string> = new Set([
  "abuse",
  "accounting",
  "accounts",
  "admin",
  "administrator",
  "all",
  "billing",
  "careers",
  "compliance",
  "contact",
  "customerservice",
  "dev",
  "devops",
  "dns",
  "do-not-reply",
  "donotreply",
  "editors",
  "enquiries",
  "enquiry",
  "everyone",
  "feedback",
  "finance",
  "founder",
  "founders",
  "ftp",
  "general",
  "hello",
  "help",
  "helpdesk",
  "hostmaster",
  "hr",
  "info",
  "information",
  "inquiries",
  "inquiry",
  "investors",
  "it",
  "jobs",
  "legal",
  "list",
  "listserv",
  "mail",
  "mailer-daemon",
  "marketing",
  "media",
  "news",
  "newsletter",
  "no-reply",
  "nobody",
  "noc",
  "noreply",
  "notifications",
  "office",
  "ops",
  "order",
  "orders",
  "payroll",
  "postmaster",
  "pr",
  "press",
  "privacy",
  "purchasing",
  "recruiting",
  "recruitment",
  "registrar",
  "returns",
  "root",
  "sales",
  "security",
  "service",
  "services",
  "shipping",
  "shop",
  "social",
  "spam",
  "staff",
  "store",
  "subscribe",
  "support",
  "sysadmin",
  "team",
  "tech",
  "unsubscribe",
  "usenet",
  "uucp",
  "webmaster",
  "welcome",
  "www",
]);

/** Returns `true` when the email's local part (before any `+tag`) is a role inbox. */
export const isRoleAddress = (email: string) => {
  const parts = splitEmailAddress(email);

  if (parts === null) {
    return false;
  }

  const plus = parts.local.indexOf("+");

  const baseLocal = (
    plus === -1 ? parts.local : parts.local.slice(0, plus)
  ).toLowerCase();

  return ROLE_ADDRESS_PREFIXES.has(baseLocal);
};

/** Deterministic mapping of common consumer email domain typos to their target domain. */
export const COMMON_DOMAIN_TYPOS = {
  "aol.cm": "aol.com",
  "aol.cmo": "aol.com",
  "aol.co": "aol.com",
  "aol.con": "aol.com",
  "aol.om": "aol.com",
  "comcast.cm": "comcast.net",
  "comcast.con": "comcast.net",
  "comcast.nte": "comcast.net",
  "fastmial.com": "fastmail.com",
  "gamil.com": "gmail.com",
  "gimail.com": "gmail.com",
  "gmail.cm": "gmail.com",
  "gmail.cmo": "gmail.com",
  "gmail.co": "gmail.com",
  "gmail.comm": "gmail.com",
  "gmail.con": "gmail.com",
  "gmail.coom": "gmail.com",
  "gmail.ocm": "gmail.com",
  "gmail.om": "gmail.com",
  "gmail.vom": "gmail.com",
  "gmail.xom": "gmail.com",
  "gmaill.com": "gmail.com",
  "gmai.com": "gmail.com",
  "gmal.com": "gmail.com",
  "gmial.com": "gmail.com",
  "gmil.com": "gmail.com",
  "gmsil.com": "gmail.com",
  "gnail.com": "gmail.com",
  "googlemial.com": "googlemail.com",
  "gmx.con": "gmx.com",
  "hey.con": "hey.com",
  "homail.com": "hotmail.com",
  "hotamil.com": "hotmail.com",
  "hotmai.com": "hotmail.com",
  "hotmail.cm": "hotmail.com",
  "hotmail.cmo": "hotmail.com",
  "hotmail.co": "hotmail.com",
  "hotmail.comm": "hotmail.com",
  "hotmail.con": "hotmail.com",
  "hotmail.ocm": "hotmail.com",
  "hotmail.om": "hotmail.com",
  "hotmaill.com": "hotmail.com",
  "hotmal.com": "hotmail.com",
  "hotmial.com": "hotmail.com",
  "hotmil.com": "hotmail.com",
  "htomail.com": "hotmail.com",
  "iclod.com": "icloud.com",
  "icloud.cm": "icloud.com",
  "icloud.cmo": "icloud.com",
  "icloud.co": "icloud.com",
  "icloud.comm": "icloud.com",
  "icloud.con": "icloud.com",
  "icloud.ocm": "icloud.com",
  "icloud.om": "icloud.com",
  "iclould.com": "icloud.com",
  "icluod.com": "icloud.com",
  "icoud.com": "icloud.com",
  "live.cm": "live.com",
  "live.cmo": "live.com",
  "live.con": "live.com",
  "live.om": "live.com",
  "me.con": "me.com",
  "msn.con": "msn.com",
  "outllok.com": "outlook.com",
  "outlok.com": "outlook.com",
  "outlook.cm": "outlook.com",
  "outlook.cmo": "outlook.com",
  "outlook.co": "outlook.com",
  "outlook.comm": "outlook.com",
  "outlook.con": "outlook.com",
  "outlook.ocm": "outlook.com",
  "outlook.om": "outlook.com",
  "outloook.com": "outlook.com",
  "outluk.com": "outlook.com",
  "outook.com": "outlook.com",
  "protomail.com": "protonmail.com",
  "protonmail.cm": "protonmail.com",
  "protonmail.con": "protonmail.com",
  "protonmal.com": "protonmail.com",
  "protonmial.com": "protonmail.com",
  "yahho.com": "yahoo.com",
  "yaho.com": "yahoo.com",
  "yahoo.cm": "yahoo.com",
  "yahoo.cmo": "yahoo.com",
  "yahoo.co": "yahoo.com",
  "yahoo.comm": "yahoo.com",
  "yahoo.con": "yahoo.com",
  "yahoo.ocm": "yahoo.com",
  "yahoo.om": "yahoo.com",
  "yahooo.com": "yahoo.com",
  "yahpoo.com": "yahoo.com",
  "yaoo.com": "yahoo.com",
  "yhoo.com": "yahoo.com",
  "ymail.con": "ymail.com",
  "zoho.con": "zoho.com",
} as const satisfies Record<string, string>;

const COMMON_DOMAIN_TYPO_MAP: ReadonlyMap<string, string> = new Map(
  Object.entries(COMMON_DOMAIN_TYPOS)
);

const KNOWN_VALID_DOMAINS: ReadonlySet<string> = new Set([
  "126.com",
  "163.com",
  "aol.com",
  "att.net",
  "bellsouth.net",
  "btinternet.com",
  "charter.net",
  "comcast.net",
  "cox.net",
  "earthlink.net",
  "example.com",
  "example.net",
  "example.org",
  "fastmail.com",
  "fastmail.fm",
  "free.fr",
  "gmail.com",
  "gmx.com",
  "gmx.de",
  "gmx.net",
  "googlemail.com",
  "hey.com",
  "hotmail.co.uk",
  "hotmail.com",
  "hotmail.de",
  "hotmail.fr",
  "icloud.com",
  "live.co.uk",
  "live.com",
  "mac.com",
  "mail.com",
  "mail.ru",
  "me.com",
  "msn.com",
  "orange.fr",
  "outlook.co.uk",
  "outlook.com",
  "outlook.de",
  "outlook.fr",
  "pm.me",
  "proton.me",
  "protonmail.com",
  "qq.com",
  "rediffmail.com",
  "sbcglobal.net",
  "shaw.ca",
  "sky.com",
  "tuta.io",
  "tutanota.com",
  "verizon.net",
  "wanadoo.fr",
  "web.de",
  "yahoo.co.jp",
  "yahoo.co.uk",
  "yahoo.com",
  "yahoo.de",
  "yahoo.fr",
  "yandex.com",
  "yandex.ru",
  "ymail.com",
  "zoho.com",
]);

const FUZZY_CONSUMER_DOMAINS = [
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "hotmail.com",
  "outlook.com",
  "icloud.com",
  "protonmail.com",
  "fastmail.com",
  "comcast.net",
  "verizon.net",
] as const;

const MIN_FUZZY_LABEL_LENGTH = 5;

const isDamerauDistanceOne = (left: string, right: string) => {
  const lengthDiff = left.length - right.length;

  if (Math.abs(lengthDiff) > 1) {
    return false;
  }

  if (lengthDiff === 0) {
    let firstDiff = -1;
    let secondDiff = -1;

    for (let index = 0; index < left.length; index += 1) {
      if (left[index] !== right[index]) {
        if (firstDiff === -1) {
          firstDiff = index;
        } else if (secondDiff === -1) {
          secondDiff = index;
        } else {
          return false;
        }
      }
    }

    if (firstDiff === -1) {
      return false;
    }

    if (secondDiff === -1) {
      return true;
    }

    return (
      secondDiff === firstDiff + 1 &&
      left[firstDiff] === right[secondDiff] &&
      left[secondDiff] === right[firstDiff]
    );
  }

  const shorter = lengthDiff < 0 ? left : right;
  const longer = lengthDiff < 0 ? right : left;

  let shortIndex = 0;
  let longIndex = 0;
  let edits = 0;

  while (shortIndex < shorter.length && longIndex < longer.length) {
    if (shorter[shortIndex] === longer[longIndex]) {
      shortIndex += 1;
    } else {
      edits += 1;

      if (edits > 1) {
        return false;
      }
    }

    longIndex += 1;
  }

  return true;
};

/** Confirmable email typo suggestion returned for public signup forms. */
export interface EmailTypoSuggestion {
  readonly original: string;
  readonly suggested: string;
  readonly suggestedDomain: string;
}

/**
 * Pure deterministic typo detector for common consumer email domains.
 * Never rewrites silently; callers present a confirmable suggestion to the user.
 */
export const suggestEmailTypo = (email: string) => {
  const parts = splitEmailAddress(email);

  if (parts === null || !parts.domain.includes(".")) {
    return null;
  }

  const { domain, local } = parts;

  if (KNOWN_VALID_DOMAINS.has(domain)) {
    return null;
  }

  const exact = COMMON_DOMAIN_TYPO_MAP.get(domain);

  if (exact !== undefined) {
    return {
      original: `${local}@${domain}`,
      suggested: `${local}@${exact}`,
      suggestedDomain: exact,
    } satisfies EmailTypoSuggestion;
  }

  const dot = domain.indexOf(".");
  const firstLabel = dot === -1 ? domain : domain.slice(0, dot);

  if (firstLabel.length < MIN_FUZZY_LABEL_LENGTH) {
    return null;
  }

  for (const candidate of FUZZY_CONSUMER_DOMAINS) {
    if (isDamerauDistanceOne(domain, candidate)) {
      return {
        original: `${local}@${domain}`,
        suggested: `${local}@${candidate}`,
        suggestedDomain: candidate,
      } satisfies EmailTypoSuggestion;
    }
  }

  return null;
};

const API_BLOCKED_DETAIL: Record<AddressFlag, string> = {
  disposable:
    "Throwaway email domains aren’t allowed by this organization’s address check rules.",
  no_mx:
    "This email domain can’t receive mail (no MX or address records found).",
  role: "Role-based email addresses aren’t allowed by this organization’s address check rules.",
  "vendor-catch-all":
    "This email domain was reported as catch-all by address verification.",
  "vendor-invalid":
    "This email address was reported as invalid by address verification.",
  "vendor-unknown": "This email address couldn’t be verified.",
};

const IMPORT_SKIPPED_REASON: Record<AddressFlag, string> = {
  disposable: "Blocked throwaway email domain.",
  no_mx: "Domain has no MX or address records.",
  role: "Blocked role-based email address.",
  "vendor-catch-all": "Blocked catch-all domain (address verification).",
  "vendor-invalid": "Blocked invalid address (address verification).",
  "vendor-unknown": "Blocked unverifiable address (address verification).",
};

const SIGNUP_BLOCKED_MESSAGE: Record<AddressFlag, string> = {
  disposable: "Please use a non-disposable email address.",
  no_mx:
    "That email domain doesn’t appear to accept mail. Check for typos and try again.",
  role: "Please use a personal email address instead of a role address.",
  "vendor-catch-all": "Please enter a valid personal email address.",
  "vendor-invalid":
    "That email address doesn’t appear to be valid. Check for typos and try again.",
  "vendor-unknown":
    "That email address couldn’t be verified. Check for typos and try again.",
};

/** User-facing detail for a `422 AddressBlocked` API error. */
export const addressBlockedDetail = (reason: AddressFlag) =>
  API_BLOCKED_DETAIL[reason];

/** Explicit reason stored in `contact_import_skipped_rows` for a blocked import row. */
export const addressBlockedImportReason = (reason: AddressFlag) =>
  IMPORT_SKIPPED_REASON[reason];

/** Inline error message shown on a public signup form when an address is blocked. */
export const addressBlockedSignupMessage = (reason: AddressFlag) =>
  SIGNUP_BLOCKED_MESSAGE[reason];
