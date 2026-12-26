import {
  ContactSearch,
  IdempotencyKey,
  SendTransactionalMessageInput,
  TemplateIdSchema,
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
  OrganizationSuspendedError,
  PlanVolumeLimitReachedError,
  ProviderConnectionNotFoundError,
  RateLimitedError,
  RecipientSuppressedError,
  SendingDomainNotReadyError,
  SendingDomainRequiredError,
  SignInRequiredError,
  TemplateNotFoundError,
  TemplateVariablesInvalidError,
  TransactionalMessageNotFoundError,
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

/**
 * Single-recipient Transactional Messages (`trx_…`, ADR 0025): validated
 * synchronously (suspension, 24-hour `Idempotency-Key`, bounce/complaint
 * Suppressions, and 15-minute cached Sending Domain DKIM/DMARC), persisted,
 * and queued onto the high-priority `send-transactional` queue before
 * returning `202 Accepted`.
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
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationSuspendedError,
          BillingAccountReadOnlyError,
          PlanVolumeLimitReachedError,
          InsufficientScopeError,
          ProviderConnectionNotFoundError,
          TemplateNotFoundError,
          TemplateVariablesInvalidError,
          InvalidTemplateContentError,
          RecipientSuppressedError,
          SendingDomainRequiredError,
          SendingDomainNotReadyError,
          DnsLookupFailedError,
          RateLimitedError,
        ],
        headers: transactionalSendHeaders,
        params: organizationParams,
        payload: SendTransactionalMessageInput,
        success: TransactionalMessageAccepted.pipe(HttpApiSchema.status(202)),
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
          InsufficientScopeError,
          TransactionalMessageNotFoundError,
          RateLimitedError,
        ],
        params: transactionalMessageParams,
        success: TransactionalMessage,
      }
    )
  ) {}
