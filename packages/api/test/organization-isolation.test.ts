import { generateKeyPairSync } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import {
  signClickToken,
  SignedTokens,
  signedTokensLayer,
  signOpenToken,
} from "@repo/core";
import { SmtpOutbox, SystemMailerOutbox } from "@repo/core/testing";
import { AutomationRunIdSchema, OrganizationIdSchema } from "@repo/domain";
import { sesBounce } from "@repo/providers/testing";
import { Context, Effect, Layer, Redacted } from "effect";
import { SqlClient } from "effect/sql";

import { API_CSP } from "../src/security-headers.ts";
import { signedInClient } from "./accounts.ts";
import { assertPublicPageHeaders } from "./campaign-emails.ts";
import {
  seedEndpointMatrixTarget,
  tenantEndpointMatrixEntries,
  tenantEndpointsInContract,
} from "./endpoint-matrix.ts";
import type { EndpointMatrixTarget } from "./endpoint-matrix.ts";
import { APP_URL, AppFetch, TEST_ENCRYPTION_KEYS, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";
import { notification, postSignedSns, SES_ACCOUNT } from "./sns-helpers.ts";

type Client = Effect.Success<typeof signedInClient>;

const intruderCampaign = {
  from: { email: "intruder@example.com" },
  html: "<p>Hello</p>",
  subject: "Intruder",
} as const;

const intruderSchedule = {
  localDateTime: "2099-12-01T09:00",
  timeZone: "Europe/London",
} as const;

const intruderConnection = {
  credentials: {
    password: Redacted.make("password"),
    username: Redacted.make("intruder"),
  },
  from: { email: "intruder@example.com" },
  name: "Intruder",
  smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
} as const;

const NO_SUCH_ORGANIZATION = OrganizationIdSchema.make(
  "org_00000000000000000000000000"
);

const ownedData = (owner: Client) => seedEndpointMatrixTarget(owner);

const unsubscribeToken = (ids: readonly string[]) =>
  Effect.gen(function* signUnsubscribeToken() {
    const tokens = yield* SignedTokens;

    return yield* tokens.sign("unsubscribe", ids.join("."));
  }).pipe(Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS)));

const unsubscribeRequests = (token: string) =>
  Effect.gen(function* everyUnsubscribeRequest() {
    const fetch = yield* AppFetch;
    const query = `?token=${encodeURIComponent(token)}`;

    const oneClick = {
      body: "List-Unsubscribe=One-Click",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      method: "POST",
      redirect: "manual",
    } as const;

    const getResponse = yield* Effect.promise(() =>
      fetch(`${APP_URL}/unsubscribe${query}`)
    );

    const postResponse = yield* Effect.promise(() =>
      fetch(`${APP_URL}/unsubscribe${query}`, oneClick)
    );

    const stopAllResponse = yield* Effect.promise(() =>
      fetch(`${APP_URL}/unsubscribe/all${query}`, oneClick)
    );

    const responses = [getResponse, postResponse, stopAllResponse];

    for (const response of responses) {
      assertPublicPageHeaders(response.headers);
    }

    return {
      page: (yield* Effect.promise(() => getResponse.text())).replaceAll(
        "<wbr/>",
        ""
      ),
      statuses: responses.map((response) => response.status),
    };
  });

const preferencesToken = (ids: readonly string[]) =>
  Effect.gen(function* signPreferencesToken() {
    const tokens = yield* SignedTokens;

    return yield* tokens.sign("preferences", ids.join("."));
  }).pipe(Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS)));

const preferencesRequests = (token: string, listId: string) =>
  Effect.gen(function* everyPreferencesRequest() {
    const fetch = yield* AppFetch;
    const query = `?token=${encodeURIComponent(token)}`;

    const form = {
      body: `list=${encodeURIComponent(listId)}`,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      method: "POST",
      redirect: "manual",
    } as const;

    const getResponse = yield* Effect.promise(() =>
      fetch(`${APP_URL}/preferences${query}`)
    );

    const unsubResponse = yield* Effect.promise(() =>
      fetch(`${APP_URL}/preferences/unsubscribe${query}`, form)
    );

    const subResponse = yield* Effect.promise(() =>
      fetch(`${APP_URL}/preferences/subscribe${query}`, form)
    );

    const stopAllResponse = yield* Effect.promise(() =>
      fetch(`${APP_URL}/preferences/all${query}`, form)
    );

    const responses = [
      getResponse,
      unsubResponse,
      subResponse,
      stopAllResponse,
    ];

    for (const response of responses) {
      assertPublicPageHeaders(response.headers);
    }

    return {
      page: (yield* Effect.promise(() => getResponse.text())).replaceAll(
        "<wbr/>",
        ""
      ),
      statuses: responses.map((response) => response.status),
    };
  });

const confirmationToken = (ids: readonly string[]) =>
  Effect.gen(function* signConfirmationToken() {
    const tokens = yield* SignedTokens;

    return yield* tokens.sign("confirmation", ids.join("."));
  }).pipe(Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS)));

const confirmationRequests = (token: string) =>
  Effect.gen(function* everyConfirmationRequest() {
    const fetch = yield* AppFetch;
    const query = `?token=${encodeURIComponent(token)}`;

    const getResponse = yield* Effect.promise(() =>
      fetch(`${APP_URL}/confirm${query}`)
    );

    const postResponse = yield* Effect.promise(() =>
      fetch(`${APP_URL}/confirm${query}`, {
        body: "from=page",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        method: "POST",
        redirect: "manual",
      })
    );

    const responses = [getResponse, postResponse];

    for (const response of responses) {
      assertPublicPageHeaders(response.headers);
    }

    return {
      page: (yield* Effect.promise(() => getResponse.text())).replaceAll(
        "<wbr/>",
        ""
      ),
      statuses: responses.map((response) => response.status),
    };
  });

interface SharedIsolationFixture {
  readonly own: EndpointMatrixTarget;
  readonly outsider: Client;
  readonly owner: Client;
  readonly target: EndpointMatrixTarget;
}

class IsolationFixtures extends Context.Service<
  IsolationFixtures,
  SharedIsolationFixture
>()("test/IsolationFixtures") {}

const IsolationFixturesLive = Layer.effect(
  IsolationFixtures,
  Effect.gen(function* buildSharedIsolationFixture() {
    const [owner, outsider] = yield* Effect.all(
      [signedInClient, signedInClient],
      { concurrency: 2 }
    );

    const [target, own] = yield* Effect.all(
      [ownedData(owner), ownedData(outsider)],
      { concurrency: 2 }
    );

    return { own, outsider, owner, target };
  })
);

const IsolationApp = IsolationFixturesLive.pipe(Layer.provideMerge(TestApp));

layer(IsolationApp, { timeout: "2 minutes" })(
  "isolation between Organizations",
  (test) => {
    test("has a case for every endpoint for one Organization's data", () => {
      assert.deepStrictEqual(
        tenantEndpointMatrixEntries()
          .map(([endpoint]) => endpoint)
          .toSorted(),
        tenantEndpointsInContract()
      );
    });

    test.effect(
      "answers someone from another Organization as if it didn't exist",
      () =>
        Effect.gen(function* otherOrganization() {
          const owner = yield* signedInClient;
          const foreignOutsider = yield* signedInClient;
          const missingOutsider = yield* signedInClient;

          const target = yield* ownedData(owner);

          yield* foreignOutsider.organizations.create({
            payload: { name: "Bolt" },
          });
          yield* missingOutsider.organizations.create({
            payload: { name: "Bolt Missing" },
          });

          const entries = tenantEndpointMatrixEntries();

          for (const [endpoint, entry] of entries) {
            const foreign = yield* entry
              .call(foreignOutsider, target)
              .pipe(Effect.flip);

            const missing = yield* entry
              .call(missingOutsider, {
                ...target,
                organizationId: NO_SUCH_ORGANIZATION,
              })
              .pipe(Effect.flip);

            assert.strictEqual(foreign._tag, "OrganizationNotFound", endpoint);
            assert.strictEqual(missing._tag, "OrganizationNotFound", endpoint);
          }
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- exercises every tenant endpoint in MailquiltApi twice against real Postgres.
      30_000
    );

    test.effect("never lists another person's Organizations", () =>
      Effect.gen(function* otherPeoplesOrganizations() {
        const owner = yield* signedInClient;
        const outsider = yield* signedInClient;

        yield* owner.organizations.create({ payload: { name: "Acme" } });

        const own = yield* outsider.organizations.create({
          payload: { name: "Bolt" },
        });

        assert.deepStrictEqual(yield* outsider.organizations.list(), [own]);
      })
    );

    test.effect(
      "never reaches another Organization's Provider Connections from its own",
      () =>
        Effect.gen(function* foreignConnection() {
          const { own, outsider, owner, target } = yield* IsolationFixtures;
          const params = { organizationId: own.organizationId };

          const testEmail = yield* outsider.providerConnections
            .sendTestEmail({
              params: {
                ...params,
                providerConnectionId: target.providerConnectionId,
              },
              payload: { to: "intruder@example.com" },
            })
            .pipe(Effect.flip);

          const foreign = {
            ...params,
            providerConnectionId: target.providerConnectionId,
          };

          const edit = yield* outsider.providerConnections
            .update({
              params: foreign,
              payload: { ...intruderConnection, credentials: null },
            })
            .pipe(Effect.flip);

          const removal = yield* outsider.providerConnections
            .delete({ params: foreign })
            .pipe(Effect.flip);

          const madeDefault = yield* outsider.providerConnections
            .makeCampaignDefault({ params: foreign })
            .pipe(Effect.flip);

          const madeTransactionalDefault = yield* outsider.providerConnections
            .makeTransactionalDefault({ params: foreign })
            .pipe(Effect.flip);

          const saveBounceMailbox = yield* outsider.providerConnections
            .saveSmtpBounceMailbox({
              params: foreign,
              payload: {
                credentials: {
                  password: Redacted.make("imap-secret"),
                  username: Redacted.make("imap-user"),
                },
                host: "imap.example.com",
                port: 993,
                security: "tls",
              },
            })
            .pipe(Effect.flip);

          const removeBounceMailbox = yield* outsider.providerConnections
            .removeSmtpBounceMailbox({ params: foreign })
            .pipe(Effect.flip);

          const verifyBounceMailbox = yield* outsider.providerConnections
            .verifySmtpBounceMailbox({
              params: foreign,
              payload: {
                credentials: {
                  password: Redacted.make("imap-secret"),
                  username: Redacted.make("imap-user"),
                },
                host: "imap.example.com",
                port: 993,
                security: "tls",
              },
            })
            .pipe(Effect.flip);

          const pollBounceMailbox = yield* outsider.providerConnections
            .pollSmtpBounceMailbox({ params: foreign })
            .pipe(Effect.flip);

          const smtpNotificationsUrl = yield* outsider.providerConnections
            .smtpNotificationsUrl({ params: foreign })
            .pipe(Effect.flip);

          const saveSmtpWebhookSecret = yield* outsider.providerConnections
            .saveSmtpWebhookSecret({
              params: foreign,
              payload: {
                signingSecret: Redacted.make(
                  "smtp-webhook-intruder-secret-1234"
                ),
              },
            })
            .pipe(Effect.flip);

          const removeSmtpWebhookSecret = yield* outsider.providerConnections
            .removeSmtpWebhookSecret({ params: foreign })
            .pipe(Effect.flip);

          const foreignSes = yield* owner.providerConnections.create({
            params: { organizationId: target.organizationId },
            payload: {
              credentials: {
                accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                secretAccessKey: Redacted.make("not a real secret"),
              },
              from: { email: "hello@acme.example" },
              name: "Amazon SES",
              provider: "ses",
              ses: { authMode: "access-key", region: "eu-west-1" },
            },
          });

          const foreignSendGrid = yield* owner.providerConnections.create({
            params: { organizationId: target.organizationId },
            payload: {
              autoConfigureWebhook: false,
              credentials: { apiKey: Redacted.make("test-sg-aaaa") },
              from: { email: "hello@acme.example" },
              name: "SendGrid",
              provider: "sendgrid",
            },
          });

          const notificationsUrl = yield* outsider.providerConnections
            .sesNotificationsUrl({
              params: { ...params, providerConnectionId: foreignSes.id },
            })
            .pipe(Effect.flip);

          const foreignPostmark = yield* owner.providerConnections.create({
            params: { organizationId: target.organizationId },
            payload: {
              credentials: { serverToken: Redacted.make("test-pm-aaaa") },
              from: { email: "hello@acme.example" },
              name: "Postmark",
              postmark: {
                messageStream: "broadcast",
                streamType: "broadcast",
              },
              provider: "postmark",
            },
          });

          const foreignPostmarkParams = {
            ...params,
            providerConnectionId: foreignPostmark.id,
          };

          const postmarkNotificationsUrl = yield* outsider.providerConnections
            .postmarkNotificationsUrl({ params: foreignPostmarkParams })
            .pipe(Effect.flip);

          const postmarkWebhookSetup = yield* outsider.providerConnections
            .configurePostmarkWebhooks({ params: foreignPostmarkParams })
            .pipe(Effect.flip);

          const postmarkWebhookSecret = yield* outsider.providerConnections
            .savePostmarkWebhookSecret({
              params: foreignPostmarkParams,
              payload: { webhookSecret: Redacted.make("test-sec-bbbb") },
            })
            .pipe(Effect.flip);

          const sendGridUrl = yield* outsider.providerConnections
            .sendGridNotificationsUrl({
              params: { ...params, providerConnectionId: foreignSendGrid.id },
            })
            .pipe(Effect.flip);

          const sendGridSetup = yield* outsider.providerConnections
            .configureSendGridWebhooks({
              params: { ...params, providerConnectionId: foreignSendGrid.id },
            })
            .pipe(Effect.flip);

          const sendGridKeySave = yield* outsider.providerConnections
            .saveSendGridPublicKey({
              params: { ...params, providerConnectionId: foreignSendGrid.id },
              payload: {
                webhookPublicKey: Redacted.make(
                  generateKeyPairSync("ec", { namedCurve: "prime256v1" })
                    .publicKey.export({ format: "der", type: "spki" })
                    .toString("base64")
                ),
              },
            })
            .pipe(Effect.flip);

          const connections = yield* outsider.providerConnections.list({
            params,
          });

          assert.strictEqual(testEmail._tag, "ProviderConnectionNotFound");
          assert.strictEqual(edit._tag, "ProviderConnectionNotFound");
          assert.strictEqual(removal._tag, "ProviderConnectionNotFound");
          assert.strictEqual(madeDefault._tag, "ProviderConnectionNotFound");
          assert.strictEqual(
            madeTransactionalDefault._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            saveBounceMailbox._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            removeBounceMailbox._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            verifyBounceMailbox._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            pollBounceMailbox._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            smtpNotificationsUrl._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            saveSmtpWebhookSecret._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            removeSmtpWebhookSecret._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            notificationsUrl._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            postmarkNotificationsUrl._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            postmarkWebhookSetup._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            postmarkWebhookSecret._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(sendGridUrl._tag, "ProviderConnectionNotFound");
          assert.strictEqual(sendGridSetup._tag, "ProviderConnectionNotFound");
          assert.strictEqual(
            sendGridKeySave._tag,
            "ProviderConnectionNotFound"
          );
          assert.lengthOf(
            yield* owner.providerConnections.list({
              params: { organizationId: target.organizationId },
            }),
            4
          );
          assert.deepStrictEqual(
            connections.map((connection) => connection.id),
            [own.providerConnectionId]
          );
        })
    );

    test.effect(
      "never reaches another Organization's Transactional Messages, Provider Connections, or Templates via transactional endpoints",
      () =>
        Effect.gen(function* transactionalForeignIds() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);
          const ownParams = { organizationId: own.organizationId };
          const targetParams = { organizationId: target.organizationId };

          yield* addReadySendingDomain(
            { client: owner, params: targetParams },
            "owner-trx.example"
          );
          yield* addReadySendingDomain(
            { client: outsider, params: ownParams },
            "outsider-trx.example"
          );

          const accepted = yield* owner.transactional.send({
            headers: {},
            params: targetParams,
            payload: {
              fromEmail: "alerts@owner-trx.example",
              html: "<p>Owner transactional</p>",
              subject: "Owner secret",
              to: "victim@example.com",
            },
          });

          const foreignRead = yield* outsider.transactional
            .get({
              params: {
                ...ownParams,
                messageId: accepted.id,
              },
            })
            .pipe(Effect.flip);

          const foreignConnectionSend = yield* outsider.transactional
            .send({
              headers: {},
              params: ownParams,
              payload: {
                fromEmail: "alerts@outsider-trx.example",
                html: "<p>Hijack</p>",
                providerConnectionId: target.providerConnectionId,
                subject: "Hijack",
                to: "victim@example.com",
              },
            })
            .pipe(Effect.flip);

          const foreignTemplateSend = yield* outsider.transactional
            .send({
              headers: {},
              params: ownParams,
              payload: {
                fromEmail: "alerts@outsider-trx.example",
                subject: "Hijack",
                templateId: target.templateId,
                to: "victim@example.com",
              },
            })
            .pipe(Effect.flip);

          const foreignTemplateList = yield* outsider.transactional.list({
            params: ownParams,
            query: { templateId: target.templateId },
          });

          assert.strictEqual(foreignRead._tag, "TransactionalMessageNotFound");
          assert.strictEqual(
            foreignConnectionSend._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(foreignTemplateSend._tag, "TemplateNotFound");
          assert.strictEqual(foreignTemplateList.total, 0);
          assert.lengthOf(foreignTemplateList.messages, 0);
        })
    );

    test.effect(
      "never reaches another Organization's Automations or references foreign Lists, Tags, or Provider Connections in Automation drafts",
      () =>
        Effect.gen(function* automationForeignIds() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);
          const ownParams = { organizationId: own.organizationId };

          const foreignRead = yield* outsider.automations
            .get({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
            })
            .pipe(Effect.flip);

          const foreignUpdate = yield* outsider.automations
            .update({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
              payload: {
                definition: {
                  entryStepId: "step_exit",
                  steps: [{ id: "step_exit", kind: "exit" }],
                  trigger: {
                    kind: "list_joined",
                    listId: own.listId,
                    reEntry: "once",
                  },
                },
                name: "Hijack",
              },
            })
            .pipe(Effect.flip);

          const foreignRemove = yield* outsider.automations
            .remove({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
            })
            .pipe(Effect.flip);

          const foreignPublish = yield* outsider.automations
            .publish({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
            })
            .pipe(Effect.flip);

          const foreignPause = yield* outsider.automations
            .pause({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
            })
            .pipe(Effect.flip);

          const foreignResume = yield* outsider.automations
            .resume({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
            })
            .pipe(Effect.flip);

          const foreignArchive = yield* outsider.automations
            .archive({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
            })
            .pipe(Effect.flip);

          const foreignListRuns = yield* outsider.automations
            .listRuns({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
              query: {},
            })
            .pipe(Effect.flip);

          const foreignStepCounts = yield* outsider.automations
            .getStepCounts({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
              query: {},
            })
            .pipe(Effect.flip);

          const foreignRunSteps = yield* outsider.automations
            .getRunSteps({
              params: {
                ...ownParams,
                automationId: target.automationId,
                runId: target.automationRunId,
              },
            })
            .pipe(Effect.flip);

          const foreignListTrigger = yield* outsider.automations
            .create({
              params: ownParams,
              payload: {
                definition: {
                  entryStepId: "step_exit",
                  steps: [{ id: "step_exit", kind: "exit" }],
                  trigger: {
                    kind: "list_joined",
                    listId: target.listId,
                    reEntry: "once",
                  },
                },
                name: "Foreign List Trigger",
              },
            })
            .pipe(Effect.flip);

          const foreignTagStep = yield* outsider.automations
            .create({
              params: ownParams,
              payload: {
                definition: {
                  entryStepId: "step_tag",
                  steps: [
                    {
                      id: "step_tag",
                      kind: "add_tag",
                      nextStepId: null,
                      tagId: target.tagId,
                    },
                  ],
                  trigger: {
                    kind: "list_joined",
                    listId: own.listId,
                    reEntry: "once",
                  },
                },
                name: "Foreign Tag Step",
              },
            })
            .pipe(Effect.flip);

          const foreignConnection = yield* outsider.automations
            .create({
              params: ownParams,
              payload: {
                definition: {
                  entryStepId: "step_exit",
                  steps: [{ id: "step_exit", kind: "exit" }],
                  trigger: {
                    kind: "list_joined",
                    listId: own.listId,
                    reEntry: "once",
                  },
                },
                name: "Foreign Connection",
                providerConnectionId: target.providerConnectionId,
              },
            })
            .pipe(Effect.flip);

          const foreignUpdateList = yield* outsider.automations
            .update({
              params: {
                ...ownParams,
                automationId: own.automationId,
              },
              payload: {
                definition: {
                  entryStepId: "step_exit",
                  steps: [{ id: "step_exit", kind: "exit" }],
                  trigger: {
                    kind: "list_joined",
                    listId: target.listId,
                    reEntry: "once",
                  },
                },
                name: "Foreign Update List",
              },
            })
            .pipe(Effect.flip);

          const foreignUpdateTag = yield* outsider.automations
            .update({
              params: {
                ...ownParams,
                automationId: own.automationId,
              },
              payload: {
                definition: {
                  entryStepId: "step_tag",
                  steps: [
                    {
                      id: "step_tag",
                      kind: "remove_tag",
                      nextStepId: null,
                      tagId: target.tagId,
                    },
                  ],
                  trigger: {
                    kind: "list_joined",
                    listId: own.listId,
                    reEntry: "once",
                  },
                },
                name: "Foreign Update Tag",
              },
            })
            .pipe(Effect.flip);

          const foreignStepConnection = yield* outsider.automations
            .update({
              params: {
                ...ownParams,
                automationId: own.automationId,
              },
              payload: {
                definition: {
                  entryStepId: "step_send",
                  steps: [
                    {
                      fromEmail: "hello@example.com",
                      fromName: null,
                      html: "<p>Hello</p>",
                      id: "step_send",
                      kind: "send",
                      nextStepId: null,
                      providerConnectionId: target.providerConnectionId,
                      replyTo: null,
                      subject: "Cross-org send",
                      text: null,
                      trackClicks: false,
                      trackOpens: false,
                    },
                  ],
                  trigger: {
                    kind: "list_joined",
                    listId: own.listId,
                    reEntry: "once",
                  },
                },
                name: "Foreign Step Connection",
              },
            })
            .pipe(Effect.flip);

          yield* owner.organizations.updatePostalAddress({
            params: { organizationId: target.organizationId },
            payload: { postalAddress: "14 Mill Lane, Bristol" },
          });

          const targetPublished = yield* owner.automations.publish({
            params: {
              automationId: target.automationId,
              organizationId: target.organizationId,
            },
          });

          const targetVersionId = targetPublished.publishedVersionId;
          assert.isNotNull(targetVersionId);

          if (targetVersionId === null) {
            return;
          }

          const sql = yield* SqlClient.SqlClient;

          const targetRunId = AutomationRunIdSchema.make(
            "aur_01h455vb4pex5vsknk084sn02r"
          );

          yield* sql`
            insert into automation_runs (
              id,
              organization_id,
              automation_id,
              version_id,
              contact_id,
              status,
              completed_at,
              trigger_context
            )
            values (
              ${targetRunId},
              ${target.organizationId},
              ${target.automationId},
              ${targetVersionId},
              ${target.contactId},
              'completed',
              now(),
              ${JSON.stringify({ kind: "list_joined", listId: target.listId })}::jsonb
            )
          `;

          const foreignVersionCounts = yield* outsider.automations
            .getStepCounts({
              params: {
                ...ownParams,
                automationId: own.automationId,
              },
              query: { versionId: targetVersionId },
            })
            .pipe(Effect.flip);

          const foreignRunOnOwnAutomation = yield* outsider.automations
            .getRunSteps({
              params: {
                ...ownParams,
                automationId: own.automationId,
                runId: targetRunId,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(foreignRead._tag, "AutomationNotFound");
          assert.strictEqual(foreignUpdate._tag, "AutomationNotFound");
          assert.strictEqual(foreignRemove._tag, "AutomationNotFound");
          assert.strictEqual(foreignPublish._tag, "AutomationNotFound");
          assert.strictEqual(foreignPause._tag, "AutomationNotFound");
          assert.strictEqual(foreignResume._tag, "AutomationNotFound");
          assert.strictEqual(foreignArchive._tag, "AutomationNotFound");
          assert.strictEqual(foreignListRuns._tag, "AutomationNotFound");
          assert.strictEqual(foreignStepCounts._tag, "AutomationNotFound");
          assert.strictEqual(foreignRunSteps._tag, "AutomationNotFound");
          assert.strictEqual(foreignListTrigger._tag, "ListNotFound");
          assert.strictEqual(foreignTagStep._tag, "TagNotFound");
          assert.strictEqual(
            foreignConnection._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(foreignUpdateList._tag, "ListNotFound");
          assert.strictEqual(foreignUpdateTag._tag, "TagNotFound");
          assert.strictEqual(
            foreignStepConnection._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            foreignVersionCounts._tag,
            "AutomationVersionNotFound"
          );
          yield* addReadySendingDomain(
            { client: outsider, params: ownParams },
            "outsider-auto-test.example"
          );

          const outbox = yield* SmtpOutbox;
          const sentBefore = (yield* outbox.sent).length;

          const foreignTestSendConnection = yield* outsider.automations
            .testSend({
              params: {
                ...ownParams,
                automationId: own.automationId,
              },
              payload: {
                fromEmail: "hello@outsider-auto-test.example",
                html: "<p>Cross-org probe</p>",
                providerConnectionId: target.providerConnectionId,
                stepId: "step_unsaved_isolation",
                subject: "Cross-org test send",
                to: "intruder@example.com",
              },
            })
            .pipe(Effect.flip);

          const simulateForeignAutomation = yield* outsider.automations
            .simulate({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
              payload: { contactId: own.contactId },
            })
            .pipe(Effect.flip);

          const simulateWithForeignContact = yield* outsider.automations
            .simulate({
              params: {
                ...ownParams,
                automationId: own.automationId,
              },
              payload: { contactId: target.contactId },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            foreignRunOnOwnAutomation._tag,
            "AutomationRunNotFound"
          );
          assert.strictEqual(
            foreignTestSendConnection._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            simulateForeignAutomation._tag,
            "AutomationNotFound"
          );
          assert.strictEqual(
            simulateWithForeignContact._tag,
            "ContactNotFound"
          );
          assert.strictEqual((yield* outbox.sent).length, sentBefore);
        })
    );

    test.effect(
      "never reaches another Organization's Incoming Webhooks, references foreign Lists or Tags on update, or accepts mixed-Organization incoming-webhook tokens",
      () =>
        Effect.gen(function* incomingWebhookForeignIds() {
          const { own, outsider, target } = yield* IsolationFixtures;
          const fetch = yield* AppFetch;
          const ownParams = { organizationId: own.organizationId };

          const foreignWebhookParams = {
            ...ownParams,
            webhookId: target.incomingWebhookId,
          };

          const [
            foreignGet,
            foreignUpdate,
            foreignRemove,
            foreignRotate,
            foreignSamples,
            foreignListOnUpdate,
            foreignTagOnUpdate,
          ] = yield* Effect.all([
            outsider.incomingWebhooks
              .get({ params: foreignWebhookParams })
              .pipe(Effect.flip),
            outsider.incomingWebhooks
              .update({
                params: foreignWebhookParams,
                payload: { name: "Hijacked Hook" },
              })
              .pipe(Effect.flip),
            outsider.incomingWebhooks
              .remove({ params: foreignWebhookParams })
              .pipe(Effect.flip),
            outsider.incomingWebhooks
              .rotateSecret({
                params: foreignWebhookParams,
                payload: { secret: Redacted.make("hijacked_secret") },
              })
              .pipe(Effect.flip),
            outsider.incomingWebhooks
              .listSamples({ params: foreignWebhookParams })
              .pipe(Effect.flip),
            outsider.incomingWebhooks
              .update({
                params: {
                  ...ownParams,
                  webhookId: own.incomingWebhookId,
                },
                payload: {
                  mapping: {
                    customFields: {},
                    dynamicTagPath: null,
                    emailPath: "email",
                    event: null,
                    listId: target.listId,
                    tagIds: [],
                  },
                },
              })
              .pipe(Effect.flip),
            outsider.incomingWebhooks
              .update({
                params: {
                  ...ownParams,
                  webhookId: own.incomingWebhookId,
                },
                payload: {
                  mapping: {
                    customFields: {},
                    dynamicTagPath: null,
                    emailPath: "email",
                    event: null,
                    listId: null,
                    tagIds: [target.tagId],
                  },
                },
              })
              .pipe(Effect.flip),
          ]);

          assert.strictEqual(foreignGet._tag, "IncomingWebhookNotFound");
          assert.strictEqual(foreignUpdate._tag, "IncomingWebhookNotFound");
          assert.strictEqual(foreignRemove._tag, "IncomingWebhookNotFound");
          assert.strictEqual(foreignRotate._tag, "IncomingWebhookNotFound");
          assert.strictEqual(foreignSamples._tag, "IncomingWebhookNotFound");
          assert.strictEqual(foreignListOnUpdate._tag, "ListNotFound");
          assert.strictEqual(foreignTagOnUpdate._tag, "TagNotFound");

          const tokenLayer = signedTokensLayer(TEST_ENCRYPTION_KEYS);

          const mixedPayloads = [
            `${own.organizationId}.${target.incomingWebhookId}`,
            `${target.organizationId}.${own.incomingWebhookId}`,
          ];

          for (const payload of mixedPayloads) {
            const mixedToken = yield* Effect.gen(function* signMixedHook() {
              const tokens = yield* SignedTokens;

              return yield* tokens.sign("incoming-webhook", payload);
            }).pipe(Effect.provide(tokenLayer));

            const response = yield* Effect.promise(() =>
              fetch(
                `${APP_URL}/api/webhooks/incoming/${encodeURIComponent(mixedToken)}`,
                {
                  body: JSON.stringify({ email: "probe@example.com" }),
                  headers: {
                    "content-type": "application/json",
                    "x-mailquilt-secret": "acme_webhook_secret",
                  },
                  method: "POST",
                }
              )
            );

            assert.strictEqual(response.status, 404);
          }
        })
    );

    test.effect(
      "never reaches another Organization's Lists or Contacts from its own",
      () =>
        Effect.gen(function* throughOwnOrganization() {
          const { own, outsider, target } = yield* IsolationFixtures;
          const params = { organizationId: own.organizationId };

          const foreignList = yield* outsider.lists
            .get({ params: { ...params, listId: target.listId } })
            .pipe(Effect.flip);

          const updatedForeignList = yield* outsider.lists
            .update({
              params: { ...params, listId: target.listId },
              payload: { doubleOptIn: true, name: "Hijacked" },
            })
            .pipe(Effect.flip);

          const deletedForeignList = yield* outsider.lists
            .remove({ params: { ...params, listId: target.listId } })
            .pipe(Effect.flip);

          const foreignSignupForm = yield* outsider.lists
            .getSignupForm({ params: { ...params, listId: target.listId } })
            .pipe(Effect.flip);

          const updatedForeignSignupForm = yield* outsider.lists
            .updateSignupForm({
              params: { ...params, listId: target.listId },
              payload: { enabled: false, slug: null },
            })
            .pipe(Effect.flip);

          const signupFormWithForeignAdditionalList = yield* outsider.lists
            .updateSignupForm({
              params: { ...params, listId: own.listId },
              payload: {
                additionalListIds: [target.listId],
                enabled: false,
                slug: null,
              },
            })
            .pipe(Effect.flip);

          const listWithForeignConnection = yield* outsider.lists
            .create({
              params,
              payload: {
                confirmationEmail: {
                  providerConnectionId: target.providerConnectionId,
                },
                doubleOptIn: true,
                name: "Stolen connection",
              },
            })
            .pipe(Effect.flip);

          const updatedWithForeignConnection = yield* outsider.lists
            .update({
              params: { ...params, listId: own.listId },
              payload: {
                confirmationEmail: {
                  providerConnectionId: target.providerConnectionId,
                },
                doubleOptIn: true,
                name: "Weekly news",
              },
            })
            .pipe(Effect.flip);

          const filteredByForeignList = yield* outsider.contacts
            .list({ params, query: { listId: target.listId } })
            .pipe(Effect.flip);

          const exportedByForeignList = yield* outsider.contacts
            .export({ params, query: { list: target.listId } })
            .pipe(Effect.flip);

          const createdOnForeignList = yield* outsider.contacts
            .create({
              params,
              payload: {
                email: "grace@example.com",
                listIds: [target.listId],
              },
            })
            .pipe(Effect.flip);

          const foreignContact = yield* outsider.lists
            .addContacts({
              params: { ...params, listId: own.listId },
              payload: { contactIds: [target.contactId] },
            })
            .pipe(Effect.flip);

          const ontoForeignList = yield* outsider.lists
            .addContacts({
              params: { ...params, listId: target.listId },
              payload: { contactIds: [own.contactId] },
            })
            .pipe(Effect.flip);

          assert.strictEqual(foreignList._tag, "ListNotFound");
          assert.strictEqual(updatedForeignList._tag, "ListNotFound");
          assert.strictEqual(deletedForeignList._tag, "ListNotFound");
          assert.strictEqual(foreignSignupForm._tag, "ListNotFound");
          assert.strictEqual(updatedForeignSignupForm._tag, "ListNotFound");
          assert.strictEqual(
            signupFormWithForeignAdditionalList._tag,
            "SignupFormInvalidAdditionalList"
          );
          assert.strictEqual(
            listWithForeignConnection._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            updatedWithForeignConnection._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(filteredByForeignList._tag, "ListNotFound");
          assert.strictEqual(exportedByForeignList._tag, "ListNotFound");
          assert.strictEqual(createdOnForeignList._tag, "ListNotFound");
          assert.strictEqual(foreignContact._tag, "ContactNotFound");
          assert.strictEqual(ontoForeignList._tag, "ListNotFound");

          const contacts = yield* outsider.contacts.list({ params, query: {} });
          const lists = yield* outsider.lists.list({ params });

          assert.deepStrictEqual(
            contacts.contacts.map((contact) => contact.id),
            [own.contactId]
          );
          assert.strictEqual(contacts.total, 1);
          assert.deepStrictEqual(
            contacts.contacts.flatMap((contact) =>
              contact.subscriptions.map((subscription) => subscription.listId)
            ),
            [own.listId]
          );
          assert.deepStrictEqual(
            lists.map((list) => [list.id, list.subscriptions.subscribed]),
            [[own.listId, 1]]
          );

          const foreignResend = yield* outsider.lists
            .resendConfirmation({
              params: {
                ...params,
                contactId: target.contactId,
                listId: target.listId,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(foreignResend._tag, "ListNotFound");

          const outsiderDoiList = yield* outsider.lists.create({
            params,
            payload: { doubleOptIn: true, name: "Outsider DOI" },
          });

          const foreignContactResend = yield* outsider.lists
            .resendConfirmation({
              params: {
                ...params,
                contactId: target.contactId,
                listId: outsiderDoiList.id,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(foreignContactResend._tag, "ContactNotFound");

          yield* outsider.lists.remove({
            params: { ...params, listId: outsiderDoiList.id },
          });
        })
    );

    test.effect(
      "never reaches another Organization's Tags or mixes foreign Tag/Contact IDs",
      () =>
        Effect.gen(function* foreignTagsAndPairs() {
          const { own, outsider, owner, target } = yield* IsolationFixtures;
          const params = { organizationId: own.organizationId };

          const getForeignTag = yield* outsider.tags
            .get({ params: { ...params, tagId: target.tagId } })
            .pipe(Effect.flip);

          const updateForeignTag = yield* outsider.tags
            .update({
              params: { ...params, tagId: target.tagId },
              payload: { name: "Hijacked" },
            })
            .pipe(Effect.flip);

          const removeForeignTag = yield* outsider.tags
            .remove({ params: { ...params, tagId: target.tagId } })
            .pipe(Effect.flip);

          const listFilteredByForeignTag = yield* outsider.contacts
            .list({ params, query: { tagId: target.tagId } })
            .pipe(Effect.flip);

          const exportFilteredByForeignTag = yield* outsider.contacts
            .export({ params, query: { tagId: target.tagId } })
            .pipe(Effect.flip);

          const addForeignTagToOwnContact = yield* outsider.contacts
            .addTag({
              params: {
                ...params,
                contactId: own.contactId,
                tagId: target.tagId,
              },
            })
            .pipe(Effect.flip);

          const addOwnTagToForeignContact = yield* outsider.contacts
            .addTag({
              params: {
                ...params,
                contactId: target.contactId,
                tagId: own.tagId,
              },
            })
            .pipe(Effect.flip);

          const removeForeignTagFromOwnContact = yield* outsider.contacts
            .removeTag({
              params: {
                ...params,
                contactId: own.contactId,
                tagId: target.tagId,
              },
            })
            .pipe(Effect.flip);

          const removeOwnTagFromForeignContact = yield* outsider.contacts
            .removeTag({
              params: {
                ...params,
                contactId: target.contactId,
                tagId: own.tagId,
              },
            })
            .pipe(Effect.flip);

          const bulkAttachForeignTag = yield* outsider.contacts
            .attachTags({
              params,
              payload: {
                contactIds: [own.contactId],
                tagIds: [target.tagId],
              },
            })
            .pipe(Effect.flip);

          const bulkAttachForeignContact = yield* outsider.contacts
            .attachTags({
              params,
              payload: {
                contactIds: [target.contactId],
                tagIds: [own.tagId],
              },
            })
            .pipe(Effect.flip);

          const bulkDetachForeignTag = yield* outsider.contacts
            .detachTags({
              params,
              payload: {
                contactIds: [own.contactId],
                tagIds: [target.tagId],
              },
            })
            .pipe(Effect.flip);

          const bulkDetachForeignContact = yield* outsider.contacts
            .detachTags({
              params,
              payload: {
                contactIds: [target.contactId],
                tagIds: [own.tagId],
              },
            })
            .pipe(Effect.flip);

          const recordEventForForeignContact = yield* outsider.events
            .create({
              params,
              payload: {
                contactId: target.contactId,
                name: "cross_org_probe",
              },
            })
            .pipe(Effect.flip);

          const listEventsForForeignContact = yield* outsider.events
            .listForContact({
              params: { ...params, contactId: target.contactId },
              query: {},
            })
            .pipe(Effect.flip);

          assert.strictEqual(getForeignTag._tag, "TagNotFound");
          assert.strictEqual(updateForeignTag._tag, "TagNotFound");
          assert.strictEqual(removeForeignTag._tag, "TagNotFound");
          assert.strictEqual(listFilteredByForeignTag._tag, "TagNotFound");
          assert.strictEqual(exportFilteredByForeignTag._tag, "TagNotFound");
          assert.strictEqual(addForeignTagToOwnContact._tag, "TagNotFound");
          assert.strictEqual(addOwnTagToForeignContact._tag, "ContactNotFound");
          assert.strictEqual(
            removeForeignTagFromOwnContact._tag,
            "TagNotFound"
          );
          assert.strictEqual(
            removeOwnTagFromForeignContact._tag,
            "ContactNotFound"
          );
          assert.strictEqual(bulkAttachForeignTag._tag, "TagNotFound");
          assert.strictEqual(bulkAttachForeignContact._tag, "ContactNotFound");
          assert.strictEqual(bulkDetachForeignTag._tag, "TagNotFound");
          assert.strictEqual(bulkDetachForeignContact._tag, "ContactNotFound");
          assert.strictEqual(
            recordEventForForeignContact._tag,
            "ContactNotFound"
          );
          assert.strictEqual(
            listEventsForForeignContact._tag,
            "ContactNotFound"
          );

          const ownerContactEvents = yield* owner.events.listForContact({
            params: {
              contactId: target.contactId,
              organizationId: target.organizationId,
            },
            query: {},
          });

          assert.strictEqual(ownerContactEvents.total, 0);

          const ownTags = yield* outsider.tags.list({ params });
          assert.deepStrictEqual(
            ownTags.map((tag) => [tag.id, tag.contactCount]),
            [[own.tagId, 0]]
          );

          const ownerTag = yield* owner.tags.get({
            params: {
              organizationId: target.organizationId,
              tagId: target.tagId,
            },
          });

          assert.strictEqual(ownerTag.name, "VIP");
          assert.strictEqual(ownerTag.contactCount, 0);
        })
    );

    test.effect(
      "never reaches another Organization's Segments, or foreign listId/tagId/campaignId inside Segment rules and Campaign targeting",
      () =>
        Effect.gen(function* foreignSegments() {
          const { own, outsider, target } = yield* IsolationFixtures;
          const params = { organizationId: own.organizationId };

          const foreignRules = [
            [
              "list",
              "ListNotFound",
              {
                kind: "list_subscription" as const,
                listId: target.listId,
                operator: "subscribed" as const,
              },
            ],
            [
              "tag",
              "TagNotFound",
              {
                kind: "tag" as const,
                operator: "has" as const,
                tagId: target.tagId,
              },
            ],
            [
              "campaign",
              "CampaignNotFound",
              {
                campaignId: target.campaignId,
                kind: "campaign_activity" as const,
                operator: "opened" as const,
              },
            ],
          ] as const;

          const [getForeign, updateForeign, removeForeign, contactsForeign] =
            yield* Effect.all([
              outsider.segments
                .get({ params: { ...params, segmentId: target.segmentId } })
                .pipe(Effect.flip),
              outsider.segments
                .update({
                  params: { ...params, segmentId: target.segmentId },
                  payload: {
                    definition: {
                      match: "all",
                      rules: [
                        { kind: "opted_out", operator: "eq", value: false },
                      ],
                    },
                    name: "Hijacked",
                  },
                })
                .pipe(Effect.flip),
              outsider.segments
                .remove({ params: { ...params, segmentId: target.segmentId } })
                .pipe(Effect.flip),
              outsider.segments
                .contacts({
                  params: { ...params, segmentId: target.segmentId },
                  query: {},
                })
                .pipe(Effect.flip),
            ]);

          for (const [label, expectedTag, rule] of foreignRules) {
            const definition = {
              match: "all" as const,
              rules: [rule] as const,
            };

            const [created, previewed, updated] = yield* Effect.all([
              outsider.segments
                .create({
                  params,
                  payload: { definition, name: `Cross-tenant ${label} rule` },
                })
                .pipe(Effect.flip),
              outsider.segments
                .preview({ params, payload: { definition }, query: {} })
                .pipe(Effect.flip),
              outsider.segments
                .update({
                  params: { ...params, segmentId: own.segmentId },
                  payload: {
                    definition: {
                      match: "all",
                      rules: [{ kind: "group", match: "any", rules: [rule] }],
                    },
                    name: `Updated with foreign ${label}`,
                  },
                })
                .pipe(Effect.flip),
            ]);

            assert.strictEqual(created._tag, expectedTag);
            assert.strictEqual(previewed._tag, expectedTag);
            assert.strictEqual(updated._tag, expectedTag);
          }

          const campaignCreateWithForeignSegment = yield* outsider.campaigns
            .create({
              params,
              payload: {
                ...intruderCampaign,
                providerConnectionId: own.providerConnectionId,
                segmentIds: [target.segmentId],
              },
            })
            .pipe(Effect.flip);

          const campaignCreateWithForeignExcludedSegment =
            yield* outsider.campaigns
              .create({
                params,
                payload: {
                  ...intruderCampaign,
                  excludedSegmentIds: [target.segmentId],
                  listIds: [own.listId],
                  providerConnectionId: own.providerConnectionId,
                },
              })
              .pipe(Effect.flip);

          const campaignUpdateWithForeignSegment = yield* outsider.campaigns
            .update({
              params: { ...params, campaignId: own.campaignId },
              payload: {
                ...intruderCampaign,
                providerConnectionId: own.providerConnectionId,
                segmentIds: [target.segmentId],
              },
            })
            .pipe(Effect.flip);

          const countWithForeignSegment = yield* outsider.campaigns
            .countRecipients({
              params,
              query: { segmentIds: [target.segmentId] },
            })
            .pipe(Effect.flip);

          assert.strictEqual(getForeign._tag, "SegmentNotFound");
          assert.strictEqual(updateForeign._tag, "SegmentNotFound");
          assert.strictEqual(removeForeign._tag, "SegmentNotFound");
          assert.strictEqual(contactsForeign._tag, "SegmentNotFound");
          assert.strictEqual(
            campaignCreateWithForeignSegment._tag,
            "SegmentNotFound"
          );
          assert.strictEqual(
            campaignCreateWithForeignExcludedSegment._tag,
            "SegmentNotFound"
          );
          assert.strictEqual(
            campaignUpdateWithForeignSegment._tag,
            "SegmentNotFound"
          );
          assert.strictEqual(countWithForeignSegment._tag, "SegmentNotFound");
        })
    );

    test.effect(
      "never reaches another Organization's Sending Domains from its own",
      () =>
        Effect.gen(function* foreignSendingDomain() {
          const { own, outsider, target } = yield* IsolationFixtures;

          const foreign = {
            organizationId: own.organizationId,
            sendingDomainId: target.sendingDomainId,
          };

          const refusals = yield* Effect.all([
            outsider.sendingDomains.get({ params: foreign }).pipe(Effect.flip),
            outsider.sendingDomains
              .check({ params: foreign })
              .pipe(Effect.flip),
            outsider.sendingDomains
              .remove({ params: foreign })
              .pipe(Effect.flip),
          ]);

          const ownDomains = yield* outsider.sendingDomains.list({
            params: { organizationId: own.organizationId },
          });

          assert.deepStrictEqual(
            refusals.map((refusal) => refusal._tag),
            [
              "SendingDomainNotFound",
              "SendingDomainNotFound",
              "SendingDomainNotFound",
            ]
          );
          assert.deepStrictEqual(
            ownDomains.map((domain) => domain.id),
            [own.sendingDomainId]
          );
        })
    );

    test.effect(
      "never reaches another Organization's Suppressions from its own",
      () =>
        Effect.gen(function* foreignSuppression() {
          const { own, outsider, owner, target } = yield* IsolationFixtures;
          const params = { organizationId: own.organizationId };

          const removal = yield* outsider.suppressions
            .remove({
              params: { ...params, suppressionId: target.suppressionId },
            })
            .pipe(Effect.flip);

          const ownList = yield* outsider.suppressions.list({
            params,
            query: {},
          });

          const targetList = yield* owner.suppressions.list({
            params: { organizationId: target.organizationId },
            query: {},
          });

          assert.strictEqual(removal._tag, "SuppressionNotFound");
          assert.deepStrictEqual(
            ownList.suppressions.map((suppression) => suppression.id),
            [own.suppressionId]
          );
          assert.deepStrictEqual(
            targetList.suppressions.map((suppression) => suppression.id),
            [target.suppressionId]
          );
        })
    );

    test.effect(
      "never unsubscribes or opts out a Contact through a link that mixes in another Organization's IDs",
      () =>
        Effect.gen(function* foreignUnsubscribe() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);

          const mixed = [
            [own.organizationId, target.campaignId, target.contactId],
            [own.organizationId, own.campaignId, target.contactId],
            [own.organizationId, target.campaignId, own.contactId],
            [target.organizationId, own.campaignId, target.contactId],
          ];

          for (const ids of mixed) {
            const token = yield* unsubscribeToken(ids);

            const { page, statuses } = yield* unsubscribeRequests(token);

            assert.deepStrictEqual(statuses, [404, 404, 404], ids.join("."));
            assert.notInclude(page, target.contactEmail);
            assert.notInclude(page, own.contactEmail);
          }

          for (const data of [target, own]) {
            const token = yield* unsubscribeToken([
              data.organizationId,
              data.campaignId,
              data.contactId,
            ]);

            const { page, statuses } = yield* unsubscribeRequests(token);

            assert.deepStrictEqual(statuses, [200, 200, 200]);
            assert.include(page, "Unsubscribe from Weekly news?");
            assert.include(page, data.contactEmail);
          }
        })
    );

    test.effect(
      "never shows or changes a Contact's preferences through a link that mixes in another Organization's IDs",
      () =>
        Effect.gen(function* foreignPreferences() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);

          for (const ids of [
            [own.organizationId, target.contactId],
            [target.organizationId, own.contactId],
          ]) {
            const token = yield* preferencesToken(ids);

            const { page, statuses } = yield* preferencesRequests(
              token,
              target.listId
            );

            assert.deepStrictEqual(
              statuses,
              [404, 404, 404, 404],
              ids.join(".")
            );
            assert.notInclude(page, target.contactEmail);
            assert.notInclude(page, own.contactEmail);
          }

          const targetToken = yield* preferencesToken([
            target.organizationId,
            target.contactId,
          ]);

          const { page, statuses } = yield* preferencesRequests(
            targetToken,
            target.listId
          );

          assert.deepStrictEqual(statuses, [200, 303, 303, 303]);
          assert.include(page, target.contactEmail);
          assert.include(page, "Weekly news");
          assert.include(page, "You get these");
        })
    );

    test.effect(
      "never shows or confirms a Subscription through a confirmation link that mixes in another Organization's IDs",
      () =>
        Effect.gen(function* foreignConfirmation() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;

          const targetOrg = yield* owner.organizations.create({
            payload: { name: "Target Confirm Org" },
          });

          const ownOrg = yield* outsider.organizations.create({
            payload: { name: "Own Confirm Org" },
          });

          const target = { organizationId: targetOrg.id };
          const own = { organizationId: ownOrg.id };

          const targetDoiList = yield* owner.lists.create({
            params: { organizationId: target.organizationId },
            payload: { doubleOptIn: true, name: "Target DOI" },
          });

          const ownDoiList = yield* outsider.lists.create({
            params: { organizationId: own.organizationId },
            payload: { doubleOptIn: true, name: "Own DOI" },
          });

          const targetPending = yield* owner.contacts.create({
            params: { organizationId: target.organizationId },
            payload: {
              email: "pending-target@example.com",
              listIds: [targetDoiList.id],
            },
          });

          const ownPending = yield* outsider.contacts.create({
            params: { organizationId: own.organizationId },
            payload: {
              email: "pending-own@example.com",
              listIds: [ownDoiList.id],
            },
          });

          const mixed = [
            [own.organizationId, targetDoiList.id, targetPending.id],
            [own.organizationId, ownDoiList.id, targetPending.id],
            [own.organizationId, targetDoiList.id, ownPending.id],
            [target.organizationId, ownDoiList.id, targetPending.id],
          ];

          for (const ids of mixed) {
            const token = yield* confirmationToken(ids);

            const { page, statuses } = yield* confirmationRequests(token);

            assert.deepStrictEqual(statuses, [404, 404], ids.join("."));
            assert.notInclude(page, targetPending.email);
            assert.notInclude(page, ownPending.email);
          }

          const targetBeforeControl = yield* owner.contacts.get({
            params: {
              contactId: targetPending.id,
              organizationId: target.organizationId,
            },
          });

          assert.strictEqual(
            targetBeforeControl.subscriptions.find(
              (sub) => sub.listId === targetDoiList.id
            )?.status,
            "pending"
          );

          const validToken = yield* confirmationToken([
            target.organizationId,
            targetDoiList.id,
            targetPending.id,
          ]);

          const validResult = yield* confirmationRequests(validToken);

          assert.deepStrictEqual(validResult.statuses, [200, 303]);
          assert.include(
            validResult.page,
            "Confirm your subscription to Target DOI?"
          );
          assert.include(validResult.page, targetPending.email);

          const targetAfterControl = yield* owner.contacts.get({
            params: {
              contactId: targetPending.id,
              organizationId: target.organizationId,
            },
          });

          assert.strictEqual(
            targetAfterControl.subscriptions.find(
              (sub) => sub.listId === targetDoiList.id
            )?.status,
            "subscribed"
          );
        })
    );

    test.effect(
      "never reaches another Organization's Campaigns, Lists or Provider Connections from its own",
      () =>
        Effect.gen(function* foreignCampaigns() {
          const { own, outsider, owner, target } = yield* IsolationFixtures;
          const params = { organizationId: own.organizationId };
          const ownCampaign = { ...params, campaignId: own.campaignId };
          const foreign = { ...params, campaignId: target.campaignId };

          const draft = {
            ...intruderCampaign,
            excludedListIds: [],
            listIds: [own.listId],
            providerConnectionId: own.providerConnectionId,
          };

          const toForeignList = yield* outsider.campaigns
            .create({
              params,
              payload: { ...draft, listIds: [target.listId] },
            })
            .pipe(Effect.flip);

          const leavingOutForeignList = yield* outsider.campaigns
            .create({
              params,
              payload: { ...draft, excludedListIds: [target.listId] },
            })
            .pipe(Effect.flip);

          const countingForeignList = yield* outsider.campaigns
            .countRecipients({
              params,
              query: { excludedListIds: [], listIds: [target.listId] },
            })
            .pipe(Effect.flip);

          const countingExcludingForeignList = yield* outsider.campaigns
            .countRecipients({
              params,
              query: {
                excludedListIds: [target.listId],
                listIds: [own.listId],
              },
            })
            .pipe(Effect.flip);

          const throughForeignConnection = yield* outsider.campaigns
            .create({
              params,
              payload: {
                ...draft,
                providerConnectionId: target.providerConnectionId,
              },
            })
            .pipe(Effect.flip);

          const updateToForeignList = yield* outsider.campaigns
            .update({
              params: ownCampaign,
              payload: { ...draft, listIds: [target.listId] },
            })
            .pipe(Effect.flip);

          const updateLeavingOutForeignList = yield* outsider.campaigns
            .update({
              params: ownCampaign,
              payload: { ...draft, excludedListIds: [target.listId] },
            })
            .pipe(Effect.flip);

          const updateThroughForeignConnection = yield* outsider.campaigns
            .update({
              params: ownCampaign,
              payload: {
                ...draft,
                providerConnectionId: target.providerConnectionId,
              },
            })
            .pipe(Effect.flip);

          const read = yield* outsider.campaigns
            .get({ params: foreign })
            .pipe(Effect.flip);

          const report = yield* outsider.campaigns
            .report({ params: foreign })
            .pipe(Effect.flip);

          const edit = yield* outsider.campaigns
            .update({ params: foreign, payload: draft })
            .pipe(Effect.flip);

          const deleted = yield* outsider.campaigns
            .delete({ params: foreign })
            .pipe(Effect.flip);

          const duplicated = yield* outsider.campaigns
            .duplicate({ params: foreign })
            .pipe(Effect.flip);

          const sent = yield* outsider.campaigns
            .send({ params: foreign })
            .pipe(Effect.flip);

          const scheduled = yield* outsider.campaigns
            .schedule({ params: foreign, payload: intruderSchedule })
            .pipe(Effect.flip);

          const cancelled = yield* outsider.campaigns
            .cancelSchedule({ params: foreign })
            .pipe(Effect.flip);

          const stoppedOrResumed = yield* Effect.all([
            outsider.campaigns.pause({ params: foreign }).pipe(Effect.flip),
            outsider.campaigns.resume({ params: foreign }).pipe(Effect.flip),
            outsider.campaigns.cancel({ params: foreign }).pipe(Effect.flip),
          ]);

          const previewForeign = yield* outsider.campaigns
            .preview({ params: foreign, payload: {} })
            .pipe(Effect.flip);

          const testSendForeign = yield* outsider.campaigns
            .testSend({ params: foreign, payload: {} })
            .pipe(Effect.flip);

          assert.strictEqual(toForeignList._tag, "ListNotFound");
          assert.strictEqual(leavingOutForeignList._tag, "ListNotFound");
          assert.strictEqual(countingForeignList._tag, "ListNotFound");
          assert.strictEqual(countingExcludingForeignList._tag, "ListNotFound");
          assert.strictEqual(
            throughForeignConnection._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(updateToForeignList._tag, "ListNotFound");
          assert.strictEqual(updateLeavingOutForeignList._tag, "ListNotFound");
          assert.strictEqual(
            updateThroughForeignConnection._tag,
            "ProviderConnectionNotFound"
          );

          const ownAfter = yield* outsider.campaigns.get({
            params: ownCampaign,
          });

          assert.deepStrictEqual(ownAfter.listIds, [own.listId]);
          assert.deepStrictEqual(ownAfter.excludedListIds, []);
          assert.strictEqual(
            ownAfter.providerConnectionId,
            own.providerConnectionId
          );
          assert.strictEqual(read._tag, "CampaignNotFound");
          assert.strictEqual(report._tag, "CampaignNotFound");
          assert.strictEqual(edit._tag, "CampaignNotFound");
          assert.strictEqual(deleted._tag, "CampaignNotFound");
          assert.strictEqual(duplicated._tag, "CampaignNotFound");
          assert.strictEqual(sent._tag, "CampaignNotFound");
          assert.strictEqual(scheduled._tag, "CampaignNotFound");
          assert.strictEqual(cancelled._tag, "CampaignNotFound");
          assert.deepStrictEqual(
            stoppedOrResumed.map((error) => error._tag),
            ["CampaignNotFound", "CampaignNotFound", "CampaignNotFound"]
          );

          const foreignIssues = yield* outsider.campaigns
            .issues({
              params: foreign,
              query: { type: "hard-bounce" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(foreignIssues._tag, "CampaignNotFound");
          assert.strictEqual(previewForeign._tag, "CampaignNotFound");
          assert.strictEqual(testSendForeign._tag, "CampaignNotFound");
          assert.deepStrictEqual(
            (yield* outsider.campaigns.list({
              params,
              query: {},
            })).campaigns.map((campaign) => campaign.id),
            [own.campaignId]
          );
          assert.strictEqual(
            (yield* owner.campaigns.get({
              params: {
                campaignId: target.campaignId,
                organizationId: target.organizationId,
              },
            })).status,
            "draft"
          );
        })
    );

    test.effect(
      "never changes or removes another Organization's members or invitations from its own",
      () =>
        Effect.gen(function* foreignMembersAndInvitations() {
          const { own, outsider, owner, target } = yield* IsolationFixtures;
          const params = { organizationId: own.organizationId };

          const outbox = yield* SystemMailerOutbox;
          const sentBefore = (yield* outbox.sent).length;

          const roleChange = yield* outsider.members
            .updateRole({
              params: { ...params, memberId: target.memberId },
              payload: { role: "member" },
            })
            .pipe(Effect.flip);

          const remove = yield* outsider.members
            .remove({
              params: { ...params, memberId: target.memberId },
            })
            .pipe(Effect.flip);

          const resend = yield* outsider.invitations
            .resend({
              params: { ...params, invitationId: target.invitationId },
            })
            .pipe(Effect.flip);

          const revoke = yield* outsider.invitations
            .revoke({
              params: { ...params, invitationId: target.invitationId },
            })
            .pipe(Effect.flip);

          assert.strictEqual(roleChange._tag, "MemberNotFound");
          assert.strictEqual(remove._tag, "MemberNotFound");
          assert.strictEqual(resend._tag, "InvitationNotFound");
          assert.strictEqual(revoke._tag, "InvitationNotFound");
          assert.strictEqual((yield* outbox.sent).length, sentBefore);

          const targetMembers = yield* owner.members.list({
            params: { organizationId: target.organizationId },
          });

          assert.strictEqual(targetMembers[0]?.role, "owner");

          const targetInvitations = yield* owner.invitations.list({
            params: { organizationId: target.organizationId },
          });

          assert.deepStrictEqual(
            targetInvitations.map((item) => item.id),
            [target.invitationId]
          );
        })
    );

    test.effect(
      "never reaches another Organization's Contacts or custom fields from its own",
      () =>
        Effect.gen(function* foreignContactsAndFields() {
          const { own, outsider, owner, target } = yield* IsolationFixtures;
          const params = { organizationId: own.organizationId };

          yield* owner.contactFields.create({
            params: { organizationId: target.organizationId },
            payload: { key: "secret_tier", name: "Secret Tier", type: "text" },
          });

          const foreignSignupField = yield* outsider.lists
            .updateSignupForm({
              params: { ...params, listId: own.listId },
              payload: {
                enabled: false,
                fields: [
                  { fieldKey: "secret_tier", label: null, required: false },
                ],
                slug: null,
              },
            })
            .pipe(Effect.flip);

          const getForeignContact = yield* outsider.contacts
            .get({ params: { ...params, contactId: target.contactId } })
            .pipe(Effect.flip);

          const updateForeignContact = yield* outsider.contacts
            .update({
              params: { ...params, contactId: target.contactId },
              payload: {
                email: "tampered@example.com",
                fields: { company: "Tampered" },
              },
            })
            .pipe(Effect.flip);

          const unsubscribeForeignContactOwnList = yield* outsider.contacts
            .unsubscribe({
              params: {
                ...params,
                contactId: target.contactId,
                listId: own.listId,
              },
            })
            .pipe(Effect.flip);

          const unsubscribeOwnContactForeignList = yield* outsider.contacts
            .unsubscribe({
              params: {
                ...params,
                contactId: own.contactId,
                listId: target.listId,
              },
            })
            .pipe(Effect.flip);

          const unsubscribeForeignPair = yield* outsider.contacts
            .unsubscribe({
              params: {
                ...params,
                contactId: target.contactId,
                listId: target.listId,
              },
            })
            .pipe(Effect.flip);

          const removeForeignContact = yield* outsider.contacts
            .remove({
              params: { ...params, contactId: target.contactId },
            })
            .pipe(Effect.flip);

          const consentEventsForeignContact = yield* outsider.contacts
            .consentEvents({
              params: { ...params, contactId: target.contactId },
            })
            .pipe(Effect.flip);

          const exportForeignContact = yield* outsider.contacts
            .exportContact({
              params: { ...params, contactId: target.contactId },
            })
            .pipe(Effect.flip);

          const getForeignField = yield* outsider.contactFields
            .get({
              params: { ...params, contactFieldId: target.contactFieldId },
            })
            .pipe(Effect.flip);

          const updateForeignField = yield* outsider.contactFields
            .update({
              params: { ...params, contactFieldId: target.contactFieldId },
              payload: { name: "Tampered" },
            })
            .pipe(Effect.flip);

          const removeForeignField = yield* outsider.contactFields
            .remove({
              params: { ...params, contactFieldId: target.contactFieldId },
            })
            .pipe(Effect.flip);

          const filterByForeignFieldKey = yield* outsider.contacts
            .list({
              params,
              query: { fieldKey: "secret_tier", fieldValue: "gold" },
            })
            .pipe(Effect.flip);

          const searchForeignEmail = yield* outsider.contacts.list({
            params,
            query: { search: target.contactEmail },
          });

          assert.strictEqual(getForeignContact._tag, "ContactNotFound");
          assert.strictEqual(updateForeignContact._tag, "ContactNotFound");
          assert.strictEqual(
            unsubscribeForeignContactOwnList._tag,
            "ContactNotFound"
          );
          assert.strictEqual(
            unsubscribeOwnContactForeignList._tag,
            "ListNotFound"
          );
          assert.strictEqual(unsubscribeForeignPair._tag, "ContactNotFound");
          assert.strictEqual(removeForeignContact._tag, "ContactNotFound");
          assert.strictEqual(
            consentEventsForeignContact._tag,
            "ContactNotFound"
          );
          assert.strictEqual(exportForeignContact._tag, "ContactNotFound");
          assert.strictEqual(getForeignField._tag, "ContactFieldNotFound");
          assert.strictEqual(updateForeignField._tag, "ContactFieldNotFound");
          assert.strictEqual(removeForeignField._tag, "ContactFieldNotFound");
          assert.strictEqual(
            filterByForeignFieldKey._tag,
            "ContactFieldNotFound"
          );
          assert.strictEqual(foreignSignupField._tag, "SignupFormInvalidField");
          assert.strictEqual(searchForeignEmail.total, 0);

          const ownerContact = yield* owner.contacts.get({
            params: {
              contactId: target.contactId,
              organizationId: target.organizationId,
            },
          });

          assert.strictEqual(ownerContact.email, target.contactEmail);
          assert.deepStrictEqual(ownerContact.fields, { company: "Acme" });
          assert.strictEqual(
            ownerContact.subscriptions.find(
              (sub) => sub.listId === target.listId
            )?.status,
            "subscribed"
          );
        })
    );

    test.effect(
      "refuses foreign Contact import IDs, foreign target Lists, and foreign custom field keys",
      () =>
        Effect.gen(function* foreignContactImports() {
          const { own, outsider, owner, target } = yield* IsolationFixtures;
          const params = { organizationId: own.organizationId };

          yield* owner.contactFields.create({
            params: { organizationId: target.organizationId },
            payload: { key: "owner_only", name: "Owner Only", type: "text" },
          });

          const getForeignImport = yield* outsider.contactImports
            .get({ params: { ...params, importId: target.contactImportId } })
            .pipe(Effect.flip);

          const startForeignImport = yield* outsider.contactImports
            .start({
              params: { ...params, importId: target.contactImportId },
              payload: {
                listIds: [own.listId],
                mapping: { emailColumn: 0, fields: {} },
              },
            })
            .pipe(Effect.flip);

          const skippedForeignImport = yield* outsider.contactImports
            .skippedRows({
              params: { ...params, importId: target.contactImportId },
              query: {},
            })
            .pipe(Effect.flip);

          const estimateForeignImport = yield* outsider.contactImports
            .verificationEstimate({
              params: { ...params, importId: target.contactImportId },
              query: { emailColumn: 0 },
            })
            .pipe(Effect.flip);

          const startWithForeignList = yield* outsider.contactImports
            .start({
              params: { ...params, importId: own.contactImportId },
              payload: {
                listIds: [target.listId],
                mapping: { emailColumn: 0, fields: {} },
              },
            })
            .pipe(Effect.flip);

          const startWithForeignField = yield* outsider.contactImports
            .start({
              params: { ...params, importId: own.contactImportId },
              payload: {
                listIds: [own.listId],
                mapping: { emailColumn: 0, fields: { owner_only: 1 } },
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(getForeignImport._tag, "ContactImportNotFound");
          assert.strictEqual(startForeignImport._tag, "ContactImportNotFound");
          assert.strictEqual(
            skippedForeignImport._tag,
            "ContactImportNotFound"
          );
          assert.strictEqual(
            estimateForeignImport._tag,
            "ContactImportNotFound"
          );
          assert.strictEqual(startWithForeignList._tag, "ListNotFound");

          const foreignDiscard = yield* outsider.contactImports
            .discard({
              params: { ...params, importId: target.contactImportId },
            })
            .pipe(Effect.flip);

          assert.strictEqual(foreignDiscard._tag, "ContactImportNotFound");
          assert.strictEqual(
            startWithForeignField._tag,
            "InvalidContactImportMapping"
          );

          const ownerImportStillExists = yield* owner.contactImports.get({
            params: {
              importId: target.contactImportId,
              organizationId: target.organizationId,
            },
          });

          assert.strictEqual(ownerImportStillExists.id, target.contactImportId);
        })
    );

    test.effect(
      "refuses foreign Contact IDs in Campaign preview and test-send",
      () =>
        Effect.gen(function* foreignPreviewAndTestSendContacts() {
          const { own, outsider, target } = yield* IsolationFixtures;

          const previewWithForeignContact = yield* outsider.campaigns
            .preview({
              params: {
                campaignId: own.campaignId,
                organizationId: own.organizationId,
              },
              payload: { contactId: target.contactId },
            })
            .pipe(Effect.flip);

          const testSendWithForeignContact = yield* outsider.campaigns
            .testSend({
              params: {
                campaignId: own.campaignId,
                organizationId: own.organizationId,
              },
              payload: { contactId: target.contactId },
            })
            .pipe(Effect.flip);

          assert.strictEqual(previewWithForeignContact._tag, "ContactNotFound");
          assert.strictEqual(
            testSendWithForeignContact._tag,
            "ContactNotFound"
          );
        })
    );

    test.effect(
      "never revokes another Organization's API keys or removes/serves its images from its own",
      () =>
        Effect.gen(function* foreignApiKeysAndImages() {
          const { own, outsider, owner, target } = yield* IsolationFixtures;
          const params = { organizationId: own.organizationId };
          const fetch = yield* AppFetch;

          const revokeForeignKey = yield* outsider.apiKeys
            .revoke({ params: { ...params, apiKeyId: target.apiKeyId } })
            .pipe(Effect.flip);

          const removeForeignImage = yield* outsider.images
            .remove({ params: { ...params, imageId: target.imageId } })
            .pipe(Effect.flip);

          const mixedImageResponse = yield* Effect.promise(() =>
            fetch(`${APP_URL}/images/${own.organizationId}/${target.imageId}`)
          );

          const mixedImageHeadResponse = yield* Effect.promise(() =>
            fetch(`${APP_URL}/images/${own.organizationId}/${target.imageId}`, {
              method: "HEAD",
            })
          );

          const validImageResponse = yield* Effect.promise(() =>
            fetch(
              `${APP_URL}/images/${target.organizationId}/${target.imageId}`
            )
          );

          const validImageHeadResponse = yield* Effect.promise(() =>
            fetch(
              `${APP_URL}/images/${target.organizationId}/${target.imageId}`,
              { method: "HEAD" }
            )
          );

          assert.strictEqual(revokeForeignKey._tag, "ApiKeyNotFound");
          assert.strictEqual(removeForeignImage._tag, "ImageNotFound");
          assert.strictEqual(mixedImageResponse.status, 404);
          assert.strictEqual(mixedImageHeadResponse.status, 404);
          assert.strictEqual(validImageResponse.status, 200);
          assert.strictEqual(validImageHeadResponse.status, 200);
          assert.strictEqual(
            validImageResponse.headers.get("x-content-type-options"),
            "nosniff"
          );
          assert.strictEqual(
            validImageHeadResponse.headers.get("x-content-type-options"),
            "nosniff"
          );

          const ownerKeys = yield* owner.apiKeys.list({
            params: { organizationId: target.organizationId },
          });

          assert.strictEqual(ownerKeys[0]?.id, target.apiKeyId);
          assert.isNull(ownerKeys[0]?.revokedAt);

          const ownerImages = yield* owner.images.list({
            params: { organizationId: target.organizationId },
            query: {},
          });

          assert.deepStrictEqual(
            ownerImages.items.map((image) => image.id),
            [target.imageId]
          );

          const getForeignTemplate = yield* Effect.flip(
            outsider.templates.get({
              params: {
                organizationId: own.organizationId,
                templateId: target.templateId,
              },
            })
          );

          const updateForeignTemplate = yield* Effect.flip(
            outsider.templates.update({
              params: {
                organizationId: own.organizationId,
                templateId: target.templateId,
              },
              payload: {
                format: "html",
                html: "<p>Hijacked</p>",
                name: "Hijacked",
              },
            })
          );

          const removeForeignTemplate = yield* Effect.flip(
            outsider.templates.remove({
              params: {
                organizationId: own.organizationId,
                templateId: target.templateId,
              },
            })
          );

          const campaignFromForeignTemplate = yield* Effect.flip(
            outsider.templates.createCampaign({
              params: {
                organizationId: own.organizationId,
                templateId: target.templateId,
              },
              payload: {
                excludedListIds: [],
                from: { email: "intruder@example.com" },
                listIds: [own.listId],
                providerConnectionId: own.providerConnectionId,
                subject: "Hijacked",
              },
            })
          );

          const campaignFromOwnTemplateWithForeignList = yield* Effect.flip(
            outsider.templates.createCampaign({
              params: {
                organizationId: own.organizationId,
                templateId: own.templateId,
              },
              payload: {
                excludedListIds: [],
                from: { email: "intruder@example.com" },
                listIds: [target.listId],
                providerConnectionId: own.providerConnectionId,
                subject: "Foreign list",
              },
            })
          );

          const campaignFromOwnTemplateWithForeignConnection =
            yield* Effect.flip(
              outsider.templates.createCampaign({
                params: {
                  organizationId: own.organizationId,
                  templateId: own.templateId,
                },
                payload: {
                  excludedListIds: [],
                  from: { email: "intruder@example.com" },
                  listIds: [own.listId],
                  providerConnectionId: target.providerConnectionId,
                  subject: "Foreign connection",
                },
              })
            );

          assert.strictEqual(getForeignTemplate._tag, "TemplateNotFound");
          assert.strictEqual(updateForeignTemplate._tag, "TemplateNotFound");
          assert.strictEqual(removeForeignTemplate._tag, "TemplateNotFound");
          assert.strictEqual(
            campaignFromForeignTemplate._tag,
            "TemplateNotFound"
          );
          assert.strictEqual(
            campaignFromOwnTemplateWithForeignList._tag,
            "ListNotFound"
          );
          assert.strictEqual(
            campaignFromOwnTemplateWithForeignConnection._tag,
            "ProviderConnectionNotFound"
          );
        })
    );

    test.effect(
      "never records open or click tracking events when a signed token mixes another Organization's IDs",
      () =>
        Effect.gen(function* foreignTrackingTokens() {
          const { own, target } = yield* IsolationFixtures;
          const fetch = yield* AppFetch;
          const sql = yield* SqlClient.SqlClient;

          yield* sql`
            insert into campaign_recipients (organization_id, campaign_id, contact_id, email, batch, status)
            values
              (${target.organizationId}, ${target.campaignId}, ${target.contactId}, ${target.contactEmail}, 0, 'sent'),
              (${own.organizationId}, ${own.campaignId}, ${own.contactId}, ${own.contactEmail}, 0, 'sent')
          `;

          const mixed = [
            {
              campaignId: target.campaignId,
              contactId: target.contactId,
              organizationId: own.organizationId,
            },
            {
              campaignId: own.campaignId,
              contactId: target.contactId,
              organizationId: own.organizationId,
            },
            {
              campaignId: target.campaignId,
              contactId: own.contactId,
              organizationId: own.organizationId,
            },
            {
              campaignId: own.campaignId,
              contactId: target.contactId,
              organizationId: target.organizationId,
            },
          ];

          const tokenLayer = signedTokensLayer(TEST_ENCRYPTION_KEYS);

          for (const ids of mixed) {
            const openToken = yield* signOpenToken(ids).pipe(
              Effect.provide(tokenLayer)
            );

            const clickToken = yield* signClickToken({
              ...ids,
              url: "https://example.com/cross-org",
            }).pipe(Effect.provide(tokenLayer));

            const openResponse = yield* Effect.promise(() =>
              fetch(`${APP_URL}/t/o?token=${encodeURIComponent(openToken)}`)
            );

            const clickResponse = yield* Effect.promise(() =>
              fetch(`${APP_URL}/t/c?token=${encodeURIComponent(clickToken)}`, {
                redirect: "manual",
              })
            );

            assert.strictEqual(openResponse.status, 200);
            assert.strictEqual(
              openResponse.headers.get("content-security-policy"),
              API_CSP
            );
            assert.strictEqual(
              openResponse.headers.get("x-content-type-options"),
              "nosniff"
            );
            assert.strictEqual(
              openResponse.headers.get("x-frame-options"),
              "DENY"
            );
            assert.strictEqual(
              openResponse.headers.get("referrer-policy"),
              "no-referrer"
            );
            assert.strictEqual(clickResponse.status, 302);
            assertPublicPageHeaders(clickResponse.headers);
          }

          const events = yield* sql<{ readonly count: string }>`
            select count(*)::text as count
            from delivery_events
            where organization_id in (${own.organizationId}, ${target.organizationId})
              and kind in ('opened', 'clicked')
          `;

          const totals = yield* sql<{ readonly count: string }>`
            select count(*)::text as count
            from campaign_totals
            where organization_id in (${own.organizationId}, ${target.organizationId})
              and (opened > 0 or clicked > 0)
          `;

          const engagement = yield* sql<{ readonly count: string }>`
            select count(*)::text as count
            from contact_engagement
            where organization_id in (${own.organizationId}, ${target.organizationId})
              and (opened_count > 0 or clicked_count > 0)
          `;

          assert.strictEqual(events[0]?.count, "0");
          assert.strictEqual(totals[0]?.count, "0");
          assert.strictEqual(engagement[0]?.count, "0");

          const validOpenToken = yield* signOpenToken({
            campaignId: target.campaignId,
            contactId: target.contactId,
            organizationId: target.organizationId,
          }).pipe(Effect.provide(tokenLayer));

          const validClickToken = yield* signClickToken({
            campaignId: target.campaignId,
            contactId: target.contactId,
            organizationId: target.organizationId,
            url: "https://example.com/cross-org",
          }).pipe(Effect.provide(tokenLayer));

          const validOpenResponse = yield* Effect.promise(() =>
            fetch(`${APP_URL}/t/o?token=${encodeURIComponent(validOpenToken)}`)
          );

          const validClickResponse = yield* Effect.promise(() =>
            fetch(
              `${APP_URL}/t/c?token=${encodeURIComponent(validClickToken)}`,
              { redirect: "manual" }
            )
          );

          assert.strictEqual(validOpenResponse.status, 200);
          assert.strictEqual(
            validOpenResponse.headers.get("content-security-policy"),
            API_CSP
          );
          assert.strictEqual(validClickResponse.status, 302);
          assert.strictEqual(
            validClickResponse.headers.get("location"),
            "https://example.com/cross-org"
          );
          assertPublicPageHeaders(validClickResponse.headers);

          const recordedEvents = yield* sql<{
            readonly count: string;
            readonly kind: string;
          }>`
            select kind, count(*)::text as count
            from delivery_events
            where organization_id = ${target.organizationId}
              and campaign_id = ${target.campaignId}
              and contact_id = ${target.contactId}
              and kind in ('opened', 'clicked')
            group by kind
            order by kind
          `;

          assert.deepStrictEqual(recordedEvents, [
            { count: "1", kind: "clicked" },
            { count: "1", kind: "opened" },
          ]);
        })
    );

    test.effect(
      "rejects mixed-Organization ses-notifications signed tokens with 404",
      () =>
        Effect.gen(function* foreignSesNotificationTokens() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;

          const targetOrg = yield* owner.organizations.create({
            payload: { name: "SES Target Org" },
          });

          const ownOrg = yield* outsider.organizations.create({
            payload: { name: "SES Own Org" },
          });

          const targetConn = yield* owner.providerConnections.create({
            params: { organizationId: targetOrg.id },
            payload: SES_ACCOUNT,
          });

          const ownConn = yield* outsider.providerConnections.create({
            params: { organizationId: ownOrg.id },
            payload: SES_ACCOUNT,
          });

          const tokenLayer = signedTokensLayer(TEST_ENCRYPTION_KEYS);

          const mixedPairs = [
            `${ownOrg.id}.${targetConn.id}`,
            `${targetOrg.id}.${ownConn.id}`,
          ];

          for (const payload of mixedPairs) {
            const token = yield* Effect.gen(function* signSesToken() {
              const tokens = yield* SignedTokens;

              return yield* tokens.sign("ses-notifications", payload);
            }).pipe(Effect.provide(tokenLayer));

            const status = yield* postSignedSns(
              `${APP_URL}/api/webhooks/ses?token=${encodeURIComponent(token)}`,
              notification(sesBounce("ses-cross-org", "Permanent"))
            );

            assert.strictEqual(status, 404);
          }

          const validToken = yield* Effect.gen(function* signValidSesToken() {
            const tokens = yield* SignedTokens;

            return yield* tokens.sign(
              "ses-notifications",
              `${targetOrg.id}.${targetConn.id}`
            );
          }).pipe(Effect.provide(tokenLayer));

          const validStatus = yield* postSignedSns(
            `${APP_URL}/api/webhooks/ses?token=${encodeURIComponent(validToken)}`,
            notification(sesBounce("ses-cross-org-valid", "Permanent"))
          );

          assert.strictEqual(validStatus, 200);
        })
    );
  }
);
