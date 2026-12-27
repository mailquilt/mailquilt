import { Buffer } from "node:buffer";

import type { SendTransactionalMessagePayload } from "@repo/domain";
import {
  campaignHtmlBytes,
  MailAddress,
  MAX_CAMPAIGN_HTML_BYTES,
  MAX_TEMPLATE_TEXT_BYTES,
  SendTransactionalMessageInput,
  utf8ByteLength,
} from "@repo/domain";
import { Result, Schema } from "effect";

type AttachmentDraft = NonNullable<
  SendTransactionalMessagePayload["attachments"]
>[number];

/** Maximum allowed MIME multipart nesting depth (root = 0). */
export const MAX_MIME_DEPTH = 8;

/** Maximum allowed total MIME parts across one relayed message. */
export const MAX_MIME_PARTS = 32;

/** Maximum allowed size of an RFC 5322 header section (64 KiB). */
export const MAX_HEADER_BLOCK_BYTES = 64 * 1024;

/** Maximum total recipients (`to` + `cc` + `bcc`) accepted by the SMTP relay. */
export const MAX_SMTP_RELAY_RECIPIENTS = 50;

const MAX_ATTACHMENTS = 10;
const MAX_ATTACHMENTS_TOTAL_BYTES = 10 * 1024 * 1024;
const MAX_CUSTOM_HEADER_VALUE_LENGTH = 1000;
const MAX_SENDER_NAME_LENGTH = 100;
const MAX_SUBJECT_LENGTH = 200;
const MAX_FILENAME_LENGTH = 255;

const ALLOWED_CUSTOM_HEADERS = new Map<string, string>([
  ["in-reply-to", "In-Reply-To"],
  ["references", "References"],
  ["x-entity-ref-id", "X-Entity-Ref-ID"],
]);

const BLOCKED_EXECUTABLE_MIME_TYPES = new Set([
  "application/javascript",
  "application/vnd.microsoft.portable-executable",
  "application/x-bat",
  "application/x-csh",
  "application/x-dosexec",
  "application/x-elf",
  "application/x-executable",
  "application/x-javascript",
  "application/x-mach-binary",
  "application/x-ms-dos-executable",
  "application/x-msdownload",
  "application/x-msi",
  "application/x-sh",
  "application/x-sharedlib",
  "text/javascript",
]);

const ATTACHMENT_MIME_TYPE_PATTERN =
  /^[a-z0-9][a-z0-9.+-]{0,63}\/[a-z0-9][a-z0-9.+-]{0,63}$/u;

const CONTENT_ID_PATTERN = /^[A-Za-z0-9._@+-]{1,255}$/u;
const PRINTABLE_ASCII_PATTERN = /^[\u0020-\u007E]+$/u;
const STRICT_BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/u;

const isMailAddress = Schema.is(MailAddress);

const decodeTransactionalInput = Schema.decodeUnknownResult(
  SendTransactionalMessageInput
);

interface MimeParseError {
  readonly code: 550 | 552 | 554;
  readonly detail: string;
  readonly enhancedCode: string;
}

/** Envelope metadata captured during `MAIL FROM` and `RCPT TO`. */
export interface SmtpEnvelope {
  readonly mailFrom: string;
  readonly rcptTo: readonly string[];
}

/** Validated transactional payload plus optional preserved plain-text body. */
export interface ParsedSmtpMessage {
  readonly payload: SendTransactionalMessagePayload;
  readonly text: string | undefined;
}

interface ParseFailure {
  readonly error: MimeParseError;
  readonly ok: false;
}

interface ParseSuccess<T> {
  readonly ok: true;
  readonly value: T;
}

const failParse = (
  code: 550 | 552 | 554,
  enhancedCode: string,
  detail: string
) =>
  ({
    error: { code, detail, enhancedCode },
    ok: false,
  }) satisfies ParseFailure;

const okParse = <T>(value: T) =>
  ({
    ok: true,
    value,
  }) satisfies ParseSuccess<T>;

const hasHeaderControlChar = (value: string) => {
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;

    if (code === 0 || code === 10 || code === 13) {
      return true;
    }
  }

  return false;
};

const hasAnyControlChar = (value: string) => {
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;

    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }

  return false;
};

const isValidHeaderName = (name: string) => {
  if (name.length === 0 || name.length > 128) {
    return false;
  }

  for (const ch of name) {
    const code = ch.codePointAt(0) ?? 0;

    if (code < 33 || code > 126 || code === 58) {
      return false;
    }
  }

  return true;
};

const hexValue = (code: number) => {
  if (code >= 48 && code <= 57) {
    return code - 48;
  }

  if (code >= 65 && code <= 70) {
    return code - 55;
  }

  if (code >= 97 && code <= 102) {
    return code - 87;
  }

  return -1;
};

const SUPPORTED_CHARSETS = new Map<
  string,
  ConstructorParameters<typeof TextDecoder>[0]
>([
  ["ascii", "utf-8"],
  ["cp1252", "windows-1252"],
  ["iso-8859-1", "iso-8859-1"],
  ["iso-8859-15", "iso-8859-15"],
  ["iso-8859-2", "iso-8859-2"],
  ["latin-1", "iso-8859-1"],
  ["latin1", "iso-8859-1"],
  ["us-ascii", "utf-8"],
  ["utf-16be", "utf-16be"],
  ["utf-16le", "utf-16le"],
  ["utf-8", "utf-8"],
  ["windows-1252", "windows-1252"],
]);

const decodeBytesWithCharset = (bytes: Uint8Array, rawCharset?: string) => {
  const normalized = (rawCharset ?? "utf-8").trim().toLowerCase();
  const label = SUPPORTED_CHARSETS.get(normalized) ?? "utf-8";

  return new TextDecoder(label, { fatal: false }).decode(bytes);
};

const decodeQWordBytes = (encoded: string) => {
  const out: number[] = [];
  let i = 0;

  while (i < encoded.length) {
    const ch = encoded[i];

    if (ch === "_") {
      out.push(0x20);
      i += 1;
      continue;
    }

    if (ch === "=" && i + 2 < encoded.length) {
      const hi = hexValue(encoded.codePointAt(i + 1) ?? -1);
      const lo = hexValue(encoded.codePointAt(i + 2) ?? -1);

      if (hi >= 0 && lo >= 0) {
        out.push(hi * 16 + lo);
        i += 3;
        continue;
      }
    }

    out.push((encoded.codePointAt(i) ?? 0x3f) % 256);
    i += 1;
  }

  return new Uint8Array(out);
};

const decodeBase64Strict = (input: string) => {
  let cleaned = "";

  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0;

    if (code === 9 || code === 10 || code === 13 || code === 32) {
      continue;
    }

    cleaned += ch;
  }

  if (cleaned.length === 0) {
    return new Uint8Array(0);
  }

  if (cleaned.length % 4 !== 0 || !STRICT_BASE64_PATTERN.test(cleaned)) {
    return null;
  }

  return new Uint8Array(Buffer.from(cleaned, "base64"));
};

const tryDecodeEncodedWordAt = (input: string, start: number) => {
  if (!input.startsWith("=?", start)) {
    return null;
  }

  const q1 = input.indexOf("?", start + 2);

  if (q1 === -1 || q1 === start + 2) {
    return null;
  }

  const q2 = input.indexOf("?", q1 + 1);

  if (q2 !== q1 + 2) {
    return null;
  }

  const end = input.indexOf("?", q2 + 1);

  if (end === -1 || input[end + 1] !== "=") {
    return null;
  }

  const charset = input.slice(start + 2, q1);
  const encoding = (input[q1 + 1] ?? "").toUpperCase();
  const payload = input.slice(q2 + 1, end);

  if (
    charset.includes(" ") ||
    payload.includes(" ") ||
    payload.includes("\t")
  ) {
    return null;
  }

  if (encoding === "B") {
    const bytes = decodeBase64Strict(payload);

    if (bytes === null) {
      return null;
    }

    return {
      decoded: decodeBytesWithCharset(bytes, charset),
      endIndex: end + 2,
    };
  }

  if (encoding === "Q") {
    const bytes = decodeQWordBytes(payload);

    return {
      decoded: decodeBytesWithCharset(bytes, charset),
      endIndex: end + 2,
    };
  }

  return null;
};

/** Decodes RFC 2047 `=?charset?B|Q?...?=` encoded-words in linear time. */
export const decodeRfc2047 = (input: string) => {
  if (!input.includes("=?")) {
    return input;
  }

  const lastCloser = input.lastIndexOf("?=");

  if (lastCloser === -1) {
    return input;
  }

  const parts: string[] = [];
  let cursor = 0;
  let lastWasEncoded = false;
  let pendingWhitespace = "";

  while (cursor < input.length) {
    if (cursor >= lastCloser) {
      if (pendingWhitespace.length > 0) {
        parts.push(pendingWhitespace);
        pendingWhitespace = "";
      }

      parts.push(input.slice(cursor));
      break;
    }

    if (input[cursor] === "=" && input[cursor + 1] === "?") {
      const parsed = tryDecodeEncodedWordAt(input, cursor);

      if (parsed !== null) {
        if (!lastWasEncoded && pendingWhitespace.length > 0) {
          parts.push(pendingWhitespace);
        }

        pendingWhitespace = "";
        parts.push(parsed.decoded);
        cursor = parsed.endIndex;
        lastWasEncoded = true;
        continue;
      }
    }

    const ch = input[cursor] ?? "";

    if (lastWasEncoded && (ch === " " || ch === "\t")) {
      pendingWhitespace += ch;
      cursor += 1;
      continue;
    }

    if (pendingWhitespace.length > 0) {
      parts.push(pendingWhitespace);
      pendingWhitespace = "";
    }

    parts.push(ch);
    lastWasEncoded = false;
    cursor += 1;
  }

  if (pendingWhitespace.length > 0) {
    parts.push(pendingWhitespace);
  }

  return parts.join("");
};

interface HeaderEntry {
  readonly lowerName: string;
  readonly name: string;
  readonly value: string;
}

const findHeaderBodyBoundary = (bytes: Uint8Array) => {
  for (let i = 0; i < bytes.length; i += 1) {
    if (
      bytes[i] === 13 &&
      bytes[i + 1] === 10 &&
      bytes[i + 2] === 13 &&
      bytes[i + 3] === 10
    ) {
      return { bodyStart: i + 4, headerEnd: i };
    }

    if (bytes[i] === 10 && bytes[i + 1] === 10) {
      return { bodyStart: i + 2, headerEnd: i };
    }
  }

  return null;
};

const unfoldHeaderLines = (rawLines: readonly string[]) => {
  const unfolded: string[] = [];

  for (const rawLine of rawLines) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;

    if (line.length === 0) {
      continue;
    }

    if (line[0] === " " || line[0] === "\t") {
      if (unfolded.length === 0) {
        return failParse(
          554,
          "5.6.0",
          "Malformed header: unexpected folding line"
        );
      }

      unfolded[unfolded.length - 1] = `${unfolded.at(-1)} ${line.trim()}`;
    } else {
      unfolded.push(line);
    }
  }

  return okParse(unfolded);
};

const parseHeaderSection = (headerBytes: Uint8Array) => {
  if (headerBytes.byteLength > MAX_HEADER_BLOCK_BYTES) {
    return failParse(554, "5.6.0", "Header section exceeds maximum size");
  }

  for (const byte of headerBytes) {
    if (byte === 0) {
      return failParse(554, "5.6.0", "Malformed message: NUL byte in headers");
    }
  }

  const rawText = new TextDecoder("utf-8", { fatal: false }).decode(
    headerBytes
  );

  const unfolded = unfoldHeaderLines(rawText.split("\n"));

  if (!unfolded.ok) {
    return unfolded;
  }

  const entries: HeaderEntry[] = [];

  for (const line of unfolded.value) {
    const colon = line.indexOf(":");

    if (colon <= 0) {
      return failParse(554, "5.6.0", "Malformed header line");
    }

    const name = line.slice(0, colon);

    if (!isValidHeaderName(name)) {
      return failParse(554, "5.6.0", "Malformed header field name");
    }

    const value = line.slice(colon + 1).trim();

    if (hasHeaderControlChar(value)) {
      return failParse(
        554,
        "5.6.0",
        "Header contains disallowed control characters"
      );
    }

    entries.push({
      lowerName: name.toLowerCase(),
      name,
      value,
    });
  }

  return okParse<readonly HeaderEntry[]>(entries);
};

const getFirstHeader = (headers: readonly HeaderEntry[], lowerName: string) =>
  headers.find((entry) => entry.lowerName === lowerName)?.value;

const getAllHeaders = (headers: readonly HeaderEntry[], lowerName: string) =>
  headers.flatMap((entry) =>
    entry.lowerName === lowerName ? [entry.value] : []
  );

interface ParsedMailbox {
  readonly email: string;
  readonly name: string | null;
}

const stripRfc5322Comments = (input: string) => {
  let out = "";
  let inQuotes = false;
  let commentDepth = 0;
  let escaped = false;

  for (const ch of input) {
    if (escaped) {
      if (commentDepth === 0) {
        out += ch;
      }

      escaped = false;
      continue;
    }

    if (ch === "\\" && (inQuotes || commentDepth > 0)) {
      if (commentDepth === 0) {
        out += ch;
      }

      escaped = true;
      continue;
    }

    if (ch === '"' && commentDepth === 0) {
      inQuotes = !inQuotes;
      out += ch;
      continue;
    }

    if (!inQuotes && ch === "(") {
      commentDepth += 1;
      continue;
    }

    if (!inQuotes && ch === ")" && commentDepth > 0) {
      commentDepth -= 1;
      continue;
    }

    if (commentDepth === 0) {
      out += ch;
    }
  }

  return out;
};

const splitAddressList = (input: string) => {
  const cleaned = stripRfc5322Comments(input);
  const items: string[] = [];
  let current = "";
  let inQuotes = false;
  let angleDepth = 0;
  let escaped = false;

  for (const ch of cleaned) {
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }

    if (ch === "\\" && inQuotes) {
      current += ch;
      escaped = true;
      continue;
    }

    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }

    if (!inQuotes) {
      if (ch === "<") {
        angleDepth += 1;
      } else if (ch === ">" && angleDepth > 0) {
        angleDepth -= 1;
      } else if (ch === "," && angleDepth === 0) {
        const trimmed = current.trim();

        if (trimmed.length > 0) {
          items.push(trimmed);
        }

        current = "";
        continue;
      }
    }

    current += ch;
  }

  const tail = current.trim();

  if (tail.length > 0) {
    items.push(tail);
  }

  return items;
};

const unquoteDisplayName = (raw: string) => {
  const trimmed = raw.trim();

  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    let out = "";
    let escaped = false;

    for (const ch of trimmed.slice(1, -1)) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }

      if (ch === "\\") {
        escaped = true;
        continue;
      }

      out += ch;
    }

    return out.trim();
  }

  return trimmed;
};

const truncateCodePoints = (value: string, maxLength: number) => {
  if (value.length <= maxLength) {
    return value;
  }

  let out = "";

  for (const ch of value) {
    if (out.length + ch.length > maxLength) {
      break;
    }

    out += ch;
  }

  return out.trimEnd();
};

const parseSingleMailbox = (rawToken: string) => {
  let token = rawToken.trim();

  if (token.length === 0) {
    return okParse<ParsedMailbox | null>(null);
  }

  if (token.endsWith(";")) {
    const colonIndex = token.indexOf(":");

    if (colonIndex !== -1) {
      token = token.slice(colonIndex + 1, -1).trim();

      if (token.length === 0) {
        return okParse<ParsedMailbox | null>(null);
      }
    }
  }

  const ltIndex = token.lastIndexOf("<");
  const gtIndex = token.lastIndexOf(">");

  let rawAddress = token;
  let rawDisplayName = "";

  if (ltIndex !== -1 && gtIndex > ltIndex) {
    rawAddress = token.slice(ltIndex + 1, gtIndex).trim();
    rawDisplayName = token.slice(0, ltIndex).trim();
  } else if (ltIndex !== -1 || gtIndex !== -1) {
    return failParse(554, "5.6.0", "Malformed email address syntax");
  }

  const decodedAddress = decodeRfc2047(rawAddress).trim();

  if (hasHeaderControlChar(decodedAddress) || !isMailAddress(decodedAddress)) {
    return failParse(554, "5.6.0", "Invalid email address in header");
  }

  let name: string | null = null;

  if (rawDisplayName.length > 0) {
    const decodedName = decodeRfc2047(
      unquoteDisplayName(rawDisplayName)
    ).trim();

    if (hasHeaderControlChar(decodedName)) {
      return failParse(
        554,
        "5.6.0",
        "Header display name contains disallowed control characters"
      );
    }

    if (decodedName.length > 0) {
      name = truncateCodePoints(decodedName, MAX_SENDER_NAME_LENGTH);
    }
  }

  return okParse<ParsedMailbox | null>({ email: decodedAddress, name });
};

const parseMailboxList = (headerValues: readonly string[]) => {
  const results: ParsedMailbox[] = [];

  for (const headerValue of headerValues) {
    const tokens = splitAddressList(headerValue);

    for (const token of tokens) {
      const parsed = parseSingleMailbox(token);

      if (!parsed.ok) {
        return parsed;
      }

      if (parsed.value !== null) {
        results.push(parsed.value);
      }
    }
  }

  return okParse<readonly ParsedMailbox[]>(results);
};

const decodeRfc2231Value = (raw: string) => {
  const firstQuote = raw.indexOf("'");
  const secondQuote = firstQuote === -1 ? -1 : raw.indexOf("'", firstQuote + 1);

  if (firstQuote === -1 || secondQuote === -1) {
    return raw;
  }

  const charset = raw.slice(0, firstQuote) || "utf-8";
  const encoded = raw.slice(secondQuote + 1);
  const bytes: number[] = [];

  for (let i = 0; i < encoded.length; i += 1) {
    if (encoded[i] === "%" && i + 2 < encoded.length) {
      const hi = hexValue(encoded.codePointAt(i + 1) ?? -1);
      const lo = hexValue(encoded.codePointAt(i + 2) ?? -1);

      if (hi >= 0 && lo >= 0) {
        bytes.push(hi * 16 + lo);
        i += 2;
        continue;
      }
    }

    bytes.push((encoded.codePointAt(i) ?? 0x3f) % 256);
  }

  return decodeBytesWithCharset(new Uint8Array(bytes), charset);
};

const parseHeaderWithParams = (raw: string) => {
  const segments: string[] = [];
  let current = "";
  let inQuotes = false;
  let escaped = false;

  for (const ch of raw) {
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }

    if (ch === "\\" && inQuotes) {
      current += ch;
      escaped = true;
      continue;
    }

    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }

    if (ch === ";" && !inQuotes) {
      segments.push(current.trim());
      current = "";
      continue;
    }

    current += ch;
  }

  segments.push(current.trim());

  const main = (segments[0] ?? "").trim().toLowerCase();
  const params = new Map<string, string>();

  for (const seg of segments.slice(1)) {
    const eq = seg.indexOf("=");

    if (eq <= 0) {
      continue;
    }

    const key = seg.slice(0, eq).trim().toLowerCase();
    const rawVal = unquoteDisplayName(seg.slice(eq + 1).trim());

    if (key.endsWith("*")) {
      const baseKey = key.slice(0, -1);
      params.set(baseKey, decodeRfc2231Value(rawVal));
    } else if (!params.has(key)) {
      params.set(key, decodeRfc2047(rawVal));
    }
  }

  return { main, params };
};

const decodeQuotedPrintable = (bytes: Uint8Array) => {
  const out: number[] = [];
  let i = 0;

  while (i < bytes.length) {
    const byte = bytes[i] ?? 0;

    if (byte === 61) {
      if (bytes[i + 1] === 13 && bytes[i + 2] === 10) {
        i += 3;
        continue;
      }

      if (bytes[i + 1] === 10) {
        i += 2;
        continue;
      }

      if (i + 2 < bytes.length) {
        const hi = hexValue(bytes[i + 1] ?? -1);
        const lo = hexValue(bytes[i + 2] ?? -1);

        if (hi >= 0 && lo >= 0) {
          out.push(hi * 16 + lo);
          i += 3;
          continue;
        }
      }
    }

    out.push(byte);
    i += 1;
  }

  return new Uint8Array(out);
};

const decodeTransferBody = (
  bodyBytes: Uint8Array,
  rawEncoding: string | undefined
) => {
  const encoding = (rawEncoding ?? "7bit").trim().toLowerCase();

  if (
    encoding === "7bit" ||
    encoding === "8bit" ||
    encoding === "binary" ||
    encoding === ""
  ) {
    return okParse(bodyBytes);
  }

  if (encoding === "quoted-printable") {
    return okParse(decodeQuotedPrintable(bodyBytes));
  }

  if (encoding === "base64") {
    const text = new TextDecoder("latin1").decode(bodyBytes);
    const decoded = decodeBase64Strict(text);

    if (decoded === null) {
      return failParse(554, "5.6.0", "Malformed base64 MIME part");
    }

    return okParse(decoded);
  }

  return failParse(
    554,
    "5.6.0",
    `Unsupported Content-Transfer-Encoding: ${encoding}`
  );
};

const advancePastDelimiterLine = (raw: string, afterDelimiter: number) => {
  let nextStart = afterDelimiter;

  while (
    nextStart < raw.length &&
    (raw[nextStart] === " " || raw[nextStart] === "\t")
  ) {
    nextStart += 1;
  }

  if (raw[nextStart] === "\r" && raw[nextStart + 1] === "\n") {
    return nextStart + 2;
  }

  if (raw[nextStart] === "\n") {
    return nextStart + 1;
  }

  return nextStart === raw.length ? nextStart : -1;
};

const trimTrailingLineBreak = (raw: string, partEnd: number) => {
  if (partEnd >= 2 && raw[partEnd - 2] === "\r" && raw[partEnd - 1] === "\n") {
    return partEnd - 2;
  }

  if (partEnd >= 1 && raw[partEnd - 1] === "\n") {
    return partEnd - 1;
  }

  return partEnd;
};

const splitMultipartBody = (
  bodyBytes: Uint8Array,
  boundary: string,
  maxParts: number
) => {
  const delimiter = `--${boundary}`;
  const raw = new TextDecoder("latin1").decode(bodyBytes);
  const parts: Uint8Array[] = [];

  let searchFrom = 0;
  let partStart = -1;
  let seenParts = 0;
  let foundClosing = false;

  while (searchFrom <= raw.length) {
    const idx = raw.indexOf(delimiter, searchFrom);

    if (idx === -1) {
      break;
    }

    if (idx > 0 && raw[idx - 1] !== "\n") {
      searchFrom = idx + delimiter.length;
      continue;
    }

    const afterDelimiter = idx + delimiter.length;
    const isClosingCandidate = raw.startsWith("--", afterDelimiter);

    const nextStart = isClosingCandidate
      ? advancePastDelimiterLine(raw, afterDelimiter + 2)
      : advancePastDelimiterLine(raw, afterDelimiter);

    if (nextStart === -1) {
      searchFrom = afterDelimiter;
      continue;
    }

    if (partStart !== -1) {
      if (seenParts >= maxParts) {
        return failParse(554, "5.6.0", "Too many MIME parts in message");
      }

      seenParts += 1;

      const partEnd = trimTrailingLineBreak(raw, idx);

      if (partEnd >= partStart) {
        parts.push(bodyBytes.subarray(partStart, partEnd));
      }
    }

    if (isClosingCandidate) {
      foundClosing = true;
      break;
    }

    partStart = nextStart;
    searchFrom = nextStart;
  }

  if (!foundClosing) {
    return failParse(
      554,
      "5.6.0",
      "Malformed multipart message: missing closing boundary"
    );
  }

  return okParse(parts);
};

interface MimeWalkAccumulator {
  readonly attachments: AttachmentDraft[];
  attachmentBytesTotal: number;
  html: string | null;
  partCount: number;
  readonly seenContentIds: Set<string>;
  text: string | null;
}

const normalizeContentId = (raw: string | undefined) => {
  if (raw === undefined) {
    return null;
  }

  let value = raw.trim();

  if (value.startsWith("<") && value.endsWith(">")) {
    value = value.slice(1, -1).trim();
  }

  if (value.toLowerCase().startsWith("cid:")) {
    value = value.slice(4).trim();
  }

  return value.length === 0 ? null : value;
};

const isSafeFilename = (filename: string) =>
  filename.length > 0 &&
  filename.length <= MAX_FILENAME_LENGTH &&
  !hasAnyControlChar(filename) &&
  !filename.includes("/") &&
  !filename.includes("\\") &&
  filename !== "." &&
  filename !== ".." &&
  !filename.includes("..");

const defaultFilenameFor = (
  mimeType: string,
  contentId: string | null,
  index: number
) => {
  const subtype = mimeType.split("/")[1] ?? "bin";
  const safeExt = subtype.replaceAll(/[^a-z0-9]/giu, "").slice(0, 12) || "bin";

  if (contentId !== null) {
    const cleanBase = contentId
      .replaceAll(/[^A-Za-z0-9._-]/gu, "_")
      .slice(0, 80);

    if (cleanBase.length > 0) {
      return cleanBase.includes(".") ? cleanBase : `${cleanBase}.${safeExt}`;
    }
  }

  return `attachment-${index + 1}.${safeExt}`;
};

const collectAttachmentPart = (
  acc: MimeWalkAccumulator,
  mimeType: string,
  dispositionType: string,
  rawFilename: string | undefined,
  rawContentId: string | undefined,
  decodedBytes: Uint8Array
) => {
  if (!ATTACHMENT_MIME_TYPE_PATTERN.test(mimeType)) {
    return failParse(554, "5.6.0", "Invalid attachment MIME type");
  }

  if (BLOCKED_EXECUTABLE_MIME_TYPES.has(mimeType)) {
    return failParse(554, "5.6.0", "Executable attachments are not allowed");
  }

  if (acc.attachments.length >= MAX_ATTACHMENTS) {
    return failParse(
      554,
      "5.6.0",
      `Too many attachments (maximum ${MAX_ATTACHMENTS})`
    );
  }

  if (decodedBytes.byteLength === 0) {
    return failParse(554, "5.6.0", "Empty attachments are not supported");
  }

  if (
    acc.attachmentBytesTotal + decodedBytes.byteLength >
    MAX_ATTACHMENTS_TOTAL_BYTES
  ) {
    return failParse(
      552,
      "5.3.4",
      "Total decoded attachment size exceeds 10 MiB limit"
    );
  }

  const contentId = normalizeContentId(rawContentId);
  const isInline = contentId !== null && dispositionType !== "attachment";

  if (isInline) {
    if (!CONTENT_ID_PATTERN.test(contentId)) {
      return failParse(554, "5.6.0", "Invalid inline Content-ID header");
    }

    const key = contentId.toLowerCase();

    if (acc.seenContentIds.has(key)) {
      return failParse(554, "5.6.0", "Duplicate inline Content-ID");
    }

    acc.seenContentIds.add(key);
  }

  const filename =
    rawFilename !== undefined && rawFilename.trim().length > 0
      ? rawFilename.trim()
      : defaultFilenameFor(mimeType, contentId, acc.attachments.length);

  if (!isSafeFilename(filename)) {
    return failParse(554, "5.6.0", "Invalid attachment filename");
  }

  const contentBase64 = Buffer.from(decodedBytes).toString("base64");

  acc.attachmentBytesTotal += decodedBytes.byteLength;

  if (isInline && contentId !== null) {
    acc.attachments.push({
      contentBase64,
      contentId,
      contentType: mimeType,
      disposition: "inline",
      filename,
    });
  } else {
    acc.attachments.push({
      contentBase64,
      contentType: mimeType,
      disposition: "attachment",
      filename,
    });
  }

  return okParse(undefined);
};

const recordTextBodyPart = (
  acc: MimeWalkAccumulator,
  mimeType: string,
  charset: string | undefined,
  decodedBytes: Uint8Array
) => {
  const decodedText = decodeBytesWithCharset(decodedBytes, charset);

  if (decodedText.includes("\0")) {
    return failParse(554, "5.6.0", "Message body contains NUL characters");
  }

  if (mimeType === "text/html") {
    if (acc.html === null) {
      acc.html = decodedText;
    }
  } else if (acc.text === null) {
    acc.text = decodedText;
  }

  return okParse(undefined);
};

interface MimeWalkFrame {
  readonly bodyBytes: Uint8Array;
  readonly depth: number;
  readonly headers: readonly HeaderEntry[];
}

const pushMultipartChildren = (
  stack: MimeWalkFrame[],
  bodyBytes: Uint8Array,
  boundary: string | undefined,
  depth: number,
  currentPartCount: number
) => {
  if (
    boundary === undefined ||
    boundary.length === 0 ||
    boundary.length > 70 ||
    hasHeaderControlChar(boundary)
  ) {
    return failParse(554, "5.6.0", "Missing or invalid multipart boundary");
  }

  const remainingParts = Math.max(
    0,
    MAX_MIME_PARTS - currentPartCount - stack.length
  );

  const splitResult = splitMultipartBody(bodyBytes, boundary, remainingParts);

  if (!splitResult.ok) {
    return splitResult;
  }

  const childParts = splitResult.value;

  if (
    childParts.length > MAX_MIME_PARTS ||
    currentPartCount + stack.length + childParts.length > MAX_MIME_PARTS
  ) {
    return failParse(554, "5.6.0", "Too many MIME parts in message");
  }

  for (let i = childParts.length - 1; i >= 0; i -= 1) {
    const childBytes = childParts[i];

    if (childBytes === undefined) {
      continue;
    }

    const split = findHeaderBodyBoundary(childBytes);

    const headerSlice =
      split === null ? childBytes : childBytes.subarray(0, split.headerEnd);

    const bodySlice =
      split === null ? new Uint8Array(0) : childBytes.subarray(split.bodyStart);

    const childHeaders = parseHeaderSection(headerSlice);

    if (!childHeaders.ok) {
      return childHeaders;
    }

    stack.push({
      bodyBytes: bodySlice,
      depth: depth + 1,
      headers: childHeaders.value,
    });
  }

  return okParse(undefined);
};

const processLeafMimePart = (
  headers: readonly HeaderEntry[],
  bodyBytes: Uint8Array,
  mimeType: string,
  contentTypeParams: ReadonlyMap<string, string>,
  acc: MimeWalkAccumulator
) => {
  const decoded = decodeTransferBody(
    bodyBytes,
    getFirstHeader(headers, "content-transfer-encoding")
  );

  if (!decoded.ok) {
    return decoded;
  }

  const rawDisposition = getFirstHeader(headers, "content-disposition");

  const disposition =
    rawDisposition === undefined ? null : parseHeaderWithParams(rawDisposition);

  const dispositionType = disposition?.main ?? "";
  const rawContentId = getFirstHeader(headers, "content-id");

  const filename =
    disposition?.params.get("filename") ?? contentTypeParams.get("name");

  const isTextBodyCandidate =
    (mimeType === "text/plain" || mimeType === "text/html") &&
    dispositionType !== "attachment" &&
    rawContentId === undefined &&
    filename === undefined;

  return isTextBodyCandidate
    ? recordTextBodyPart(
        acc,
        mimeType,
        contentTypeParams.get("charset"),
        decoded.value
      )
    : collectAttachmentPart(
        acc,
        mimeType,
        dispositionType,
        filename,
        rawContentId,
        decoded.value
      );
};

const walkMimeTree = (
  rootHeaders: readonly HeaderEntry[],
  rootBodyBytes: Uint8Array,
  acc: MimeWalkAccumulator
) => {
  const stack: MimeWalkFrame[] = [
    { bodyBytes: rootBodyBytes, depth: 0, headers: rootHeaders },
  ];

  while (stack.length > 0) {
    const frame = stack.pop();

    if (frame === undefined) {
      continue;
    }

    if (frame.depth > MAX_MIME_DEPTH) {
      return failParse(
        554,
        "5.6.0",
        "MIME nesting depth exceeds maximum allowed"
      );
    }

    acc.partCount += 1;

    if (acc.partCount > MAX_MIME_PARTS) {
      return failParse(554, "5.6.0", "Too many MIME parts in message");
    }

    const rawContentType =
      getFirstHeader(frame.headers, "content-type") ??
      "text/plain; charset=us-ascii";

    const contentType = parseHeaderWithParams(rawContentType);
    const mimeType = contentType.main || "text/plain";

    if (mimeType.startsWith("multipart/")) {
      const pushed = pushMultipartChildren(
        stack,
        frame.bodyBytes,
        contentType.params.get("boundary"),
        frame.depth,
        acc.partCount
      );

      if (!pushed.ok) {
        return pushed;
      }

      continue;
    }

    const partOutcome = processLeafMimePart(
      frame.headers,
      frame.bodyBytes,
      mimeType,
      contentType.params,
      acc
    );

    if (!partOutcome.ok) {
      return partOutcome;
    }
  }

  return okParse(undefined);
};

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const plainTextToHtml = (text: string) =>
  `<div style="white-space:pre-wrap;font-family:sans-serif">${escapeHtml(text)}</div>`;

const extractAllowlistedHeaders = (headers: readonly HeaderEntry[]) => {
  const result: Record<string, string> = {};

  for (const entry of headers) {
    const canonical = ALLOWED_CUSTOM_HEADERS.get(entry.lowerName);

    if (canonical === undefined) {
      continue;
    }

    const decoded = decodeRfc2047(entry.value).trim();

    if (decoded.length === 0) {
      continue;
    }

    if (
      hasHeaderControlChar(decoded) ||
      decoded.length > MAX_CUSTOM_HEADER_VALUE_LENGTH ||
      !PRINTABLE_ASCII_PATTERN.test(decoded)
    ) {
      return failParse(554, "5.6.0", `Invalid ${canonical} header value`);
    }

    if (result[canonical] === undefined) {
      result[canonical] = decoded;
    }
  }

  return okParse<Readonly<Record<string, string>>>(result);
};

const deduplicateEnvelopeRecipients = (envelopeRcptTo: readonly string[]) => {
  const uniqueEnvelope: string[] = [];
  const seenEnvelope = new Set<string>();

  for (const raw of envelopeRcptTo) {
    const trimmed = raw.trim();

    if (!isMailAddress(trimmed)) {
      return failParse(550, "5.1.3", "Invalid envelope recipient address");
    }

    const key = trimmed.toLowerCase();

    if (!seenEnvelope.has(key)) {
      seenEnvelope.add(key);
      uniqueEnvelope.push(trimmed);
    }
  }

  if (uniqueEnvelope.length === 0) {
    return failParse(554, "5.6.0", "At least one recipient is required");
  }

  if (uniqueEnvelope.length > MAX_SMTP_RELAY_RECIPIENTS) {
    return failParse(
      550,
      "5.5.3",
      `Too many recipients (maximum ${MAX_SMTP_RELAY_RECIPIENTS})`
    );
  }

  return okParse(uniqueEnvelope);
};

const classifyRecipients = (
  uniqueEnvelope: readonly string[],
  headerTo: readonly ParsedMailbox[],
  headerCc: readonly ParsedMailbox[]
) => {
  const envelopeByLower = new Map<string, string>();

  for (const address of uniqueEnvelope) {
    envelopeByLower.set(address.toLowerCase(), address);
  }

  const assigned = new Set<string>();
  const toList: string[] = [];
  const ccList: string[] = [];
  const bccList: string[] = [];

  for (const mailbox of headerTo) {
    const key = mailbox.email.toLowerCase();
    const matched = envelopeByLower.get(key);

    if (matched !== undefined && !assigned.has(key)) {
      assigned.add(key);
      toList.push(matched);
    }
  }

  for (const mailbox of headerCc) {
    const key = mailbox.email.toLowerCase();
    const matched = envelopeByLower.get(key);

    if (matched !== undefined && !assigned.has(key)) {
      assigned.add(key);
      ccList.push(matched);
    }
  }

  for (const address of uniqueEnvelope) {
    const key = address.toLowerCase();

    if (!assigned.has(key)) {
      assigned.add(key);
      bccList.push(address);
    }
  }

  if (toList[0] !== undefined) {
    return okParse({
      bcc: bccList,
      cc: [...toList.slice(1), ...ccList],
      to: toList[0],
    });
  }

  if (ccList[0] !== undefined) {
    return okParse({
      bcc: bccList,
      cc: ccList.slice(1),
      to: ccList[0],
    });
  }

  if (bccList.length > 1) {
    return failParse(
      554,
      "5.6.0",
      "Multiple BCC recipients require at least one visible To or Cc recipient"
    );
  }

  if (bccList[0] !== undefined) {
    const emptyList: readonly string[] = [];

    return okParse({
      bcc: emptyList,
      cc: emptyList,
      to: bccList[0],
    });
  }

  return failParse(554, "5.6.0", "At least one recipient is required");
};

const resolveSender = (
  headers: readonly HeaderEntry[],
  envelopeMailFrom: string
) => {
  const fromHeaders = getAllHeaders(headers, "from");

  if (fromHeaders.length > 1) {
    return failParse(554, "5.6.0", "Multiple From headers are not allowed");
  }

  const parsedFrom = parseMailboxList(fromHeaders);

  if (!parsedFrom.ok) {
    return parsedFrom;
  }

  if (parsedFrom.value.length > 1) {
    return failParse(554, "5.6.0", "Multiple From addresses are not allowed");
  }

  const [firstFrom] = parsedFrom.value;

  if (firstFrom !== undefined) {
    return okParse({
      fromEmail: firstFrom.email,
      fromName: firstFrom.name ?? undefined,
    });
  }

  const fallback = envelopeMailFrom.trim();

  if (fallback.length === 0) {
    return okParse({
      fromEmail: undefined,
      fromName: undefined,
    });
  }

  if (!isMailAddress(fallback)) {
    return failParse(554, "5.6.0", "Invalid MAIL FROM sender address");
  }

  return okParse({
    fromEmail: fallback,
    fromName: undefined,
  });
};

const resolveSubject = (headers: readonly HeaderEntry[]) => {
  const rawSubject = getFirstHeader(headers, "subject");

  if (rawSubject === undefined) {
    return failParse(554, "5.6.0", "Subject header is required");
  }

  const decodedSubject = decodeRfc2047(rawSubject).trim();

  if (hasHeaderControlChar(decodedSubject)) {
    return failParse(
      554,
      "5.6.0",
      "Subject header contains disallowed control characters"
    );
  }

  if (
    decodedSubject.length === 0 ||
    decodedSubject.length > MAX_SUBJECT_LENGTH
  ) {
    return failParse(
      554,
      "5.6.0",
      `Subject must be 1 to ${MAX_SUBJECT_LENGTH} characters`
    );
  }

  return okParse(decodedSubject);
};

const resolveValidatedBody = (
  headers: readonly HeaderEntry[],
  bodyBytes: Uint8Array
) => {
  const acc: MimeWalkAccumulator = {
    attachmentBytesTotal: 0,
    attachments: [],
    html: null,
    partCount: 0,
    seenContentIds: new Set<string>(),
    text: null,
  };

  const walked = walkMimeTree(headers, bodyBytes, acc);

  if (!walked.ok) {
    return walked;
  }

  const trimmedHtml = acc.html?.trim() ?? "";
  const trimmedText = acc.text?.trim() ?? "";

  if (trimmedHtml.length === 0 && trimmedText.length === 0) {
    return failParse(554, "5.6.0", "Message body is empty");
  }

  if (acc.text !== null && utf8ByteLength(acc.text) > MAX_TEMPLATE_TEXT_BYTES) {
    return failParse(
      552,
      "5.3.4",
      "Message plain-text body exceeds 256 KiB limit"
    );
  }

  const html =
    trimmedHtml.length > 0 && acc.html !== null
      ? acc.html
      : plainTextToHtml(acc.text ?? "");

  if (campaignHtmlBytes(html) > MAX_CAMPAIGN_HTML_BYTES) {
    return failParse(552, "5.3.4", "Message HTML body exceeds 256 KiB limit");
  }

  return okParse({
    attachments: acc.attachments,
    html,
    text: trimmedText.length > 0 ? (acc.text ?? undefined) : undefined,
  });
};

interface TransactionalCandidateBuilder {
  attachments?: readonly AttachmentDraft[];
  bcc?: readonly string[];
  cc?: readonly string[];
  fromEmail?: string;
  fromName?: string;
  headers?: Readonly<Record<string, string>>;
  html: string;
  replyTo?: string;
  subject: string;
  to: string;
}

const buildTransactionalCandidate = (parts: {
  readonly attachments: readonly AttachmentDraft[];
  readonly bcc: readonly string[];
  readonly cc: readonly string[];
  readonly customHeaders: Readonly<Record<string, string>>;
  readonly fromEmail: string | undefined;
  readonly fromName: string | undefined;
  readonly html: string;
  readonly replyTo: string | undefined;
  readonly subject: string;
  readonly to: string;
}) => {
  const candidate: TransactionalCandidateBuilder = {
    html: parts.html,
    subject: parts.subject,
    to: parts.to,
  };

  if (parts.attachments.length > 0) {
    candidate.attachments = parts.attachments;
  }

  if (parts.bcc.length > 0) {
    candidate.bcc = parts.bcc;
  }

  if (parts.cc.length > 0) {
    candidate.cc = parts.cc;
  }

  if (parts.fromEmail !== undefined) {
    candidate.fromEmail = parts.fromEmail;
  }

  if (parts.fromName !== undefined) {
    candidate.fromName = parts.fromName;
  }

  if (Object.keys(parts.customHeaders).length > 0) {
    candidate.headers = parts.customHeaders;
  }

  if (parts.replyTo !== undefined) {
    candidate.replyTo = parts.replyTo;
  }

  return candidate;
};

const parseRecipientRouting = (
  headers: readonly HeaderEntry[],
  envelopeRcptTo: readonly string[]
) => {
  const uniqueEnvelope = deduplicateEnvelopeRecipients(envelopeRcptTo);

  if (!uniqueEnvelope.ok) {
    return uniqueEnvelope;
  }

  const parsedTo = parseMailboxList(getAllHeaders(headers, "to"));

  if (!parsedTo.ok) {
    return parsedTo;
  }

  const parsedCc = parseMailboxList(getAllHeaders(headers, "cc"));

  if (!parsedCc.ok) {
    return parsedCc;
  }

  return classifyRecipients(
    uniqueEnvelope.value,
    parsedTo.value,
    parsedCc.value
  );
};

/**
 * Parses a raw RFC 5322 / MIME message plus its SMTP envelope into a validated
 * `SendTransactionalMessagePayload` (and optional preserved plain-text part).
 */
export const parseSmtpMessage = (
  rawMessage: Uint8Array,
  envelope: SmtpEnvelope
) => {
  const split = findHeaderBodyBoundary(rawMessage);

  if (split === null || split.headerEnd === 0) {
    return failParse(
      554,
      "5.6.0",
      "Malformed message: missing headers or body"
    );
  }

  const headerResult = parseHeaderSection(
    rawMessage.subarray(0, split.headerEnd)
  );

  if (!headerResult.ok) {
    return headerResult;
  }

  const headers = headerResult.value;
  const sender = resolveSender(headers, envelope.mailFrom);

  if (!sender.ok) {
    return sender;
  }

  const recipients = parseRecipientRouting(headers, envelope.rcptTo);

  if (!recipients.ok) {
    return recipients;
  }

  const parsedReplyTo = parseMailboxList(getAllHeaders(headers, "reply-to"));

  if (!parsedReplyTo.ok) {
    return parsedReplyTo;
  }

  const subject = resolveSubject(headers);

  if (!subject.ok) {
    return subject;
  }

  const customHeaders = extractAllowlistedHeaders(headers);

  if (!customHeaders.ok) {
    return customHeaders;
  }

  const body = resolveValidatedBody(
    headers,
    rawMessage.subarray(split.bodyStart)
  );

  if (!body.ok) {
    return body;
  }

  const candidate = buildTransactionalCandidate({
    attachments: body.value.attachments,
    bcc: recipients.value.bcc,
    cc: recipients.value.cc,
    customHeaders: customHeaders.value,
    fromEmail: sender.value.fromEmail,
    fromName: sender.value.fromName,
    html: body.value.html,
    replyTo: parsedReplyTo.value[0]?.email,
    subject: subject.value,
    to: recipients.value.to,
  });

  const validated = decodeTransactionalInput(candidate);

  if (Result.isFailure(validated)) {
    return failParse(554, "5.6.0", "Message failed transactional validation");
  }

  return okParse<ParsedSmtpMessage>({
    payload: validated.success,
    text: body.value.text,
  });
};
