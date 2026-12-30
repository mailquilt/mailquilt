import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { assert, describe, it } from "@effect/vitest";
import {
  ApiKeys,
  BillingAccounts,
  currentOrganizationId,
  deploymentModeLayer,
  hashApiKeyToken,
  makeInMemoryRateLimiter,
  Organizations,
  ProviderConnections,
  Queue,
  RateLimiter,
  SendingDomains,
  Templates,
  TransactionalMessages,
} from "@repo/core";
import type { NewTransactionalMessageRecord, QueueMessage } from "@repo/core";
import { txtRecord } from "@repo/core/testing";
import {
  ApiKeyIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SendingDomain,
  SendingDomainIdSchema,
  TransactionalMessageAccepted,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import type { OrganizationId, ProviderConnection } from "@repo/domain";
import {
  DateTime,
  Duration,
  Effect,
  Exit,
  Latch,
  Layer,
  Option,
  Scope,
} from "effect";
import { Dns } from "effect/net";

import { makeRateLimiterRedis } from "../rate-limiter-redis.ts";
import type { SmtpRelaySettings } from "./config.ts";
import { startSmtpRelayServer } from "./smtp-relay-server.ts";

const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn00a");

const CONN_A = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn00a"
);

const DOMAIN_A_ID = SendingDomainIdSchema.make(
  "sdm_01h455vb4pex5vsknk084sn00a"
);

const KEY_ORG_A = "mq_aaaa_aaaa_aaaa_1111";

const generateSelfSignedCert = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mailquilt-smtp-sec-tls-"));
  const certPath = path.join(dir, "cert.pem");
  const keyPath = path.join(dir, "key.pem");

  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=DNS:localhost,IP:127.0.0.1",
        "-keyout",
        keyPath,
        "-out",
        certPath,
      ],
      { stdio: "ignore" }
    );

    return {
      cert: readFileSync(certPath, "utf-8"),
      key: readFileSync(keyPath, "utf-8"),
    };
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
};

interface SecurityHarnessOptions {
  readonly failApiKeyLookupWith?: () => Error | null;
  readonly onCreateMessage?: () => Effect.Effect<void>;
  readonly rateLimiter?: typeof RateLimiter.Service;
}

const makeSecurityHarness = (options: SecurityHarnessOptions = {}) =>
  Effect.gen(function* buildSecurityHarness() {
    const validHash = yield* hashApiKeyToken(KEY_ORG_A);
    let apiKeyLookupCount = 0;

    const recordedMessages: {
      readonly id: string;
      readonly organizationId: OrganizationId;
      readonly record: NewTransactionalMessageRecord;
    }[] = [];

    const enqueuedJobs: QueueMessage[] = [];
    let messageSeq = 0;
    const nowUtc = DateTime.makeUnsafe("2026-12-26T12:00:00Z");

    const connA: ProviderConnection = {
      bounceMailbox: null,
      createdAt: nowUtc,
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: null,
      from: { email: "noreply@orga.example", name: "Org A" },
      id: CONN_A,
      name: "Org A SMTP",
      provider: "smtp",
      signsIn: false,
      smtp: { host: "smtp.orga.example", port: 587, security: "starttls" },
      webhookConfigured: false,
    };

    const domainA = new SendingDomain({
      check: null,
      createdAt: nowUtc,
      dkimSelectors: ["mq"],
      domain: "orga.example",
      id: DOMAIN_A_ID,
      returnPath: null,
    });

    const unused = Effect.die(new Error("unused"));

    const apiKeysLayer = Layer.succeed(ApiKeys, {
      create: () => unused,
      findActiveByHash: (tokenHash) =>
        Effect.suspend(() => {
          apiKeyLookupCount += 1;

          const forcedError = options.failApiKeyLookupWith?.() ?? null;

          if (forcedError !== null) {
            return Effect.die(forcedError);
          }

          if (tokenHash !== validHash) {
            return Effect.succeed(Option.none());
          }

          return Effect.succeed(
            Option.some({
              billingReadOnly: false,
              id: ApiKeyIdSchema.make("key_01h455vb4pex5vsknk084sn00a"),
              organizationId: ORG_A,
              scopes: ["transactional:send"] as const,
              suspended: false,
            })
          );
        }),
      list: Effect.succeed([]),
      revoke: () => unused,
      touchLastUsed: () => Effect.void,
    });

    const organizationsLayer = Layer.succeed(Organizations, {
      addressCheckSettings: unused,
      create: () => unused,
      current: unused,
      isSuspended: Effect.succeed(false),
      isVerifiedTrackingDomainAllowed: () => Effect.succeed(false),
      listAll: Effect.succeed([]),
      listFor: () => Effect.succeed([]),
      ownerAlertTargetsForUser: () => Effect.succeed([]),
      ownerEmails: unused,
      remove: unused,
      roleOf: () => Effect.succeed(Option.none()),
      saveTrackingDomainCheck: () => unused,
      sidebarCounts: unused,
      suspend: () => unused,
      trackingDomain: unused,
      unsuspend: () => unused,
      updateAddressCheckSettings: () => unused,
      updateName: () => unused,
      updateOnboardingGoal: () => unused,
      updatePostalAddress: () => unused,
      updateTrackingDomain: () => unused,
    });

    const connectionsLayer = Layer.succeed(ProviderConnections, {
      all: Effect.succeed([]),
      create: () => unused,
      defaultForTransactional: Effect.succeed(Option.some(connA)),
      existsSesConnection: () => Effect.succeed(false),
      get: () => unused,
      makeCampaignDefault: () => unused,
      makeTransactionalDefault: () => unused,
      markSesSnsConfirmed: () => Effect.void,
      remove: () => unused,
      removeSmtpWebhookSecret: () => unused,
      saveSmtpWebhookSecret: () => unused,
      takeSendSlot: () => Effect.succeed(Option.none()),
      takeSendSlots: () => Effect.succeed(Option.none()),
      update: () => unused,
      updateMailgunWebhookConfig: () => unused,
      updatePostmarkWebhookConfig: () => unused,
      updateSendGridWebhookConfig: () => unused,
      withCredentials: () => unused,
      withSmtpWebhookSecret: () => Effect.succeed(Option.none()),
    });

    const sendingDomainsLayer = Layer.succeed(SendingDomains, {
      create: () => unused,
      find: (domain) =>
        Effect.succeed(
          domain.toLowerCase() === "orga.example"
            ? Option.some(domainA)
            : Option.none()
        ),
      get: () => unused,
      list: () => Effect.succeed([]),
      remove: () => unused,
      saveCheck: (_id, check) =>
        Effect.succeed(new SendingDomain({ ...domainA, check })),
      update: () => unused,
    });

    const templatesLayer = Layer.succeed(Templates, {
      create: () => unused,
      get: () => unused,
      getForTransactionalSend: () => unused,
      getVersion: () => unused,
      listVersions: () => unused,
      page: () => unused,
      publish: () => unused,
      remove: () => unused,
      rollback: () => unused,
      update: () => unused,
    });

    const queueLayer = Layer.succeed(Queue, {
      enqueue: (messages) =>
        Effect.sync(() => {
          enqueuedJobs.push(...messages);
        }),
    });

    const transactionalLayer = Layer.succeed(TransactionalMessages, {
      claim: () => Effect.succeed("settled"),
      createAndEnqueue: (record, enqueue) =>
        Effect.gen(function* persistMessage() {
          const orgId = yield* currentOrganizationId;

          messageSeq += 1;

          const id = TransactionalMessageIdSchema.make(
            `trx_01h455vb4pex5vsknk084s${String(messageSeq).padStart(4, "0")}`
          );

          recordedMessages.push({ id, organizationId: orgId, record });

          if (options.onCreateMessage !== undefined) {
            yield* options.onCreateMessage();
          }

          yield* enqueue(id);

          return new TransactionalMessageAccepted({
            id,
            sandbox: record.sandbox === true,
            scheduledFor: record.scheduledFor ?? null,
            status: "queued",
          });
        }),
      findBlockingSuppression: () => Effect.succeed(Option.none()),
      findBlockingSuppressionForAny: () => Effect.succeed(Option.none()),
      findByIdempotencyKey: () => Effect.succeed(Option.none()),
      get: () => unused,
      loadForDelivery: () => Effect.succeed(Option.none()),
      page: () => unused,
      pruneExpiredIdempotencyKeys: () => Effect.succeed(0),
      putBack: () => Effect.void,
      recordFailed: () => Effect.succeed(true),
      recordSent: () => Effect.succeed(true),
    });

    const billingLayer = Layer.succeed(BillingAccounts, {
      applyWebhookEvent: () => unused,
      checkSendVolume: () => Effect.void,
      claimDueReadOnlyReminders: () => Effect.succeed([]),
      createHostedOrganization: () => unused,
      expireTrialsAndGracePeriods: () => unused,
      extendTrial: () => unused,
      forCurrentOrganization: () => Effect.succeed(Option.none()),
      isCurrentOrganizationReadOnly: Effect.succeed(false),
      isOrganizationReadOnly: () => Effect.succeed(false),
      listAll: () => Effect.succeed([]),
      organizationsHealthForCurrentBillingAccount: () =>
        Effect.succeed(Option.none()),
      planStatusForOrganization: () => Effect.succeed(Option.none()),
      purgeExpiredOrganizations: () => Effect.succeed([]),
      recordAcceptedSend: () => Effect.succeed(Option.none()),
      recordAcceptedSends: () => Effect.succeed(Option.none()),
      requestHighVolumeVerification: () => Effect.succeed(false),
      setBeta: () => unused,
      setHighVolumeVerified: () => unused,
      setOrganizationSendQuota: () => Effect.succeed(Option.none()),
      updateSubscriptionPlan: () => unused,
    });

    const dkimPubKey = Buffer.from("A".repeat(40)).toString("base64");

    const txtByHost = new Map<string, readonly Dns.DnsRecord[]>([
      ["_dmarc.orga.example", [txtRecord("v=DMARC1; p=quarantine")]],
      [
        "mq._domainkey.orga.example",
        [txtRecord(`v=DKIM1; k=rsa; p=${dkimPubKey}`)],
      ],
    ]);

    const dnsLayer = Layer.succeed(
      Dns.Dns,
      Dns.make({
        lookup: () => Effect.succeed([]),
        resolve: (name, type) =>
          Effect.succeed(
            type === "TXT" ? (txtByHost.get(name.toLowerCase()) ?? []) : []
          ),
      })
    );

    const limiter = options.rateLimiter ?? makeInMemoryRateLimiter();

    const servicesLayer = Layer.mergeAll(
      apiKeysLayer,
      billingLayer,
      connectionsLayer,
      deploymentModeLayer(false),
      dnsLayer,
      Layer.succeed(RateLimiter, limiter),
      organizationsLayer,
      queueLayer,
      sendingDomainsLayer,
      templatesLayer,
      transactionalLayer
    );

    return {
      enqueuedJobs,
      getApiKeyLookupCount: () => apiKeyLookupCount,
      rateLimiter: limiter,
      recordedMessages,
      servicesLayer,
    };
  });

const defaultRelaySettings = (overrides: Partial<SmtpRelaySettings> = {}) =>
  ({
    host: "127.0.0.1",
    idleTimeoutMs: 10_000,
    maxConnections: 20,
    maxMessageBytes: 1024 * 1024,
    port: 0,
    requireTls: false,
    tls: null,
    ...overrides,
  }) satisfies SmtpRelaySettings;

const rawSmtpExchange = (
  port: number,
  commands: readonly string[],
  host = "127.0.0.1"
) => {
  const { promise, reject, resolve } = Promise.withResolvers<string>();
  const socket = createConnection({ host, port });
  let transcript = "";
  let step = 0;

  socket.on("data", (chunk) => {
    transcript += chunk.toString("utf-8");

    if (step < commands.length) {
      const next = commands[step];
      step += 1;

      if (next !== undefined) {
        socket.write(next);
      }
    }
  });

  socket.on("end", () => {
    resolve(transcript);
  });

  socket.on("close", () => {
    resolve(transcript);
  });

  socket.on("error", (err) => {
    if (transcript.length > 0) {
      resolve(transcript);
    } else {
      reject(err);
    }
  });

  return promise;
};

const authPlainLine = (token: string) =>
  `AUTH PLAIN ${Buffer.from(`\0mailquilt\0${token}`).toString("base64")}\r\n`;

describe("SMTP relay security regressions", () => {
  it.effect(
    "blocks SMTP smuggling via bare LF/CR dot terminators and rejects bare LF/CR in command mode",
    () =>
      Effect.scoped(
        Effect.gen(function* testSmtpSmuggling() {
          const harness = yield* makeSecurityHarness();

          const server = yield* startSmtpRelayServer({
            config: defaultRelaySettings(),
          }).pipe(Effect.provide(harness.servicesLayer));

          const smuggledBody = [
            "From: noreply@orga.example",
            "To: ada@example.com",
            "Subject: Smuggling test",
            "",
            "Body1\n.\nMAIL FROM:<noreply@orga.example>\nRCPT TO:<victim@example.com>\nDATA\nFrom: noreply@orga.example\nTo: victim@example.com\nSubject: Smuggled\n\nPwned\n.\n",
          ].join("\r\n");

          const transcript = yield* Effect.promise(() =>
            rawSmtpExchange(server.port, [
              "EHLO client.test\r\n",
              authPlainLine(KEY_ORG_A),
              "MAIL FROM:<noreply@orga.example>\r\n",
              "RCPT TO:<ada@example.com>\r\n",
              "DATA\r\n",
              `${smuggledBody}\r\n.\r\n`,
              "QUIT\r\n",
            ])
          );

          assert.include(transcript, "250 2.0.0 Queued trx_");
          assert.strictEqual(harness.recordedMessages.length, 1);
          assert.strictEqual(
            harness.recordedMessages[0]?.record.toEmail,
            "ada@example.com"
          );
          assert.include(
            harness.recordedMessages[0]?.record.text ?? "",
            "Body1\n.\nMAIL FROM:<noreply@orga.example>"
          );
          assert.include(
            harness.recordedMessages[0]?.record.text ?? "",
            "Pwned\n.\n"
          );

          const dotVariantsBody = [
            "From: noreply@orga.example",
            "To: ada@example.com",
            "Subject: Dot variants",
            "",
            "AfterCrLf\r\n..Unstuffed\r\n.\nStillBody\n.\r\nStillBody2\n..KeepDoubleDot\r\n",
          ].join("\r\n");

          const variantTranscript = yield* Effect.promise(() =>
            rawSmtpExchange(server.port, [
              "EHLO client.test\r\n",
              authPlainLine(KEY_ORG_A),
              "MAIL FROM:<noreply@orga.example>\r\n",
              "RCPT TO:<ada@example.com>\r\n",
              "DATA\r\n",
              `${dotVariantsBody}.\r\n`,
              "QUIT\r\n",
            ])
          );

          assert.include(variantTranscript, "250 2.0.0 Queued trx_");
          assert.strictEqual(harness.recordedMessages.length, 2);

          const variantText = harness.recordedMessages[1]?.record.text ?? "";

          assert.include(variantText, "AfterCrLf\r\n.Unstuffed\r\n");
          assert.include(
            variantText,
            ".\nStillBody\n.\r\nStillBody2\n..KeepDoubleDot"
          );

          const bareCommandTranscript = yield* Effect.promise(() =>
            rawSmtpExchange(server.port, [
              "NOOP\n",
              "NOOP\rINJECTED\r\n",
              "NOOP\r\n",
              "QUIT\r\n",
            ])
          );

          assert.include(
            bareCommandTranscript,
            "500 5.5.2 Bare LF/CR not allowed"
          );
          assert.include(bareCommandTranscript, "250 2.0.0 Ok");
          assert.include(bareCommandTranscript, "221 2.0.0 Bye");

          const splitTerminatorTranscript = yield* Effect.promise(() => {
            const { promise, reject, resolve } =
              Promise.withResolvers<string>();

            const socket = createConnection({
              host: "127.0.0.1",
              port: server.port,
            });

            let received = "";
            let stage = 0;

            socket.on("data", (chunk) => {
              received += chunk.toString("utf-8");

              if (stage === 0 && received.includes("220 ")) {
                stage = 1;
                socket.write(
                  `EHLO split.test\r\n${authPlainLine(KEY_ORG_A)}MAIL FROM:<noreply@orga.example>\r\nRCPT TO:<ada@example.com>\r\nDATA\r\n`
                );
              } else if (stage === 1 && received.includes("354 ")) {
                stage = 2;
                socket.write(
                  "From: noreply@orga.example\r\nTo: ada@example.com\r\nSubject: Split CRLF\r\n\r\nSplit line\r"
                );
                socket.write("\n.");
                socket.write("\r");
                socket.write("\nQUIT\r\n");
              }
            });

            socket.on("close", () => {
              resolve(received);
            });

            socket.on("error", (err) => {
              if (received.length > 0) {
                resolve(received);
              } else {
                reject(err);
              }
            });

            return promise;
          });

          assert.include(splitTerminatorTranscript, "250 2.0.0 Queued trx_");
          assert.strictEqual(harness.recordedMessages.length, 3);
          assert.strictEqual(
            harness.recordedMessages[2]?.record.text,
            "Split line\r\n"
          );
        })
      )
  );

  it.effect(
    "releases activeConnections promptly on half-open idle timeout and stalled STARTTLS handshake",
    () =>
      Effect.scoped(
        Effect.gen(function* testSocketCleanup() {
          const harness = yield* makeSecurityHarness();
          const tlsMaterial = generateSelfSignedCert();

          const server = yield* startSmtpRelayServer({
            config: defaultRelaySettings({
              idleTimeoutMs: 120,
              maxConnections: 1,
              requireTls: false,
              tls: tlsMaterial,
            }),
            hostname: "localhost",
          }).pipe(Effect.provide(harness.servicesLayer));

          const halfOpenSocket = createConnection({
            allowHalfOpen: true,
            host: "127.0.0.1",
            port: server.port,
          });

          try {
            const halfOpenReceived = yield* Effect.promise(() => {
              const { promise, resolve } = Promise.withResolvers<string>();
              let received = "";

              halfOpenSocket.on("data", (chunk) => {
                received += chunk.toString("utf-8");
              });

              halfOpenSocket.on("end", () => {
                resolve(received);
              });

              halfOpenSocket.on("close", () => {
                resolve(received);
              });

              halfOpenSocket.on("error", () => {
                resolve(received);
              });

              return promise;
            });

            assert.include(halfOpenReceived, "421 4.4.2 Connection timed out");
            assert.strictEqual(server.activeConnections(), 0);
          } finally {
            halfOpenSocket.destroy();
          }

          const tlsStallSocket = createConnection({
            allowHalfOpen: true,
            host: "127.0.0.1",
            port: server.port,
          });

          try {
            const stalledTlsReceived = yield* Effect.promise(() => {
              const { promise, resolve } = Promise.withResolvers<string>();
              let received = "";
              let sentStartTls = false;

              tlsStallSocket.on("data", (chunk) => {
                received += chunk.toString("utf-8");

                if (!sentStartTls && received.includes("220 ")) {
                  sentStartTls = true;
                  tlsStallSocket.write("EHLO stall.test\r\nSTARTTLS\r\n");
                }
              });

              tlsStallSocket.on("end", () => {
                resolve(received);
              });

              tlsStallSocket.on("close", () => {
                resolve(received);
              });

              tlsStallSocket.on("error", () => {
                resolve(received);
              });

              return promise;
            });

            assert.include(stalledTlsReceived, "220 2.0.0 Ready to start TLS");
            assert.strictEqual(server.activeConnections(), 0);
          } finally {
            tlsStallSocket.destroy();
          }

          const abortTlsSocket = createConnection({
            host: "127.0.0.1",
            port: server.port,
          });

          yield* Effect.promise(() => {
            const { promise, resolve } = Promise.withResolvers<undefined>();

            abortTlsSocket.once("data", () => {
              abortTlsSocket.write("EHLO abort.test\r\nSTARTTLS\r\n");
              abortTlsSocket.resetAndDestroy();
            });

            abortTlsSocket.on("close", () => {
              resolve(undefined);
            });

            abortTlsSocket.on("error", () => {
              resolve(undefined);
            });

            return promise;
          });

          const followUp = yield* Effect.promise(() =>
            rawSmtpExchange(server.port, ["NOOP\r\n", "QUIT\r\n"])
          );

          assert.include(followUp, "250 2.0.0 Ok");
          assert.strictEqual(server.activeConnections(), 0);
        })
      )
  );

  it.effect(
    "enforces auth lockout across multiple replicas via shared RateLimiter without penalizing transient DB errors",
    () =>
      Effect.scoped(
        Effect.gen(function* testMultiReplicaLockoutAndDbError() {
          const sharedLimiter = makeInMemoryRateLimiter();
          let shouldFailDb = true;

          const harness1 = yield* makeSecurityHarness({
            failApiKeyLookupWith: () =>
              shouldFailDb ? new Error("database connection reset") : null,
            rateLimiter: sharedLimiter,
          });

          const harness2 = yield* makeSecurityHarness({
            rateLimiter: sharedLimiter,
          });

          const replica1 = yield* startSmtpRelayServer({
            authFailLimit: { max: 2, window: Duration.minutes(5) },
            config: defaultRelaySettings(),
          }).pipe(Effect.provide(harness1.servicesLayer));

          const replica2 = yield* startSmtpRelayServer({
            authFailLimit: { max: 2, window: Duration.minutes(5) },
            config: defaultRelaySettings({ host: "::" }),
          }).pipe(Effect.provide(harness2.servicesLayer));

          const dbErrorTranscript = yield* Effect.promise(() =>
            rawSmtpExchange(replica1.port, [
              "EHLO db.test\r\n",
              authPlainLine(KEY_ORG_A),
              "QUIT\r\n",
            ])
          );

          assert.include(dbErrorTranscript, "451 4.3.0");
          assert.notInclude(dbErrorTranscript, "535");

          shouldFailDb = false;

          const badAuth = authPlainLine("mq_bad_bad_bad_0000");

          const fail1 = yield* Effect.promise(() =>
            rawSmtpExchange(replica1.port, [
              "EHLO brute.test\r\n",
              badAuth,
              "QUIT\r\n",
            ])
          );

          assert.include(fail1, "535 5.7.8");

          const fail2 = yield* Effect.promise(() =>
            rawSmtpExchange(replica1.port, [
              "EHLO brute.test\r\n",
              badAuth,
              "QUIT\r\n",
            ])
          );

          assert.include(fail2, "535 5.7.8");

          const lookupsBeforeReplica2 = harness2.getApiKeyLookupCount();

          const replica2Blocked = yield* Effect.promise(() =>
            rawSmtpExchange(replica2.port, [
              "EHLO brute.test\r\n",
              authPlainLine(KEY_ORG_A),
            ])
          );

          assert.include(replica2Blocked, "421 4.7.0");
          assert.strictEqual(
            harness2.getApiKeyLookupCount(),
            lookupsBeforeReplica2
          );
        })
      )
  );

  it.effect(
    "enforces distributed auth attempt rate limit, rejects nested MAIL FROM with 503, and rejects malformed envelope syntax",
    () =>
      Effect.scoped(
        Effect.gen(function* testAttemptLimitAndEnvelopeSyntax() {
          const harness = yield* makeSecurityHarness();

          const server = yield* startSmtpRelayServer({
            authAttemptLimit: { max: 2, window: Duration.minutes(1) },
            config: defaultRelaySettings(),
          }).pipe(Effect.provide(harness.servicesLayer));

          const syntaxTranscript = yield* Effect.promise(() =>
            rawSmtpExchange(server.port, [
              "EHLO syntax.test\r\n",
              authPlainLine(KEY_ORG_A),
              "MAIL FROM:garbage <noreply@orga.example>\r\n",
              "MAIL FROM:<noreply@orga.example>garbage\r\n",
              "MAIL FROM:<noreply@orga.example>\r\n",
              "MAIL FROM:<other@orga.example>\r\n",
              "RCPT TO:prefix <ada@example.com>\r\n",
              "QUIT\r\n",
            ])
          );

          assert.include(syntaxTranscript, "501 5.1.7 Invalid sender address");
          assert.include(syntaxTranscript, "250 2.1.0 Ok");
          assert.include(
            syntaxTranscript,
            "503 5.5.1 Sender already specified"
          );
          assert.include(
            syntaxTranscript,
            "501 5.1.3 Invalid recipient address"
          );

          const secondAuth = yield* Effect.promise(() =>
            rawSmtpExchange(server.port, [
              "EHLO ok2.test\r\n",
              authPlainLine(KEY_ORG_A),
              "QUIT\r\n",
            ])
          );

          assert.include(secondAuth, "235 2.7.0");

          const thirdAuthBlocked = yield* Effect.promise(() =>
            rawSmtpExchange(server.port, [
              "EHLO capped.test\r\n",
              authPlainLine(KEY_ORG_A),
            ])
          );

          assert.include(
            thirdAuthBlocked,
            "421 4.7.0 Too many authentication attempts"
          );
        })
      )
  );

  it.effect(
    "answers 451 instead of 421 lockout when Redis rate limiter peek fails transiently",
    () =>
      Effect.scoped(
        Effect.gen(function* testRedisPeekFailureReturns451() {
          const failingRedisLimiter = makeRateLimiterRedis({
            eval: () => Promise.reject(new Error("redis connection lost")),
            evalSha: () => Promise.reject(new Error("redis connection lost")),
            openSubscriber: () => Effect.fail(new Error("unused")),
            publish: () => Promise.reject(new Error("unused")),
          });

          const harness = yield* makeSecurityHarness({
            rateLimiter: failingRedisLimiter,
          });

          const server = yield* startSmtpRelayServer({
            config: defaultRelaySettings(),
          }).pipe(Effect.provide(harness.servicesLayer));

          const transcript = yield* Effect.promise(() =>
            rawSmtpExchange(server.port, [
              "EHLO outage.test\r\n",
              authPlainLine(KEY_ORG_A),
              "QUIT\r\n",
            ])
          );

          assert.include(transcript, "451 4.3.0 Temporary local processing");
          assert.notInclude(transcript, "421 4.7.0");
        })
      )
  );

  it.effect(
    "answers 451 instead of 421 lockout when Redis rate limiter consume fails during auth failure tracking",
    () =>
      Effect.scoped(
        Effect.gen(function* testRedisConsumeFailureReturns451() {
          const baseLimiter = makeInMemoryRateLimiter();

          const failingRedisLimiter = makeRateLimiterRedis({
            eval: () => Promise.reject(new Error("redis consume unavailable")),
            evalSha: () =>
              Promise.reject(new Error("redis consume unavailable")),
            openSubscriber: () => Effect.fail(new Error("unused")),
            publish: () => Promise.reject(new Error("unused")),
          });

          const consumeFailingLimiter: typeof RateLimiter.Service = {
            consume: (key, rule) =>
              key.startsWith("smtp-relay-auth-fail:")
                ? failingRedisLimiter.consume(key, rule)
                : baseLimiter.consume(key, rule),
            peek: baseLimiter.peek,
          };

          const harness = yield* makeSecurityHarness({
            rateLimiter: consumeFailingLimiter,
          });

          const server = yield* startSmtpRelayServer({
            config: defaultRelaySettings(),
          }).pipe(Effect.provide(harness.servicesLayer));

          const transcript = yield* Effect.promise(() =>
            rawSmtpExchange(server.port, [
              "EHLO outage.test\r\n",
              authPlainLine("mqk_invalid_token_value"),
              "QUIT\r\n",
            ])
          );

          assert.include(transcript, "451 4.3.0 Temporary local processing");
          assert.notInclude(transcript, "421 4.7.0");
        })
      )
  );

  it.effect(
    "awaits orphaned in-flight DATA after client disconnects early and flushes 250 on open sockets during shutdown",
    () =>
      Effect.gen(function* testShutdownOrphanedDataAndFlush() {
        const enteredFirst = Latch.makeUnsafe(false);
        const enteredSecond = Latch.makeUnsafe(false);
        const releaseAll = Latch.makeUnsafe(false);
        let completed = 0;

        const harness = yield* makeSecurityHarness({
          onCreateMessage: () =>
            Effect.gen(function* gateMessages() {
              const current = completed + 1;

              completed += 1;

              yield* current === 1 ? enteredFirst.open : enteredSecond.open;

              yield* releaseAll.await;
            }),
        });

        const serverScope = yield* Scope.make();

        const server = yield* startSmtpRelayServer({
          config: defaultRelaySettings(),
          shutdownTimeoutMs: 5000,
        }).pipe(
          Effect.provide(harness.servicesLayer),
          Scope.provide(serverScope)
        );

        const openSocket = createConnection({
          host: "127.0.0.1",
          port: server.port,
        });

        const earlyDisconnectSocket = createConnection({
          host: "127.0.0.1",
          port: server.port,
        });

        let openTranscript = "";

        const { promise: openClosed, resolve: resolveOpenClosed } =
          Promise.withResolvers<undefined>();

        const openCommands = [
          "EHLO flush.test\r\n",
          authPlainLine(KEY_ORG_A),
          "MAIL FROM:<noreply@orga.example>\r\n",
          "RCPT TO:<ada@example.com>\r\n",
          "DATA\r\n",
          "Subject: Flush me\r\n\r\nHello\r\n.\r\n",
        ];

        let openStep = 0;

        openSocket.on("data", (chunk) => {
          openTranscript += chunk.toString("utf-8");

          const cmd = openCommands[openStep];

          if (cmd !== undefined) {
            openStep += 1;
            openSocket.write(cmd);
          }
        });

        openSocket.on("close", () => {
          resolveOpenClosed(undefined);
        });

        const earlyCommands = [
          "EHLO early.test\r\n",
          authPlainLine(KEY_ORG_A),
          "MAIL FROM:<noreply@orga.example>\r\n",
          "RCPT TO:<bob@example.com>\r\n",
          "DATA\r\n",
          "Subject: Early drop\r\n\r\nHello\r\n.\r\n",
        ];

        let earlyStep = 0;

        earlyDisconnectSocket.on("data", () => {
          const cmd = earlyCommands[earlyStep];

          if (cmd !== undefined) {
            earlyStep += 1;
            earlyDisconnectSocket.write(cmd);
          }
        });

        yield* enteredFirst.await;
        yield* enteredSecond.await;

        earlyDisconnectSocket.destroy();

        const shutdownDone = { value: false };

        const closePromise = Effect.runPromise(
          Scope.close(serverScope, Exit.void).pipe(
            Effect.andThen(
              Effect.sync(() => {
                shutdownDone.value = true;
              })
            )
          )
        );

        yield* Effect.yieldNow;
        assert.isFalse(shutdownDone.value);

        yield* releaseAll.open;
        yield* Effect.promise(() => closePromise);
        yield* Effect.promise(() => openClosed);

        assert.isTrue(shutdownDone.value);
        assert.strictEqual(harness.recordedMessages.length, 2);
        assert.include(openTranscript, "250 2.0.0 Queued trx_");
      })
  );
});
