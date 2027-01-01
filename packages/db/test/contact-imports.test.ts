import { PgClient } from "@effect/sql-pg";
import { assert, describe, it, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  CONTACT_IMPORT_BATCH_SIZE,
  ContactImports,
  Sessions,
} from "@repo/core";
import {
  ContactImportIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
import {
  DateTime,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
  Stream,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { DatabaseLive } from "../src/database.ts";
import { ContactImportsLive } from "../src/repositories/contact-imports.ts";
import { streamPlatformUpload } from "../src/repositories/contact-imports/upload-stream.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { migratedDatabase, PostgresLive, testCipherLayer } from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_import_owner");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const buildCsvLines = (start: number, count: number) => {
  const lines: string[] = [];

  for (let index = start; index < start + count; index += 1) {
    lines.push(`user${index}@example.com,User ${index}`);
  }

  return `${lines.join("\n")}\n`;
};

const setupContactImportsDatabase = Effect.gen(function* setupDb() {
  const url = yield* migratedDatabase;
  const pg = PgClient.layer({ url: Redacted.make(url) });
  const observerPg = PgClient.layer({ url: Redacted.make(url) });
  const database = DatabaseLive.pipe(Layer.provideMerge(pg));

  yield* Effect.gen(function* seedOrgAndMember() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      insert into users (id, name, email)
      values (${OWNER_ID}, 'Owner', 'owner@example.com')
    `;
    yield* sql`
      insert into organizations (id, name)
      values (${ORG_ID}, 'Acme Imports')
    `;
    yield* sql`
      insert into members (id, organization_id, user_id, role)
      values ('mem_import_owner', ${ORG_ID}, ${OWNER_ID}, 'owner')
    `;
  }).pipe(Effect.provide(pg));

  const sessions = Layer.succeed(Sessions, {
    currentUser: Effect.succeed(
      Option.some({
        email: "owner@example.com",
        id: OWNER_ID,
        ipAddress: Option.none(),
        signedInAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
      })
    ),
  });

  const repos = Layer.mergeAll(
    pg,
    sessions,
    OrganizationsLive.pipe(
      Layer.provide(Layer.mergeAll(database, testCipherLayer)),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    ContactImportsLive.pipe(
      Layer.provide(Layer.mergeAll(database, testCipherLayer)),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    RateLimiterLive.pipe(Layer.provide(database))
  );

  return { observerPg, repos, url };
});

const runAsOrgOwner = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

const makeGatedCsvStream = (chunks: readonly (Uint8Array | null)[]) =>
  Effect.gen(function* buildGatedCsvStream() {
    const gates: {
      readonly pulled: Deferred.Deferred<undefined>;
      readonly release: Deferred.Deferred<undefined>;
    }[] = [];

    const segments: Stream.Stream<Uint8Array, never, never>[] = [];

    for (const [index, chunk] of chunks.entries()) {
      if (index === 0) {
        if (chunk === null) {
          segments.push(Stream.fromEffect(Effect.never));
        } else {
          segments.push(Stream.succeed(chunk));
        }

        continue;
      }

      const pulled = yield* Deferred.make<undefined>();
      const release = yield* Deferred.make<undefined>();

      gates.push({ pulled, release });

      if (chunk === null) {
        segments.push(
          Stream.fromEffect(
            Deferred.succeed(pulled, undefined).pipe(
              Effect.andThen(Effect.never)
            )
          )
        );
      } else {
        segments.push(
          Stream.fromEffect(
            Deferred.succeed(pulled, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.as(chunk)
            )
          )
        );
      }
    }

    let stream: Stream.Stream<Uint8Array, never, never> = Stream.empty;

    for (const segment of segments) {
      stream = Stream.concat(stream, segment);
    }

    return { gates, stream };
  });

const collectCsvUploadStream = (
  stream: Stream.Stream<Uint8Array, never, never>
) =>
  Effect.gen(function* collectParsedCsvUpload() {
    const stagedRows: {
      readonly rowNumber: number;
      readonly values: readonly string[];
    }[] = [];

    const { headers, sampleRows } = yield* streamPlatformUpload(stream, {
      filename: "contacts.csv",
      onBatch: (batch) =>
        Effect.sync(() => {
          for (const row of batch) {
            stagedRows.push({
              rowNumber: row.rowNumber,
              values: row.values,
            });
          }
        }),
      onHeaders: () => Effect.void,
      sourcePlatform: "csv",
    });

    return { headers, sampleRows, stagedRows };
  });

describe("streamPlatformUpload CSV UTF-8 and backpressure", () => {
  it.effect(
    "rejects a truncated multibyte UTF-8 sequence at end of stream",
    () =>
      Effect.gen(function* rejectTruncatedUtf8() {
        const prefix = new TextEncoder().encode(
          "email,name\njose@example.com,Jos"
        );

        const truncated = new Uint8Array([...prefix, 0xc3]);

        const error = yield* collectCsvUploadStream(
          Stream.make(truncated)
        ).pipe(Effect.flip);

        assert.strictEqual(error._tag, "InvalidCsvFile");
        assert.include(error.detail, "valid UTF-8");
      })
  );

  it.effect(
    "decodes valid multibyte UTF-8 characters split across stream chunk boundaries",
    () =>
      Effect.gen(function* decodeSplitUtf8() {
        const fullBytes = new TextEncoder().encode(
          "email,name,note\njose@example.com,José,Café 🎉\n"
        );

        const eAccentIndex = fullBytes.indexOf(0xc3);
        const emojiIndex = fullBytes.indexOf(0xf0);
        assert.isAbove(eAccentIndex, 0);
        assert.isAbove(emojiIndex, eAccentIndex);

        const chunk1 = fullBytes.subarray(0, eAccentIndex + 1);
        const chunk2 = fullBytes.subarray(eAccentIndex + 1, emojiIndex + 2);
        const chunk3 = fullBytes.subarray(emojiIndex + 2);

        const parsed = yield* collectCsvUploadStream(
          Stream.make(chunk1, chunk2, chunk3)
        );

        assert.deepStrictEqual(parsed.headers, ["email", "name", "note"]);
        assert.deepStrictEqual(parsed.stagedRows, [
          {
            rowNumber: 1,
            values: ["jose@example.com", "José", "Café 🎉"],
          },
        ]);
      })
  );

  it.effect(
    "flushes earlier staged batches before the next stream chunk is even pulled",
    () =>
      Effect.gen(function* streamInBatchesBeforeEof() {
        const events: string[] = [];
        const batchSizes: number[] = [];
        const firstBatchFlushed = yield* Deferred.make<undefined>();

        const gatedStream = Stream.concat(
          Stream.succeed(
            new TextEncoder().encode(
              "email,name\na@example.com,A\nb@example.com,B\n"
            )
          ),
          Stream.fromEffect(
            Effect.gen(function* waitForFirstBatch() {
              assert.isTrue(yield* Deferred.isDone(firstBatchFlushed));
              events.push("chunk2:pulled");

              return new TextEncoder().encode(
                "c@example.com,C\nd@example.com,D\ne@example.com,E\n"
              );
            })
          )
        );

        const result = yield* streamPlatformUpload(gatedStream, {
          batchSize: 2,
          filename: "contacts.csv",
          onBatch: (rows) =>
            Effect.gen(function* handleBatch() {
              events.push(`batch:${rows.map((r) => r.rowNumber).join(",")}`);
              batchSizes.push(rows.length);

              if (rows[0]?.rowNumber === 1) {
                yield* Deferred.succeed(firstBatchFlushed, undefined);
              }
            }),
          onHeaders: (headers) =>
            Effect.sync(() => {
              events.push(`headers:${headers.join(",")}`);
            }),
          sourcePlatform: "csv",
        });

        assert.deepStrictEqual(result.headers, ["email", "name"]);
        assert.strictEqual(result.totalRows, 5);
        assert.strictEqual(result.sampleRows.length, 5);
        assert.deepStrictEqual(batchSizes, [2, 2, 1]);
        assert.deepStrictEqual(events, [
          "headers:email,name",
          "batch:1,2",
          "chunk2:pulled",
          "batch:3,4",
          "batch:5",
        ]);
      })
  );
});

layer(PostgresLive, { timeout: "2 minutes" })(
  "ContactImportsLive Postgres streaming and pruning",
  (test) => {
    test.effect(
      "commits staged row batches before EOF without holding a single transaction open, keeps incomplete uploads hidden and unstartable, and cleans up on mid-stream failure",
      () =>
        Effect.gen(function* verifyOutOfTransactionStreaming() {
          const { observerPg, repos } = yield* setupContactImportsDatabase;

          const chunk1 = new TextEncoder().encode(
            `email,name\n${buildCsvLines(1, CONTACT_IMPORT_BATCH_SIZE)}`
          );

          const chunk2 = new TextEncoder().encode(
            buildCsvLines(CONTACT_IMPORT_BATCH_SIZE + 1, 3)
          );

          const chunk1Emitted = yield* Deferred.make<undefined>();
          const allowChunk2 = yield* Deferred.make<undefined>();

          const slowUploadStream = Stream.concat(
            Stream.fromEffect(
              Effect.sync(() => chunk1).pipe(
                Effect.tap(() => Deferred.succeed(chunk1Emitted, undefined))
              )
            ),
            Stream.fromEffect(
              Deferred.await(allowChunk2).pipe(Effect.as(chunk2))
            )
          );

          const uploadFiber = yield* Effect.gen(function* runUpload() {
            const contactImports = yield* ContactImports;

            return yield* contactImports.createFromStream(
              "slow.csv",
              slowUploadStream
            );
          }).pipe(runAsOrgOwner, Effect.provide(repos), Effect.forkChild);

          yield* Deferred.await(chunk1Emitted);

          let committedImportId: string | null = null;
          let visibleRowCount = 0;

          for (let attempt = 0; attempt < 200; attempt += 1) {
            const observed = yield* Effect.gen(function* inspectCommitted() {
              const sql = yield* SqlClient.SqlClient;

              const [row] = yield* sql<{
                readonly id: string;
                readonly staged_at: Date | null;
                readonly row_count: number;
              }>`
                select
                  ci.id,
                  ci.staged_at,
                  (select count(*)::int from contact_import_rows r where r.import_id = ci.id) as row_count
                from contact_imports ci
                where ci.organization_id = ${ORG_ID}
                limit 1
              `;

              return row;
            }).pipe(Effect.provide(observerPg));

            if (
              observed !== undefined &&
              observed.row_count === CONTACT_IMPORT_BATCH_SIZE
            ) {
              assert.isNull(observed.staged_at);
              committedImportId = observed.id;
              visibleRowCount = observed.row_count;
              break;
            }

            yield* TestClock.withLive(Effect.sleep(Duration.millis(10)));
          }

          assert.strictEqual(visibleRowCount, CONTACT_IMPORT_BATCH_SIZE);
          assert.isNotNull(committedImportId);

          const hiddenImportId = ContactImportIdSchema.make(
            committedImportId ?? "imp_01h455vb4pex5vsknk084sn02q"
          );

          const [getWhileUploading, pageWhileUploading, startWhileUploading] =
            yield* Effect.gen(function* checkVisibilityDuringUpload() {
              const contactImports = yield* ContactImports;

              const got = yield* contactImports
                .get(hiddenImportId)
                .pipe(Effect.flip);

              const listed = yield* contactImports.page({});

              const started = yield* contactImports
                .start(
                  hiddenImportId,
                  [],
                  { emailColumn: 0, fields: {} },
                  () => Effect.void
                )
                .pipe(Effect.flip);

              return [got, listed, started] as const;
            }).pipe(runAsOrgOwner, Effect.provide(repos));

          assert.strictEqual(getWhileUploading._tag, "ContactImportNotFound");
          assert.strictEqual(pageWhileUploading.total, 0);
          assert.strictEqual(startWhileUploading._tag, "ContactImportNotFound");

          yield* Deferred.succeed(allowChunk2, undefined);
          const created = yield* Fiber.join(uploadFiber);

          assert.strictEqual(created.id, committedImportId);
          assert.strictEqual(created.status, "pending_mapping");
          assert.strictEqual(created.totalRows, CONTACT_IMPORT_BATCH_SIZE + 3);

          const failingStream = Stream.make(
            chunk1,
            new TextEncoder().encode('"unclosed-quote@example.com,Broken')
          );

          const failedUpload = yield* Effect.gen(function* runFailingUpload() {
            const contactImports = yield* ContactImports;

            return yield* contactImports
              .createFromStream("broken.csv", failingStream)
              .pipe(Effect.flip);
          }).pipe(runAsOrgOwner, Effect.provide(repos));

          assert.strictEqual(failedUpload._tag, "InvalidCsvFile");

          const remainingAfterFailure = yield* Effect.gen(
            function* countRowsAfterFailure() {
              const sql = yield* SqlClient.SqlClient;

              const [counts] = yield* sql<{
                readonly imports: number;
                readonly rows: number;
              }>`
                select
                  (select count(*)::int from contact_imports where organization_id = ${ORG_ID} and id <> ${created.id}) as imports,
                  (select count(*)::int from contact_import_rows where organization_id = ${ORG_ID} and import_id <> ${created.id}) as rows
              `;

              return counts;
            }
          ).pipe(Effect.provide(observerPg));

          assert.deepStrictEqual(remainingAfterFailure, {
            imports: 0,
            rows: 0,
          });
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- creates a fresh migrated Postgres database and streams staged CSV row batches.
      30_000
    );

    test.effect(
      "prunes abandoned pending_mapping, incomplete uploads, and stale queued/processing imports with bounded row deletion",
      () =>
        Effect.gen(function* verifyStaleAndChunkedPruning() {
          const { observerPg, repos } = yield* setupContactImportsDatabase;

          const uploaded = yield* Effect.gen(function* createTestImports() {
            const contactImports = yield* ContactImports;

            const largePending = yield* contactImports.createFromStream(
              "large-pending.csv",
              Stream.make(
                new TextEncoder().encode(
                  `email,name\n${buildCsvLines(1, 5500)}`
                )
              )
            );

            const staleQueued = yield* contactImports.createFromStream(
              "stale-queued.csv",
              Stream.make(
                new TextEncoder().encode("email,name\na@example.com,A\n")
              )
            );

            yield* contactImports.start(
              staleQueued.id,
              [],
              { emailColumn: 0, fields: {} },
              () => Effect.void
            );

            const staleProcessing = yield* contactImports.createFromStream(
              "stale-processing.csv",
              Stream.make(
                new TextEncoder().encode("email,name\nb@example.com,B\n")
              )
            );

            yield* contactImports.start(
              staleProcessing.id,
              [],
              { emailColumn: 0, fields: {} },
              () => Effect.void
            );

            const freshQueued = yield* contactImports.createFromStream(
              "fresh-queued.csv",
              Stream.make(
                new TextEncoder().encode("email,name\nc@example.com,C\n")
              )
            );

            yield* contactImports.start(
              freshQueued.id,
              [],
              { emailColumn: 0, fields: {} },
              () => Effect.void
            );

            return {
              freshQueued,
              largePending,
              staleProcessing,
              staleQueued,
            };
          }).pipe(runAsOrgOwner, Effect.provide(repos));

          const abandonedUploadId = "imp_01h455vb4pex5vsknk084sn099";

          yield* Effect.gen(function* ageImports() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into contact_imports (id, organization_id, filename, status, headers, sample_rows, staged_at, created_at, updated_at)
              values (${abandonedUploadId}, ${ORG_ID}, 'crashed.csv', 'pending_mapping', '["email"]'::jsonb, '[]'::jsonb, null, now() - interval '25 hours', now() - interval '25 hours')
            `;
            yield* sql`
              insert into contact_import_rows (organization_id, import_id, row_number, values)
              values (${ORG_ID}, ${abandonedUploadId}, 1, '["orphan@example.com"]'::jsonb)
            `;
            yield* sql`
              update contact_imports
              set created_at = now() - interval '25 hours'
              where id = ${uploaded.largePending.id}
            `;
            yield* sql`
              update contact_imports
              set updated_at = now() - interval '25 hours'
              where id = ${uploaded.staleQueued.id}
            `;
            yield* sql`
              update contact_imports
              set status = 'processing', updated_at = now() - interval '25 hours'
              where id = ${uploaded.staleProcessing.id}
            `;
          }).pipe(Effect.provide(observerPg));

          const prunedCount = yield* Effect.gen(function* runPrune() {
            const contactImports = yield* ContactImports;
            const now = yield* TestClock.withLive(DateTime.now);

            return yield* contactImports.pruneAbandonedPendingMapping(
              DateTime.subtract(now, { hours: 24 })
            );
          }).pipe(Effect.provide(repos));

          assert.strictEqual(prunedCount, 4);

          const summary = yield* Effect.gen(function* inspectAfterPrune() {
            const sql = yield* SqlClient.SqlClient;

            const imports = yield* sql<{
              readonly id: string;
              readonly status: string;
              readonly has_error: boolean;
              readonly has_completed_at: boolean;
            }>`
              select
                id,
                status,
                error_message is not null as has_error,
                completed_at is not null as has_completed_at
              from contact_imports
              where organization_id = ${ORG_ID}
              order by id
            `;

            const staged = yield* sql<{
              readonly import_id: string;
              readonly count: number;
            }>`
              select import_id, count(*)::int as count
              from contact_import_rows
              where organization_id = ${ORG_ID}
              group by import_id
            `;

            return { imports, staged };
          }).pipe(Effect.provide(observerPg));

          const byId = new Map(summary.imports.map((row) => [row.id, row]));

          assert.isUndefined(byId.get(abandonedUploadId));
          assert.deepStrictEqual(byId.get(uploaded.largePending.id), {
            has_completed_at: true,
            has_error: true,
            id: uploaded.largePending.id,
            status: "failed",
          });
          assert.deepStrictEqual(byId.get(uploaded.staleQueued.id), {
            has_completed_at: true,
            has_error: true,
            id: uploaded.staleQueued.id,
            status: "failed",
          });
          assert.deepStrictEqual(byId.get(uploaded.staleProcessing.id), {
            has_completed_at: true,
            has_error: true,
            id: uploaded.staleProcessing.id,
            status: "failed",
          });
          assert.strictEqual(
            byId.get(uploaded.freshQueued.id)?.status,
            "queued"
          );

          assert.deepStrictEqual(summary.staged, [
            { count: 1, import_id: uploaded.freshQueued.id },
          ]);

          const interruptedGate = yield* Deferred.make<undefined>();

          const chunk1 = new TextEncoder().encode(
            `email,name\n${buildCsvLines(1, CONTACT_IMPORT_BATCH_SIZE)}`
          );

          const interruptibleStream = Stream.concat(
            Stream.fromEffect(
              Effect.sync(() => chunk1).pipe(
                Effect.tap(() => Deferred.succeed(interruptedGate, undefined))
              )
            ),
            Stream.fromEffect(Effect.never)
          );

          const interruptedFiber = yield* Effect.gen(
            function* runInterrupted() {
              const contactImports = yield* ContactImports;

              return yield* contactImports.createFromStream(
                "interrupted.csv",
                interruptibleStream
              );
            }
          ).pipe(runAsOrgOwner, Effect.provide(repos), Effect.forkChild);

          yield* Deferred.await(interruptedGate);

          for (let attempt = 0; attempt < 200; attempt += 1) {
            const [stagedCount] = yield* Effect.gen(function* countStaged() {
              const sql = yield* SqlClient.SqlClient;

              return yield* sql<{ readonly count: number }>`
                select count(*)::int as count
                from contact_import_rows
                where organization_id = ${ORG_ID}
                  and import_id <> ${uploaded.freshQueued.id}
              `;
            }).pipe(Effect.provide(observerPg));

            if ((stagedCount?.count ?? 0) === CONTACT_IMPORT_BATCH_SIZE) {
              break;
            }

            yield* TestClock.withLive(Effect.sleep(Duration.millis(10)));
          }

          yield* Fiber.interrupt(interruptedFiber);

          const [leftover] = yield* Effect.gen(function* checkLeftover() {
            const sql = yield* SqlClient.SqlClient;

            return yield* sql<{
              readonly imports: number;
              readonly rows: number;
            }>`
              select
                (select count(*)::int from contact_imports where organization_id = ${ORG_ID} and staged_at is null) as imports,
                (select count(*)::int from contact_import_rows where organization_id = ${ORG_ID} and import_id <> ${uploaded.freshQueued.id}) as rows
            `;
          }).pipe(Effect.provide(observerPg));

          assert.deepStrictEqual(leftover, { imports: 0, rows: 0 });
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- creates a fresh migrated Postgres database, stages 5,500 CSV rows, and verifies bounded pruning.
      30_000
    );

    test.effect(
      "accepts a slow Contact CSV upload whose chunks arrive within the per-chunk idle timeout across more than 30 seconds",
      () =>
        Effect.gen(function* slowSteadyCsvUpload() {
          const { repos } = yield* setupContactImportsDatabase;

          const encoder = new TextEncoder();

          const { gates, stream } = yield* makeGatedCsvStream([
            encoder.encode(
              `email,name\n${buildCsvLines(1, CONTACT_IMPORT_BATCH_SIZE)}`
            ),
            encoder.encode(buildCsvLines(CONTACT_IMPORT_BATCH_SIZE + 1, 2)),
            encoder.encode(buildCsvLines(CONTACT_IMPORT_BATCH_SIZE + 3, 2)),
          ]);

          const uploadFiber = yield* Effect.gen(function* runSlowUpload() {
            const contactImports = yield* ContactImports;

            return yield* contactImports.createFromStream("slow.csv", stream);
          }).pipe(runAsOrgOwner, Effect.provide(repos), Effect.forkChild);

          for (const gate of gates) {
            yield* Deferred.await(gate.pulled);
            yield* TestClock.adjust(Duration.seconds(20));
            yield* Deferred.succeed(gate.release, undefined);
          }

          const created = yield* Fiber.join(uploadFiber);

          assert.strictEqual(created.status, "pending_mapping");
          assert.strictEqual(created.totalRows, CONTACT_IMPORT_BATCH_SIZE + 4);
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- creates a fresh migrated Postgres database and streams staged CSV row batches.
      30_000
    );

    test.effect(
      "fails a Contact CSV upload with InvalidCsvFile and cleans up staged rows when a chunk stalls longer than the 30-second idle timeout",
      () =>
        Effect.gen(function* stalledCsvUploadCleanup() {
          const { observerPg, repos } = yield* setupContactImportsDatabase;
          const encoder = new TextEncoder();

          const { gates, stream } = yield* makeGatedCsvStream([
            encoder.encode(
              `email,name\n${buildCsvLines(1, CONTACT_IMPORT_BATCH_SIZE)}`
            ),
            encoder.encode(buildCsvLines(CONTACT_IMPORT_BATCH_SIZE + 1, 2)),
            encoder.encode(buildCsvLines(CONTACT_IMPORT_BATCH_SIZE + 3, 2)),
            null,
          ]);

          const uploadFiber = yield* Effect.gen(function* runStalledUpload() {
            const contactImports = yield* ContactImports;

            return yield* contactImports
              .createFromStream("stalled.csv", stream)
              .pipe(Effect.flip);
          }).pipe(runAsOrgOwner, Effect.provide(repos), Effect.forkChild);

          const [firstGate, secondGate, stallGate] = gates;
          assert.isDefined(firstGate);
          assert.isDefined(secondGate);
          assert.isDefined(stallGate);

          if (
            firstGate === undefined ||
            secondGate === undefined ||
            stallGate === undefined
          ) {
            return;
          }

          yield* Deferred.await(firstGate.pulled);

          const [stagedBeforeStall] = yield* Effect.gen(
            function* countStagedBeforeStall() {
              const sql = yield* SqlClient.SqlClient;

              return yield* sql<{
                readonly imports: number;
                readonly rows: number;
              }>`
                select
                  (select count(*)::int from contact_imports where organization_id = ${ORG_ID} and staged_at is null) as imports,
                  (select count(*)::int from contact_import_rows where organization_id = ${ORG_ID}) as rows
              `;
            }
          ).pipe(Effect.provide(observerPg));

          assert.deepStrictEqual(stagedBeforeStall, {
            imports: 1,
            rows: CONTACT_IMPORT_BATCH_SIZE,
          });

          yield* TestClock.adjust(Duration.seconds(20));
          yield* Deferred.succeed(firstGate.release, undefined);

          yield* Deferred.await(secondGate.pulled);
          yield* TestClock.adjust(Duration.seconds(15));
          yield* Deferred.succeed(secondGate.release, undefined);

          const reachedStall = yield* Effect.raceFirst(
            Deferred.await(stallGate.pulled).pipe(Effect.as("pulled" as const)),
            Fiber.await(uploadFiber).pipe(Effect.as("exited" as const))
          );

          assert.strictEqual(reachedStall, "pulled");

          yield* TestClock.adjust(Duration.seconds(30));

          const error = yield* Fiber.join(uploadFiber);

          assert.strictEqual(error._tag, "InvalidCsvFile");
          assert.include(error.detail, "timed out");

          const [remainingAfterStall] = yield* Effect.gen(
            function* countAfterStall() {
              const sql = yield* SqlClient.SqlClient;

              return yield* sql<{
                readonly imports: number;
                readonly rows: number;
              }>`
                select
                  (select count(*)::int from contact_imports where organization_id = ${ORG_ID}) as imports,
                  (select count(*)::int from contact_import_rows where organization_id = ${ORG_ID}) as rows
              `;
            }
          ).pipe(Effect.provide(observerPg));

          assert.deepStrictEqual(remainingAfterStall, { imports: 0, rows: 0 });
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- creates a fresh migrated Postgres database, stages CSV rows, and verifies cleanup on idle timeout.
      30_000
    );

    test.effect(
      "fails a trickling Contact CSV upload with InvalidCsvFile and cleans up staged rows once it reaches the 5-minute overall ceiling",
      () =>
        Effect.gen(function* tricklingCsvUploadCeiling() {
          const { observerPg, repos } = yield* setupContactImportsDatabase;
          const encoder = new TextEncoder();

          const chunks: Uint8Array[] = [
            encoder.encode(
              `email,name\n${buildCsvLines(1, CONTACT_IMPORT_BATCH_SIZE)}`
            ),
          ];

          for (let index = 0; index < 15; index += 1) {
            chunks.push(
              encoder.encode(
                buildCsvLines(CONTACT_IMPORT_BATCH_SIZE + index + 1, 1)
              )
            );
          }

          const { gates, stream } = yield* makeGatedCsvStream(chunks);

          const uploadFiber = yield* Effect.gen(function* runTricklingUpload() {
            const contactImports = yield* ContactImports;

            return yield* contactImports
              .createFromStream("trickle.csv", stream)
              .pipe(Effect.flip);
          }).pipe(runAsOrgOwner, Effect.provide(repos), Effect.forkChild);

          for (const [index, gate] of gates.entries()) {
            const nextEvent = yield* Effect.raceFirst(
              Deferred.await(gate.pulled).pipe(Effect.as("pulled" as const)),
              Fiber.await(uploadFiber).pipe(Effect.as("exited" as const))
            );

            assert.strictEqual(nextEvent, "pulled");
            yield* TestClock.adjust(Duration.seconds(20));

            if (index < gates.length - 1) {
              yield* Deferred.succeed(gate.release, undefined);
            }
          }

          const error = yield* Fiber.join(uploadFiber);

          assert.strictEqual(error._tag, "InvalidCsvFile");
          assert.include(error.detail, "timed out");

          const [remainingAfterCeiling] = yield* Effect.gen(
            function* countAfterCeiling() {
              const sql = yield* SqlClient.SqlClient;

              return yield* sql<{
                readonly imports: number;
                readonly rows: number;
              }>`
                select
                  (select count(*)::int from contact_imports where organization_id = ${ORG_ID}) as imports,
                  (select count(*)::int from contact_import_rows where organization_id = ${ORG_ID}) as rows
              `;
            }
          ).pipe(Effect.provide(observerPg));

          assert.deepStrictEqual(remainingAfterCeiling, {
            imports: 0,
            rows: 0,
          });
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- creates a fresh migrated Postgres database, stages CSV rows, and verifies cleanup on overall ceiling timeout.
      30_000
    );

    test.effect(
      "deletes staged contact_import_rows in bounded batches outside the completion transaction when processNextBatch completes an import",
      () =>
        Effect.gen(function* verifyBatchedCompletionCleanup() {
          const { observerPg, repos } = yield* setupContactImportsDatabase;

          const finalBatchImportId = ContactImportIdSchema.make(
            "imp_01h455vb4pex5vsknk084sn0a1"
          );

          const emptyTailImportId = ContactImportIdSchema.make(
            "imp_01h455vb4pex5vsknk084sn0a2"
          );

          const retryCleanupImportId = ContactImportIdSchema.make(
            "imp_01h455vb4pex5vsknk084sn0a3"
          );

          yield* Effect.gen(function* installTriggerAndSeedImports() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql.unsafe(`
              create table test_staged_delete_batches (
                seq serial primary key,
                deleted_count int not null,
                xid text not null
              )
            `);
            yield* sql.unsafe(`
              create function test_record_staged_delete_batch()
              returns trigger
              language plpgsql
              as $$
              declare
                batch_count int;
              begin
                select count(*)::int into batch_count from old_rows;
                if batch_count > 0 then
                  insert into test_staged_delete_batches (deleted_count, xid)
                  values (batch_count, pg_current_xact_id()::text);
                end if;
                return null;
              end;
              $$
            `);
            yield* sql.unsafe(`
              create trigger test_contact_import_rows_delete_batches
              after delete on contact_import_rows
              referencing old table as old_rows
              for each statement
              execute function test_record_staged_delete_batch()
            `);

            yield* sql`
              insert into contact_imports (
                id,
                organization_id,
                filename,
                status,
                headers,
                sample_rows,
                list_ids,
                mapping,
                total_rows,
                processed_rows,
                staged_at,
                started_at,
                completed_at
              )
              values
                (
                  ${finalBatchImportId},
                  ${ORG_ID},
                  'final-batch.csv',
                  'processing',
                  '["email"]'::jsonb,
                  '[]'::jsonb,
                  '[]'::jsonb,
                  '{"emailColumn":0,"fields":{}}'::jsonb,
                  5500,
                  5495,
                  now(),
                  now(),
                  null
                ),
                (
                  ${emptyTailImportId},
                  ${ORG_ID},
                  'empty-tail.csv',
                  'processing',
                  '["email"]'::jsonb,
                  '[]'::jsonb,
                  '[]'::jsonb,
                  '{"emailColumn":0,"fields":{}}'::jsonb,
                  5500,
                  5500,
                  now(),
                  now(),
                  null
                ),
                (
                  ${retryCleanupImportId},
                  ${ORG_ID},
                  'retry-cleanup.csv',
                  'completed',
                  '["email"]'::jsonb,
                  '[]'::jsonb,
                  '[]'::jsonb,
                  '{"emailColumn":0,"fields":{}}'::jsonb,
                  5500,
                  5500,
                  now(),
                  now(),
                  now()
                )
            `;

            yield* sql`
              insert into contact_import_rows (organization_id, import_id, row_number, values)
              select
                ${ORG_ID},
                ${finalBatchImportId},
                g,
                jsonb_build_array('final' || g || '@example.com')
              from generate_series(1, 5500) as g
            `;

            yield* sql`
              insert into contact_import_rows (organization_id, import_id, row_number, values)
              select
                ${ORG_ID},
                ${emptyTailImportId},
                g,
                jsonb_build_array('tail' || g || '@example.com')
              from generate_series(1, 5500) as g
            `;

            yield* sql`
              insert into contact_import_rows (organization_id, import_id, row_number, values)
              select
                ${ORG_ID},
                ${retryCleanupImportId},
                g,
                jsonb_build_array('retry' || g || '@example.com')
              from generate_series(1, 5500) as g
            `;
          }).pipe(Effect.provide(observerPg));

          const readBatchesAndReset = Effect.gen(function* readBatches() {
            const sql = yield* SqlClient.SqlClient;

            const batches = yield* sql<{
              readonly deleted_count: number;
              readonly xid: string;
            }>`
              select deleted_count, xid
              from test_staged_delete_batches
              order by seq asc
            `;

            yield* sql`truncate table test_staged_delete_batches`;

            return batches;
          }).pipe(Effect.provide(observerPg));

          const finalResult = yield* Effect.gen(function* runFinalBatch() {
            const contactImports = yield* ContactImports;

            return yield* contactImports.processNextBatch(
              finalBatchImportId,
              CONTACT_IMPORT_BATCH_SIZE,
              () => Effect.succeed(new Map()),
              () => Effect.void
            );
          }).pipe(runAsOrgOwner, Effect.provide(repos));

          assert.isFalse(finalResult.hasMore);

          const finalBatches = yield* readBatchesAndReset;

          assert.deepStrictEqual(
            finalBatches.map((row) => row.deleted_count),
            [5000, 500]
          );
          assert.strictEqual(
            new Set(finalBatches.map((row) => row.xid)).size,
            2
          );

          const tailResult = yield* Effect.gen(function* runEmptyTail() {
            const contactImports = yield* ContactImports;

            return yield* contactImports.processNextBatch(
              emptyTailImportId,
              CONTACT_IMPORT_BATCH_SIZE,
              () => Effect.succeed(new Map()),
              () => Effect.void
            );
          }).pipe(runAsOrgOwner, Effect.provide(repos));

          assert.isFalse(tailResult.hasMore);

          const tailBatches = yield* readBatchesAndReset;

          assert.deepStrictEqual(
            tailBatches.map((row) => row.deleted_count),
            [5000, 500]
          );
          assert.strictEqual(
            new Set(tailBatches.map((row) => row.xid)).size,
            2
          );

          const retryResult = yield* Effect.gen(function* runRetryCleanup() {
            const contactImports = yield* ContactImports;

            return yield* contactImports.processNextBatch(
              retryCleanupImportId,
              CONTACT_IMPORT_BATCH_SIZE,
              () => Effect.succeed(new Map()),
              () => Effect.void
            );
          }).pipe(runAsOrgOwner, Effect.provide(repos));

          assert.isFalse(retryResult.hasMore);

          const retryBatches = yield* readBatchesAndReset;

          assert.deepStrictEqual(
            retryBatches.map((row) => row.deleted_count),
            [5000, 500]
          );

          const [afterState] = yield* Effect.gen(function* inspectFinalState() {
            const sql = yield* SqlClient.SqlClient;

            return yield* sql<{
              readonly completed_imports: number;
              readonly created_contacts: number;
              readonly remaining_rows: number;
            }>`
              select
                (select count(*)::int from contact_imports where organization_id = ${ORG_ID} and status = 'completed') as completed_imports,
                (select count(*)::int from contacts where organization_id = ${ORG_ID}) as created_contacts,
                (select count(*)::int from contact_import_rows where organization_id = ${ORG_ID}) as remaining_rows
            `;
          }).pipe(Effect.provide(observerPg));

          assert.deepStrictEqual(afterState, {
            completed_imports: 3,
            created_contacts: 5,
            remaining_rows: 0,
          });
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- creates a fresh migrated Postgres database, stages 16,500 rows across three imports, and verifies bounded multi-batch deletion.
      30_000
    );

    test.effect(
      "counts distinct created and updated contacts when a single batch contains duplicate emails",
      () =>
        Effect.gen(function* verifyDuplicateBatchCounts() {
          const { observerPg, repos } = yield* setupContactImportsDatabase;

          yield* Effect.gen(function* seedExistingContact() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into contacts (id, organization_id, email)
              values ('cnt_01h455vb4pex5vsknk084sn0aa', ${ORG_ID}, 'existing@example.com')
            `;
          }).pipe(Effect.provide(observerPg));

          const createdImport = yield* Effect.gen(function* stageAndStart() {
            const contactImports = yield* ContactImports;

            const staged = yield* contactImports.createFromStream(
              "duplicates.csv",
              Stream.make(
                new TextEncoder().encode(
                  [
                    "email",
                    "new@example.com",
                    "NEW@example.com",
                    "new@EXAMPLE.com",
                    "existing@example.com",
                    "EXISTING@example.com",
                  ].join("\n")
                )
              )
            );

            yield* contactImports.start(
              staged.id,
              [],
              { emailColumn: 0, fields: {} },
              () => Effect.void
            );

            yield* contactImports.processNextBatch(
              staged.id,
              CONTACT_IMPORT_BATCH_SIZE,
              () => Effect.succeed(new Map()),
              () => Effect.void
            );

            return yield* contactImports.get(staged.id);
          }).pipe(runAsOrgOwner, Effect.provide(repos));

          assert.strictEqual(createdImport.status, "completed");
          assert.strictEqual(createdImport.totalRows, 5);
          assert.strictEqual(createdImport.createdCount, 1);
          assert.strictEqual(createdImport.updatedCount, 1);
          assert.strictEqual(createdImport.skippedCount, 0);
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- creates a fresh migrated Postgres database to verify duplicate-email counts in a single import batch.
      30_000
    );

    test.effect(
      "discards a pending_mapping import by deleting staged rows in bounded batches before removing the import row",
      () =>
        Effect.gen(function* verifyBatchedDiscard() {
          const { observerPg, repos } = yield* setupContactImportsDatabase;

          const stagedRowCount = 5500;
          const csv = `email,name\n${buildCsvLines(1, stagedRowCount)}`;

          const staged = yield* Effect.gen(function* stageAndDiscard() {
            const contactImports = yield* ContactImports;

            const created = yield* contactImports.createFromStream(
              "large-discard.csv",
              Stream.make(new TextEncoder().encode(csv))
            );

            return created;
          }).pipe(runAsOrgOwner, Effect.provide(repos));

          const [beforeCounts] = yield* Effect.gen(function* countBefore() {
            const sql = yield* SqlClient.SqlClient;

            return yield* sql<{
              readonly imports: number;
              readonly staged_rows: number;
            }>`
              select
                (select count(*)::int from contact_imports where id = ${staged.id}) as imports,
                (select count(*)::int from contact_import_rows where import_id = ${staged.id}) as staged_rows
            `;
          }).pipe(Effect.provide(observerPg));

          assert.deepStrictEqual(beforeCounts, {
            imports: 1,
            staged_rows: stagedRowCount,
          });

          yield* Effect.gen(function* installDeleteBatchTrigger() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql.unsafe(`
              create table test_import_row_delete_batches (
                seq serial primary key,
                deleted_count int not null
              )
            `);
            yield* sql.unsafe(`
              create function test_record_import_row_delete_batch()
              returns trigger
              language plpgsql
              as $$
              declare
                batch_count int;
              begin
                select count(*)::int into batch_count from old_rows;
                if batch_count > 0 then
                  insert into test_import_row_delete_batches (deleted_count)
                  values (batch_count);
                end if;
                return null;
              end;
              $$
            `);
            yield* sql.unsafe(`
              create trigger test_contact_import_rows_delete_batches
              after delete on contact_import_rows
              referencing old table as old_rows
              for each statement
              execute function test_record_import_row_delete_batch()
            `);
          }).pipe(Effect.provide(observerPg));

          const [discardResult, secondDiscardError] = yield* Effect.gen(
            function* discardTwice() {
              const contactImports = yield* ContactImports;

              yield* contactImports.discard(staged.id);

              const second = yield* contactImports
                .discard(staged.id)
                .pipe(Effect.flip);

              return ["ok", second._tag] as const;
            }
          ).pipe(runAsOrgOwner, Effect.provide(repos));

          assert.strictEqual(discardResult, "ok");
          assert.strictEqual(secondDiscardError, "ContactImportNotFound");

          const { afterCounts, batches } = yield* Effect.gen(
            function* countAfter() {
              const sql = yield* SqlClient.SqlClient;

              const [counts] = yield* sql<{
                readonly imports: number;
                readonly staged_rows: number;
              }>`
                select
                  (select count(*)::int from contact_imports where id = ${staged.id}) as imports,
                  (select count(*)::int from contact_import_rows where import_id = ${staged.id}) as staged_rows
              `;

              const deletedBatches = yield* sql<{
                readonly deleted_count: number;
              }>`
                select deleted_count
                from test_import_row_delete_batches
                order by seq asc
              `;

              return {
                afterCounts: counts,
                batches: deletedBatches.map((row) => row.deleted_count),
              };
            }
          ).pipe(Effect.provide(observerPg));

          assert.deepStrictEqual(batches, [5000, 500]);
          assert.deepStrictEqual(afterCounts, {
            imports: 0,
            staged_rows: 0,
          });
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- creates a fresh migrated Postgres database and stages 5,500 rows to exercise multi-batch staged-row deletion during discard.
      30_000
    );

    test.effect(
      "enforces cross-batch suppression precedence (including soft-bounce) and preserves existing hygiene flags",
      () =>
        Effect.gen(function* verifyCrossBatchPrecedenceAndFlags() {
          const { observerPg, repos } = yield* setupContactImportsDatabase;

          const listId = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn901");
          const softBounceId = "sup_01h455vb4pex5vsknk084sn901";
          const flaggedContactId = "cnt_01h455vb4pex5vsknk084sn901";

          yield* Effect.gen(function* seedFixtures() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into lists (id, organization_id, name)
              values (${listId}, ${ORG_ID}, 'Precedence List')
            `;

            yield* sql`
              insert into suppressions (id, organization_id, email, reason)
              values (${softBounceId}, ${ORG_ID}, 'soft@example.com', 'soft-bounce')
            `;

            yield* sql`
              insert into contacts (id, organization_id, email, address_flags)
              values (${flaggedContactId}, ${ORG_ID}, 'flagged@example.com', array['role','vendor-catch-all']::text[])
            `;
          }).pipe(Effect.provide(observerPg));

          const csv = [
            "email,status",
            "batch-bounce@example.com,hard-bounce",
            "soft@example.com,subscribed",
            "flagged@example.com,unsubscribed",
            "batch-bounce@example.com,subscribed",
          ].join("\n");

          const imported = yield* Effect.gen(function* runTwoBatches() {
            const contactImports = yield* ContactImports;

            const created = yield* contactImports.createFromStream(
              "precedence.csv",
              Stream.make(new TextEncoder().encode(`${csv}\n`)),
              "kit"
            );

            yield* contactImports.start(
              created.id,
              [listId],
              { emailColumn: 0, fields: {} },
              () => Effect.void
            );

            yield* contactImports.processNextBatch(
              created.id,
              1,
              () => Effect.succeed(new Map()),
              () => Effect.void
            );

            yield* contactImports.processNextBatch(
              created.id,
              10,
              () =>
                Effect.succeed(
                  new Map([
                    [
                      "flagged@example.com",
                      {
                        flags: ["role"],
                        status: "allowed" as const,
                        verification: undefined,
                      },
                    ],
                  ])
                ),
              () => Effect.void
            );

            return created;
          }).pipe(runAsOrgOwner, Effect.provide(repos));

          const state = yield* Effect.gen(function* inspectAfterImport() {
            const sql = yield* SqlClient.SqlClient;

            const subscriptions = yield* sql<{ readonly email: string }>`
              select c.email
              from subscriptions s
              join contacts c on c.id = s.contact_id
              where s.organization_id = ${ORG_ID}
                and s.list_id = ${listId}
                and s.status = 'subscribed'
            `;

            const [flagged] = yield* sql<{
              readonly address_flags: readonly string[];
            }>`
              select address_flags
              from contacts
              where organization_id = ${ORG_ID}
                and id = ${flaggedContactId}
            `;

            return { flagged, subscriptions };
          }).pipe(Effect.provide(observerPg));

          assert.isDefined(imported.id);
          assert.deepStrictEqual(state.subscriptions, []);
          assert.deepStrictEqual(state.flagged?.address_flags, [
            "role",
            "vendor-catch-all",
          ]);
        })
    );
  }
);
