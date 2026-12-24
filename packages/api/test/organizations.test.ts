import { assert, layer } from "@effect/vitest";
import { Organization, SidebarCounts } from "@repo/domain";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";

import {
  clientWithCookie,
  send,
  signedInClient,
  signedInPerson,
} from "./accounts.ts";
import { ApiClient, TestApp } from "./harness.ts";

const ORGANIZATION_ID = /^org_[0-7][0-9a-hjkmnp-tv-z]{25}$/u;

layer(TestApp, { timeout: "2 minutes" })("Organizations", (test) => {
  test.effect("makes the person who creates an Organization its owner", () =>
    Effect.gen(function* createAsOwner() {
      const client = yield* signedInClient;

      const created = yield* client.organizations.create({
        payload: { name: "Acme Newsletter" },
      });

      assert.match(created.id, ORGANIZATION_ID);
      assert.strictEqual(created.name, "Acme Newsletter");
      assert.strictEqual(created.role, "owner");

      const fetched = yield* client.organizations.get({
        params: { organizationId: created.id },
      });

      assert.deepStrictEqual(fetched, created);
    })
  );

  test.effect("lists every Organization the person belongs to", () =>
    Effect.gen(function* listOwn() {
      const client = yield* signedInClient;

      assert.deepStrictEqual(yield* client.organizations.list(), []);

      const first = yield* client.organizations.create({
        payload: { name: "Acme" },
      });

      const second = yield* client.organizations.create({
        payload: { name: "Bolt" },
      });

      assert.deepStrictEqual(yield* client.organizations.list(), [
        first,
        second,
      ]);
    })
  );

  test.effect("trims spaces around an Organization name", () =>
    Effect.gen(function* trimmedName() {
      const cookie = yield* signedInPerson;

      const response = yield* send("POST", "/api/organizations", {
        body: { name: "  Acme Newsletter  " },
        headers: { cookie },
      });

      const created = yield* Effect.promise(() => response.json()).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Organization))
      );

      assert.strictEqual(response.status, 201);
      assert.strictEqual(created.name, "Acme Newsletter");
    })
  );

  test.effect("refuses an Organization name that is only spaces", () =>
    Effect.gen(function* blankName() {
      const cookie = yield* signedInPerson;

      const response = yield* send("POST", "/api/organizations", {
        body: { name: "   " },
        headers: { cookie },
      });

      assert.strictEqual(response.status, 400);
    })
  );

  test.effect(
    "renames an Organization, trims spaces, and refuses blank names",
    () =>
      Effect.gen(function* renameOrganization() {
        const cookie = yield* signedInPerson;
        const client = yield* clientWithCookie(cookie);

        const created = yield* client.organizations.create({
          payload: { name: "Acem" },
        });

        const response = yield* send(
          "PUT",
          `/api/organizations/${created.id}/name`,
          { body: { name: "  Acme Newsletter  " }, headers: { cookie } }
        );

        const renamed = yield* Effect.promise(() => response.json()).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Organization))
        );

        assert.strictEqual(response.status, 200);
        assert.strictEqual(renamed.name, "Acme Newsletter");
        assert.deepStrictEqual(yield* client.organizations.list(), [renamed]);

        const blank = yield* send(
          "PUT",
          `/api/organizations/${created.id}/name`,
          { body: { name: "   " }, headers: { cookie } }
        );

        assert.strictEqual(blank.status, 400);

        const nul = yield* send(
          "PUT",
          `/api/organizations/${created.id}/name`,
          { body: { name: "Acme\0Corp" }, headers: { cookie } }
        );

        assert.strictEqual(nul.status, 400);
      })
  );

  test.effect(
    "refuses NUL bytes in Organization name and postal address with 400 instead of reaching Postgres",
    () =>
      Effect.gen(function* rejectNulBytes() {
        const cookie = yield* signedInPerson;
        const client = yield* clientWithCookie(cookie);

        const nameResponse = yield* send("POST", "/api/organizations", {
          body: { name: "Acme\0Corp" },
          headers: { cookie },
        });

        assert.strictEqual(nameResponse.status, 400);

        const created = yield* client.organizations.create({
          payload: { name: "Acme" },
        });

        const addressResponse = yield* send(
          "PUT",
          `/api/organizations/${created.id}/postal-address`,
          {
            body: { postalAddress: "14 Mill Lane\0Bristol" },
            headers: { cookie },
          }
        );

        assert.strictEqual(addressResponse.status, 400);
      })
  );

  test.effect(
    "saves the Organization's postal address, trimmed, and shows it to its members",
    () =>
      Effect.gen(function* savedAddress() {
        const cookie = yield* signedInPerson;
        const client = yield* clientWithCookie(cookie);

        const created = yield* client.organizations.create({
          payload: { name: "Acme" },
        });

        assert.isNull(created.postalAddress);

        const response = yield* send(
          "PUT",
          `/api/organizations/${created.id}/postal-address`,
          {
            body: { postalAddress: "  14 Mill Lane\nBristol BS1 4XE  " },
            headers: { cookie },
          }
        );

        const saved = yield* Effect.promise(() => response.json()).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Organization))
        );

        assert.strictEqual(response.status, 200);
        assert.strictEqual(
          saved.postalAddress,
          "14 Mill Lane\nBristol BS1 4XE"
        );
        assert.deepStrictEqual(
          yield* client.organizations.get({
            params: { organizationId: created.id },
          }),
          saved
        );
        assert.deepStrictEqual(yield* client.organizations.list(), [saved]);
      })
  );

  test.effect("refuses a postal address that is only spaces", () =>
    Effect.gen(function* blankAddress() {
      const cookie = yield* signedInPerson;
      const client = yield* clientWithCookie(cookie);

      const created = yield* client.organizations.create({
        payload: { name: "Acme" },
      });

      const response = yield* send(
        "PUT",
        `/api/organizations/${created.id}/postal-address`,
        { body: { postalAddress: " \n " }, headers: { cookie } }
      );

      assert.strictEqual(response.status, 400);
    })
  );

  test.effect(
    "refuses to create an Organization from another origin's page",
    () =>
      Effect.gen(function* crossOrigin() {
        const cookie = yield* signedInPerson;

        const response = yield* send("POST", "/api/organizations", {
          body: { name: "Acme" },
          headers: { cookie, origin: "https://attacker.example" },
        });

        assert.strictEqual(response.status, 401);
      })
  );

  test.effect(
    "refuses a body larger than 64 KiB without reading it, before sign-in",
    () =>
      Effect.gen(function* oversizedBody() {
        const response = yield* send("POST", "/api/organizations", {
          body: { name: "x".repeat(65 * 1024) },
        });

        assert.strictEqual(response.status, 413);
      })
  );

  test.effect("asks for sign-in without a session", () =>
    Effect.gen(function* signedOut() {
      const client = yield* ApiClient;

      const error = yield* client.organizations.list().pipe(Effect.flip);

      assert.strictEqual(error._tag, "SignInRequired");
    })
  );

  test.effect(
    "stores and updates optional onboardingGoal and enforces its DB check constraint",
    () =>
      Effect.gen(function* onboardingGoalRoundTrip() {
        const owner = yield* signedInClient;

        const skipped = yield* owner.organizations.create({
          payload: { name: "Skipped Goal Org" },
        });

        assert.strictEqual(skipped.onboardingGoal, null);

        const created = yield* owner.organizations.create({
          payload: {
            name: "API Track Org",
            onboardingGoal: "transactional_api",
          },
        });

        assert.strictEqual(created.onboardingGoal, "transactional_api");

        const updated = yield* owner.organizations.updateOnboardingGoal({
          params: { organizationId: created.id },
          payload: { onboardingGoal: "start_newsletter" },
        });

        assert.strictEqual(updated.onboardingGoal, "start_newsletter");

        const cleared = yield* owner.organizations.updateOnboardingGoal({
          params: { organizationId: created.id },
          payload: { onboardingGoal: null },
        });

        assert.strictEqual(cleared.onboardingGoal, null);

        const sql = yield* SqlClient.SqlClient;

        const invalidResult = yield* sql`
          update organizations
          set onboarding_goal = 'bogus_goal'
          where id = ${created.id}
        `.pipe(Effect.exit);

        assert.strictEqual(invalidResult._tag, "Failure");
      })
  );

  test.effect(
    "returns aggregated sidebar resource counts for the Organization",
    () =>
      Effect.gen(function* testSidebarCountsEndpoint() {
        const client = yield* signedInClient;

        const org = yield* client.organizations.create({
          payload: { name: "Counts Org" },
        });

        assert.deepStrictEqual(
          yield* client.organizations.sidebarCounts({
            params: { organizationId: org.id },
          }),
          new SidebarCounts({
            automations: 0,
            campaigns: 0,
            campaignsCapped: false,
            contactFields: 0,
            contacts: 0,
            contactsCapped: false,
            domains: 0,
            lists: 0,
            providers: 0,
            segments: 0,
            suppressions: 0,
            suppressionsCapped: false,
            tags: 0,
            templates: 0,
            templatesCapped: false,
          })
        );

        const list = yield* client.lists.create({
          params: { organizationId: org.id },
          payload: { name: "Newsletter" },
        });

        yield* client.contacts.create({
          params: { organizationId: org.id },
          payload: { email: "ada@example.com", listIds: [list.id] },
        });

        yield* client.tags.create({
          params: { organizationId: org.id },
          payload: { name: "Founders" },
        });

        yield* client.suppressions.add({
          params: { organizationId: org.id },
          payload: { emails: ["blocked@example.com"] },
        });

        assert.deepStrictEqual(
          yield* client.organizations.sidebarCounts({
            params: { organizationId: org.id },
          }),
          new SidebarCounts({
            automations: 0,
            campaigns: 0,
            campaignsCapped: false,
            contactFields: 0,
            contacts: 1,
            contactsCapped: false,
            domains: 0,
            lists: 1,
            providers: 0,
            segments: 0,
            suppressions: 1,
            suppressionsCapped: false,
            tags: 1,
            templates: 0,
            templatesCapped: false,
          })
        );
      })
  );
});
