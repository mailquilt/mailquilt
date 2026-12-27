import { assert, layer } from "@effect/vitest";
import {
  createCsvStreamParser,
  MAX_SUPPRESSIONS_ADDED_AT_ONCE,
  SuppressionIdSchema,
} from "@repo/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import {
  clientWithCookie,
  ownOrganization,
  send,
  signedInPerson,
  signUpAndSignIn,
  uniqueEmail,
} from "./accounts.ts";
import { TestApp } from "./harness.ts";

const SUPPRESSION_ID = /^sup_[0-7][0-9a-hjkmnp-tv-z]{25}$/u;

const NO_SUCH_SUPPRESSION = SuppressionIdSchema.make(
  "sup_00000000000000000000000000"
);

layer(TestApp, { timeout: "2 minutes" })("Suppressions", (test) => {
  test.effect(
    "suppresses addresses by hand, each once whatever its case, and lists them newest first",
    () =>
      Effect.gen(function* addAndList() {
        const { client, params } = yield* ownOrganization;

        const first = yield* client.suppressions.add({
          params,
          payload: { emails: ["ada@example.com"] },
        });

        const second = yield* client.suppressions.add({
          params,
          payload: {
            emails: [
              "Ada@Example.COM",
              "grace@example.com",
              "GRACE@example.com",
            ],
          },
        });

        const page = yield* client.suppressions.list({ params, query: {} });

        assert.deepStrictEqual(
          { ...first },
          { added: 1, alreadySuppressed: 0 }
        );
        assert.deepStrictEqual(
          { ...second },
          { added: 1, alreadySuppressed: 1 }
        );
        assert.deepStrictEqual(
          page.suppressions.map(({ email, reason }) => [email, reason]),
          [
            ["grace@example.com", "manual"],
            ["ada@example.com", "manual"],
          ]
        );
        assert.match(page.suppressions[0]?.id ?? "", SUPPRESSION_ID);
        assert.strictEqual(page.total, 2);
        assert.isNull(page.next);
        assert.isNull(page.previous);
      })
  );

  test.effect(
    "removes a Suppression added by hand, but never one from a bounce or complaint",
    () =>
      Effect.gen(function* removeManualOnly() {
        const { client, params } = yield* ownOrganization;

        yield* client.suppressions.add({
          params,
          payload: {
            emails: [
              "bounced@example.com",
              "complained@example.com",
              "asked@example.com",
            ],
          },
        });

        const sql = yield* SqlClient.SqlClient;

        yield* sql`
          update suppressions
          set reason = case email
            when 'bounced@example.com' then 'hard-bounce'
            else 'complaint'
          end
          where organization_id = ${params.organizationId}
            and email <> 'asked@example.com'`;

        const readded = yield* client.suppressions.add({
          params,
          payload: {
            emails: ["bounced@example.com", "complained@example.com"],
          },
        });

        assert.deepStrictEqual(
          { ...readded },
          { added: 0, alreadySuppressed: 2 }
        );

        const before = yield* client.suppressions.list({ params, query: {} });

        const refused = [];

        for (const suppression of before.suppressions) {
          const removal = client.suppressions.remove({
            params: { ...params, suppressionId: suppression.id },
          });

          if (suppression.reason === "manual") {
            yield* removal;
          } else {
            refused.push((yield* Effect.flip(removal))._tag);
          }
        }

        const missing = yield* client.suppressions
          .remove({ params: { ...params, suppressionId: NO_SUCH_SUPPRESSION } })
          .pipe(Effect.flip);

        const after = yield* client.suppressions.list({ params, query: {} });

        assert.deepStrictEqual(refused, [
          "SuppressionNotRemovable",
          "SuppressionNotRemovable",
        ]);
        assert.strictEqual(missing._tag, "SuppressionNotFound");
        assert.deepStrictEqual(
          after.suppressions.map(({ email, reason }) => [email, reason]),
          [
            ["complained@example.com", "complaint"],
            ["bounced@example.com", "hard-bounce"],
          ]
        );
      })
  );

  test.effect(
    "refuses more than 250 addresses at once, and Suppresses none of them",
    () =>
      Effect.gen(function* tooMany() {
        const cookie = yield* signedInPerson;
        const client = yield* clientWithCookie(cookie);

        const organization = yield* client.organizations.create({
          payload: { name: "Acme" },
        });

        const emails = Array.from(
          { length: MAX_SUPPRESSIONS_ADDED_AT_ONCE + 1 },
          (_, index) => `reader-${index}@example.com`
        );

        const refused = yield* send(
          "POST",
          `/api/organizations/${organization.id}/suppressions`,
          { body: { emails }, headers: { cookie } }
        );

        const page = yield* client.suppressions.list({
          params: { organizationId: organization.id },
          query: {},
        });

        assert.strictEqual(refused.status, 400);
        assert.strictEqual(page.total, 0);
      })
  );

  test.effect(
    "filters Suppressions by case-insensitive email search (escaping LIKE wildcards) and reason, scoped to the Organization",
    () =>
      Effect.gen(function* filterSuppressions() {
        const own = yield* ownOrganization;
        const other = yield* ownOrganization;

        const emails = [
          "Ada.Lovelace@example.com",
          "grace_hopper@example.com",
          "graceXhopper@example.com",
          "pct%user@example.com",
          "pctZuser@example.com",
          "slashuser@example.com",
          "soft@example.com",
          "unsub@example.com",
          "complaint@example.com",
        ] as const;

        yield* own.client.suppressions.add({
          params: own.params,
          payload: { emails },
        });

        yield* other.client.suppressions.add({
          params: other.params,
          payload: { emails: ["ada.other@example.com"] },
        });

        const sql = yield* SqlClient.SqlClient;

        yield* sql`
          update suppressions
          set reason = case lower(email)
            when 'ada.lovelace@example.com' then 'hard-bounce'
            when 'soft@example.com' then 'soft-bounce'
            when 'unsub@example.com' then 'unsubscribed'
            when 'complaint@example.com' then 'complaint'
            else 'manual'
          end
          where organization_id = ${own.params.organizationId}`;

        const bySearch = yield* own.client.suppressions.list({
          params: own.params,
          query: { search: "ADA." },
        });

        const byUnderscore = yield* own.client.suppressions.list({
          params: own.params,
          query: { search: "grace_h" },
        });

        const byPercent = yield* own.client.suppressions.list({
          params: own.params,
          query: { search: "pct%u" },
        });

        const byBackslash = yield* own.client.suppressions.list({
          params: own.params,
          query: { search: "slash\\u" },
        });

        const byReason = yield* own.client.suppressions.list({
          params: own.params,
          query: { reason: "soft-bounce" },
        });

        const byCombined = yield* own.client.suppressions.list({
          params: own.params,
          query: { reason: "hard-bounce", search: "ada" },
        });

        const mismatchedCombined = yield* own.client.suppressions.list({
          params: own.params,
          query: { reason: "manual", search: "ada" },
        });

        const otherOrg = yield* other.client.suppressions.list({
          params: other.params,
          query: { search: "ada" },
        });

        assert.deepStrictEqual(
          bySearch.suppressions.map(({ email }) => email),
          ["Ada.Lovelace@example.com"]
        );
        assert.strictEqual(bySearch.total, 1);

        assert.deepStrictEqual(
          byUnderscore.suppressions.map(({ email }) => email),
          ["grace_hopper@example.com"]
        );
        assert.deepStrictEqual(
          byPercent.suppressions.map(({ email }) => email),
          ["pct%user@example.com"]
        );
        assert.deepStrictEqual(
          byBackslash.suppressions.map(({ email }) => email),
          []
        );
        assert.deepStrictEqual(
          byReason.suppressions.map(({ email, reason }) => [email, reason]),
          [["soft@example.com", "soft-bounce"]]
        );
        assert.deepStrictEqual(
          byCombined.suppressions.map(({ email, reason }) => [email, reason]),
          [["Ada.Lovelace@example.com", "hard-bounce"]]
        );
        assert.strictEqual(mismatchedCombined.total, 0);
        assert.deepStrictEqual(
          otherOrg.suppressions.map(({ email }) => email),
          ["ada.other@example.com"]
        );
      })
  );

  test.effect(
    "streams filtered Suppressions as formula-safe CSV with security headers and Organization isolation",
    () =>
      Effect.gen(function* exportSuppressionsCsv() {
        const own = yield* signUpAndSignIn(uniqueEmail());
        const other = yield* ownOrganization;
        const sql = yield* SqlClient.SqlClient;

        const ownOrg = yield* own.client.organizations.create({
          payload: { name: "Acme" },
        });

        const ownParams = { organizationId: ownOrg.id };

        yield* own.client.suppressions.add({
          params: ownParams,
          payload: {
            emails: ["manual.ada@example.com", "keep@example.com"],
          },
        });

        yield* other.client.suppressions.add({
          params: other.params,
          payload: { emails: ["foreign.ada@example.com"] },
        });

        yield* sql`
          insert into suppressions (id, organization_id, email, reason)
          values ('sup_01h455vb4pex5vsknk084sn001', ${ownOrg.id}, '=cmd@example.com', 'hard-bounce')
        `;

        const response = yield* send(
          "GET",
          `/api/organizations/${ownOrg.id}/suppressions/export?reason=hard-bounce`,
          { headers: { cookie: own.cookie } }
        );

        assert.strictEqual(response.status, 200);
        assert.strictEqual(
          response.headers.get("content-type"),
          "text/csv; charset=utf-8"
        );
        assert.strictEqual(
          response.headers.get("content-disposition"),
          'attachment; filename="suppressions-hard-bounce.csv"'
        );
        assert.strictEqual(response.headers.get("cache-control"), "no-store");
        assert.strictEqual(
          response.headers.get("x-content-type-options"),
          "nosniff"
        );

        const body = yield* Effect.promise(() => response.text());
        const parser = createCsvStreamParser();
        const pushed = parser.push(body);
        const finished = parser.finish();
        assert.isTrue(pushed.ok);
        assert.isTrue(finished.ok);

        if (!pushed.ok || !finished.ok) {
          return;
        }

        const rows = [...pushed.rows, ...finished.rows];
        assert.deepStrictEqual(rows[0], ["email", "reason", "created_at"]);
        assert.strictEqual(rows.length, 2);
        assert.strictEqual(rows[1]?.[0], "'=cmd@example.com");
        assert.strictEqual(rows[1]?.[1], "hard-bounce");

        const filteredResponse = yield* send(
          "GET",
          `/api/organizations/${ownOrg.id}/suppressions/export?search=ada`,
          { headers: { cookie: own.cookie } }
        );

        assert.strictEqual(filteredResponse.status, 200);
        assert.strictEqual(
          filteredResponse.headers.get("content-disposition"),
          'attachment; filename="suppressions.csv"'
        );

        const filteredBody = yield* Effect.promise(() =>
          filteredResponse.text()
        );

        assert.include(filteredBody, "manual.ada@example.com");
        assert.notInclude(filteredBody, "foreign.ada@example.com");
        assert.notInclude(filteredBody, "keep@example.com");
      })
  );
});
