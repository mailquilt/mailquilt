/** @public */
export { createMailquiltClient, MailquiltClient } from "./client.ts";

/** @public */
export type {
  FetchLike,
  MailquiltClientOptions,
  RawRequestBody,
  RawRequestOptions,
  RequestOptions,
} from "./client.ts";

/** @public */
export {
  hasErrorTag,
  isMailquiltApiError,
  MailquiltApiError,
  RETRYABLE_STATUS_CODES,
} from "./errors.ts";

/** @public */
export type { MailquiltApiErrorInit, MailquiltErrorCode } from "./errors.ts";

/** @public */
export {
  OPERATION_DESCRIPTORS,
  TAG_OPERATIONS,
} from "./generated/operations.ts";

/** @public */
export type {
  MailquiltResources,
  OperationDescriptor,
  OperationMethod,
} from "./generated/operations.ts";

/** @public */
export type * from "./generated/types.ts";

/** @public */
export type {
  JsonObject,
  JsonValue,
  QueryParams,
  QueryParamValue,
} from "./json.ts";

/** @public */
export { paginateCursor } from "./pagination.ts";

/** @public */
export type { CursorPage, PaginateCursorOptions } from "./pagination.ts";

/** @public */
export {
  MAILQUILT_WEBHOOK_HEADERS,
  signOutboundWebhookPayload,
  signWebhookPayload,
  verifyOutboundWebhookSignature,
  verifyWebhookSignature,
} from "./webhooks.ts";

/** @public */
export type {
  VerifyOutboundWebhookOptions,
  VerifyOutboundWebhookResult,
  VerifyWebhookSignatureOptions,
  VerifyWebhookSignatureResult,
} from "./webhooks.ts";
