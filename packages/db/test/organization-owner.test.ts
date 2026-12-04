import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import { Deferred, Effect, Layer, Option, Redacted, Schema } from "effect";
import { SqlClient } from "effect/sql";
import type { SqlError } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { migrateDatabase } from "../src/migrate.ts";
import { emptyDatabase, PostgresLive } from "./postgres.ts";

const PgCheckViolation = Schema.Struct({
  code: Schema.Literal("23514"),
  constraint: Schema.optionalKey(Schema.String),
  constraint_name: Schema.optionalKey(Schema.String),
});

const decodePgCheckViolation = Schema.decodeUnknownOption(PgCheckViolation);

const assertLastOwnerViolation = (error: SqlError.SqlError) => {
  const matched = decodePgCheckViolation(error.reason.cause);

  assert.isTrue(Option.isSome(matched));

  if (Option.isSome(matched)) {
    assert.strictEqual(
      matched.value.constraint_name ?? matched.value.constraint,
      "members_last_owner_required"
    );
  }
};

const migratedDatabase = Effect.gen(function* migratedDatabase() {
  const url = yield* emptyDatabase;
  const pg = PgClient.layer({ url: Redacted.make(url) });
  const database = DatabaseLive.pipe(Layer.provideMerge(pg));

  yield* migrateDatabase.pipe(Effect.provide(database));

  return { pg, url };
});

const insertUser = (id: string, email: string) =>
  Effect.gen(function* insertUserRow() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      insert into users (id, name, email)
      values (${id}, ${id}, ${email})
    `;
  });

const insertOrganization = (id: string, name: string) =>
  Effect.gen(function* insertOrganizationRow() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      insert into organizations (id, name)
      values (${id}, ${name})
    `;
  });

const insertMember = (
  id: string,
  organizationId: string,
  userId: string,
  role: "owner" | "admin" | "member"
) =>
  Effect.gen(function* insertMemberRow() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      insert into members (id, organization_id, user_id, role)
      values (${id}, ${organizationId}, ${userId}, ${role})
    `;
  });

const countRows = (table: "users" | "members" | "organizations", id: string) =>
  Effect.gen(function* countMatchingRows() {
    const sql = yield* SqlClient.SqlClient;

    if (table === "users") {
      const [row] = yield* sql<{
        readonly count: number;
      }>`select count(*)::int as count from users where id = ${id}`;

      return row?.count ?? 0;
    }

    if (table === "organizations") {
      const [row] = yield* sql<{
        readonly count: number;
      }>`select count(*)::int as count from organizations where id = ${id}`;

      return row?.count ?? 0;
    }

    const [row] = yield* sql<{
      readonly count: number;
    }>`select count(*)::int as count from members where id = ${id}`;

    return row?.count ?? 0;
  });

const countOwners = (organizationId: string) =>
  Effect.gen(function* countOrganizationOwners() {
    const sql = yield* SqlClient.SqlClient;

    const [row] = yield* sql<{ readonly count: number }>`
      select count(*)::int as count
      from members
      where organization_id = ${organizationId} and role = 'owner'
    `;

    return row?.count ?? 0;
  });

layer(PostgresLive, { timeout: "2 minutes" })(
  "Organization owner invariant",
  (test) => {
    test.effect(
      "refuses deleting a user who is the sole owner of an Organization, alone or with non-owner members",
      () =>
        Effect.gen(function* refusesSoleOwnerUserDelete() {
          const { pg } = yield* migratedDatabase;

          yield* Effect.gen(function* runCheck() {
            const sql = yield* SqlClient.SqlClient;

            yield* insertUser("usr_1", "sole@example.com");
            yield* insertOrganization("org_solo", "Solo");
            yield* insertMember("mem_1", "org_solo", "usr_1", "owner");

            const soloError =
              yield* sql`delete from users where id = 'usr_1'`.pipe(
                Effect.flip
              );

            assertLastOwnerViolation(soloError);
            assert.strictEqual(yield* countRows("users", "usr_1"), 1);
            assert.strictEqual(yield* countRows("members", "mem_1"), 1);

            yield* insertUser("usr_2", "admin@example.com");
            yield* insertMember("mem_2", "org_solo", "usr_2", "admin");

            const withAdminError =
              yield* sql`delete from users where id = 'usr_1'`.pipe(
                Effect.flip
              );

            assertLastOwnerViolation(withAdminError);
            assert.strictEqual(yield* countRows("users", "usr_1"), 1);
            assert.strictEqual(yield* countRows("members", "mem_1"), 1);
            assert.strictEqual(yield* countOwners("org_solo"), 1);
          }).pipe(Effect.provide(pg));
        })
    );

    test.effect(
      "allows deleting a user who is a non-owner member or one of multiple owners",
      () =>
        Effect.gen(function* allowsNonLastOwnerUserDelete() {
          const { pg } = yield* migratedDatabase;

          yield* Effect.gen(function* runCheck() {
            const sql = yield* SqlClient.SqlClient;

            yield* insertUser("usr_owner_1", "owner1@example.com");
            yield* insertUser("usr_owner_2", "owner2@example.com");
            yield* insertUser("usr_member", "member@example.com");
            yield* insertOrganization("org_team", "Team");
            yield* insertMember("mem_o1", "org_team", "usr_owner_1", "owner");
            yield* insertMember("mem_o2", "org_team", "usr_owner_2", "owner");
            yield* insertMember("mem_m1", "org_team", "usr_member", "member");

            yield* sql`delete from users where id = 'usr_member'`;
            assert.strictEqual(yield* countRows("users", "usr_member"), 0);
            assert.strictEqual(yield* countRows("members", "mem_m1"), 0);
            assert.strictEqual(yield* countOwners("org_team"), 2);

            yield* sql`delete from users where id = 'usr_owner_1'`;
            assert.strictEqual(yield* countRows("users", "usr_owner_1"), 0);
            assert.strictEqual(yield* countRows("members", "mem_o1"), 0);
            assert.strictEqual(yield* countRows("members", "mem_o2"), 1);
            assert.strictEqual(yield* countOwners("org_team"), 1);
          }).pipe(Effect.provide(pg));
        })
    );

    test.effect(
      "rolls back atomically when a user is a co-owner of one Organization and the sole owner of another",
      () =>
        Effect.gen(function* rollsBackMixedOwnershipUserDelete() {
          const { pg } = yield* migratedDatabase;

          yield* Effect.gen(function* runCheck() {
            const sql = yield* SqlClient.SqlClient;

            yield* insertUser("usr_a", "a@example.com");
            yield* insertUser("usr_b", "b@example.com");
            yield* insertOrganization("org_shared", "Shared");
            yield* insertOrganization("org_owned", "Owned");
            yield* insertMember("mem_sa", "org_shared", "usr_a", "owner");
            yield* insertMember("mem_sb", "org_shared", "usr_b", "owner");
            yield* insertMember("mem_oa", "org_owned", "usr_a", "owner");

            const error = yield* sql`delete from users where id = 'usr_a'`.pipe(
              Effect.flip
            );

            assertLastOwnerViolation(error);

            assert.strictEqual(yield* countRows("users", "usr_a"), 1);
            assert.strictEqual(yield* countRows("members", "mem_sa"), 1);
            assert.strictEqual(yield* countRows("members", "mem_oa"), 1);
            assert.strictEqual(yield* countOwners("org_shared"), 2);
            assert.strictEqual(yield* countOwners("org_owned"), 1);
          }).pipe(Effect.provide(pg));
        })
    );

    test.effect(
      "refuses direct SQL deletion or demotion of an Organization's last owner",
      () =>
        Effect.gen(function* refusesDirectMemberMutation() {
          const { pg } = yield* migratedDatabase;

          yield* Effect.gen(function* runCheck() {
            const sql = yield* SqlClient.SqlClient;

            yield* insertUser("usr_1", "owner@example.com");
            yield* insertOrganization("org_1", "Acme");
            yield* insertMember("mem_1", "org_1", "usr_1", "owner");

            const deleteError =
              yield* sql`delete from members where id = 'mem_1'`.pipe(
                Effect.flip
              );

            assertLastOwnerViolation(deleteError);

            const demoteError =
              yield* sql`update members set role = 'admin' where id = 'mem_1'`.pipe(
                Effect.flip
              );

            assertLastOwnerViolation(demoteError);

            assert.strictEqual(yield* countOwners("org_1"), 1);
          }).pipe(Effect.provide(pg));
        })
    );

    test.effect("allows deleting an Organization directly", () =>
      Effect.gen(function* allowsDeletingOrganization() {
        const { pg } = yield* migratedDatabase;

        yield* Effect.gen(function* runCheck() {
          const sql = yield* SqlClient.SqlClient;

          yield* insertUser("usr_1", "owner@example.com");
          yield* insertOrganization("org_1", "Acme");
          yield* insertMember("mem_1", "org_1", "usr_1", "owner");

          yield* sql`delete from organizations where id = 'org_1'`;

          assert.strictEqual(yield* countRows("organizations", "org_1"), 0);
          assert.strictEqual(yield* countRows("members", "mem_1"), 0);
          assert.strictEqual(yield* countRows("users", "usr_1"), 1);
        }).pipe(Effect.provide(pg));
      })
    );

    test.effect(
      "keeps at least one owner when two concurrent transactions delete the last two owners",
      () =>
        Effect.gen(function* serializesConcurrentOwnerDeletes() {
          const { pg, url } = yield* migratedDatabase;

          yield* Effect.gen(function* seed() {
            yield* insertUser("usr_1", "owner1@example.com");
            yield* insertUser("usr_2", "owner2@example.com");
            yield* insertOrganization("org_race", "Race");
            yield* insertMember("mem_1", "org_race", "usr_1", "owner");
            yield* insertMember("mem_2", "org_race", "usr_2", "owner");
          }).pipe(Effect.provide(pg));

          const bothEntered = yield* Deferred.make<undefined>();
          let entered = 0;

          const deleteOwnerInOwnTransaction = (userId: string) =>
            Effect.gen(function* deleteInTx() {
              const sql = yield* SqlClient.SqlClient;

              return yield* sql.withTransaction(
                Effect.gen(function* runDelete() {
                  entered += 1;

                  yield* entered === 2
                    ? Deferred.succeed(bothEntered, undefined)
                    : Deferred.await(bothEntered);

                  yield* sql`delete from users where id = ${userId}`;
                })
              );
            }).pipe(
              Effect.provide(PgClient.layer({ url: Redacted.make(url) })),
              Effect.result
            );

          const [first, second] = yield* Effect.all(
            [
              deleteOwnerInOwnTransaction("usr_1"),
              deleteOwnerInOwnTransaction("usr_2"),
            ],
            { concurrency: "unbounded" }
          );

          const outcomes = [first, second];

          const successes = outcomes.filter(
            (outcome) => outcome._tag === "Success"
          );

          const failures = outcomes.filter(
            (outcome) => outcome._tag === "Failure"
          );

          assert.lengthOf(successes, 1);
          assert.lengthOf(failures, 1);

          if (failures[0] !== undefined) {
            assertLastOwnerViolation(failures[0].failure);
          }

          const remainingOwners = yield* countOwners("org_race").pipe(
            Effect.provide(pg)
          );

          assert.strictEqual(remainingOwners, 1);
        })
    );
  }
);
