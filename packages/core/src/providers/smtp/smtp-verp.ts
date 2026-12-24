import {
  AutomationRunIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  StepIdSchema,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import type { OrganizationId, SmtpConnection } from "@repo/domain";
import { Effect, Schema } from "effect";

import { InvalidToken } from "../../security/invalid-token.ts";
import { SignedTokens } from "../../security/signed-tokens.ts";
import { decodeUtf8, encodeUtf8 } from "../../shared/utf8.ts";
import type { DeliveryFeedbackTarget } from "./smtp-feedback-token.ts";

const CROCKFORD_BASE32 = "0123456789abcdefghjkmnpqrstvwxyz";

const encodeBase32Bytes = (bytes: Uint8Array) => {
  let bits = 0;
  let value = 0;
  let output = "";

  for (const byte of bytes) {
    value = value * 256 + byte;
    bits += 8;

    while (bits >= 5) {
      bits -= 5;
      const divisor = 2 ** bits;
      output += CROCKFORD_BASE32[Math.floor(value / divisor) % 32] ?? "";
      value %= divisor;
    }
  }

  if (bits > 0) {
    output += CROCKFORD_BASE32[(value * 2 ** (5 - bits)) % 32] ?? "";
  }

  return output;
};

const decodeBase32Bytes = (encoded: string) => {
  let bits = 0;
  let value = 0;
  const out: number[] = [];

  for (const char of encoded) {
    const digit = CROCKFORD_BASE32.indexOf(char);

    if (digit === -1) {
      return null;
    }

    value = value * 32 + digit;
    bits += 5;

    if (bits >= 8) {
      bits -= 8;
      const divisor = 2 ** bits;
      out.push(Math.floor(value / divisor) % 256);
      value %= divisor;
    }
  }

  return new Uint8Array(out);
};

const stripTypePrefix = (id: string) => {
  const separator = id.indexOf("_");

  return separator === -1 ? id : id.slice(separator + 1);
};

const decodeCampaignId = Schema.decodeUnknownEffect(CampaignIdSchema);
const decodeContactId = Schema.decodeUnknownEffect(ContactIdSchema);
const decodeRunId = Schema.decodeUnknownEffect(AutomationRunIdSchema);
const decodeStepId = Schema.decodeUnknownEffect(StepIdSchema);

const decodeTransactionalId = Schema.decodeUnknownEffect(
  TransactionalMessageIdSchema
);

const encodeTarget = (target: DeliveryFeedbackTarget) => {
  if (target.kind === "campaign") {
    return `c.${stripTypePrefix(target.campaignId)}.${stripTypePrefix(target.contactId)}`;
  }

  if (target.kind === "automation") {
    const encodedStep = encodeBase32Bytes(encodeUtf8(target.automationStepId));

    return `a.${stripTypePrefix(target.automationRunId)}.${encodedStep}.${stripTypePrefix(target.contactId)}`;
  }

  if (target.kind === "transactional") {
    return `t.${stripTypePrefix(target.messageId)}`;
  }

  return `f.${stripTypePrefix(target.contactId)}`;
};

const mapInvalid = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.mapError(() => new InvalidToken()));

const decodeTargetParts = (parts: readonly string[]) =>
  Effect.gen(function* parseVerpTarget() {
    const [kind] = parts;

    if (kind === "c" && parts.length === 3) {
      const campaignId = yield* mapInvalid(decodeCampaignId(`cmp_${parts[1]}`));
      const contactId = yield* mapInvalid(decodeContactId(`cnt_${parts[2]}`));

      return {
        campaignId,
        contactId,
        kind: "campaign",
      } satisfies DeliveryFeedbackTarget;
    }

    if (kind === "a" && parts.length === 4) {
      const automationRunId = yield* mapInvalid(decodeRunId(`aur_${parts[1]}`));
      const stepBytes = decodeBase32Bytes(parts[2] ?? "");

      if (stepBytes === null) {
        return yield* new InvalidToken();
      }

      const automationStepId = yield* mapInvalid(
        decodeStepId(decodeUtf8(stepBytes))
      );

      const contactId = yield* mapInvalid(decodeContactId(`cnt_${parts[3]}`));

      return {
        automationRunId,
        automationStepId,
        contactId,
        kind: "automation",
      } satisfies DeliveryFeedbackTarget;
    }

    if (kind === "t" && parts.length === 2) {
      const messageId = yield* mapInvalid(
        decodeTransactionalId(`trx_${parts[1]}`)
      );

      return {
        kind: "transactional",
        messageId,
      } satisfies DeliveryFeedbackTarget;
    }

    if (kind === "f" && parts.length === 2) {
      const contactId = yield* mapInvalid(decodeContactId(`cnt_${parts[1]}`));

      return {
        contactId,
        kind: "confirmation",
      } satisfies DeliveryFeedbackTarget;
    }

    return yield* new InvalidToken();
  });

/**
 * Signs a compact lowercase `smtp-verp` token bound cryptographically to
 * `organizationId` without embedding the Organization ID in the returned token.
 */
export const signSmtpVerpToken = (
  organizationId: OrganizationId,
  target: DeliveryFeedbackTarget
) =>
  Effect.gen(function* signVerp() {
    const tokens = yield* SignedTokens;
    const orgSuffix = stripTypePrefix(organizationId).toLowerCase();
    const encodedTarget = encodeTarget(target).toLowerCase();

    const full = yield* tokens.signCompact(
      "smtp-verp",
      `${orgSuffix}.${encodedTarget}`
    );

    const firstDash = full.indexOf("-");
    const lastDash = full.lastIndexOf("-");
    const version = full.slice(0, firstDash);
    const tag = full.slice(lastDash + 1);

    return `${version}-${encodedTarget}-${tag}`;
  });

/**
 * Verifies a compact `smtp-verp` token against `organizationId` and returns
 * the decoded `DeliveryFeedbackTarget`, failing with `InvalidToken` on any
 * mismatch, tampering, or malformed payload.
 */
export const verifySmtpVerpToken = (
  organizationId: OrganizationId,
  token: string
) =>
  Effect.gen(function* verifyVerp() {
    const tokens = yield* SignedTokens;
    const lower = token.trim().toLowerCase();
    const firstDash = lower.indexOf("-");
    const lastDash = lower.lastIndexOf("-");

    if (firstDash <= 0 || lastDash <= firstDash + 1) {
      return yield* new InvalidToken();
    }

    const version = lower.slice(0, firstDash);
    const encodedTarget = lower.slice(firstDash + 1, lastDash);
    const tag = lower.slice(lastDash + 1);
    const orgSuffix = stripTypePrefix(organizationId).toLowerCase();
    const reconstructed = `${version}-${orgSuffix}.${encodedTarget}-${tag}`;
    const payload = yield* tokens.verifyCompact("smtp-verp", reconstructed);
    const prefix = `${orgSuffix}.`;

    if (!payload.startsWith(prefix)) {
      return yield* new InvalidToken();
    }

    const targetParts = payload.slice(prefix.length).split(".");

    return yield* decodeTargetParts(targetParts);
  });

const ANGLE_ADDR_PATTERN = /<(?<addr>[^>]+)>/u;

const extractBareAddress = (value: string) => {
  const trimmed = value.trim();
  const match = ANGLE_ADDR_PATTERN.exec(trimmed);

  return (match?.groups?.addr ?? trimmed).trim();
};

const splitAddress = (address: string) => {
  const bare = extractBareAddress(address);
  const atIndex = bare.lastIndexOf("@");

  if (atIndex <= 0 || atIndex === bare.length - 1) {
    return null;
  }

  return {
    domain: bare.slice(atIndex + 1),
    local: bare.slice(0, atIndex),
  };
};

const stripPlusTag = (local: string) => {
  const plusIndex = local.indexOf("+");

  return plusIndex === -1 ? local : local.slice(0, plusIndex);
};

/**
 * Builds a VERP envelope sender (`<baseLocal>+<token>@<domain>`) from
 * `returnPath`, stripping any existing `+tag` from `returnPath`.
 */
export const verpAddressFor = (returnPath: string, token: string) => {
  const parts = splitAddress(returnPath);

  if (parts === null) {
    return returnPath;
  }

  return `${stripPlusTag(parts.local)}+${token}@${parts.domain}`;
};

/**
 * Extracts a VERP token from `candidateAddress` when its domain and base
 * local-part match `returnPath` case-insensitively, or returns `null`.
 */
export const extractVerpTokenFromAddress = (
  candidateAddress: string,
  returnPath: string
) => {
  const expected = splitAddress(returnPath);
  const candidate = splitAddress(candidateAddress);

  if (expected === null || candidate === null) {
    return null;
  }

  if (candidate.domain.toLowerCase() !== expected.domain.toLowerCase()) {
    return null;
  }

  const baseLocal = stripPlusTag(expected.local).toLowerCase();
  const candidateLocal = candidate.local;
  const prefix = `${baseLocal}+`;

  if (!candidateLocal.toLowerCase().startsWith(prefix)) {
    return null;
  }

  const token = candidateLocal.slice(prefix.length);

  return token.length > 0 ? token : null;
};

/**
 * Computes the optional SMTP `envelopeFrom` (`MAIL FROM`) address for an
 * outgoing message according to the connection's bounce mailbox settings.
 */
export const buildSmtpBounceEnvelope = (
  organizationId: OrganizationId,
  connection: SmtpConnection,
  target: DeliveryFeedbackTarget
) =>
  Effect.gen(function* computeBounceEnvelope() {
    const mailbox = connection.bounceMailbox;

    if (mailbox === null || mailbox.returnPath === null) {
      return;
    }

    if (mailbox.useVerp) {
      const token = yield* signSmtpVerpToken(organizationId, target);

      return verpAddressFor(mailbox.returnPath, token);
    }

    return mailbox.returnPath;
  });
