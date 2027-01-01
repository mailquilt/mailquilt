import { createHash } from "node:crypto";

import {
  CONSENT_MANAGER_REPLAY_WINDOW_SECONDS,
  CONSENT_MANAGER_SECRET_PREFIX,
  CONSENT_MANAGER_SIGNATURE_HEADER,
  CONSENT_MANAGER_TIMESTAMP_HEADER,
  ConsentManagerSecretRotated,
  ConsentManagerSecretStatus,
  ConsentManagerWithdrawalReceipt,
} from "@repo/domain";
import type {
  ConsentManagerWithdrawalRequestValue,
  ContactId,
  OrganizationId,
} from "@repo/domain";
import { Context, DateTime, Effect, Option, Result } from "effect";
import type { Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { Base64Url, Hex } from "effect/encoding";

import { checkRecentSignIn } from "../account/recent-sign-in.ts";
import {
  CurrentOrganization,
  currentOrganizationId,
} from "../organizations/current-organization.ts";
import type { CurrentOrganization as CurrentOrganizationTag } from "../organizations/current-organization.ts";
import {
  notifyOrganizationOwners,
  recordSecurityEvent,
  withSecurityEventTransaction,
} from "../organizations/security-events.ts";
import { enqueueOutboundWebhookEvent } from "../outbound-webhooks/outbound-webhooks.ts";
import { enqueueProviderSuppressionSync } from "../providers/suppression-sync-service.ts";
import { verifyHmacSha256 } from "../security/hmac-sha256.ts";

const SECRET_RANDOM_BYTES = 32;
const PREFIX_VISIBLE_CHARS = 8;
const INTEGER_TIMESTAMP_PATTERN = /^\d+$/u;
const HEX_SHA256_PATTERN = /^[0-9a-f]{64}$/iu;

/** Builds the ADR 0009 AAD context for sealing an Organization's Consent Manager webhook secret. */
export const consentManagerSecretContext = (organizationId: OrganizationId) =>
  `organizations_consent_manager_secret:${organizationId}`;

/** Generates a new `cmsec_…` secret and its short non-secret display prefix. */
export const generateConsentManagerSecret = Effect.gen(
  function* generateCmSecret() {
    const random = yield* SecureRandom.SecureRandom;
    const bytes = yield* random.randomBytes(SECRET_RANDOM_BYTES);
    const body = Base64Url.encode(bytes);
    const secret = `${CONSENT_MANAGER_SECRET_PREFIX}${body}`;
    const prefix = `${CONSENT_MANAGER_SECRET_PREFIX}${body.slice(0, PREFIX_VISIBLE_CHARS)}`;

    return new ConsentManagerSecretRotated({ prefix, secret });
  }
);

/** Computes a deterministic, idempotent receipt ID for a Consent Manager withdrawal call. */
export const consentManagerReceiptId = (input: {
  readonly consentManagerId: string | null;
  readonly contactIds: readonly string[];
  readonly externalRef: string | null;
  readonly organizationId: OrganizationId;
  readonly withdrawalId?: string | undefined;
}) => {
  const key = JSON.stringify({
    cm: input.consentManagerId,
    contacts: [...input.contactIds].toSorted(),
    org: input.organizationId,
    ref: input.externalRef,
    wid: input.withdrawalId ?? null,
  });

  const digest = createHash("sha256").update(key, "utf-8").digest("hex");

  return `cmr_${digest.slice(0, 24)}`;
};

const lookupHeader = (
  headers: Readonly<Record<string, string | undefined>>,
  name: string
) => {
  const target = name.toLowerCase();

  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target && value !== undefined) {
      return value.trim();
    }
  }
};

const normalizeHmacSignatureHex = (rawSignature: string) =>
  (rawSignature.toLowerCase().startsWith("v1=")
    ? rawSignature.slice(3).trim()
    : rawSignature.trim()
  ).toLowerCase();

const consentManagerHmacReplayKey = (
  headers: Readonly<Record<string, string | undefined>>
) => {
  const rawTimestamp = lookupHeader(headers, CONSENT_MANAGER_TIMESTAMP_HEADER);
  const rawSignature = lookupHeader(headers, CONSENT_MANAGER_SIGNATURE_HEADER);

  if (rawTimestamp === undefined || rawSignature === undefined) {
    return;
  }

  const normalizedSig = normalizeHmacSignatureHex(rawSignature);

  const digest = createHash("sha256")
    .update(`${rawTimestamp}.${normalizedSig}`, "utf-8")
    .digest("hex");

  return `hmac:${digest}`;
};

/**
 * Verifies a Consent Manager withdrawal webhook HMAC-SHA256 signature over
 * `${timestamp}.${rawBody}` within a ±5-minute replay window using
 * constant-time comparison. Accepts `v1=<hex>` or raw `<hex>`.
 */
export const verifyConsentManagerSignature = (input: {
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly now: DateTime.Utc;
  readonly rawBody: string;
  readonly secret: Redacted.Redacted<string>;
}) =>
  Effect.gen(function* verifySignature() {
    const rawTimestamp = lookupHeader(
      input.headers,
      CONSENT_MANAGER_TIMESTAMP_HEADER
    );

    const rawSignature = lookupHeader(
      input.headers,
      CONSENT_MANAGER_SIGNATURE_HEADER
    );

    if (
      rawTimestamp === undefined ||
      rawSignature === undefined ||
      !INTEGER_TIMESTAMP_PATTERN.test(rawTimestamp)
    ) {
      return false;
    }

    const timestampSeconds = Number(rawTimestamp);
    const nowSeconds = Math.floor(DateTime.toEpochMillis(input.now) / 1000);

    if (
      !Number.isSafeInteger(timestampSeconds) ||
      Math.abs(nowSeconds - timestampSeconds) >
        CONSENT_MANAGER_REPLAY_WINDOW_SECONDS
    ) {
      return false;
    }

    const normalizedSig = normalizeHmacSignatureHex(rawSignature);

    if (!HEX_SHA256_PATTERN.test(normalizedSig)) {
      return false;
    }

    const tag = Hex.decode(normalizedSig);

    if (Result.isFailure(tag) || tag.success.byteLength !== 32) {
      return false;
    }

    return yield* verifyHmacSha256(
      input.secret,
      `${rawTimestamp}.${input.rawBody}`,
      tag.success
    );
  });

interface WithdrawnContactOutcome {
  readonly email: string;
  readonly id: ContactId;
}

export interface ConsentManagerWithdrawResult {
  readonly newlyOptedOut: readonly WithdrawnContactOutcome[];
  readonly receipt: ConsentManagerWithdrawalReceipt;
}

/** Port: per-Organization Consent Manager secret management and idempotent withdrawal processing (DPDPA Rule 4). */
export class ConsentManager extends Context.Service<
  ConsentManager,
  {
    /** Returns write-only status (`configured` + non-secret `prefix`) for the current Organization. */
    readonly secretStatus: Effect.Effect<
      ConsentManagerSecretStatus,
      never,
      CurrentOrganizationTag
    >;
    /** Generates, seals (ADR 0009), and saves a new Consent Manager webhook signing secret. */
    readonly rotateSecret: Effect.Effect<
      ConsentManagerSecretRotated,
      never,
      CurrentOrganizationTag
    >;
    /** Returns the opened signing secret for `organizationId`, or `None` when unconfigured or unreadable. */
    readonly openSecret: (
      organizationId: OrganizationId
    ) => Effect.Effect<Option.Option<Redacted.Redacted<string>>>;
    /**
     * Atomically and idempotently resolves matching Contact(s), applies
     * Organization-wide Opt-out, appends a `contact_consent_events` row with
     * `source: "consent-manager"`, and returns a deterministic receipt.
     */
    readonly withdraw: (
      request: ConsentManagerWithdrawalRequestValue,
      occurredAt: DateTime.Utc,
      options?: {
        readonly replayKey?: string | undefined;
      }
    ) => Effect.Effect<
      ConsentManagerWithdrawResult,
      never,
      CurrentOrganizationTag
    >;
  }
>()("@repo/core/ConsentManager") {}

/** Returns the current Organization's write-only Consent Manager secret status. */
export const getConsentManagerSecretStatus = Effect.gen(
  function* readConsentManagerSecretStatus() {
    const consentManager = yield* ConsentManager;
    const status = yield* consentManager.secretStatus;

    return new ConsentManagerSecretStatus(status);
  }
);

/**
 * Rotates the current Organization's Consent Manager webhook signing secret,
 * requiring a 10-minute recent sign-in, recording a security event, and
 * alerting Organization owners.
 */
export const rotateConsentManagerSecret = Effect.gen(
  function* rotateOrgConsentManagerSecret() {
    yield* checkRecentSignIn;
    const consentManager = yield* ConsentManager;

    const rotated = yield* withSecurityEventTransaction(
      Effect.gen(function* rotateAndRecord() {
        const result = yield* consentManager.rotateSecret;

        yield* recordSecurityEvent(
          "consent_manager_secret_rotated",
          `Rotated the Consent Manager webhook signing secret (${result.prefix}…)`
        );

        return result;
      })
    );

    yield* notifyOrganizationOwners({
      action: "Consent Manager webhook secret rotated",
      detail: `Signing secret prefix: ${rotated.prefix}…`,
    });

    return new ConsentManagerSecretRotated(rotated);
  }
);

/**
 * Verifies a Consent Manager webhook HMAC-SHA256 signature against
 * `organizationId`'s sealed signing secret.
 */
export const verifyConsentManagerWebhook = (input: {
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly organizationId: OrganizationId;
  readonly rawBody: string;
}) =>
  Effect.gen(function* verifyWebhook() {
    const consentManager = yield* ConsentManager;
    const secret = yield* consentManager.openSecret(input.organizationId);

    if (Option.isNone(secret)) {
      return false;
    }

    const now = yield* DateTime.now;

    return yield* verifyConsentManagerSignature({
      headers: input.headers,
      now,
      rawBody: input.rawBody,
      secret: secret.value,
    });
  });

const MAX_FUTURE_OCCURRED_AT_MS = CONSENT_MANAGER_REPLAY_WINDOW_SECONDS * 1000;

const isFutureOccurredAt = (
  occurredAt: DateTime.Utc | undefined,
  now: DateTime.Utc
) =>
  occurredAt !== undefined &&
  DateTime.toEpochMillis(occurredAt) >
    DateTime.toEpochMillis(now) + MAX_FUTURE_OCCURRED_AT_MS;

const runWithdrawalForOrganization = (
  organizationId: OrganizationId,
  request: ConsentManagerWithdrawalRequestValue,
  options?: {
    readonly replayKey?: string | undefined;
  }
) =>
  Effect.gen(function* runWithdrawal() {
    const consentManager = yield* ConsentManager;
    const now = yield* DateTime.now;

    if (isFutureOccurredAt(request.occurredAt, now)) {
      return { _tag: "InvalidOccurredAt" as const };
    }

    const effectiveAt = request.occurredAt ?? now;

    const outcome = yield* consentManager
      .withdraw(request, effectiveAt, options)
      .pipe(Effect.provideService(CurrentOrganization, { id: organizationId }));

    for (const contact of outcome.newlyOptedOut) {
      yield* enqueueOutboundWebhookEvent("contact.opted_out", {
        contactId: contact.id,
        email: contact.email,
        source: "consent-manager",
      }).pipe(
        Effect.provideService(CurrentOrganization, { id: organizationId })
      );
    }

    if (outcome.newlyOptedOut.length > 0) {
      yield* enqueueProviderSuppressionSync(
        organizationId,
        "unsubscribe",
        outcome.newlyOptedOut.map((contact) => contact.email)
      ).pipe(
        Effect.provideService(CurrentOrganization, { id: organizationId })
      );
    }

    return {
      _tag: "Ok" as const,
      receipt: new ConsentManagerWithdrawalReceipt(outcome.receipt),
    };
  });

/**
 * Processes an API-key-authenticated Consent Manager withdrawal request
 * inside the authorized `CurrentOrganization`.
 */
export const processConsentManagerWithdrawal = (
  request: ConsentManagerWithdrawalRequestValue
) =>
  Effect.gen(function* runAuthorizedWithdrawal() {
    const organizationId = yield* currentOrganizationId;

    return yield* runWithdrawalForOrganization(organizationId, request);
  });

/**
 * Processes an already-signature-verified HMAC Consent Manager withdrawal
 * request, decoding the payload and recording replay-protected opt-outs.
 */
export const processVerifiedConsentManagerWithdrawal = (input: {
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly organizationId: OrganizationId;
  readonly parsePayload: (
    rawBody: string
  ) => Option.Option<ConsentManagerWithdrawalRequestValue>;
  readonly rawBody: string;
}) =>
  Effect.gen(function* parseAndWithdrawVerified() {
    const parsed = input.parsePayload(input.rawBody);

    if (Option.isNone(parsed)) {
      return { _tag: "InvalidPayload" as const };
    }

    return yield* runWithdrawalForOrganization(
      input.organizationId,
      parsed.value,
      { replayKey: consentManagerHmacReplayKey(input.headers) }
    );
  });

/**
 * Processes an HMAC-SHA256-authenticated Consent Manager withdrawal request
 * after verifying the webhook signature once against `organizationId`'s sealed
 * secret, then decoding the payload.
 */
export const processSignedConsentManagerWithdrawal = (input: {
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly organizationId: OrganizationId;
  readonly parsePayload: (
    rawBody: string
  ) => Option.Option<ConsentManagerWithdrawalRequestValue>;
  readonly rawBody: string;
}) =>
  Effect.gen(function* verifyAndWithdraw() {
    const valid = yield* verifyConsentManagerWebhook({
      headers: input.headers,
      organizationId: input.organizationId,
      rawBody: input.rawBody,
    });

    if (!valid) {
      return { _tag: "InvalidSignature" as const };
    }

    return yield* processVerifiedConsentManagerWithdrawal(input);
  });
