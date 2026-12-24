import { assert, describe, it } from "@effect/vitest";
import {
  AutomationRunIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
  StepIdSchema,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import { Effect, Exit, Redacted } from "effect";
import { Base64 } from "effect/encoding";

import { InvalidToken } from "../../security/invalid-token.ts";
import {
  SignedTokens,
  signedTokensLayer,
} from "../../security/signed-tokens.ts";
import {
  messageIdCandidates,
  normalizeMessageId,
  signSmtpFeedbackToken,
  SMTP_FEEDBACK_HEADER,
  verifySmtpFeedbackToken,
} from "./smtp-feedback-token.ts";
import type { DeliveryFeedbackTarget } from "./smtp-feedback-token.ts";

const KEY_1 = `1:${Base64.encode(new Uint8Array(32).fill(1))}`;

const TOKENS_LAYER = signedTokensLayer(Redacted.make(KEY_1));

const REFUSED = Exit.fail(new InvalidToken());

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");

const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

const RUN_ID = AutomationRunIdSchema.make("aur_01h455vb4pex5vsknk084sn02q");

const STEP_ID = StepIdSchema.make("send_welcome");

const TRX_ID = TransactionalMessageIdSchema.make(
  "trx_01h455vb4pex5vsknk084sn02q"
);

const swapCharacter = (text: string, index: number) =>
  `${text.slice(0, index)}${text[index] === "A" ? "B" : "A"}${text.slice(index + 1)}`;

describe("smtp feedback token", () => {
  it("exports the expected header name", () => {
    assert.strictEqual(SMTP_FEEDBACK_HEADER, "X-Mailquilt-Feedback");
  });

  it.effect("round-trips every delivery feedback target kind", () =>
    Effect.gen(function* roundTripTargets() {
      const targets: readonly DeliveryFeedbackTarget[] = [
        { campaignId: CAMPAIGN_ID, contactId: CONTACT_ID, kind: "campaign" },
        {
          automationRunId: RUN_ID,
          automationStepId: STEP_ID,
          contactId: CONTACT_ID,
          kind: "automation",
        },
        { kind: "transactional", messageId: TRX_ID },
        { contactId: CONTACT_ID, kind: "confirmation" },
      ];

      for (const target of targets) {
        const token = yield* signSmtpFeedbackToken(ORG_ID, target);
        const verified = yield* verifySmtpFeedbackToken(token);

        assert.deepStrictEqual(verified, {
          organizationId: ORG_ID,
          target,
        });
      }
    }).pipe(Effect.provide(TOKENS_LAYER))
  );

  it.effect("refuses tampered tokens", () =>
    Effect.gen(function* tampered() {
      const token = yield* signSmtpFeedbackToken(ORG_ID, {
        campaignId: CAMPAIGN_ID,
        contactId: CONTACT_ID,
        kind: "campaign",
      });

      const [version = "", body = "", tag = ""] = token.split(".");

      const candidates = [
        `${version}.${swapCharacter(body, 2)}.${tag}`,
        `${version}.${body}.${swapCharacter(tag, 2)}`,
        `${version}.${body}`,
        `${token}.extra`,
        "",
      ];

      for (const candidate of candidates) {
        const result = yield* verifySmtpFeedbackToken(candidate).pipe(
          Effect.exit
        );

        assert.deepStrictEqual(result, REFUSED, candidate);
      }
    }).pipe(Effect.provide(TOKENS_LAYER))
  );

  it.effect("refuses tokens signed for a different purpose", () =>
    Effect.gen(function* wrongPurpose() {
      const tokens = yield* SignedTokens;

      const token = yield* tokens.sign(
        "unsubscribe",
        `c.${ORG_ID}.${CAMPAIGN_ID}.${CONTACT_ID}`
      );

      const result = yield* verifySmtpFeedbackToken(token).pipe(Effect.exit);

      assert.deepStrictEqual(result, REFUSED);
    }).pipe(Effect.provide(TOKENS_LAYER))
  );

  it.effect("refuses malformed payloads even with a valid signature", () =>
    Effect.gen(function* malformedPayloads() {
      const tokens = yield* SignedTokens;

      const badPayloads = [
        "",
        `x.${ORG_ID}.${CAMPAIGN_ID}.${CONTACT_ID}`,
        `c.${ORG_ID}.${CAMPAIGN_ID}`,
        `c.${ORG_ID}.${CAMPAIGN_ID}.${CONTACT_ID}.extra`,
        `c.not_an_org.${CAMPAIGN_ID}.${CONTACT_ID}`,
        `c.${ORG_ID}.${CONTACT_ID}.${CAMPAIGN_ID}`,
        `a.${ORG_ID}.${RUN_ID}.${STEP_ID}`,
        `a.${ORG_ID}.${RUN_ID}.${STEP_ID}.${CAMPAIGN_ID}`,
        `a.${ORG_ID}.${RUN_ID}.invalid step id!.${CONTACT_ID}`,
        `t.${ORG_ID}.${CAMPAIGN_ID}`,
        `t.${ORG_ID}.${TRX_ID}.extra`,
        `f.${ORG_ID}.${CAMPAIGN_ID}`,
        `f.${ORG_ID}`,
      ];

      for (const payload of badPayloads) {
        const token = yield* tokens.sign("smtp-bounce", payload);
        const result = yield* verifySmtpFeedbackToken(token).pipe(Effect.exit);

        assert.deepStrictEqual(result, REFUSED, payload);
      }
    }).pipe(Effect.provide(TOKENS_LAYER))
  );
});

describe("message id normalization", () => {
  it("trims whitespace and strips one or more surrounding angle brackets", () => {
    assert.strictEqual(
      normalizeMessageId("  <abc@mail.example>  "),
      "abc@mail.example"
    );
    assert.strictEqual(
      normalizeMessageId("<<<abc@mail.example>>>"),
      "abc@mail.example"
    );
    assert.strictEqual(
      normalizeMessageId("abc@mail.example"),
      "abc@mail.example"
    );
    assert.strictEqual(normalizeMessageId("   <  >   "), "");
    assert.strictEqual(normalizeMessageId(""), "");
  });

  it("returns bare and bracketed candidates or empty list when blank", () => {
    assert.deepStrictEqual(messageIdCandidates("<abc@mail.example>"), [
      "abc@mail.example",
      "<abc@mail.example>",
    ]);
    assert.deepStrictEqual(messageIdCandidates("  <<abc@mail.example>>  "), [
      "abc@mail.example",
      "<abc@mail.example>",
    ]);
    assert.deepStrictEqual(messageIdCandidates("abc@mail.example"), [
      "abc@mail.example",
      "<abc@mail.example>",
    ]);
    assert.deepStrictEqual(messageIdCandidates("   "), []);
    assert.deepStrictEqual(messageIdCandidates("<>"), []);
  });
});
