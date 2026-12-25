import { assert, describe, it } from "@effect/vitest";
import { ContactImportIdSchema, OrganizationIdSchema } from "@repo/domain";
import { Effect, Exit, Layer, Option, Ref } from "effect";

import { AddressVerifier } from "../address-checks/address-verifier.ts";
import { Integrations } from "../address-checks/integrations.ts";
import { Queue, QUEUE_RETRIES } from "../queue/queue.ts";
import type { QueueMessage } from "../queue/queue.ts";
import { ScriptedDnsLive } from "../sending-domains/scripted-dns.ts";
import {
  CONTACT_IMPORT_FAILED_MESSAGE,
  ContactImports,
  MAX_IMPORT_BATCHES_PER_DELIVERY,
  processContactImport,
} from "./contact-imports.ts";
import { ProcessContactImport } from "./process-contact-import.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const IMPORT_ID = ContactImportIdSchema.make("imp_01h455vb4pex5vsknk084sn02q");

const IMPORT_MESSAGE = new ProcessContactImport({
  importId: IMPORT_ID,
  organizationId: ORG_ID,
});

describe("Contact CSV import lifecycle", () => {
  it.effect(
    "does not mark an import failed while retries remain, then marks it failed on final retry exhaustion",
    () =>
      Effect.gen(function* retryExhaustion() {
        const failedCalls = yield* Ref.make<
          readonly { readonly id: string; readonly message: string }[]
        >([]);

        const failingImports = Layer.mock(ContactImports, {
          markFailed: (id, errorMessage) =>
            Ref.update(failedCalls, (calls) => [
              ...calls,
              { id, message: errorMessage },
            ]),
          processNextBatch: () => Effect.die(new Error("database unavailable")),
        });

        const noIntegrations = Layer.mock(Integrations, {
          withAddressVerificationCredentials: Effect.succeed(Option.none()),
        });

        const noVerifier = Layer.mock(AddressVerifier, {});

        const ports = Layer.mergeAll(
          failingImports,
          noIntegrations,
          noVerifier,
          ScriptedDnsLive,
          Layer.mock(Queue, { enqueue: () => Effect.void })
        );

        const retryExit = yield* processContactImport(
          IMPORT_MESSAGE,
          QUEUE_RETRIES
        ).pipe(Effect.provide(ports), Effect.exit);

        assert.isTrue(Exit.isFailure(retryExit));
        assert.deepStrictEqual(yield* Ref.get(failedCalls), []);

        const exhaustedExit = yield* processContactImport(
          IMPORT_MESSAGE,
          QUEUE_RETRIES + 1
        ).pipe(Effect.provide(ports), Effect.exit);

        assert.isTrue(Exit.isFailure(exhaustedExit));
        assert.deepStrictEqual(yield* Ref.get(failedCalls), [
          { id: IMPORT_ID, message: CONTACT_IMPORT_FAILED_MESSAGE },
        ]);
      })
  );

  it.effect(
    "enqueues continuation jobs through processNextBatch onContinue only on the final batch of a delivery",
    () =>
      Effect.gen(function* transactionalContinuation() {
        const enqueued = yield* Ref.make<readonly QueueMessage[]>([]);
        const onContinueBatches = yield* Ref.make<readonly number[]>([]);
        let batchIndex = 0;

        const imports = Layer.mock(ContactImports, {
          processNextBatch: (
            _id,
            _batchSize,
            _evaluateEmails,
            _onPending,
            onContinue
          ) =>
            Effect.gen(function* runBatch() {
              const current = batchIndex;
              batchIndex += 1;

              if (onContinue !== undefined) {
                yield* Ref.update(onContinueBatches, (list) => [
                  ...list,
                  current,
                ]);
                yield* onContinue();
              }

              return { hasMore: true };
            }),
        });

        const queue = Layer.mock(Queue, {
          enqueue: (messages) =>
            Ref.update(enqueued, (existing) => [...existing, ...messages]),
        });

        const noIntegrations = Layer.mock(Integrations, {
          withAddressVerificationCredentials: Effect.succeed(Option.none()),
        });

        const noVerifier = Layer.mock(AddressVerifier, {});

        yield* processContactImport(IMPORT_MESSAGE, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              imports,
              noIntegrations,
              noVerifier,
              queue,
              ScriptedDnsLive
            )
          )
        );

        assert.strictEqual(batchIndex, MAX_IMPORT_BATCHES_PER_DELIVERY);
        assert.deepStrictEqual(yield* Ref.get(onContinueBatches), [
          MAX_IMPORT_BATCHES_PER_DELIVERY - 1,
        ]);
        assert.strictEqual((yield* Ref.get(enqueued)).length, 1);
        assert.strictEqual(
          (yield* Ref.get(enqueued))[0]?._tag,
          "ProcessContactImport"
        );
      })
  );
});
