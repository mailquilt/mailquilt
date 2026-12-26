import { assert, layer } from "@effect/vitest";
import { QueueInbox, SesOutbox, SystemMailerOutbox } from "@repo/core/testing";
import {
  SendFailed,
  SES_BOUNCE_SIMULATOR_ADDRESS,
  sesHealthAlertEmailSubject,
} from "@repo/domain";
import { sesBounce } from "@repo/providers/testing";
import { DateTime, Duration, Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { ownOrganization, startOwnClock } from "./accounts.ts";
import { QueueWorker, TestApp } from "./harness.ts";
import { notification, postSignedSns, sesSetup } from "./sns-helpers.ts";

layer(TestApp, { timeout: Duration.minutes(2) })(
  "SES EnforcementStatus health polling and bounce-loop simulator preflight",
  (it) => {
    it.effect(
      "polls SES GetAccount health, persists EnforcementStatus and SendingEnabled, alerts Organization owners once per degradation, and degrades gracefully on narrow send-only credentials",
      () =>
        Effect.gen(function* sesHealthPollingLifecycle() {
          yield* startOwnClock;
          const owner = yield* sesSetup;
          const { client, connectionId, params } = owner;
          const sesOutbox = yield* SesOutbox;
          const mailer = yield* SystemMailerOutbox;
          const worker = yield* QueueWorker;

          const expectedSubject = sesHealthAlertEmailSubject(
            "Acme",
            "Amazon SES"
          );

          const listSes = () =>
            Effect.gen(function* fetchSes() {
              const all = yield* client.providerConnections.list({ params });
              const found = all.find((entry) => entry.id === connectionId);

              assert.isDefined(found);
              assert.strictEqual(found?.provider, "ses");

              if (found?.provider !== "ses") {
                throw new Error("Expected SES connection");
              }

              return found;
            });

          const alertEmailsForOrg = () =>
            mailer.sent.pipe(
              Effect.map((messages) =>
                messages.filter((msg) => msg.subject === expectedSubject)
              )
            );

          const runHealthPollTick = () =>
            Effect.gen(function* tick() {
              yield* TestClock.adjust(Duration.hours(2));
              const dispatched = yield* worker.dispatchSesHealthPolls;

              assert.isAtLeast(dispatched, 1);
              yield* worker.deliverAll;
            });

          yield* Effect.ensuring(
            Effect.gen(function* runSteps() {
              const initial = yield* listSes();

              assert.strictEqual(initial.ses.enforcementStatus, "HEALTHY");
              assert.strictEqual(initial.ses.sendingEnabled, true);
              assert.isNotNull(initial.ses.healthCheckedAt);
              assert.strictEqual((yield* alertEmailsForOrg()).length, 0);

              yield* sesOutbox.setAccountHealth(
                Option.some({
                  enforcementStatus: "PROBATION",
                  productionAccessEnabled: true,
                  sendingEnabled: true,
                })
              );

              yield* runHealthPollTick();

              const afterProbation = yield* listSes();

              assert.strictEqual(
                afterProbation.ses.enforcementStatus,
                "PROBATION"
              );
              assert.strictEqual(afterProbation.ses.sendingEnabled, true);

              const probationAlerts = yield* alertEmailsForOrg();

              assert.strictEqual(probationAlerts.length, 1);
              assert.include(
                probationAlerts[0]?.text ?? "",
                "Account on probation"
              );

              yield* runHealthPollTick();
              assert.strictEqual((yield* alertEmailsForOrg()).length, 1);

              yield* sesOutbox.setAccountHealth(
                Option.some({
                  enforcementStatus: "PROBATION",
                  productionAccessEnabled: true,
                  sendingEnabled: false,
                })
              );

              yield* runHealthPollTick();

              const afterProbationDisabled = yield* listSes();

              assert.strictEqual(
                afterProbationDisabled.ses.enforcementStatus,
                "PROBATION"
              );
              assert.strictEqual(
                afterProbationDisabled.ses.sendingEnabled,
                false
              );

              const probationDisabledAlerts = yield* alertEmailsForOrg();

              assert.strictEqual(probationDisabledAlerts.length, 2);
              assert.include(
                probationDisabledAlerts[1]?.text ?? "",
                "Sending disabled on SES account"
              );
              assert.include(
                probationDisabledAlerts[1]?.text ?? "",
                "Sending is currently turned off for this SES account"
              );

              yield* sesOutbox.setAccountHealth(
                Option.some({
                  enforcementStatus: "SHUTDOWN",
                  productionAccessEnabled: true,
                  sendingEnabled: false,
                })
              );

              yield* runHealthPollTick();

              const afterShutdown = yield* listSes();

              assert.strictEqual(
                afterShutdown.ses.enforcementStatus,
                "SHUTDOWN"
              );
              assert.strictEqual(afterShutdown.ses.sendingEnabled, false);
              assert.strictEqual((yield* alertEmailsForOrg()).length, 3);

              yield* sesOutbox.setAccountHealth(
                Option.some({
                  enforcementStatus: "HEALTHY",
                  productionAccessEnabled: true,
                  sendingEnabled: true,
                })
              );

              yield* runHealthPollTick();

              const afterRecovery = yield* listSes();

              assert.strictEqual(
                afterRecovery.ses.enforcementStatus,
                "HEALTHY"
              );
              assert.strictEqual(afterRecovery.ses.sendingEnabled, true);
              assert.strictEqual((yield* alertEmailsForOrg()).length, 3);

              yield* sesOutbox.setAccountHealth(
                Option.some({
                  enforcementStatus: "HEALTHY",
                  productionAccessEnabled: true,
                  sendingEnabled: false,
                })
              );

              yield* runHealthPollTick();

              const afterDisabled = yield* listSes();

              assert.strictEqual(afterDisabled.ses.sendingEnabled, false);
              assert.strictEqual((yield* alertEmailsForOrg()).length, 4);

              const checkedBeforeSendOnly = afterDisabled.ses.healthCheckedAt;

              yield* sesOutbox.setAccountHealth(Option.none());
              yield* runHealthPollTick();

              const afterSendOnly = yield* listSes();

              assert.strictEqual(afterSendOnly.ses.sendingEnabled, false);
              assert.strictEqual(
                afterSendOnly.ses.enforcementStatus,
                "HEALTHY"
              );
              assert.isNotNull(afterSendOnly.ses.healthCheckedAt);
              assert.isNotNull(checkedBeforeSendOnly);

              if (
                afterSendOnly.ses.healthCheckedAt !== null &&
                checkedBeforeSendOnly !== null
              ) {
                assert.isAbove(
                  DateTime.toEpochMillis(afterSendOnly.ses.healthCheckedAt),
                  DateTime.toEpochMillis(checkedBeforeSendOnly)
                );
              }

              assert.strictEqual((yield* alertEmailsForOrg()).length, 4);

              const immediatelyRedue = yield* worker.dispatchSesHealthPolls;

              assert.strictEqual(immediatelyRedue, 0);
            }),
            sesOutbox.setAccountHealth(null)
          );
        }).pipe(Effect.provide(TestClock.layer()))
    );

    it.effect(
      "excludes read_only Billing Account Organizations from listSesDueForHealthPoll and dispatchDueSesHealthPolls",
      () =>
        Effect.gen(function* excludesReadOnlyBillingAccounts() {
          const activeOwner = yield* sesSetup;
          const readOnlyOwner = yield* sesSetup;
          const sql = yield* SqlClient.SqlClient;
          const worker = yield* QueueWorker;
          const inbox = yield* QueueInbox;

          const [billingRow] = yield* sql<{
            readonly billing_account_id: string | null;
          }>`
            select billing_account_id
            from organizations
            where id = ${readOnlyOwner.params.organizationId}
          `;

          if (
            billingRow?.billing_account_id !== null &&
            billingRow?.billing_account_id !== undefined
          ) {
            yield* sql`
              update billing_accounts
              set status = 'read_only',
                  read_only_since = now(),
                  delete_after = now() + interval '30 days'
              where id = ${billingRow.billing_account_id}
            `;
          } else {
            const billingAccountId = `bac_ses_readonly_${Date.now()}`;

            yield* sql`
              insert into billing_accounts (id, status, read_only_since, delete_after)
              values (${billingAccountId}, 'read_only', now(), now() + interval '30 days')
            `;

            yield* sql`
              update organizations
              set billing_account_id = ${billingAccountId}
              where id = ${readOnlyOwner.params.organizationId}
            `;
          }

          yield* sql`
            update provider_connections
            set ses_health_checked_at = null
            where id in (${activeOwner.connectionId}, ${readOnlyOwner.connectionId})
          `;

          yield* inbox.takeAll;

          const dispatched = yield* worker.dispatchSesHealthPolls;
          const enqueued = yield* inbox.takeAll;

          const polledIds = enqueued.flatMap((entry) =>
            entry._tag === "PollSesAccountHealth"
              ? [entry.providerConnectionId]
              : []
          );

          assert.isAtLeast(dispatched, 1);
          assert.include(polledIds, activeOwner.connectionId);
          assert.notInclude(polledIds, readOnlyOwner.connectionId);
        })
    );

    it.effect(
      "runs guided bounce-loop simulator preflight end to end, confirms on SNS bounce without polluting Contacts or Suppressions, and handles send failure and non-SES connections",
      () =>
        Effect.gen(function* bounceLoopPreflightLifecycle() {
          const owner = yield* sesSetup;
          const { client, connectionId, params, url } = owner;
          const sesOutbox = yield* SesOutbox;

          const started =
            yield* client.providerConnections.runSesBouncePreflight({
              params: { ...params, providerConnectionId: connectionId },
            });

          assert.strictEqual(started.connection.provider, "ses");
          assert.isNotNull(started.connection.ses.bouncePreflight);
          assert.strictEqual(
            started.connection.ses.bouncePreflight?.status,
            "pending"
          );
          assert.isNull(started.connection.ses.bouncePreflight?.confirmedAt);

          const sent = yield* sesOutbox.sent;
          const probe = sent.at(-1);

          assert.strictEqual(probe?.email.to, SES_BOUNCE_SIMULATOR_ADDRESS);

          const snsStatus = yield* postSignedSns(
            url,
            notification(sesBounce(started.messageId, "Permanent"))
          );

          assert.strictEqual(snsStatus, 200);

          const connectionsAfter = yield* client.providerConnections.list({
            params,
          });

          const confirmed = connectionsAfter.find(
            (entry) => entry.id === connectionId
          );

          assert.isDefined(confirmed);
          assert.strictEqual(confirmed?.provider, "ses");

          if (confirmed?.provider === "ses") {
            assert.strictEqual(confirmed.ses.bouncePreflight?.status, "passed");
            assert.isNotNull(confirmed.ses.bouncePreflight?.confirmedAt);
            assert.isNotNull(confirmed.ses.snsConfirmedAt);
          }

          const contacts = yield* client.contacts.list({
            params,
            query: { search: SES_BOUNCE_SIMULATOR_ADDRESS },
          });

          assert.strictEqual(contacts.contacts.length, 0);

          const suppressions = yield* client.suppressions.list({
            params,
            query: {},
          });

          assert.isFalse(
            suppressions.suppressions.some(
              (entry) => entry.email === SES_BOUNCE_SIMULATOR_ADDRESS
            )
          );

          yield* sesOutbox.failNextSend(
            new SendFailed({
              detail: "Identity not verified in SES",
              reason: "rejected",
            })
          );

          const failedPreflight = yield* client.providerConnections
            .runSesBouncePreflight({
              params: { ...params, providerConnectionId: connectionId },
            })
            .pipe(Effect.flip);

          assert.strictEqual(failedPreflight._tag, "SendFailed");

          const afterFailure = (yield* client.providerConnections.list({
            params,
          })).find((entry) => entry.id === connectionId);

          if (afterFailure?.provider === "ses") {
            assert.strictEqual(
              afterFailure.ses.bouncePreflight?.status,
              "failed"
            );
            assert.isNull(afterFailure.ses.bouncePreflight?.confirmedAt);
          }

          const smtpOwner = yield* ownOrganization;

          const smtpConn = yield* smtpOwner.client.providerConnections.create({
            params: smtpOwner.params,
            payload: {
              from: { email: "news@smtp-only.example" },
              name: "SMTP Only",
              provider: "smtp",
              smtp: {
                host: "smtp.smtp-only.example",
                port: 587,
                security: "starttls",
              },
            },
          });

          const nonSesError = yield* smtpOwner.client.providerConnections
            .runSesBouncePreflight({
              params: {
                ...smtpOwner.params,
                providerConnectionId: smtpConn.id,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(nonSesError._tag, "ProviderConnectionNotFound");
        })
    );
  }
);
