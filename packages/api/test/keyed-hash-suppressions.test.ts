import { assert, layer } from "@effect/vitest";
import { SmtpOutbox } from "@repo/core/testing";
import {
  CampaignHtml,
  CampaignSubject,
  MailAddress,
  ProviderConnectionName,
  SmtpHost,
  SmtpPort,
} from "@repo/domain";
import { Effect, Schema, Stream } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { ownOrganization, uniqueIp } from "./accounts.ts";
import {
  APP_URL,
  AppFetch,
  QueueWorker,
  TestApp,
  TRUSTED_IP_HEADER,
} from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const csvStream = (text: string) =>
  Stream.fromIterable([new TextEncoder().encode(text)]);

layer(TestApp, { timeout: "2 minutes" })(
  "Keyed-hash suppression retention (ADR 0049)",
  (test) => {
    test.effect(
      "erases plaintext emails on GDPR deletion while retaining non-removable keyed-hash suppressions and blocking imports, API upserts, signup forms, campaigns, and automations",
      () =>
        Effect.gen(function* verifyKeyedHashRetention() {
          const { client, params } = yield* ownOrganization;
          const sql = yield* SqlClient.SqlClient;
          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const fetch = yield* AppFetch;

          const domain = "privacy.example";
          const erasedEmail = "erased-optout@example.com";
          const bouncedEmail = "erased-bounce@example.com";
          const complaintEmail = "erased-complaint@example.com";
          const controlEmail = "control@example.com";

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "42 Privacy Way, Berlin" },
          });

          yield* addReadySendingDomain({ client, params }, domain);

          const connection = yield* client.providerConnections.create({
            params,
            payload: {
              from: {
                email: MailAddress.make(`hello@${domain}`),
                name: "Privacy Co",
              },
              name: ProviderConnectionName.make("SMTP"),
              smtp: {
                host: SmtpHost.make("smtp.example.com"),
                port: SmtpPort.make(587),
                security: "none",
              },
            },
          });

          const list = yield* client.lists.create({
            params,
            payload: { name: "Updates" },
          });

          const signupSlug = `privacy-updates-${params.organizationId.slice(-6).toLowerCase()}`;

          yield* client.lists.updateSignupForm({
            params: { ...params, listId: list.id },
            payload: {
              enabled: true,
              slug: signupSlug,
              spamProtection: "none",
            },
          });

          const erasedContact = yield* client.contacts.create({
            params,
            payload: { email: erasedEmail, listIds: [list.id] },
          });

          const bouncedContact = yield* client.contacts.create({
            params,
            payload: { email: bouncedEmail, listIds: [list.id] },
          });

          const complaintContact = yield* client.contacts.create({
            params,
            payload: { email: complaintEmail, listIds: [list.id] },
          });

          const controlContact = yield* client.contacts.create({
            params,
            payload: { email: controlEmail, listIds: [list.id] },
          });

          yield* sql`
            update contacts
            set opted_out_at = now()
            where organization_id = ${params.organizationId}
              and id = ${erasedContact.id}
          `;

          yield* client.suppressions.add({
            params,
            payload: { emails: [bouncedEmail, complaintEmail] },
          });

          yield* sql`
            update suppressions
            set reason = case
              when lower(email) = ${bouncedEmail} then 'hard-bounce'
              when lower(email) = ${complaintEmail} then 'complaint'
              else reason
            end
            where organization_id = ${params.organizationId}
          `;

          const importForSkipped = yield* client.contactImports.upload({
            params,
            payload: csvStream(`email\n${erasedEmail}\n${bouncedEmail}\n`),
            query: { filename: "skipped.csv" },
          });

          yield* sql`
            insert into contact_import_skipped_rows (
              organization_id,
              import_id,
              row_number,
              email,
              reason
            )
            values (
              ${params.organizationId},
              ${importForSkipped.id},
              1,
              ${erasedEmail},
              'Invalid email address.'
            )
          `;

          const seedCampaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: MailAddress.make(`hello@${domain}`) },
              html: CampaignHtml.make("<p>Receipt test</p>"),
              listIds: [list.id],
              providerConnectionId: connection.id,
              subject: CampaignSubject.make("Before erasure"),
            },
          });

          yield* sql`
            insert into campaign_recipients (
              organization_id,
              campaign_id,
              contact_id,
              batch,
              email,
              status
            )
            values (
              ${params.organizationId},
              ${seedCampaign.id},
              ${erasedContact.id},
              0,
              ${erasedEmail},
              'sent'
            )
          `;

          yield* client.contacts.remove({
            params: { ...params, contactId: erasedContact.id },
          });
          yield* client.contacts.remove({
            params: { ...params, contactId: bouncedContact.id },
          });
          yield* client.contacts.remove({
            params: { ...params, contactId: complaintContact.id },
          });

          const rawSuppressions = yield* sql<{
            readonly email: string | null;
            readonly email_hash: string | null;
            readonly id: string;
            readonly reason: string;
          }>`
            select id, email, email_hash, reason
            from suppressions
            where organization_id = ${params.organizationId}
          `;

          assert.strictEqual(rawSuppressions.length, 3);

          for (const row of rawSuppressions) {
            assert.isNull(row.email);
            assert.match(row.email_hash ?? "", /^[0-9a-f]{64}$/u);
          }

          assert.deepStrictEqual(
            rawSuppressions.map((row) => row.reason).toSorted(),
            ["complaint", "hard-bounce", "unsubscribed"]
          );

          const [orgKeyRow] = yield* sql<{
            readonly ciphertext: string | null;
            readonly version: number | null;
          }>`
            select
              suppression_hash_key_ciphertext as ciphertext,
              suppression_hash_key_version as version
            from organizations
            where id = ${params.organizationId}
          `;

          assert.isNotNull(orgKeyRow?.ciphertext);
          assert.isNotNull(orgKeyRow?.version);

          const [recipientAfter] = yield* sql<{
            readonly email: string | null;
          }>`
            select email
            from campaign_recipients
            where organization_id = ${params.organizationId}
              and campaign_id = ${seedCampaign.id}
              and contact_id = ${erasedContact.id}
          `;

          assert.isNull(recipientAfter?.email);

          const [skippedAfter] = yield* sql<{ readonly email: string | null }>`
            select email
            from contact_import_skipped_rows
            where organization_id = ${params.organizationId}
              and import_id = ${importForSkipped.id}
              and row_number = 1
          `;

          assert.isNull(skippedAfter?.email);

          const listResponse = yield* client.suppressions.list({
            params,
            query: {},
          });

          assert.strictEqual(listResponse.suppressions.length, 3);

          for (const item of listResponse.suppressions) {
            assert.isNull(item.email);
            assert.isTrue(item.erased);
            assert.match(
              item.keyedHashPrefix ?? "",
              /^hmac:[0-9a-f]{6}…[0-9a-f]{4}$/u
            );

            const removeError = yield* client.suppressions
              .remove({
                params: { ...params, suppressionId: item.id },
              })
              .pipe(Effect.flip);

            assert.strictEqual(removeError._tag, "SuppressionNotRemovable");
          }

          const exportedCsv = yield* client.suppressions.export({
            params,
            query: {},
          });

          const exportedBytes = yield* Stream.runCollect(exportedCsv.body);

          const exportedText = new TextDecoder().decode(
            Buffer.concat([...exportedBytes])
          );

          assert.isFalse(exportedText.includes(erasedEmail));
          assert.isFalse(exportedText.includes(bouncedEmail));
          assert.isFalse(exportedText.includes(complaintEmail));
          assert.isTrue(exportedText.includes("[erased:hmac:"));

          const reimport = yield* client.contactImports.upload({
            params,
            payload: csvStream(`email\n${erasedEmail}\n`),
            query: { filename: "reimport.csv" },
          });

          yield* client.contactImports.start({
            params: { ...params, importId: reimport.id },
            payload: {
              listIds: [list.id],
              mapping: { emailColumn: 0, fields: {} },
            },
          });

          yield* worker.deliverAll;

          const identified = yield* client.contacts.identify({
            params,
            payload: { email: bouncedEmail, listIds: [list.id] },
          });

          assert.strictEqual(identified.suppression?.reason, "hard-bounce");
          assert.deepStrictEqual(identified.subscriptions, []);

          const signupResponse = yield* Effect.promise(() =>
            fetch(`${APP_URL}/subscribe/${encodeURIComponent(signupSlug)}`, {
              body: new URLSearchParams({ email: complaintEmail }).toString(),
              headers: {
                "content-type": "application/x-www-form-urlencoded",
                [TRUSTED_IP_HEADER]: uniqueIp(),
              },
              method: "POST",
              redirect: "manual",
            })
          );

          assert.isBelow(signupResponse.status, 500);

          const [complaintContactAfterSignup] = yield* sql<{
            readonly id: string;
          }>`
            select id
            from contacts
            where organization_id = ${params.organizationId}
              and lower(email) = ${complaintEmail}
          `;

          assert.isUndefined(complaintContactAfterSignup);

          const campaignAfter = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: MailAddress.make(`hello@${domain}`) },
              html: CampaignHtml.make("<p>After erasure</p>"),
              listIds: [list.id],
              providerConnectionId: connection.id,
              subject: CampaignSubject.make("After erasure"),
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaignAfter.id },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const sentRecipients = (yield* outbox.sent)
            .filter((record) => record.email.subject === "After erasure")
            .map((record) => record.email.to);

          assert.deepStrictEqual(sentRecipients, [controlEmail]);

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_1",
                steps: [
                  {
                    fromEmail: `hello@${domain}`,
                    fromName: "Privacy Co",
                    html: "<p>Welcome</p>",
                    id: "send_1",
                    kind: "send",
                    nextStepId: null,
                    providerConnectionId: connection.id,
                    replyTo: null,
                    subject: "Automation post-erasure",
                    text: "Welcome",
                    trackClicks: false,
                    trackOpens: false,
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "always",
                },
              },
              name: "Post-erasure check",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          const readdedOptOut = yield* client.contacts.get({
            params: { ...params, contactId: identified.id },
          });

          assert.strictEqual(readdedOptOut.suppression?.reason, "hard-bounce");

          const contactsPage1 = yield* client.contacts.list({
            params,
            query: {},
          });

          const readdedOnPage1 = contactsPage1.contacts.find(
            (contact) => contact.id === identified.id
          );

          assert.strictEqual(
            readdedOnPage1?.suppression?.reason,
            "hard-bounce"
          );

          const transactionalBlockedBounce = yield* client.transactional
            .send({
              headers: {},
              params,
              payload: {
                fromEmail: MailAddress.make(`hello@${domain}`),
                html: "<p>Should block</p>",
                providerConnectionId: connection.id,
                subject: "Transactional bounce block",
                to: bouncedEmail,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            transactionalBlockedBounce._tag,
            "RecipientSuppressed"
          );

          const transactionalBlockedComplaint = yield* client.transactional
            .send({
              headers: {},
              params,
              payload: {
                fromEmail: MailAddress.make(`hello@${domain}`),
                html: "<p>Should block</p>",
                providerConnectionId: connection.id,
                subject: "Transactional complaint block",
                to: complaintEmail,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            transactionalBlockedComplaint._tag,
            "RecipientSuppressed"
          );

          yield* client.lists.addContacts({
            params: {
              ...params,
              listId: list.id,
            },
            payload: {
              contactIds: [identified.id],
            },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const automationSent = (yield* outbox.sent).filter(
            (record) => record.email.subject === "Automation post-erasure"
          );

          assert.deepStrictEqual(automationSent, []);
          assert.isDefined(controlContact.id);

          const mcpKey = yield* client.apiKeys.create({
            params,
            payload: {
              name: "MCP Diagnostics Key",
              scopes: [
                "automations:read",
                "contacts:read",
                "suppressions:read",
                "transactional:read",
              ],
            },
          });

          const mcpRpcResponseSchema = Schema.Struct({
            result: Schema.optionalKey(
              Schema.Struct({
                structuredContent: Schema.optionalKey(Schema.JsonObject),
              })
            ),
          });

          const decodeMcpRpc = Schema.decodeUnknownSync(mcpRpcResponseSchema);

          const callMcp = (
            id: number,
            toolName: string,
            args: Schema.JsonObject
          ) =>
            Effect.promise(async () => {
              const response = await fetch(`${APP_URL}/mcp`, {
                body: JSON.stringify({
                  id,
                  jsonrpc: "2.0",
                  method: "tools/call",
                  params: { arguments: args, name: toolName },
                }),
                headers: {
                  authorization: `Bearer ${mcpKey.token}`,
                  "content-type": "application/json",
                },
                method: "POST",
              });

              return {
                json: decodeMcpRpc(await response.json()),
                status: response.status,
              };
            });

          const erasedDiag = yield* callMcp(1, "diagnose_delivery", {
            email: erasedEmail,
          });

          assert.strictEqual(erasedDiag.status, 200);

          const diagStructured = erasedDiag.json.result?.structuredContent;

          assert.deepStrictEqual(diagStructured?.suppression, {
            createdAt: null,
            email: null,
            erased: true,
            id: null,
            reason: "unsubscribed",
          });

          assert.isFalse(/[0-9a-f]{64}/u.test(JSON.stringify(erasedDiag.json)));

          const autoCheck = yield* callMcp(2, "inspect_automation_run", {
            automationId: automation.id,
            contactEmail: erasedEmail,
          });

          assert.strictEqual(autoCheck.status, 200);
          assert.deepStrictEqual(
            autoCheck.json.result?.structuredContent?.contactEligibility,
            {
              email: erasedEmail,
              exists: true,
              optedOut: false,
              snoozed: false,
              snoozedUntil: null,
              suppressed: true,
              suppressionReason: "unsubscribed",
            }
          );

          const complaintCheck = yield* callMcp(3, "inspect_automation_run", {
            automationId: automation.id,
            contactEmail: complaintEmail,
          });

          assert.strictEqual(complaintCheck.status, 200);
          assert.deepStrictEqual(
            complaintCheck.json.result?.structuredContent?.contactEligibility,
            {
              email: complaintEmail,
              exists: false,
              optedOut: false,
              snoozed: false,
              snoozedUntil: null,
              suppressed: true,
              suppressionReason: "complaint",
            }
          );
        })
    );
  }
);
