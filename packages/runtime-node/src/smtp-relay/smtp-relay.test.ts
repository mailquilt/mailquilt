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
  Organizations,
  ProviderConnections,
  Queue,
  RateLimiterMemoryLive,
  SendingDomains,
  Templates,
  TransactionalMessages,
} from "@repo/core";
import type { NewTransactionalMessageRecord, QueueMessage } from "@repo/core";
import { txtRecord } from "@repo/core/testing";
import {
  ApiKeyIdSchema,
  OrganizationIdSchema,
  OrganizationSuspended,
  PlanVolumeLimitReached,
  ProviderConnectionIdSchema,
  SendingDomain,
  SendingDomainIdSchema,
  TransactionalMessageAccepted,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import type {
  ApiKeyScope,
  OrganizationId,
  ProviderConnection,
  TransactionalSuppressionReason,
} from "@repo/domain";
import {
  DateTime,
  Duration,
  Effect,
  Exit,
  Latch,
  Layer,
  Option,
  Schema,
  Scope,
} from "effect";
import { Dns } from "effect/net";
import { createTransport } from "nodemailer";

import type { SmtpRelaySettings } from "./config.ts";
import { startSmtpRelayServer } from "./smtp-relay-server.ts";

const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn00a");
const ORG_B = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn00b");

const CONN_A = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn00a"
);

const CONN_B = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn00b"
);

const DOMAIN_A_ID = SendingDomainIdSchema.make(
  "sdm_01h455vb4pex5vsknk084sn00a"
);

const DOMAIN_B_ID = SendingDomainIdSchema.make(
  "sdm_01h455vb4pex5vsknk084sn00b"
);

const KEY_ORG_A = "mq_aaaa_aaaa_aaaa_1111";
const KEY_ORG_B = "mq_bbbb_bbbb_bbbb_2222";
const KEY_READ_ONLY = "mq_cccc_cccc_cccc_3333";
const KEY_REVOKED = "mq_dddd_dddd_dddd_4444";

const SmtpErrorSchema = Schema.Struct({
  responseCode: Schema.optionalKey(Schema.Number),
});

const decodeSmtpError = Schema.decodeUnknownOption(SmtpErrorSchema);

const expectSmtpFailureCode = async (
  sendPromise: Promise<unknown>,
  expectedCode: number
) => {
  try {
    await sendPromise;
    assert.fail(`Expected SMTP send to fail with ${expectedCode}`);
  } catch (error) {
    const decoded = decodeSmtpError(error);

    assert.isTrue(Option.isSome(decoded));

    if (Option.isSome(decoded)) {
      assert.strictEqual(decoded.value.responseCode, expectedCode);
    }
  }
};

const generateSelfSignedCert = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mailquilt-smtp-relay-tls-"));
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

interface HarnessOptions {
  readonly billingReadOnlyOrgs?: ReadonlySet<OrganizationId>;
  readonly billingVolumeExceededOrgs?: ReadonlySet<OrganizationId>;
  readonly hosted?: boolean;
  readonly onCreateMessage?: () => Effect.Effect<void>;
  readonly suppressedByOrg?: ReadonlyMap<
    OrganizationId,
    ReadonlyMap<string, TransactionalSuppressionReason>
  >;
  readonly suspendedOrgs?: ReadonlySet<OrganizationId>;
}

const makeRelayHarness = (options: HarnessOptions = {}) =>
  Effect.gen(function* buildHarness() {
    const revokedTokens = new Set<string>([KEY_REVOKED]);

    const keyEntries: {
      readonly id: string;
      readonly orgId: OrganizationId;
      readonly scopes: readonly ApiKeyScope[];
      readonly token: string;
    }[] = [
      {
        id: "key_01h455vb4pex5vsknk084sn00a",
        orgId: ORG_A,
        scopes: ["transactional:send", "transactional:read"],
        token: KEY_ORG_A,
      },
      {
        id: "key_01h455vb4pex5vsknk084sn00b",
        orgId: ORG_B,
        scopes: ["transactional:send"],
        token: KEY_ORG_B,
      },
      {
        id: "key_01h455vb4pex5vsknk084sn00c",
        orgId: ORG_A,
        scopes: ["transactional:read"],
        token: KEY_READ_ONLY,
      },
      {
        id: "key_01h455vb4pex5vsknk084sn00d",
        orgId: ORG_A,
        scopes: ["transactional:send"],
        token: KEY_REVOKED,
      },
    ];

    const byHash = new Map<
      string,
      {
        readonly id: typeof ApiKeyIdSchema.Type;
        readonly orgId: OrganizationId;
        readonly scopes: readonly ApiKeyScope[];
        readonly token: string;
      }
    >();

    for (const entry of keyEntries) {
      const digest = yield* hashApiKeyToken(entry.token);

      byHash.set(digest, {
        id: ApiKeyIdSchema.make(entry.id),
        orgId: entry.orgId,
        scopes: entry.scopes,
        token: entry.token,
      });
    }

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

    const connB: ProviderConnection = {
      bounceMailbox: null,
      createdAt: nowUtc,
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: null,
      from: { email: "noreply@orgb.example", name: "Org B" },
      id: CONN_B,
      name: "Org B SMTP",
      provider: "smtp",
      signsIn: false,
      smtp: { host: "smtp.orgb.example", port: 587, security: "starttls" },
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

    const domainB = new SendingDomain({
      check: null,
      createdAt: nowUtc,
      dkimSelectors: ["mq"],
      domain: "orgb.example",
      id: DOMAIN_B_ID,
      returnPath: null,
    });

    const suspendedOrgs = options.suspendedOrgs ?? new Set<OrganizationId>();

    const billingReadOnlyOrgs =
      options.billingReadOnlyOrgs ?? new Set<OrganizationId>();

    const billingVolumeExceededOrgs =
      options.billingVolumeExceededOrgs ?? new Set<OrganizationId>();

    const suppressedByOrg =
      options.suppressedByOrg ??
      new Map<
        OrganizationId,
        ReadonlyMap<string, TransactionalSuppressionReason>
      >();

    const apiKeysLayer = Layer.succeed(ApiKeys, {
      create: () => Effect.die(new Error("unused")),
      findActiveByHash: (tokenHash) =>
        Effect.sync(() => {
          const found = byHash.get(tokenHash);

          if (found === undefined || revokedTokens.has(found.token)) {
            return Option.none();
          }

          return Option.some({
            billingReadOnly: billingReadOnlyOrgs.has(found.orgId),
            id: found.id,
            organizationId: found.orgId,
            scopes: found.scopes,
            suspended: suspendedOrgs.has(found.orgId),
          });
        }),
      list: Effect.succeed([]),
      revoke: () => Effect.die(new Error("unused")),
      touchLastUsed: () => Effect.void,
    });

    const unused = Effect.die(new Error("unused"));

    const organizationsLayer = Layer.succeed(Organizations, {
      addressCheckSettings: unused,
      create: () => unused,
      current: unused,
      isSuspended: Effect.gen(function* checkSuspended() {
        const orgId = yield* currentOrganizationId;

        return suspendedOrgs.has(orgId);
      }),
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
      defaultForTransactional: Effect.gen(function* defaultConn() {
        const orgId = yield* currentOrganizationId;

        if (orgId === ORG_A) {
          return Option.some(connA);
        }

        if (orgId === ORG_B) {
          return Option.some(connB);
        }

        return Option.none();
      }),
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
      create: () => Effect.die(new Error("unused")),
      find: (domain) =>
        Effect.gen(function* findDomain() {
          const orgId = yield* currentOrganizationId;
          const lower = domain.toLowerCase();

          if (orgId === ORG_A && lower === "orga.example") {
            return Option.some(domainA);
          }

          if (orgId === ORG_B && lower === "orgb.example") {
            return Option.some(domainB);
          }

          return Option.none();
        }),
      get: () => Effect.die(new Error("unused")),
      list: () => Effect.succeed([]),
      remove: () => Effect.die(new Error("unused")),
      saveCheck: (id, check) =>
        Effect.succeed(
          new SendingDomain({
            ...(id === DOMAIN_B_ID ? domainB : domainA),
            check,
          })
        ),
      update: () => Effect.die(new Error("unused")),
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

          if (options.onCreateMessage !== undefined) {
            yield* options.onCreateMessage();
          }

          if (suspendedOrgs.has(orgId)) {
            return yield* new OrganizationSuspended();
          }

          messageSeq += 1;

          const id = TransactionalMessageIdSchema.make(
            `trx_01h455vb4pex5vsknk084s${String(messageSeq).padStart(4, "0")}`
          );

          recordedMessages.push({ id, organizationId: orgId, record });
          yield* enqueue(id);

          return new TransactionalMessageAccepted({
            id,
            sandbox: record.sandbox === true,
            scheduledFor: record.scheduledFor ?? null,
            status: "queued",
          });
        }),
      findBlockingSuppression: (email) =>
        Effect.gen(function* checkOneSuppression() {
          const orgId = yield* currentOrganizationId;
          const reason = suppressedByOrg.get(orgId)?.get(email.toLowerCase());

          return Option.fromNullishOr(reason);
        }),
      findBlockingSuppressionForAny: (emails) =>
        Effect.gen(function* checkManySuppressions() {
          const orgId = yield* currentOrganizationId;
          const map = suppressedByOrg.get(orgId);

          if (map === undefined) {
            return Option.none();
          }

          for (const email of emails) {
            const reason = map.get(email.toLowerCase());

            if (reason !== undefined) {
              return Option.some(reason);
            }
          }

          return Option.none();
        }),
      findByIdempotencyKey: () => Effect.succeed(Option.none()),
      get: () => Effect.die(new Error("unused")),
      loadForDelivery: () => Effect.succeed(Option.none()),
      page: () => Effect.die(new Error("unused")),
      pruneExpiredIdempotencyKeys: () => Effect.succeed(0),
      putBack: () => Effect.void,
      recordFailed: () => Effect.succeed(true),
      recordSent: () => Effect.succeed(true),
    });

    const billingLayer = Layer.succeed(BillingAccounts, {
      applyWebhookEvent: () => Effect.die(new Error("unused")),
      checkSendVolume: () =>
        Effect.gen(function* checkVolume() {
          const orgId = yield* currentOrganizationId;

          if (billingVolumeExceededOrgs.has(orgId)) {
            return yield* new PlanVolumeLimitReached({
              allowance: null,
              limit: null,
              plan: "starter",
              scope: "account",
              sentCount: null,
            });
          }
        }),
      claimDueReadOnlyReminders: () => Effect.succeed([]),
      createHostedOrganization: () => Effect.die(new Error("unused")),
      expireTrialsAndGracePeriods: () => Effect.die(new Error("unused")),
      extendTrial: () => Effect.die(new Error("unused")),
      forCurrentOrganization: () => Effect.succeed(Option.none()),
      isCurrentOrganizationReadOnly: Effect.gen(function* isReadOnly() {
        const orgId = yield* currentOrganizationId;

        return billingReadOnlyOrgs.has(orgId);
      }),
      isOrganizationReadOnly: (orgId) =>
        Effect.succeed(billingReadOnlyOrgs.has(orgId)),
      listAll: () => Effect.die(new Error("unused")),
      organizationsHealthForCurrentBillingAccount: () =>
        Effect.succeed(Option.none()),
      planStatusForOrganization: () => Effect.succeed(Option.none()),
      purgeExpiredOrganizations: () => Effect.succeed([]),
      recordAcceptedSend: () => Effect.succeed(Option.none()),
      recordAcceptedSends: () => Effect.succeed(Option.none()),
      requestHighVolumeVerification: () => Effect.succeed(false),
      setBeta: () => Effect.die(new Error("unused")),
      setHighVolumeVerified: () => Effect.die(new Error("unused")),
      setOrganizationSendQuota: () => Effect.succeed(Option.none()),
      updateSubscriptionPlan: () => Effect.die(new Error("unused")),
    });

    const dkimPubKey = Buffer.from("A".repeat(40)).toString("base64");

    const txtByHost = new Map<string, readonly Dns.DnsRecord[]>([
      ["_dmarc.orga.example", [txtRecord("v=DMARC1; p=quarantine")]],
      ["_dmarc.orgb.example", [txtRecord("v=DMARC1; p=quarantine")]],
      [
        "mq._domainkey.orga.example",
        [txtRecord(`v=DKIM1; k=rsa; p=${dkimPubKey}`)],
      ],
      [
        "mq._domainkey.orgb.example",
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

    const servicesLayer = Layer.mergeAll(
      apiKeysLayer,
      billingLayer,
      connectionsLayer,
      deploymentModeLayer(options.hosted === true),
      dnsLayer,
      Layer.fresh(RateLimiterMemoryLive),
      organizationsLayer,
      queueLayer,
      sendingDomainsLayer,
      templatesLayer,
      transactionalLayer
    );

    return {
      enqueuedJobs,
      recordedMessages,
      revokeToken: (token: string) => {
        revokedTokens.add(token);
      },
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

const rawSmtpExchange = (port: number, commands: readonly string[]) => {
  const { promise, reject, resolve } = Promise.withResolvers<string>();
  const socket = createConnection({ host: "127.0.0.1", port });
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

const probeConnectionRefused = (port: number) => {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const probe = createConnection({ host: "127.0.0.1", port });

  probe.on("error", () => {
    resolve(true);
  });

  probe.on("data", (chunk) => {
    probe.destroy();
    resolve(chunk.toString("utf-8").startsWith("421"));
  });

  return promise;
};

describe("SMTP relay server end-to-end with Nodemailer", () => {
  it.effect(
    "accepts AUTH PLAIN, routes text+HTML, cc, bcc, attachment, inline CID, dot-unstuffing, and allowlisted headers into sendTransactionalMessageRequest",
    () =>
      Effect.scoped(
        Effect.gen(function* testAuthPlainFullMessage() {
          const harness = yield* makeRelayHarness();

          const server = yield* startSmtpRelayServer({
            config: defaultRelaySettings(),
            hostname: "smtp.mailquilt.test",
          }).pipe(Effect.provide(harness.servicesLayer));

          const transport = createTransport({
            auth: { pass: KEY_ORG_A, user: "mailquilt" },
            authMethod: "PLAIN",
            host: "127.0.0.1",
            ignoreTLS: true,
            port: server.port,
            secure: false,
          });

          const pngBytes = Buffer.from([
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
          ]);

          const info = yield* Effect.promise(() =>
            transport.sendMail({
              attachments: [
                {
                  cid: "logo@orga.example",
                  content: pngBytes,
                  contentDisposition: "inline",
                  contentType: "image/png",
                  filename: "logo.png",
                },
                {
                  content: Buffer.from("invoice-data", "utf-8"),
                  contentType: "application/pdf",
                  filename: "invoice.pdf",
                },
              ],
              bcc: "audit-bcc@example.com",
              cc: "manager@example.com",
              from: '"Acme Billing" <billing@orga.example>',
              headers: {
                "In-Reply-To": "<thread-1@orga.example>",
                References: "<thread-0@orga.example> <thread-1@orga.example>",
                "X-Arbitrary-Noise": "must-be-dropped",
                "X-Entity-Ref-ID": "inv-2026-42",
              },
              html: '<p>Invoice for {{ customer }} <img src="cid:logo@orga.example" /></p>',
              replyTo: "support@orga.example",
              subject: "Receipt {{ order_id }}",
              text: "Plain receipt for {{ customer }}\r\n.Leading dot preserved",
              to: "ada@example.com",
            })
          );

          transport.close();

          assert.include(info.response, "250 2.0.0 Queued trx_");
          assert.strictEqual(harness.recordedMessages.length, 1);
          assert.strictEqual(harness.enqueuedJobs.length, 1);

          const [saved] = harness.recordedMessages;

          assert.isDefined(saved);

          if (saved === undefined) {
            return;
          }

          assert.strictEqual(saved.organizationId, ORG_A);
          assert.strictEqual(saved.record.fromEmail, "billing@orga.example");
          assert.strictEqual(saved.record.fromName, "Acme Billing");
          assert.strictEqual(saved.record.toEmail, "ada@example.com");
          assert.deepStrictEqual(saved.record.ccEmails, [
            "manager@example.com",
          ]);
          assert.deepStrictEqual(saved.record.bccEmails, [
            "audit-bcc@example.com",
          ]);
          assert.strictEqual(saved.record.replyTo, "support@orga.example");
          assert.strictEqual(saved.record.subject, "Receipt {{ order_id }}");
          assert.include(saved.record.html, "{{ customer }}");
          assert.include(saved.record.text, "Plain receipt for {{ customer }}");
          assert.include(saved.record.text, "\n.Leading dot preserved");
          assert.deepStrictEqual(saved.record.customHeaders, {
            "In-Reply-To": "<thread-1@orga.example>",
            References: "<thread-0@orga.example> <thread-1@orga.example>",
            "X-Entity-Ref-ID": "inv-2026-42",
          });
          assert.strictEqual(saved.record.attachments?.length, 2);
        })
      )
  );

  it.effect(
    "enforces STARTTLS before AUTH when requireTls is true and completes AUTH LOGIN over STARTTLS",
    () =>
      Effect.scoped(
        Effect.gen(function* testStartTlsAndAuthLogin() {
          const harness = yield* makeRelayHarness();
          const tlsMaterial = generateSelfSignedCert();

          const server = yield* startSmtpRelayServer({
            config: defaultRelaySettings({
              requireTls: true,
              tls: tlsMaterial,
            }),
            hostname: "localhost",
          }).pipe(Effect.provide(harness.servicesLayer));

          const preTlsTranscript = yield* Effect.promise(() =>
            rawSmtpExchange(server.port, [
              "EHLO client.test\r\n",
              `AUTH PLAIN ${Buffer.from(`\0mailquilt\0${KEY_ORG_A}`).toString("base64")}\r\n`,
              "QUIT\r\n",
            ])
          );

          assert.include(preTlsTranscript, "250-STARTTLS");
          assert.notInclude(preTlsTranscript, "250-AUTH");
          assert.include(
            preTlsTranscript,
            "530 5.7.0 Must issue a STARTTLS command first"
          );

          const transport = createTransport({
            auth: { pass: KEY_ORG_A, user: "apikey" },
            authMethod: "LOGIN",
            host: "127.0.0.1",
            port: server.port,
            requireTLS: true,
            secure: false,
            tls: {
              ca: tlsMaterial.cert,
              servername: "localhost",
            },
          });

          const info = yield* Effect.promise(() =>
            transport.sendMail({
              from: "noreply@orga.example",
              subject: "Encrypted over STARTTLS",
              text: "Hello over TLS",
              to: "ada@example.com",
            })
          );

          transport.close();

          assert.include(info.response, "250 2.0.0 Queued trx_");
          assert.strictEqual(harness.recordedMessages.length, 1);
        })
      )
  );

  it.effect(
    "rejects invalid, revoked, and under-scoped API keys with 535 including mid-session revocation",
    () =>
      Effect.scoped(
        Effect.gen(function* testAuthFailures() {
          const harness = yield* makeRelayHarness();

          const server = yield* startSmtpRelayServer({
            authFailLimit: { max: 20, window: Duration.minutes(5) },
            config: defaultRelaySettings(),
          }).pipe(Effect.provide(harness.servicesLayer));

          for (const badKey of [
            "mq_wrong_wrong_wrong_9999",
            KEY_REVOKED,
            KEY_READ_ONLY,
          ]) {
            const transport = createTransport({
              auth: { pass: badKey, user: "mailquilt" },
              authMethod: "PLAIN",
              host: "127.0.0.1",
              ignoreTLS: true,
              port: server.port,
              secure: false,
            });

            yield* Effect.promise(() =>
              expectSmtpFailureCode(
                transport.sendMail({
                  from: "noreply@orga.example",
                  subject: "Should fail",
                  text: "Blocked",
                  to: "ada@example.com",
                }),
                535
              )
            );

            transport.close();
          }

          const pooled = createTransport({
            auth: { pass: KEY_ORG_A, user: "mailquilt" },
            authMethod: "PLAIN",
            host: "127.0.0.1",
            ignoreTLS: true,
            pool: true,
            port: server.port,
            secure: false,
          });

          const first = yield* Effect.promise(() =>
            pooled.sendMail({
              from: "noreply@orga.example",
              subject: "Before revoke",
              text: "Ok",
              to: "ada@example.com",
            })
          );

          assert.include(first.response, "250 2.0.0 Queued trx_");
          harness.revokeToken(KEY_ORG_A);

          yield* Effect.promise(() =>
            expectSmtpFailureCode(
              pooled.sendMail({
                from: "noreply@orga.example",
                subject: "After revoke",
                text: "Blocked",
                to: "ada@example.com",
              }),
              535
            )
          );

          pooled.close();
        })
      )
  );

  it.effect(
    "enforces cross-Org domain isolation, Suppressions on to/bcc, Org suspension, and hosted read-only/volume limits",
    () =>
      Effect.scoped(
        Effect.gen(function* testPolicyGuards() {
          const harness = yield* makeRelayHarness({
            billingReadOnlyOrgs: new Set([ORG_B]),
            hosted: true,
            suppressedByOrg: new Map([
              [
                ORG_A,
                new Map<string, TransactionalSuppressionReason>([
                  ["bounced@example.com", "hard-bounce"],
                ]),
              ],
            ]),
          });

          const server = yield* startSmtpRelayServer({
            config: defaultRelaySettings(),
          }).pipe(Effect.provide(harness.servicesLayer));

          const transportA = createTransport({
            auth: { pass: KEY_ORG_A, user: "mailquilt" },
            host: "127.0.0.1",
            ignoreTLS: true,
            port: server.port,
            secure: false,
          });

          yield* Effect.promise(() =>
            expectSmtpFailureCode(
              transportA.sendMail({
                from: "spoof@orgb.example",
                subject: "Cross-org attempt",
                text: "Must fail",
                to: "ada@example.com",
              }),
              550
            )
          );

          yield* Effect.promise(() =>
            expectSmtpFailureCode(
              transportA.sendMail({
                bcc: "bounced@example.com",
                from: "noreply@orga.example",
                subject: "Suppressed BCC",
                text: "Must fail",
                to: "ada@example.com",
              }),
              550
            )
          );

          transportA.close();

          const transportB = createTransport({
            auth: { pass: KEY_ORG_B, user: "mailquilt" },
            host: "127.0.0.1",
            ignoreTLS: true,
            port: server.port,
            secure: false,
          });

          yield* Effect.promise(() =>
            expectSmtpFailureCode(
              transportB.sendMail({
                from: "noreply@orgb.example",
                subject: "Read-only billing org",
                text: "Must fail",
                to: "ada@example.com",
              }),
              550
            )
          );

          transportB.close();

          const suspendedHarness = yield* makeRelayHarness({
            billingVolumeExceededOrgs: new Set([ORG_B]),
            hosted: true,
            suspendedOrgs: new Set([ORG_A]),
          });

          const server2 = yield* startSmtpRelayServer({
            config: defaultRelaySettings(),
          }).pipe(Effect.provide(suspendedHarness.servicesLayer));

          const suspendedTransport = createTransport({
            auth: { pass: KEY_ORG_A, user: "mailquilt" },
            host: "127.0.0.1",
            ignoreTLS: true,
            port: server2.port,
            secure: false,
          });

          yield* Effect.promise(() =>
            expectSmtpFailureCode(
              suspendedTransport.sendMail({
                from: "noreply@orga.example",
                subject: "Suspended org",
                text: "Blocked",
                to: "ada@example.com",
              }),
              550
            )
          );

          suspendedTransport.close();

          const quotaTransport = createTransport({
            auth: { pass: KEY_ORG_B, user: "mailquilt" },
            host: "127.0.0.1",
            ignoreTLS: true,
            port: server2.port,
            secure: false,
          });

          yield* Effect.promise(() =>
            expectSmtpFailureCode(
              quotaTransport.sendMail({
                from: "noreply@orgb.example",
                subject: "Volume exceeded",
                text: "Deferred",
                to: "ada@example.com",
              }),
              451
            )
          );

          quotaTransport.close();
        })
      )
  );

  it.effect(
    "aborts oversized DATA streams mid-stream with 552 without buffering excess bytes and locks out auth brute-force with 421",
    () =>
      Effect.scoped(
        Effect.gen(function* testLimitsAndLockout() {
          const harness = yield* makeRelayHarness();

          const server = yield* startSmtpRelayServer({
            authFailLimit: { max: 2, window: Duration.minutes(5) },
            config: defaultRelaySettings({ maxMessageBytes: 16 * 1024 }),
          }).pipe(Effect.provide(harness.servicesLayer));

          const oversizedPayload = `${"A".repeat(1000)}\r\n`.repeat(30);

          const streamTranscript = yield* Effect.promise(() =>
            rawSmtpExchange(server.port, [
              "EHLO client.test\r\n",
              `AUTH PLAIN ${Buffer.from(`\0mailquilt\0${KEY_ORG_A}`).toString("base64")}\r\n`,
              "MAIL FROM:<noreply@orga.example>\r\n",
              "RCPT TO:<ada@example.com>\r\n",
              "DATA\r\n",
              `From: noreply@orga.example\r\nTo: ada@example.com\r\nSubject: Oversized\r\n\r\n${oversizedPayload}.\r\n`,
            ])
          );

          assert.include(streamTranscript, "552 5.3.4");
          assert.strictEqual(harness.recordedMessages.length, 0);

          const badAuthCmd = `AUTH PLAIN ${Buffer.from("\0mailquilt\0mq_bad_bad_bad_0000").toString("base64")}\r\n`;

          const attempt1 = yield* Effect.promise(() =>
            rawSmtpExchange(server.port, [
              "EHLO brute.test\r\n",
              badAuthCmd,
              "QUIT\r\n",
            ])
          );

          assert.include(attempt1, "535 5.7.8");

          const attempt2 = yield* Effect.promise(() =>
            rawSmtpExchange(server.port, [
              "EHLO brute.test\r\n",
              badAuthCmd,
              "QUIT\r\n",
            ])
          );

          assert.include(attempt2, "535 5.7.8");

          const attempt3 = yield* Effect.promise(() =>
            rawSmtpExchange(server.port, ["EHLO brute.test\r\n", badAuthCmd])
          );

          assert.include(attempt3, "421 4.7.0");

          const attempt4WhileLocked = yield* Effect.promise(() =>
            rawSmtpExchange(server.port, [
              "EHLO brute.test\r\n",
              `AUTH PLAIN ${Buffer.from(`\0mailquilt\0${KEY_ORG_A}`).toString("base64")}\r\n`,
            ])
          );

          assert.include(attempt4WhileLocked, "421 4.7.0");
        })
      )
  );

  it.effect(
    "drains in-flight DATA submissions on graceful shutdown while refusing new connections",
    () =>
      Effect.gen(function* testGracefulShutdown() {
        const entered = Latch.makeUnsafe(false);
        const release = Latch.makeUnsafe(false);

        const harness = yield* makeRelayHarness({
          onCreateMessage: () =>
            Effect.gen(function* gateCreate() {
              yield* entered.open;
              yield* release.await;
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

        const transport = createTransport({
          auth: { pass: KEY_ORG_A, user: "mailquilt" },
          host: "127.0.0.1",
          ignoreTLS: true,
          port: server.port,
          secure: false,
        });

        const sendPromise = transport.sendMail({
          from: "noreply@orga.example",
          subject: "In-flight during shutdown",
          text: "Must finish cleanly",
          to: "ada@example.com",
        });

        yield* entered.await;

        const closePromise = Effect.runPromise(
          Scope.close(serverScope, Exit.void)
        );

        const newConnFailed = yield* Effect.promise(() =>
          probeConnectionRefused(server.port)
        );

        assert.isTrue(newConnFailed);

        yield* release.open;

        const info = yield* Effect.promise(() => sendPromise);

        yield* Effect.promise(() => closePromise);
        transport.close();

        assert.include(info.response, "250 2.0.0 Queued trx_");
        assert.strictEqual(harness.recordedMessages.length, 1);
        assert.strictEqual(server.activeConnections(), 0);
      })
  );
});
