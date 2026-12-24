import {
  AutomationRunIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
  StepIdSchema,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import type {
  AutomationRunId,
  CampaignId,
  ContactId,
  OrganizationId,
  StepId,
  TransactionalMessageId,
} from "@repo/domain";
import { Effect, Schema } from "effect";

import { InvalidToken } from "../../security/invalid-token.ts";
import { SignedTokens } from "../../security/signed-tokens.ts";

/** Header carrying a signed SMTP delivery feedback token containing IDs only. */
export const SMTP_FEEDBACK_HEADER = "X-Mailquilt-Feedback";

/** Identifies which Mailquilt send an async SMTP bounce or complaint belongs to. */
export type DeliveryFeedbackTarget =
  | {
      readonly kind: "campaign";
      readonly campaignId: CampaignId;
      readonly contactId: ContactId;
    }
  | {
      readonly kind: "automation";
      readonly automationRunId: AutomationRunId;
      readonly automationStepId: StepId;
      readonly contactId: ContactId;
    }
  | {
      readonly kind: "transactional";
      readonly messageId: TransactionalMessageId;
    }
  | {
      readonly kind: "confirmation";
      readonly contactId: ContactId;
    };

interface VerifiedSmtpFeedbackTarget {
  readonly organizationId: OrganizationId;
  readonly target: DeliveryFeedbackTarget;
}

const CampaignPayload = Schema.Tuple([
  Schema.Literal("c"),
  OrganizationIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
]);

const AutomationPayload = Schema.Tuple([
  Schema.Literal("a"),
  OrganizationIdSchema,
  AutomationRunIdSchema,
  StepIdSchema,
  ContactIdSchema,
]);

const TransactionalPayload = Schema.Tuple([
  Schema.Literal("t"),
  OrganizationIdSchema,
  TransactionalMessageIdSchema,
]);

const ConfirmationPayload = Schema.Tuple([
  Schema.Literal("f"),
  OrganizationIdSchema,
  ContactIdSchema,
]);

const decodeCampaignPayload = Schema.decodeUnknownEffect(CampaignPayload);

const decodeAutomationPayload = Schema.decodeUnknownEffect(AutomationPayload);

const decodeTransactionalPayload =
  Schema.decodeUnknownEffect(TransactionalPayload);

const decodeConfirmationPayload =
  Schema.decodeUnknownEffect(ConfirmationPayload);

const encodeTargetPayload = (
  organizationId: OrganizationId,
  target: DeliveryFeedbackTarget
) => {
  if (target.kind === "campaign") {
    return `c.${organizationId}.${target.campaignId}.${target.contactId}`;
  }

  if (target.kind === "automation") {
    return `a.${organizationId}.${target.automationRunId}.${target.automationStepId}.${target.contactId}`;
  }

  if (target.kind === "transactional") {
    return `t.${organizationId}.${target.messageId}`;
  }

  return `f.${organizationId}.${target.contactId}`;
};

/**
 * Signs an `smtp-bounce` token for the given Organization and send target so
 * async SMTP bounce/complaint correlation trusts only IDs signed by this install.
 */
export const signSmtpFeedbackToken = (
  organizationId: OrganizationId,
  target: DeliveryFeedbackTarget
) =>
  Effect.gen(function* signFeedbackToken() {
    const tokens = yield* SignedTokens;

    return yield* tokens.sign(
      "smtp-bounce",
      encodeTargetPayload(organizationId, target)
    );
  });

/**
 * Verifies and decodes an `smtp-bounce` token, failing with `InvalidToken`
 * on any invalid signature, wrong purpose, or malformed payload.
 */
export const verifySmtpFeedbackToken = (token: string) =>
  Effect.gen(function* verifyFeedbackToken() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("smtp-bounce", token);
    const parts = payload.split(".");
    const [tag] = parts;

    if (tag === "c") {
      const [, organizationId, campaignId, contactId] =
        yield* decodeCampaignPayload(parts).pipe(
          Effect.mapError(() => new InvalidToken())
        );

      return {
        organizationId,
        target: {
          campaignId,
          contactId,
          kind: "campaign",
        },
      } satisfies VerifiedSmtpFeedbackTarget;
    }

    if (tag === "a") {
      const [, organizationId, automationRunId, automationStepId, contactId] =
        yield* decodeAutomationPayload(parts).pipe(
          Effect.mapError(() => new InvalidToken())
        );

      return {
        organizationId,
        target: {
          automationRunId,
          automationStepId,
          contactId,
          kind: "automation",
        },
      } satisfies VerifiedSmtpFeedbackTarget;
    }

    if (tag === "t") {
      const [, organizationId, messageId] = yield* decodeTransactionalPayload(
        parts
      ).pipe(Effect.mapError(() => new InvalidToken()));

      return {
        organizationId,
        target: {
          kind: "transactional",
          messageId,
        },
      } satisfies VerifiedSmtpFeedbackTarget;
    }

    if (tag === "f") {
      const [, organizationId, contactId] = yield* decodeConfirmationPayload(
        parts
      ).pipe(Effect.mapError(() => new InvalidToken()));

      return {
        organizationId,
        target: {
          contactId,
          kind: "confirmation",
        },
      } satisfies VerifiedSmtpFeedbackTarget;
    }

    return yield* new InvalidToken();
  });

/** Trims whitespace and strips one or more leading `<` / trailing `>` brackets from a `Message-ID`. */
export const normalizeMessageId = (raw: string) => {
  const trimmed = raw.trim();
  let start = 0;
  let end = trimmed.length;

  while (start < end && trimmed[start] === "<") {
    start += 1;
  }

  while (end > start && trimmed[end - 1] === ">") {
    end -= 1;
  }

  return trimmed.slice(start, end).trim();
};

/**
 * Returns deduplicated bare and angle-bracketed lookup candidates for a raw
 * `Message-ID`, or an empty list when normalization yields an empty string.
 */
export const messageIdCandidates = (raw: string) => {
  const normalized = normalizeMessageId(raw);

  if (normalized.length === 0) {
    const empty: readonly string[] = [];

    return empty;
  }

  const candidates: readonly string[] = [normalized, `<${normalized}>`];

  return candidates;
};
