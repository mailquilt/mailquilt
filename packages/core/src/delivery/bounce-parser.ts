import { SMTP_FEEDBACK_HEADER } from "../providers/smtp/smtp-feedback-token.ts";
import { decodeUtf8 } from "../shared/utf8.ts";
import type { ProviderFeedbackKind } from "./delivery-feedback.ts";

/** Maximum raw RFC 5322 bounce/complaint message size accepted by the parser (1 MiB). */
export const MAX_BOUNCE_EMAIL_BYTES = 1024 * 1024;

const MAX_MIME_DEPTH = 8;

const MAX_MIME_PARTS = 64;

const MAX_HEADER_ENTRIES = 256;

const MAX_PHYSICAL_HEADER_LINES = 2048;

const ENHANCED_STATUS_PATTERN =
  /^(?<cls>[45])\.(?<sub1>0|[1-9]\d*)\.(?<sub2>0|[1-9]\d*)$/u;

const ANGLE_ADDR_PATTERN = /<(?<addr>[^>]+)>/u;

const RFC822_PREFIX_PATTERN = /^[^;]+;\s*/u;

const COMMENT_PATTERN = /\([^)]*\)/gu;

const ENVELOPE_HEADER_NAMES = [
  "delivered-to",
  "x-original-to",
  "x-envelope-to",
  "original-recipient",
  "to",
] as const;

/** One parsed bounce or spam complaint extracted from an RFC 3464 DSN or RFC 5965 ARF email. */
export interface ParsedSmtpFeedbackItem {
  readonly kind: ProviderFeedbackKind;
  readonly recipient: string;
  readonly feedbackHeaderToken: string | null;
  readonly originalMessageId: string | null;
  readonly envelopeRecipients: readonly string[];
}

interface ParsedEntity {
  readonly headers: Map<string, string[]>;
  readonly body: string;
}

interface FoundReportParts {
  deliveryStatus: string | null;
  feedbackReport: string | null;
  originalMessage: ParsedEntity | null;
}

const normalizeNewlines = (text: string) =>
  text.replaceAll("\r\n", "\n").replaceAll("\r", "\n");

const parseHeadersAndBody = (raw: string) => {
  const separatorIndex = raw.indexOf("\n\n");

  const headerBlock =
    separatorIndex === -1 ? raw : raw.slice(0, separatorIndex);

  const body = separatorIndex === -1 ? "" : raw.slice(separatorIndex + 2);
  const lines = headerBlock.split("\n");
  const headers = new Map<string, string[]>();
  let currentName: string | null = null;
  let currentValue = "";
  let headerCount = 0;
  let physicalLineCount = 0;

  const flush = () => {
    if (currentName === null) {
      return;
    }

    const existing = headers.get(currentName);

    if (existing === undefined) {
      headers.set(currentName, [currentValue.trim()]);
    } else {
      existing.push(currentValue.trim());
    }
  };

  for (const line of lines) {
    if (physicalLineCount >= MAX_PHYSICAL_HEADER_LINES) {
      break;
    }

    physicalLineCount += 1;

    if (line.startsWith(" ") || line.startsWith("\t")) {
      if (currentName !== null) {
        currentValue += ` ${line.trim()}`;
      }

      continue;
    }

    flush();

    if (headerCount >= MAX_HEADER_ENTRIES) {
      currentName = null;
      currentValue = "";
      break;
    }

    const colonIndex = line.indexOf(":");

    if (colonIndex <= 0) {
      currentName = null;
      currentValue = "";
      continue;
    }

    currentName = line.slice(0, colonIndex).trim().toLowerCase();
    currentValue = line.slice(colonIndex + 1).trim();
    headerCount += 1;
  }

  flush();

  return { body, headers };
};

const firstHeader = (headers: Map<string, string[]>, name: string) =>
  headers.get(name.toLowerCase())?.[0] ?? null;

const parseContentType = (value: string | null) => {
  if (value === null) {
    return null;
  }

  const parts = value.split(";");
  const mediaType = (parts[0] ?? "").trim().toLowerCase();

  if (mediaType.length === 0) {
    return null;
  }

  const params = new Map<string, string>();

  for (let index = 1; index < parts.length; index += 1) {
    const part = parts[index] ?? "";
    const eqIndex = part.indexOf("=");

    if (eqIndex <= 0) {
      continue;
    }

    const key = part.slice(0, eqIndex).trim().toLowerCase();
    let paramValue = part.slice(eqIndex + 1).trim();

    if (paramValue.startsWith('"') && paramValue.endsWith('"')) {
      paramValue = paramValue.slice(1, -1);
    }

    params.set(key, paramValue);
  }

  return { mediaType, params };
};

const splitMultipartBody = (
  body: string,
  boundary: string,
  maxParts: number
) => {
  if (maxParts <= 0) {
    return [];
  }

  const delimiter = `--${boundary}`;
  const closingDelimiter = `${delimiter}--`;
  const lines = body.split("\n");
  const parts: string[] = [];
  let collecting = false;
  let current: string[] = [];

  for (const line of lines) {
    if (line.trimEnd() === closingDelimiter) {
      if (collecting && current.length > 0 && parts.length < maxParts) {
        parts.push(current.join("\n"));
      }

      break;
    }

    if (line.trimEnd() === delimiter) {
      if (collecting && current.length > 0) {
        parts.push(current.join("\n"));

        if (parts.length >= maxParts) {
          break;
        }
      }

      collecting = true;
      current = [];
      continue;
    }

    if (collecting) {
      current.push(line);
    }
  }

  return parts;
};

const extractEmailAddress = (raw: string) => {
  const withoutType = raw.trim().replace(RFC822_PREFIX_PATTERN, "").trim();
  const angleMatch = ANGLE_ADDR_PATTERN.exec(withoutType);

  const candidate = (angleMatch?.groups?.addr ?? withoutType)
    .replace(COMMENT_PATTERN, "")
    .trim();

  if (!candidate.includes("@")) {
    return null;
  }

  const token = candidate.split(/\s+/u)[0] ?? "";

  return token.includes("@") ? token : null;
};

const extractAddressesFromHeader = (value: string) => {
  const addresses: string[] = [];

  for (const segment of value.split(",")) {
    const addr = extractEmailAddress(segment);

    if (addr !== null) {
      addresses.push(addr);
    }
  }

  return addresses;
};

const collectEnvelopeRecipients = (headers: Map<string, string[]>) => {
  const result: string[] = [];
  const seen = new Set<string>();

  for (const name of ENVELOPE_HEADER_NAMES) {
    const values = headers.get(name);

    if (values === undefined) {
      continue;
    }

    for (const value of values) {
      for (const addr of extractAddressesFromHeader(value)) {
        const key = addr.toLowerCase();

        if (!seen.has(key)) {
          seen.add(key);
          result.push(addr);
        }
      }
    }
  }

  return result;
};

const collectPartsByType = (
  entity: ParsedEntity,
  depth: number,
  state: { count: number },
  found: {
    deliveryStatus: string | null;
    feedbackReport: string | null;
    originalMessage: ParsedEntity | null;
  }
) => {
  if (depth > MAX_MIME_DEPTH || state.count >= MAX_MIME_PARTS) {
    return;
  }

  state.count += 1;

  const contentType = parseContentType(
    firstHeader(entity.headers, "content-type")
  );

  if (contentType === null) {
    return;
  }

  if (
    contentType.mediaType === "message/delivery-status" &&
    found.deliveryStatus === null
  ) {
    found.deliveryStatus = entity.body;

    return;
  }

  if (
    contentType.mediaType === "message/feedback-report" &&
    found.feedbackReport === null
  ) {
    found.feedbackReport = entity.body;

    return;
  }

  if (
    (contentType.mediaType === "text/rfc822-headers" ||
      contentType.mediaType === "message/rfc822") &&
    found.originalMessage === null
  ) {
    found.originalMessage = parseHeadersAndBody(entity.body);

    return;
  }

  if (!contentType.mediaType.startsWith("multipart/")) {
    return;
  }

  const boundary = contentType.params.get("boundary");

  if (boundary === undefined || boundary.length === 0) {
    return;
  }

  const subParts = splitMultipartBody(
    entity.body,
    boundary,
    MAX_MIME_PARTS - state.count
  );

  for (const subPart of subParts) {
    if (state.count >= MAX_MIME_PARTS) {
      break;
    }

    collectPartsByType(parseHeadersAndBody(subPart), depth + 1, state, found);
  }
};

const classifyDsnStatus = (rawStatus: string) => {
  const token = rawStatus.trim().split(/\s+/u)[0] ?? "";
  const match = ENHANCED_STATUS_PATTERN.exec(token);

  if (match?.groups === undefined) {
    return null;
  }

  const { cls, sub1, sub2 } = match.groups;

  if (cls === "4") {
    return "soft-bounce" as const;
  }

  if (
    (sub1 === "2" && sub2 === "2") ||
    (sub1 === "3" && sub2 === "1") ||
    sub1 === "7"
  ) {
    return "soft-bounce" as const;
  }

  return "hard-bounce" as const;
};

const parseDsnBlocks = (body: string) =>
  body
    .split(/\n{2,}/u)
    .map((block) => block.trim())
    .filter((block) => block.length > 0)
    .map((block) => parseHeadersAndBody(block).headers);

const parseDsnReport = (
  deliveryStatusBody: string,
  originalMessage: ParsedEntity | null,
  envelopeRecipients: readonly string[]
) => {
  const blocks = parseDsnBlocks(deliveryStatusBody);

  if (blocks.length < 2) {
    return [];
  }

  const [perMessage] = blocks;

  const feedbackHeaderToken =
    originalMessage === null
      ? null
      : firstHeader(originalMessage.headers, SMTP_FEEDBACK_HEADER);

  const originalMessageId =
    (originalMessage === null
      ? null
      : firstHeader(originalMessage.headers, "message-id")) ??
    (perMessage === undefined
      ? null
      : firstHeader(perMessage, "original-message-id"));

  const items: ParsedSmtpFeedbackItem[] = [];

  for (let index = 1; index < blocks.length; index += 1) {
    const block = blocks[index];

    if (block === undefined) {
      continue;
    }

    const action = (firstHeader(block, "action") ?? "")
      .replace(COMMENT_PATTERN, "")
      .trim()
      .toLowerCase();

    if (action !== "failed") {
      continue;
    }

    const rawStatus = firstHeader(block, "status");

    if (rawStatus === null) {
      continue;
    }

    const kind = classifyDsnStatus(rawStatus);

    if (kind === null) {
      continue;
    }

    const rawRecipient = firstHeader(block, "final-recipient");

    if (rawRecipient === null) {
      continue;
    }

    const recipient = extractEmailAddress(rawRecipient);

    if (recipient === null) {
      continue;
    }

    items.push({
      envelopeRecipients,
      feedbackHeaderToken:
        feedbackHeaderToken === null || feedbackHeaderToken.length === 0
          ? null
          : feedbackHeaderToken,
      kind,
      originalMessageId:
        originalMessageId === null || originalMessageId.length === 0
          ? null
          : originalMessageId,
      recipient,
    });
  }

  return items;
};

const parseArfReport = (
  feedbackReportBody: string,
  originalMessage: ParsedEntity | null,
  topEnvelopeRecipients: readonly string[]
) => {
  const fields = parseHeadersAndBody(feedbackReportBody).headers;

  const feedbackType = (firstHeader(fields, "feedback-type") ?? "")
    .trim()
    .toLowerCase();

  if (feedbackType !== "abuse" && feedbackType !== "fraud") {
    return [];
  }

  const envelopeRecipients = [...topEnvelopeRecipients];
  const seen = new Set(envelopeRecipients.map((addr) => addr.toLowerCase()));

  for (const rawMailFrom of fields.get("original-mail-from") ?? []) {
    const mailFrom = extractEmailAddress(rawMailFrom);

    if (mailFrom !== null && !seen.has(mailFrom.toLowerCase())) {
      seen.add(mailFrom.toLowerCase());
      envelopeRecipients.push(mailFrom);
    }
  }

  const recipients: string[] = [];

  for (const rawRcpt of fields.get("original-rcpt-to") ?? []) {
    const rcpt = extractEmailAddress(rawRcpt);

    if (rcpt !== null) {
      recipients.push(rcpt);
    }
  }

  if (recipients.length === 0 && originalMessage !== null) {
    for (const rawTo of originalMessage.headers.get("to") ?? []) {
      for (const addr of extractAddressesFromHeader(rawTo)) {
        recipients.push(addr);
      }
    }
  }

  const feedbackHeaderToken =
    originalMessage === null
      ? null
      : firstHeader(originalMessage.headers, SMTP_FEEDBACK_HEADER);

  const originalMessageId =
    originalMessage === null
      ? null
      : firstHeader(originalMessage.headers, "message-id");

  return recipients.map((recipient) => ({
    envelopeRecipients,
    feedbackHeaderToken:
      feedbackHeaderToken === null || feedbackHeaderToken.length === 0
        ? null
        : feedbackHeaderToken,
    kind: "complaint" as const,
    originalMessageId:
      originalMessageId === null || originalMessageId.length === 0
        ? null
        : originalMessageId,
    recipient,
  }));
};

/**
 * Parses a raw RFC 5322 message for RFC 3464 DSN bounce reports and RFC 5965
 * ARF abuse/fraud complaints. Returns an empty array for oversized messages,
 * out-of-office auto-replies, non-report emails, or deeply nested MIME bombs.
 */
export const parseBounceOrComplaintEmail = (raw: Uint8Array) => {
  if (raw.byteLength === 0 || raw.byteLength > MAX_BOUNCE_EMAIL_BYTES) {
    return [];
  }

  const text = normalizeNewlines(decodeUtf8(raw));
  const root = parseHeadersAndBody(text);

  const autoSubmitted = (firstHeader(root.headers, "auto-submitted") ?? "")
    .trim()
    .toLowerCase();

  if (autoSubmitted.startsWith("auto-replied")) {
    return [];
  }

  const contentType = parseContentType(
    firstHeader(root.headers, "content-type")
  );

  if (contentType === null || contentType.mediaType !== "multipart/report") {
    return [];
  }

  const reportType = (
    contentType.params.get("report-type") ?? ""
  ).toLowerCase();

  if (reportType !== "delivery-status" && reportType !== "feedback-report") {
    return [];
  }

  const boundary = contentType.params.get("boundary");

  if (boundary === undefined || boundary.length === 0) {
    return [];
  }

  const found: FoundReportParts = {
    deliveryStatus: null,
    feedbackReport: null,
    originalMessage: null,
  };

  collectPartsByType(root, 0, { count: 0 }, found);
  const envelopeRecipients = collectEnvelopeRecipients(root.headers);

  if (reportType === "delivery-status") {
    if (found.deliveryStatus === null) {
      return [];
    }

    return parseDsnReport(
      found.deliveryStatus,
      found.originalMessage,
      envelopeRecipients
    );
  }

  if (found.feedbackReport === null) {
    return [];
  }

  return parseArfReport(
    found.feedbackReport,
    found.originalMessage,
    envelopeRecipients
  );
};
