import { assert, layer } from "@effect/vitest";
import { OperationalRetention } from "@repo/core";
import { sql } from "drizzle-orm";
import { DateTime, Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";

import { Database, DatabaseLive } from "../src/database.ts";
import { OperationalRetentionLive } from "../src/index.ts";
import { openMigratedDatabase, PostgresLive } from "./postgres.ts";

interface ExplainNode {
  readonly "Index Name"?: string;
  readonly "Node Type": string;
  readonly Plans?: readonly ExplainNode[];
}

const collectPlanNodes = (root: ExplainNode) => {
  const result: ExplainNode[] = [];
  const stack: ExplainNode[] = [root];

  while (stack.length > 0) {
    const current = stack.pop();

    if (current !== undefined) {
      result.push(current);

      if (current.Plans !== undefined) {
        for (const child of current.Plans) {
          stack.push(child);
        }
      }
    }
  }

  return result;
};

const retentionLayer = Layer.unwrap(
  Effect.gen(function* buildRetentionLayer() {
    const { pg } = yield* openMigratedDatabase();
    const dbLayer = DatabaseLive.pipe(Layer.provideMerge(pg));

    return OperationalRetentionLive.pipe(Layer.provideMerge(dbLayer));
  })
).pipe(Layer.provide(PostgresLive));

layer(retentionLayer, { timeout: 60_000 })(
  "CASL consent expiry retention sweep (Postgres)",
  (test) => {
    test.effect(
      "uses subscriptions_unrecorded_consent_expiry_idx with zero Seq Scan and records consent_expired once under future input.now",
      () =>
        Effect.gen(function* testConsentExpirySweep() {
          const db = yield* Database;
          const pg = yield* SqlClient.SqlClient;
          const futureNow = "2099-01-01T00:00:00.000Z";

          yield* db.transaction(() =>
            Effect.gen(function* runExplain() {
              yield* db.execute(sql`set local enable_seqscan = off`);

              const { rows } = yield* db.execute<{
                readonly "QUERY PLAN": readonly {
                  readonly Plan: ExplainNode;
                }[];
              }>(sql`
                explain (format json)
                select s.id
                from subscriptions s
                where s.status = 'subscribed'
                  and s.consent_expires_at is not null
                  and s.consent_expired_recorded_at is null
                  and s.consent_expires_at <= ${futureNow}::timestamptz
                order by s.consent_expires_at asc, s.id asc
                limit 5000
                for update of s skip locked
              `);

              const root = rows[0]?.["QUERY PLAN"][0]?.Plan;
              assert.isDefined(root);

              if (root !== undefined) {
                const nodes = collectPlanNodes(root);

                assert.isFalse(
                  nodes.some((node) => node["Node Type"] === "Seq Scan")
                );
                assert.isTrue(
                  nodes.some(
                    (node) =>
                      node["Index Name"] ===
                      "subscriptions_unrecorded_consent_expiry_idx"
                  )
                );
              }
            })
          );

          yield* pg`
            insert into organizations (id, name)
            values ('org_casl_ret', 'CASL Retention Org')
            on conflict (id) do nothing
          `;
          yield* pg`
            insert into lists (id, organization_id, name, double_opt_in)
            values ('lst_casl_ret', 'org_casl_ret', 'CASL List', false)
            on conflict (id) do nothing
          `;
          yield* pg`
            insert into contacts (id, organization_id, email)
            values ('cnt_casl_ret', 'org_casl_ret', 'casl-ret@example.ca')
            on conflict (id) do nothing
          `;
          yield* pg`
            insert into subscriptions (
              id, organization_id, list_id, contact_id,
              status, legal_basis, consent_expires_at,
              consent_source, consented_at
            )
            values (
              'sub_casl_ret', 'org_casl_ret', 'lst_casl_ret', 'cnt_casl_ret',
              'subscribed', 'implied_inquiry', '2098-06-01T00:00:00.000Z'::timestamptz,
              'api', '2098-01-01T00:00:00.000Z'::timestamptz
            )
            on conflict (list_id, contact_id) do nothing
          `;

          const retention = yield* OperationalRetention;
          const futureDate = DateTime.makeUnsafe(futureNow);

          const fixedCutoff = DateTime.subtract(futureDate, { days: 90 });

          const first = yield* retention.prune({
            eventRetentionCutoff: null,
            fixedRetentionCutoff: fixedCutoff,
            now: futureDate,
          });

          assert.strictEqual(first.consentExpiredEvents, 1);

          const second = yield* retention.prune({
            eventRetentionCutoff: null,
            fixedRetentionCutoff: fixedCutoff,
            now: futureDate,
          });

          assert.strictEqual(second.consentExpiredEvents, 0);

          const events = yield* pg<{ readonly action: string }>`
            select action from contact_consent_events
            where organization_id = 'org_casl_ret'
              and contact_id = 'cnt_casl_ret'
              and action = 'consent_expired'
          `;

          assert.strictEqual(events.length, 1);
        })
    );
  }
);
