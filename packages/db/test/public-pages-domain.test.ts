import { assert, layer } from "@effect/vitest";
import {
  asInstanceAdmin,
  asMemberOf,
  asSignedIn,
  BillingAccounts,
  Captcha,
  Organizations,
  Queue,
  RateLimiter,
  Sessions,
  SignedTokens,
  SignupForms,
  submitSignupForm,
} from "@repo/core";
import { makeScriptedDns } from "@repo/core/testing";
import {
  DomainName,
  EMPTY_CONSENT_PROOF,
  ListIdSchema,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
import type { TrackingDomainCheck } from "@repo/domain";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { InstanceLive } from "../src/repositories/instance.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { SignupFormsLive } from "../src/repositories/signup-forms.ts";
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
    SignupFormsLive.pipe(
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
            const listPublicPages = organizations.listPublicPagesDomains;
            const listTlsDomains = organizations.listVerifiedTrackingDomains;

            assert.isDefined(updatePublicPages);
            assert.isDefined(savePublicPagesCheck);
            assert.isDefined(findActive);
            assert.isDefined(lookupHost);
            assert.isDefined(listPublicPages);
            assert.isDefined(listTlsDomains);

            if (
              updatePublicPages === undefined ||
              savePublicPagesCheck === undefined ||
              findActive === undefined ||
              lookupHost === undefined ||
              listPublicPages === undefined ||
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
            assert.deepStrictEqual(yield* listPublicPages(100), [
              {
                domain: "pages.acme.example",
                lookup: { kind: "inactive" },
              },
            ]);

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
            assert.deepStrictEqual(yield* listPublicPages(100), [
              {
                domain: "pages.acme.example",
                lookup: { kind: "active", organizationId: ORG_A_ID },
              },
            ]);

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
            assert.deepStrictEqual(yield* listPublicPages(100), [
              {
                domain: "pages.acme.example",
                lookup: { kind: "inactive" },
              },
            ]);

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
            assert.deepStrictEqual(yield* listPublicPages(100), []);
          }).pipe(Effect.provide(repos));
        })
    );

    it.effect(
      "pins organizationId and listId across submitSignupForm and SignupFormsLive.subscribe so mid-flight slug reassignment never subscribes across Organizations or Lists",
      () =>
        Effect.gen(function* verifySignupToctouPinning() {
          const repos = yield* setupDatabase;
          const listA1 = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02a");
          const listA2 = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02b");
          const listB1 = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02c");

          yield* Effect.gen(function* runToctouScenario() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into lists (
                id, organization_id, name, double_opt_in, signup_form_enabled, signup_form_slug
              ) values
                (${listA1}, ${ORG_A_ID}, 'Acme Primary', false, true, 'shared-dispatch'),
                (${listA2}, ${ORG_A_ID}, 'Acme Secondary', false, false, null),
                (${listB1}, ${ORG_B_ID}, 'Beta Hijack', false, false, null)
            `;

            const toctouCaptcha = Layer.succeed(Captcha, {
              authProvider: "none" as const,
              challenge: { fieldName: "website", kind: "honeypot" as const },
              siteKeys: { hcaptcha: null, turnstile: null },
              verify: () =>
                Effect.gen(function* reassignSlugToOrgB() {
                  yield* sql`
                    update lists
                    set signup_form_enabled = false, signup_form_slug = null
                    where id = ${listA1}
                  `;
                  yield* sql`
                    update lists
                    set signup_form_enabled = true, signup_form_slug = 'shared-dispatch'
                    where id = ${listB1}
                  `;

                  return true;
                }).pipe(Effect.orDie),
              verifyProvider: () => Effect.succeed(true),
            });

            const submitDeps = Layer.mergeAll(
              toctouCaptcha,
              Layer.mock(BillingAccounts, {}),
              Layer.mock(Queue, { enqueue: () => Effect.void }),
              Layer.mock(SignedTokens, {}),
              makeScriptedDns({ defaultMxForUnsetDomains: true }),
              Layer.succeed(RateLimiter, {
                consume: () =>
                  Effect.succeed({
                    allowed: true,
                    limit: 10,
                    remaining: 9,
                    resetSeconds: 60,
                  }),
              })
            );

            const error = yield* submitSignupForm({
              captchaToken: "",
              email: "victim@example.com",
              expectedOrganizationId: ORG_A_ID,
              honeypot: "",
              remoteIp: "198.51.100.10",
              slug: "shared-dispatch",
            }).pipe(Effect.provide(submitDeps), Effect.flip);

            assert.strictEqual(error._tag, "SignupFormNotFound");

            const orgBContacts = yield* sql<{ readonly count: number }>`
              select count(*)::int as count
              from contacts
              where organization_id = ${ORG_B_ID}
            `;

            const allSubscriptions = yield* sql<{ readonly count: number }>`
              select count(*)::int as count
              from subscriptions
            `;

            assert.strictEqual(orgBContacts[0]?.count, 0);
            assert.strictEqual(allSubscriptions[0]?.count, 0);

            yield* sql`
              update lists
              set signup_form_enabled = false, signup_form_slug = null
              where id = ${listB1}
            `;
            yield* sql`
              update lists
              set signup_form_enabled = true, signup_form_slug = 'shared-dispatch'
              where id = ${listA2}
            `;

            const signupForms = yield* SignupForms;

            const wrongListResult = yield* signupForms.subscribe(
              "shared-dispatch",
              "same-org@example.com",
              [],
              () => Effect.void,
              EMPTY_CONSENT_PROOF,
              undefined,
              undefined,
              {
                expectedListId: listA1,
                expectedOrganizationId: ORG_A_ID,
              }
            );

            assert.isTrue(Option.isNone(wrongListResult));

            const afterSameOrg = yield* sql<{ readonly count: number }>`
              select count(*)::int as count
              from subscriptions
            `;

            assert.strictEqual(afterSameOrg[0]?.count, 0);
          }).pipe(Effect.provide(repos));
        })
    );
  }
);
