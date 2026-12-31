import { assert, describe, it } from "@effect/vitest";
import {
  OrganizationIdSchema,
  PlanVolumeLimitReached,
  ProviderConnectionIdSchema,
  TransactionalMessageAccepted,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import type { Organization } from "@repo/domain";
import { Effect, Layer } from "effect";
import { Dns } from "effect/net";

import { BillingAccounts } from "../billing/billing.ts";
import { DeploymentMode } from "../instance/instance-config.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { Queue } from "../queue/queue.ts";
import { SendingDomains } from "../sending-domains/sending-domains.ts";
import { Templates } from "../templates/templates.ts";
import {
  sendTransactionalBatchRequest,
  sendTransactionalMessageRequest,
} from "./send-transactional-request.ts";
import { TransactionalMessages } from "./transactional-messages.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const MSG_1 = TransactionalMessageIdSchema.make(
  "trx_01h455vb4pex5vsknk084sn001"
);

const MSG_2 = TransactionalMessageIdSchema.make(
  "trx_01h455vb4pex5vsknk084sn002"
);

const ORG = {
  brandKit: null,
  id: ORG_ID,
  legalFooter: null,
  name: "Acme",
  onboardingGoal: null,
  ownBillingAccount: true,
  postalAddress: null,
  publicArchiveDescription: null,
  publicArchiveEnabled: false,
  publicArchiveSlug: null,
  publicArchiveTitle: null,
  recipientLocale: "en",
  role: "owner",
  suspendedAt: null,
  suspendedReason: null,
  trackingDomain: null,
  trackingDomainLastCheck: null,
  trackingDomainVerifiedAt: null,
  transactionalBodyRetentionDays: 30,
} satisfies Organization;

describe("sendTransactionalBatchRequest idempotency batching", () => {
  it.effect(
    "calls findByIdempotencyKeys once with unique keys instead of looping findByIdempotencyKey",
    () =>
      Effect.gen(function* batchIdempotencyLookup() {
        let singleCalls = 0;
        let batchCalls = 0;
        let seenKeys: readonly string[] = [];

        const accepted1 = new TransactionalMessageAccepted({
          id: MSG_1,
          sandbox: false,
          scheduledFor: null,
          status: "queued",
        });

        const accepted2 = new TransactionalMessageAccepted({
          id: MSG_2,
          sandbox: false,
          scheduledFor: null,
          status: "queued",
        });

        const result = yield* sendTransactionalBatchRequest({
          messages: [
            {
              html: "<p>One</p>",
              idempotencyKey: "key-1",
              providerConnectionId: CONN_ID,
              subject: "One",
              to: "a@example.com",
            },
            {
              html: "<p>Two</p>",
              idempotencyKey: "key-2",
              providerConnectionId: CONN_ID,
              subject: "Two",
              to: "b@example.com",
            },
            {
              html: "<p>Dup</p>",
              idempotencyKey: "key-1",
              providerConnectionId: CONN_ID,
              subject: "Dup",
              to: "a@example.com",
            },
          ],
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              Layer.succeed(DeploymentMode, { hosted: false }),
              Layer.mock(Organizations, {
                current: Effect.succeed(ORG),
                isSuspended: Effect.succeed(false),
              }),
              Layer.mock(BillingAccounts, {}),
              Layer.mock(ProviderConnections, {}),
              Layer.mock(SendingDomains, {}),
              Layer.mock(Templates, {}),
              Layer.mock(Dns.Dns, {}),
              Layer.mock(Queue, { enqueue: () => Effect.void }),
              Layer.mock(TransactionalMessages, {
                createBatchAndEnqueue: () =>
                  Effect.die("expected all items to be deduplicated"),
                findByIdempotencyKey: () => {
                  singleCalls += 1;

                  return Effect.die("expected batched lookup");
                },
                findByIdempotencyKeys: (keys) => {
                  batchCalls += 1;
                  seenKeys = keys;

                  return Effect.succeed(
                    new Map([
                      ["key-1", accepted1],
                      ["key-2", accepted2],
                    ])
                  );
                },
              })
            )
          )
        );

        assert.strictEqual(singleCalls, 0);
        assert.strictEqual(batchCalls, 1);
        assert.deepStrictEqual(seenKeys, ["key-1", "key-2"]);
        assert.deepStrictEqual(
          result.messages.map((item) => item.id),
          [MSG_1, MSG_2, MSG_1]
        );
      })
  );

  it.effect(
    "passes normalized recipient counts as intendedCount to checkSendVolume for single and batch transactional sends",
    () =>
      Effect.gen(function* testTransactionalIntendedCountEnforcement() {
        const seenCounts: number[] = [];

        const makeVolumeLimitLayer = (remaining: number) =>
          Layer.mergeAll(
            Layer.succeed(CurrentOrganization, { id: ORG_ID }),
            Layer.succeed(DeploymentMode, { hosted: true }),
            Layer.mock(Organizations, {
              current: Effect.succeed(ORG),
              isSuspended: Effect.succeed(false),
            }),
            Layer.mock(BillingAccounts, {
              checkSendVolume: (
                _mode,
                _now,
                _actingUserId,
                intendedCount = 0
              ) => {
                seenCounts.push(intendedCount);

                if (intendedCount > remaining) {
                  return Effect.fail(
                    new PlanVolumeLimitReached({
                      allowance: 100,
                      limit: 100,
                      plan: "agency",
                      scope: "organization",
                      sentCount: 100 - remaining,
                    })
                  );
                }

                return Effect.void;
              },
            }),
            Layer.mock(ProviderConnections, {}),
            Layer.mock(SendingDomains, {}),
            Layer.mock(Templates, {}),
            Layer.mock(Dns.Dns, {}),
            Layer.mock(Queue, { enqueue: () => Effect.void }),
            Layer.mock(TransactionalMessages, {
              createAndEnqueue: () =>
                Effect.die("should fail before enqueueing"),
              createBatchAndEnqueue: () =>
                Effect.die("should fail before enqueueing batch"),
              findByIdempotencyKeys: () =>
                Effect.succeed(
                  new Map([
                    [
                      "already-sent",
                      new TransactionalMessageAccepted({
                        id: MSG_1,
                        sandbox: false,
                        scheduledFor: null,
                        status: "queued",
                      }),
                    ],
                  ])
                ),
            })
          );

        const singleFailure = yield* sendTransactionalMessageRequest({
          bcc: ["bcc@example.com", "to@example.com"],
          cc: ["cc@example.com"],
          html: "<p>Hi</p>",
          providerConnectionId: CONN_ID,
          subject: "Hi",
          to: "to@example.com",
        }).pipe(Effect.provide(makeVolumeLimitLayer(1)), Effect.flip);

        assert.strictEqual(singleFailure._tag, "PlanVolumeLimitReached");

        const batchFailure = yield* sendTransactionalBatchRequest({
          messages: [
            {
              html: "<p>Already sent</p>",
              idempotencyKey: "already-sent",
              providerConnectionId: CONN_ID,
              subject: "Already sent",
              to: "dup@example.com",
            },
            {
              cc: ["cc1@example.com", "cc2@example.com"],
              html: "<p>Sandbox</p>",
              providerConnectionId: CONN_ID,
              sandbox: true,
              subject: "Sandbox",
              to: "sandbox@example.com",
            },
            {
              cc: ["cc@example.com"],
              html: "<p>First</p>",
              providerConnectionId: CONN_ID,
              subject: "First",
              to: "first@example.com",
            },
            {
              bcc: ["bcc1@example.com", "bcc2@example.com"],
              html: "<p>Second</p>",
              providerConnectionId: CONN_ID,
              subject: "Second",
              to: "second@example.com",
            },
          ],
        }).pipe(Effect.provide(makeVolumeLimitLayer(1)), Effect.flip);

        assert.strictEqual(batchFailure._tag, "PlanVolumeLimitReached");
        assert.deepStrictEqual(seenCounts, [3, 5]);
      })
  );
});
