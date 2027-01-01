import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  DeliveryFeedback,
  Sessions,
  TransactionalMessages,
} from "@repo/core";
import {
  ContactIdSchema,
  OrganizationIdSchema,
  SendFailed,
  TransactionalMessageIdSchema,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { Database, DatabaseLive } from "../src/database.ts";
import { loadContactTimeline } from "../src/repositories/contacts/timeline.ts";
import { DeliveryFeedbackLive } from "../src/repositories/delivery-feedback.ts";
import { InstanceLive } from "../src/repositories/instance.ts";
import { MembersLive } from "../src/repositories/members.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { TransactionalMessagesLive } from "../src/repositories/transactional-messages.ts";
import { migratedDatabase, PostgresLive, testCipherLayer } from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_tx_feedback_owner");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const TO_CONTACT = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02a");
const CC_CONTACT = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02b");
const BCC_CONTACT = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02c");
const NOW = DateTime.makeUnsafe("2026-12-27T06:00:00.000Z");

const ownerSessions = Layer.succeed(Sessions, {
  currentUser: Effect.succeed(
    Option.some({
      email: "owner@acme.example",
      id: OWNER_ID,
      instanceAdmin: false,
      ipAddress: Option.none(),
      sessionId: "sess_tx_feedback",
      signedInAt: NOW,
    })
  ),
});

const setupLayer = () =>
  Effect.gen(function* setup() {
    const url = yield* migratedDatabase;
    const pg = PgClient.layer({ url: Redacted.make(url) });
    const database = DatabaseLive.pipe(Layer.provideMerge(pg));

    const authSupport = Layer.mergeAll(
      InstanceLive,
      MembersLive,
      OrganizationsLive,
      RateLimiterLive,
      ownerSessions
    ).pipe(
      Layer.provide(database),
      Layer.provide(testCipherLayer),
      Layer.provide(SecureRandom.layerWebCrypto)
    );

    const repos = Layer.mergeAll(
      DeliveryFeedbackLive,
      TransactionalMessagesLive,
      authSupport
    ).pipe(
      Layer.provideMerge(database),
      Layer.provide(testCipherLayer),
      Layer.provide(SecureRandom.layerWebCrypto)
    );

    return { pg, repos };
  });

const seedBase = Effect.gen(function* seed() {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into users (id, name, email, instance_admin)
    values (${OWNER_ID}, 'Owner', 'owner@acme.example', false)
    on conflict (id) do nothing
  `;

  yield* sql`
    insert into organizations (id, name)
    values (${ORG_ID}, 'Acme Corp')
    on conflict (id) do nothing
  `;

  yield* sql`
    insert into members (id, organization_id, user_id, role)
    values ('mem_01h455vb4pex5vsknk084sn02q', ${ORG_ID}, ${OWNER_ID}, 'owner')
    on conflict (id) do nothing
  `;

  yield* sql`
    insert into contacts (id, organization_id, email)
    values
      (${TO_CONTACT}, ${ORG_ID}, 'victim@acme.example'),
      (${CC_CONTACT}, ${ORG_ID}, 'cc-bouncer@acme.example'),
      (${BCC_CONTACT}, ${ORG_ID}, 'bcc-soft@acme.example')
    on conflict (id) do nothing
  `;
});

const insertTransactionalMessage = (input: {
  readonly bcc?: readonly string[];
  readonly cc?: readonly string[];
  readonly hardBouncedAt?: Date | null;
  readonly id: string;
  readonly providerMessageId: string;
  readonly softBouncedAt?: Date | null;
  readonly status?: "sending" | "sent";
  readonly subject: string;
  readonly to: string;
}) =>
  Effect.gen(function* insertMessage() {
    const sql = yield* SqlClient.SqlClient;
    const status = input.status ?? "sent";
    const cc = input.cc ?? [];
    const bcc = input.bcc ?? [];
    const sentAt = status === "sent" ? new Date("2026-12-27T05:00:00Z") : null;

    yield* sql`
      insert into transactional_messages (
        id,
        organization_id,
        to_email,
        cc_emails,
        bcc_emails,
        from_email,
        subject,
        html,
        text,
        status,
        provider_message_id,
        sent_at,
        hard_bounced_at,
        soft_bounced_at
      )
      values (
        ${input.id},
        ${ORG_ID},
        ${input.to},
        ${sql.unsafe(`ARRAY[${cc.map((v) => `'${v}'`).join(",")}]::text[]`)},
        ${sql.unsafe(`ARRAY[${bcc.map((v) => `'${v}'`).join(",")}]::text[]`)},
        'noreply@acme.example',
        ${input.subject},
        '<p>Hello</p>',
        'Hello',
        ${status},
        ${input.providerMessageId},
        ${sentAt},
        ${input.hardBouncedAt ?? null},
        ${input.softBouncedAt ?? null}
      )
    `;
  });

layer(PostgresLive, { timeout: "2 minutes" })(
  "transactional recipient feedback attribution",
  (test) => {
    test.effect(
      "attributes multi-recipient bounces and complaints to the matched recipient, deduplicates replays, ignores unnamed multi-recipient soft bounces, and excludes innocent to_email from timelines and suppressions",
      () =>
        Effect.gen(function* verifyPerRecipientAttribution() {
          const { pg, repos } = yield* setupLayer();

          const multiId = TransactionalMessageIdSchema.make(
            "trx_01h455vb4pex5vsknk084sn02a"
          );

          const unnamedId = TransactionalMessageIdSchema.make(
            "trx_01h455vb4pex5vsknk084sn02b"
          );

          const legacyId = TransactionalMessageIdSchema.make(
            "trx_01h455vb4pex5vsknk084sn02c"
          );

          const partialId = TransactionalMessageIdSchema.make(
            "trx_01h455vb4pex5vsknk084sn02d"
          );

          const syncFailMultiId = TransactionalMessageIdSchema.make(
            "trx_01h455vb4pex5vsknk084sn02e"
          );

          const bccSoft2Id = TransactionalMessageIdSchema.make(
            "trx_01h455vb4pex5vsknk084sn02f"
          );

          const bccSoft3Id = TransactionalMessageIdSchema.make(
            "trx_01h455vb4pex5vsknk084sn02g"
          );

          const singleImapId = TransactionalMessageIdSchema.make(
            "trx_01h455vb4pex5vsknk084sn02h"
          );

          const authTargetedMultiId = TransactionalMessageIdSchema.make(
            "trx_01h455vb4pex5vsknk084sn02j"
          );

          yield* seedBase.pipe(Effect.provide(pg));
          yield* Effect.gen(function* seedMessages() {
            yield* insertTransactionalMessage({
              bcc: ["bcc-soft@acme.example"],
              cc: ["cc-bouncer@acme.example"],
              id: multiId,
              providerMessageId: "multi-msg-1",
              subject: "Invoice #1",
              to: "victim@acme.example",
            });
            yield* insertTransactionalMessage({
              cc: ["cc-bouncer@acme.example"],
              id: unnamedId,
              providerMessageId: "multi-msg-2",
              subject: "Invoice #2",
              to: "victim@acme.example",
            });
            yield* insertTransactionalMessage({
              id: legacyId,
              providerMessageId: "legacy-msg-1",
              softBouncedAt: new Date("2026-12-26T00:00:00Z"),
              subject: "Legacy receipt",
              to: "victim@acme.example",
            });
            yield* insertTransactionalMessage({
              cc: ["cc-bouncer@acme.example"],
              id: partialId,
              providerMessageId: "partial-msg-1",
              status: "sending",
              subject: "Partial SMTP",
              to: "victim@acme.example",
            });
            yield* insertTransactionalMessage({
              cc: ["cc-bouncer@acme.example"],
              id: syncFailMultiId,
              providerMessageId: "sync-fail-multi-1",
              status: "sending",
              subject: "Multi SMTP soft failure",
              to: "victim@acme.example",
            });
            yield* insertTransactionalMessage({
              bcc: ["bcc-soft@acme.example"],
              id: bccSoft2Id,
              providerMessageId: "bcc-soft-msg-2",
              subject: "Invoice #3",
              to: "victim@acme.example",
            });
            yield* insertTransactionalMessage({
              bcc: ["bcc-soft@acme.example"],
              id: bccSoft3Id,
              providerMessageId: "bcc-soft-msg-3",
              subject: "Invoice #4",
              to: "victim@acme.example",
            });
            yield* insertTransactionalMessage({
              id: singleImapId,
              providerMessageId: "single-imap-msg-1",
              subject: "Single recipient receipt",
              to: "single-imap@acme.example",
            });
            yield* insertTransactionalMessage({
              cc: ["cc-auth-target@acme.example"],
              id: authTargetedMultiId,
              providerMessageId: "auth-target-multi-1",
              subject: "Authenticated SMTP webhook multi",
              to: "victim@acme.example",
            });
          }).pipe(Effect.provide(pg));

          yield* Effect.gen(function* applyFeedback() {
            const feedback = yield* DeliveryFeedback;
            const messages = yield* TransactionalMessages;
            const expiresAt = DateTime.add(NOW, { hours: 1 });

            yield* feedback.record(
              { expiresAt, id: "imap-forged-1" },
              {
                expectedRecipient: "victim@acme.example",
                kind: "hard-bounce",
                target: { kind: "transactional", messageId: multiId },
                unauthenticated: true,
              }
            );

            yield* feedback.record(
              { expiresAt, id: "imap-single-valid-1" },
              {
                expectedRecipient: "single-imap@acme.example",
                kind: "hard-bounce",
                target: { kind: "transactional", messageId: singleImapId },
                unauthenticated: true,
              }
            );

            yield* feedback.record(
              { expiresAt, id: "hmac-multi-valid-1" },
              {
                expectedRecipient: "cc-auth-target@acme.example",
                kind: "hard-bounce",
                target: {
                  kind: "transactional",
                  messageId: authTargetedMultiId,
                },
              }
            );

            yield* feedback.record(
              { expiresAt, id: "webhook-cc-1" },
              {
                expectedRecipient: "cc-bouncer@acme.example",
                kind: "hard-bounce",
                providerMessageId: "multi-msg-1",
              }
            );

            const replayBatch = feedback.recordBatchWithCount;

            if (replayBatch === undefined) {
              return assert.fail("Expected recordBatchWithCount");
            }

            const replayResult = yield* replayBatch([
              {
                feedback: {
                  expectedRecipient: "cc-bouncer@acme.example",
                  kind: "hard-bounce",
                  providerMessageId: "multi-msg-1",
                },
                message: { expiresAt, id: "webhook-cc-replay-2" },
              },
            ]);

            assert.strictEqual(replayResult.recordedCount, 0);

            yield* feedback.record(
              { expiresAt, id: "webhook-bcc-soft-1" },
              {
                expectedRecipient: "bcc-soft@acme.example",
                kind: "soft-bounce",
                providerMessageId: "multi-msg-1",
              }
            );

            yield* feedback.record(
              { expiresAt, id: "webhook-bcc-soft-2" },
              {
                expectedRecipient: "bcc-soft@acme.example",
                kind: "soft-bounce",
                providerMessageId: "bcc-soft-msg-2",
              }
            );

            yield* feedback.record(
              { expiresAt, id: "webhook-bcc-soft-3" },
              {
                expectedRecipient: "bcc-soft@acme.example",
                kind: "soft-bounce",
                providerMessageId: "bcc-soft-msg-3",
              }
            );

            yield* feedback.record(
              { expiresAt, id: "webhook-unnamed-soft-1" },
              {
                kind: "soft-bounce",
                providerMessageId: "multi-msg-2",
              }
            );

            yield* messages.recordSent(partialId, "partial-msg-1", NOW, [
              {
                bounceKind: "soft-bounce",
                detail: "552 5.2.2 Mailbox full",
                email: "cc-bouncer@acme.example",
              },
            ]);

            yield* messages.recordFailed(
              syncFailMultiId,
              new SendFailed({
                detail: "552 5.3.1 System full",
                reason: "rejected",
              }),
              NOW,
              "soft-bounce"
            );
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );

          yield* Effect.gen(function* assertState() {
            const sql = yield* SqlClient.SqlClient;
            const db = yield* Database;

            const [syncFailRow] = yield* sql<{
              readonly soft_bounced_at: Date | null;
              readonly status: string;
            }>`
              select status, soft_bounced_at
              from transactional_messages
              where id = ${syncFailMultiId}
            `;

            assert.strictEqual(syncFailRow?.status, "failed");
            assert.isNotNull(syncFailRow?.soft_bounced_at);

            const suppressions = yield* sql<{
              readonly email: string;
              readonly reason: string;
            }>`
              select lower(email) as email, reason
              from suppressions
              where organization_id = ${ORG_ID}
              order by lower(email) asc
            `;

            assert.deepStrictEqual(suppressions, [
              { email: "bcc-soft@acme.example", reason: "soft-bounce" },
              { email: "cc-auth-target@acme.example", reason: "hard-bounce" },
              { email: "cc-bouncer@acme.example", reason: "hard-bounce" },
              { email: "single-imap@acme.example", reason: "hard-bounce" },
            ]);

            const victimTimeline = yield* loadContactTimeline(
              db,
              ORG_ID,
              TO_CONTACT,
              { kind: "engagement" }
            );

            assert.deepStrictEqual(
              victimTimeline.items.map((item) => item.id),
              [`txsb:${legacyId}`]
            );

            const ccTimeline = yield* loadContactTimeline(
              db,
              ORG_ID,
              CC_CONTACT,
              { kind: "engagement" }
            );

            assert.isTrue(
              ccTimeline.items.some((item) => item.id === `txhb:${multiId}`)
            );
            assert.isTrue(
              ccTimeline.items.some((item) => item.id === `txsb:${partialId}`)
            );

            const bccTimeline = yield* loadContactTimeline(
              db,
              ORG_ID,
              BCC_CONTACT,
              { kind: "engagement" }
            );

            assert.deepStrictEqual(
              bccTimeline.items.map((item) => item.id).toSorted(),
              [`txsb:${multiId}`, `txsb:${bccSoft2Id}`, `txsb:${bccSoft3Id}`]
            );
          }).pipe(Effect.provide(DatabaseLive.pipe(Layer.provideMerge(pg))));
        })
    );
  }
);
