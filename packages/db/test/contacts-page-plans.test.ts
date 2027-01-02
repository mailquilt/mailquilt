import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import { asMemberOf, asSignedIn, Contacts, Sessions } from "@repo/core";
import { ListIdSchema, OrganizationIdSchema, UserIdSchema } from "@repo/domain";
import { EffectLogger } from "drizzle-orm/effect-core";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Layer, Option, Redacted, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { Database } from "../src/database.ts";
import { ContactsLive } from "../src/repositories/contacts.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { migratedDatabase, PostgresLive, testCipherLayer } from "./postgres.ts";

const USER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084cp001");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084cp001");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084cp001");

const FakeSessions = Layer.succeed(Sessions, {
  currentUser: Effect.succeed(
    Option.some({
      email: "owner@contacts-plan.example",
      id: USER_ID,
      ipAddress: Option.none(),
      signedInAt: DateTime.makeUnsafe("2026-04-01T12:00:00Z"),
    })
  ),
});

interface CapturedQuery {
  readonly params: readonly unknown[];
  readonly query: string;
}

interface ExplainNode {
  readonly "Node Type"?: string;
  readonly Plans?: readonly ExplainNode[];
  readonly "Relation Name"?: string;
}

const collectSeqScanRelations = (
  node: ExplainNode | undefined,
  out: Set<string>
) => {
  if (node === undefined) {
    return;
  }

  if (node["Node Type"] === "Seq Scan" && node["Relation Name"] !== undefined) {
    out.add(node["Relation Name"]);
  }

  if (node.Plans !== undefined) {
    for (const child of node.Plans) {
      collectSeqScanRelations(child, out);
    }
  }
};

const decodeSqlStringParams = Schema.decodeUnknownSync(
  Schema.Array(Schema.String)
);

const quoteSqlString = (value: string) => `'${value.replaceAll("'", "''")}'`;

layer(PostgresLive, { timeout: "2 minutes" })(
  "Contacts first-page single-row JSON plan and hydration parity",
  (test) => {
    test.effect(
      "keeps child hydration on index lookups under force_generic_plan on unanalyzed tables and matches ContactsLive.get parity including legacy null-hash suppressions",
      () =>
        Effect.gen(function* verifyContactsPagePlanAndParity() {
          const url = yield* migratedDatabase;
          const pg = PgClient.layer({ url: Redacted.make(url) });
          const capturedQueries: CapturedQuery[] = [];

          const db = Layer.effect(Database, PgDrizzle.make()).pipe(
            Layer.provide(
              EffectLogger.layerFromDrizzle({
                logQuery: (query, params) => {
                  capturedQueries.push({ params, query });
                },
              })
            ),
            Layer.provide(pg)
          );

          const repos = Layer.mergeAll(
            pg,
            db,
            FakeSessions,
            RateLimiterLive.pipe(Layer.provide(db)),
            OrganizationsLive.pipe(
              Layer.provide(Layer.mergeAll(db, testCipherLayer)),
              Layer.provide(SecureRandom.layerWebCrypto)
            ),
            ContactsLive.pipe(
              Layer.provide(db),
              Layer.provide(testCipherLayer),
              Layer.provide(SecureRandom.layerWebCrypto)
            )
          );

          yield* Effect.gen(function* seedOrg() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into users (id, name, email, email_verified)
              values (${USER_ID}, 'Contacts Plan Owner', 'owner@contacts-plan.example', true)
            `;
            yield* sql`
              insert into organizations (id, name, postal_address)
              values (${ORG_ID}, 'Contacts Plan Org', '100 Plan Way')
            `;
            yield* sql`
              insert into members (id, organization_id, user_id, role)
              values ('mem_01h455vb4pex5vsknk084cp001', ${ORG_ID}, ${USER_ID}, 'owner')
            `;
          }).pipe(Effect.provide(pg));

          yield* Effect.gen(function* runChecks() {
            const sql = yield* SqlClient.SqlClient;
            const contactsRepo = yield* Contacts;

            yield* sql`
              insert into lists (id, organization_id, name)
              values (${LIST_ID}, ${ORG_ID}, 'Subscribers')
            `;
            yield* sql`
              insert into tags (id, organization_id, name)
              values
                ('tag_01h455vb4pex5vsknk084cp001', ${ORG_ID}, 'Beta'),
                ('tag_01h455vb4pex5vsknk084cp002', ${ORG_ID}, 'Alpha')
            `;
            yield* sql`
              insert into contact_fields (id, organization_id, key, name, type)
              values
                ('cfd_01h455vb4pex5vsknk084cp001', ${ORG_ID}, 'company', 'Company', 'text'),
                ('cfd_01h455vb4pex5vsknk084cp002', ${ORG_ID}, 'seats', 'Seats', 'number'),
                ('cfd_01h455vb4pex5vsknk084cp003', ${ORG_ID}, 'joined', 'Joined', 'date'),
                ('cfd_01h455vb4pex5vsknk084cp004', ${ORG_ID}, 'active', 'Active', 'boolean')
            `;

            const asOwner = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
              effect.pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            const created = yield* contactsRepo
              .create(
                "rich@contacts-plan.example",
                [LIST_ID],
                {
                  active: true,
                  company: "Acme",
                  joined: "2026-04-01",
                  seats: 12,
                },
                [],
                () => Effect.void,
                "member",
                "de",
                {
                  clickProfilingAllowed: false,
                  openPixelAllowed: true,
                }
              )
              .pipe(asOwner);

            const [orgKeyRow] = yield* sql<{ readonly email_hash: string }>`
              select email_hash from contacts where id = ${created.id}
            `;

            assert.isNotNull(orgKeyRow?.email_hash);

            yield* sql`
              insert into contact_tags (organization_id, contact_id, tag_id)
              values
                (${ORG_ID}, ${created.id}, 'tag_01h455vb4pex5vsknk084cp001'),
                (${ORG_ID}, ${created.id}, 'tag_01h455vb4pex5vsknk084cp002')
            `;
            yield* sql`
              insert into contact_engagement (
                organization_id, contact_id, sent_count, opened_count, human_opened_count, last_sent_at
              )
              values (${ORG_ID}, ${created.id}, 5, 3, 2, '2026-04-01T12:34:56.789123Z'::timestamptz)
            `;
            yield* sql`
              insert into contacts (id, organization_id, email, email_hash)
              select
                'cnt_0100000000000000000' || lpad(g::text, 7, '0'),
                ${ORG_ID},
                'bulk-' || g || '@contacts-plan.example',
                repeat(lpad(to_hex(g), 8, '0'), 8)
              from generate_series(1, 200) as g
            `;
            yield* sql`
              insert into subscriptions (id, organization_id, contact_id, list_id, status)
              select
                'sub_0100000000000000000' || lpad(g::text, 7, '0'),
                ${ORG_ID},
                'cnt_0100000000000000000' || lpad(g::text, 7, '0'),
                ${LIST_ID},
                'subscribed'
              from generate_series(1, 200) as g
            `;

            const hashedOnlyEmail = "hash-sup@contacts-plan.example";

            const hashContact = yield* contactsRepo
              .create(hashedOnlyEmail, [], {}, [], () => Effect.void)
              .pipe(asOwner);

            const [hashContactRow] = yield* sql<{
              readonly email_hash: string;
            }>`
              select email_hash from contacts where id = ${hashContact.id}
            `;

            const hashDigest = hashContactRow?.email_hash ?? "";

            yield* sql`
              insert into suppressions (id, organization_id, email, email_hash, reason)
              values
                ('sup_01h455vb4pex5vsknk084cp001', ${ORG_ID}, ${hashedOnlyEmail}, null, 'manual'),
                ('sup_01h455vb4pex5vsknk084cp002', ${ORG_ID}, null, ${hashDigest}, 'complaint')
            `;
            yield* sql`
              update contacts
              set email_hash = null
              where id = ${hashContact.id}
            `;

            capturedQueries.length = 0;

            const firstPage = yield* contactsRepo.page({}).pipe(asOwner);

            const pageQuery = capturedQueries.find((q) =>
              q.query.includes("with page_probe as materialized")
            );

            assert.isDefined(pageQuery);

            const executeArgs = decodeSqlStringParams(pageQuery.params)
              .map(quoteSqlString)
              .join(", ");

            const explainRows = yield* sql.withTransaction(
              Effect.gen(function* explainPlan() {
                yield* sql.unsafe(
                  "set local plan_cache_mode = force_generic_plan"
                );
                yield* sql.unsafe(
                  `prepare contacts_first_page_plan as ${pageQuery.query}`
                );

                const rows = yield* sql.unsafe<{
                  readonly "QUERY PLAN": readonly {
                    readonly Plan?: ExplainNode;
                  }[];
                }>(
                  `explain (format json, verbose) execute contacts_first_page_plan(${executeArgs})`
                );

                yield* sql.unsafe("deallocate contacts_first_page_plan");

                return rows;
              })
            );

            const serializedPlan = JSON.stringify(explainRows);

            assert.isTrue(
              serializedPlan.includes("$1"),
              "Expected genuine generic plan containing $1 parameter reference"
            );
            assert.isFalse(
              serializedPlan.includes(ORG_ID),
              "Expected generic plan without substituted literal organization_id"
            );

            const seqScanRelations = new Set<string>();

            collectSeqScanRelations(
              explainRows[0]?.["QUERY PLAN"][0]?.Plan,
              seqScanRelations
            );

            assert.isFalse(
              seqScanRelations.has("subscriptions"),
              `Expected indexed subscriptions lookup, got Seq Scan: ${[...seqScanRelations].join(", ")}`
            );
            assert.isFalse(
              seqScanRelations.has("contact_tags"),
              `Expected indexed contact_tags lookup, got Seq Scan: ${[...seqScanRelations].join(", ")}`
            );
            assert.isFalse(
              seqScanRelations.has("contact_field_values"),
              `Expected indexed contact_field_values lookup, got Seq Scan: ${[...seqScanRelations].join(", ")}`
            );
            assert.isFalse(
              seqScanRelations.has("suppressions"),
              `Expected indexed suppressions lookup, got Seq Scan: ${[...seqScanRelations].join(", ")}`
            );

            assert.strictEqual(firstPage.total, 202);
            assert.isFalse(firstPage.totalCapped);
            assert.lengthOf(firstPage.contacts, 50);
            assert.isNotNull(firstPage.next);

            const richFromGet = yield* contactsRepo
              .get(created.id)
              .pipe(asOwner);

            const richPage = yield* contactsRepo
              .page({ search: "rich@contacts-plan.example" })
              .pipe(asOwner);

            assert.lengthOf(richPage.contacts, 1);
            assert.deepStrictEqual(richPage.contacts[0], richFromGet);

            const hashPage = yield* contactsRepo
              .page({ search: "hash-sup@contacts-plan.example" })
              .pipe(asOwner);

            assert.lengthOf(hashPage.contacts, 1);
            assert.strictEqual(
              hashPage.contacts[0]?.suppression?.reason,
              "complaint"
            );

            yield* sql`
              update contacts
              set email = '  rich@contacts-plan.example  '
              where id = ${created.id}
            `;

            const trimmedFromGet = yield* contactsRepo
              .get(created.id)
              .pipe(asOwner);

            const trimmedFromPage = yield* contactsRepo
              .page({ search: "rich@contacts-plan.example" })
              .pipe(asOwner);

            assert.strictEqual(
              trimmedFromPage.contacts[0]?.email,
              "rich@contacts-plan.example"
            );
            assert.deepStrictEqual(trimmedFromPage.contacts[0], trimmedFromGet);
          }).pipe(Effect.provide(repos));
        })
    );
  }
);
