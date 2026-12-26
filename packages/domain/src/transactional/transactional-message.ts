import { Schema } from "effect";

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
  "queued",
  "sending",
  "sent",
  "failed",
]);

export type TransactionalMessageStatus =
  typeof TransactionalMessageStatusSchema.Type;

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
  fromEmail: Schema.optionalKey(MailAddress),
  fromName: Schema.optionalKey(SenderNameInput),
  providerConnectionId: Schema.optionalKey(ProviderConnectionIdSchema),
  replyTo: Schema.optionalKey(Schema.NullOr(MailAddress)),
  to: MailAddress,
  variables: Schema.optionalKey(TransactionalVariables),
};

const SendTemplateTransactionalMessage = Schema.Struct({
  ...transactionalSendBasics,
  html: Schema.optionalKey(Schema.Never),
  subject: Schema.optionalKey(CampaignSubject),
  templateId: TemplateIdSchema,
});

const SendInlineTransactionalMessage = Schema.Struct({
  ...transactionalSendBasics,
  html: CampaignHtml,
  subject: CampaignSubject,
  templateId: Schema.optionalKey(Schema.Never),
});

/**
 * Request body for `POST /api/organizations/:organizationId/transactional/send`:
 * either a `templateId` (with optional `subject` override and `variables`) or
 * inline `subject` and `html` (with optional `variables`).
 */
export const SendTransactionalMessageInput = Schema.Union([
  SendTemplateTransactionalMessage,
  SendInlineTransactionalMessage,
]);

export type SendTransactionalMessagePayload =
  typeof SendTransactionalMessageInput.Type;

const RenderedTransactionalSubject = Schema.String.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(MAX_MERGE_TAG_SUBJECT_LENGTH),
  noNulCharacters
);

/**
 * Delivery status, timestamps, and failure or feedback details for one
 * Transactional Message (`trx_…`).
 */
export class TransactionalMessage extends Schema.Class<TransactionalMessage>(
  "TransactionalMessage"
)({
  complainedAt: Schema.NullOr(Schema.DateTimeUtc),
  createdAt: Schema.DateTimeUtc,
  failedAt: Schema.NullOr(Schema.DateTimeUtc),
  failureDetail: Schema.NullOr(Schema.String),
  failureReason: Schema.NullOr(SendFailureReasonSchema),
  from: Sender,
  hardBouncedAt: Schema.NullOr(Schema.DateTimeUtc),
  id: TransactionalMessageIdSchema,
  providerConnectionId: Schema.NullOr(ProviderConnectionIdSchema),
  providerMessageId: Schema.NullOr(Schema.String),
  replyTo: Schema.NullOr(MailAddress),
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
  status: TransactionalMessageStatusSchema,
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
