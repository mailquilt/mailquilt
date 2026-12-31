import { assert, describe, it } from "@effect/vitest";
import {
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import type { OutboundWebhookEvent } from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";
import { Base64 } from "effect/encoding";

import { DeliveryFeedback } from "../../delivery/delivery-feedback.ts";
import type {
  AppliedDeliveryFeedbackOutcome,
  DeliveryFeedbackBatchItem,
} from "../../delivery/delivery-feedback.ts";
import { SystemMailer } from "../../instance/system-mailer.ts";
import { CurrentOrganization } from "../../organizations/current-organization.ts";
import { Organizations } from "../../organizations/organizations.ts";
import { OutboundWebhooks } from "../../outbound-webhooks/outbound-webhooks.ts";
import type { OutboundWebhookPayload } from "../../outbound-webhooks/outbound-webhooks.ts";
import { Queue } from "../../queue/queue.ts";
import type { QueueMessage } from "../../queue/queue.ts";
import { Scheduler } from "../../queue/scheduler.ts";
import { signedTokensLayer } from "../../security/signed-tokens.ts";
import { encodeUtf8 } from "../../shared/utf8.ts";
import { ProviderConnections } from "../provider-connections.ts";
import { ImapClient } from "./imap-client.ts";
import {
  dispatchDueSmtpBouncePolls,
  pollSmtpBounceMailbox,
  SmtpBounceMailboxes,
} from "./smtp-bounce-mailboxes.ts";
import type {
  DueSmtpBouncePoll,
  DueSmtpBouncePollCursor,
} from "./smtp-bounce-mailboxes.ts";
import {
  signSmtpFeedbackToken,
  SMTP_FEEDBACK_HEADER,
} from "./smtp-feedback-token.ts";
import {
  buildSmtpBounceEnvelope,
  extractVerpTokenFromAddress,
} from "./smtp-verp.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const CONTACT_1 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const CONTACT_2 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02r");

const CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const KEY_1 = `1:${Base64.encode(new Uint8Array(32).fill(7))}`;
const TOKENS_LAYER = signedTokensLayer(Redacted.make(KEY_1));

const makeDsnBytes = (recipient: string, feedbackToken: string) =>
  encodeUtf8(
    [
      "From: Mail Delivery Subsystem <mailer-daemon@mx.example.com>",
      "To: bounces@acme.example",
      "Subject: Delivery Status Notification (Failure)",
      'Content-Type: multipart/report; report-type=delivery-status; boundary="b1"',
      "",
      "--b1",
      "Content-Type: text/plain",
      "",
      "Delivery failed.",
      "--b1",
      "Content-Type: message/delivery-status",
      "",
      "Reporting-MTA: dns; mx.example.com",
      "",
      `Final-Recipient: rfc822; ${recipient}`,
      "Action: failed",
      "Status: 5.1.1",
      "",
      "--b1",
      "Content-Type: text/rfc822-headers",
      "",
      `${SMTP_FEEDBACK_HEADER}: ${feedbackToken}`,
      "Message-ID: <orig@acme.example>",
      "",
      "--b1--",
      "",
    ].join("\r\n")
  );

const makeConnId = (index: number) =>
  ProviderConnectionIdSchema.make(
    `pcn_01h455vb4pex5vsknk${String(index).padStart(8, "0")}`
  );

const compareAfterDueCursor = (
  entry: DueSmtpBouncePoll,
  after: DueSmtpBouncePollCursor
) => {
  const entryAt = entry.nextPollAt ?? null;

  if (after.nextPollAt === null) {
    if (entryAt === null) {
      return entry.providerConnectionId > after.providerConnectionId;
    }

    return true;
  }

  if (entryAt === null) {
    return false;
  }

  const entryMs = DateTime.toEpochMillis(entryAt);
  const afterMs = DateTime.toEpochMillis(after.nextPollAt);

  return (
    entryMs > afterMs ||
    (entryMs === afterMs &&
      entry.providerConnectionId > after.providerConnectionId)
  );
};

const makeOrderedDueStore = (total: number) => {
  const baseMs = DateTime.toEpochMillis(
    DateTime.makeUnsafe("2026-12-20T00:00:00Z")
  );

  const entries: readonly DueSmtpBouncePoll[] = Array.from(
    { length: total },
    (_, idx) => ({
      nextPollAt:
        idx < 50
          ? null
          : DateTime.makeUnsafe(baseMs + Math.floor(idx / 10) * 1000),
      organizationId: ORG_ID,
      providerConnectionId: makeConnId(idx),
    })
  );

  return (
    _now: DateTime.Utc,
    limit: number,
    after?: DueSmtpBouncePollCursor
  ) => {
    const filtered =
      after === undefined
        ? entries
        : entries.filter((entry) => compareAfterDueCursor(entry, after));

    return Effect.succeed(filtered.slice(0, limit));
  };
};

describe("SMTP IMAP bounce mailbox polling and due-poll pagination", () => {
  it.effect(
    "persists correlated IMAP bounce items in one DeliveryFeedback.recordBatch transaction and notifies owners on auto-pause",
    () =>
      Effect.gen(function* batchesImapBouncePersistence() {
        const token1 = yield* signSmtpFeedbackToken(ORG_ID, {
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_1,
          kind: "campaign",
        });

        const token2 = yield* signSmtpFeedbackToken(ORG_ID, {
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_2,
          kind: "campaign",
        });

        let singleRecordCalls = 0;
        const recordedBatches: (readonly DeliveryFeedbackBatchItem[])[] = [];
        const sentAlerts: string[] = [];
        let cursorUpdatedTo: number | null = null;

        const result = yield* pollSmtpBounceMailbox(CONN_ID).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              Layer.mock(Organizations, {
                isSuspended: Effect.succeed(false),
                ownerEmails: Effect.succeed({
                  organizationName: "Acme",
                  ownerEmails: ["owner@acme.example"],
                }),
              }),
              Layer.mock(SmtpBounceMailboxes, {
                loadWithCredentials: () =>
                  Effect.succeed(
                    Option.some({
                      consecutiveFailures: 0,
                      credentials: {
                        password: Redacted.make("imap-pass"),
                        username: Redacted.make("bounces@acme.example"),
                      },
                      folder: "INBOX",
                      host: "imap.acme.example",
                      lastUid: 10,
                      port: 993,
                      returnPath: null,
                      security: "tls" as const,
                      uidValidity: 42,
                      useVerp: false,
                    })
                  ),
                recordPollSuccess: (input) =>
                  Effect.sync(() => {
                    cursorUpdatedTo = input.lastUid;
                  }),
              }),
              Layer.mock(ImapClient, {
                fetchNew: () =>
                  Effect.succeed({
                    hasMore: false,
                    highestSeenUid: 13,
                    messages: [
                      {
                        oversized: false,
                        raw: makeDsnBytes("ada@example.com", token1),
                        uid: 11,
                      },
                      {
                        oversized: true,
                        raw: new Uint8Array(0),
                        uid: 12,
                      },
                      {
                        oversized: false,
                        raw: makeDsnBytes("grace@example.com", token2),
                        uid: 13,
                      },
                    ],
                    uidValidity: 42,
                  }),
              }),
              Layer.mock(DeliveryFeedback, {
                record: () =>
                  Effect.sync(() => {
                    singleRecordCalls += 1;

                    return Option.none();
                  }),
                recordBatch: (items) =>
                  Effect.sync(() => {
                    recordedBatches.push(items);

                    return [
                      {
                        campaignId: CAMPAIGN_ID,
                        campaignSubject: "Spring launch",
                        detail: "Hard bounce rate exceeded 2.0%",
                        reason: "hard-bounce-rate" as const,
                        remaining: 80,
                      },
                    ];
                  }),
              }),
              Layer.mock(ProviderConnections, {}),
              Layer.mock(Queue, { enqueue: () => Effect.void }),
              Layer.mock(SystemMailer, {
                send: (email) =>
                  Effect.sync(() => {
                    sentAlerts.push(email.to);
                  }),
              })
            )
          )
        );

        assert.strictEqual(singleRecordCalls, 0);
        assert.lengthOf(recordedBatches, 1);
        assert.lengthOf(recordedBatches[0] ?? [], 2);
        assert.strictEqual(
          recordedBatches[0]?.[0]?.message.id,
          `smtp-imap:${CONN_ID}:42:11:0`
        );
        assert.strictEqual(
          recordedBatches[0]?.[1]?.message.id,
          `smtp-imap:${CONN_ID}:42:13:0`
        );
        assert.strictEqual(result.processed, 2);
        assert.strictEqual(result.recorded, 2);
        assert.strictEqual(result.skipped, 1);
        assert.strictEqual(cursorUpdatedTo, 13);
        assert.deepStrictEqual(sentAlerts, ["owner@acme.example"]);
      }).pipe(Effect.provide(TOKENS_LAYER))
  );

  it.effect(
    "paginates dispatchDueSmtpBouncePolls past 100 due mailboxes and caps each tick at 1,000",
    () =>
      Effect.gen(function* paginatesDuePolls() {
        const store250 = makeOrderedDueStore(250);
        const enqueued250: QueueMessage[] = [];
        let listCalls250 = 0;

        const dispatched250 = yield* dispatchDueSmtpBouncePolls.pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.mock(SmtpBounceMailboxes, {
                listDueForPolling: (now, limit, after) => {
                  listCalls250 += 1;

                  return store250(now, limit, after);
                },
              }),
              Layer.mock(Queue, {
                enqueue: (messages) =>
                  Effect.sync(() => {
                    enqueued250.push(...messages);
                  }),
              })
            )
          )
        );

        assert.strictEqual(dispatched250, 250);
        assert.strictEqual(listCalls250, 3);
        assert.lengthOf(enqueued250, 250);

        const unique250 = new Set(
          enqueued250.map((msg) =>
            msg._tag === "PollSmtpBounceMailbox" ? msg.providerConnectionId : ""
          )
        );

        assert.strictEqual(unique250.size, 250);

        const store1200 = makeOrderedDueStore(1200);
        const enqueued1200: QueueMessage[] = [];
        let listCalls1200 = 0;

        const dispatched1200 = yield* dispatchDueSmtpBouncePolls.pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.mock(SmtpBounceMailboxes, {
                listDueForPolling: (now, limit, after) => {
                  listCalls1200 += 1;

                  return store1200(now, limit, after);
                },
              }),
              Layer.mock(Queue, {
                enqueue: (messages) =>
                  Effect.sync(() => {
                    enqueued1200.push(...messages);
                  }),
              })
            )
          )
        );

        assert.strictEqual(dispatched1200, 1000);
        assert.strictEqual(listCalls1200, 10);
        assert.lengthOf(enqueued1200, 1000);
      })
  );

  it.effect(
    "reports the actual recorded count from DeliveryFeedback.recordBatchWithCount instead of batchItems.length",
    () =>
      Effect.gen(function* reportsDeduplicatedCount() {
        const token1 = yield* signSmtpFeedbackToken(ORG_ID, {
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_1,
          kind: "campaign",
        });

        const token2 = yield* signSmtpFeedbackToken(ORG_ID, {
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_2,
          kind: "campaign",
        });

        let receivedBatchSize = 0;

        const result = yield* pollSmtpBounceMailbox(CONN_ID).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              Layer.mock(Organizations, {
                isSuspended: Effect.succeed(false),
                ownerEmails: Effect.succeed({
                  organizationName: "Acme",
                  ownerEmails: [],
                }),
              }),
              Layer.mock(SmtpBounceMailboxes, {
                loadWithCredentials: () =>
                  Effect.succeed(
                    Option.some({
                      consecutiveFailures: 0,
                      credentials: {
                        password: Redacted.make("pw"),
                        username: Redacted.make("user"),
                      },
                      folder: "INBOX",
                      host: "imap.example.com",
                      lastUid: 0,
                      port: 993,
                      returnPath: null,
                      security: "tls" as const,
                      uidValidity: 7,
                      useVerp: false,
                    })
                  ),
                recordPollSuccess: () => Effect.void,
              }),
              Layer.mock(ImapClient, {
                fetchNew: () =>
                  Effect.succeed({
                    hasMore: false,
                    highestSeenUid: 20,
                    messages: [
                      {
                        oversized: false,
                        raw: makeDsnBytes("alice@example.com", token1),
                        uid: 19,
                      },
                      {
                        oversized: false,
                        raw: makeDsnBytes("bob@example.com", token2),
                        uid: 20,
                      },
                    ],
                    uidValidity: 7,
                  }),
              }),
              Layer.mock(DeliveryFeedback, {
                recordBatch: () => Effect.die("expected recordBatchWithCount"),
                recordBatchWithCount: (items) =>
                  Effect.sync(() => {
                    receivedBatchSize = items.length;

                    return { autoPaused: [], recordedCount: 1 };
                  }),
              }),
              Layer.mock(ProviderConnections, {}),
              Layer.mock(Queue, { enqueue: () => Effect.void }),
              Layer.mock(SystemMailer, { send: () => Effect.void })
            )
          )
        );

        assert.strictEqual(receivedBatchSize, 2);
        assert.strictEqual(result.processed, 2);
        assert.strictEqual(result.recorded, 1);
      }).pipe(Effect.provide(TOKENS_LAYER))
  );

  it.effect(
    "passes expectedConfig to recordPollSuccess, schedules hasMore continuations with backoff, and stops chaining at MAX_CHAINED_POLLS",
    () =>
      Effect.gen(function* guardsConfigAndCapsChaining() {
        const scheduled: {
          readonly at: DateTime.Utc;
          readonly message: QueueMessage;
        }[] = [];

        const enqueued: QueueMessage[] = [];
        const successConfigs: unknown[] = [];

        const makeLayers = () =>
          Layer.mergeAll(
            Layer.succeed(CurrentOrganization, { id: ORG_ID }),
            Layer.mock(Organizations, {
              isSuspended: Effect.succeed(false),
              ownerEmails: Effect.succeed({
                organizationName: "Acme",
                ownerEmails: [],
              }),
            }),
            Layer.mock(SmtpBounceMailboxes, {
              loadWithCredentials: () =>
                Effect.succeed(
                  Option.some({
                    consecutiveFailures: 0,
                    credentials: {
                      password: Redacted.make("pw"),
                      username: Redacted.make("user"),
                    },
                    folder: "Bounces",
                    host: "imap.example.com",
                    lastUid: 5,
                    port: 993,
                    returnPath: null,
                    security: "tls" as const,
                    uidValidity: 9,
                    useVerp: false,
                  })
                ),
              recordPollSuccess: (input) =>
                Effect.sync(() => {
                  successConfigs.push(input.expectedConfig);
                }),
            }),
            Layer.mock(ImapClient, {
              fetchNew: () =>
                Effect.succeed({
                  hasMore: true,
                  highestSeenUid: 105,
                  messages: [],
                  uidValidity: 9,
                }),
            }),
            Layer.mock(DeliveryFeedback, {}),
            Layer.mock(ProviderConnections, {}),
            Layer.mock(Queue, {
              enqueue: (messages) =>
                Effect.sync(() => {
                  enqueued.push(...messages);
                }),
            }),
            Layer.mock(Scheduler, {
              schedule: (message, at) =>
                Effect.sync(() => {
                  scheduled.push({ at, message });
                }),
            }),
            Layer.mock(SystemMailer, { send: () => Effect.void })
          );

        const first = yield* pollSmtpBounceMailbox(CONN_ID, {
          chainedPollCount: 0,
        }).pipe(Effect.provide(makeLayers()));

        assert.isTrue(first.hasMore);
        assert.deepStrictEqual(successConfigs, [
          {
            folder: "Bounces",
            host: "imap.example.com",
            port: 993,
            security: "tls",
          },
        ]);
        assert.lengthOf(enqueued, 0);
        assert.lengthOf(scheduled, 1);
        assert.strictEqual(scheduled[0]?.message._tag, "PollSmtpBounceMailbox");

        if (scheduled[0]?.message._tag === "PollSmtpBounceMailbox") {
          assert.strictEqual(scheduled[0].message.chainedPollCount, 1);
        }

        const capped = yield* pollSmtpBounceMailbox(CONN_ID, {
          chainedPollCount: 5,
        }).pipe(Effect.provide(makeLayers()));

        assert.isTrue(capped.hasMore);
        assert.lengthOf(scheduled, 1);
        assert.lengthOf(enqueued, 0);
      }).pipe(Effect.provide(TOKENS_LAYER))
  );

  it.effect(
    "marks IMAP DSN feedback items as unauthenticated across VERP, header token, and Message-ID fallback",
    () =>
      Effect.gen(function* marksImapFeedbackUnauthenticated() {
        const txId = TransactionalMessageIdSchema.make(
          "trx_01h455vb4pex5vsknk084sn02q"
        );

        const headerToken = yield* signSmtpFeedbackToken(ORG_ID, {
          kind: "transactional",
          messageId: txId,
        });

        const envelope = yield* buildSmtpBounceEnvelope(
          ORG_ID,
          {
            bounceMailbox: {
              consecutiveFailures: 0,
              createdAt: DateTime.makeUnsafe("2026-12-20T00:00:00Z"),
              folder: "INBOX",
              host: "imap.acme.example",
              lastError: null,
              lastPolledAt: null,
              nextPollAt: null,
              port: 993,
              returnPath: "bounces@acme.example",
              security: "tls" as const,
              updatedAt: DateTime.makeUnsafe("2026-12-20T00:00:00Z"),
              useVerp: true,
            },
            createdAt: DateTime.makeUnsafe("2026-12-20T00:00:00Z"),
            defaultForCampaigns: false,
            defaultForTransactional: true,
            emailsPerMinute: 60,
            from: { email: "noreply@acme.example", name: "Acme" },
            id: CONN_ID,
            name: "SMTP",
            provider: "smtp" as const,
            signsIn: false,
            smtp: {
              host: "smtp.acme.example",
              port: 587,
              security: "starttls" as const,
            },
            webhookConfigured: false,
          },
          { kind: "transactional", messageId: txId }
        );

        assert.isDefined(envelope);
        assert.isNotNull(
          extractVerpTokenFromAddress(envelope ?? "", "bounces@acme.example")
        );

        const verpDsn = encodeUtf8(
          [
            "From: Mail Delivery Subsystem <mailer-daemon@mx.example.com>",
            `To: ${envelope}`,
            "Subject: Delivery Status Notification (Failure)",
            'Content-Type: multipart/report; report-type=delivery-status; boundary="b1"',
            "",
            "--b1",
            "Content-Type: text/plain",
            "",
            "Delivery failed.",
            "--b1",
            "Content-Type: message/delivery-status",
            "",
            "Reporting-MTA: dns; mx.example.com",
            "",
            "Final-Recipient: rfc822; victim@a.example",
            "Action: failed",
            "Status: 5.1.1",
            "",
            "--b1--",
            "",
          ].join("\r\n")
        );

        const messageIdOnlyDsn = encodeUtf8(
          [
            "From: Mail Delivery Subsystem <mailer-daemon@mx.example.com>",
            "To: bounces@acme.example",
            "Subject: Delivery Status Notification (Failure)",
            'Content-Type: multipart/report; report-type=delivery-status; boundary="b1"',
            "",
            "--b1",
            "Content-Type: text/plain",
            "",
            "Delivery failed.",
            "--b1",
            "Content-Type: message/delivery-status",
            "",
            "Reporting-MTA: dns; mx.example.com",
            "",
            "Final-Recipient: rfc822; victim@a.example",
            "Action: failed",
            "Status: 5.1.1",
            "",
            "--b1",
            "Content-Type: text/rfc822-headers",
            "",
            "Message-ID: <shared-multi@acme.example>",
            "",
            "--b1--",
            "",
          ].join("\r\n")
        );

        const recordedBatches: (readonly DeliveryFeedbackBatchItem[])[] = [];

        yield* pollSmtpBounceMailbox(CONN_ID).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              Layer.mock(Organizations, {
                isSuspended: Effect.succeed(false),
                ownerEmails: Effect.succeed({
                  organizationName: "Acme",
                  ownerEmails: [],
                }),
              }),
              Layer.mock(SmtpBounceMailboxes, {
                loadWithCredentials: () =>
                  Effect.succeed(
                    Option.some({
                      consecutiveFailures: 0,
                      credentials: {
                        password: Redacted.make("pw"),
                        username: Redacted.make("user"),
                      },
                      folder: "INBOX",
                      host: "imap.acme.example",
                      lastUid: 0,
                      port: 993,
                      returnPath: "bounces@acme.example",
                      security: "tls" as const,
                      uidValidity: 12,
                      useVerp: true,
                    })
                  ),
                recordPollSuccess: () => Effect.void,
              }),
              Layer.mock(ImapClient, {
                fetchNew: () =>
                  Effect.succeed({
                    hasMore: false,
                    highestSeenUid: 3,
                    messages: [
                      { oversized: false, raw: verpDsn, uid: 1 },
                      {
                        oversized: false,
                        raw: makeDsnBytes("victim@a.example", headerToken),
                        uid: 2,
                      },
                      { oversized: false, raw: messageIdOnlyDsn, uid: 3 },
                    ],
                    uidValidity: 12,
                  }),
              }),
              Layer.mock(DeliveryFeedback, {
                recordBatch: (items) =>
                  Effect.sync(() => {
                    recordedBatches.push(items);

                    return [];
                  }),
              }),
              Layer.mock(ProviderConnections, {}),
              Layer.mock(Queue, { enqueue: () => Effect.void }),
              Layer.mock(SystemMailer, { send: () => Effect.void })
            )
          )
        );

        assert.lengthOf(recordedBatches, 1);

        const items = recordedBatches[0] ?? [];

        assert.lengthOf(items, 3);
        assert.isTrue(
          items.every((item) => item.feedback.unauthenticated === true)
        );
      }).pipe(Effect.provide(TOKENS_LAYER))
  );

  it.effect(
    "uses recordBatchWithOutcomes to emit transactional and email bounce/complaint outbound webhooks and isolates webhook errors",
    () =>
      Effect.gen(function* emitsImapFeedbackWebhooks() {
        const txId = TransactionalMessageIdSchema.make(
          "trx_01h455vb4pex5vsknk084sn02q"
        );

        const token1 = yield* signSmtpFeedbackToken(ORG_ID, {
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_1,
          kind: "campaign",
        });

        const token2 = yield* signSmtpFeedbackToken(ORG_ID, {
          kind: "transactional",
          messageId: txId,
        });

        const appliedOutcomes: readonly AppliedDeliveryFeedbackOutcome[] = [
          {
            campaignId: CAMPAIGN_ID,
            contactId: CONTACT_1,
            kind: "hard-bounce",
            recipientEmail: "alice@example.com",
            source: "campaign",
          },
          {
            kind: "hard-bounce",
            messageId: txId,
            recipientEmail: "bob@example.com",
            source: "transactional",
          },
          {
            kind: "complaint",
            messageId: txId,
            recipientEmail: "carol@example.com",
            source: "transactional",
          },
        ];

        const emitted: {
          readonly event: OutboundWebhookEvent;
          readonly payload: OutboundWebhookPayload;
        }[] = [];

        let outcomesCalls = 0;

        const baseMailboxLayer = (
          webhooksLayer: Layer.Layer<OutboundWebhooks>
        ) =>
          Layer.mergeAll(
            Layer.succeed(CurrentOrganization, { id: ORG_ID }),
            Layer.mock(Organizations, {
              isSuspended: Effect.succeed(false),
              ownerEmails: Effect.succeed({
                organizationName: "Acme",
                ownerEmails: [],
              }),
            }),
            Layer.mock(SmtpBounceMailboxes, {
              loadWithCredentials: () =>
                Effect.succeed(
                  Option.some({
                    consecutiveFailures: 0,
                    credentials: {
                      password: Redacted.make("pw"),
                      username: Redacted.make("user"),
                    },
                    folder: "INBOX",
                    host: "imap.example.com",
                    lastUid: 0,
                    port: 993,
                    returnPath: null,
                    security: "tls" as const,
                    uidValidity: 7,
                    useVerp: false,
                  })
                ),
              recordPollSuccess: () => Effect.void,
            }),
            Layer.mock(ImapClient, {
              fetchNew: () =>
                Effect.succeed({
                  hasMore: false,
                  highestSeenUid: 20,
                  messages: [
                    {
                      oversized: false,
                      raw: makeDsnBytes("alice@example.com", token1),
                      uid: 19,
                    },
                    {
                      oversized: false,
                      raw: makeDsnBytes("bob@example.com", token2),
                      uid: 20,
                    },
                  ],
                  uidValidity: 7,
                }),
            }),
            Layer.mock(DeliveryFeedback, {
              recordBatch: () => Effect.die("expected recordBatchWithOutcomes"),
              recordBatchWithCount: () =>
                Effect.die("expected recordBatchWithOutcomes"),
              recordBatchWithOutcomes: () =>
                Effect.sync(() => {
                  outcomesCalls += 1;

                  return {
                    autoPaused: [],
                    outcomes: appliedOutcomes,
                    recordedCount: appliedOutcomes.length,
                  };
                }),
            }),
            webhooksLayer,
            Layer.mock(ProviderConnections, {}),
            Layer.mock(Queue, { enqueue: () => Effect.void }),
            Layer.mock(SystemMailer, { send: () => Effect.void })
          );

        const result = yield* pollSmtpBounceMailbox(CONN_ID).pipe(
          Effect.provide(
            baseMailboxLayer(
              Layer.mock(OutboundWebhooks, {
                activeSubscribedEvents: (events) =>
                  Effect.succeed(new Set(events)),
                createDeliveriesForEvent: (event, payload) =>
                  Effect.sync(() => {
                    emitted.push({ event, payload });

                    return 1;
                  }),
              })
            )
          )
        );

        assert.strictEqual(outcomesCalls, 1);
        assert.strictEqual(result.recorded, 3);
        assert.deepStrictEqual(
          emitted.map((entry) => entry.event),
          [
            "email.bounced",
            "transactional.bounced",
            "email.bounced",
            "transactional.complained",
            "email.complained",
          ]
        );

        const isolated = yield* pollSmtpBounceMailbox(CONN_ID).pipe(
          Effect.provide(
            baseMailboxLayer(
              Layer.mock(OutboundWebhooks, {
                activeSubscribedEvents: () =>
                  Effect.die(new Error("webhook store unavailable")),
              })
            )
          )
        );

        assert.strictEqual(isolated.recorded, 3);
      }).pipe(Effect.provide(TOKENS_LAYER))
  );
});
