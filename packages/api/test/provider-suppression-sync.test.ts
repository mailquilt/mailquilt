import { assert, layer } from "@effect/vitest";
import { SesOutbox } from "@repo/core/testing";
import { Duration, Effect, Redacted, Stream } from "effect";

import {
  ownOrganization,
  send,
  signUpAndSignIn,
  uniqueEmail,
} from "./accounts.ts";
import {
  newList,
  post,
  sendCampaign,
  unsubscribePath,
} from "./campaign-emails.ts";
import { QueueWorker, TestApp } from "./harness.ts";

const ONE_CLICK = "List-Unsubscribe=One-Click";

const TEST_SES_CREDS = {
  accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
  secretAccessKey: Redacted.make("test-ses-secret-key-1234"),
};

layer(TestApp, { timeout: Duration.minutes(2) })(
  "downstream provider suppression sync API",
  (it) => {
    it.effect(
      "defaults suppressionSync off, persists toggles on supported providers, rejects enabling on SMTP and Lettermint, and keeps cross-Organization isolation",
      () =>
        Effect.gen(function* testSuppressionSyncApi() {
          const ownerAccount = yield* signUpAndSignIn(uniqueEmail());
          const { client, cookie } = ownerAccount;

          const organization = yield* client.organizations.create({
            payload: { name: "Acme" },
          });

          const params = { organizationId: organization.id };
          const owner = { client, params };
          const other = yield* ownOrganization;

          const ses = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: TEST_SES_CREDS,
              from: { email: "news@acme.example", name: "Acme" },
              name: "Primary SES",
              provider: "ses",
              ses: {
                authMode: "access-key",
                region: "us-east-1",
                tenantName: "acme-tenant",
              },
            },
          });

          assert.strictEqual(ses.provider, "ses");

          if (ses.provider === "ses") {
            assert.deepStrictEqual(ses.suppressionSync, {
              enabled: false,
              includeUnsubscribes: false,
              lastError: null,
              lastErrorAt: null,
              retryingCount: 0,
            });
          }

          const updated = yield* client.providerConnections.update({
            params: { ...params, providerConnectionId: ses.id },
            payload: {
              from: { email: "news@acme.example", name: "Acme" },
              name: "Primary SES",
              provider: "ses",
              ses: {
                authMode: "access-key",
                region: "us-east-1",
                tenantName: "acme-tenant",
              },
              suppressionSync: {
                enabled: true,
                includeUnsubscribes: false,
              },
            },
          });

          assert.strictEqual(updated.provider, "ses");

          if (updated.provider === "ses") {
            assert.isTrue(updated.suppressionSync.enabled);
            assert.isFalse(updated.suppressionSync.includeUnsubscribes);
          }

          const smtpRejected = yield* send(
            "POST",
            `/api/organizations/${params.organizationId}/provider-connections`,
            {
              body: {
                from: { email: "news@acme.example", name: "Acme" },
                name: "Backup SMTP",
                provider: "smtp",
                smtp: {
                  host: "smtp.acme.example",
                  port: 587,
                  security: "starttls",
                },
                suppressionSync: {
                  enabled: true,
                },
              },
              headers: { cookie },
            }
          );

          assert.strictEqual(smtpRejected.status, 400);

          const lettermintRejected = yield* send(
            "POST",
            `/api/organizations/${params.organizationId}/provider-connections`,
            {
              body: {
                credentials: { apiToken: "lm_test_token" },
                from: { email: "news@eu.acme.example", name: "Acme" },
                lettermint: { transactionalRoute: "default" },
                name: "Lettermint EU",
                provider: "lettermint",
                suppressionSync: {
                  enabled: true,
                },
              },
              headers: { cookie },
            }
          );

          assert.strictEqual(lettermintRejected.status, 400);

          const foreignUpdate = yield* Effect.exit(
            other.client.providerConnections.update({
              params: {
                organizationId: other.params.organizationId,
                providerConnectionId: ses.id,
              },
              payload: {
                from: { email: "evil@other.example", name: "Other" },
                name: "Hijack",
                provider: "ses",
                ses: {
                  authMode: "access-key",
                  region: "us-east-1",
                },
                suppressionSync: {
                  enabled: false,
                },
              },
            })
          );

          assert.strictEqual(foreignUpdate._tag, "Failure");

          const listed = yield* client.providerConnections.list({ params });
          const fetched = listed.find((item) => item.id === ses.id);
          assert.isDefined(fetched);
          assert.strictEqual(fetched?.provider, "ses");

          if (fetched?.provider === "ses") {
            assert.isTrue(fetched.suppressionSync.enabled);
            assert.isFalse(fetched.suppressionSync.includeUnsubscribes);
          }

          const suppressResult = yield* client.suppressions.add({
            params,
            payload: { emails: ["blocked@example.com"] },
          });

          assert.strictEqual(suppressResult.added, 1);

          const worker = yield* QueueWorker;
          const sesOutbox = yield* SesOutbox;
          const manualDelivered = yield* worker.deliverAll;

          assert.isTrue(
            manualDelivered.some(
              (msg) =>
                msg._tag === "SyncProviderSuppression" &&
                msg.providerConnectionId === ses.id &&
                msg.email === "blocked@example.com" &&
                msg.reason === "manual"
            )
          );

          const opsAfterManual = yield* sesOutbox.suppressionOps;

          assert.isTrue(
            opsAfterManual.some(
              (op) =>
                op.op === "put" &&
                op.emailAddress === "blocked@example.com" &&
                op.reason === "BOUNCE" &&
                op.tenantName === "acme-tenant"
            )
          );

          const list = yield* newList(owner, "Updates");

          const sent = yield* sendCampaign(owner, list.id, [
            "optout-skipped@example.com",
            "optout-synced@example.com",
          ]);

          const optOutPathFor = (emailAddress: string) => {
            const match = sent.find((item) => item.to === emailAddress);

            if (match === undefined) {
              assert.fail(`Expected sent email for ${emailAddress}`);
            }

            return unsubscribePath(match).replace(
              "/unsubscribe?",
              "/unsubscribe/all?"
            );
          };

          const skippedStatus = (yield* post(
            optOutPathFor("optout-skipped@example.com"),
            ONE_CLICK
          )).status;

          assert.strictEqual(skippedStatus, 200);

          const skippedDelivered = yield* worker.deliverAll;

          assert.isFalse(
            skippedDelivered.some(
              (msg) =>
                msg._tag === "SyncProviderSuppression" &&
                msg.email === "optout-skipped@example.com"
            )
          );

          const opsAfterSkipped = yield* sesOutbox.suppressionOps;

          assert.isFalse(
            opsAfterSkipped.some(
              (op) => op.emailAddress === "optout-skipped@example.com"
            )
          );

          yield* client.providerConnections.update({
            params: { ...params, providerConnectionId: ses.id },
            payload: {
              from: { email: "news@acme.example", name: "Acme" },
              name: "Primary SES",
              provider: "ses",
              ses: {
                authMode: "access-key",
                region: "us-east-1",
                tenantName: "acme-tenant",
              },
              suppressionSync: {
                enabled: true,
                includeUnsubscribes: true,
              },
            },
          });

          const syncedStatus = (yield* post(
            optOutPathFor("optout-synced@example.com"),
            ONE_CLICK
          )).status;

          assert.strictEqual(syncedStatus, 200);

          const syncedDelivered = yield* worker.deliverAll;

          assert.isTrue(
            syncedDelivered.some(
              (msg) =>
                msg._tag === "SyncProviderSuppression" &&
                msg.providerConnectionId === ses.id &&
                msg.email === "optout-synced@example.com" &&
                msg.reason === "unsubscribe"
            )
          );

          const opsAfterSynced = yield* sesOutbox.suppressionOps;

          assert.isTrue(
            opsAfterSynced.some(
              (op) =>
                op.op === "put" &&
                op.emailAddress === "optout-synced@example.com" &&
                op.reason === "BOUNCE" &&
                op.tenantName === "acme-tenant"
            )
          );

          const csv = [
            "Email Address,Status",
            "imported-bounce@example.com,cleaned",
            "imported-optout@example.com,unsubscribed",
          ].join("\n");

          const uploaded = yield* client.contactImports.upload({
            params,
            payload: Stream.fromIterable([new TextEncoder().encode(csv)]),
            query: {
              filename: "mailchimp-export.csv",
              sourcePlatform: "mailchimp",
            },
          });

          yield* client.contactImports.start({
            params: { ...params, importId: uploaded.id },
            payload: {
              listIds: [list.id],
              mapping: { emailColumn: 0, fields: {} },
              optOutUnsubscribed: true,
            },
          });

          const importDelivered = yield* worker.deliverAll;

          assert.isTrue(
            importDelivered.some(
              (msg) =>
                msg._tag === "SyncProviderSuppression" &&
                msg.providerConnectionId === ses.id &&
                msg.email === "imported-bounce@example.com" &&
                msg.reason === "hard-bounce"
            )
          );

          assert.isTrue(
            importDelivered.some(
              (msg) =>
                msg._tag === "SyncProviderSuppression" &&
                msg.providerConnectionId === ses.id &&
                msg.email === "imported-optout@example.com" &&
                msg.reason === "unsubscribe"
            )
          );
        })
    );
  }
);
