import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import { asMemberOf, asSignedIn, Organizations, Sessions } from "@repo/core";
import { DomainName, OrganizationIdSchema, UserIdSchema } from "@repo/domain";
import type { TrackingDomainCheck } from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { migrateDatabase } from "../src/migrate.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { emptyDatabase, PostgresLive } from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_tdc_owner");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const domainName = Schema.decodeSync(DomainName);

const makeCheck = ({
  checkedAt,
  status,
}: {
  readonly checkedAt: string;
  readonly status: "verified" | "unverified";
}) =>
  ({
    checkedAt: DateTime.makeUnsafe(checkedAt),
    cnameTarget: "track.mailquilt.test",
    dnsHost: "cloudflare",
    dnsZoneApex: domainName("example.com"),
    foundTargets: status === "verified" ? ["track.mailquilt.test"] : [],
    problem: status === "verified" ? null : "missing",
    status,
  }) satisfies typeof TrackingDomainCheck.Type;

const setupDatabase = Effect.gen(function* setupTrackingDomainDatabase() {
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
      values (${ORG_ID}, 'Acme')
    `;
    yield* sql`
      insert into members (id, organization_id, user_id, role)
      values ('mem_01h455vb4pex5vsknk084sn02q', ${ORG_ID}, ${OWNER_ID}, 'owner')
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
      Layer.provide(database),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    RateLimiterLive.pipe(Layer.provide(database))
  );

  return { repos };
});

layer(PostgresLive, { timeout: "2 minutes" })(
  "Organizations.saveTrackingDomainCheck against Postgres",
  (test) => {
    test.effect(
      "does not let a stale checkedAt overwrite a fresher check or clear tracking_domain_verified_at",
      () =>
        Effect.gen(function* rejectsStaleCheck() {
          const { repos } = yield* setupDatabase;

          yield* Effect.gen(function* run() {
            const organizations = yield* Organizations;
            const sql = yield* SqlClient.SqlClient;
            const host = domainName("track.example.com");

            yield* organizations.updateTrackingDomain(host);

            const fresher = makeCheck({
              checkedAt: "2026-12-19T12:05:00.000Z",
              status: "verified",
            });

            const savedFresher = yield* organizations.saveTrackingDomainCheck(
              host,
              fresher
            );

            assert.strictEqual(
              savedFresher.trackingDomainLastCheck?.status,
              "verified"
            );
            assert.deepStrictEqual(
              savedFresher.trackingDomainVerifiedAt,
              fresher.checkedAt
            );

            const staleUnverified = makeCheck({
              checkedAt: "2026-12-19T12:00:00.000Z",
              status: "unverified",
            });

            const afterStale = yield* organizations.saveTrackingDomainCheck(
              host,
              staleUnverified
            );

            assert.strictEqual(
              afterStale.trackingDomainLastCheck?.status,
              "verified"
            );
            assert.deepStrictEqual(
              afterStale.trackingDomainLastCheck?.checkedAt,
              fresher.checkedAt
            );
            assert.deepStrictEqual(
              afterStale.trackingDomainVerifiedAt,
              fresher.checkedAt
            );

            const reloaded = yield* organizations.current;

            assert.strictEqual(
              reloaded.trackingDomainLastCheck?.status,
              "verified"
            );
            assert.deepStrictEqual(
              reloaded.trackingDomainVerifiedAt,
              fresher.checkedAt
            );

            yield* sql`
              update organizations
              set tracking_domain_last_check = jsonb_set(
                tracking_domain_last_check,
                '{checkedAt}',
                '"2026-12-19T09:00:00-03:00"'::jsonb
              )
              where id = ${ORG_ID}
            `;

            const olderThanOffset = makeCheck({
              checkedAt: "2026-12-19T11:30:00.000Z",
              status: "unverified",
            });

            const afterOffsetRace =
              yield* organizations.saveTrackingDomainCheck(
                host,
                olderThanOffset
              );

            assert.strictEqual(
              afterOffsetRace.trackingDomainLastCheck?.status,
              "verified"
            );
            assert.deepStrictEqual(
              afterOffsetRace.trackingDomainLastCheck?.checkedAt,
              DateTime.makeUnsafe("2026-12-19T12:00:00.000Z")
            );
            assert.deepStrictEqual(
              afterOffsetRace.trackingDomainVerifiedAt,
              fresher.checkedAt
            );

            const newerUnverified = makeCheck({
              checkedAt: "2026-12-19T12:10:00.000Z",
              status: "unverified",
            });

            const afterNewer = yield* organizations.saveTrackingDomainCheck(
              host,
              newerUnverified
            );

            assert.strictEqual(
              afterNewer.trackingDomainLastCheck?.status,
              "unverified"
            );
            assert.deepStrictEqual(
              afterNewer.trackingDomainLastCheck?.checkedAt,
              newerUnverified.checkedAt
            );
            assert.isNull(afterNewer.trackingDomainVerifiedAt);
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );
        })
    );

    test.effect(
      "refuses to write a check when the tracking domain changed or was cleared mid-flight",
      () =>
        Effect.gen(function* rejectsStaleDomain() {
          const { repos } = yield* setupDatabase;

          yield* Effect.gen(function* run() {
            const organizations = yield* Organizations;
            const firstHost = domainName("track.example.com");
            const secondHost = domainName("clicks.example.com");

            yield* organizations.updateTrackingDomain(firstHost);
            yield* organizations.updateTrackingDomain(secondHost);

            const oldDomainCheck = makeCheck({
              checkedAt: "2026-12-19T12:05:00.000Z",
              status: "verified",
            });

            const afterDomainChange =
              yield* organizations.saveTrackingDomainCheck(
                firstHost,
                oldDomainCheck
              );

            assert.strictEqual(afterDomainChange.trackingDomain, secondHost);
            assert.isNull(afterDomainChange.trackingDomainLastCheck);
            assert.isNull(afterDomainChange.trackingDomainVerifiedAt);

            const reloadedAfterChange = yield* organizations.current;

            assert.strictEqual(reloadedAfterChange.trackingDomain, secondHost);
            assert.isNull(reloadedAfterChange.trackingDomainLastCheck);
            assert.isNull(reloadedAfterChange.trackingDomainVerifiedAt);

            yield* organizations.updateTrackingDomain(null);

            const afterCleared = yield* organizations.saveTrackingDomainCheck(
              secondHost,
              oldDomainCheck
            );

            assert.isNull(afterCleared.trackingDomain);
            assert.isNull(afterCleared.trackingDomainLastCheck);
            assert.isNull(afterCleared.trackingDomainVerifiedAt);
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );
        })
    );
  }
);
