import { assert, layer } from "@effect/vitest";
import { MailquiltApi } from "@repo/contract";
import {
  CloudflareDnsOutbox,
  DnsZone,
  SesOutbox,
  SmtpOutbox,
  txtRecord,
} from "@repo/core/testing";
import {
  CLOUDFLARE_DNS_PUSH_LIMIT,
  PROVIDER_INSPECT_LIMIT,
  SendFailed,
  SES_IDENTITY_CREATE_LIMIT,
  SES_SETUP_SESSION_LIMIT,
} from "@repo/domain";
import { Clock, Effect, Redacted } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Dns, Host } from "effect/net";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { ownOrganization, signedInAccount } from "./accounts.ts";
import { APP_URL, AppFetchWithClock, TestApp } from "./harness.ts";
import { nextSnsMessageId, postSignedSns } from "./sns-helpers.ts";

const VALID_DKIM_KEY =
  "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC7vbqajDw4o6gJy8isr3v7examplekey1234567890";

const TEST_SES_CREDENTIALS = {
  accessKeyId: Redacted.make("TEST_SES_KEY_ONBOARDING_1"),
  secretAccessKey: Redacted.make("test-ses-secret-onboarding-1"),
};

const clientWithCookieAndClock = (cookie: string) =>
  Effect.gen(function* makeClockedClient() {
    const clock = yield* Clock.Clock;
    const fetchWithClock = yield* AppFetchWithClock;

    const fetch: typeof globalThis.fetch = (input, init) =>
      Effect.runPromise(
        fetchWithClock(input, init).pipe(
          Effect.provideService(Clock.Clock, clock)
        )
      );

    return yield* HttpApiClient.make(MailquiltApi, {
      baseUrl: APP_URL,
      transformClient: HttpClient.mapRequest(
        HttpClientRequest.setHeader("cookie", cookie)
      ),
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, fetch)
    );
  });

const sendWithClock = (
  method: string,
  path: string,
  options: {
    readonly body?: object;
    readonly cookie: string;
  }
) =>
  Effect.gen(function* sendClockedRequest() {
    const fetchWithClock = yield* AppFetchWithClock;

    return yield* fetchWithClock(`${APP_URL}${path}`, {
      body: options.body === undefined ? null : JSON.stringify(options.body),
      headers: {
        "content-type": "application/json",
        cookie: options.cookie,
        origin: APP_URL,
      },
      method,
    });
  });

const assertRateLimitedHeaders = (
  response: Response,
  expectedLimit: number,
  maxRetryAfterSeconds: number
) => {
  assert.strictEqual(response.status, 429);
  assert.strictEqual(
    response.headers.get("ratelimit-limit"),
    String(expectedLimit)
  );
  assert.strictEqual(response.headers.get("ratelimit-remaining"), "0");

  const retryAfterRaw = response.headers.get("retry-after");

  assert.isNotNull(retryAfterRaw);

  const retryAfter = Number(retryAfterRaw);

  assert.isTrue(Number.isFinite(retryAfter));
  assert.isAbove(retryAfter, 0);
  assert.isAtMost(retryAfter, maxRetryAfterSeconds);
  assert.strictEqual(response.headers.get("ratelimit-reset"), retryAfterRaw);
};

const setupTwoOrgsWithSeparateUser = Effect.gen(
  function* createTwoOrgsAndSeparateUser() {
    const startMs = yield* TestClock.withLive(Clock.currentTimeMillis);
    yield* TestClock.setTime(startMs);

    const userA = yield* signedInAccount;
    const userB = yield* signedInAccount;

    const clientA = yield* clientWithCookieAndClock(userA.cookie);
    const clientB = yield* clientWithCookieAndClock(userB.cookie);

    const firstOrgA = yield* clientA.organizations.create({
      payload: { name: "Acme Primary" },
    });

    const secondOrgA = yield* clientA.organizations.create({
      payload: { name: "Acme Secondary" },
    });

    const orgB = yield* clientB.organizations.create({
      payload: { name: "Beta Org" },
    });

    return {
      clientA,
      clientB,
      cookieA: userA.cookie,
      firstParamsA: { organizationId: firstOrgA.id },
      paramsB: { organizationId: orgB.id },
      secondParamsA: { organizationId: secondOrgA.id },
    };
  }
);

layer(TestApp, { timeout: 60_000 })(
  "Provider onboarding & DNS automation",
  (it) => {
    it.effect("inspects SES and SMTP credentials without persisting them", () =>
      Effect.gen(function* inspectProviders() {
        const { client, params } = yield* ownOrganization;
        const sesOutbox = yield* SesOutbox;
        const smtpOutbox = yield* SmtpOutbox;

        yield* sesOutbox.setInspection({
          canListIdentities: true,
          identities: [
            {
              dkimSelectors: ["sel1", "sel2", "sel3"],
              dkimStatus: "SUCCESS",
              identity: "acme.example",
              mailFromDomain: "mail.acme.example",
              mailFromStatus: "SUCCESS",
              type: "DOMAIN",
              verified: true,
            },
          ],
          max24HourSend: 50_000,
          maxSendRate: 50,
          productionAccessEnabled: false,
          provider: "ses",
          sendingEnabled: true,
          sentLast24Hours: 12,
        });

        const sesResult = yield* client.providerConnections.inspect({
          params,
          payload: {
            credentials: {
              accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
              secretAccessKey: Redacted.make(
                "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
              ),
            },
            provider: "ses",
            ses: { authMode: "access-key", region: "eu-west-1" },
          },
        });

        assert.strictEqual(sesResult.provider, "ses");

        if (sesResult.provider === "ses") {
          assert.strictEqual(sesResult.productionAccessEnabled, false);
          assert.strictEqual(sesResult.maxSendRate, 50);
          assert.lengthOf(sesResult.identities, 1);
          assert.deepStrictEqual(sesResult.identities[0]?.dkimSelectors, [
            "sel1",
            "sel2",
            "sel3",
          ]);
        }

        const smtpResult = yield* client.providerConnections.inspect({
          params,
          payload: {
            provider: "smtp",
            smtp: {
              host: "smtp.example.com",
              port: 587,
              security: "starttls",
            },
          },
        });

        assert.deepStrictEqual(smtpResult, { ok: true, provider: "smtp" });

        yield* smtpOutbox.failNextVerify(
          new SendFailed({
            detail: "535 Authentication failed",
            reason: "auth",
          })
        );

        const verifyError = yield* client.providerConnections
          .inspect({
            params,
            payload: {
              provider: "smtp",
              smtp: {
                host: "smtp.example.com",
                port: 587,
                security: "starttls",
              },
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(verifyError._tag, "SendFailed");

        assert.deepStrictEqual(
          yield* client.providerConnections.list({ params }),
          []
        );
      })
    );

    it.effect(
      "confirms an SNS subscription for a guided SES setup session before the connection exists and preserves its reserved ID on save",
      () =>
        Effect.gen(function* guidedSesSetupSession() {
          const { client, params } = yield* ownOrganization;

          const session =
            yield* client.providerConnections.createSesSetupSession({
              params,
              payload: { domain: "stack.example", region: "eu-west-1" },
            });

          assert.strictEqual(session.authMode, "access-key");
          assert.strictEqual(session.snsConfirmedAt, null);
          assert.include(
            session.cloudFormationQuickCreateUrl,
            "eu-west-1.console.aws.amazon.com/cloudformation/home"
          );

          const hashQuery =
            session.cloudFormationQuickCreateUrl.split("?")[2] ?? "";

          const webhookUrl = new URLSearchParams(hashQuery).get(
            "param_WebhookUrl"
          );

          assert.isNotNull(webhookUrl);

          const status = yield* postSignedSns(webhookUrl ?? "", {
            Message:
              "You have chosen to subscribe to the topic arn:aws:sns:eu-west-1:123456789012:mailquilt-feedback.",
            MessageId: nextSnsMessageId(),
            SubscribeURL:
              "https://sns.eu-west-1.amazonaws.com/?Action=ConfirmSubscription&Token=setup-token",
            Timestamp: new Date().toISOString(),
            Token: "setup-token",
            Type: "SubscriptionConfirmation",
          });

          assert.strictEqual(status, 200);

          const polled = yield* client.providerConnections.getSesSetupSession({
            params: { ...params, setupSessionId: session.id },
          });

          assert.isNotNull(polled.snsConfirmedAt);

          const created = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: {
                accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                secretAccessKey: Redacted.make(
                  "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
                ),
              },
              from: { email: "news@stack.example", name: "CloudStack" },
              name: "SES Production",
              provider: "ses",
              ses: { authMode: "access-key", region: "eu-west-1" },
              setupSessionId: session.id,
            },
          });

          assert.strictEqual(created.id, session.providerConnectionId);

          if (created.provider === "ses") {
            assert.strictEqual(
              created.ses.configurationSetName,
              session.configurationSetName
            );
          }

          const afterConsume = yield* client.providerConnections
            .getSesSetupSession({
              params: { ...params, setupSessionId: session.id },
            })
            .pipe(Effect.flip);

          assert.strictEqual(afterConsume._tag, "SesSetupSessionNotFound");

          const edited = yield* client.providerConnections.update({
            params: { ...params, providerConnectionId: created.id },
            payload: {
              from: { email: "hello@acme.example" },
              name: "SES Guided Renamed",
              provider: "ses",
              ses: {
                authMode: "access-key",
                configurationSetName: "custom-feedback",
                region: "eu-west-1",
              },
            },
          });

          assert.strictEqual(edited.name, "SES Guided Renamed");

          const movedRegion = yield* client.providerConnections
            .update({
              params: { ...params, providerConnectionId: created.id },
              payload: {
                from: { email: "hello@acme.example" },
                name: "SES Moved",
                provider: "ses",
                ses: { authMode: "access-key", region: "us-east-1" },
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(movedRegion._tag, "CredentialsRequired");
        })
    );

    it.effect(
      "updates a Sending Domain, detects DNS host, and previews/applies ephemeral Cloudflare DNS records without storing tokens",
      () =>
        Effect.gen(function* cloudflareDnsFlow() {
          const { client, params } = yield* ownOrganization;
          const zone = yield* DnsZone;
          const cfDnsOutbox = yield* CloudflareDnsOutbox;

          yield* client.providerConnections.create({
            params,
            payload: {
              credentials: {
                accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                secretAccessKey: Redacted.make(
                  "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
                ),
              },
              from: { email: "hello@quiltco.example" },
              name: "SES",
              provider: "ses",
              ses: { authMode: "access-key", region: "us-east-1" },
            },
          });

          const domain = yield* client.sendingDomains.create({
            params,
            payload: {
              dkimSelectors: ["old1"],
              domain: "quiltco.example",
            },
          });

          const updated = yield* client.sendingDomains.update({
            params: { ...params, sendingDomainId: domain.id },
            payload: {
              dkimSelectors: ["tok1", "tok2"],
              returnPath: "mail.quiltco.example",
            },
          });

          assert.deepStrictEqual(updated.dkimSelectors, ["tok1", "tok2"]);
          assert.strictEqual(updated.returnPath, "mail.quiltco.example");

          const tooLong = yield* client.sendingDomains
            .update({
              params: { ...params, sendingDomainId: domain.id },
              payload: {
                dkimSelectors: [
                  `${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(60)}`,
                ],
                returnPath: null,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(tooLong._tag, "SendingDomainNameTooLong");

          yield* zone.set("quiltco.example", [
            Dns.makeRecordUnsafe("NS", {
              host: Host.domainNameFromStringUnsafe("ada.ns.cloudflare.com."),
            }),
          ]);

          const checked = yield* client.sendingDomains.check({
            params: { ...params, sendingDomainId: domain.id },
          });

          assert.strictEqual(checked.check?.dnsHost, "cloudflare");
          assert.strictEqual(checked.check?.dnsZoneApex, "quiltco.example");

          const preview = yield* client.sendingDomains.publishCloudflareDns({
            params: { ...params, sendingDomainId: domain.id },
            payload: {
              apiToken: Redacted.make("cf-ephemeral-token"),
              mode: "preview",
            },
          });

          assert.strictEqual(preview.mode, "preview");
          assert.strictEqual(preview.zoneName, "quiltco.example");
          assert.isAbove(preview.actions.length, 0);
          assert.lengthOf(yield* cfDnsOutbox.created, 0);

          yield* zone.set("tok1._domainkey.quiltco.example", [
            txtRecord(`v=DKIM1; p=${VALID_DKIM_KEY}`),
          ]);
          yield* zone.set("tok2._domainkey.quiltco.example", [
            txtRecord(`v=DKIM1; p=${VALID_DKIM_KEY}`),
          ]);
          yield* zone.set("_dmarc.quiltco.example", [
            txtRecord("v=DMARC1; p=quarantine"),
          ]);

          const applied = yield* client.sendingDomains.publishCloudflareDns({
            params: { ...params, sendingDomainId: domain.id },
            payload: {
              apiToken: Redacted.make("cf-ephemeral-token"),
              mode: "apply",
            },
          });

          assert.strictEqual(applied.mode, "apply");

          if (applied.mode === "apply") {
            assert.strictEqual(applied.appliedCount, 5);
            assert.strictEqual(applied.domain.check?.status, "warning");
          }

          const writes = yield* cfDnsOutbox.created;
          assert.lengthOf(writes, 5);

          const events = yield* client.securityEvents.list({
            params,
            query: {},
          });

          assert.isTrue(
            events.events.some(
              (event) => event.kind === "sending_domain_dns_published"
            )
          );
        })
    );

    it.effect(
      "rate-limits provider credential inspection to 20 per 10 minutes per user across Organizations",
      () =>
        Effect.gen(function* providerInspectRateLimit() {
          assert.strictEqual(PROVIDER_INSPECT_LIMIT.max, 20);
          assert.strictEqual(PROVIDER_INSPECT_LIMIT.minutes, 10);

          const {
            clientA,
            clientB,
            cookieA,
            firstParamsA,
            paramsB,
            secondParamsA,
          } = yield* setupTwoOrgsWithSeparateUser;

          const inspectPayload = {
            provider: "smtp" as const,
            smtp: {
              host: "smtp.example.com",
              port: 587,
              security: "starttls" as const,
            },
          };

          const firstOrgInspect = clientA.providerConnections.inspect({
            params: firstParamsA,
            payload: inspectPayload,
          });

          const secondOrgInspect = clientA.providerConnections.inspect({
            params: secondParamsA,
            payload: inspectPayload,
          });

          yield* Effect.replicateEffect(firstOrgInspect, 12);
          yield* Effect.replicateEffect(secondOrgInspect, 8);

          const firstOrgError = yield* firstOrgInspect.pipe(Effect.flip);
          const secondOrgError = yield* secondOrgInspect.pipe(Effect.flip);

          assert.strictEqual(firstOrgError._tag, "RateLimited");
          assert.strictEqual(secondOrgError._tag, "RateLimited");

          if (firstOrgError._tag === "RateLimited") {
            assert.isAbove(firstOrgError.retryAfterSeconds, 0);
            assert.isAtMost(firstOrgError.retryAfterSeconds, 600);
          }

          const rawBlocked = yield* sendWithClock(
            "POST",
            `/api/organizations/${firstParamsA.organizationId}/provider-connections/inspect`,
            {
              body: {
                provider: "smtp",
                smtp: {
                  host: "smtp.example.com",
                  port: 587,
                  security: "starttls",
                },
              },
              cookie: cookieA,
            }
          );

          assertRateLimitedHeaders(rawBlocked, 20, 600);

          const otherUserResult = yield* clientB.providerConnections.inspect({
            params: paramsB,
            payload: inspectPayload,
          });

          assert.strictEqual(otherUserResult.provider, "smtp");

          yield* TestClock.adjust("599 seconds");

          const stillLimited = yield* firstOrgInspect.pipe(Effect.flip);

          assert.strictEqual(stillLimited._tag, "RateLimited");

          if (stillLimited._tag === "RateLimited") {
            assert.strictEqual(stillLimited.retryAfterSeconds, 1);
          }

          yield* TestClock.adjust("1 second");

          const afterWindow = yield* firstOrgInspect;

          assert.strictEqual(afterWindow.provider, "smtp");
        }).pipe(Effect.provide(TestClock.layer()))
    );

    it.effect(
      "rate-limits SES domain identity creation to 10 per 10 minutes per user across Organizations",
      () =>
        Effect.gen(function* sesIdentityCreateRateLimit() {
          assert.strictEqual(SES_IDENTITY_CREATE_LIMIT.max, 10);
          assert.strictEqual(SES_IDENTITY_CREATE_LIMIT.minutes, 10);

          const {
            clientA,
            clientB,
            cookieA,
            firstParamsA,
            paramsB,
            secondParamsA,
          } = yield* setupTwoOrgsWithSeparateUser;

          const sesConnectionPayload = {
            credentials: TEST_SES_CREDENTIALS,
            from: { email: "news@identity-limit.example" },
            name: "SES Identity Limit",
            provider: "ses" as const,
            ses: {
              authMode: "access-key" as const,
              region: "eu-west-1" as const,
            },
          };

          const firstConnection = yield* clientA.providerConnections.create({
            params: firstParamsA,
            payload: sesConnectionPayload,
          });

          const secondConnection = yield* clientA.providerConnections.create({
            params: secondParamsA,
            payload: sesConnectionPayload,
          });

          const otherUserConnection = yield* clientB.providerConnections.create(
            {
              params: paramsB,
              payload: sesConnectionPayload,
            }
          );

          const firstOrgCreate =
            clientA.providerConnections.createSesDomainIdentity({
              params: {
                ...firstParamsA,
                providerConnectionId: firstConnection.id,
              },
              payload: { domain: "first.example" },
            });

          const secondOrgCreate =
            clientA.providerConnections.createSesDomainIdentity({
              params: {
                ...secondParamsA,
                providerConnectionId: secondConnection.id,
              },
              payload: { domain: "second.example" },
            });

          yield* Effect.replicateEffect(firstOrgCreate, 6);
          yield* Effect.replicateEffect(secondOrgCreate, 4);

          const firstOrgError = yield* firstOrgCreate.pipe(Effect.flip);
          const secondOrgError = yield* secondOrgCreate.pipe(Effect.flip);

          assert.strictEqual(firstOrgError._tag, "RateLimited");
          assert.strictEqual(secondOrgError._tag, "RateLimited");

          if (firstOrgError._tag === "RateLimited") {
            assert.isAbove(firstOrgError.retryAfterSeconds, 0);
            assert.isAtMost(firstOrgError.retryAfterSeconds, 600);
          }

          const rawBlocked = yield* sendWithClock(
            "POST",
            `/api/organizations/${firstParamsA.organizationId}/provider-connections/${firstConnection.id}/ses-identities`,
            {
              body: { domain: "blocked.example" },
              cookie: cookieA,
            }
          );

          assertRateLimitedHeaders(rawBlocked, 10, 600);

          const otherUserCreated =
            yield* clientB.providerConnections.createSesDomainIdentity({
              params: {
                ...paramsB,
                providerConnectionId: otherUserConnection.id,
              },
              payload: { domain: "other-user.example" },
            });

          assert.strictEqual(otherUserCreated.domain, "other-user.example");

          yield* TestClock.adjust("599 seconds");

          const stillLimited = yield* firstOrgCreate.pipe(Effect.flip);

          assert.strictEqual(stillLimited._tag, "RateLimited");

          if (stillLimited._tag === "RateLimited") {
            assert.strictEqual(stillLimited.retryAfterSeconds, 1);
          }

          yield* TestClock.adjust("1 second");

          const afterWindow = yield* firstOrgCreate;

          assert.strictEqual(afterWindow.domain, "first.example");
        }).pipe(Effect.provide(TestClock.layer()))
    );

    it.effect(
      "rate-limits guided SES setup sessions to 10 per 10 minutes per user across Organizations",
      () =>
        Effect.gen(function* sesSetupSessionRateLimit() {
          assert.strictEqual(SES_SETUP_SESSION_LIMIT.max, 10);
          assert.strictEqual(SES_SETUP_SESSION_LIMIT.minutes, 10);

          const {
            clientA,
            clientB,
            cookieA,
            firstParamsA,
            paramsB,
            secondParamsA,
          } = yield* setupTwoOrgsWithSeparateUser;

          const firstOrgSession =
            clientA.providerConnections.createSesSetupSession({
              params: firstParamsA,
              payload: { region: "eu-west-1" },
            });

          const secondOrgSession =
            clientA.providerConnections.createSesSetupSession({
              params: secondParamsA,
              payload: { region: "eu-west-1" },
            });

          yield* Effect.replicateEffect(firstOrgSession, 6);
          yield* Effect.replicateEffect(secondOrgSession, 4);

          const firstOrgError = yield* firstOrgSession.pipe(Effect.flip);
          const secondOrgError = yield* secondOrgSession.pipe(Effect.flip);

          assert.strictEqual(firstOrgError._tag, "RateLimited");
          assert.strictEqual(secondOrgError._tag, "RateLimited");

          if (firstOrgError._tag === "RateLimited") {
            assert.isAbove(firstOrgError.retryAfterSeconds, 0);
            assert.isAtMost(firstOrgError.retryAfterSeconds, 600);
          }

          const rawBlocked = yield* sendWithClock(
            "POST",
            `/api/organizations/${firstParamsA.organizationId}/ses-setup-sessions`,
            {
              body: { region: "eu-west-1" },
              cookie: cookieA,
            }
          );

          assertRateLimitedHeaders(rawBlocked, 10, 600);

          const otherUserSession =
            yield* clientB.providerConnections.createSesSetupSession({
              params: paramsB,
              payload: { region: "eu-west-1" },
            });

          assert.strictEqual(otherUserSession.region, "eu-west-1");

          yield* TestClock.adjust("599 seconds");

          const stillLimited = yield* firstOrgSession.pipe(Effect.flip);

          assert.strictEqual(stillLimited._tag, "RateLimited");

          if (stillLimited._tag === "RateLimited") {
            assert.strictEqual(stillLimited.retryAfterSeconds, 1);
          }

          yield* TestClock.adjust("1 second");

          const afterWindow = yield* firstOrgSession;

          assert.strictEqual(afterWindow.region, "eu-west-1");
        }).pipe(Effect.provide(TestClock.layer()))
    );

    it.effect(
      "rate-limits Cloudflare DNS publishing to 10 per 10 minutes per user across Organizations",
      () =>
        Effect.gen(function* cloudflareDnsPushRateLimit() {
          assert.strictEqual(CLOUDFLARE_DNS_PUSH_LIMIT.max, 10);
          assert.strictEqual(CLOUDFLARE_DNS_PUSH_LIMIT.minutes, 10);

          const {
            clientA,
            clientB,
            cookieA,
            firstParamsA,
            paramsB,
            secondParamsA,
          } = yield* setupTwoOrgsWithSeparateUser;

          const firstDomain = yield* clientA.sendingDomains.create({
            params: firstParamsA,
            payload: {
              dkimSelectors: ["sel1"],
              domain: "dns-limit-first.example",
            },
          });

          const secondDomain = yield* clientA.sendingDomains.create({
            params: secondParamsA,
            payload: {
              dkimSelectors: ["sel1"],
              domain: "dns-limit-second.example",
            },
          });

          const otherUserDomain = yield* clientB.sendingDomains.create({
            params: paramsB,
            payload: {
              dkimSelectors: ["sel1"],
              domain: "dns-limit-other.example",
            },
          });

          const dnsPayload = {
            apiToken: Redacted.make("cf-dns-limit-token"),
            mode: "preview" as const,
          };

          const firstOrgPublish = clientA.sendingDomains.publishCloudflareDns({
            params: { ...firstParamsA, sendingDomainId: firstDomain.id },
            payload: dnsPayload,
          });

          const secondOrgPublish = clientA.sendingDomains.publishCloudflareDns({
            params: { ...secondParamsA, sendingDomainId: secondDomain.id },
            payload: dnsPayload,
          });

          yield* Effect.replicateEffect(firstOrgPublish, 6);
          yield* Effect.replicateEffect(secondOrgPublish, 4);

          const firstOrgError = yield* firstOrgPublish.pipe(Effect.flip);
          const secondOrgError = yield* secondOrgPublish.pipe(Effect.flip);

          assert.strictEqual(firstOrgError._tag, "RateLimited");
          assert.strictEqual(secondOrgError._tag, "RateLimited");

          if (firstOrgError._tag === "RateLimited") {
            assert.isAbove(firstOrgError.retryAfterSeconds, 0);
            assert.isAtMost(firstOrgError.retryAfterSeconds, 600);
          }

          const rawBlocked = yield* sendWithClock(
            "POST",
            `/api/organizations/${firstParamsA.organizationId}/sending-domains/${firstDomain.id}/cloudflare-dns`,
            {
              body: {
                apiToken: "cf-dns-limit-token",
                mode: "preview",
              },
              cookie: cookieA,
            }
          );

          assertRateLimitedHeaders(rawBlocked, 10, 600);

          const otherUserResult =
            yield* clientB.sendingDomains.publishCloudflareDns({
              params: { ...paramsB, sendingDomainId: otherUserDomain.id },
              payload: dnsPayload,
            });

          assert.strictEqual(otherUserResult.mode, "preview");

          yield* TestClock.adjust("599 seconds");

          const stillLimited = yield* firstOrgPublish.pipe(Effect.flip);

          assert.strictEqual(stillLimited._tag, "RateLimited");

          if (stillLimited._tag === "RateLimited") {
            assert.strictEqual(stillLimited.retryAfterSeconds, 1);
          }

          yield* TestClock.adjust("1 second");

          const afterWindow = yield* firstOrgPublish;

          assert.strictEqual(afterWindow.mode, "preview");
        }).pipe(Effect.provide(TestClock.layer()))
    );

    it.effect(
      "rejects a non-admin member attempting to create an SES setup session and writes no rows",
      () =>
        Effect.gen(function* setupSessionRoleCheck() {
          const { params } = yield* ownOrganization;
          const member = yield* signedInAccount;
          const memberClient = yield* clientWithCookieAndClock(member.cookie);
          const sql = yield* SqlClient.SqlClient;

          const [memberRow] = yield* sql<{ readonly id: string }>`
            select id from users where email = ${member.email}
          `;

          assert.isDefined(memberRow);

          yield* sql`
            insert into members (id, organization_id, user_id, role)
            values ('mbr_ses_setup_role_check', ${params.organizationId}, ${memberRow.id}, 'member')
          `;

          const error = yield* memberClient.providerConnections
            .createSesSetupSession({
              params,
              payload: { region: "us-east-1" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(error._tag, "InsufficientRole");

          const [countRow] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count
            from provider_setup_sessions
            where organization_id = ${params.organizationId}
          `;

          assert.strictEqual(countRow?.count, 0);
        })
    );
  }
);
