import { assert, describe, it } from "@effect/vitest";
import { OrganizationIdSchema } from "@repo/domain";
import { DateTime, Effect, Layer } from "effect";

import { SystemMailer } from "../instance/system-mailer.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { DeliveryFeedback } from "./delivery-feedback.ts";
import { processProviderFeedback } from "./provider-feedback-job.ts";
import { ProcessProviderFeedback } from "./provider-feedback-message.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const NOW = DateTime.makeUnsafe("2026-12-20T12:00:00Z");

describe(processProviderFeedback, () => {
  it.effect(
    "forwards additionalClaims to recordBatchWithOutcomes for multi-item batches",
    () =>
      Effect.gen(function* forwardClaimsForMultiItemBatch() {
        let receivedClaims:
          | readonly { readonly expiresAt: DateTime.Utc; readonly id: string }[]
          | undefined;

        let receivedCount = 0;

        const job = new ProcessProviderFeedback({
          additionalClaims: [{ expiresAt: NOW, id: "sig_tok_1" }],
          items: [
            {
              feedback: { kind: "hard-bounce", providerMessageId: "msg_1" },
              message: { expiresAt: NOW, id: "evt_1" },
            },
            {
              feedback: { kind: "complaint", providerMessageId: "msg_2" },
              message: { expiresAt: NOW, id: "evt_2" },
            },
          ],
          organizationId: ORG_ID,
        });

        yield* processProviderFeedback(job).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              Layer.mock(Organizations, {}),
              Layer.mock(SystemMailer, {}),
              Layer.mock(DeliveryFeedback, {
                recordBatchWithOutcomes: (items, additionalClaims) => {
                  receivedCount = items.length;
                  receivedClaims = additionalClaims;

                  return Effect.succeed({
                    autoPaused: [],
                    outcomes: [],
                    recordedCount: 0,
                  });
                },
              })
            )
          )
        );

        assert.strictEqual(receivedCount, 2);
        assert.deepStrictEqual(receivedClaims, [
          { expiresAt: NOW, id: "sig_tok_1" },
        ]);
      })
  );
});
