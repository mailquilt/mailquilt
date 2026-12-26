import { Schema, SchemaTransformation } from "effect";

import {
  CampaignHtml,
  CampaignSubject,
  utf8ByteLength,
} from "../campaigns/campaign-content.ts";
import { isForbiddenLiquidKey } from "../campaigns/liquid-ast.ts";
import { MAX_MERGE_TAG_SUBJECT_LENGTH } from "../campaigns/merge-tags.ts";
import {
  ProviderConnectionIdSchema,
  TemplateIdSchema,
  TransactionalMessageIdSchema,
} from "../ids.ts";
import { TransactionalBodyRetentionDays } from "../organizations/organization.ts";
import {
  MailAddress,
  Sender,
  SenderNameInput,
} from "../providers/provider-connection.ts";
import { SendFailureReasonSchema } from "../providers/provider-errors.ts";
import { Count } from "../shared/count.ts";
import {
  hasNoNulCharacters,
  noNulCharacters,
} from "../shared/no-nul-characters.ts";

/** How many hours an `Idempotency-Key` deduplicates Transactional Message sends per Organization (ADR 0025). */
export const TRANSACTIONAL_IDEMPOTENCY_TTL_HOURS = 24;

/** How many minutes a verified Sending Domain DNS check is cached for Transactional Messages (ADR 0025). */
export const TRANSACTIONAL_DNS_CACHE_TTL_MINUTES = 15;

const MAX_TRANSACTIONAL_ATTACHMENTS = 10;

const MAX_TRANSACTIONAL_ATTACHMENTS_TOTAL_BYTES = 10 * 1024 * 1024;

const MAX_TRANSACTIONAL_ATTACHMENT_FILENAME_LENGTH = 255;

const MAX_TRANSACTIONAL_ATTACHMENT_CONTENT_ID_LENGTH = 255;

const MAX_TRANSACTIONAL_TOTAL_RECIPIENTS = 50;

const MAX_TRANSACTIONAL_CUSTOM_HEADERS = 10;

const MAX_TRANSACTIONAL_HEADER_NAME_LENGTH = 64;

const MAX_TRANSACTIONAL_HEADER_VALUE_LENGTH = 1000;

/** Maximum number of days ahead a Transactional Message may be scheduled via `sendAt`. */
export const MAX_TRANSACTIONAL_SCHEDULE_AHEAD_DAYS = 30;

const MAX_TRANSACTIONAL_BATCH_SIZE = 100;

const MAX_IDEMPOTENCY_KEY_LENGTH = 255;

const MAX_TRANSACTIONAL_VARIABLES = 100;

const MAX_TRANSACTIONAL_VARIABLE_KEY_LENGTH = 100;

const MAX_TRANSACTIONAL_VARIABLE_VALUE_LENGTH = 4096;

/** Maximum nesting depth for structured Transactional Message `variables` (root = 1). */
export const MAX_TRANSACTIONAL_VARIABLE_DEPTH = 4;

/** Maximum elements per array inside Transactional Message `variables`. */
export const MAX_TRANSACTIONAL_VARIABLE_ARRAY_LENGTH = 100;

/** Maximum total object keys across all nesting levels in Transactional Message `variables`. */
export const MAX_TRANSACTIONAL_VARIABLE_TOTAL_KEYS = 2000;

/** Maximum total JSON nodes (objects, arrays, and scalars) across Transactional Message `variables`. */
export const MAX_TRANSACTIONAL_VARIABLE_TOTAL_NODES = 10_000;

/** Maximum UTF-8 JSON serialized byte size of Transactional Message `variables` (64 KiB). */
export const MAX_TRANSACTIONAL_VARIABLES_BYTES = 64 * 1024;

const HEADER_PRINTABLE_ASCII = /^[\u0020-\u007E]+$/u;

const ATTACHMENT_MIME_TYPE_PATTERN =
  /^[a-z0-9][a-z0-9.+-]{0,63}\/[a-z0-9][a-z0-9.+-]{0,63}$/u;

const ATTACHMENT_CONTENT_ID_PATTERN = /^[A-Za-z0-9._@+-]{1,255}$/u;

const STRICT_BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/u;

const hasControlChar = (value: string) => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.codePointAt(i) ?? 0;

    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }

  return false;
};

const SAFE_X_HEADER_PATTERN = /^x-[a-z0-9-]{1,62}$/u;

const ALLOWED_STANDARD_HEADERS = new Set(["in-reply-to", "references"]);

const FORBIDDEN_X_HEADER_PREFIXES = [
  "x-mailquilt-",
  "x-ses-",
  "x-mailgun-",
  "x-pm-",
  "x-sg-",
] as const;

const FORBIDDEN_EXACT_X_HEADERS = new Set(["x-smtpapi"]);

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

/**
 * Caller-supplied `Idempotency-Key` HTTP header value for Transactional
 * Message deduplication: trimmed printable ASCII, 1 to 255 characters.
 */
export const IdempotencyKey = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Idempotency-Key cannot be empty." }),
  Schema.isMaxLength(MAX_IDEMPOTENCY_KEY_LENGTH, {
    message: `Idempotency-Key is at most ${MAX_IDEMPOTENCY_KEY_LENGTH} characters.`,
  }),
  Schema.isPattern(HEADER_PRINTABLE_ASCII, {
    message: "Idempotency-Key must use printable ASCII characters.",
  })
);

/** Delivery lifecycle state of a Transactional Message. */
export const TransactionalMessageStatusSchema = Schema.Literals([
  "scheduled",
  "queued",
  "sending",
  "sent",
  "failed",
  "cancelled",
  "sandbox",
]);

export type TransactionalMessageStatus =
  typeof TransactionalMessageStatusSchema.Type;

const TransactionalAttachmentDispositionSchema = Schema.Literals([
  "attachment",
  "inline",
]);

/** Computes the exact decoded byte length of a validated base64 string. */
export const decodedBase64ByteLength = (base64: string) => {
  if (
    base64.length === 0 ||
    base64.length % 4 !== 0 ||
    !STRICT_BASE64_PATTERN.test(base64)
  ) {
    return -1;
  }

  let padding = 0;

  if (base64.endsWith("==")) {
    padding = 2;
  } else if (base64.endsWith("=")) {
    padding = 1;
  }

  return (base64.length / 4) * 3 - padding;
};

const isSafeAttachmentFilename = (filename: string) => {
  if (
    filename.length === 0 ||
    filename.length > MAX_TRANSACTIONAL_ATTACHMENT_FILENAME_LENGTH ||
    hasControlChar(filename) ||
    filename.includes("/") ||
    filename.includes("\\") ||
    filename === "." ||
    filename === ".." ||
    filename.includes("..")
  ) {
    return false;
  }

  return true;
};

const AttachmentFilename = Schema.Trim.check(
  Schema.makeFilter(isSafeAttachmentFilename, {
    message: `Attachment filename must be 1–${MAX_TRANSACTIONAL_ATTACHMENT_FILENAME_LENGTH} characters with no path separators, traversal, or control characters.`,
  })
);

const AttachmentMimeType = Schema.Trim.pipe(
  Schema.decodeTo(
    Schema.String.check(
      Schema.isPattern(ATTACHMENT_MIME_TYPE_PATTERN, {
        message:
          "Attachment contentType must be a valid MIME type (type/subtype).",
      }),
      Schema.makeFilter((mime) => !BLOCKED_EXECUTABLE_MIME_TYPES.has(mime), {
        message: "Executable attachment MIME types are not allowed.",
      })
    ),
    SchemaTransformation.toLowerCase()
  )
);

const AttachmentContentId = Schema.Trim.check(
  Schema.isNonEmpty({
    message: "Inline attachment contentId cannot be empty.",
  }),
  Schema.isMaxLength(MAX_TRANSACTIONAL_ATTACHMENT_CONTENT_ID_LENGTH, {
    message: `contentId is at most ${MAX_TRANSACTIONAL_ATTACHMENT_CONTENT_ID_LENGTH} characters.`,
  }),
  Schema.isPattern(ATTACHMENT_CONTENT_ID_PATTERN, {
    message:
      "contentId must contain only ASCII letters, digits, and . _ @ + - characters (without angle brackets or cid: prefix).",
  })
);

const AttachmentContentBase64 = Schema.String.check(
  Schema.makeFilter(
    (value) => {
      const bytes = decodedBase64ByteLength(value);

      return bytes >= 1 && bytes <= MAX_TRANSACTIONAL_ATTACHMENTS_TOTAL_BYTES;
    },
    {
      message:
        "Attachment contentBase64 must be non-empty standard base64 decoding to at most 10 MiB.",
    }
  )
);

const TransactionalAttachmentInput = Schema.Struct({
  contentBase64: AttachmentContentBase64,
  contentId: Schema.optionalKey(AttachmentContentId),
  contentType: AttachmentMimeType,
  disposition: Schema.optionalKey(TransactionalAttachmentDispositionSchema),
  filename: AttachmentFilename,
}).check(
  Schema.makeFilter(
    (item) => {
      const disposition = item.disposition ?? "attachment";

      if (disposition === "inline") {
        return item.contentId !== undefined;
      }

      return item.contentId === undefined;
    },
    {
      message:
        'Inline attachments require a contentId, and disposition "attachment" must omit contentId.',
    }
  )
);

export type TransactionalAttachmentInputValue =
  typeof TransactionalAttachmentInput.Type;

/** Normalized stored attachment payload persisted in `transactional_messages.attachments` until redacted. */
export const StoredTransactionalAttachment = Schema.Struct({
  contentBase64: AttachmentContentBase64,
  contentId: Schema.NullOr(AttachmentContentId),
  contentType: AttachmentMimeType,
  disposition: TransactionalAttachmentDispositionSchema,
  filename: AttachmentFilename,
  sizeBytes: Count,
});

export type StoredTransactionalAttachmentValue =
  typeof StoredTransactionalAttachment.Type;

/**
 * Redaction-safe attachment metadata persisted in
 * `transactional_messages.attachment_metadata` and returned on read endpoints
 * without exposing raw base64 bytes.
 */
export const TransactionalAttachmentMetadata = Schema.Struct({
  contentId: Schema.NullOr(AttachmentContentId),
  contentType: AttachmentMimeType,
  disposition: TransactionalAttachmentDispositionSchema,
  filename: AttachmentFilename,
  sizeBytes: Count,
});

export type TransactionalAttachmentMetadataValue =
  typeof TransactionalAttachmentMetadata.Type;

const hasUniqueInlineContentIds = (
  attachments: readonly TransactionalAttachmentInputValue[]
) => {
  const seen = new Set<string>();

  for (const attachment of attachments) {
    if (attachment.contentId === undefined) {
      continue;
    }

    const key = attachment.contentId.toLowerCase();

    if (seen.has(key)) {
      return false;
    }

    seen.add(key);
  }

  return true;
};

const totalAttachmentsDecodedBytes = (
  attachments: readonly TransactionalAttachmentInputValue[] | undefined
) => {
  if (attachments === undefined || attachments.length === 0) {
    return 0;
  }

  let total = 0;

  for (const attachment of attachments) {
    const bytes = decodedBase64ByteLength(attachment.contentBase64);

    if (bytes < 0) {
      return Number.POSITIVE_INFINITY;
    }

    total += bytes;
  }

  return total;
};

const TransactionalAttachmentsInput = Schema.Array(
  TransactionalAttachmentInput
).check(
  Schema.isMaxLength(MAX_TRANSACTIONAL_ATTACHMENTS, {
    message: `Provide at most ${MAX_TRANSACTIONAL_ATTACHMENTS} attachments.`,
  }),
  Schema.makeFilter(
    (items) =>
      totalAttachmentsDecodedBytes(items) <=
      MAX_TRANSACTIONAL_ATTACHMENTS_TOTAL_BYTES,
    {
      message: "Total decoded attachment size must be at most 10 MiB.",
    }
  ),
  Schema.makeFilter(hasUniqueInlineContentIds, {
    message: "Inline attachment contentId values must be unique per message.",
  })
);

/** Normalizes validated attachment inputs into stored payloads and redaction-safe metadata. */
export const normalizeTransactionalAttachments = (
  attachments: readonly TransactionalAttachmentInputValue[] | undefined
) => {
  const stored: StoredTransactionalAttachmentValue[] = [];
  const metadata: TransactionalAttachmentMetadataValue[] = [];

  if (attachments === undefined || attachments.length === 0) {
    return { metadata, stored };
  }

  for (const item of attachments) {
    const disposition = item.disposition ?? "attachment";

    const contentId =
      disposition === "inline" ? (item.contentId ?? null) : null;

    const sizeBytes = decodedBase64ByteLength(item.contentBase64);

    stored.push({
      contentBase64: item.contentBase64,
      contentId,
      contentType: item.contentType,
      disposition,
      filename: item.filename,
      sizeBytes,
    });
    metadata.push({
      contentId,
      contentType: item.contentType,
      disposition,
      filename: item.filename,
      sizeBytes,
    });
  }

  return { metadata, stored };
};

/**
 * Returns `true` iff `name` is on the safe non-spoofing custom header allowlist:
 * `In-Reply-To`, `References`, `X-Entity-Ref-ID`, or a custom `X-*` header
 * excluding Mailquilt (`X-Mailquilt-*`) and provider-reserved prefixes.
 */
export const isAllowedTransactionalHeaderName = (name: string) => {
  if (
    name.length === 0 ||
    name.length > MAX_TRANSACTIONAL_HEADER_NAME_LENGTH ||
    hasControlChar(name)
  ) {
    return false;
  }

  const lower = name.toLowerCase();

  if (ALLOWED_STANDARD_HEADERS.has(lower)) {
    return true;
  }

  if (!SAFE_X_HEADER_PATTERN.test(lower)) {
    return false;
  }

  if (FORBIDDEN_EXACT_X_HEADERS.has(lower)) {
    return false;
  }

  for (const prefix of FORBIDDEN_X_HEADER_PREFIXES) {
    if (lower.startsWith(prefix)) {
      return false;
    }
  }

  return true;
};

const isValidTransactionalHeaders = (
  headers: Readonly<Record<string, string>>
) => {
  const entries = Object.entries(headers);

  if (entries.length > MAX_TRANSACTIONAL_CUSTOM_HEADERS) {
    return false;
  }

  const seenLower = new Set<string>();

  for (const [name, value] of entries) {
    if (!isAllowedTransactionalHeaderName(name)) {
      return false;
    }

    const lower = name.toLowerCase();

    if (seenLower.has(lower)) {
      return false;
    }

    seenLower.add(lower);

    if (
      value.length === 0 ||
      value.length > MAX_TRANSACTIONAL_HEADER_VALUE_LENGTH ||
      value !== value.trim() ||
      !HEADER_PRINTABLE_ASCII.test(value)
    ) {
      return false;
    }
  }

  return true;
};

/**
 * Safe, non-spoofing custom email headers (`In-Reply-To`, `References`,
 * `X-Entity-Ref-ID`, and safe `X-*` headers excluding `X-Mailquilt-*` and
 * provider-reserved headers), with strict CR/LF/NUL rejection.
 */
export const TransactionalCustomHeaders = Schema.Record(
  Schema.String,
  Schema.String
)
  .annotate({
    description: `Up to ${MAX_TRANSACTIONAL_CUSTOM_HEADERS} safe custom headers (In-Reply-To, References, X-Entity-Ref-ID, or custom X-* headers excluding X-Mailquilt-* and provider-reserved prefixes). Printable ASCII only, no CR/LF/NUL.`,
  })
  .check(
    Schema.makeFilter(isValidTransactionalHeaders, {
      message: `Custom headers allow at most ${MAX_TRANSACTIONAL_CUSTOM_HEADERS} unique safe headers (In-Reply-To, References, or custom X-* excluding X-Mailquilt-* and provider prefixes) with trimmed printable ASCII values up to ${MAX_TRANSACTIONAL_HEADER_VALUE_LENGTH} characters.`,
    })
  );

const TransactionalRecipientList = Schema.Array(MailAddress).check(
  Schema.isMaxLength(MAX_TRANSACTIONAL_TOTAL_RECIPIENTS - 1, {
    message: `Provide at most ${MAX_TRANSACTIONAL_TOTAL_RECIPIENTS - 1} addresses in cc or bcc.`,
  })
);

/**
 * Deduplicates `cc` and `bcc` recipients case-insensitively against `to` and
 * each other (preserving first-seen casing: `to` > `cc` > `bcc`), returning
 * normalized `cc`, `bcc`, and combined `allRecipients` for Suppression checks.
 */
export const normalizeTransactionalRecipients = (
  to: string,
  cc?: readonly string[],
  bcc?: readonly string[]
) => {
  const seen = new Set<string>([to.toLowerCase()]);
  const normalizedCc: string[] = [];
  const normalizedBcc: string[] = [];

  for (const address of cc ?? []) {
    const key = address.toLowerCase();

    if (!seen.has(key)) {
      seen.add(key);
      normalizedCc.push(address);
    }
  }

  for (const address of bcc ?? []) {
    const key = address.toLowerCase();

    if (!seen.has(key)) {
      seen.add(key);
      normalizedBcc.push(address);
    }
  }

  return {
    allRecipients: [to, ...normalizedCc, ...normalizedBcc],
    bcc: normalizedBcc,
    cc: normalizedCc,
  } satisfies {
    readonly allRecipients: readonly string[];
    readonly bcc: readonly string[];
    readonly cc: readonly string[];
  };
};

const TransactionalVariableKey = Schema.String.check(
  Schema.isNonEmpty({ message: "Variable keys cannot be empty." }),
  Schema.isMaxLength(MAX_TRANSACTIONAL_VARIABLE_KEY_LENGTH, {
    message: `Variable keys are at most ${MAX_TRANSACTIONAL_VARIABLE_KEY_LENGTH} characters.`,
  }),
  noNulCharacters,
  Schema.makeFilter((key) => !isForbiddenLiquidKey(key), {
    message: "That variable key is reserved.",
  })
);

const isTransactionalVariableKey = Schema.is(TransactionalVariableKey);

const isString = Schema.is(Schema.String);
const isNumber = Schema.is(Schema.Number);
const isBoolean = Schema.is(Schema.Boolean);

const isPlainJsonObject = (
  value: Schema.Json
): value is Readonly<Record<string, Schema.Json>> =>
  value !== null &&
  !isString(value) &&
  !isNumber(value) &&
  !isBoolean(value) &&
  !Array.isArray(value);

const isValidScalarLeaf = (value: Schema.Json) => {
  if (value === null || isBoolean(value)) {
    return true;
  }

  if (isNumber(value)) {
    return Number.isFinite(value);
  }

  if (isString(value)) {
    return (
      value.length <= MAX_TRANSACTIONAL_VARIABLE_VALUE_LENGTH &&
      hasNoNulCharacters(value)
    );
  }

  return false;
};

interface VariableTreeWalkState {
  readonly seen: Set<object>;
  readonly stack: { readonly depth: number; readonly value: Schema.Json }[];
  totalKeys: number;
  totalNodes: number;
}

const pushTransactionalObjectChildren = (
  obj: Readonly<Record<string, Schema.Json>>,
  depth: number,
  state: VariableTreeWalkState
) => {
  if (state.seen.has(obj)) {
    return false;
  }

  state.seen.add(obj);

  const keys = Object.keys(obj);

  if (keys.length > MAX_TRANSACTIONAL_VARIABLES) {
    return false;
  }

  state.totalKeys += keys.length;

  if (state.totalKeys > MAX_TRANSACTIONAL_VARIABLE_TOTAL_KEYS) {
    return false;
  }

  for (const key of keys) {
    if (!isTransactionalVariableKey(key)) {
      return false;
    }

    const child = obj[key];

    if (child === undefined) {
      return false;
    }

    state.stack.push({ depth: depth + 1, value: child });
  }

  return true;
};

const isValidTransactionalVariablesTree = (
  root: Readonly<Record<string, Schema.Json>>
) => {
  if (Object.keys(root).length > MAX_TRANSACTIONAL_VARIABLES) {
    return false;
  }

  const walkState: VariableTreeWalkState = {
    seen: new Set<object>(),
    stack: [{ depth: 1, value: root }],
    totalKeys: 0,
    totalNodes: 0,
  };

  while (walkState.stack.length > 0) {
    const entry = walkState.stack.pop();

    if (entry === undefined) {
      continue;
    }

    walkState.totalNodes += 1;

    if (walkState.totalNodes > MAX_TRANSACTIONAL_VARIABLE_TOTAL_NODES) {
      return false;
    }

    const { depth, value } = entry;

    if (
      value === null ||
      isBoolean(value) ||
      isNumber(value) ||
      isString(value)
    ) {
      if (!isValidScalarLeaf(value)) {
        return false;
      }

      continue;
    }

    if (depth > MAX_TRANSACTIONAL_VARIABLE_DEPTH) {
      return false;
    }

    if (Array.isArray(value)) {
      if (
        walkState.seen.has(value) ||
        value.length > MAX_TRANSACTIONAL_VARIABLE_ARRAY_LENGTH
      ) {
        return false;
      }

      walkState.seen.add(value);

      for (const item of value) {
        walkState.stack.push({ depth: depth + 1, value: item });
      }

      continue;
    }

    if (
      !isPlainJsonObject(value) ||
      !pushTransactionalObjectChildren(value, depth, walkState)
    ) {
      return false;
    }
  }

  return true;
};

const transactionalVariablesBytes = (
  variables: Readonly<Record<string, Schema.Json>>
) => {
  const serialized = JSON.stringify(variables);

  return serialized === undefined ? 0 : utf8ByteLength(serialized);
};

const TransactionalVariables = Schema.Record(Schema.String, Schema.Json)
  .annotate({
    description: `Structured Liquid template variables: scalars, arrays (up to ${MAX_TRANSACTIONAL_VARIABLE_ARRAY_LENGTH} items), and nested objects up to depth ${MAX_TRANSACTIONAL_VARIABLE_DEPTH} (root = 1), at most ${MAX_TRANSACTIONAL_VARIABLES} keys per object, ${MAX_TRANSACTIONAL_VARIABLE_TOTAL_KEYS} total keys, ${MAX_TRANSACTIONAL_VARIABLE_TOTAL_NODES} total nodes, ${MAX_TRANSACTIONAL_VARIABLE_VALUE_LENGTH} chars per string, no NUL or prototype-reserved keys, max 64 KiB serialized UTF-8 JSON.`,
  })
  .check(
    Schema.makeFilter(
      (variables) =>
        Object.keys(variables).length <= MAX_TRANSACTIONAL_VARIABLES,
      {
        message: `Provide at most ${MAX_TRANSACTIONAL_VARIABLES} variables.`,
      }
    ),
    Schema.makeFilter(isValidTransactionalVariablesTree, {
      message: `Variables support scalars, arrays (up to ${MAX_TRANSACTIONAL_VARIABLE_ARRAY_LENGTH} items), and nested objects up to depth ${MAX_TRANSACTIONAL_VARIABLE_DEPTH} (max ${MAX_TRANSACTIONAL_VARIABLE_TOTAL_KEYS} keys, ${MAX_TRANSACTIONAL_VARIABLE_TOTAL_NODES} total nodes) with valid non-NUL keys and values.`,
    }),
    Schema.makeFilter(
      (variables) =>
        transactionalVariablesBytes(variables) <=
        MAX_TRANSACTIONAL_VARIABLES_BYTES,
      {
        message: "Variables must be at most 64 KiB when serialized as JSON.",
      }
    )
  );

export type TransactionalVariablesValue = typeof TransactionalVariables.Type;

const transactionalSendBasics = {
  attachments: Schema.optionalKey(TransactionalAttachmentsInput),
  bcc: Schema.optionalKey(TransactionalRecipientList),
  bodyRetentionDays: Schema.optionalKey(TransactionalBodyRetentionDays),
  cc: Schema.optionalKey(TransactionalRecipientList),
  fromEmail: Schema.optionalKey(MailAddress),
  fromName: Schema.optionalKey(SenderNameInput),
  headers: Schema.optionalKey(TransactionalCustomHeaders),
  providerConnectionId: Schema.optionalKey(ProviderConnectionIdSchema),
  replyTo: Schema.optionalKey(Schema.NullOr(MailAddress)),
  sandbox: Schema.optionalKey(Schema.Boolean),
  sendAt: Schema.optionalKey(Schema.DateTimeUtc),
  to: MailAddress,
  variables: Schema.optionalKey(TransactionalVariables),
};

const totalRecipientsWithinCap = Schema.makeFilter(
  (input: {
    readonly bcc?: readonly string[];
    readonly cc?: readonly string[];
  }) =>
    1 + (input.cc?.length ?? 0) + (input.bcc?.length ?? 0) <=
    MAX_TRANSACTIONAL_TOTAL_RECIPIENTS,
  {
    message: `Provide at most ${MAX_TRANSACTIONAL_TOTAL_RECIPIENTS} total recipients across to, cc, and bcc.`,
  }
);

const SendTemplateTransactionalMessage = Schema.Struct({
  ...transactionalSendBasics,
  html: Schema.optionalKey(Schema.Never),
  subject: Schema.optionalKey(CampaignSubject),
  templateId: TemplateIdSchema,
}).check(totalRecipientsWithinCap);

const SendInlineTransactionalMessage = Schema.Struct({
  ...transactionalSendBasics,
  html: CampaignHtml,
  subject: CampaignSubject,
  templateId: Schema.optionalKey(Schema.Never),
}).check(totalRecipientsWithinCap);

/**
 * Request body for `POST /api/organizations/:organizationId/transactional/send`:
 * either a `templateId` (with optional `subject` override and `variables`) or
 * inline `subject` and `html` (with optional `variables`), plus optional
 * `cc`/`bcc`, attachments & inline CID images, safe custom `headers`,
 * `sendAt` scheduling, `bodyRetentionDays`, and `sandbox` dry-run mode.
 */
export const SendTransactionalMessageInput = Schema.Union([
  SendTemplateTransactionalMessage,
  SendInlineTransactionalMessage,
]);

export type SendTransactionalMessagePayload =
  typeof SendTransactionalMessageInput.Type;

const SendTemplateBatchItem = Schema.Struct({
  ...transactionalSendBasics,
  html: Schema.optionalKey(Schema.Never),
  idempotencyKey: Schema.optionalKey(IdempotencyKey),
  subject: Schema.optionalKey(CampaignSubject),
  templateId: TemplateIdSchema,
}).check(totalRecipientsWithinCap);

const SendInlineBatchItem = Schema.Struct({
  ...transactionalSendBasics,
  html: CampaignHtml,
  idempotencyKey: Schema.optionalKey(IdempotencyKey),
  subject: CampaignSubject,
  templateId: Schema.optionalKey(Schema.Never),
}).check(totalRecipientsWithinCap);

const SendTransactionalBatchItemInput = Schema.Union([
  SendTemplateBatchItem,
  SendInlineBatchItem,
]);

/** Request body for `POST /api/organizations/:organizationId/transactional/send-batch` (1–100 messages). */
export const SendTransactionalBatchInput = Schema.Struct({
  messages: Schema.Array(SendTransactionalBatchItemInput).check(
    Schema.isMinLength(1, {
      message: "Provide at least 1 message in a batch.",
    }),
    Schema.isMaxLength(MAX_TRANSACTIONAL_BATCH_SIZE, {
      message: `Provide at most ${MAX_TRANSACTIONAL_BATCH_SIZE} messages per batch.`,
    }),
    Schema.makeFilter(
      (items) => {
        let total = 0;

        for (const item of items) {
          total += totalAttachmentsDecodedBytes(item.attachments);

          if (total > MAX_TRANSACTIONAL_ATTACHMENTS_TOTAL_BYTES) {
            return false;
          }
        }

        return true;
      },
      {
        message:
          "Combined decoded attachments across a batch must be at most 10 MiB.",
      }
    )
  ),
});

export type SendTransactionalBatchPayload =
  typeof SendTransactionalBatchInput.Type;

/** Request body for `PATCH /api/organizations/:organizationId/transactional/:messageId/schedule`. */
export const RescheduleTransactionalMessageInput = Schema.Struct({
  sendAt: Schema.DateTimeUtc,
});

const RenderedTransactionalSubject = Schema.String.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(MAX_MERGE_TAG_SUBJECT_LENGTH),
  noNulCharacters
);

/**
 * Delivery status, timestamps, metadata, and failure or feedback details for
 * one Transactional Message (`trx_…`). Never returns raw attachment bytes or
 * redacted bodies.
 */
export class TransactionalMessage extends Schema.Class<TransactionalMessage>(
  "TransactionalMessage"
)({
  attachments: Schema.Array(TransactionalAttachmentMetadata),
  bcc: Schema.Array(MailAddress),
  bodyRedactedAt: Schema.NullOr(Schema.DateTimeUtc),
  bodyRetentionDays: TransactionalBodyRetentionDays,
  cancelledAt: Schema.NullOr(Schema.DateTimeUtc),
  cc: Schema.Array(MailAddress),
  complainedAt: Schema.NullOr(Schema.DateTimeUtc),
  createdAt: Schema.DateTimeUtc,
  failedAt: Schema.NullOr(Schema.DateTimeUtc),
  failureDetail: Schema.NullOr(Schema.String),
  failureReason: Schema.NullOr(SendFailureReasonSchema),
  from: Sender,
  hardBouncedAt: Schema.NullOr(Schema.DateTimeUtc),
  headers: TransactionalCustomHeaders,
  id: TransactionalMessageIdSchema,
  providerConnectionId: Schema.NullOr(ProviderConnectionIdSchema),
  providerMessageId: Schema.NullOr(Schema.String),
  replayedFromMessageId: Schema.NullOr(TransactionalMessageIdSchema),
  replyTo: Schema.NullOr(MailAddress),
  sandbox: Schema.Boolean,
  scheduledFor: Schema.NullOr(Schema.DateTimeUtc),
  sentAt: Schema.NullOr(Schema.DateTimeUtc),
  softBouncedAt: Schema.NullOr(Schema.DateTimeUtc),
  status: TransactionalMessageStatusSchema,
  subject: RenderedTransactionalSubject,
  templateId: Schema.NullOr(TemplateIdSchema),
  to: MailAddress,
  updatedAt: Schema.DateTimeUtc,
}) {}

/**
 * Immediate `202 Accepted` response returned once a Transactional Message has
 * passed synchronous validation and been persisted and enqueued (ADR 0025).
 */
export class TransactionalMessageAccepted extends Schema.Class<TransactionalMessageAccepted>(
  "TransactionalMessageAccepted"
)({
  id: TransactionalMessageIdSchema,
  sandbox: Schema.Boolean,
  scheduledFor: Schema.NullOr(Schema.DateTimeUtc),
  status: TransactionalMessageStatusSchema,
}) {}

/**
 * Immediate `202 Accepted` response for a batch Transactional Message send,
 * preserving the input order of accepted items.
 */
export class TransactionalBatchAccepted extends Schema.Class<TransactionalBatchAccepted>(
  "TransactionalBatchAccepted"
)({
  messages: Schema.Array(TransactionalMessageAccepted),
}) {}

/**
 * One page of an Organization's Transactional Messages, newest first (ADR 0008,
 * ADR 0025). `total` counts every message the filters match, and `start` is
 * how many of them come before this page. `previous` and `next` are the
 * cursors for the pages either side, or null at either end.
 */
export class TransactionalMessagePage extends Schema.Class<TransactionalMessagePage>(
  "TransactionalMessagePage"
)({
  messages: Schema.Array(TransactionalMessage),
  next: Schema.NullOr(TransactionalMessageIdSchema),
  previous: Schema.NullOr(TransactionalMessageIdSchema),
  start: Count,
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
}) {}
