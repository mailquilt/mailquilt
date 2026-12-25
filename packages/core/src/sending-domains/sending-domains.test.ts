import { assert, describe, it } from "@effect/vitest";
import {
  OrganizationIdSchema,
  SendingDomain,
  SendingDomainIdSchema,
  UserIdSchema,
} from "@repo/domain";
import {
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
} from "effect";
import { Dns } from "effect/net";
import { TestClock } from "effect/testing";

import { CurrentUser } from "../account/current-user.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import {
  makeSendingDomainReadyCache,
  SendingDomainReadyCache,
} from "./sending-domain-ready-cache.ts";
import {
  invalidateSendingDomainReadyCache,
  requireReadySendingDomain,
  requireReadySendingDomainCached,
  SendingDomains,
  updateSendingDomain,
} from "./sending-domains.ts";

const PUBLISHED =
  "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDwIRP/UC3SBsEmGqZ9ZJW3/DkM";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const DOMAIN_ID = SendingDomainIdSchema.make("sdm_01h455vb4pex5vsknk084sn02q");
const USER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn02q");

const txt = (...chunks: [string, ...string[]]) =>
  Dns.makeRecordUnsafe("TXT", { chunks });

const makeDomain = (options: { readonly check: SendingDomain["check"] }) =>
  new SendingDomain({
    check: options.check,
    createdAt: DateTime.makeUnsafe("2026-01-01T00:00:00Z"),
    dkimSelectors: ["s1"],
    domain: "acme.example",
    id: DOMAIN_ID,
    returnPath: null,
  });

const orgContext = Layer.mergeAll(
  Layer.succeed(CurrentOrganization, {
    id: ORG_ID,
  }),
  Layer.succeed(CurrentUser, {
    email: "owner@acme.example",
    id: USER_ID,
    instanceAdmin: false,
    ipAddress: Option.none(),
    sessionId: "sess_test",
    signedInAt: DateTime.makeUnsafe("2026-01-01T00:00:00Z"),
  })
);

describe(requireReadySendingDomainCached, () => {
  it.effect(
    "deduplicates concurrent checks, caches verified domains for 60s, skips NS detection on hot send path while preserving existing dnsHost, and invalidates on update",
    () =>
      Effect.gen(function* verifyCacheBehavior() {
        yield* TestClock.setTime(Date.parse("2026-04-01T00:00:00Z"));
        let findCalls = 0;
        let saveCheckCalls = 0;
        let nsQueries = 0;

        let stored = makeDomain({
          check: {
            checkedAt: DateTime.makeUnsafe("2020-01-01T00:00:00Z"),
            dkim: [
              {
                name: "s1._domainkey.acme.example",
                problem: null,
                selector: "s1",
                status: "pass",
              },
            ],
            dmarc: {
              name: "_dmarc.acme.example",
              policy: "reject",
              problem: null,
              record: "v=DMARC1; p=reject",
              status: "pass",
            },
            dnsHost: "cloudflare",
            dnsZoneApex: "acme.example",
            returnPath: null,
            spf: {
              name: "acme.example",
              problem: null,
              record: "v=spf1 include:_spf.acme.example -all",
              status: "pass",
            },
            status: "ready",
          },
        });

        const firstFindGate = yield* Deferred.make<undefined>();
        const firstFindEntered = yield* Deferred.make<undefined>();

        const dns = Layer.succeed(
          Dns.Dns,
          Dns.make({
            lookup: () => Effect.succeed([]),
            resolve: (name, type) =>
              Effect.sync(() => {
                if (type === "NS") {
                  nsQueries += 1;

                  return [];
                }

                if (name === "s1._domainkey.acme.example") {
                  return [txt(`v=DKIM1; k=rsa; p=${PUBLISHED}`)];
                }

                if (name === "_dmarc.acme.example") {
                  return [txt("v=DMARC1; p=reject")];
                }

                if (name === "acme.example") {
                  return [txt("v=spf1 include:_spf.acme.example -all")];
                }

                return [];
              }),
          })
        );

        const domainsLayer = Layer.succeed(
          SendingDomains,
          SendingDomains.of({
            create: () => Effect.die("unused"),
            find: (domain) =>
              Effect.gen(function* findDomain() {
                findCalls += 1;

                if (findCalls === 1) {
                  yield* Deferred.succeed(firstFindEntered, undefined);
                  yield* Deferred.await(firstFindGate);
                }

                return domain === stored.domain
                  ? Option.some(stored)
                  : Option.none();
              }),
            get: () => Effect.succeed(stored),
            list: () => Effect.succeed([stored]),
            remove: () => Effect.void,
            saveCheck: (_id, check) =>
              Effect.sync(() => {
                saveCheckCalls += 1;
                stored = makeDomain({ check });

                return stored;
              }),
            update: (_id, changes) =>
              Effect.sync(() => {
                stored = new SendingDomain({
                  ...stored,
                  check: null,
                  dkimSelectors: changes.dkimSelectors,
                  returnPath: changes.returnPath,
                });

                return stored;
              }),
          })
        );

        const env = Layer.mergeAll(orgContext, domainsLayer, dns);

        yield* Effect.gen(function* runChecks() {
          const fiber1 = yield* Effect.forkChild(
            requireReadySendingDomainCached("acme.example")
          );

          yield* Deferred.await(firstFindEntered);

          const fiber2 = yield* Effect.forkChild(
            requireReadySendingDomainCached("acme.example")
          );

          yield* Deferred.succeed(firstFindGate, undefined);

          yield* Fiber.join(fiber1);
          yield* Fiber.join(fiber2);

          assert.strictEqual(findCalls, 1);
          assert.strictEqual(saveCheckCalls, 1);
          assert.strictEqual(nsQueries, 0);
          assert.strictEqual(stored.check?.dnsHost, "cloudflare");
          assert.strictEqual(stored.check?.dnsZoneApex, "acme.example");

          yield* requireReadySendingDomainCached("acme.example");
          assert.strictEqual(findCalls, 1);

          yield* TestClock.adjust(Duration.seconds(61));
          yield* requireReadySendingDomainCached("acme.example");
          assert.strictEqual(findCalls, 2);
          assert.strictEqual(saveCheckCalls, 1);

          yield* updateSendingDomain(DOMAIN_ID, {
            dkimSelectors: ["s1"],
            returnPath: null,
          });

          yield* requireReadySendingDomainCached("acme.example");
          assert.strictEqual(findCalls, 3);
          assert.strictEqual(saveCheckCalls, 2);
        }).pipe(Effect.provide(env));
      })
  );

  it.effect("never caches failed sending domain checks", () =>
    Effect.gen(function* verifyFailuresNotCached() {
      let findCalls = 0;

      const domainsLayer = Layer.succeed(
        SendingDomains,
        SendingDomains.of({
          create: () => Effect.die("unused"),
          find: () =>
            Effect.sync(() => {
              findCalls += 1;

              return Option.none();
            }),
          get: () => Effect.die("unused"),
          list: () => Effect.succeed([]),
          remove: () => Effect.void,
          saveCheck: () => Effect.die("unused"),
          update: () => Effect.die("unused"),
        })
      );

      const env = Layer.mergeAll(
        orgContext,
        domainsLayer,
        Dns.layerStatic({ records: {} })
      );

      const first = yield* requireReadySendingDomainCached(
        "missing.example"
      ).pipe(Effect.provide(env), Effect.exit);

      const second = yield* requireReadySendingDomainCached(
        "missing.example"
      ).pipe(Effect.provide(env), Effect.exit);

      assert.isTrue(Exit.isFailure(first));
      assert.isTrue(Exit.isFailure(second));
      assert.strictEqual(findCalls, 2);
    })
  );

  it.effect(
    "invalidates the ready cache when live requireReadySendingDomain finds a blocked domain",
    () =>
      Effect.gen(function* verifyLiveCheckInvalidatesCache() {
        yield* TestClock.setTime(Date.parse("2026-04-01T00:00:00Z"));
        let dkimPublished = true;

        let stored = makeDomain({
          check: null,
        });

        const dns = Layer.succeed(
          Dns.Dns,
          Dns.make({
            lookup: () => Effect.succeed([]),
            resolve: (name, type) =>
              Effect.sync(() => {
                if (type === "NS") {
                  return [];
                }

                if (name === "s1._domainkey.acme.example") {
                  return dkimPublished
                    ? [txt(`v=DKIM1; k=rsa; p=${PUBLISHED}`)]
                    : [];
                }

                if (name === "_dmarc.acme.example") {
                  return [txt("v=DMARC1; p=reject")];
                }

                if (name === "acme.example") {
                  return [txt("v=spf1 include:_spf.acme.example -all")];
                }

                return [];
              }),
          })
        );

        const domainsLayer = Layer.succeed(
          SendingDomains,
          SendingDomains.of({
            create: () => Effect.die("unused"),
            find: (domain) =>
              Effect.succeed(
                domain === stored.domain ? Option.some(stored) : Option.none()
              ),
            get: () => Effect.succeed(stored),
            list: () => Effect.succeed([stored]),
            remove: () => Effect.void,
            saveCheck: (_id, check) =>
              Effect.sync(() => {
                stored = makeDomain({ check });

                return stored;
              }),
            update: () => Effect.die("unused"),
          })
        );

        const env = Layer.mergeAll(orgContext, domainsLayer, dns);

        yield* Effect.gen(function* runCheckSequence() {
          yield* requireReadySendingDomainCached("hello@acme.example");

          dkimPublished = false;

          const liveExit = yield* requireReadySendingDomain(
            "hello@acme.example"
          ).pipe(Effect.exit);

          assert.isTrue(Exit.isFailure(liveExit));

          const cachedExit = yield* requireReadySendingDomainCached(
            "hello@acme.example"
          ).pipe(Effect.exit);

          assert.isTrue(Exit.isFailure(cachedExit));
        }).pipe(Effect.provide(env));
      })
  );

  it.effect(
    "fails closed with SendingDomainNotReady when live saveCheck returns check: null after a concurrent edit",
    () =>
      Effect.gen(function* verifyLiveNullCheckRejected() {
        const unverified = makeDomain({ check: null });

        const dns = Layer.succeed(
          Dns.Dns,
          Dns.make({
            lookup: () => Effect.die("unused"),
            resolve: (hostname, recordType) => {
              if (
                recordType === "TXT" &&
                hostname === "s1._domainkey.acme.example"
              ) {
                return Effect.succeed([txt(`v=DKIM1; k=rsa; p=${PUBLISHED}`)]);
              }

              if (recordType === "TXT" && hostname === "_dmarc.acme.example") {
                return Effect.succeed([txt("v=DMARC1; p=reject")]);
              }

              return Effect.succeed([]);
            },
          })
        );

        const domainsLayer = Layer.succeed(SendingDomains, {
          create: () => Effect.die("unused"),
          find: (domain) =>
            Effect.succeed(
              domain === unverified.domain
                ? Option.some(unverified)
                : Option.none()
            ),
          get: () => Effect.succeed(unverified),
          list: () => Effect.succeed([unverified]),
          remove: () => Effect.void,
          saveCheck: () => Effect.succeed(unverified),
          update: () => Effect.die("unused"),
        });

        const error = yield* requireReadySendingDomain(
          "hello@acme.example"
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              domainsLayer,
              dns
            )
          ),
          Effect.flip
        );

        assert.strictEqual(error._tag, "SendingDomainNotReady");
      })
  );

  it.effect(
    "shares and invalidates SendingDomainReadyCache across domain invalidation calls",
    () =>
      Effect.gen(function* verifySharedReadyCacheInvalidation() {
        let findCalls = 0;
        const readyCache = makeSendingDomainReadyCache();

        const checkedAt = DateTime.makeUnsafe("2026-01-01T00:00:00Z");

        const domain = makeDomain({
          check: {
            checkedAt,
            dkim: [
              {
                name: "s1._domainkey.acme.example",
                problem: null,
                selector: "s1",
                status: "pass",
              },
            ],
            dmarc: {
              name: "_dmarc.acme.example",
              policy: "reject",
              problem: null,
              record: "v=DMARC1; p=reject",
              status: "pass",
            },
            dnsHost: "cloudflare",
            dnsZoneApex: "acme.example",
            returnPath: null,
            spf: {
              name: "acme.example",
              problem: null,
              record: "v=spf1 include:_spf.acme.example -all",
              status: "pass",
            },
            status: "ready",
          },
        });

        const domainsService: SendingDomains["Service"] = {
          create: () => Effect.die("unused"),
          find: () =>
            Effect.sync(() => {
              findCalls += 1;

              return Option.some(domain);
            }),
          get: () => Effect.succeed(domain),
          list: () => Effect.succeed([domain]),
          remove: () => Effect.void,
          saveCheck: () => Effect.succeed(domain),
          update: () => Effect.die("unused"),
        };

        const env = Layer.mergeAll(
          orgContext,
          Layer.succeed(SendingDomains, domainsService),
          Layer.succeed(SendingDomainReadyCache, readyCache),
          Layer.succeed(
            Dns.Dns,
            Dns.make({
              lookup: () => Effect.die("unused"),
              resolve: () => Effect.succeed([]),
            })
          )
        );

        yield* TestClock.setTime(DateTime.toEpochMillis(checkedAt));
        yield* requireReadySendingDomainCached("hello@acme.example").pipe(
          Effect.provide(env)
        );
        yield* requireReadySendingDomainCached("hello@acme.example").pipe(
          Effect.provide(env)
        );
        assert.strictEqual(findCalls, 1);

        yield* invalidateSendingDomainReadyCache(
          domainsService,
          ORG_ID,
          "acme.example"
        ).pipe(
          Effect.provide(Layer.succeed(SendingDomainReadyCache, readyCache))
        );

        yield* requireReadySendingDomainCached("hello@acme.example").pipe(
          Effect.provide(env)
        );
        assert.strictEqual(findCalls, 2);
      })
  );
});
