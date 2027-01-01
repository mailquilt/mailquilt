import {
  ContactSearch,
  IdempotencyKey,
  RescheduleTransactionalMessageInput,
  SendTransactionalBatchInput,
  SendTransactionalMessageInput,
  TemplateIdSchema,
  TransactionalBatchAccepted,
  TransactionalMessage,
  TransactionalMessageAccepted,
  TransactionalMessageIdSchema,
  TransactionalMessagePage,
  TransactionalMessageStatusSchema,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingAccountReadOnlyError,
  DnsLookupFailedError,
  InsufficientScopeError,
  InvalidTemplateContentError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  OrganizationSuspendedError,
  PlanVolumeLimitReachedError,
  ProviderConnectionNotFoundError,
  RateLimitedError,
  RecipientSuppressedError,
  ScheduleInPastError,
  SendingDomainNotReadyError,
  SendingDomainRequiredError,
  SignInRequiredError,
  TemplateNotFoundError,
  TemplateVariablesInvalidError,
  TransactionalBodyRedactedError,
  TransactionalMessageNotFailedError,
  TransactionalMessageNotFoundError,
  TransactionalMessageNotScheduledError,
  TransactionalScheduleTooFarError,
} from "./errors.ts";
import { organizationParams, singleCursorFilter } from "./params.ts";

const TransactionalMessageQuery = Schema.Struct({
  after: Schema.optionalKey(TransactionalMessageIdSchema),
  before: Schema.optionalKey(TransactionalMessageIdSchema),
  search: Schema.optionalKey(ContactSearch),
  status: Schema.optionalKey(TransactionalMessageStatusSchema),
  templateId: Schema.optionalKey(TemplateIdSchema),
}).check(singleCursorFilter);

const transactionalMessageParams = {
  ...organizationParams,
  messageId: TransactionalMessageIdSchema,
};

const transactionalSendHeaders = {
  "idempotency-key": Schema.optionalKey(IdempotencyKey),
};

const transactionalSendErrors = [
  SignInRequiredError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  OrganizationSuspendedError,
  BillingAccountReadOnlyError,
  PlanVolumeLimitReachedError,
  InsufficientScopeError,
  ProviderConnectionNotFoundError,
  TemplateNotFoundError,
  TemplateVariablesInvalidError,
  InvalidTemplateContentError,
  RecipientSuppressedError,
  ScheduleInPastError,
  TransactionalScheduleTooFarError,
  SendingDomainRequiredError,
  SendingDomainNotReadyError,
  DnsLookupFailedError,
  RateLimitedError,
] as const;

/**
 * Transactional Messages (`trx_…`, ADR 0025, ADR 0037): validated synchronously
 * (suspension, optional 24-hour `Idempotency-Key`, Template or inline Liquid
 * rendering, attachments & inline CIDs, `cc`/`bcc`, safe custom headers,
 * bounce/complaint Suppressions, and 15-minute cached Sending Domain DNS),
 * persisted, and queued or scheduled onto `send-transactional` before returning
 * `202 Accepted`. Supports batch sends (`send-batch`), scheduling with
 * reschedule/cancel, sandbox dry-run mode, configurable `0–365 day` body
 * retention with immediate 0-day redact-on-delivery, and 1-click replay.
 */
export class TransactionalApi extends HttpApiGroup.make("transactional")
  .add(
    HttpApiEndpoint.get(
      "list",
      "/organizations/:organizationId/transactional",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
        ],
        params: organizationParams,
        query: TransactionalMessageQuery,
        success: TransactionalMessagePage,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "send",
      "/organizations/:organizationId/transactional/send",
      {
        error: transactionalSendErrors,
        headers: transactionalSendHeaders,
        params: organizationParams,
        payload: SendTransactionalMessageInput,
        success: TransactionalMessageAccepted.pipe(HttpApiSchema.status(202)),
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "sendBatch",
      "/organizations/:organizationId/transactional/send-batch",
      {
        error: transactionalSendErrors,
        params: organizationParams,
        payload: SendTransactionalBatchInput,
        success: TransactionalBatchAccepted.pipe(HttpApiSchema.status(202)),
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "get",
      "/organizations/:organizationId/transactional/:messageId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          TransactionalMessageNotFoundError,
          RateLimitedError,
        ],
        params: transactionalMessageParams,
        success: TransactionalMessage,
      }
    )
  )
  .add(
    HttpApiEndpoint.patch(
      "reschedule",
      "/organizations/:organizationId/transactional/:messageId/schedule",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          OrganizationSuspendedError,
          BillingAccountReadOnlyError,
          InsufficientScopeError,
          TransactionalMessageNotFoundError,
          TransactionalMessageNotScheduledError,
          ScheduleInPastError,
          TransactionalScheduleTooFarError,
          RateLimitedError,
        ],
        params: transactionalMessageParams,
        payload: RescheduleTransactionalMessageInput,
        success: TransactionalMessage,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "cancel",
      "/organizations/:organizationId/transactional/:messageId/cancel",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          TransactionalMessageNotFoundError,
          TransactionalMessageNotScheduledError,
          RateLimitedError,
        ],
        params: transactionalMessageParams,
        success: TransactionalMessage,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "replay",
      "/organizations/:organizationId/transactional/:messageId/replay",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          OrganizationSuspendedError,
          BillingAccountReadOnlyError,
          PlanVolumeLimitReachedError,
          InsufficientScopeError,
          ProviderConnectionNotFoundError,
          TemplateNotFoundError,
          RecipientSuppressedError,
          SendingDomainRequiredError,
          SendingDomainNotReadyError,
          DnsLookupFailedError,
          TransactionalMessageNotFoundError,
          TransactionalMessageNotFailedError,
          TransactionalBodyRedactedError,
          RateLimitedError,
        ],
        params: transactionalMessageParams,
        success: TransactionalMessageAccepted.pipe(HttpApiSchema.status(202)),
      }
    )
  ) {}
