import { assert, layer } from "@effect/vitest";
import { AddressVerifierOutbox } from "@repo/core/testing";
import { INTEGRATION_VERIFY_LIMIT } from "@repo/domain";
import { Effect, Redacted, Stream } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import {
  clientWithCookie,
  ownOrganization,
  signedInPerson,
  uniqueEmail,
  uniqueIp,
} from "./accounts.ts";
import { assertPublicPageHeaders } from "./campaign-emails.ts";
import {
  APP_URL,
  AppFetch,
  QueueWorker,
  TestApp,
  TRUSTED_IP_HEADER,
} from "./harness.ts";

const csvStream = (csv: string) => Stream.make(new TextEncoder().encode(csv));

const postSignup = (
  slug: string,
  fields: Readonly<Record<string, string>>,
  ip = uniqueIp()
) =>
  Effect.gen(function* submitPublicSignup() {
    const fetch = yield* AppFetch;
    const body = new URLSearchParams(Object.entries(fields)).toString();

    const response = yield* Effect.promise(() =>
      fetch(`${APP_URL}/subscribe/${encodeURIComponent(slug)}`, {
        body,
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          [TRUSTED_IP_HEADER]: ip,
        },
        method: "POST",
        redirect: "manual",
      })
    );

    assertPublicPageHeaders(response.headers);

    return response;
  });

layer(TestApp, { timeout: "2 minutes" })(
  "BYO ZeroBounce address verification Integration",
  (test) => {
    test.effect(
      "connects with write-only sealed key, rejects bad keys, updates/rotates, and disconnects cleanly",
      () =>
        Effect.gen(function* integrationLifecycle() {
          const { client, params } = yield* ownOrganization;
          const verifierOutbox = yield* AddressVerifierOutbox;
          const sql = yield* SqlClient.SqlClient;

          yield* verifierOutbox.clear;

          const initial = yield* client.integrations.getAddressVerification({
            params,
          });

          assert.isNull(initial);

          const badKey = "test-bad-key";

          yield* verifierOutbox.rejectApiKey(
            badKey,
            "ZeroBounce rejected that API key."
          );

          const rejected = yield* client.integrations
            .connectAddressVerification({
              params,
              payload: {
                apiKey: Redacted.make(badKey),
                vendor: "zerobounce",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(rejected._tag, "InvalidIntegrationApiKey");
          assert.isNull(
            yield* client.integrations.getAddressVerification({ params })
          );

          const validKey = "test-key-one";

          const connected =
            yield* client.integrations.connectAddressVerification({
              params,
              payload: {
                apiKey: Redacted.make(validKey),
                vendor: "zerobounce",
              },
            });

          assert.isTrue(connected.id.startsWith("int_"));
          assert.strictEqual(connected.kind, "address-verification");
          assert.strictEqual(connected.vendor, "zerobounce");
          assert.isTrue(connected.enabled);
          assert.deepStrictEqual(connected.settings, {
            actionOnCatchAll: "flag",
            actionOnInvalid: "block",
            onlyUnmailed: true,
            runOnImports: true,
            runOnSignups: true,
          });

          assert.isFalse(JSON.stringify(connected).includes(validKey));

          const storedRows = yield* sql<{
            readonly credentials_key_version: number;
            readonly credentials_sealed: string;
          }>`
            select credentials_sealed, credentials_key_version
            from integrations
            where organization_id = ${params.organizationId}
              and kind = 'address-verification'
          `;

          assert.strictEqual(storedRows.length, 1);
          assert.strictEqual(storedRows[0]?.credentials_key_version, 1);
          assert.isFalse(
            (storedRows[0]?.credentials_sealed ?? "").includes(validKey)
          );

          const updated = yield* client.integrations.updateAddressVerification({
            params,
            payload: {
              enabled: false,
              settings: {
                actionOnCatchAll: "allow",
                actionOnInvalid: "flag",
                onlyUnmailed: false,
                runOnImports: true,
                runOnSignups: false,
              },
            },
          });

          assert.isFalse(updated.enabled);
          assert.strictEqual(updated.settings.actionOnInvalid, "flag");
          assert.strictEqual(updated.settings.actionOnCatchAll, "allow");

          const rotatedKey = "test-key-two";

          const rotated = yield* client.integrations.updateAddressVerification({
            params,
            payload: {
              apiKey: Redacted.make(rotatedKey),
              enabled: true,
            },
          });

          assert.isTrue(rotated.enabled);
          assert.isFalse(JSON.stringify(rotated).includes(rotatedKey));

          const afterRotate = yield* sql<{
            readonly credentials_sealed: string;
          }>`
            select credentials_sealed
            from integrations
            where organization_id = ${params.organizationId}
          `;

          assert.notStrictEqual(
            afterRotate[0]?.credentials_sealed,
            storedRows[0]?.credentials_sealed
          );
          assert.isFalse(
            (afterRotate[0]?.credentials_sealed ?? "").includes(rotatedKey)
          );

          yield* client.integrations.disconnectAddressVerification({ params });
          assert.isNull(
            yield* client.integrations.getAddressVerification({ params })
          );

          const secondDisconnect = yield* client.integrations
            .disconnectAddressVerification({ params })
            .pipe(Effect.flip);

          assert.strictEqual(secondDisconnect._tag, "IntegrationNotFound");
        })
    );

    test.effect(
      "computes exact pre-import estimate and enforces 90-day cache, onlyUnmailed (excluding bounces), action policies, and skip toggle",
      () =>
        Effect.gen(function* importEstimateAndExecution() {
          const { client, params } = yield* ownOrganization;
          const verifierOutbox = yield* AddressVerifierOutbox;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          yield* verifierOutbox.clear;

          yield* client.integrations.connectAddressVerification({
            params,
            payload: {
              apiKey: Redacted.make("zb_import_test_key"),
              settings: {
                actionOnCatchAll: "flag",
                actionOnInvalid: "block",
                onlyUnmailed: true,
                runOnImports: true,
                runOnSignups: true,
              },
              vendor: "zerobounce",
            },
          });

          const cachedContact = yield* client.contacts.create({
            params,
            payload: { email: "cached@example.com" },
          });

          yield* sql`
            update contacts
            set address_verification_status = 'valid',
                address_verified_at = now() - interval '10 days'
            where organization_id = ${params.organizationId}
              and id = ${cachedContact.id}
          `;

          const staleContact = yield* client.contacts.create({
            params,
            payload: { email: "stale@example.com" },
          });

          yield* sql`
            update contacts
            set address_verification_status = 'valid',
                address_verified_at = now() - interval '95 days'
            where organization_id = ${params.organizationId}
              and id = ${staleContact.id}
          `;

          const mailedContact = yield* client.contacts.create({
            params,
            payload: { email: "mailed@example.com" },
          });

          yield* sql`
            insert into contact_engagement (organization_id, contact_id, sent_count, bounced_count)
            values (${params.organizationId}, ${mailedContact.id}, 2, 0)
          `;

          const bouncedContact = yield* client.contacts.create({
            params,
            payload: { email: "bounced@example.com" },
          });

          yield* sql`
            insert into contact_engagement (organization_id, contact_id, sent_count, bounced_count)
            values (${params.organizationId}, ${bouncedContact.id}, 2, 1)
          `;

          yield* verifierOutbox.setEmailVerdict("stale@example.com", "valid");
          yield* verifierOutbox.setEmailVerdict(
            "bounced@example.com",
            "unknown"
          );
          yield* verifierOutbox.setEmailVerdict(
            "bad-mailbox@example.com",
            "invalid"
          );
          yield* verifierOutbox.setEmailVerdict(
            "catchall@example.com",
            "catch-all"
          );
          yield* verifierOutbox.setEmailFailure(
            "flaky-vendor@example.com",
            "unavailable",
            "503"
          );

          const csv = [
            "email",
            "cached@example.com",
            "stale@example.com",
            "mailed@example.com",
            "bounced@example.com",
            "bad-mailbox@example.com",
            "catchall@example.com",
            "CATCHALL@example.com",
            "flaky-vendor@example.com",
            "not-an-email",
          ].join("\n");

          const uploaded = yield* client.contactImports.upload({
            params,
            payload: csvStream(csv),
            query: { filename: "verify-test.csv" },
          });

          const estimate = yield* client.contactImports.verificationEstimate({
            params: { ...params, importId: uploaded.id },
            query: { emailColumn: 0 },
          });

          assert.deepStrictEqual(
            {
              alreadyMailedCount: estimate.alreadyMailedCount,
              billableCount: estimate.billableCount,
              cachedCount: estimate.cachedCount,
              enabled: estimate.enabled,
              onlyUnmailed: estimate.onlyUnmailed,
              totalUniqueCount: estimate.totalUniqueCount,
              vendor: estimate.vendor,
            },
            {
              alreadyMailedCount: 1,
              billableCount: 5,
              cachedCount: 1,
              enabled: true,
              onlyUnmailed: true,
              totalUniqueCount: 7,
              vendor: "zerobounce",
            }
          );

          yield* client.contactImports.start({
            params: { ...params, importId: uploaded.id },
            payload: { mapping: { emailColumn: 0, fields: {} } },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const finished = yield* client.contactImports.get({
            params: { ...params, importId: uploaded.id },
          });

          assert.strictEqual(finished.status, "completed");
          assert.strictEqual(finished.skippedCount, 2);

          const skipped = yield* client.contactImports.skippedRows({
            params: { ...params, importId: uploaded.id },
            query: {},
          });

          assert.strictEqual(skipped.rows.length, 2);
          assert.isTrue(
            skipped.rows.some(
              (row) =>
                row.email === "bad-mailbox@example.com" &&
                row.reason.includes("invalid")
            )
          );

          const verifyCalls = yield* verifierOutbox.verifyCalls;

          const verifiedEmails = verifyCalls
            .map((call) => call.email.toLowerCase())
            .toSorted();

          assert.deepStrictEqual(verifiedEmails, [
            "bad-mailbox@example.com",
            "bounced@example.com",
            "catchall@example.com",
            "flaky-vendor@example.com",
            "stale@example.com",
          ]);

          const page = yield* client.contacts.list({ params, query: {} });

          const byEmail = new Map(
            page.contacts.map((contact) => [
              contact.email.toLowerCase(),
              contact,
            ])
          );

          assert.isUndefined(byEmail.get("bad-mailbox@example.com"));

          const catchAll = byEmail.get("catchall@example.com");

          assert.strictEqual(catchAll?.addressVerificationStatus, "catch-all");
          assert.isNotNull(catchAll?.addressVerifiedAt);
          assert.deepStrictEqual(catchAll?.addressFlags, ["vendor-catch-all"]);

          const bounced = byEmail.get("bounced@example.com");

          assert.strictEqual(bounced?.addressVerificationStatus, "unknown");
          assert.deepStrictEqual(bounced?.addressFlags, ["vendor-unknown"]);

          const flaky = byEmail.get("flaky-vendor@example.com");

          assert.isDefined(flaky);
          assert.isNull(flaky?.addressVerificationStatus);
          assert.isNull(flaky?.addressVerifiedAt);

          yield* verifierOutbox.clear;

          const skipUpload = yield* client.contactImports.upload({
            params,
            payload: csvStream("email\nskipped-zb@example.com\n"),
            query: { filename: "skip-zb.csv" },
          });

          yield* client.contactImports.start({
            params: { ...params, importId: skipUpload.id },
            payload: {
              mapping: { emailColumn: 0, fields: {} },
              skipAddressVerification: true,
            },
          });

          yield* TestClock.withLive(worker.deliverAll);
          assert.deepStrictEqual(yield* verifierOutbox.verifyCalls, []);
        })
    );

    test.effect(
      "runs public signup verification asynchronously and fails open on vendor timeouts/5xx without losing the Contact",
      () =>
        Effect.gen(function* asyncSignupVerification() {
          const { client, params } = yield* ownOrganization;
          const verifierOutbox = yield* AddressVerifierOutbox;
          const worker = yield* QueueWorker;

          yield* verifierOutbox.clear;

          yield* client.integrations.connectAddressVerification({
            params,
            payload: {
              apiKey: Redacted.make("zb_signup_test_key"),
              settings: {
                actionOnCatchAll: "flag",
                actionOnInvalid: "block",
                onlyUnmailed: true,
                runOnImports: true,
                runOnSignups: true,
              },
              vendor: "zerobounce",
            },
          });

          const list = yield* client.lists.create({
            params,
            payload: { name: "ZeroBounce Signup List" },
          });

          const slug = `zb-signup-${list.id.slice(-8)}`;

          yield* client.lists.updateSignupForm({
            params: { ...params, listId: list.id },
            payload: { enabled: true, slug },
          });

          const catchAllEmail = uniqueEmail();

          yield* verifierOutbox.setEmailVerdict(catchAllEmail, "catch-all");

          const response1 = yield* postSignup(slug, {
            email: catchAllEmail,
            website: "",
          });

          assert.strictEqual(response1.status, 303);
          assert.deepStrictEqual(yield* verifierOutbox.verifyCalls, []);

          const delivered1 = yield* TestClock.withLive(worker.deliverAll);

          const verifyJobs1 = delivered1.filter(
            (message) => message._tag === "VerifySignupAddress"
          );

          assert.strictEqual(verifyJobs1.length, 1);
          assert.isFalse(
            JSON.stringify(verifyJobs1[0]).includes(catchAllEmail)
          );

          const contacts1 = yield* client.contacts.list({
            params,
            query: { search: catchAllEmail },
          });

          assert.strictEqual(contacts1.contacts.length, 1);
          assert.strictEqual(
            contacts1.contacts[0]?.addressVerificationStatus,
            "catch-all"
          );
          assert.isNotNull(contacts1.contacts[0]?.addressVerifiedAt);
          assert.deepStrictEqual(contacts1.contacts[0]?.addressFlags, [
            "vendor-catch-all",
          ]);

          const failingEmail = uniqueEmail();

          yield* verifierOutbox.setEmailFailure(
            failingEmail,
            "unavailable",
            "ZeroBounce timed out."
          );

          const response2 = yield* postSignup(slug, {
            email: failingEmail,
            website: "",
          });

          assert.strictEqual(response2.status, 303);

          yield* TestClock.withLive(worker.deliverAll);

          const contacts2 = yield* client.contacts.list({
            params,
            query: { search: failingEmail },
          });

          assert.strictEqual(contacts2.contacts.length, 1);
          assert.isNull(contacts2.contacts[0]?.addressVerificationStatus);
          assert.isNull(contacts2.contacts[0]?.addressVerifiedAt);
          assert.deepStrictEqual(contacts2.contacts[0]?.addressFlags, []);
        })
    );

    test.effect(
      "binds sealed credentials to (organizationId, integrationId) and removes integrations on organization delete",
      () =>
        Effect.gen(function* aadBindingAndOrgCleanup() {
          const orgA = yield* ownOrganization;
          const orgB = yield* ownOrganization;
          const verifierOutbox = yield* AddressVerifierOutbox;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          yield* verifierOutbox.clear;

          yield* orgA.client.integrations.connectAddressVerification({
            params: orgA.params,
            payload: {
              apiKey: Redacted.make("zb_org_a_secret"),
              vendor: "zerobounce",
            },
          });

          yield* orgB.client.integrations.connectAddressVerification({
            params: orgB.params,
            payload: {
              apiKey: Redacted.make("zb_org_b_secret"),
              vendor: "zerobounce",
            },
          });

          const [rowA] = yield* sql<{ readonly credentials_sealed: string }>`
            select credentials_sealed
            from integrations
            where organization_id = ${orgA.params.organizationId}
          `;

          yield* sql`
            update integrations
            set credentials_sealed = ${rowA?.credentials_sealed ?? ""}
            where organization_id = ${orgB.params.organizationId}
          `;

          const uploaded = yield* orgB.client.contactImports.upload({
            params: orgB.params,
            payload: csvStream("email\naad-tamper@example.com\n"),
            query: { filename: "aad-tamper.csv" },
          });

          yield* orgB.client.contactImports.start({
            params: { ...orgB.params, importId: uploaded.id },
            payload: { mapping: { emailColumn: 0, fields: {} } },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const tamperedCalls = yield* verifierOutbox.verifyCalls;

          assert.deepStrictEqual(tamperedCalls, []);

          yield* orgA.client.organizations.delete({
            params: orgA.params,
          });

          yield* TestClock.withLive(worker.deliverAll);

          const remainingRows = yield* sql<{ readonly id: string }>`
            select id
            from integrations
            where organization_id = ${orgA.params.organizationId}
          `;

          assert.strictEqual(remainingRows.length, 0);
        })
    );

    test.effect(
      "connects MillionVerifier and switches to Bouncer, routing vendor through validation, estimates, and import verification",
      () =>
        Effect.gen(function* multiVendorLifecycle() {
          const { client, params } = yield* ownOrganization;
          const verifierOutbox = yield* AddressVerifierOutbox;
          const worker = yield* QueueWorker;

          yield* verifierOutbox.clear;

          const mvConnected =
            yield* client.integrations.connectAddressVerification({
              params,
              payload: {
                apiKey: Redacted.make("mv_live_key_1"),
                vendor: "millionverifier",
              },
            });

          assert.strictEqual(mvConnected.vendor, "millionverifier");

          const uploaded = yield* client.contactImports.upload({
            params,
            payload: csvStream("email\nmv-user@example.com\n"),
            query: { filename: "mv-test.csv" },
          });

          const estimate = yield* client.contactImports.verificationEstimate({
            params: { ...params, importId: uploaded.id },
            query: { emailColumn: 0 },
          });

          assert.strictEqual(estimate.vendor, "millionverifier");
          assert.strictEqual(estimate.billableCount, 1);

          yield* client.contactImports.start({
            params: { ...params, importId: uploaded.id },
            payload: { mapping: { emailColumn: 0, fields: {} } },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const mvVerifyCalls = yield* verifierOutbox.verifyCalls;

          assert.strictEqual(mvVerifyCalls.length, 1);
          assert.strictEqual(mvVerifyCalls[0]?.vendor, "millionverifier");
          assert.strictEqual(mvVerifyCalls[0]?.email, "mv-user@example.com");

          const bouncerConnected =
            yield* client.integrations.connectAddressVerification({
              params,
              payload: {
                apiKey: Redacted.make("bnc_live_key_2"),
                vendor: "bouncer",
              },
            });

          assert.strictEqual(bouncerConnected.id, mvConnected.id);
          assert.strictEqual(bouncerConnected.vendor, "bouncer");

          const rotated = yield* client.integrations.updateAddressVerification({
            params,
            payload: {
              apiKey: Redacted.make("bnc_live_key_3"),
            },
          });

          assert.strictEqual(rotated.vendor, "bouncer");

          const validateCalls = yield* verifierOutbox.validateCalls;

          assert.deepStrictEqual(
            validateCalls.map((call) => call.vendor),
            ["millionverifier", "bouncer", "bouncer"]
          );
        })
    );

    test.effect(
      "returns 429 with INTEGRATION_VERIFY_LIMIT RateLimit-* and Retry-After headers on connect and update",
      () =>
        Effect.gen(function* verifyRateLimitHeaders() {
          const cookie = yield* signedInPerson;
          const owner = yield* clientWithCookie(cookie);
          const fetchApp = yield* AppFetch;
          const verifierOutbox = yield* AddressVerifierOutbox;
          const sql = yield* SqlClient.SqlClient;

          yield* verifierOutbox.clear;

          const org = yield* owner.organizations.create({
            payload: { name: "Verify Rate Limit Org" },
          });

          yield* owner.integrations.connectAddressVerification({
            params: { organizationId: org.id },
            payload: {
              apiKey: Redacted.make("zb_seed_key"),
              vendor: "zerobounce",
            },
          });

          const [memberRow] = yield* sql<{ readonly user_id: string }>`
            select user_id
            from members
            where organization_id = ${org.id}
            limit 1
          `;

          assert.isDefined(memberRow);

          yield* sql`
            insert into rate_limits (key, count, reset_at)
            values (
              ${`integration-verify:user:${memberRow.user_id}`},
              ${INTEGRATION_VERIFY_LIMIT.max},
              now() + interval '5 minutes'
            )
            on conflict (key) do update
            set count = excluded.count, reset_at = excluded.reset_at
          `;

          const url = `${APP_URL}/api/organizations/${org.id}/integrations/address-verification`;

          const connectRes = yield* Effect.promise(() =>
            fetchApp(url, {
              body: JSON.stringify({
                apiKey: "zb_limited_connect",
                vendor: "zerobounce",
              }),
              headers: {
                "content-type": "application/json",
                cookie,
                origin: APP_URL,
              },
              method: "PUT",
            })
          );

          assert.strictEqual(connectRes.status, 429);
          assert.strictEqual(
            connectRes.headers.get("ratelimit-limit"),
            String(INTEGRATION_VERIFY_LIMIT.max)
          );
          assert.strictEqual(
            connectRes.headers.get("ratelimit-remaining"),
            "0"
          );
          assert.isAbove(Number(connectRes.headers.get("retry-after")), 0);
          assert.strictEqual(
            connectRes.headers.get("ratelimit-reset"),
            connectRes.headers.get("retry-after")
          );

          const updateRes = yield* Effect.promise(() =>
            fetchApp(url, {
              body: JSON.stringify({
                apiKey: "zb_limited_rotate",
              }),
              headers: {
                "content-type": "application/json",
                cookie,
                origin: APP_URL,
              },
              method: "PATCH",
            })
          );

          assert.strictEqual(updateRes.status, 429);
          assert.strictEqual(
            updateRes.headers.get("ratelimit-limit"),
            String(INTEGRATION_VERIFY_LIMIT.max)
          );
          assert.strictEqual(updateRes.headers.get("ratelimit-remaining"), "0");
          assert.isAbove(Number(updateRes.headers.get("retry-after")), 0);
          assert.strictEqual(
            updateRes.headers.get("ratelimit-reset"),
            updateRes.headers.get("retry-after")
          );
        })
    );
  }
);
