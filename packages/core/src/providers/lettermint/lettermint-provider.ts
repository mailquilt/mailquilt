import type {
  LettermintAccountInspection,
  LettermintCredentials,
  LettermintTarget,
  SendFailed,
} from "@repo/domain";
import { Context, Data, Effect, Option, Schema } from "effect";
import type { Redacted } from "effect";

import type { ProviderFeedback } from "../../delivery/delivery-feedback.ts";
import type { Provider } from "../provider-port.ts";

/** HTTP header Lettermint sends on signed webhooks (`t=<unix>,v1=<hex>`). */
export const LETTERMINT_WEBHOOK_SIGNATURE_HEADER = "x-lettermint-signature";

/** Maximum clock skew / replay tolerance for Lettermint webhooks (±5 minutes). */
export const LETTERMINT_WEBHOOK_TOLERANCE_SECONDS = 300;

/**
 * A request that isn't a valid HMAC-SHA256 signed Lettermint webhook: missing,
 * malformed, expired, or mismatched `X-Lettermint-Signature`, missing signing
 * secret on the connection, or unreadable JSON payload. `detail` says which,
 * for the log.
 */
export class InvalidLettermintWebhook extends Data.TaggedError(
  "InvalidLettermintWebhook"
)<{
  readonly detail: string;
}> {}

/** Which Lettermint project routes a send uses, and its Project API token. */
export interface LettermintSettings {
  readonly account: typeof LettermintTarget.Type;
  readonly credentials: typeof LettermintCredentials.Type;
}

/** Input for pre-save Lettermint API token inspection and route/domain discovery. */
export interface LettermintInspectInput {
  readonly apiToken: Redacted.Redacted<string>;
}

/** Input for verifying an inbound Lettermint webhook request body and signature header. */
export interface LettermintVerifyWebhookInput {
  readonly expectedSecret: Redacted.Redacted<string>;
  readonly rawBody: string;
  readonly signatureHeader: string | undefined;
}

/** A verified Lettermint webhook event with its namespaced replay ID (`lettermint:...`) and mapped delivery feedback (if any). */
export interface VerifiedLettermintWebhook {
  readonly eventId: string;
  readonly feedback: Option.Option<ProviderFeedback>;
}

/** Parsed `X-Lettermint-Signature` header fields (`t=<unix>,v1=<64-hex>`). */
export interface ParsedLettermintSignature {
  readonly signatures: readonly string[];
  readonly timestamp: number;
  readonly timestampRaw: string;
}

const UNIX_TIMESTAMP_PATTERN = /^\d{1,12}$/u;

const HEX_SHA256_PATTERN = /^[a-f0-9]{64}$/iu;

const ANGLE_BRACKET_EMAIL = /<(?<email>[^<>@\s]+@[^<>@\s]+)>/u;

/**
 * Parses Lettermint's `X-Lettermint-Signature` header (`t=<unix_timestamp>,v1=<hex_hmac_sha256>`).
 * Returns `None` when missing, malformed, missing a valid integer timestamp, or
 * carrying no valid 64-character hex `v1` signature.
 */
export const parseLettermintSignatureHeader = (header: string | undefined) => {
  const raw = header?.trim() ?? "";

  if (raw.length === 0) {
    return Option.none<ParsedLettermintSignature>();
  }

  let timestampRaw: string | undefined;
  const signatures: string[] = [];

  for (const part of raw.split(",")) {
    const trimmed = part.trim();

    if (trimmed.length === 0) {
      continue;
    }

    const eqIndex = trimmed.indexOf("=");

    if (eqIndex <= 0) {
      return Option.none<ParsedLettermintSignature>();
    }

    const key = trimmed.slice(0, eqIndex).trim();
    const value = trimmed.slice(eqIndex + 1).trim();

    if (key === "t") {
      if (timestampRaw !== undefined || !UNIX_TIMESTAMP_PATTERN.test(value)) {
        return Option.none<ParsedLettermintSignature>();
      }

      timestampRaw = value;
    } else if (key === "v1") {
      if (!HEX_SHA256_PATTERN.test(value)) {
        return Option.none<ParsedLettermintSignature>();
      }

      signatures.push(value.toLowerCase());
    }
  }

  if (timestampRaw === undefined || signatures.length === 0) {
    return Option.none<ParsedLettermintSignature>();
  }

  const timestamp = Number(timestampRaw);

  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
    return Option.none<ParsedLettermintSignature>();
  }

  return Option.some<ParsedLettermintSignature>({
    signatures,
    timestamp,
    timestampRaw,
  });
};

const LettermintWebhookDataSchema = Schema.Struct({
  message_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
  recipient: Schema.optionalKey(Schema.NullOr(Schema.String)),
  to: Schema.optionalKey(
    Schema.NullOr(Schema.Union([Schema.String, Schema.Array(Schema.String)]))
  ),
});

const LettermintWebhookBodySchema = Schema.fromJsonString(
  Schema.Struct({
    created_at: Schema.optionalKey(Schema.NullOr(Schema.String)),
    data: Schema.optionalKey(Schema.NullOr(LettermintWebhookDataSchema)),
    event: Schema.String,
    id: Schema.optionalKey(
      Schema.NullOr(Schema.Union([Schema.String, Schema.Number]))
    ),
  })
);

const decodeLettermintWebhookBody = Schema.decodeUnknownOption(
  LettermintWebhookBodySchema
);

const isStringValue = Schema.is(Schema.String);

const extractEmailAddress = (raw: string | null | undefined) => {
  const trimmed = raw?.trim() ?? "";

  if (trimmed === "") {
    return "";
  }

  const bracketed = ANGLE_BRACKET_EMAIL.exec(trimmed);

  if (bracketed?.groups?.email !== undefined) {
    return bracketed.groups.email.trim();
  }

  return trimmed;
};

const countAtSigns = (value: string) => {
  let count = 0;

  for (const ch of value) {
    if (ch === "@") {
      count += 1;
    }
  }

  return count;
};

const extractSingleAddressFromString = (raw: string) => {
  const trimmed = raw.trim();

  if (trimmed === "" || countAtSigns(trimmed) > 1) {
    return "";
  }

  return extractEmailAddress(trimmed);
};

const extractExpectedRecipient = (
  data: typeof LettermintWebhookDataSchema.Type | null | undefined
) => {
  if (data === null || data === undefined) {
    return "";
  }

  const direct = extractEmailAddress(data.recipient);

  if (direct !== "") {
    return direct;
  }

  if (isStringValue(data.to)) {
    return extractSingleAddressFromString(data.to);
  }

  if (Array.isArray(data.to)) {
    const resolved: string[] = [];

    for (const candidate of data.to) {
      const normalized = extractSingleAddressFromString(candidate);

      if (normalized !== "") {
        resolved.push(normalized);
      } else if (candidate.trim() !== "") {
        return "";
      }
    }

    return resolved.length === 1 ? (resolved[0] ?? "") : "";
  }

  return "";
};

const classifyLettermintEventKind = (event: string) => {
  if (event === "message.hard_bounced") {
    return "hard-bounce" satisfies ProviderFeedback["kind"];
  }

  if (event === "message.soft_bounced") {
    return "soft-bounce" satisfies ProviderFeedback["kind"];
  }

  if (event === "message.spam_complaint") {
    return "complaint" satisfies ProviderFeedback["kind"];
  }
};

/**
 * Decodes an authenticated Lettermint webhook JSON body into its namespaced
 * replay ID (`lettermint:...`) and mapped delivery feedback (`hard-bounce`,
 * `soft-bounce`, or `complaint`) with `expectedRecipient` populated.
 */
export const parseLettermintWebhookPayload = (rawBody: string) => {
  const decoded = decodeLettermintWebhookBody(rawBody);

  if (Option.isNone(decoded)) {
    return Effect.fail(
      new InvalidLettermintWebhook({
        detail: "Lettermint webhook payload could not be decoded.",
      })
    );
  }

  const payload = decoded.value;
  const providerMessageId = payload.data?.message_id?.trim() ?? "";
  const expectedRecipient = extractExpectedRecipient(payload.data);

  const rawId =
    payload.id !== undefined && payload.id !== null
      ? String(payload.id).trim()
      : "";

  const eventId =
    rawId.length > 0
      ? `lettermint:${rawId}`
      : `lettermint:${payload.event}:${providerMessageId}:${expectedRecipient.toLowerCase()}:${payload.created_at?.trim() ?? ""}`;

  const kind = classifyLettermintEventKind(payload.event);

  if (kind === undefined || providerMessageId === "") {
    return Effect.succeed<VerifiedLettermintWebhook>({
      eventId,
      feedback: Option.none(),
    });
  }

  return Effect.succeed<VerifiedLettermintWebhook>({
    eventId,
    feedback: Option.some<ProviderFeedback>(
      expectedRecipient === ""
        ? { kind, providerMessageId }
        : { expectedRecipient, kind, providerMessageId }
    ),
  });
};

/**
 * Resolves the Lettermint route slug for an outgoing email stream: marketing
 * (`"broadcast"`) sends require `broadcastRoute`; transactional sends (or
 * omitted stream) use `transactionalRoute`.
 */
export const resolveLettermintRoute = (
  account: typeof LettermintTarget.Type,
  stream: "broadcast" | "transactional" | undefined
) => {
  if (stream === "broadcast") {
    return account.broadcastRoute;
  }

  return account.transactionalRoute;
};

/**
 * Port: sends through Lettermint's EU-sovereign REST API (`api.lettermint.co`),
 * supports Broadcast and Transactional routes, inspects project routes and
 * sending domains, and verifies HMAC-SHA256 signed Lettermint webhooks.
 */
export class LettermintProvider extends Context.Service<
  LettermintProvider,
  Provider<LettermintSettings> & {
    readonly inspect: (
      input: LettermintInspectInput
    ) => Effect.Effect<typeof LettermintAccountInspection.Type, SendFailed>;
    readonly verifyWebhook: (
      input: LettermintVerifyWebhookInput
    ) => Effect.Effect<VerifiedLettermintWebhook, InvalidLettermintWebhook>;
  }
>()("@repo/core/LettermintProvider") {}
