import {
  MailAddress,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  ProviderConnectionNotFound,
} from "@repo/domain";
import type { OrganizationId, ProviderConnectionId } from "@repo/domain";
import {
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
} from "effect";
import { Mac, SecureRandom } from "effect/crypto";
import { Hex } from "effect/encoding";

import { CurrentOrganization } from "./current-organization.ts";
import {
  DeliveryFeedback,
  notifyOwnersCampaignAutoPaused,
} from "./delivery-feedback.ts";
import type { ProviderFeedback } from "./delivery-feedback.ts";
import { InvalidSmtpWebhook } from "./invalid-smtp-webhook.ts";
import { InvalidToken } from "./invalid-token.ts";
import { ProviderConnections } from "./provider-connections.ts";
import { PublicUrl } from "./public-url.ts";
import { SignedTokens } from "./signed-tokens.ts";
import { verifySmtpFeedbackToken } from "./smtp-feedback-token.ts";
import { verifySmtpVerpToken } from "./smtp-verp.ts";
import { encodeUtf8 } from "./utf8.ts";

/** Request header carrying the Unix timestamp (seconds) signed with an SMTP webhook body. */
export const SMTP_WEBHOOK_TIMESTAMP_HEADER = "x-mailquilt-timestamp";

/** Request header carrying the HMAC-SHA-256 signature (optional `v1=` prefix + 64 hex chars). */
export const SMTP_WEBHOOK_SIGNATURE_HEADER = "x-mailquilt-signature";

/** Maximum number of events accepted in a single inbound SMTP webhook request. */
export const SMTP_WEBHOOK_MAX_EVENTS = 100;

const SMTP_WEBHOOK_REPLAY_LIFETIME = Duration.hours(24);

const SMTP_WEBHOOK_SKEW_SECONDS = 900;

const MS_PER_SECOND = 1000;

const MAX_EVENT_ID_LENGTH = 256;

const MAX_TOKEN_OR_MESSAGE_ID_LENGTH = 512;

const TIMESTAMP_PATTERN = /^\d{1,12}$/u;

const SIGNATURE_PATTERN = /^(?:v1=)?(?<hex>[0-9a-f]{64})$/iu;

const CONTROL_LINE_BREAK_OR_NUL = /[\0\r\n]/u;

const hasNoControlLineBreaksOrNul = (value: string) =>
  !CONTROL_LINE_BREAK_OR_NUL.test(value);

const EventIdSchema = Schema.Trim.check(
  Schema.isNonEmpty({ message: "eventId is required." }),
  Schema.isMaxLength(MAX_EVENT_ID_LENGTH),
  Schema.makeFilter(hasNoControlLineBreaksOrNul, {
    message: "eventId must not contain NUL or line break characters.",
  })
);

const CorrelationValueSchema = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Correlation value must not be empty." }),
  Schema.isMaxLength(MAX_TOKEN_OR_MESSAGE_ID_LENGTH),
  Schema.makeFilter(hasNoControlLineBreaksOrNul, {
    message: "Correlation value must not contain NUL or line break characters.",
  })
);

const SmtpWebhookEventKindSchema = Schema.Literals([
  "hard-bounce",
  "soft-bounce",
  "complaint",
]);

const OptionalCorrelationValueSchema = Schema.optionalKey(
  Schema.NullOr(CorrelationValueSchema)
);

const SmtpWebhookEventSchema = Schema.Struct({
  eventId: EventIdSchema,
  feedbackToken: OptionalCorrelationValueSchema,
  kind: SmtpWebhookEventKindSchema,
  messageId: OptionalCorrelationValueSchema,
  recipient: MailAddress,
}).check(
  Schema.makeFilter(
    (event) =>
      (event.feedbackToken !== undefined && event.feedbackToken !== null) ||
      (event.messageId !== undefined && event.messageId !== null),
    {
      message: "Each event must include feedbackToken or messageId.",
    }
  )
);

/** One validated bounce or complaint event from a signed inbound SMTP webhook. */
export type SmtpWebhookEvent = typeof SmtpWebhookEventSchema.Type;

const SmtpWebhookEventsBatchSchema = Schema.Array(SmtpWebhookEventSchema).check(
  Schema.isMinLength(1, {
    message: "SMTP webhook payload must contain at least one event.",
  }),
  Schema.isMaxLength(SMTP_WEBHOOK_MAX_EVENTS, {
    message: `SMTP webhook batch exceeds the maximum of ${SMTP_WEBHOOK_MAX_EVENTS} events.`,
  })
);

const SmtpWebhookEventsWrapperSchema = Schema.Struct({
  events: SmtpWebhookEventsBatchSchema,
});

const SmtpWebhookPayloadSchema = Schema.fromJsonString(
  Schema.Union([
    SmtpWebhookEventsWrapperSchema,
    SmtpWebhookEventsBatchSchema,
    SmtpWebhookEventSchema,
  ])
);

const decodeSmtpWebhookPayload = Schema.decodeUnknownEffect(
  SmtpWebhookPayloadSchema
);

const isEventsBatch = Schema.is(SmtpWebhookEventsBatchSchema);

const isEventsWrapper = Schema.is(SmtpWebhookEventsWrapperSchema);

interface SmtpNotificationsTarget {
  readonly organizationId: OrganizationId;
  readonly providerConnectionId: ProviderConnectionId;
}

const Target = Schema.Tuple([OrganizationIdSchema, ProviderConnectionIdSchema]);

const decodeTarget = Schema.decodeUnknownEffect(Target);

/** Builds the permanent signed SMTP feedback webhook URL for `(organizationId, providerConnectionId)`. */
export const buildSmtpNotificationsUrl = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) =>
  Effect.gen(function* buildUrl() {
    const tokens = yield* SignedTokens;
    const { origin } = yield* PublicUrl;

    const token = yield* tokens.sign(
      "smtp-notifications",
      [organizationId, providerConnectionId].join(".")
    );

    return `${origin}/api/webhooks/smtp?token=${token}`;
  });

/**
 * Verifies an SMTP notifications webhook token and decodes the Organization
 * and Provider Connection IDs it names. Fails with `InvalidToken` if invalid.
 */
export const verifySmtpNotificationsToken = (token: string) =>
  Effect.gen(function* verifyTarget() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("smtp-notifications", token);

    const [organizationId, providerConnectionId] = yield* decodeTarget(
      payload.split(".")
    ).pipe(Effect.mapError(() => new InvalidToken()));

    return {
      organizationId,
      providerConnectionId,
    } satisfies SmtpNotificationsTarget;
  });

/**
 * The URL an SMTP Provider Connection's feedback webhook posts bounces and
 * complaints to. Only exists for SMTP connections; other providers fail with
 * `ProviderConnectionNotFound`.
 */
export const smtpNotificationsUrl = (
  providerConnectionId: ProviderConnectionId
) =>
  Effect.gen(function* notificationsUrl() {
    const { id: organizationId } = yield* CurrentOrganization;
    const connections = yield* ProviderConnections;
    const connection = yield* connections.get(providerConnectionId);

    if (connection.provider !== "smtp") {
      return yield* new ProviderConnectionNotFound();
    }

    return yield* buildSmtpNotificationsUrl(
      organizationId,
      providerConnectionId
    );
  });

const inOrganizationOf =
  (target: SmtpNotificationsTarget) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(CurrentOrganization, { id: target.organizationId })
    );

const verifySmtpWebhookSignatureWithMac = (input: {
  readonly now: DateTime.Utc;
  readonly rawBody: string;
  readonly signatureHeader: string | undefined;
  readonly signingSecret: Redacted.Redacted<string>;
  readonly timestampHeader: string | undefined;
}) =>
  Effect.gen(function* verifySignature() {
    const { now, rawBody, signatureHeader, signingSecret, timestampHeader } =
      input;

    if (
      timestampHeader === undefined ||
      !TIMESTAMP_PATTERN.test(timestampHeader)
    ) {
      return yield* new InvalidSmtpWebhook({
        detail: "SMTP webhook timestamp header is missing or malformed.",
      });
    }

    const timestampSeconds = Number(timestampHeader);
    const nowSeconds = Math.floor(DateTime.toEpochMillis(now) / MS_PER_SECOND);

    if (
      !Number.isSafeInteger(timestampSeconds) ||
      Math.abs(nowSeconds - timestampSeconds) > SMTP_WEBHOOK_SKEW_SECONDS
    ) {
      return yield* new InvalidSmtpWebhook({
        detail:
          "SMTP webhook timestamp is outside the allowed 15-minute window.",
      });
    }

    const match =
      signatureHeader === undefined
        ? null
        : SIGNATURE_PATTERN.exec(signatureHeader);

    const actualHex = match?.groups?.hex;

    if (actualHex === undefined) {
      return yield* new InvalidSmtpWebhook({
        detail: "SMTP webhook signature header is missing or malformed.",
      });
    }

    const tagBytes = Hex.decode(actualHex.toLowerCase());

    if (Result.isFailure(tagBytes)) {
      return yield* new InvalidSmtpWebhook({
        detail: "SMTP webhook signature hex could not be decoded.",
      });
    }

    const mac = yield* Mac.Mac;

    const key = yield* Mac.key(
      Mac.hmacSha256,
      encodeUtf8(Redacted.value(signingSecret))
    ).pipe(Effect.orDie);

    const valid = yield* mac
      .verify(
        key,
        tagBytes.success,
        encodeUtf8(`${timestampHeader}.${rawBody}`)
      )
      .pipe(Effect.orDie);

    if (!valid) {
      return yield* new InvalidSmtpWebhook({
        detail: "SMTP webhook signature did not match.",
      });
    }
  });

const WEB_CRYPTO_MAC_LAYER = Mac.layerWebCrypto.pipe(
  Layer.provide(SecureRandom.layerWebCrypto)
);

/**
 * Verifies an inbound SMTP webhook's HMAC-SHA-256 signature and timestamp skew
 * window (±15 minutes) over `${timestampHeader}.${rawBody}` using constant-time
 * WebCrypto HMAC verification.
 */
export const verifySmtpWebhookSignature = (input: {
  readonly now: DateTime.Utc;
  readonly rawBody: string;
  readonly signatureHeader: string | undefined;
  readonly signingSecret: Redacted.Redacted<string>;
  readonly timestampHeader: string | undefined;
}) =>
  verifySmtpWebhookSignatureWithMac(input).pipe(
    Effect.provide(WEB_CRYPTO_MAC_LAYER)
  );

/**
 * Parses and validates an inbound SMTP webhook JSON body accepting a single
 * event object, `{ events: [...] }`, or a top-level event array (1–100 events).
 */
export const parseSmtpWebhookPayload = (rawBody: string) =>
  decodeSmtpWebhookPayload(rawBody).pipe(
    Effect.map((payload) => {
      if (isEventsBatch(payload)) {
        return payload;
      }

      if (isEventsWrapper(payload)) {
        return payload.events;
      }

      const single: readonly SmtpWebhookEvent[] = [payload];

      return single;
    }),
    Effect.mapError(
      () =>
        new InvalidSmtpWebhook({
          detail:
            "SMTP webhook payload must be valid JSON containing 1–100 valid events.",
        })
    )
  );

const resolveFeedbackTargetFromToken = (
  organizationId: OrganizationId,
  token: string
) =>
  Effect.gen(function* resolveTokenTarget() {
    const headerVerified = yield* verifySmtpFeedbackToken(token).pipe(
      Effect.option
    );

    if (
      Option.isSome(headerVerified) &&
      headerVerified.value.organizationId === organizationId
    ) {
      return Option.some(headerVerified.value.target);
    }

    const verpVerified = yield* verifySmtpVerpToken(organizationId, token).pipe(
      Effect.option
    );

    return verpVerified;
  });

const resolveEventFeedback = (
  organizationId: OrganizationId,
  event: SmtpWebhookEvent
) =>
  Effect.gen(function* resolveFeedback() {
    if (event.feedbackToken !== undefined && event.feedbackToken !== null) {
      const target = yield* resolveFeedbackTargetFromToken(
        organizationId,
        event.feedbackToken
      );

      if (Option.isSome(target)) {
        return Option.some<ProviderFeedback>({
          expectedRecipient: event.recipient,
          kind: event.kind,
          target: target.value,
        });
      }
    }

    if (event.messageId !== undefined && event.messageId !== null) {
      return Option.some<ProviderFeedback>({
        expectedRecipient: event.recipient,
        kind: event.kind,
        providerMessageId: event.messageId,
      });
    }

    return Option.none<ProviderFeedback>();
  });

/**
 * Handles one signed inbound SMTP feedback webhook posted to an SMTP Provider
 * Connection's signed notifications URL: opens the sealed signing secret,
 * verifies timestamp skew and HMAC-SHA-256 signature, parses 1–100 events,
 * correlates each via `feedbackToken` (falling back to `messageId`),
 * deduplicates on `smtp-webhook:<providerConnectionId>:<eventId>`, records through `DeliveryFeedback`,
 * and alerts owners if a Campaign is automatically paused.
 */
export const receiveSmtpNotification = (
  target: SmtpNotificationsTarget,
  input: {
    readonly rawBody: string;
    readonly signatureHeader: string | undefined;
    readonly timestampHeader: string | undefined;
  }
) =>
  Effect.gen(function* receiveNotification() {
    const connections = yield* ProviderConnections;
    const feedback = yield* DeliveryFeedback;
    const now = yield* DateTime.now;

    const secretOption = yield* connections
      .withSmtpWebhookSecret(target.providerConnectionId)
      .pipe(
        inOrganizationOf(target),
        Effect.catchTags({
          CredentialsUnreadable: () =>
            Effect.fail(
              new InvalidSmtpWebhook({
                detail:
                  "SMTP connection webhook secret could not be opened to verify webhook.",
              })
            ),
          ProviderConnectionNotFound: () => Effect.fail(new InvalidToken()),
        })
      );

    if (Option.isNone(secretOption)) {
      return yield* new InvalidSmtpWebhook({
        detail: "SMTP connection has no feedback webhook secret configured.",
      });
    }

    yield* verifySmtpWebhookSignature({
      now,
      rawBody: input.rawBody,
      signatureHeader: input.signatureHeader,
      signingSecret: secretOption.value,
      timestampHeader: input.timestampHeader,
    });

    const events = yield* parseSmtpWebhookPayload(input.rawBody);
    const expiresAt = DateTime.addDuration(now, SMTP_WEBHOOK_REPLAY_LIFETIME);

    for (const event of events) {
      const resolved = yield* resolveEventFeedback(
        target.organizationId,
        event
      );

      if (Option.isSome(resolved)) {
        const autoPaused = yield* feedback
          .record(
            {
              expiresAt,
              id: `smtp-webhook:${target.providerConnectionId}:${event.eventId}`,
            },
            resolved.value
          )
          .pipe(inOrganizationOf(target));

        if (Option.isSome(autoPaused)) {
          yield* notifyOwnersCampaignAutoPaused(autoPaused.value).pipe(
            inOrganizationOf(target)
          );
        }
      }
    }
  });
