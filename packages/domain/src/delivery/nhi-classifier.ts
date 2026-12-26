import { DateTime, Schema } from "effect";

/** Per-event Non-Human Interaction (NHI) click classification schema (ADR 0034). */
export const ClickClassificationSchema = Schema.Literals([
  "human",
  "review",
  "bot",
]);

/** Per-event Non-Human Interaction (NHI) click classification (ADR 0034). */
export type ClickClassification = typeof ClickClassificationSchema.Type;

/** Structured risk signal codes emitted by `classifyClickEvent` (ADR 0034). */
export const ClickBotReasonSchema = Schema.Literals([
  "pre_delivery_click",
  "ultra_fast_click",
  "fast_click",
  "rapid_link_burst",
  "sequential_dom_burst",
  "prefetch_header",
  "scanner_user_agent",
  "canary_link_hit",
  "canary_burst_correlated",
  "gateway_asn",
  "ja4_automation",
]);

/** Structured risk signal codes emitted by `classifyClickEvent` (ADR 0034). */
export type ClickBotReason = typeof ClickBotReasonSchema.Type;

const BOT_SCORE_THRESHOLD = 60;
const REVIEW_SCORE_THRESHOLD = 30;
const MAX_BOT_SCORE = 100;

/** Short evaluation window (ms) used to detect multi-link scanner bursts. */
export const CLICK_BURST_WINDOW_MS = 10_000;

/** Minimum distinct links clicked within `CLICK_BURST_WINDOW_MS` to flag a burst. */
export const CLICK_BURST_MIN_DISTINCT_LINKS = 3;

const ULTRA_FAST_CLICK_WINDOW_MS = 3000;
const FAST_CLICK_WINDOW_MS = 5000;

const WEIGHT_PRE_DELIVERY = 60;
const WEIGHT_ULTRA_FAST = 35;
const WEIGHT_FAST = 15;
const WEIGHT_RAPID_LINK_BURST = 60;
const WEIGHT_SEQUENTIAL_DOM_BURST = 20;
const WEIGHT_PREFETCH_HEADER = 65;
const WEIGHT_SCANNER_USER_AGENT = 65;
const WEIGHT_CANARY_LINK_HIT = 75;
const WEIGHT_CANARY_BURST_CORRELATED = 50;
const WEIGHT_GATEWAY_ASN = 25;
const WEIGHT_JA4_AUTOMATION = 35;

const PREFETCH_TOKENS = ["prefetch", "prerender", "preview"] as const;

const SCANNER_USER_AGENT_TOKENS = [
  "barracuda",
  "mimecast",
  "proofpoint",
  "urldefense",
  "safelinks",
  "ms-office",
  "microsoft office",
  "symantec",
  "ironport",
  "trendmicro",
  "fortimail",
  "sophos",
  "checkpoint",
  "fireeye",
  "forcepoint",
  "mailscanner",
  "linkscanner",
  "urlscan",
  "spamassassin",
  "messagelabs",
  "headlesschrome",
  "phantomjs",
  "playwright",
  "puppeteer",
  "selenium",
  "webdriver",
  "cypress/",
  "curl/",
  "wget/",
  "python-requests",
  "python-urllib",
  "python-httpx",
  "aiohttp/",
  "go-http-client",
  "java/",
  "apache-httpclient",
  "okhttp/",
  "libwww-perl",
  "scrapy/",
  "httpie/",
  "guzzlehttp",
  "powershell/",
  "gptbot",
  "oai-searchbot",
  "chatgpt-user",
  "claudebot",
  "claude-web",
  "anthropic-ai",
  "bytespider",
  "perplexitybot",
  "ccbot",
  "cohere-ai",
  "diffbot",
  "meta-externalagent",
  "amazonbot",
  "applebot",
  "googlebot",
  "bingbot",
  "duckduckbot",
  "yandexbot",
  "baiduspider",
  "yahoo! slurp",
  "facebookexternalhit",
  "slackbot-linkexpanding",
  "twitterbot",
  "discordbot",
  "linkedinbot",
  "telegrambot",
  "whatsapp/",
  "skypeuripreview",
  "google-safety",
] as const;

const KNOWN_GATEWAY_ASNS = new Set<number>([
  109, 5459, 8068, 8075, 11_729, 14_061, 14_153, 14_618, 14_745, 15_169, 16_276,
  16_509, 22_616, 24_940, 26_101, 26_211, 26_378, 36_007, 36_692, 41_517,
  52_100, 63_278, 199_562, 395_089, 395_909, 396_507, 396_982,
]);

const JA4_FORMAT =
  /^[tq][0-9]{2}[di][0-9]{4}[a-z0-9]{2}_[0-9a-f]{12}_[0-9a-f]{12}$/iu;

const ASN_FORMAT = /^(?:as)?(?<num>[0-9]{1,10})$/iu;

/** Normalized non-PII HTTP headers inspected by the NHI click classifier. */
export interface ClickRequestSignals {
  readonly asn?: string | null | undefined;
  readonly ja4?: string | null | undefined;
  readonly purpose?: string | null | undefined;
  readonly secPurpose?: string | null | undefined;
  readonly userAgent?: string | null | undefined;
  readonly xMoz?: string | null | undefined;
  readonly xPurpose?: string | null | undefined;
}

/** Input passed to `classifyClickEvent` for one click event. */
export interface ClassifyClickInput {
  readonly canaryCorrelated?: boolean | undefined;
  readonly clickedAt: DateTime.Utc;
  readonly isCanaryLink?: boolean | undefined;
  readonly recentDistinctLinkCount?: number | undefined;
  readonly sentAt: DateTime.Utc | null;
  readonly sequentialDomOrder?: boolean | undefined;
  readonly signals?: ClickRequestSignals | undefined;
}

interface ClickClassificationResult {
  readonly botReasons: readonly ClickBotReason[];
  readonly botScore: number;
  readonly classification: ClickClassification;
}

const hasPrefetchHeaderValue = (value: string | null | undefined) => {
  if (value === null || value === undefined) {
    return false;
  }

  const normalized = value.trim().toLowerCase();

  if (normalized.length === 0) {
    return false;
  }

  for (const token of PREFETCH_TOKENS) {
    if (normalized.includes(token)) {
      return true;
    }
  }

  return false;
};

const hasPrefetchSignal = (signals: ClickRequestSignals | undefined) =>
  hasPrefetchHeaderValue(signals?.purpose) ||
  hasPrefetchHeaderValue(signals?.secPurpose) ||
  hasPrefetchHeaderValue(signals?.xPurpose) ||
  hasPrefetchHeaderValue(signals?.xMoz);

/** Whether `userAgent` matches a known email security scanner, scripted HTTP client, headless browser, or AI crawler. */
export const isScannerUserAgent = (userAgent: string | null | undefined) => {
  if (userAgent === null || userAgent === undefined) {
    return false;
  }

  const normalized = userAgent.trim().toLowerCase();

  if (normalized.length === 0) {
    return false;
  }

  for (const token of SCANNER_USER_AGENT_TOKENS) {
    if (normalized.includes(token)) {
      return true;
    }
  }

  return false;
};

/** Parses a passive proxy `X-Mailquilt-Asn` header value (e.g. `AS8075` or `8075`) into a positive integer ASN. */
export const parseAsnHeader = (value: string | null | undefined) => {
  if (value === null || value === undefined) {
    return null;
  }

  const match = ASN_FORMAT.exec(value.trim());

  if (match?.groups?.num === undefined) {
    return null;
  }

  const parsed = Math.trunc(Number(match.groups.num));

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
};

/** Whether a passive `X-Mailquilt-Ja4` TLS fingerprint indicates a non-browser / scripted client (missing SNI, missing ALPN, or legacy TLS 1.0/1.1). */
export const isAutomationJa4 = (value: string | null | undefined) => {
  if (value === null || value === undefined) {
    return false;
  }

  const trimmed = value.trim().toLowerCase();

  if (!JA4_FORMAT.test(trimmed)) {
    return false;
  }

  const tlsVersion = trimmed.slice(1, 3);
  const sniIndicator = trimmed.charAt(3);
  const alpn = trimmed.slice(8, 10);

  return (
    sniIndicator === "i" ||
    alpn === "00" ||
    tlsVersion === "10" ||
    tlsVersion === "11"
  );
};

/**
 * Classifies one click tracking event using deterministic, additive NHI risk
 * signals (ADR 0034). Each click is evaluated independently so a corporate
 * security gateway pre-scanning an email never suppresses a subsequent human
 * click by the same recipient on the same message.
 */
export const classifyClickEvent = (input: ClassifyClickInput) => {
  const reasons: ClickBotReason[] = [];
  let score = 0;

  if (input.isCanaryLink === true) {
    reasons.push("canary_link_hit");
    score += WEIGHT_CANARY_LINK_HIT;
  } else if (input.canaryCorrelated === true) {
    reasons.push("canary_burst_correlated");
    score += WEIGHT_CANARY_BURST_CORRELATED;
  }

  if (input.sentAt !== null) {
    const deltaMs =
      DateTime.toEpochMillis(input.clickedAt) -
      DateTime.toEpochMillis(input.sentAt);

    if (deltaMs < 0) {
      reasons.push("pre_delivery_click");
      score += WEIGHT_PRE_DELIVERY;
    } else if (deltaMs < ULTRA_FAST_CLICK_WINDOW_MS) {
      reasons.push("ultra_fast_click");
      score += WEIGHT_ULTRA_FAST;
    } else if (deltaMs < FAST_CLICK_WINDOW_MS) {
      reasons.push("fast_click");
      score += WEIGHT_FAST;
    }
  }

  const distinctLinks = input.recentDistinctLinkCount ?? 1;

  if (distinctLinks >= CLICK_BURST_MIN_DISTINCT_LINKS) {
    reasons.push("rapid_link_burst");
    score += WEIGHT_RAPID_LINK_BURST;

    if (input.sequentialDomOrder === true) {
      reasons.push("sequential_dom_burst");
      score += WEIGHT_SEQUENTIAL_DOM_BURST;
    }
  }

  if (hasPrefetchSignal(input.signals)) {
    reasons.push("prefetch_header");
    score += WEIGHT_PREFETCH_HEADER;
  }

  if (isScannerUserAgent(input.signals?.userAgent)) {
    reasons.push("scanner_user_agent");
    score += WEIGHT_SCANNER_USER_AGENT;
  }

  const asn = parseAsnHeader(input.signals?.asn);

  if (asn !== null && KNOWN_GATEWAY_ASNS.has(asn)) {
    reasons.push("gateway_asn");
    score += WEIGHT_GATEWAY_ASN;
  }

  if (isAutomationJa4(input.signals?.ja4)) {
    reasons.push("ja4_automation");
    score += WEIGHT_JA4_AUTOMATION;
  }

  const botScore = Math.min(MAX_BOT_SCORE, score);

  let classification: ClickClassification = "human";

  if (botScore >= BOT_SCORE_THRESHOLD) {
    classification = "bot";
  } else if (botScore >= REVIEW_SCORE_THRESHOLD) {
    classification = "review";
  }

  return {
    botReasons: reasons,
    botScore,
    classification,
  } satisfies ClickClassificationResult;
};
