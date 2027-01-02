import { assert, describe, it } from "@effect/vitest";
import {
  ContactImportIdSchema,
  ContactImportNotFound,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SesConnection,
} from "@repo/domain";
import { DateTime, Effect, Exit, Layer, Option, Ref, Stream } from "effect";

import { AddressVerifier } from "../address-checks/address-verifier.ts";
import { Integrations } from "../address-checks/integrations.ts";
import { BillingAccounts } from "../billing/billing.ts";
import { DeploymentMode } from "../instance/instance-config.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { SyncProviderSuppression } from "../providers/suppression-sync-job.ts";
import { Queue, QUEUE_RETRIES } from "../queue/queue.ts";
import type { QueueMessage } from "../queue/queue.ts";
import { ScriptedDnsLive } from "../sending-domains/scripted-dns.ts";
import {
  CONTACT_IMPORT_FAILED_MESSAGE,
  ContactImports,
  exportContactImportSkippedRows,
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

  it.effect(
    "streams skipped-rows CSV lazily via Stream.paginate with a sanitized filename",
    () =>
      Effect.gen(function* lazySkippedExport() {
        const requestedCursors = yield* Ref.make<
          readonly (number | undefined)[]
        >([]);

        const pages = new Map<
          number | undefined,
          {
            readonly filename: string | null;
            readonly nextCursor: number | null;
            readonly rows: readonly {
              readonly email: string | null;
              readonly reason: string;
              readonly rowNumber: number;
            }[];
          }
        >([
          [
            undefined,
            {
              filename: "audience export.csv",
              nextCursor: 2,
              rows: [
                {
                  email: "=cmd@example.com",
                  reason: "Invalid email.",
                  rowNumber: 2,
                },
              ],
            },
          ],
          [
            2,
            {
              filename: "audience export.csv",
              nextCursor: null,
              rows: [
                {
                  email: null,
                  reason: "Missing email.",
                  rowNumber: 5,
                },
              ],
            },
          ],
        ]);

        const importsLayer = Layer.mock(ContactImports, {
          skippedRowsBatch: (_id, after) =>
            Ref.update(requestedCursors, (list) => [...list, after]).pipe(
              Effect.as(
                pages.get(after) ?? {
                  filename: null,
                  nextCursor: null,
                  rows: [],
                }
              )
            ),
        });

        const { body, filename } = yield* exportContactImportSkippedRows(
          IMPORT_ID
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              importsLayer,
              Layer.succeed(CurrentOrganization, { id: ORG_ID })
            )
          )
        );

        assert.strictEqual(filename, "skipped-audience-export.csv");
        assert.deepStrictEqual(yield* Ref.get(requestedCursors), [undefined]);

        const csv = yield* body.pipe(Stream.decodeText(), Stream.mkString);

        assert.deepStrictEqual(yield* Ref.get(requestedCursors), [
          undefined,
          2,
        ]);
        assert.strictEqual(
          csv,
          "row_number,email,reason\r\n2,'=cmd@example.com,Invalid email.\r\n5,,Missing email.\r\n"
        );
      })
  );

  it.effect(
    "fails skipped-rows CSV export with ContactImportNotFound before streaming",
    () =>
      Effect.gen(function* missingImportExport() {
        const importsLayer = Layer.mock(ContactImports, {
          skippedRowsBatch: () => Effect.fail(new ContactImportNotFound()),
        });

        const exit = yield* exportContactImportSkippedRows(IMPORT_ID).pipe(
          Effect.provide(
            Layer.mergeAll(
              importsLayer,
              Layer.succeed(CurrentOrganization, { id: ORG_ID })
            )
          ),
          Effect.exit
        );

        assert.isTrue(Exit.isFailure(exit));
      })
  );

  it.effect(
    "enqueues downstream provider suppression sync for imported bounces, complaints, and opt-outs",
    () =>
      Effect.gen(function* syncsImportedSuppressionsAndOptOuts() {
        const enqueued = yield* Ref.make<readonly QueueMessage[]>([]);

        const sesId = ProviderConnectionIdSchema.make(
          "pcn_01h455vb4pex5vsknk084sn02q"
        );

        const now = DateTime.makeUnsafe("2026-12-20T12:00:00Z");

        const sesConnection = new SesConnection({
          createdAt: now,
          defaultForCampaigns: true,
          defaultForTransactional: true,
          emailsPerMinute: null,
          from: { email: "news@acme.example", name: "Acme" },
          id: sesId,
          name: "Primary SES",
          provider: "ses",
          ses: {
            authMode: "access-key",
            bouncePreflight: null,
            configurationSetName: null,
            enforcementStatus: null,
            healthCheckedAt: null,
            productionAccessEnabled: true,
            region: "us-east-1",
            roleArn: null,
            sendingEnabled: true,
            snsConfirmedAt: null,
            tenantName: null,
            tenantStatus: null,
            tenantStatusCause: null,
            tenantStatusOrigin: null,
            tenantStatusUpdatedAt: null,
          },
          suppressionSync: {
            enabled: true,
            includeUnsubscribes: true,
            lastError: null,
            lastErrorAt: null,
            retryingCount: 0,
          },
        });

        const importsLayer = Layer.mock(ContactImports, {
          processNextBatch: () =>
            Effect.succeed({
              hasMore: false,
              optedOutEmails: ["optedout@example.com"],
              suppressedEntries: [
                { email: "bounced@example.com", reason: "hard-bounce" },
                { email: "complained@example.com", reason: "complaint" },
              ],
            }),
        });

        const queueLayer = Layer.mock(Queue, {
          enqueue: (messages) =>
            Ref.update(enqueued, (existing) => [...existing, ...messages]),
        });

        yield* processContactImport(IMPORT_MESSAGE).pipe(
          Effect.provide(
            Layer.mergeAll(
              importsLayer,
              queueLayer,
              ScriptedDnsLive,
              Layer.mock(AddressVerifier, {}),
              Layer.mock(Integrations, {
                withAddressVerificationCredentials: Effect.succeed(
                  Option.none()
                ),
              }),
              Layer.mock(ProviderConnections, {
                all: Effect.succeed([sesConnection]),
              }),
              Layer.succeed(CurrentOrganization, { id: ORG_ID })
            )
          )
        );

        const jobs = yield* Ref.get(enqueued);

        assert.deepStrictEqual(jobs, [
          new SyncProviderSuppression({
            email: "bounced@example.com",
            organizationId: ORG_ID,
            providerConnectionId: sesId,
            reason: "hard-bounce",
          }),
          new SyncProviderSuppression({
            email: "complained@example.com",
            organizationId: ORG_ID,
            providerConnectionId: sesId,
            reason: "complaint",
          }),
          new SyncProviderSuppression({
            email: "optedout@example.com",
            organizationId: ORG_ID,
            providerConnectionId: sesId,
            reason: "unsubscribe",
          }),
        ]);
      })
  );

  it.effect(
    "re-checks billing read-only before every batch iteration and fails mid-import cleanly",
    () =>
      Effect.gen(function* failsMidImportWhenOrgBecomesReadOnly() {
        let readOnlyChecks = 0;
        let batchCalls = 0;
        let failedMessage: string | null = null;

        yield* processContactImport(IMPORT_MESSAGE).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(DeploymentMode, { hosted: true }),
              Layer.mock(BillingAccounts, {
                isCurrentOrganizationReadOnly: Effect.sync(() => {
                  readOnlyChecks += 1;

                  return readOnlyChecks >= 2;
                }),
              }),
              Layer.mock(ContactImports, {
                markFailed: (_id, message) =>
                  Effect.sync(() => {
                    failedMessage = message;
                  }),
                processNextBatch: () =>
                  Effect.sync(() => {
                    batchCalls += 1;

                    return { hasMore: true };
                  }),
              }),
              Layer.mock(Queue, { enqueue: () => Effect.void }),
              ScriptedDnsLive,
              Layer.mock(AddressVerifier, {}),
              Layer.mock(Integrations, {
                withAddressVerificationCredentials: Effect.succeed(
                  Option.none()
                ),
              }),
              Layer.succeed(CurrentOrganization, { id: ORG_ID })
            )
          )
        );

        assert.strictEqual(batchCalls, 1);
        assert.strictEqual(readOnlyChecks, 2);
        assert.isNotNull(failedMessage);
      })
  );
});
