import type { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  asInstanceAdmin,
  asSignedIn,
  BillingAccounts,
  ProviderConnections,
  Sessions,
  SmtpBounceMailboxes,
  SunsetPolicies,
} from "@repo/core";
import { OrganizationIdSchema, PAGE_SIZE, UserIdSchema } from "@repo/domain";
import type { OrganizationId } from "@repo/domain";
import { DateTime, Effect, Exit, Layer, Option } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { DatabasePortsLive } from "../src/index.ts";
import {
  openMigratedDatabase,
  PostgresLive,
  testCipherLayer,
} from "./postgres.ts";

const expectCheckViolation = (
  effect: Effect.Effect<unknown, unknown>,
  constraintName: string
) =>
  Effect.gen(function* assertCheckFailed() {
    const exit = yield* Effect.exit(effect);

    if (!Exit.isFailure(exit)) {
      assert.fail(
        `Expected Postgres CHECK constraint violation (${constraintName})`
      );
    }

    assert.include(String(exit.cause), constraintName);
  });

const makeRepoLayer = (
  pg: Layer.Layer<PgClient.PgClient | SqlClient.SqlClient, unknown, never>
) =>
  DatabasePortsLive.pipe(
    Layer.provideMerge(pg),
    Layer.provide(testCipherLayer),
    Layer.provide(SecureRandom.layerWebCrypto)
  );

const seedOrganizations = (orgIds: readonly OrganizationId[]) =>
  Effect.gen(function* insertOrgs() {
    const sql = yield* SqlClient.SqlClient;

    for (const [index, orgId] of orgIds.entries()) {
      yield* sql`
        insert into organizations (id, name)
        values (${orgId}, ${`Org ${index}`})
      `;
    }
  });

layer(PostgresLive, { timeout: "2 minutes" })(
  "database-deslop hardening regressions",
  (test) => {
    test.effect(
      "rejects non-finite float8 values and tab/newline-only strings via SQL CHECK constraints",
      () =>
        Effect.gen(function* verifyHardenedChecks() {
          const { pg } = yield* openMigratedDatabase();

          const orgA = OrganizationIdSchema.make(
            "org_01h455vb4pex5vsknk084s000a"
          );

          yield* Effect.gen(function* assertConstraints() {
            const sql = yield* SqlClient.SqlClient;
            const contactId = "cnt_01h455vb4pex5vsknk084s0001";
            const fieldId = "fld_01h455vb4pex5vsknk084s000b";

            yield* seedOrganizations([orgA]);
            yield* sql`
              insert into contacts (id, organization_id, email)
              values (${contactId}, ${orgA}, 'bob@example.com')
            `;
            yield* sql`
              insert into contact_fields (id, organization_id, key, name, type)
              values (${fieldId}, ${orgA}, 'seats', 'Seats', 'number')
            `;

            for (const badFloat of ["NaN", "Infinity", "-Infinity"]) {
              yield* expectCheckViolation(
                sql`
                  insert into contact_field_values (organization_id, contact_id, field_id, value_number)
                  values (${orgA}, ${contactId}, ${fieldId}, ${badFloat}::double precision)
                `,
                "contact_field_values_number_finite_check"
              );
            }

            yield* sql`
              insert into contact_field_values (organization_id, contact_id, field_id, value_number)
              values (${orgA}, ${contactId}, ${fieldId}, 42.5)
            `;

            yield* expectCheckViolation(
              sql`
                insert into tags (id, organization_id, name)
                values ('tag_01h455vb4pex5vsknk084s0001', ${orgA}, E'\t')
              `,
              "tags_name_trimmed_check"
            );
            yield* expectCheckViolation(
              sql`
                insert into segments (id, organization_id, name, definition)
                values ('seg_01h455vb4pex5vsknk084s0001', ${orgA}, E'VIP\n', '{"combinator":"and","rules":[]}'::jsonb)
              `,
              "segments_name_trimmed_check"
            );
            yield* expectCheckViolation(
              sql`
                insert into content_blocks (id, organization_id, name, category, format, content)
                values ('blk_01h455vb4pex5vsknk084s0001', ${orgA}, E'\t\r\n', 'custom', 'html', '<p>hi</p>')
              `,
              "content_blocks_name_check"
            );
            yield* expectCheckViolation(
              sql`
                update organizations
                set deleting_at = now()
                where id = ${orgA}
              `,
              "organizations_deleting_state_check"
            );
          }).pipe(Effect.provide(pg));
        })
    );

    test.effect(
      "paginates sunsetPolicies.listEnabledOrganizationIds by keyset cursor",
      () =>
        Effect.gen(function* verifySunsetPaging() {
          const { pg } = yield* openMigratedDatabase();

          const orgA = OrganizationIdSchema.make(
            "org_01h455vb4pex5vsknk084s000a"
          );

          const orgB = OrganizationIdSchema.make(
            "org_01h455vb4pex5vsknk084s000b"
          );

          const orgC = OrganizationIdSchema.make(
            "org_01h455vb4pex5vsknk084s000c"
          );

          yield* Effect.gen(function* assertPages() {
            const sql = yield* SqlClient.SqlClient;
            const sunsetPolicies = yield* SunsetPolicies;

            yield* seedOrganizations([orgA, orgB, orgC]);

            for (const [index, orgId] of [orgA, orgB, orgC].entries()) {
              yield* sql`
                insert into sunset_policies (id, organization_id, enabled)
                values (${`sun_01h455vb4pex5vsknk084s000${index}`}, ${orgId}, true)
              `;
            }

            const firstPage = yield* sunsetPolicies.listEnabledOrganizationIds({
              limit: 2,
            });

            assert.deepStrictEqual(firstPage, [orgA, orgB]);

            const [, cursor] = firstPage;
            assert.isDefined(cursor);

            const secondPage = yield* sunsetPolicies.listEnabledOrganizationIds(
              { after: cursor, limit: 2 }
            );

            assert.deepStrictEqual(secondPage, [orgC]);
          }).pipe(Effect.provide(makeRepoLayer(pg)));
        })
    );

    test.effect(
      "preserves microsecond timestamp precision across keyset pages for SMTP and SES polling",
      () =>
        Effect.gen(function* verifyMicrosecondPollingCursors() {
          const { pg } = yield* openMigratedDatabase();

          const orgA = OrganizationIdSchema.make(
            "org_01h455vb4pex5vsknk084s000a"
          );

          yield* Effect.gen(function* assertMicrosecondPaging() {
            const sql = yield* SqlClient.SqlClient;
            const providerConnections = yield* ProviderConnections;
            const smtpBounceMailboxes = yield* SmtpBounceMailboxes;

            yield* seedOrganizations([orgA]);

            const smtpConn1 = "pcn_01h455vb4pex5vsknk084s0011";
            const smtpConn2 = "pcn_01h455vb4pex5vsknk084s0012";
            const smtpConn3 = "pcn_01h455vb4pex5vsknk084s0013";

            for (const [index, connId] of [
              smtpConn1,
              smtpConn2,
              smtpConn3,
            ].entries()) {
              yield* sql`
                insert into provider_connections (id, organization_id, name, provider, from_email, settings, credentials, credentials_key_version)
                values (${connId}, ${orgA}, ${`SMTP ${index}`}, 'smtp', 'hello@example.com', '{}'::jsonb, 'sealed', 1)
              `;
            }

            yield* sql`
              insert into smtp_bounce_mailboxes (
                organization_id, provider_connection_id, host, port, security,
                credentials, credentials_key_version, next_poll_at
              )
              values
                (${orgA}, ${smtpConn1}, 'imap.example.com', 993, 'tls', 'sealed', 1, '2027-01-02T10:00:00.123111Z'::timestamptz),
                (${orgA}, ${smtpConn2}, 'imap.example.com', 993, 'tls', 'sealed', 1, '2027-01-02T10:00:00.123456Z'::timestamptz),
                (${orgA}, ${smtpConn3}, 'imap.example.com', 993, 'tls', 'sealed', 1, '2027-01-02T10:00:00.123999Z'::timestamptz)
            `;

            const pollNow = DateTime.makeUnsafe("2027-01-02T10:05:00.000Z");

            const [smtp1] = yield* smtpBounceMailboxes.listDueForPolling(
              pollNow,
              1
            );

            assert.isDefined(smtp1);
            assert.strictEqual(smtp1.providerConnectionId, smtpConn1);

            const [smtp2] = yield* smtpBounceMailboxes.listDueForPolling(
              pollNow,
              1,
              {
                nextPollAt: smtp1.nextPollAt ?? null,
                nextPollAtText: smtp1.nextPollAtText ?? null,
                providerConnectionId: smtp1.providerConnectionId,
              }
            );

            assert.isDefined(smtp2);
            assert.strictEqual(smtp2.providerConnectionId, smtpConn2);

            const [smtp3] = yield* smtpBounceMailboxes.listDueForPolling(
              pollNow,
              1,
              {
                nextPollAt: smtp2.nextPollAt ?? null,
                nextPollAtText: smtp2.nextPollAtText ?? null,
                providerConnectionId: smtp2.providerConnectionId,
              }
            );

            assert.isDefined(smtp3);
            assert.strictEqual(smtp3.providerConnectionId, smtpConn3);

            const sesConn1 = "pcn_01h455vb4pex5vsknk084s0021";
            const sesConn2 = "pcn_01h455vb4pex5vsknk084s0022";

            yield* sql`
              insert into provider_connections (
                id, organization_id, name, provider, from_email, settings, credentials,
                credentials_key_version, ses_health_checked_at
              )
              values
                (${sesConn1}, ${orgA}, 'SES 1', 'ses', 'hello@example.com', '{}'::jsonb, 'sealed', 1, '2027-01-02T09:00:00.123222Z'::timestamptz),
                (${sesConn2}, ${orgA}, 'SES 2', 'ses', 'hello@example.com', '{}'::jsonb, 'sealed', 1, '2027-01-02T09:00:00.123777Z'::timestamptz)
            `;

            const listSes = providerConnections.listSesDueForHealthPoll;
            assert.isDefined(listSes);

            const sesCutoff = DateTime.makeUnsafe("2027-01-02T09:30:00.000Z");
            const [ses1] = yield* listSes(sesCutoff, 1);
            assert.isDefined(ses1);
            assert.strictEqual(ses1.providerConnectionId, sesConn1);

            const [ses2] = yield* listSes(sesCutoff, 1, {
              healthCheckedAt: ses1.healthCheckedAt,
              healthCheckedAtText: ses1.healthCheckedAtText ?? null,
              providerConnectionId: ses1.providerConnectionId,
            });

            assert.isDefined(ses2);
            assert.strictEqual(ses2.providerConnectionId, sesConn2);
          }).pipe(Effect.provide(makeRepoLayer(pg)));
        })
    );

    test.effect(
      "paginates and filters BillingAccounts.listAll by keyset cursor, status, and owner email search",
      () =>
        Effect.gen(function* verifyBillingAccountsKeysetPaging() {
          const { pg } = yield* openMigratedDatabase();
          const totalSeeded = PAGE_SIZE + 3;

          yield* Effect.gen(function* assertPagingAndFiltering() {
            const sql = yield* SqlClient.SqlClient;
            const billingAccounts = yield* BillingAccounts;
            const now = DateTime.makeUnsafe("2027-01-02T12:00:00.000Z");

            for (let index = 0; index < totalSeeded; index += 1) {
              const suffix = String(index).padStart(4, "0");
              const userId = `usr_01h455vb4pex5vsknk084s${suffix}`;
              const accountId = `bac_01h455vb4pex5vsknk084s${suffix}`;
              const email = `billing-${suffix}@example.com`;
              const status = index === totalSeeded - 1 ? "beta" : "active";

              yield* sql`
                insert into users (id, name, email)
                values (${userId}, ${`Owner ${suffix}`}, ${email})
              `;
              yield* sql`
                insert into billing_accounts (id, owner_user_id, plan, status, high_volume_verification_requested_at)
                values (
                  ${accountId},
                  ${userId},
                  'pro',
                  ${status},
                  ${index === 1 ? sql`now()` : sql`null`}
                )
              `;
            }

            const firstPage = yield* billingAccounts.listAll(now);

            assert.strictEqual(firstPage.accounts.length, PAGE_SIZE);
            assert.strictEqual(firstPage.total, totalSeeded);
            assert.strictEqual(firstPage.start, 0);
            assert.isNull(firstPage.previous);
            assert.isNotNull(firstPage.next);

            const secondPage = yield* billingAccounts.listAll(now, {
              after: firstPage.next ?? undefined,
            });

            assert.strictEqual(secondPage.accounts.length, 3);
            assert.strictEqual(secondPage.start, PAGE_SIZE);
            assert.isNotNull(secondPage.previous);
            assert.isNull(secondPage.next);

            const backToFirst = yield* billingAccounts.listAll(now, {
              before: secondPage.previous ?? undefined,
            });

            assert.strictEqual(backToFirst.accounts.length, PAGE_SIZE);
            assert.strictEqual(backToFirst.start, 0);
            assert.isNull(backToFirst.previous);
            assert.isNotNull(backToFirst.next);

            const betaOnly = yield* billingAccounts.listAll(now, {
              status: "beta",
            });

            assert.strictEqual(betaOnly.total, 1);
            assert.strictEqual(
              betaOnly.accounts[0]?.ownerEmail,
              `billing-${String(totalSeeded - 1).padStart(4, "0")}@example.com`
            );

            const pendingVerification = yield* billingAccounts.listAll(now, {
              status: "verification_requested",
            });

            assert.strictEqual(pendingVerification.total, 1);
            assert.strictEqual(
              pendingVerification.accounts[0]?.ownerEmail,
              "billing-0001@example.com"
            );

            const emailSearch = yield* billingAccounts.listAll(now, {
              q: "billing-0002",
            });

            assert.strictEqual(emailSearch.total, 1);
            assert.strictEqual(
              emailSearch.accounts[0]?.ownerEmail,
              "billing-0002@example.com"
            );
          }).pipe(
            asInstanceAdmin,
            asSignedIn(),
            Effect.provide(
              Layer.merge(
                makeRepoLayer(pg),
                Layer.succeed(Sessions, {
                  currentUser: Effect.succeed(
                    Option.some({
                      email: "admin@example.com",
                      id: UserIdSchema.make("usr_01h455vb4pex5vsknk084admin"),
                      instanceAdmin: true,
                      ipAddress: Option.none(),
                      signedInAt: DateTime.makeUnsafe(
                        "2027-01-02T12:00:00.000Z"
                      ),
                    })
                  ),
                })
              )
            )
          );
        })
    );
  }
);
