import { assert, describe, it } from "@effect/vitest";
import { OrganizationIdSchema } from "@repo/domain";
import { DateTime, Deferred, Effect, Fiber, Layer, Option } from "effect";

import { PublicPagesUrl, PublicUrl } from "../instance/instance-config.ts";
import { Organizations } from "../organizations/organizations.ts";
import { lookupPublicPagesDomainHost } from "../organizations/public-pages-domain.ts";
import {
  TrackingDomainCache,
  trackingDomainCacheLayer,
} from "./tracking-domain-cache.ts";
import { isTlsDomainAllowed } from "./tracking-domain.ts";

const TEST_PUBLIC_URL = "https://mail.example.com";

const TestLayer = Layer.mergeAll(
  Layer.succeed(PublicUrl, { origin: TEST_PUBLIC_URL }),
  Layer.succeed(PublicPagesUrl, {
    origin: TEST_PUBLIC_URL,
    separateDomain: false,
  })
);

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const OTHER_ORG_ID = OrganizationIdSchema.make(
  "org_01h455vb4pex5vsknk084sn02r"
);

describe("TrackingDomainCache snapshot & per-key invalidation", () => {
  it.effect(
    "serves random-SNI TLS probes from a cached verified-domain snapshot with zero extra DB queries and falls back when snapshot exceeds cap",
    () =>
      Effect.gen(function* testTlsSnapshot() {
        let snapshotCalls = 0;
        let pointLookups = 0;
        let overflowMode = false;

        const fakeOrgs = Layer.mock(Organizations, {
          isVerifiedTrackingDomainAllowed: (hostname) =>
            Effect.sync(() => {
              pointLookups += 1;

              return hostname === "overflow-allowed.example";
            }),
          listVerifiedTrackingDomains: (limit) =>
            Effect.sync(() => {
              snapshotCalls += 1;

              if (overflowMode) {
                return Array.from(
                  { length: limit },
                  (_, index) => `d${index}.example`
                );
              }

              return ["track.acme.example", "links.beta.example"];
            }),
        });

        const env = Layer.mergeAll(
          TestLayer,
          fakeOrgs,
          trackingDomainCacheLayer({ tlsAllowTtlMs: 15_000 })
        );

        yield* Effect.gen(function* runSnapshotChecks() {
          assert.isTrue(yield* isTlsDomainAllowed("track.acme.example"));
          assert.isTrue(yield* isTlsDomainAllowed("links.beta.example"));

          for (let index = 0; index < 100; index += 1) {
            assert.isFalse(
              yield* isTlsDomainAllowed(`random-sni-${index}.attacker.example`)
            );
          }

          assert.isTrue(yield* isTlsDomainAllowed("track.acme.example"));
          assert.strictEqual(snapshotCalls, 1);
          assert.strictEqual(pointLookups, 0);

          const cache = yield* TrackingDomainCache;

          overflowMode = true;
          cache.clear();

          assert.isTrue(yield* isTlsDomainAllowed("overflow-allowed.example"));
          assert.strictEqual(snapshotCalls, 2);
          assert.strictEqual(pointLookups, 1);
        }).pipe(Effect.provide(env));
      })
  );

  it.effect(
    "isolates per-key invalidation so invalidating org A does not discard org B's in-flight cache fill",
    () =>
      Effect.gen(function* testPerKeyInvalidation() {
        const enteredOrgB = yield* Deferred.make<undefined>();
        const releaseOrgB = yield* Deferred.make<undefined>();
        let orgBLoads = 0;

        const env = trackingDomainCacheLayer({ orgTtlMs: 30_000 });

        yield* Effect.gen(function* runPerKeyChecks() {
          const cache = yield* TrackingDomainCache;

          const fiberB = yield* cache
            .getOrLoadOrgTrackingDomain(OTHER_ORG_ID, () =>
              Effect.gen(function* loadOrgB() {
                orgBLoads += 1;
                yield* Deferred.succeed(enteredOrgB, undefined);
                yield* Deferred.await(releaseOrgB);

                return Option.some({
                  domain: "track.beta.example",
                  verifiedAt: DateTime.makeUnsafe("2026-12-20T00:00:00Z"),
                });
              })
            )
            .pipe(Effect.forkChild);

          yield* Deferred.await(enteredOrgB);
          cache.invalidateOrganization(ORG_ID);
          yield* Deferred.succeed(releaseOrgB, undefined);

          const firstB = yield* Fiber.join(fiberB);

          assert.isTrue(Option.isSome(firstB));
          assert.strictEqual(orgBLoads, 1);

          const cachedB = yield* cache.getOrLoadOrgTrackingDomain(
            OTHER_ORG_ID,
            () =>
              Effect.sync(() => {
                orgBLoads += 1;

                return Option.none();
              })
          );

          assert.isTrue(Option.isSome(cachedB));
          assert.strictEqual(orgBLoads, 1);
        }).pipe(Effect.provide(env));
      })
  );

  it.effect(
    "serves random Host headers and custom tracking domains from a cached public_pages_domain snapshot with zero extra DB queries, invalidates cleanly, and falls back only on snapshot overflow",
    () =>
      Effect.gen(function* testPublicPagesSnapshot() {
        let snapshotCalls = 0;
        let pointLookups = 0;
        let overflowMode = false;

        const fakeOrgs = Layer.mock(Organizations, {
          listPublicPagesDomains: (limit) =>
            Effect.sync(() => {
              snapshotCalls += 1;

              if (overflowMode) {
                return Array.from({ length: limit }, (_, index) => ({
                  domain: `p${index}.example`,
                  lookup: { kind: "inactive" as const },
                }));
              }

              return [
                {
                  domain: "pages.acme.example",
                  lookup: {
                    kind: "active" as const,
                    organizationId: ORG_ID,
                  },
                },
                {
                  domain: "pending.beta.example",
                  lookup: { kind: "inactive" as const },
                },
              ];
            }),
          lookupPublicPagesDomainHost: (hostname) =>
            Effect.sync(() => {
              pointLookups += 1;

              if (hostname === "overflow-pages.example") {
                return {
                  kind: "active" as const,
                  organizationId: OTHER_ORG_ID,
                };
              }

              return { kind: "none" as const };
            }),
        });

        const env = Layer.mergeAll(
          TestLayer,
          fakeOrgs,
          trackingDomainCacheLayer({ tlsAllowTtlMs: 15_000 })
        );

        yield* Effect.gen(function* runPublicPagesSnapshotChecks() {
          assert.deepStrictEqual(
            yield* lookupPublicPagesDomainHost("pages.acme.example"),
            { kind: "active", organizationId: ORG_ID }
          );
          assert.deepStrictEqual(
            yield* lookupPublicPagesDomainHost("pending.beta.example"),
            { kind: "inactive" }
          );
          assert.deepStrictEqual(
            yield* lookupPublicPagesDomainHost("track.acme.example"),
            { kind: "none" }
          );

          for (let index = 0; index < 100; index += 1) {
            assert.deepStrictEqual(
              yield* lookupPublicPagesDomainHost(
                `random-host-${index}.attacker.example`
              ),
              { kind: "none" }
            );
          }

          assert.strictEqual(snapshotCalls, 1);
          assert.strictEqual(pointLookups, 0);

          const cache = yield* TrackingDomainCache;

          cache.invalidateOrganization(ORG_ID);
          assert.deepStrictEqual(
            yield* lookupPublicPagesDomainHost("pages.acme.example"),
            { kind: "active", organizationId: ORG_ID }
          );
          assert.strictEqual(snapshotCalls, 2);
          assert.strictEqual(pointLookups, 0);

          cache.invalidateHost("pages.acme.example");
          assert.deepStrictEqual(
            yield* lookupPublicPagesDomainHost("pages.acme.example"),
            { kind: "active", organizationId: ORG_ID }
          );
          assert.strictEqual(snapshotCalls, 3);
          assert.strictEqual(pointLookups, 0);

          overflowMode = true;
          cache.clear();

          assert.deepStrictEqual(
            yield* lookupPublicPagesDomainHost("p0.example"),
            { kind: "inactive" }
          );
          assert.strictEqual(snapshotCalls, 4);
          assert.strictEqual(pointLookups, 0);

          assert.deepStrictEqual(
            yield* lookupPublicPagesDomainHost("overflow-pages.example"),
            { kind: "active", organizationId: OTHER_ORG_ID }
          );
          assert.strictEqual(snapshotCalls, 4);
          assert.strictEqual(pointLookups, 1);

          assert.deepStrictEqual(
            yield* lookupPublicPagesDomainHost("overflow-pages.example"),
            { kind: "active", organizationId: OTHER_ORG_ID }
          );
          assert.strictEqual(pointLookups, 1);
        }).pipe(Effect.provide(env));
      })
  );
});
