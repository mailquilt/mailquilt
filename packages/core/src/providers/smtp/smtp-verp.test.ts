import { assert, describe, it } from "@effect/vitest";
import {
  AutomationRunIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SmtpBounceMailbox,
  SmtpConnection,
  StepIdSchema,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Exit, Redacted } from "effect";
import { Base64 } from "effect/encoding";

import { InvalidToken } from "../../security/invalid-token.ts";
import { signedTokensLayer } from "../../security/signed-tokens.ts";
import type { DeliveryFeedbackTarget } from "./smtp-feedback-token.ts";
import {
  buildSmtpBounceEnvelope,
  extractVerpTokenFromAddress,
  signSmtpVerpToken,
  verpAddressFor,
  verifySmtpVerpToken,
} from "./smtp-verp.ts";

const KEY_1 = `1:${Base64.encode(new Uint8Array(32).fill(1))}`;
const TOKENS_LAYER = signedTokensLayer(Redacted.make(KEY_1));
const REFUSED = Exit.fail(new InvalidToken());
const NOW = DateTime.makeUnsafe("2026-12-20T12:00:00Z");

const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const ORG_B = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02r");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const RUN_ID = AutomationRunIdSchema.make("aur_01h455vb4pex5vsknk084sn02q");
const STEP_ID = StepIdSchema.make("Send_Welcome-Step1");

const TRX_ID = TransactionalMessageIdSchema.make(
  "trx_01h455vb4pex5vsknk084sn02q"
);

const makeConnection = (returnPath: string | null, useVerp: boolean) =>
  new SmtpConnection({
    bounceMailbox:
      returnPath === null
        ? null
        : new SmtpBounceMailbox({
            consecutiveFailures: 0,
            createdAt: NOW,
            folder: "INBOX",
            host: "imap.example.com",
            lastError: null,
            lastPolledAt: null,
            nextPollAt: NOW,
            port: 993,
            returnPath,
            security: "tls",
            updatedAt: NOW,
            useVerp,
          }),
    createdAt: NOW,
    defaultForCampaigns: true,
    defaultForTransactional: true,
    emailsPerMinute: null,
    from: { email: "news@acme.example", name: "Acme" },
    id: ProviderConnectionIdSchema.make("pcn_01h455vb4pex5vsknk084sn02q"),
    name: "SMTP",
    provider: "smtp",
    signsIn: false,
    smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
    webhookConfigured: false,
  });

describe("smtp verp tokens", () => {
  it.effect("round-trips all four target kinds and hides organizationId", () =>
    Effect.gen(function* roundTripAllKinds() {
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
        const token = yield* signSmtpVerpToken(ORG_A, target);

        assert.isFalse(token.includes("org_"));

        const verified = yield* verifySmtpVerpToken(ORG_A, token);
        assert.deepStrictEqual(verified, target);

        const upperVerified = yield* verifySmtpVerpToken(
          ORG_A,
          token.toUpperCase()
        );

        assert.deepStrictEqual(upperVerified, target);
      }
    }).pipe(Effect.provide(TOKENS_LAYER))
  );

  it.effect("refuses cross-organization and tampered VERP tokens", () =>
    Effect.gen(function* crossOrgAndTamper() {
      const token = yield* signSmtpVerpToken(ORG_A, {
        campaignId: CAMPAIGN_ID,
        contactId: CONTACT_ID,
        kind: "campaign",
      });

      assert.deepStrictEqual(
        yield* verifySmtpVerpToken(ORG_B, token).pipe(Effect.exit),
        REFUSED
      );

      const lastDash = token.lastIndexOf("-");
      const tampered = `${token.slice(0, lastDash + 1)}${token[lastDash + 1] === "0" ? "1" : "0"}${token.slice(lastDash + 2)}`;

      assert.deepStrictEqual(
        yield* verifySmtpVerpToken(ORG_A, tampered).pipe(Effect.exit),
        REFUSED
      );
    }).pipe(Effect.provide(TOKENS_LAYER))
  );

  it("builds and extracts VERP addresses cleanly", () => {
    const sampleSubaddress = [
      "1",
      "t.01h455vb4pex5vsknk084sn02q",
      "0000111122223333",
    ].join("-");

    assert.strictEqual(
      verpAddressFor("bounces@example.com", sampleSubaddress),
      `bounces+${sampleSubaddress}@example.com`
    );
    assert.strictEqual(
      verpAddressFor("bounces+existing@example.com", sampleSubaddress),
      `bounces+${sampleSubaddress}@example.com`
    );

    assert.strictEqual(
      extractVerpTokenFromAddress(
        `Bounce Handler <BOUNCES+${sampleSubaddress.toUpperCase()}@EXAMPLE.COM>`,
        "bounces@example.com"
      ),
      sampleSubaddress.toUpperCase()
    );
    assert.strictEqual(
      extractVerpTokenFromAddress(
        `other+${sampleSubaddress}@example.com`,
        "bounces@example.com"
      ),
      null
    );
    assert.strictEqual(
      extractVerpTokenFromAddress(
        `bounces+${sampleSubaddress}@other.example`,
        "bounces@example.com"
      ),
      null
    );
    assert.strictEqual(
      extractVerpTokenFromAddress("bounces@example.com", "bounces@example.com"),
      null
    );
  });

  it.effect(
    "builds envelopeFrom based on bounceMailbox returnPath and useVerp",
    () =>
      Effect.gen(function* buildEnvelope() {
        const target: DeliveryFeedbackTarget = {
          kind: "transactional",
          messageId: TRX_ID,
        };

        assert.isUndefined(
          yield* buildSmtpBounceEnvelope(
            ORG_A,
            makeConnection(null, false),
            target
          )
        );

        assert.strictEqual(
          yield* buildSmtpBounceEnvelope(
            ORG_A,
            makeConnection("bounces@example.com", false),
            target
          ),
          "bounces@example.com"
        );

        const verpEnvelope = yield* buildSmtpBounceEnvelope(
          ORG_A,
          makeConnection("bounces@example.com", true),
          target
        );

        assert.isDefined(verpEnvelope);

        const extracted = extractVerpTokenFromAddress(
          verpEnvelope ?? "",
          "bounces@example.com"
        );

        assert.isNotNull(extracted);
        assert.deepStrictEqual(
          yield* verifySmtpVerpToken(ORG_A, extracted ?? ""),
          target
        );
      }).pipe(Effect.provide(TOKENS_LAYER))
  );
});
