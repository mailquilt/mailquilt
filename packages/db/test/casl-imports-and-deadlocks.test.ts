import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  Automations,
  ContactImports,
  Lists,
  Preferences,
  Reconfirmations,
  Sessions,
  Unsubscribes,
} from "@repo/core";
import type { CurrentOrganization } from "@repo/core";
import {
  AutomationRunIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  ContactImportIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  StepIdSchema,
  UserIdSchema,
} from "@repo/domain";
import {
  DateTime,
  Deferred,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { AutomationsLive } from "../src/repositories/automations.ts";
import { ContactImportsLive } from "../src/repositories/contact-imports.ts";
import { ListsLive } from "../src/repositories/lists.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { PreferencesLive } from "../src/repositories/preferences.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { ReconfirmationsLive } from "../src/repositories/reconfirmations.ts";
import { UnsubscribesLive } from "../src/repositories/unsubscribes.ts";
import { migratedDatabase, PostgresLive, testCipherLayer } from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_casl_lock_owner");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn05a");

const buildReposForUrl = (url: string) => {
  const pg = PgClient.layer({ url: Redacted.make(url) });
  const database = DatabaseLive.pipe(Layer.provideMerge(pg));

  const sessions = Layer.succeed(Sessions, {
    currentUser: Effect.succeed(
      Option.some({
        email: "owner@example.com",
        id: OWNER_ID,
        ipAddress: Option.none(),
        signedInAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
      })
    ),
  });

  const shared = Layer.mergeAll(database, testCipherLayer);

  return Layer.mergeAll(
    pg,
    sessions,
    OrganizationsLive.pipe(
      Layer.provide(shared),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    RateLimiterLive.pipe(Layer.provide(database)),
    ContactImportsLive.pipe(
      Layer.provide(shared),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    ListsLive.pipe(
      Layer.provide(database),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    AutomationsLive.pipe(
      Layer.provide(shared),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    ReconfirmationsLive.pipe(
      Layer.provide(shared),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    PreferencesLive.pipe(
      Layer.provide(database),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    UnsubscribesLive.pipe(Layer.provide(database))
  );
};

layer(PostgresLive, { timeout: 120_000 })(
  "CASL triggers, import short-circuit, and list-removal lock ordering (Postgres)",
  (test) => {
    test.effect(
      "short-circuits processNextBatch before creating suppression_hash_key for missing/completed imports or deleted orgs",
      () =>
        Effect.gen(function* testImportShortCircuit() {
          const url = yield* migratedDatabase;
          const repos = buildReposForUrl(url);

          yield* Effect.gen(function* seedOrgAndMember() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into users (id, name, email)
              values (${OWNER_ID}, 'Owner', 'owner@example.com')
            `;
            yield* sql`
              insert into organizations (id, name)
              values (${ORG_ID}, 'Short Circuit Org')
            `;
            yield* sql`
              insert into members (id, organization_id, user_id, role)
              values ('mem_short_owner', ${ORG_ID}, ${OWNER_ID}, 'owner')
            `;
          }).pipe(Effect.provide(repos));

          yield* Effect.gen(function* seedAndCheck() {
            const sql = yield* SqlClient.SqlClient;
            const imports = yield* ContactImports;

            const missingImportId = ContactImportIdSchema.make(
              "imp_01h455vb4pex5vsknk084sn05a"
            );

            const missingRes = yield* imports
              .processNextBatch(
                missingImportId,
                50,
                () => Effect.succeed(new Map()),
                () => Effect.void
              )
              .pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            assert.strictEqual(missingRes.hasMore, false);

            const completedImportId = ContactImportIdSchema.make(
              "imp_01h455vb4pex5vsknk084sn05b"
            );

            yield* sql`
              insert into contact_imports (
                id, organization_id, filename, status, headers, sample_rows, list_ids, mapping, staged_at, started_at, completed_at
              )
              values (
                ${completedImportId},
                ${ORG_ID},
                'done.csv',
                'completed',
                '["email"]'::jsonb,
                '[]'::jsonb,
                '[]'::jsonb,
                '{"emailColumn":0,"fields":{}}'::jsonb,
                now(),
                now(),
                now()
              )
            `;

            const completedRes = yield* imports
              .processNextBatch(
                completedImportId,
                50,
                () => Effect.succeed(new Map()),
                () => Effect.void
              )
              .pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            assert.strictEqual(completedRes.hasMore, false);

            const [orgRow] = yield* sql<{
              readonly suppression_hash_key_ciphertext: string | null;
            }>`
              select suppression_hash_key_ciphertext
              from organizations
              where id = ${ORG_ID}
            `;

            assert.isNull(orgRow?.suppression_hash_key_ciphertext ?? null);

            const deletedOrgRes = yield* Effect.gen(
              function* runAfterOrgDeleted() {
                yield* sql`delete from organizations where id = ${ORG_ID}`;

                return yield* imports.processNextBatch(
                  missingImportId,
                  50,
                  () => Effect.succeed(new Map()),
                  () => Effect.void
                );
              }
            ).pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            assert.strictEqual(deletedOrgRes.hasMore, false);
          }).pipe(Effect.provide(repos));
        })
    );

    test.effect(
      "skips onSubscribed and list_joined automation enrollment for already-expired CASL subscriptions",
      () =>
        Effect.gen(function* testExpiredListJoinedBlocked() {
          const url = yield* migratedDatabase;
          const repos = buildReposForUrl(url);

          yield* Effect.gen(function* seedOrgAndMember() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into users (id, name, email)
              values (${OWNER_ID}, 'Owner', 'owner@example.com')
            `;
            yield* sql`
              insert into organizations (id, name)
              values (${ORG_ID}, 'CASL Trigger Org')
            `;
            yield* sql`
              insert into members (id, organization_id, user_id, role)
              values ('mem_casl_owner', ${ORG_ID}, ${OWNER_ID}, 'owner')
            `;
          }).pipe(Effect.provide(repos));

          yield* Effect.gen(function* seedAndVerify() {
            const sql = yield* SqlClient.SqlClient;
            const listsRepo = yield* Lists;
            const automationsRepo = yield* Automations;

            const triggerList = yield* listsRepo.create({
              doubleOptIn: false,
              name: "Trigger List",
            });

            const targetList = yield* listsRepo.create({
              doubleOptIn: false,
              name: "Target List",
            });

            const expiredContactId = ContactIdSchema.make(
              "cnt_01h455vb4pex5vsknk084sn05a"
            );

            const activeContactId = ContactIdSchema.make(
              "cnt_01h455vb4pex5vsknk084sn05b"
            );

            yield* sql`
              insert into contacts (id, organization_id, email)
              values
                (${expiredContactId}, ${ORG_ID}, 'expired@example.ca'),
                (${activeContactId}, ${ORG_ID}, 'active@example.ca')
            `;

            const createdAuto = yield* automationsRepo.create({
              definition: {
                entryStepId: StepIdSchema.make("add_step"),
                steps: [
                  {
                    id: StepIdSchema.make("add_step"),
                    kind: "add_to_list",
                    listId: targetList.id,
                    nextStepId: null,
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: triggerList.id,
                  reEntry: "once",
                },
              },
              name: "On Trigger List Joined",
            });

            const published = yield* automationsRepo.publish(createdAuto.id, {
              checkedDraftUpdatedAt: createdAuto.updatedAt,
              checkedFromDomains: [],
              hosted: false,
            });

            assert.strictEqual(published._tag, "published");

            const callbackContacts: string[] = [];

            yield* listsRepo.addContacts(
              triggerList.id,
              [expiredContactId],
              () => Effect.void,
              "member",
              (ids) =>
                Effect.sync(() => {
                  callbackContacts.push(...ids);
                }),
              {
                consentExpiresAt: DateTime.makeUnsafe(
                  "2020-01-01T00:00:00.000Z"
                ),
                legalBasis: "implied_inquiry",
              }
            );

            assert.deepStrictEqual(callbackContacts, []);

            let expiredEnrollments = 0;

            yield* automationsRepo.enrollMatching(
              {
                contactId: expiredContactId,
                kind: "list_joined",
                listId: triggerList.id,
              },
              {},
              (runs) =>
                Effect.sync(() => {
                  expiredEnrollments += runs.length;
                })
            );

            assert.strictEqual(expiredEnrollments, 0);

            yield* listsRepo.addContacts(
              triggerList.id,
              [activeContactId],
              () => Effect.void,
              "member",
              (ids) =>
                Effect.sync(() => {
                  callbackContacts.push(...ids);
                }),
              {
                consentExpiresAt: DateTime.makeUnsafe(
                  "2099-01-01T00:00:00.000Z"
                ),
                legalBasis: "implied_purchase",
              }
            );

            assert.deepStrictEqual(callbackContacts, [activeContactId]);

            let activeEnrollments = 0;

            yield* automationsRepo.enrollMatching(
              {
                contactId: activeContactId,
                kind: "list_joined",
                listId: triggerList.id,
              },
              {},
              (runs) =>
                Effect.sync(() => {
                  activeEnrollments += runs.length;
                })
            );

            assert.strictEqual(activeEnrollments, 1);
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );
        })
    );

    test.effect(
      "acquires FOR KEY SHARE on target lists before updating subscriptions in ReconfirmationsLive, PreferencesLive, and UnsubscribesLive to prevent AB-BA deadlocks with ListsLive.remove",
      () =>
        Effect.gen(function* testListLockOrdering() {
          const url = yield* migratedDatabase;
          const connA = PgClient.layer({ url: Redacted.make(url) });
          const reposB = buildReposForUrl(url);

          const listA = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn05a");
          const listB = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn05b");

          const contactId = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn05c"
          );

          const campaignId = CampaignIdSchema.make(
            "cmp_01h455vb4pex5vsknk084sn05a"
          );

          const runId = AutomationRunIdSchema.make(
            "aur_01h455vb4pex5vsknk084sn05a"
          );

          const stepId = StepIdSchema.make("send_step");

          yield* Effect.gen(function* seedFixtures() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into users (id, name, email)
              values (${OWNER_ID}, 'Owner', 'owner@example.com')
            `;
            yield* sql`
              insert into organizations (id, name)
              values (${ORG_ID}, 'Lock Order Org')
            `;
            yield* sql`
              insert into members (id, organization_id, user_id, role)
              values ('mem_lock_owner', ${ORG_ID}, ${OWNER_ID}, 'owner')
            `;
            yield* sql`
              insert into lists (id, organization_id, name, double_opt_in)
              values
                (${listA}, ${ORG_ID}, 'List A', false),
                (${listB}, ${ORG_ID}, 'List B', false)
            `;
            yield* sql`
              insert into contacts (id, organization_id, email)
              values (${contactId}, ${ORG_ID}, 'lock@example.ca')
            `;
            yield* sql`
              insert into subscriptions (
                id, organization_id, list_id, contact_id,
                status, legal_basis, consent_expires_at,
                consent_source, consented_at
              )
              values
                (
                  'sub_01h455vb4pex5vsknk084sn05a', ${ORG_ID}, ${listA}, ${contactId},
                  'subscribed', 'implied_purchase', '2099-01-01T00:00:00.000Z'::timestamptz,
                  'api', now()
                ),
                (
                  'sub_01h455vb4pex5vsknk084sn05b', ${ORG_ID}, ${listB}, ${contactId},
                  'subscribed', 'express', null,
                  'api', now()
                )
            `;
            yield* sql`
              insert into campaigns (
                id, organization_id, subject, from_email, status, html
              )
              values (
                ${campaignId}, ${ORG_ID}, 'Subject', 'hello@example.ca',
                'sent', '<p>Hi</p>'
              )
            `;
            yield* sql`
              insert into campaign_lists (organization_id, campaign_id, list_id, excluded)
              values (${ORG_ID}, ${campaignId}, ${listA}, false)
            `;
            yield* sql`
              insert into campaign_recipients (
                organization_id, campaign_id, contact_id, email, batch, status
              )
              values (
                ${ORG_ID}, ${campaignId}, ${contactId},
                'lock@example.ca', 0, 'sent'
              )
            `;
            yield* sql`
              insert into automations (id, organization_id, name, status, draft_definition)
              values (
                'aut_01h455vb4pex5vsknk084sn05a', ${ORG_ID}, 'Auto Lock', 'draft',
                '{"entryStepId":"send_step","steps":[],"trigger":{"kind":"list_joined","listId":"lst_01h455vb4pex5vsknk084sn05a","reEntry":"once"}}'::jsonb
              )
            `;
            yield* sql`
              insert into automation_versions (
                id, organization_id, automation_id, version_number, entry_step_id, trigger, steps
              )
              values (
                'avr_01h455vb4pex5vsknk084sn05a', ${ORG_ID}, 'aut_01h455vb4pex5vsknk084sn05a',
                1, 'send_step',
                ${JSON.stringify({ kind: "list_joined", listId: listA, reEntry: "once" })}::jsonb,
                '[]'::jsonb
              )
            `;
            yield* sql`
              update automations
              set status = 'active', published_version_id = 'avr_01h455vb4pex5vsknk084sn05a'
              where id = 'aut_01h455vb4pex5vsknk084sn05a'
            `;
            yield* sql`
              insert into automation_runs (
                id, organization_id, automation_id, version_id, contact_id, status, completed_at, trigger_context
              )
              values (
                ${runId}, ${ORG_ID}, 'aut_01h455vb4pex5vsknk084sn05a',
                'avr_01h455vb4pex5vsknk084sn05a', ${contactId}, 'completed', now(), '{}'::jsonb
              )
            `;
            yield* sql`
              insert into automation_deliveries (
                organization_id, run_id, step_id, contact_id, email
              )
              values (
                ${ORG_ID}, ${runId}, ${stepId},
                ${contactId}, 'lock@example.ca'
              )
            `;
          }).pipe(Effect.provide(connA));

          const verifyBlocksOnListLock = (
            targetListId: typeof listA,
            runOp: Effect.Effect<
              unknown,
              never,
              CurrentOrganization | Reconfirmations | Preferences | Unsubscribes
            >
          ) =>
            Effect.gen(function* verifyOne() {
              const listLocked = yield* Deferred.make<undefined>();
              const releaseListLock = yield* Deferred.make<undefined>();

              const holderFiber = yield* Effect.gen(function* holdListLock() {
                const sql = yield* SqlClient.SqlClient;

                yield* sql.withTransaction(
                  Effect.gen(function* tx() {
                    yield* sql`
                      select id from lists
                      where organization_id = ${ORG_ID}
                        and id = ${targetListId}
                      for update
                    `;
                    yield* Deferred.succeed(listLocked, undefined);
                    yield* Deferred.await(releaseListLock);
                  })
                );
              }).pipe(Effect.provide(connA), Effect.orDie, Effect.forkChild);

              yield* Deferred.await(listLocked);

              const opFiber = yield* runOp.pipe(
                asMemberOf(ORG_ID, "owner"),
                asSignedIn(),
                Effect.provide(reposB),
                Effect.forkChild
              );

              yield* Effect.gen(function* waitUntilBlockedOnLists() {
                const sql = yield* SqlClient.SqlClient;

                for (let attempt = 0; attempt < 40; attempt += 1) {
                  const rows = yield* sql<{ readonly cnt: number }>`
                    select count(*)::int as cnt
                    from pg_locks l
                    join pg_class c on c.oid = l.relation
                    where not l.granted
                      and c.relname = 'lists'
                  `;

                  if ((rows[0]?.cnt ?? 0) > 0) {
                    return;
                  }

                  yield* Effect.yieldNow;
                }
              }).pipe(Effect.provide(connA));

              yield* Deferred.succeed(releaseListLock, undefined);
              yield* Fiber.join(holderFiber);
              yield* Fiber.join(opFiber);
            });

          yield* verifyBlocksOnListLock(
            listA,
            Reconfirmations.pipe(
              Effect.flatMap((repo) => repo.reconfirm(listA, contactId))
            )
          );

          yield* verifyBlocksOnListLock(
            listA,
            Preferences.pipe(
              Effect.flatMap((repo) => repo.unsubscribe(contactId, listA))
            )
          );

          yield* Effect.gen(function* markOptedOut() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              update contacts set opted_out_at = now()
              where organization_id = ${ORG_ID} and id = ${contactId}
            `;
          }).pipe(Effect.provide(connA));

          yield* verifyBlocksOnListLock(
            listB,
            Preferences.pipe(
              Effect.flatMap((repo) => repo.subscribe(contactId, listA))
            )
          );

          yield* verifyBlocksOnListLock(
            listA,
            Unsubscribes.pipe(
              Effect.flatMap((repo) => repo.unsubscribe(campaignId, contactId))
            )
          );

          yield* Effect.gen(function* resubscribeForAuto() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              update subscriptions set status = 'subscribed'
              where organization_id = ${ORG_ID}
                and contact_id = ${contactId}
                and list_id = ${listA}
            `;
          }).pipe(Effect.provide(connA));

          yield* verifyBlocksOnListLock(
            listA,
            Unsubscribes.pipe(
              Effect.flatMap((repo) =>
                repo.unsubscribeFromAutomation === undefined
                  ? Effect.die("Expected unsubscribeFromAutomation")
                  : repo.unsubscribeFromAutomation(runId, stepId, contactId)
              )
            )
          );
        })
    );
  }
);
