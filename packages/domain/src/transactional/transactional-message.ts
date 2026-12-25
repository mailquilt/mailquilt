import { Schema } from "effect";

import {
  CampaignHtml,
  CampaignSubject,
} from "../campaigns/campaign-content.ts";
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
import { noNulCharacters } from "../shared/no-nul-characters.ts";

/** How many hours an `Idempotency-Key` deduplicates Transactional Message sends per Organization (ADR 0025). */
export const TRANSACTIONAL_IDEMPOTENCY_TTL_HOURS = 24;

/** How many minutes a verified Sending Domain DNS check is cached for Transactional Messages (ADR 0025). */
export const TRANSACTIONAL_DNS_CACHE_TTL_MINUTES = 15;

const MAX_IDEMPOTENCY_KEY_LENGTH = 255;

const MAX_TRANSACTIONAL_VARIABLES = 100;

const MAX_TRANSACTIONAL_VARIABLE_KEY_LENGTH = 100;

const MAX_TRANSACTIONAL_VARIABLE_VALUE_LENGTH = 4096;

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
  noNulCharacters
);

const isTransactionalVariableKey = Schema.is(TransactionalVariableKey);

const TransactionalVariableValue = Schema.NullOr(
  Schema.Union([
    Schema.String.check(
      Schema.isMaxLength(MAX_TRANSACTIONAL_VARIABLE_VALUE_LENGTH, {
        message: `Variable values are at most ${MAX_TRANSACTIONAL_VARIABLE_VALUE_LENGTH} characters.`,
      }),
      noNulCharacters
    ),
    Schema.Finite,
    Schema.Boolean,
  ])
);

const TransactionalVariables = Schema.Record(
  Schema.String,
  TransactionalVariableValue
).check(
  Schema.makeFilter(
    (variables) =>
      Object.keys(variables).every((key) => isTransactionalVariableKey(key)),
    {
      message: `Variable keys must be non-empty, at most ${MAX_TRANSACTIONAL_VARIABLE_KEY_LENGTH} characters, and contain no NUL characters.`,
    }
  ),
  Schema.makeFilter(
    (variables) => Object.keys(variables).length <= MAX_TRANSACTIONAL_VARIABLES,
    {
      message: `Provide at most ${MAX_TRANSACTIONAL_VARIABLES} variables.`,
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
