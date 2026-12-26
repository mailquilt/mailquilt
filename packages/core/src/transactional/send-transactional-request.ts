import type { SendTransactionalMessagePayload, TemplateId } from "@repo/domain";
import {
  InvalidTemplateContent,
  normalizeSenderName,
  ProviderConnectionNotFound,
  RecipientSuppressed,
  renderMergeTagsHtml,
  renderMergeTagsSubject,
  TemplateVariablesInvalid,
  TRANSACTIONAL_IDEMPOTENCY_TTL_HOURS,
  validateTemplateVariables,
} from "@repo/domain";
import { DateTime, Effect, Option, Result } from "effect";

import { requireSoftBufferVolumeAvailable } from "../billing/billing.ts";
import { currentOrganizationId } from "../organizations/current-organization.ts";
import { requireOrganizationNotSuspended } from "../organizations/organizations.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { Queue } from "../queue/queue.ts";
import { requireReadySendingDomainCached } from "../sending-domains/sending-domains.ts";
import { plainTextOf } from "../shared/plain-text.ts";
import { Templates } from "../templates/templates.ts";
import { SendTransactionalMessage } from "./send-transactional-message.ts";
import { TransactionalMessages } from "./transactional-messages.ts";

/**
 * Validates a Transactional Message synchronously (suspension, 24h idempotency,
 * Provider Connection, Template/inline content + merge-tag rendering,
 * bounce/complaint Suppressions, and 15-minute cached Sending Domain DNS),
 * persists `transactional_messages`, and enqueues `SendTransactionalMessage`
 * onto `send-transactional` in one transaction (ADR 0025).
 */
export const sendTransactionalMessageRequest = (
  input: SendTransactionalMessagePayload,
  idempotencyKey?: string
) =>
  Effect.gen(function* acceptTransactionalMessage() {
    yield* requireOrganizationNotSuspended;

    const messages = yield* TransactionalMessages;
    const now = yield* DateTime.now;

    if (idempotencyKey !== undefined) {
      const existing = yield* messages.findByIdempotencyKey(
        idempotencyKey,
        now
      );

      if (Option.isSome(existing)) {
        return existing.value;
      }
    }

    yield* requireSoftBufferVolumeAvailable;

    const connections = yield* ProviderConnections;
    const templates = yield* Templates;

    const loadConnection =
      input.providerConnectionId === undefined
        ? connections.defaultForTransactional.pipe(
            Effect.flatMap(
              Option.match({
                onNone: () => Effect.fail(new ProviderConnectionNotFound()),
                onSome: Effect.succeed,
              })
            )
          )
        : connections.get(input.providerConnectionId);

    const loadTemplate =
      input.templateId === undefined
        ? Effect.succeed(null)
        : templates.getForTransactionalSend(input.templateId);

    const { connectionResult, suppression, templateResult } = yield* Effect.all(
      {
        connectionResult: Effect.result(loadConnection),
        suppression: messages.findBlockingSuppression(input.to),
        templateResult: Effect.result(loadTemplate),
      },
      { concurrency: "unbounded" }
    );

    if (Result.isFailure(connectionResult)) {
      return yield* connectionResult.failure;
    }

    const connection = connectionResult.success;

    const fromEmail = input.fromEmail ?? connection.from.email;

    const fromName =
      input.fromName === undefined
        ? connection.from.name
        : normalizeSenderName(input.fromName);

    const replyTo = input.replyTo ?? null;

    let rawSubject: string;
    let rawHtml: string;
    let templateId: TemplateId | null = null;

    if (input.templateId === undefined) {
      rawSubject = input.subject;
      rawHtml = input.html;
    } else {
      if (Result.isFailure(templateResult)) {
        return yield* templateResult.failure;
      }

      const template = templateResult.success;

      if (template === null) {
        return yield* Effect.die(
          new Error("Expected template lookup result for templateId")
        );
      }

      const variableCheck = validateTemplateVariables(
        template.requiredVariables,
        input.variables
      );

      if (!variableCheck.ok) {
        return yield* new TemplateVariablesInvalid({
          detail: variableCheck.detail,
          invalid: variableCheck.invalid,
          missing: variableCheck.missing,
        });
      }

      const chosenSubject = input.subject ?? template.subject;

      if (chosenSubject === null) {
        return yield* new InvalidTemplateContent({
          detail:
            "Enter a subject for the transactional message, or set a default subject on the template.",
        });
      }

      rawSubject = chosenSubject;
      rawHtml = template.html;
      templateId = template.id;
    }

    const mergeContext = {
      email: input.to,
      variables: input.variables,
    };

    const subject = renderMergeTagsSubject(rawSubject, mergeContext).trim();

    if (subject.length === 0) {
      return yield* new InvalidTemplateContent({
        detail: "The rendered subject cannot be empty.",
      });
    }

    const html = renderMergeTagsHtml(rawHtml, mergeContext);
    const text = plainTextOf(html);

    if (Option.isSome(suppression)) {
      return yield* new RecipientSuppressed({ reason: suppression.value });
    }

    yield* requireReadySendingDomainCached(fromEmail);

    const organizationId = yield* currentOrganizationId;
    const queue = yield* Queue;
    const acceptedAt = yield* DateTime.now;

    const idempotencyExpiresAt =
      idempotencyKey === undefined
        ? null
        : DateTime.add(acceptedAt, {
            hours: TRANSACTIONAL_IDEMPOTENCY_TTL_HOURS,
          });

    return yield* messages.createAndEnqueue(
      {
        fromEmail,
        fromName,
        html,
        idempotencyExpiresAt,
        idempotencyKey: idempotencyKey ?? null,
        now: acceptedAt,
        providerConnectionId: connection.id,
        replyTo,
        subject,
        templateId,
        text,
        toEmail: input.to,
      },
      (messageId) =>
        queue.enqueue([
          new SendTransactionalMessage({ messageId, organizationId }),
        ])
    );
  });
