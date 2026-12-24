import { assert, describe, it } from "@effect/vitest";
import {
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Exit, Layer, Option, Redacted } from "effect";
import { Mac, SecureRandom } from "effect/crypto";
import { Base64, Hex } from "effect/encoding";

import { DeliveryFeedback } from "../../delivery/delivery-feedback.ts";
import type { ProviderFeedback } from "../../delivery/delivery-feedback.ts";
import { PublicUrl } from "../../instance/public-url.ts";
import { SystemMailer } from "../../instance/system-mailer.ts";
import { Organizations } from "../../organizations/organizations.ts";
import { InvalidToken } from "../../security/invalid-token.ts";
import { signedTokensLayer } from "../../security/signed-tokens.ts";
import { encodeUtf8 } from "../../shared/utf8.ts";
import { ProviderConnections } from "../provider-connections.ts";
import { signSmtpFeedbackToken } from "./smtp-feedback-token.ts";
import {
  buildSmtpNotificationsUrl,
  parseSmtpWebhookPayload,
  receiveSmtpNotification,
  SMTP_WEBHOOK_MAX_EVENTS,
  verifySmtpNotificationsToken,
  verifySmtpWebhookSignature,
} from "./smtp-notifications.ts";
import { signSmtpVerpToken } from "./smtp-verp.ts";

const KEY_1 = `1:${Base64.encode(new Uint8Array(32).fill(1))}`;
const TOKENS_LAYER = signedTokensLayer(Redacted.make(KEY_1));

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const OTHER_ORG_ID = OrganizationIdSchema.make(
  "org_01h455vb4pex5vsknk084sn02r"
);

const CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

const SIGNING_SECRET = Redacted.make("test-aaaa-aaaa-aaaa");
const WRONG_SECRET = Redacted.make("test-bbbb-bbbb-bbbb");
const NOW = DateTime.makeUnsafe("2026-12-21T05:00:00Z");
const NOW_SECONDS = Math.floor(DateTime.toEpochMillis(NOW) / 1000);

const WEB_CRYPTO_MAC_LAYER = Mac.layerWebCrypto.pipe(
  Layer.provide(SecureRandom.layerWebCrypto)
);

const signBody = (
  timestamp: string,
  rawBody: string,
  secret: Redacted.Redacted<string>
) =>
  Effect.gen(function* computeSignature() {
    const mac = yield* Mac.Mac;

    const key = yield* Mac.key(
      Mac.hmacSha256,
      encodeUtf8(Redacted.value(secret))
    );

    const bytes = yield* mac.sign(key, encodeUtf8(`${timestamp}.${rawBody}`));

    return Hex.encode(bytes);
  }).pipe(Effect.provide(WEB_CRYPTO_MAC_LAYER));

const SAMPLE_EVENT = {
  eventId: "evt-1",
  kind: "hard-bounce",
  messageId: "<abc@example.com>",
  recipient: "alice@example.com",
};

describe("smtp notifications webhook", () => {
  it.effect(
    "builds and verifies smtp-notifications URLs and rejects tampered tokens",
    () =>
      Effect.gen(function* urlTokenRoundTrip() {
        const url = yield* buildSmtpNotificationsUrl(ORG_ID, CONN_ID);
        const prefix = "https://mailquilt.test/api/webhooks/smtp?token=";

        assert.isTrue(url.startsWith(prefix));

        const token = url.slice(prefix.length);
        const verified = yield* verifySmtpNotificationsToken(token);

        assert.deepStrictEqual(verified, {
          organizationId: ORG_ID,
          providerConnectionId: CONN_ID,
        });

        const [version = "", body = "", tag = ""] = token.split(".");
        const flippedTag = `${tag.slice(0, 4)}${tag[4] === "A" ? "B" : "A"}${tag.slice(5)}`;
        const tampered = `${version}.${body}.${flippedTag}`;

        const rejected = yield* verifySmtpNotificationsToken(tampered).pipe(
          Effect.exit
        );

        assert.deepStrictEqual(rejected, Exit.fail(new InvalidToken()));
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            TOKENS_LAYER,
            Layer.succeed(PublicUrl, { origin: "https://mailquilt.test" })
          )
        )
      )
  );

  it.effect(
    "verifies bare hex and v1= HMAC-SHA-256 signatures and rejects tampering, skew, and wrong secrets",
    () =>
      Effect.gen(function* hmacVerification() {
        const rawBody = JSON.stringify(SAMPLE_EVENT);
        const timestamp = String(NOW_SECONDS);
        const hex = yield* signBody(timestamp, rawBody, SIGNING_SECRET);

        yield* verifySmtpWebhookSignature({
          now: NOW,
          rawBody,
          signatureHeader: hex,
          signingSecret: SIGNING_SECRET,
          timestampHeader: timestamp,
        });

        yield* verifySmtpWebhookSignature({
          now: NOW,
          rawBody,
          signatureHeader: `v1=${hex}`,
          signingSecret: SIGNING_SECRET,
          timestampHeader: timestamp,
        });

        const tamperedBody = yield* verifySmtpWebhookSignature({
          now: NOW,
          rawBody: `${rawBody} `,
          signatureHeader: `v1=${hex}`,
          signingSecret: SIGNING_SECRET,
          timestampHeader: timestamp,
        }).pipe(Effect.flip);

        assert.strictEqual(tamperedBody._tag, "InvalidSmtpWebhook");

        const tamperedTimestamp = yield* verifySmtpWebhookSignature({
          now: NOW,
          rawBody,
          signatureHeader: `v1=${hex}`,
          signingSecret: SIGNING_SECRET,
          timestampHeader: String(NOW_SECONDS + 1),
        }).pipe(Effect.flip);

        assert.strictEqual(tamperedTimestamp._tag, "InvalidSmtpWebhook");

        const oldTimestamp = String(NOW_SECONDS - 901);
        const oldHex = yield* signBody(oldTimestamp, rawBody, SIGNING_SECRET);

        const expired = yield* verifySmtpWebhookSignature({
          now: NOW,
          rawBody,
          signatureHeader: `v1=${oldHex}`,
          signingSecret: SIGNING_SECRET,
          timestampHeader: oldTimestamp,
        }).pipe(Effect.flip);

        assert.strictEqual(expired._tag, "InvalidSmtpWebhook");

        const wrongSecret = yield* verifySmtpWebhookSignature({
          now: NOW,
          rawBody,
          signatureHeader: `v1=${hex}`,
          signingSecret: WRONG_SECRET,
          timestampHeader: timestamp,
        }).pipe(Effect.flip);

        assert.strictEqual(wrongSecret._tag, "InvalidSmtpWebhook");
      })
  );

  it.effect(
    "parses single event, { events } wrapper, and top-level array, rejecting empty, >100, and uncorrelated events",
    () =>
      Effect.gen(function* payloadParsing() {
        const single = yield* parseSmtpWebhookPayload(
          JSON.stringify(SAMPLE_EVENT)
        );

        assert.lengthOf(single, 1);

        const wrapped = yield* parseSmtpWebhookPayload(
          JSON.stringify({ events: [SAMPLE_EVENT] })
        );

        assert.lengthOf(wrapped, 1);

        const array = yield* parseSmtpWebhookPayload(
          JSON.stringify([SAMPLE_EVENT, { ...SAMPLE_EVENT, eventId: "evt-2" }])
        );

        assert.lengthOf(array, 2);

        const empty = yield* parseSmtpWebhookPayload(
          JSON.stringify({ events: [] })
        ).pipe(Effect.flip);

        assert.strictEqual(empty._tag, "InvalidSmtpWebhook");

        const tooMany = yield* parseSmtpWebhookPayload(
          JSON.stringify(
            Array.from({ length: SMTP_WEBHOOK_MAX_EVENTS + 1 }, (_, index) => ({
              ...SAMPLE_EVENT,
              eventId: `evt-${index}`,
            }))
          )
        ).pipe(Effect.flip);

        assert.strictEqual(tooMany._tag, "InvalidSmtpWebhook");

        const explicitNull = yield* parseSmtpWebhookPayload(
          JSON.stringify({
            eventId: "evt-null-token",
            feedbackToken: null,
            kind: "hard-bounce",
            messageId: "<abc@example.com>",
            recipient: "alice@example.com",
          })
        );

        assert.lengthOf(explicitNull, 1);

        const missingCorrelation = yield* parseSmtpWebhookPayload(
          JSON.stringify({
            eventId: "evt-no-corr",
            feedbackToken: null,
            kind: "complaint",
            messageId: null,
            recipient: "alice@example.com",
          })
        ).pipe(Effect.flip);

        assert.strictEqual(missingCorrelation._tag, "InvalidSmtpWebhook");
      })
  );

  it.effect(
    "correlates feedbackToken, VERP token, messageId fallback, and skips foreign token without messageId",
    () =>
      Effect.gen(function* receiveNotificationFlow() {
        const recorded: {
          readonly feedback: ProviderFeedback;
          readonly id: string;
        }[] = [];

        const validHeaderToken = yield* signSmtpFeedbackToken(ORG_ID, {
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_ID,
          kind: "campaign",
        });

        const foreignHeaderToken = yield* signSmtpFeedbackToken(OTHER_ORG_ID, {
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_ID,
          kind: "campaign",
        });

        const validVerpToken = yield* signSmtpVerpToken(ORG_ID, {
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_ID,
          kind: "campaign",
        });

        const rawBody = JSON.stringify({
          events: [
            {
              eventId: "e-header",
              feedbackToken: validHeaderToken,
              kind: "hard-bounce",
              recipient: "alice@example.com",
            },
            {
              eventId: "e-verp",
              feedbackToken: validVerpToken,
              kind: "soft-bounce",
              recipient: "bob@example.com",
            },
            {
              eventId: "e-fallback",
              feedbackToken: foreignHeaderToken,
              kind: "complaint",
              messageId: "<msg-1@example.com>",
              recipient: "carol@example.com",
            },
            {
              eventId: "e-skip",
              feedbackToken: foreignHeaderToken,
              kind: "hard-bounce",
              recipient: "dave@example.com",
            },
          ],
        });

        const now = yield* DateTime.now;

        const timestamp = String(
          Math.floor(DateTime.toEpochMillis(now) / 1000)
        );

        const signature = yield* signBody(timestamp, rawBody, SIGNING_SECRET);

        yield* receiveSmtpNotification(
          { organizationId: ORG_ID, providerConnectionId: CONN_ID },
          {
            rawBody,
            signatureHeader: `v1=${signature}`,
            timestampHeader: timestamp,
          }
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.mock(ProviderConnections, {
                withSmtpWebhookSecret: () =>
                  Effect.succeed(Option.some(SIGNING_SECRET)),
              }),
              Layer.mock(DeliveryFeedback, {
                recordBatch: (items) =>
                  Effect.sync(() => {
                    for (const item of items) {
                      recorded.push({
                        feedback: item.feedback,
                        id: item.message.id,
                      });
                    }

                    return [];
                  }),
              }),
              Layer.mock(Organizations, {}),
              Layer.mock(SystemMailer, {})
            )
          )
        );

        assert.strictEqual(recorded.length, 3);
        assert.strictEqual(recorded[0]?.id, `smtp-webhook:${CONN_ID}:e-header`);
        assert.strictEqual("target" in (recorded[0]?.feedback ?? {}), true);
        assert.strictEqual(recorded[1]?.id, `smtp-webhook:${CONN_ID}:e-verp`);
        assert.strictEqual("target" in (recorded[1]?.feedback ?? {}), true);
        assert.strictEqual(
          recorded[2]?.id,
          `smtp-webhook:${CONN_ID}:e-fallback`
        );
        assert.deepStrictEqual(recorded[2]?.feedback, {
          expectedRecipient: "carol@example.com",
          kind: "complaint",
          providerMessageId: "<msg-1@example.com>",
        });
      }).pipe(Effect.provide(TOKENS_LAYER))
  );
});
