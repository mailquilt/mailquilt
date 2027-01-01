import { assert, describe, it } from "@effect/vitest";
import {
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
} from "@repo/domain";
import { Effect, Layer, Redacted } from "effect";
import { Base64 } from "effect/encoding";

import { BillingAccounts } from "../billing/billing.ts";
import { DeploymentMode } from "../instance/instance-config.ts";
import { SignedTokens, signedTokensLayer } from "../security/signed-tokens.ts";
import {
  Preferences,
  subscribeToList,
  updateTrackingFromPreferences,
} from "./preferences.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

const KEY_1 = `1:${Base64.encode(new Uint8Array(32).fill(7))}`;
const TOKENS_LAYER = signedTokensLayer(Redacted.make(KEY_1));

describe("Preferences hosted read-only guard", () => {
  it.effect(
    "blocks subscribeToList and tracking opt-in on a hosted read_only Billing Account while keeping tracking opt-out working",
    () =>
      Effect.gen(function* testHostedReadOnlyPreferences() {
        const tokens = yield* SignedTokens;

        const token = yield* tokens.sign(
          "preferences",
          `${ORG_ID}.${CONTACT_ID}`
        );

        let subscribeCalls = 0;
        const trackingCalls: boolean[] = [];

        const layer = Layer.mergeAll(
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.mock(BillingAccounts, {
            isOrganizationReadOnly: () => Effect.succeed(true),
          }),
          Layer.mock(Preferences, {
            subscribe: () =>
              Effect.sync(() => {
                subscribeCalls += 1;

                return true;
              }),
            updateTrackingConsent: (_contactId, allowed) =>
              Effect.sync(() => {
                trackingCalls.push(allowed);

                return true;
              }),
          })
        );

        const subscribeErr = yield* subscribeToList(token, LIST_ID).pipe(
          Effect.provide(layer),
          Effect.flip
        );

        assert.strictEqual(subscribeErr._tag, "InvalidToken");
        assert.strictEqual(subscribeCalls, 0);

        const optInErr = yield* updateTrackingFromPreferences(token, true).pipe(
          Effect.provide(layer),
          Effect.flip
        );

        assert.strictEqual(optInErr._tag, "InvalidToken");
        assert.deepStrictEqual(trackingCalls, []);

        yield* updateTrackingFromPreferences(token, false).pipe(
          Effect.provide(layer)
        );

        assert.deepStrictEqual(trackingCalls, [false]);
      }).pipe(Effect.provide(TOKENS_LAYER))
  );
});
