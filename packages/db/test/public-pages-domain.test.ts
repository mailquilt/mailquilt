import { assert, layer } from "@effect/vitest";
import {
  asInstanceAdmin,
  asMemberOf,
  asSignedIn,
  Organizations,
  Sessions,
} from "@repo/core";
import { DomainName, OrganizationIdSchema, UserIdSchema } from "@repo/domain";
import type { TrackingDomainCheck } from "@repo/domain";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { InstanceLive } from "../src/repositories/instance.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import {
  openMigratedDatabase,
  PostgresLive,
  testCipherLayer,
} from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_ppd_owner");
const ORG_A_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const ORG_B_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02r");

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
    cnameTarget: "pages.mailquilt.test",
    dnsHost: "cloudflare",
    dnsZoneApex: domainName("acme.example"),
    foundTargets: status === "verified" ? ["pages.mailquilt.test"] : [],
    problem: status === "verified" ? null : "missing",
    status,
  }) satisfies typeof TrackingDomainCheck.Type;

const setupDatabase = Effect.gen(function* setupPublicPagesDomainDatabase() {
  const { pg } = yield* openMigratedDatabase();
  const database = DatabaseLive.pipe(Layer.provideMerge(pg));

  yield* Effect.gen(function* seed() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      insert into users (id, name, email, instance_admin)
      values (${OWNER_ID}, 'Owner', 'owner@acme.example', true)
    `;
    yield* sql`
      insert into organizations (id, name)
      values (${ORG_A_ID}, 'Acme'), (${ORG_B_ID}, 'Beta')
    `;
    yield* sql`
      insert into members (id, organization_id, user_id, role)
      values
        ('mem_01h455vb4pex5vsknk084sn02q', ${ORG_A_ID}, ${OWNER_ID}, 'owner'),
        ('mem_01h455vb4pex5vsknk084sn02r', ${ORG_B_ID}, ${OWNER_ID}, 'owner')
    `;
  }).pipe(Effect.provide(pg));

  const sessions = Layer.succeed(Sessions, {
    currentUser: Effect.succeed(
      Option.some({
        email: "owner@acme.example",
        id: OWNER_ID,
        instanceAdmin: true,
        ipAddress: Option.none(),
        signedInAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
      })
    ),
  });

  const repos = Layer.mergeAll(
    pg,
    sessions,
    InstanceLive.pipe(
      Layer.provide(Layer.mergeAll(database, testCipherLayer)),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    OrganizationsLive.pipe(
      Layer.provide(Layer.mergeAll(database, testCipherLayer)),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    RateLimiterLive.pipe(Layer.provide(database))
  );

  return repos;
});

layer(PostgresLive, { timeout: "120 seconds" })(
  "OrganizationsLive public pages domain",
  (it) => {
    it.effect(
      "enforces cross-column uniqueness between tracking_domain and public_pages_domain across all organizations, monotonic checks, TLS allowlist, and active host lookup",
      () =>
        Effect.gen(function* verifyPublicPagesDomainPersistence() {
          const repos = yield* setupDatabase;

          yield* Effect.gen(function* runAssertions() {
            const organizations = yield* Organizations;
            const updatePublicPages = organizations.updatePublicPagesDomain;

            const savePublicPagesCheck =
              organizations.savePublicPagesDomainCheck;

            const findActive =
              organizations.findActiveOrganizationByPublicPagesDomain;

            const lookupHost = organizations.lookupPublicPagesDomainHost;
            const listTlsDomains = organizations.listVerifiedTrackingDomains;

            assert.isDefined(updatePublicPages);
            assert.isDefined(savePublicPagesCheck);
            assert.isDefined(findActive);
            assert.isDefined(lookupHost);
            assert.isDefined(listTlsDomains);

            if (
              updatePublicPages === undefined ||
              savePublicPagesCheck === undefined ||
              findActive === undefined ||
              lookupHost === undefined ||
              listTlsDomains === undefined
            ) {
              return;
            }

            yield* organizations
              .updateTrackingDomain("track.acme.example")
              .pipe(asMemberOf(ORG_A_ID, "admin"), asSignedIn());

            const selfConflict = yield* updatePublicPages(
              "track.acme.example"
            ).pipe(asMemberOf(ORG_A_ID, "admin"), asSignedIn(), Effect.flip);

            assert.strictEqual(
              selfConflict._tag,
              "PublicPagesDomainMatchesTrackingDomain"
            );

            const crossOrgTrackingConflict = yield* updatePublicPages(
              "track.acme.example"
            ).pipe(asMemberOf(ORG_B_ID, "admin"), asSignedIn(), Effect.flip);

            assert.strictEqual(
              crossOrgTrackingConflict._tag,
              "PublicPagesDomainUnavailable"
            );

            const saved = yield* updatePublicPages("pages.acme.example").pipe(
              asMemberOf(ORG_A_ID, "admin"),
              asSignedIn()
            );

            assert.strictEqual(saved.publicPagesDomain, "pages.acme.example");
            assert.isNull(saved.publicPagesDomainVerifiedAt);
            assert.isNull(saved.publicPagesDomainLastCheck);

            const crossOrgPublicConflict = yield* updatePublicPages(
              "pages.acme.example"
            ).pipe(asMemberOf(ORG_B_ID, "admin"), asSignedIn(), Effect.flip);

            assert.strictEqual(
              crossOrgPublicConflict._tag,
              "PublicPagesDomainUnavailable"
            );

            const crossOrgSetTrackingConflict = yield* organizations
              .updateTrackingDomain("pages.acme.example")
              .pipe(asMemberOf(ORG_B_ID, "admin"), asSignedIn(), Effect.flip);

            assert.strictEqual(
              crossOrgSetTrackingConflict._tag,
              "TrackingDomainUnavailable"
            );

            const selfSetTrackingConflict = yield* organizations
              .updateTrackingDomain("pages.acme.example")
              .pipe(asMemberOf(ORG_A_ID, "admin"), asSignedIn(), Effect.flip);

            assert.strictEqual(
              selfSetTrackingConflict._tag,
              "TrackingDomainUnavailable"
            );

            assert.isFalse(
              yield* organizations.isVerifiedTrackingDomainAllowed(
                "pages.acme.example"
              )
            );
            assert.isTrue(
              Option.isNone(yield* findActive("pages.acme.example"))
            );
            assert.deepStrictEqual(yield* lookupHost("pages.acme.example"), {
              kind: "inactive",
            });

            const verifiedCheck = makeCheck({
              checkedAt: "2026-12-05T10:10:00Z",
              status: "verified",
            });

            const verified = yield* savePublicPagesCheck(
              "pages.acme.example",
              verifiedCheck
            ).pipe(asMemberOf(ORG_A_ID, "admin"), asSignedIn());

            assert.isNotNull(verified.publicPagesDomainVerifiedAt);
            assert.strictEqual(
              verified.publicPagesDomainLastCheck?.status,
              "verified"
            );

            const staleCheck = makeCheck({
              checkedAt: "2026-12-05T10:05:00Z",
              status: "unverified",
            });

            const afterStale = yield* savePublicPagesCheck(
              "pages.acme.example",
              staleCheck
            ).pipe(asMemberOf(ORG_A_ID, "admin"), asSignedIn());

            assert.isNotNull(afterStale.publicPagesDomainVerifiedAt);
            assert.strictEqual(
              afterStale.publicPagesDomainLastCheck?.status,
              "verified"
            );

            assert.isTrue(
              yield* organizations.isVerifiedTrackingDomainAllowed(
                "pages.acme.example"
              )
            );
            assert.deepStrictEqual(yield* listTlsDomains(100), [
              "pages.acme.example",
            ]);
            assert.deepStrictEqual(
              yield* findActive("pages.acme.example"),
              Option.some(ORG_A_ID)
            );
            assert.deepStrictEqual(yield* lookupHost("pages.acme.example"), {
              kind: "active",
              organizationId: ORG_A_ID,
            });

            yield* organizations
              .suspend(ORG_A_ID, "Abuse report")
              .pipe(asInstanceAdmin, asSignedIn());

            assert.isFalse(
              yield* organizations.isVerifiedTrackingDomainAllowed(
                "pages.acme.example"
              )
            );
            assert.deepStrictEqual(yield* listTlsDomains(100), []);
            assert.isTrue(
              Option.isNone(yield* findActive("pages.acme.example"))
            );
            assert.deepStrictEqual(yield* lookupHost("pages.acme.example"), {
              kind: "inactive",
            });

            yield* organizations
              .unsuspend(ORG_A_ID)
              .pipe(asInstanceAdmin, asSignedIn());

            assert.isTrue(
              yield* organizations.isVerifiedTrackingDomainAllowed(
                "pages.acme.example"
              )
            );

            const cleared = yield* updatePublicPages(null).pipe(
              asMemberOf(ORG_A_ID, "admin"),
              asSignedIn()
            );

            assert.isNull(cleared.publicPagesDomain);
            assert.isNull(cleared.publicPagesDomainVerifiedAt);
            assert.isNull(cleared.publicPagesDomainLastCheck);
            assert.isFalse(
              yield* organizations.isVerifiedTrackingDomainAllowed(
                "pages.acme.example"
              )
            );
            assert.deepStrictEqual(yield* lookupHost("pages.acme.example"), {
              kind: "none",
            });
          }).pipe(Effect.provide(repos));
        })
    );
  }
);
