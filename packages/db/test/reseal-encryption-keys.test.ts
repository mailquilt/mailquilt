import { assert, describe, it, layer } from "@effect/vitest";
import {
  consentManagerSecretContext,
  CredentialCipher,
  credentialCipherLayer,
} from "@repo/core";
import {
  DEFAULT_ADDRESS_VERIFICATION_SETTINGS,
  EMPTY_INCOMING_WEBHOOK_MAPPING,
  OrganizationIdSchema,
} from "@repo/domain";
import { eq } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { Effect, Layer, Redacted } from "effect";
import { Base64, Base64Url } from "effect/encoding";

import { Database, DatabaseLive } from "../src/database.ts";
import {
  resealEncryptionKeys,
  SEALED_COLUMNS_REGISTRY,
} from "../src/helpers/reseal-encryption-keys.ts";
import {
  computeSuppressionEmailHash,
  suppressionHashKeyAad,
} from "../src/helpers/suppression-hash.ts";
import * as schema from "../src/schema.ts";
import { openMigratedDatabase, PostgresLive } from "./postgres.ts";

const KEY_V1 = Base64.encode(new Uint8Array(32).fill(11));
const KEY_V2 = Base64.encode(new Uint8Array(32).fill(22));

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const CONN_ID = "pcn_01h455vb4pex5vsknk084sn02q";
const SETUP_ID = "pss_01h455vb4pex5vsknk084sn02q";
const INT_ID = "int_01h455vb4pex5vsknk084sn02q";
const IWH_ID = "whk_01h455vb4pex5vsknk084sn02q";
const OWH_ID = "owh_01h455vb4pex5vsknk084sn02q";

const openV2 = (
  cipher: CredentialCipher["Service"],
  value: string | null | undefined,
  keyVersion: number | null | undefined,
  aad: string
) =>
  Effect.gen(function* decryptOne() {
    if (value === null || value === undefined || keyVersion !== 2) {
      assert.fail(`Expected v2 ciphertext for ${aad}`);
    }

    const opened = yield* cipher.open({ keyVersion, value }, aad);

    return Redacted.value(opened);
  });

const discoverSchemaKeyVersionColumns = () => {
  const discovered: string[] = [];

  for (const table of Object.values(schema)) {
    const config = getTableConfig(table);

    for (const column of config.columns) {
      if (column.name.endsWith("_key_version")) {
        discovered.push(`${config.name}.${column.name}`);
      }
    }
  }

  return discovered.toSorted();
};

describe("SEALED_COLUMNS_REGISTRY schema completeness", () => {
  it("registers every *_key_version sealed column declared in packages/db/src/schema.ts", () => {
    const discovered = discoverSchemaKeyVersionColumns();

    const registered = Object.values(SEALED_COLUMNS_REGISTRY)
      .map((entry) => `${entry.tableName}.${entry.keyVersionColumn}`)
      .toSorted();

    assert.strictEqual(discovered.length, 11);
    assert.deepStrictEqual(registered, discovered);
  });
});

layer(PostgresLive, { timeout: "2 minutes" })(
  "resealEncryptionKeys in-place rotation across all 11 sealed columns",
  (test) => {
    test.effect(
      "re-seals every registered sealed column from v1 to v2 so v1 can be retired without losing decryption or GDPR suppression hashes",
      () =>
        Effect.gen(function* verifyFullKeyRotation() {
          const { pg } = yield* openMigratedDatabase();
          const database = DatabaseLive.pipe(Layer.provideMerge(pg));
          const cipherV1 = credentialCipherLayer(Redacted.make(`1:${KEY_V1}`));

          const cipherV2WithV1 = credentialCipherLayer(
            Redacted.make(`2:${KEY_V2},1:${KEY_V1}`)
          );

          const cipherV2Only = credentialCipherLayer(
            Redacted.make(`2:${KEY_V2}`)
          );

          const rawSuppressionKeyBytes = new Uint8Array(32).fill(55);

          const rawSuppressionKeyEncoded = Base64Url.encode(
            rawSuppressionKeyBytes
          );

          const expectedErasedDigest = computeSuppressionEmailHash(
            rawSuppressionKeyBytes,
            "erased@acme.example"
          );

          const plaintexts = {
            aiApiKey: JSON.stringify({ apiKey: "test-ai-key-value" }),
            consentManagerSecret: "cmsec_test_secret_value_0001",
            incomingWebhookSecret: "whsec_incoming_test_value",
            integrationCreds: JSON.stringify({ apiKey: "test-zb-key" }),
            outboundWebhookSecret: "whsec_outbound_test_value",
            providerConnCreds: JSON.stringify({
              password: "test-smtp-password",
              username: "mailer",
            }),
            providerSmtpWebhookSecret: "smtp_whsec_test_value",
            setupSessionExternalId: "mq_ext_test_external_id",
            smtpBounceCreds: JSON.stringify({
              password: "test-imap-password",
              username: "bounces@acme.example",
            }),
            suppressionHashKey: rawSuppressionKeyEncoded,
            systemMailerCreds: JSON.stringify({
              password: "test-system-mailer-password",
              username: "system",
            }),
          } as const;

          yield* Effect.gen(function* seedAllV1Rows() {
            const db = yield* Database;
            const cipher = yield* CredentialCipher;

            const seal = (plain: string, aad: string) =>
              cipher.seal(Redacted.make(plain), aad);

            const sealedSystemMailer = yield* seal(
              plaintexts.systemMailerCreds,
              "instance:system_mailer"
            );

            const sealedCm = yield* seal(
              plaintexts.consentManagerSecret,
              consentManagerSecretContext(ORG_ID)
            );

            const sealedSuppressionKey = yield* seal(
              plaintexts.suppressionHashKey,
              suppressionHashKeyAad(ORG_ID)
            );

            const sealedConn = yield* seal(
              plaintexts.providerConnCreds,
              `provider_connections:${ORG_ID}:${CONN_ID}`
            );

            const sealedSmtpWebhook = yield* seal(
              plaintexts.providerSmtpWebhookSecret,
              `provider_connections_smtp_webhook:${ORG_ID}:${CONN_ID}`
            );

            const sealedSetupExt = yield* seal(
              plaintexts.setupSessionExternalId,
              `provider_setup_sessions:${ORG_ID}:${SETUP_ID}`
            );

            const sealedBounce = yield* seal(
              plaintexts.smtpBounceCreds,
              `smtp_bounce_mailboxes:${ORG_ID}:${CONN_ID}`
            );

            const sealedIntegration = yield* seal(
              plaintexts.integrationCreds,
              `integrations:${ORG_ID}:${INT_ID}`
            );

            const sealedIncoming = yield* seal(
              plaintexts.incomingWebhookSecret,
              `incoming_webhooks:${ORG_ID}:${IWH_ID}`
            );

            const sealedOutbound = yield* seal(
              plaintexts.outboundWebhookSecret,
              `outbound_webhooks:${ORG_ID}:${OWH_ID}`
            );

            const sealedAi = yield* seal(
              plaintexts.aiApiKey,
              `organization_ai_integrations:${ORG_ID}`
            );

            yield* db
              .insert(schema.instance)
              .values({
                id: true,
                systemMailerCredentials: sealedSystemMailer.value,
                systemMailerCredentialsKeyVersion:
                  sealedSystemMailer.keyVersion,
                systemMailerFromEmail: "system@acme.example",
                systemMailerProvider: "smtp",
                systemMailerSettings: {
                  host: "smtp.acme.example",
                  port: 587,
                  security: "starttls",
                },
              })
              .onConflictDoUpdate({
                set: {
                  systemMailerCredentials: sealedSystemMailer.value,
                  systemMailerCredentialsKeyVersion:
                    sealedSystemMailer.keyVersion,
                  systemMailerFromEmail: "system@acme.example",
                  systemMailerProvider: "smtp",
                  systemMailerSettings: {
                    host: "smtp.acme.example",
                    port: 587,
                    security: "starttls",
                  },
                },
                target: schema.instance.id,
              })
              .pipe(Effect.orDie);

            yield* db
              .insert(schema.organizations)
              .values({
                consentManagerSecretCiphertext: JSON.stringify(sealedCm),
                consentManagerSecretKeyVersion: sealedCm.keyVersion,
                consentManagerSecretPrefix: "cmsec_test",
                id: ORG_ID,
                name: "Key Rotation Org",
                suppressionHashKeyCiphertext: sealedSuppressionKey.value,
                suppressionHashKeyVersion: sealedSuppressionKey.keyVersion,
              })
              .pipe(Effect.orDie);

            yield* db
              .insert(schema.providerConnections)
              .values({
                credentials: sealedConn.value,
                credentialsKeyVersion: sealedConn.keyVersion,
                fromEmail: "news@acme.example",
                id: CONN_ID,
                name: "Primary SMTP",
                organizationId: ORG_ID,
                provider: "smtp",
                settings: {
                  host: "smtp.acme.example",
                  port: 587,
                  security: "starttls",
                },
                smtpWebhookSecret: sealedSmtpWebhook.value,
                smtpWebhookSecretKeyVersion: sealedSmtpWebhook.keyVersion,
              })
              .pipe(Effect.orDie);

            yield* db
              .insert(schema.providerSetupSessions)
              .values({
                authMode: "iam-role",
                configurationSetName: "mq-events",
                expiresAt: new Date(Date.now() + 3_600_000),
                externalIdKeyVersion: sealedSetupExt.keyVersion,
                externalIdSealed: sealedSetupExt.value,
                id: SETUP_ID,
                organizationId: ORG_ID,
                provider: "ses",
                providerConnectionId: "pcn_01h455vb4pex5vsknk084sn02r",
                region: "us-east-1",
              })
              .pipe(Effect.orDie);

            yield* db
              .insert(schema.smtpBounceMailboxes)
              .values({
                credentials: sealedBounce.value,
                credentialsKeyVersion: sealedBounce.keyVersion,
                host: "imap.acme.example",
                organizationId: ORG_ID,
                port: 993,
                providerConnectionId: CONN_ID,
                security: "tls",
              })
              .pipe(Effect.orDie);

            yield* db
              .insert(schema.integrations)
              .values({
                credentialsKeyVersion: sealedIntegration.keyVersion,
                credentialsSealed: sealedIntegration.value,
                id: INT_ID,
                kind: "address-verification",
                organizationId: ORG_ID,
                settings: DEFAULT_ADDRESS_VERIFICATION_SETTINGS,
                vendor: "zerobounce",
              })
              .pipe(Effect.orDie);

            yield* db
              .insert(schema.incomingWebhooks)
              .values({
                authMode: "shared-secret",
                id: IWH_ID,
                mapping: EMPTY_INCOMING_WEBHOOK_MAPPING,
                name: "Signup Hook",
                organizationId: ORG_ID,
                secretKeyVersion: sealedIncoming.keyVersion,
                secretSealed: sealedIncoming.value,
              })
              .pipe(Effect.orDie);

            yield* db
              .insert(schema.outboundWebhooks)
              .values({
                events: ["contact.opted_out"],
                id: OWH_ID,
                organizationId: ORG_ID,
                secretKeyVersion: sealedOutbound.keyVersion,
                secretSealed: sealedOutbound.value,
                url: "https://hooks.acme.example/events",
              })
              .pipe(Effect.orDie);

            yield* db
              .insert(schema.organizationAiIntegrations)
              .values({
                credentialsKeyVersion: sealedAi.keyVersion,
                encryptedApiKey: sealedAi.value,
                keyHint: "sk-...test",
                model: "gpt-4o-mini",
                organizationId: ORG_ID,
                provider: "openai",
              })
              .pipe(Effect.orDie);
          }).pipe(Effect.provide(Layer.mergeAll(database, cipherV1)));

          const firstPass = yield* resealEncryptionKeys({ batchSize: 1 }).pipe(
            Effect.provide(Layer.mergeAll(database, cipherV2WithV1))
          );

          assert.strictEqual(firstPass.newestKeyVersion, 2);
          assert.strictEqual(firstPass.resealed, 11);
          assert.strictEqual(firstPass.unreadable, 0);

          const secondPass = yield* resealEncryptionKeys().pipe(
            Effect.provide(Layer.mergeAll(database, cipherV2WithV1))
          );

          assert.strictEqual(secondPass.resealed, 0);
          assert.strictEqual(secondPass.unreadable, 0);

          const verifyInstanceAndOrg = Effect.gen(function* checkCoreTables() {
            const db = yield* Database;
            const cipher = yield* CredentialCipher;

            const [inst] = yield* db
              .select()
              .from(schema.instance)
              .where(eq(schema.instance.id, true))
              .pipe(Effect.orDie);

            assert.strictEqual(
              yield* openV2(
                cipher,
                inst?.systemMailerCredentials,
                inst?.systemMailerCredentialsKeyVersion,
                "instance:system_mailer"
              ),
              plaintexts.systemMailerCreds
            );

            const [org] = yield* db
              .select()
              .from(schema.organizations)
              .where(eq(schema.organizations.id, ORG_ID))
              .pipe(Effect.orDie);

            assert.isFalse(
              org?.consentManagerSecretCiphertext?.trimStart().startsWith("{")
            );
            assert.strictEqual(
              yield* openV2(
                cipher,
                org?.consentManagerSecretCiphertext,
                org?.consentManagerSecretKeyVersion,
                consentManagerSecretContext(ORG_ID)
              ),
              plaintexts.consentManagerSecret
            );

            const reopenedSuppressionKey = yield* openV2(
              cipher,
              org?.suppressionHashKeyCiphertext,
              org?.suppressionHashKeyVersion,
              suppressionHashKeyAad(ORG_ID)
            );

            assert.strictEqual(
              reopenedSuppressionKey,
              plaintexts.suppressionHashKey
            );

            const decodedKey = Base64Url.decode(reopenedSuppressionKey);

            assert.strictEqual(decodedKey._tag, "Success");

            if (decodedKey._tag === "Success") {
              assert.strictEqual(
                computeSuppressionEmailHash(
                  decodedKey.success,
                  "erased@acme.example"
                ),
                expectedErasedDigest
              );
            }
          });

          const verifyProviderTables = Effect.gen(
            function* checkProviderTables() {
              const db = yield* Database;
              const cipher = yield* CredentialCipher;

              const [conn] = yield* db
                .select()
                .from(schema.providerConnections)
                .where(eq(schema.providerConnections.id, CONN_ID))
                .pipe(Effect.orDie);

              assert.strictEqual(
                yield* openV2(
                  cipher,
                  conn?.credentials,
                  conn?.credentialsKeyVersion,
                  `provider_connections:${ORG_ID}:${CONN_ID}`
                ),
                plaintexts.providerConnCreds
              );
              assert.strictEqual(
                yield* openV2(
                  cipher,
                  conn?.smtpWebhookSecret,
                  conn?.smtpWebhookSecretKeyVersion,
                  `provider_connections_smtp_webhook:${ORG_ID}:${CONN_ID}`
                ),
                plaintexts.providerSmtpWebhookSecret
              );

              const [setup] = yield* db
                .select()
                .from(schema.providerSetupSessions)
                .where(eq(schema.providerSetupSessions.id, SETUP_ID))
                .pipe(Effect.orDie);

              assert.strictEqual(
                yield* openV2(
                  cipher,
                  setup?.externalIdSealed,
                  setup?.externalIdKeyVersion,
                  `provider_setup_sessions:${ORG_ID}:${SETUP_ID}`
                ),
                plaintexts.setupSessionExternalId
              );

              const [mailbox] = yield* db
                .select()
                .from(schema.smtpBounceMailboxes)
                .where(
                  eq(schema.smtpBounceMailboxes.providerConnectionId, CONN_ID)
                )
                .pipe(Effect.orDie);

              assert.strictEqual(
                yield* openV2(
                  cipher,
                  mailbox?.credentials,
                  mailbox?.credentialsKeyVersion,
                  `smtp_bounce_mailboxes:${ORG_ID}:${CONN_ID}`
                ),
                plaintexts.smtpBounceCreds
              );
            }
          );

          const verifyIntegrationAndWebhookTables = Effect.gen(
            function* checkIntegrationsAndHooks() {
              const db = yield* Database;
              const cipher = yield* CredentialCipher;

              const [integration] = yield* db
                .select()
                .from(schema.integrations)
                .where(eq(schema.integrations.id, INT_ID))
                .pipe(Effect.orDie);

              assert.strictEqual(
                yield* openV2(
                  cipher,
                  integration?.credentialsSealed,
                  integration?.credentialsKeyVersion,
                  `integrations:${ORG_ID}:${INT_ID}`
                ),
                plaintexts.integrationCreds
              );

              const [inHook] = yield* db
                .select()
                .from(schema.incomingWebhooks)
                .where(eq(schema.incomingWebhooks.id, IWH_ID))
                .pipe(Effect.orDie);

              assert.strictEqual(
                yield* openV2(
                  cipher,
                  inHook?.secretSealed,
                  inHook?.secretKeyVersion,
                  `incoming_webhooks:${ORG_ID}:${IWH_ID}`
                ),
                plaintexts.incomingWebhookSecret
              );

              const [outHook] = yield* db
                .select()
                .from(schema.outboundWebhooks)
                .where(eq(schema.outboundWebhooks.id, OWH_ID))
                .pipe(Effect.orDie);

              assert.strictEqual(
                yield* openV2(
                  cipher,
                  outHook?.secretSealed,
                  outHook?.secretKeyVersion,
                  `outbound_webhooks:${ORG_ID}:${OWH_ID}`
                ),
                plaintexts.outboundWebhookSecret
              );

              const [ai] = yield* db
                .select()
                .from(schema.organizationAiIntegrations)
                .where(
                  eq(schema.organizationAiIntegrations.organizationId, ORG_ID)
                )
                .pipe(Effect.orDie);

              assert.strictEqual(
                yield* openV2(
                  cipher,
                  ai?.encryptedApiKey,
                  ai?.credentialsKeyVersion,
                  `organization_ai_integrations:${ORG_ID}`
                ),
                plaintexts.aiApiKey
              );
            }
          );

          yield* verifyInstanceAndOrg.pipe(
            Effect.andThen(verifyProviderTables),
            Effect.andThen(verifyIntegrationAndWebhookTables),
            Effect.provide(Layer.mergeAll(database, cipherV2Only))
          );
        })
    );
  }
);
