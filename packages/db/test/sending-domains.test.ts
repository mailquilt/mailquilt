import { PgClient } from "@effect/sql-pg";
import { assert, describe, it, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  checkSendingDomain,
  SendingDomains,
  Sessions,
  updateSendingDomain,
} from "@repo/core";
import { txtRecord } from "@repo/core/testing";
import {
  OrganizationIdSchema,
  SendingDomainCheck,
  UserIdSchema,
} from "@repo/domain";
import {
  DateTime,
  Deferred,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
  Schema,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { Dns } from "effect/net";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { MembersLive } from "../src/members.ts";
import { migrateDatabase } from "../src/migrate.ts";
import { OrganizationsLive } from "../src/organizations.ts";
import { RateLimiterLive } from "../src/rate-limiter.ts";
import {
  decodeSendingDomainCheckJson,
  SendingDomainsLive,
} from "../src/sending-domains.ts";
import { emptyDatabase, PostgresLive } from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_sdm_owner");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const OTHER_ORG_ID = OrganizationIdSchema.make(
  "org_01h455vb4pex5vsknk084sn02r"
);

const READY_DKIM_KEY =
  "v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC";

const encodeApiCheck = Schema.encodeEffect(
  Schema.toCodecJson(SendingDomainCheck)
);

const makeCheck = ({
  checkedAt,
  selector = "s1",
  status = "ready",
}: {
  readonly checkedAt: string;
  readonly selector?: string;
  readonly status?: "ready" | "warning" | "blocked";
}) =>
  ({
    checkedAt: DateTime.makeUnsafe(checkedAt),
    dkim: [
      {
        name: `${selector}._domainkey.news.example.com`,
        problem: status === "blocked" ? "missing" : null,
        selector,
        status: status === "blocked" ? "fail" : "pass",
      },
    ],
    dmarc: {
      name: "_dmarc.news.example.com",
      policy: status === "blocked" ? null : "reject",
      problem: status === "blocked" ? "missing" : null,
      record: status === "blocked" ? null : "v=DMARC1; p=reject",
      status: status === "blocked" ? "fail" : "pass",
    },
    dnsHost: "cloudflare",
    dnsZoneApex: "example.com",
    returnPath: null,
    spf: {
      name: "news.example.com",
      problem: status === "warning" ? "missing" : null,
      record: status === "warning" ? null : "v=spf1 -all",
      status: status === "warning" ? "warn" : "pass",
    },
    status,
  }) satisfies typeof SendingDomainCheck.Type;

const setupDatabase = Effect.gen(function* setupSendingDomainsDatabase() {
  const url = yield* emptyDatabase;
  const pg = PgClient.layer({ url: Redacted.make(url) });
  const database = DatabaseLive.pipe(Layer.provideMerge(pg));

  yield* migrateDatabase.pipe(Effect.provide(database));

  yield* Effect.gen(function* seed() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      insert into users (id, name, email, instance_admin)
      values (${OWNER_ID}, 'Owner', 'owner@example.com', true)
    `;
    yield* sql`
      insert into organizations (id, name)
      values
        (${ORG_ID}, 'Acme'),
        (${OTHER_ORG_ID}, 'Beta')
    `;
    yield* sql`
      insert into members (id, organization_id, user_id, role)
      values
        ('mem_01h455vb4pex5vsknk084sn02q', ${ORG_ID}, ${OWNER_ID}, 'owner'),
        ('mem_01h455vb4pex5vsknk084sn02s', ${OTHER_ORG_ID}, ${OWNER_ID}, 'owner')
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
    MembersLive.pipe(Layer.provide(database)),
    OrganizationsLive.pipe(
      Layer.provide(database),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    RateLimiterLive.pipe(Layer.provide(database)),
    SendingDomainsLive.pipe(
      Layer.provide(database),
      Layer.provide(SecureRandom.layerWebCrypto)
    )
  );

  return { repos };
});

describe("decoding stored SendingDomainCheck JSONB payloads", () => {
  it.effect(
    "defaults pre-existing rows without dnsHost or dnsZoneApex and keeps explicit keys on encode",
    () =>
      Effect.gen(function* preExistingRow() {
        const legacyRow = {
          checkedAt: "2026-11-27T10:00:00.000Z",
          dkim: [
            {
              name: "s1._domainkey.news.example.com",
              problem: "missing",
              selector: "s1",
              status: "fail",
            },
          ],
          dmarc: {
            name: "_dmarc.news.example.com",
            policy: null,
            problem: "missing",
            record: null,
            status: "fail",
          },
          returnPath: null,
          spf: {
            name: "news.example.com",
            problem: "missing",
            record: null,
            status: "warn",
          },
          status: "blocked",
        };

        const decoded = yield* decodeSendingDomainCheckJson(legacyRow);

        assert.strictEqual(decoded.dnsHost, "unknown");
        assert.strictEqual(decoded.dnsZoneApex, null);
        assert.deepStrictEqual(
          decoded.checkedAt,
          DateTime.makeUnsafe("2026-11-27T10:00:00.000Z")
        );

        const encoded = yield* encodeApiCheck(decoded);
        const serialized = JSON.stringify(encoded);

        assert.include(serialized, '"dnsHost":"unknown"');
        assert.include(serialized, '"dnsZoneApex":null');
      })
  );

  it.effect("preserves dnsZoneApex when stored on the row", () =>
    Effect.gen(function* storedZoneApex() {
      const decoded = yield* decodeSendingDomainCheckJson({
        checkedAt: "2026-11-27T10:00:00.000Z",
        dkim: [
          {
            name: "s1._domainkey.news.example.com",
            problem: null,
            selector: "s1",
            status: "pass",
          },
        ],
        dmarc: {
          name: "_dmarc.example.com",
          policy: "reject",
          problem: null,
          record: "v=DMARC1; p=reject",
          status: "pass",
        },
        dnsHost: "cloudflare",
        dnsZoneApex: "example.com",
        returnPath: null,
        spf: {
          name: "news.example.com",
          problem: null,
          record: "v=spf1 -all",
          status: "pass",
        },
        status: "ready",
      });

      assert.strictEqual(decoded.dnsZoneApex, "example.com");
    })
  );
});

layer(PostgresLive, { timeout: "2 minutes" })(
  "SendingDomains.saveCheck against Postgres",
  (test) => {
    test.effect(
      "does not let an older checkedAt overwrite a fresher check and compares timestamps by instant",
      () =>
        Effect.gen(function* rejectsOlderCheck() {
          const { repos } = yield* setupDatabase;

          yield* Effect.gen(function* run() {
            const domains = yield* SendingDomains;
            const sql = yield* SqlClient.SqlClient;

            const created = yield* domains.create({
              dkimSelectors: ["s1"],
              domain: "news.example.com",
            });

            const checked = {
              dkimSelectors: created.dkimSelectors,
              returnPath: created.returnPath,
            };

            const fresher = makeCheck({
              checkedAt: "2026-11-27T10:05:00.000Z",
              status: "ready",
            });

            const savedFresher = yield* domains.saveCheck(
              created.id,
              fresher,
              checked
            );

            assert.strictEqual(savedFresher.check?.status, "ready");

            const older = makeCheck({
              checkedAt: "2026-11-27T10:00:00.000Z",
              status: "blocked",
            });

            const afterOlder = yield* domains.saveCheck(
              created.id,
              older,
              checked
            );

            assert.strictEqual(afterOlder.check?.status, "ready");
            assert.deepStrictEqual(
              afterOlder.check?.checkedAt,
              fresher.checkedAt
            );

            const reloaded = yield* domains.get(created.id);

            assert.strictEqual(reloaded.check?.status, "ready");
            assert.deepStrictEqual(
              reloaded.check?.checkedAt,
              fresher.checkedAt
            );

            yield* sql`
              update sending_domains
              set last_check = jsonb_set(
                last_check,
                '{checkedAt}',
                '"2026-11-27T08:00:00-03:00"'::jsonb
              )
              where id = ${created.id}
            `;

            const olderThanOffset = makeCheck({
              checkedAt: "2026-11-27T10:30:00.000Z",
              status: "blocked",
            });

            const afterOffsetRace = yield* domains.saveCheck(
              created.id,
              olderThanOffset,
              checked
            );

            assert.strictEqual(afterOffsetRace.check?.status, "ready");
            assert.deepStrictEqual(
              afterOffsetRace.check?.checkedAt,
              DateTime.makeUnsafe("2026-11-27T11:00:00.000Z")
            );

            const sameInstant = makeCheck({
              checkedAt: "2026-11-27T11:00:00.000Z",
              status: "warning",
            });

            const afterEqual = yield* domains.saveCheck(
              created.id,
              sameInstant,
              checked
            );

            assert.strictEqual(afterEqual.check?.status, "warning");
            assert.deepStrictEqual(
              afterEqual.check?.checkedAt,
              sameInstant.checkedAt
            );

            yield* sql`
              update sending_domains
              set last_check = last_check - 'dnsHost' - 'dnsZoneApex'
              where id = ${created.id}
            `;

            const normalizedLegacy = yield* domains.get(created.id);

            assert.strictEqual(normalizedLegacy.check?.dnsHost, "unknown");
            assert.isNull(normalizedLegacy.check?.dnsZoneApex);
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );
        })
    );

    test.effect(
      "refuses to overwrite last_check when dkimSelectors or returnPath changed concurrently",
      () =>
        Effect.gen(function* rejectsStaleConfig() {
          const { repos } = yield* setupDatabase;

          yield* Effect.gen(function* run() {
            const domains = yield* SendingDomains;

            const created = yield* domains.create({
              dkimSelectors: ["s1", "s2"],
              domain: "news.example.com",
              returnPath: "bounce.news.example.com",
            });

            const staleCheck = makeCheck({
              checkedAt: "2026-11-27T10:05:00.000Z",
              selector: "s1",
              status: "ready",
            });

            yield* domains.update(created.id, {
              dkimSelectors: ["s1", "s3"],
              returnPath: "bounce.news.example.com",
            });

            const afterSelectorChange = yield* domains.saveCheck(
              created.id,
              staleCheck,
              {
                dkimSelectors: ["s1", "s2"],
                returnPath: "bounce.news.example.com",
              }
            );

            assert.deepStrictEqual(afterSelectorChange.dkimSelectors, [
              "s1",
              "s3",
            ]);
            assert.isNull(afterSelectorChange.check);
            assert.isNull((yield* domains.get(created.id)).check);

            yield* domains.update(created.id, {
              dkimSelectors: ["s1", "s3"],
              returnPath: "mail.news.example.com",
            });

            const afterReturnPathChange = yield* domains.saveCheck(
              created.id,
              staleCheck,
              {
                dkimSelectors: ["s1", "s3"],
                returnPath: "bounce.news.example.com",
              }
            );

            assert.strictEqual(
              afterReturnPathChange.returnPath,
              "mail.news.example.com"
            );
            assert.isNull(afterReturnPathChange.check);

            yield* domains.update(created.id, {
              dkimSelectors: ["s1", "s3"],
              returnPath: null,
            });

            const afterReturnPathCleared = yield* domains.saveCheck(
              created.id,
              staleCheck,
              {
                dkimSelectors: ["s1", "s3"],
                returnPath: "mail.news.example.com",
              }
            );

            assert.isNull(afterReturnPathCleared.returnPath);
            assert.isNull(afterReturnPathCleared.check);

            yield* domains.update(created.id, {
              dkimSelectors: ["s1", "s3"],
              returnPath: "bounces.news.example.com",
            });

            const afterReturnPathSet = yield* domains.saveCheck(
              created.id,
              staleCheck,
              {
                dkimSelectors: ["s1", "s3"],
                returnPath: null,
              }
            );

            assert.strictEqual(
              afterReturnPathSet.returnPath,
              "bounces.news.example.com"
            );
            assert.isNull(afterReturnPathSet.check);

            const freshForUpdated = makeCheck({
              checkedAt: "2026-11-27T10:10:00.000Z",
              selector: "s1",
              status: "ready",
            });

            const savedUpdated = yield* domains.saveCheck(
              created.id,
              freshForUpdated,
              {
                dkimSelectors: ["s1", "s3"],
                returnPath: "bounces.news.example.com",
              }
            );

            assert.strictEqual(savedUpdated.check?.status, "ready");
            assert.deepStrictEqual(
              savedUpdated.check?.checkedAt,
              freshForUpdated.checkedAt
            );
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );
        })
    );

    test.effect(
      "keeps last_check cleared when updateSendingDomain commits while checkSendingDomain DNS lookup is in flight",
      () =>
        Effect.gen(function* concurrentCheckAndUpdate() {
          const { repos } = yield* setupDatabase;
          const dnsStarted = yield* Deferred.make<boolean>();
          const releaseDns = yield* Deferred.make<boolean>();

          const pausedDns = Layer.succeed(
            Dns.Dns,
            Dns.make({
              lookup: () => Effect.die("Unexpected lookup"),
              resolve: (hostname, recordType) =>
                Effect.gen(function* resolveRecord() {
                  if (
                    recordType === "TXT" &&
                    hostname === "s1._domainkey.news.example.com"
                  ) {
                    yield* Deferred.succeed(dnsStarted, true);
                    yield* Deferred.await(releaseDns);

                    return [txtRecord(READY_DKIM_KEY)];
                  }

                  if (
                    recordType === "TXT" &&
                    hostname === "_dmarc.news.example.com"
                  ) {
                    return [txtRecord("v=DMARC1; p=reject")];
                  }

                  return [];
                }),
            })
          );

          const env = Layer.merge(repos, pausedDns);

          yield* Effect.gen(function* run() {
            const domains = yield* SendingDomains;

            const created = yield* domains.create({
              dkimSelectors: ["s1"],
              domain: "news.example.com",
            });

            const checkFiber = yield* Effect.forkChild(
              checkSendingDomain(created.id)
            );

            yield* Deferred.await(dnsStarted);

            yield* updateSendingDomain(created.id, {
              dkimSelectors: ["s2"],
              returnPath: null,
            });

            yield* Deferred.succeed(releaseDns, true);

            const checkResult = yield* Fiber.join(checkFiber);

            assert.deepStrictEqual(checkResult.dkimSelectors, ["s2"]);
            assert.isNull(checkResult.check);

            const stored = yield* domains.get(created.id);

            assert.deepStrictEqual(stored.dkimSelectors, ["s2"]);
            assert.isNull(stored.check);
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(env)
          );
        })
    );

    test.effect(
      "fails with SendingDomainNotFound for a deleted Sending Domain or another Organization",
      () =>
        Effect.gen(function* deletedOrOtherOrg() {
          const { repos } = yield* setupDatabase;

          const created = yield* Effect.gen(function* createAndCheck() {
            const domains = yield* SendingDomains;

            return yield* domains.create({
              dkimSelectors: ["s1"],
              domain: "news.example.com",
            });
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );

          const check = makeCheck({
            checkedAt: "2026-11-27T10:05:00.000Z",
            status: "ready",
          });

          const checked = {
            dkimSelectors: created.dkimSelectors,
            returnPath: created.returnPath,
          };

          const crossOrgOutcome = yield* Effect.gen(function* crossOrg() {
            const domains = yield* SendingDomains;

            return yield* domains.saveCheck(created.id, check, checked);
          }).pipe(
            asMemberOf(OTHER_ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos),
            Effect.result
          );

          assert.strictEqual(crossOrgOutcome._tag, "Failure");

          if (crossOrgOutcome._tag === "Failure") {
            assert.strictEqual(
              crossOrgOutcome.failure._tag,
              "SendingDomainNotFound"
            );
          }

          const deletedOutcome = yield* Effect.gen(function* removeAndSave() {
            const domains = yield* SendingDomains;

            yield* domains.remove(created.id);

            return yield* domains.saveCheck(created.id, check, checked);
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos),
            Effect.result
          );

          assert.strictEqual(deletedOutcome._tag, "Failure");

          if (deletedOutcome._tag === "Failure") {
            assert.strictEqual(
              deletedOutcome.failure._tag,
              "SendingDomainNotFound"
            );
          }
        })
    );
  }
);
