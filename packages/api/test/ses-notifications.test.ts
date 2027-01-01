import { assert, layer } from "@effect/vitest";
import {
  DeliveryFeedback,
  Organizations,
  ProviderConnections,
  ProviderSetupSessions,
  Queue,
  SesNotifications,
  SignedTokens,
  signedTokensLayer,
  SnsUnreachable,
  SystemMailer,
} from "@repo/core";
import { SesOutbox } from "@repo/core/testing";
import { OrganizationIdSchema, ProviderConnectionIdSchema } from "@repo/domain";
import type { SuppressionReason } from "@repo/domain";
import { sesBounce, sesComplaint } from "@repo/providers/testing";
import { Effect, Layer, pipe, Redacted } from "effect";
import { HttpRouter } from "effect/http";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { SecurityHeadersMiddleware } from "../src/security-headers.ts";
import { SesWebhookRoutes } from "../src/webhooks/ses.ts";
import type { Owner } from "./campaign-emails.ts";
import { assertWebhookSecurityHeaders } from "./delivery-helpers.ts";
import {
  APP_URL,
  QueueWorker,
  SnsSigner,
  TEST_ENCRYPTION_KEYS,
  TestApp,
} from "./harness.ts";
import {
  nextSnsMessageId,
  notification,
  postSesWebhookBody as postBody,
  postSignedSns as postSigned,
  sesSetup as sesOrganization,
} from "./sns-helpers.ts";
import type { SesOrganization } from "./sns-helpers.ts";

const sendThroughSes = (owner: SesOrganization, emails: readonly string[]) =>
  Effect.gen(function* sendCampaign() {
    const { client, params } = owner;

    yield* pipe(
      emails,
      Effect.forEach((email) =>
        client.contacts
          .create({ params, payload: { email, listIds: [owner.listId] } })
          .pipe(Effect.ignore)
      )
    );

    const subject = `SES ${nextSnsMessageId()}`;

    const campaign = yield* client.campaigns.create({
      params,
      payload: {
        excludedListIds: [],
        from: { email: "news@acme.example" },
        html: "<p>Hello!</p>",
        listIds: [owner.listId],
        providerConnectionId: owner.connectionId,
        subject,
      },
    });

    yield* client.campaigns.send({
      params: { ...params, campaignId: campaign.id },
    });
    // WARNING: the suite's test clock is frozen, so a batch waiting for a send slot on it would never send its second email.
    yield* TestClock.withLive((yield* QueueWorker).deliverAll);

    // WARNING: the recording SES Provider numbers every email it's sent in the test app, `ses-1` onwards.
    const messageIds = new Map(
      (yield* (yield* SesOutbox).sent).flatMap(({ email }, index) =>
        email.subject === subject
          ? [[email.to, `ses-${index + 1}`] as const]
          : []
      )
    );

    return {
      campaignId: campaign.id,
      messageIdOf: (email: string) => messageIds.get(email) ?? "not sent",
    };
  });

const sendConfirmationThroughSes = (owner: SesOrganization, email: string) =>
  Effect.gen(function* sendConfirmation() {
    const { client, params } = owner;
    const subject = `Confirm ${nextSnsMessageId()}`;

    const list = yield* client.lists.create({
      params,
      payload: {
        confirmationEmail: {
          providerConnectionId: owner.connectionId,
          subject,
        },
        doubleOptIn: true,
        name: `Double opt-in ${nextSnsMessageId()}`,
      },
    });

    const existing = (yield* client.contacts.list({
      params,
      query: { search: email },
    })).contacts.find(
      (contact) => contact.email.toLowerCase() === email.toLowerCase()
    );

    yield* existing === undefined
      ? client.contacts.create({
          params,
          payload: { email, listIds: [list.id] },
        })
      : client.lists.addContacts({
          params: { ...params, listId: list.id },
          payload: { contactIds: [existing.id] },
        });

    // WARNING: the suite's test clock is frozen, so a send waiting for a send slot on it would never proceed.
    yield* TestClock.withLive((yield* QueueWorker).deliverAll);

    const sent = yield* (yield* SesOutbox).sent;

    const index = sent.findIndex(
      ({ email: outgoing }) =>
        outgoing.to === email && outgoing.subject === subject
    );

    assert.isAtLeast(index, 0);

    return `ses-${index + 1}`;
  });

const DAY_MS = 86_400_000;

const RECIPIENTS_AT_ONCE = [1, 2, 3, 4, 5, 6, 7, 8];

const QUOTES_NEAR_SNS_LIMIT = 120_000;

const OVER_ONE_MIB = 1024 * 1024 + 1;

const EIGHT_DAYS_AGO = new Date(Date.now() - 8 * DAY_MS);

const suppressionsOf = ({ client, params }: Owner) =>
  client.suppressions
    .list({ params, query: {} })
    .pipe(
      Effect.map((page) =>
        page.suppressions.map(
          ({ email, reason }) =>
            [email ?? "", reason] satisfies readonly [string, SuppressionReason]
        )
      )
    );

layer(TestApp, { timeout: "2 minutes" })(
  "SES bounces and complaints",
  (test) => {
    test.effect(
      "gives an SES connection a notifications URL, and an SMTP one none",
      () =>
        Effect.gen(function* notificationsUrl() {
          const owner = yield* sesOrganization;
          const { client, params } = owner;

          const smtp = yield* client.providerConnections.create({
            params,
            payload: {
              from: { email: "hello@acme.example" },
              name: "Postmark",
              smtp: {
                host: "smtp.example.com",
                port: 587,
                security: "starttls",
              },
            },
          });

          const refused = yield* client.providerConnections
            .sesNotificationsUrl({
              params: { ...params, providerConnectionId: smtp.id },
            })
            .pipe(Effect.flip);

          assert.match(
            owner.url,
            /^http:\/\/mailquilt\.test\/api\/webhooks\/ses\?token=[\w.-]+$/u
          );
          assert.strictEqual(refused._tag, "ProviderConnectionNotFound");
        })
    );

    test.effect(
      "confirms the SNS subscription a notifications URL is given and ignores replayed confirmations",
      () =>
        Effect.gen(function* confirm() {
          const { client, connectionId, params, url } = yield* sesOrganization;
          const signer = yield* SnsSigner;

          const subscribeUrl = `https://sns.eu-west-1.amazonaws.com/?Action=ConfirmSubscription&Token=${nextSnsMessageId()}`;

          const confirmation = {
            Message: "You have chosen to subscribe to the topic.",
            MessageId: nextSnsMessageId(),
            SubscribeURL: subscribeUrl,
            Timestamp: new Date().toISOString(),
            Token: "2336412f37",
            Type: "SubscriptionConfirmation" as const,
          };

          const firstStatus = yield* postSigned(url, confirmation);
          const replayStatus = yield* postSigned(url, confirmation);
          const listed = yield* client.providerConnections.list({ params });
          const connection = listed.find((item) => item.id === connectionId);

          assert.strictEqual(firstStatus, 200);
          assert.strictEqual(replayStatus, 200);
          assert.strictEqual(
            signer.fetched.filter((fetched) => fetched === subscribeUrl).length,
            1
          );
          assert.strictEqual(connection?.provider, "ses");

          if (connection?.provider === "ses") {
            assert.isNotNull(connection.ses.snsConfirmedAt);
          }
        })
    );

    test.effect(
      "preserves snsConfirmedAt on a benign SES edit and resets it when configurationSetName, credentials, or region change",
      () =>
        Effect.gen(function* snsConfirmationLifecycle() {
          const { client, connectionId, params, url } = yield* sesOrganization;

          const connectionParams = {
            ...params,
            providerConnectionId: connectionId,
          };

          const confirmSns = () =>
            postSigned(url, {
              Message: "You have chosen to subscribe to the topic.",
              MessageId: nextSnsMessageId(),
              SubscribeURL: `https://sns.eu-west-1.amazonaws.com/?Action=ConfirmSubscription&Token=${nextSnsMessageId()}`,
              Timestamp: new Date().toISOString(),
              Token: "2336412f37",
              Type: "SubscriptionConfirmation" as const,
            });

          const readConfirmedAt = () =>
            client.providerConnections.list({ params }).pipe(
              Effect.map((listed) => {
                const found = listed.find((item) => item.id === connectionId);

                return found?.provider === "ses"
                  ? found.ses.snsConfirmedAt
                  : null;
              })
            );

          assert.strictEqual(yield* confirmSns(), 200);
          const initialConfirmedAt = yield* readConfirmedAt();
          assert.isNotNull(initialConfirmedAt);

          yield* client.providerConnections.update({
            params: connectionParams,
            payload: {
              from: { email: "hello@acme.example" },
              name: "Amazon SES (renamed)",
              provider: "ses",
              ses: {
                authMode: "access-key",
                configurationSetName: null,
                region: "eu-west-1",
              },
            },
          });
          assert.deepStrictEqual(yield* readConfirmedAt(), initialConfirmedAt);

          yield* client.providerConnections.update({
            params: connectionParams,
            payload: {
              from: { email: "hello@acme.example" },
              name: "Amazon SES (renamed)",
              provider: "ses",
              ses: {
                authMode: "access-key",
                configurationSetName: "feedback-set",
                region: "eu-west-1",
              },
            },
          });
          assert.isNull(yield* readConfirmedAt());

          assert.strictEqual(yield* confirmSns(), 200);
          assert.isNotNull(yield* readConfirmedAt());

          yield* client.providerConnections.update({
            params: connectionParams,
            payload: {
              credentials: {
                accessKeyId: Redacted.make("TEST_SES_KEY_ROTATED"),
                secretAccessKey: Redacted.make("test-ses-secret-rotated"),
              },
              from: { email: "hello@acme.example" },
              name: "Amazon SES (renamed)",
              provider: "ses",
              ses: {
                authMode: "access-key",
                configurationSetName: "feedback-set",
                region: "eu-west-1",
              },
            },
          });
          assert.isNull(yield* readConfirmedAt());

          assert.strictEqual(yield* confirmSns(), 200);
          assert.isNotNull(yield* readConfirmedAt());

          yield* client.providerConnections.update({
            params: connectionParams,
            payload: {
              credentials: {
                accessKeyId: Redacted.make("TEST_SES_KEY_NEW_REGION"),
                secretAccessKey: Redacted.make("test-ses-secret-new-region"),
              },
              from: { email: "hello@acme.example" },
              name: "Amazon SES (renamed)",
              provider: "ses",
              ses: {
                authMode: "access-key",
                configurationSetName: "feedback-set",
                region: "us-east-1",
              },
            },
          });
          assert.isNull(yield* readConfirmedAt());
        })
    );

    test.effect(
      "Suppresses an address at once when it hard bounces or complains, and records each",
      () =>
        Effect.gen(function* hardBounceAndComplaint() {
          const owner = yield* sesOrganization;
          const sql = yield* SqlClient.SqlClient;

          const sent = yield* sendThroughSes(owner, [
            "gone@example.com",
            "angry@example.com",
            "fine@example.com",
          ]);

          const bounced = yield* postSigned(
            owner.url,
            notification(
              sesBounce(sent.messageIdOf("gone@example.com"), "Permanent")
            )
          );

          const complained = yield* postSigned(
            owner.url,
            notification(sesComplaint(sent.messageIdOf("angry@example.com")))
          );

          const events = yield* sql<{
            kind: string;
            provider_message_id: string;
          }>`
        select kind, provider_message_id from delivery_events
        where campaign_id = ${sent.campaignId} and kind <> 'sent'
        order by kind
      `;

          assert.deepStrictEqual([bounced, complained], [200, 200]);
          assert.sameDeepMembers(
            [...(yield* suppressionsOf(owner))],
            [
              ["gone@example.com", "hard-bounce"],
              ["angry@example.com", "complaint"],
            ]
          );
          assert.deepStrictEqual(
            events.map((event) => [event.kind, event.provider_message_id]),
            [
              ["bounced", sent.messageIdOf("gone@example.com")],
              ["complained", sent.messageIdOf("angry@example.com")],
            ]
          );
        })
    );

    test.effect(
      "Suppresses an address on its third soft bounce within 7 days, not before",
      () =>
        Effect.gen(function* softBounces() {
          const owner = yield* sesOrganization;
          const sql = yield* SqlClient.SqlClient;

          const softBounce = (messageId: string) =>
            postSigned(
              owner.url,
              notification(sesBounce(messageId, "Transient"))
            );

          const first = yield* sendThroughSes(owner, ["full@example.com"]);
          const second = yield* sendThroughSes(owner, ["full@example.com"]);
          const third = yield* sendThroughSes(owner, ["full@example.com"]);
          const fourth = yield* sendThroughSes(owner, ["full@example.com"]);

          assert.strictEqual(
            yield* softBounce(first.messageIdOf("full@example.com")),
            200
          );
          yield* sql`
            update campaign_recipients
            set soft_bounced_at = ${EIGHT_DAYS_AGO}
            where organization_id = ${owner.params.organizationId}
              and campaign_id = ${first.campaignId}
          `;

          assert.strictEqual(
            yield* softBounce(second.messageIdOf("full@example.com")),
            200
          );
          assert.strictEqual(
            yield* softBounce(third.messageIdOf("full@example.com")),
            200
          );

          const afterTwoInAWeek = yield* suppressionsOf(owner);

          assert.strictEqual(
            yield* softBounce(fourth.messageIdOf("full@example.com")),
            200
          );

          assert.deepStrictEqual(afterTwoInAWeek, []);
          assert.deepStrictEqual(yield* suppressionsOf(owner), [
            ["full@example.com", "soft-bounce"],
          ]);
        })
    );

    test.effect("records a message SNS sends twice only once", () =>
      Effect.gen(function* replayed() {
        const owner = yield* sesOrganization;
        const sql = yield* SqlClient.SqlClient;
        const sent = yield* sendThroughSes(owner, ["full@example.com"]);

        const message = notification(
          sesBounce(sent.messageIdOf("full@example.com"), "Transient")
        );

        const statuses = [
          yield* postSigned(owner.url, message),
          yield* postSigned(owner.url, message),
        ];

        const events = yield* sql`
        select 1 from delivery_events where campaign_id = ${sent.campaignId} and kind = 'soft-bounced'
      `;

        assert.deepStrictEqual(statuses, [200, 200]);
        assert.strictEqual(events.length, 1);
      })
    );

    test.effect(
      "records an email's bounce once, however many SNS messages report it",
      () =>
        Effect.gen(function* reportedTwice() {
          const owner = yield* sesOrganization;
          const sql = yield* SqlClient.SqlClient;
          const emails = RECIPIENTS_AT_ONCE.map((n) => `full-${n}@example.com`);
          const sent = yield* sendThroughSes(owner, emails);

          // WARNING: both copies of each bounce are posted at once, so a check that can't see the other's uncommitted event would record it twice.
          const statuses = yield* Effect.all(
            emails.flatMap((email) => {
              const bounce = sesBounce(sent.messageIdOf(email), "Transient");

              return [
                postSigned(owner.url, notification(bounce)),
                postSigned(owner.url, notification(bounce)),
              ];
            }),
            { concurrency: "unbounded" }
          );

          assert.strictEqual(statuses.length, emails.length * 2);
          assert.isTrue(statuses.every((status) => status === 200));

          const events = yield* sql`
          select 1 from delivery_events where campaign_id = ${sent.campaignId} and kind = 'soft-bounced'
        `;

          assert.strictEqual(events.length, emails.length);
        })
    );

    test.effect(
      "records a bounce SNS sends at its largest, and refuses a body larger than any it sends",
      () =>
        Effect.gen(function* sizes() {
          const owner = yield* sesOrganization;
          const signer = yield* SnsSigner;
          const sent = yield* sendThroughSes(owner, ["gone@example.com"]);

          // WARNING: SES's own words can be long and full of quotes, each of which SNS's envelope escapes again, so this body is far over SNS's 256 KB Message limit.
          const message = JSON.stringify({
            ...JSON.parse(
              sesBounce(sent.messageIdOf("gone@example.com"), "Permanent")
            ),
            diagnosticCode: '"'.repeat(QUOTES_NEAR_SNS_LIMIT),
          });

          const body = JSON.stringify(signer.sign(notification(message)));
          const largest = yield* postBody(owner.url, body);
          const tooLarge = yield* postBody(owner.url, "x".repeat(OVER_ONE_MIB));

          assert.isAbove(body.length, 256 * 1024);
          assert.deepStrictEqual([largest, tooLarge], [200, 413]);
          assert.deepStrictEqual(yield* suppressionsOf(owner), [
            ["gone@example.com", "hard-bounce"],
          ]);
        })
    );

    test.effect("refuses a message SNS sent more than an hour ago", () =>
      Effect.gen(function* stale() {
        const owner = yield* sesOrganization;
        const sent = yield* sendThroughSes(owner, ["gone@example.com"]);
        const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000);

        const status = yield* postSigned(
          owner.url,
          notification(
            sesBounce(sent.messageIdOf("gone@example.com"), "Permanent"),
            twoHoursAgo
          )
        );

        assert.strictEqual(status, 403);
        assert.deepStrictEqual(yield* suppressionsOf(owner), []);
      })
    );

    test.effect("refuses a message SNS didn't sign", () =>
      Effect.gen(function* forged() {
        const owner = yield* sesOrganization;
        const signer = yield* SnsSigner;
        const sent = yield* sendThroughSes(owner, ["gone@example.com"]);

        const signed = signer.sign(
          notification(sesBounce("ses-0", "Permanent"))
        );

        const status = yield* postBody(
          owner.url,
          JSON.stringify({
            ...signed,
            Message: sesBounce(
              sent.messageIdOf("gone@example.com"),
              "Permanent"
            ),
          })
        );

        assert.strictEqual(status, 403);
        assert.deepStrictEqual(yield* suppressionsOf(owner), []);
      })
    );

    test.effect(
      "answers 404 to a URL whose token isn't one this install signed for SES notifications",
      () =>
        Effect.gen(function* badToken() {
          const owner = yield* sesOrganization;
          const sent = yield* sendThroughSes(owner, ["gone@example.com"]);
          const [, token = ""] = owner.url.split("token=");
          const [version, body, tag = ""] = token.split(".");
          const changed = `${version}.${body}.${tag.startsWith("A") ? "B" : "A"}${tag.slice(1)}`;

          const message = () =>
            notification(
              sesBounce(sent.messageIdOf("gone@example.com"), "Permanent")
            );

          const wrongPurposeToken = yield* Effect.gen(
            function* signWrongPurpose() {
              const tokens = yield* SignedTokens;

              return yield* tokens.sign(
                "unsubscribe",
                `${owner.params.organizationId}.${owner.connectionId}`
              );
            }
          ).pipe(Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS)));

          const statuses = [
            yield* postSigned(
              `${APP_URL}/api/webhooks/ses?token=${changed}`,
              message()
            ),
            yield* postSigned(`${APP_URL}/api/webhooks/ses`, message()),
            yield* postSigned(
              `${APP_URL}/api/webhooks/ses?token=${encodeURIComponent(wrongPurposeToken)}`,
              message()
            ),
          ];

          assert.deepStrictEqual(statuses, [404, 404, 404]);
          assert.deepStrictEqual(yield* suppressionsOf(owner), []);
        })
    );

    test.effect("answers 404 once the connection is deleted", () =>
      Effect.gen(function* deleted() {
        const owner = yield* sesOrganization;
        const { client, params } = owner;
        const sent = yield* sendThroughSes(owner, ["gone@example.com"]);

        yield* client.providerConnections.delete({
          params: { ...params, providerConnectionId: owner.connectionId },
        });

        const status = yield* postSigned(
          owner.url,
          notification(
            sesBounce(sent.messageIdOf("gone@example.com"), "Permanent")
          )
        );

        assert.strictEqual(status, 404);
        assert.deepStrictEqual(yield* suppressionsOf(owner), []);
      })
    );

    test.effect(
      "ignores feedback about an email its Organization didn't send",
      () =>
        Effect.gen(function* anotherOrganizationsEmail() {
          const victim = yield* sesOrganization;
          const other = yield* sesOrganization;
          const sent = yield* sendThroughSes(victim, ["gone@example.com"]);

          const status = yield* postSigned(
            other.url,
            notification(
              sesBounce(sent.messageIdOf("gone@example.com"), "Permanent")
            )
          );

          assert.strictEqual(status, 200);
          assert.deepStrictEqual(yield* suppressionsOf(victim), []);
          assert.deepStrictEqual(yield* suppressionsOf(other), []);
        })
    );

    test.effect(
      "Suppresses an address on a double opt-in confirmation hard bounce or complaint without touching Campaign totals",
      () =>
        Effect.gen(function* confirmationHardBounceAndComplaint() {
          const owner = yield* sesOrganization;
          const sql = yield* SqlClient.SqlClient;

          const bouncedId = yield* sendConfirmationThroughSes(
            owner,
            "bounced-confirm@example.com"
          );

          const complainedId = yield* sendConfirmationThroughSes(
            owner,
            "complained-confirm@example.com"
          );

          const bounceNotice = notification(sesBounce(bouncedId, "Permanent"));

          const statuses = [
            yield* postSigned(owner.url, bounceNotice),
            yield* postSigned(owner.url, bounceNotice),
            yield* postSigned(
              owner.url,
              notification(sesBounce(bouncedId, "Permanent"))
            ),
            yield* postSigned(
              owner.url,
              notification(sesComplaint(complainedId))
            ),
          ];

          const totals = yield* sql`
            select 1 from campaign_totals
            where organization_id = ${owner.params.organizationId}
          `;

          const events = yield* sql`
            select 1 from delivery_events
            where organization_id = ${owner.params.organizationId}
          `;

          assert.deepStrictEqual(statuses, [200, 200, 200, 200]);
          assert.sameDeepMembers(
            [...(yield* suppressionsOf(owner))],
            [
              ["bounced-confirm@example.com", "hard-bounce"],
              ["complained-confirm@example.com", "complaint"],
            ]
          );
          assert.lengthOf(totals, 0);
          assert.lengthOf(events, 0);
        })
    );

    test.effect(
      "Suppresses an address on its third soft bounce within 7 days across double opt-in confirmation emails and Campaigns",
      () =>
        Effect.gen(function* confirmationSoftBounces() {
          const owner = yield* sesOrganization;
          const sql = yield* SqlClient.SqlClient;

          const softBounce = (messageId: string) =>
            postSigned(
              owner.url,
              notification(sesBounce(messageId, "Transient"))
            );

          const first = yield* sendConfirmationThroughSes(
            owner,
            "soft-confirm@example.com"
          );

          const second = yield* sendConfirmationThroughSes(
            owner,
            "soft-confirm@example.com"
          );

          const third = yield* sendConfirmationThroughSes(
            owner,
            "soft-confirm@example.com"
          );

          const fourth = yield* sendConfirmationThroughSes(
            owner,
            "soft-confirm@example.com"
          );

          assert.strictEqual(yield* softBounce(first), 200);
          yield* sql`
            update confirmation_deliveries
            set soft_bounced_at = ${EIGHT_DAYS_AGO}
            where organization_id = ${owner.params.organizationId}
              and provider_message_id = ${first}
          `;

          assert.strictEqual(yield* softBounce(second), 200);
          assert.strictEqual(yield* softBounce(second), 200);
          assert.strictEqual(yield* softBounce(third), 200);

          const afterTwoInAWeek = yield* suppressionsOf(owner);

          assert.strictEqual(yield* softBounce(fourth), 200);

          assert.deepStrictEqual(afterTwoInAWeek, []);
          assert.deepStrictEqual(yield* suppressionsOf(owner), [
            ["soft-confirm@example.com", "soft-bounce"],
          ]);

          const mixedCampaign = yield* sendThroughSes(owner, [
            "mixed-soft@example.com",
          ]);

          const mixedConfirmOne = yield* sendConfirmationThroughSes(
            owner,
            "mixed-soft@example.com"
          );

          const mixedConfirmTwo = yield* sendConfirmationThroughSes(
            owner,
            "mixed-soft@example.com"
          );

          assert.strictEqual(yield* softBounce(mixedConfirmOne), 200);
          assert.strictEqual(yield* softBounce(mixedConfirmTwo), 200);
          assert.deepStrictEqual(yield* suppressionsOf(owner), [
            ["soft-confirm@example.com", "soft-bounce"],
          ]);

          assert.strictEqual(
            yield* softBounce(
              mixedCampaign.messageIdOf("mixed-soft@example.com")
            ),
            200
          );
          assert.sameDeepMembers(
            [...(yield* suppressionsOf(owner))],
            [
              ["soft-confirm@example.com", "soft-bounce"],
              ["mixed-soft@example.com", "soft-bounce"],
            ]
          );
        })
    );

    test.effect(
      "ignores feedback about another Organization's double opt-in confirmation email",
      () =>
        Effect.gen(function* anotherOrganizationsConfirmationEmail() {
          const victim = yield* sesOrganization;
          const other = yield* sesOrganization;

          const confirmationMessageId = yield* sendConfirmationThroughSes(
            victim,
            "gone-confirm@example.com"
          );

          const status = yield* postSigned(
            other.url,
            notification(sesBounce(confirmationMessageId, "Permanent"))
          );

          assert.strictEqual(status, 200);
          assert.deepStrictEqual(yield* suppressionsOf(victim), []);
          assert.deepStrictEqual(yield* suppressionsOf(other), []);
        })
    );

    test.effect(
      "returns 502 with webhook security headers when SNS cannot be reached",
      () =>
        Effect.gen(function* snsUnreachableReturns502() {
          const orgId = OrganizationIdSchema.make(
            "org_01h455vb4pex5vsknk084sn02q"
          );

          const connId = ProviderConnectionIdSchema.make(
            "pcn_01h455vb4pex5vsknk084sn02q"
          );

          const tokensLayer = signedTokensLayer(TEST_ENCRYPTION_KEYS);

          const token = yield* Effect.gen(function* signSesToken() {
            const tokens = yield* SignedTokens;

            return yield* tokens.sign(
              "ses-notifications",
              `${orgId}.${connId}`
            );
          }).pipe(Effect.provide(tokensLayer));

          const deps = Layer.mergeAll(
            tokensLayer,
            Layer.mock(DeliveryFeedback, {}),
            Layer.mock(Organizations, {}),
            Layer.mock(ProviderSetupSessions, {}),
            Layer.mock(Queue, {}),
            Layer.mock(SystemMailer, {}),
            Layer.mock(ProviderConnections, {
              existsSesConnection: () => Effect.succeed(true),
            }),
            Layer.mock(SesNotifications, {
              read: () =>
                Effect.fail(
                  new SnsUnreachable({
                    detail: "SNS signing certificate fetch timed out",
                  })
                ),
            })
          );

          const ctx = yield* Layer.build(deps);

          const { dispose, handler } = HttpRouter.toWebHandler(
            Layer.mergeAll(SesWebhookRoutes, SecurityHeadersMiddleware)
          );

          try {
            const response = yield* Effect.promise(() =>
              handler(
                new Request(
                  `${APP_URL}/api/webhooks/ses?token=${encodeURIComponent(token)}`,
                  {
                    body: JSON.stringify({ Type: "Notification" }),
                    headers: { "content-type": "text/plain; charset=UTF-8" },
                    method: "POST",
                  }
                ),
                ctx
              )
            );

            assert.strictEqual(response.status, 502);
            assertWebhookSecurityHeaders(response.headers);
            assert.include(
              yield* Effect.promise(() => response.text()),
              "SNS couldn't be reached"
            );
          } finally {
            yield* Effect.promise(() => dispose());
          }
        })
    );
  }
);
