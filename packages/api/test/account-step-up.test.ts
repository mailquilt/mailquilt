import { assert, layer } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import { SqlClient } from "effect/sql";

import {
  ageSessionsForEmail,
  clientWithApiKey,
  PASSWORD,
  signUpAndSignIn,
  uniqueEmail,
} from "./accounts.ts";
import { ApiClient, AppFetch, APP_URL, TestApp } from "./harness.ts";

layer(TestApp, { timeout: "2 minutes" })(
  "in-place step-up re-authentication",
  (test) => {
    test.effect(
      "reports auth methods and rejects unauthenticated or API-key requests",
      () =>
        Effect.gen(function* checkStepUpAuth() {
          const anonymous = yield* ApiClient;

          const anonError = yield* anonymous.account
            .stepUpStatus()
            .pipe(Effect.flip);

          assert.strictEqual(anonError._tag, "SignInRequired");

          const { client } = yield* signUpAndSignIn(uniqueEmail());

          const status = yield* client.account.stepUpStatus();
          assert.strictEqual(status.hasPassword, true);
          assert.deepStrictEqual(status.socialProviders, []);

          const org = yield* client.organizations.create({
            payload: { name: "Step Up Org" },
          });

          const createdKey = yield* client.apiKeys.create({
            params: { organizationId: org.id },
            payload: { name: "Key", scopes: ["contacts:read"] },
          });

          const keyClient = yield* clientWithApiKey(createdKey.token);

          const keyError = yield* keyClient.account
            .stepUpStatus()
            .pipe(Effect.flip);

          assert.strictEqual(keyError._tag, "SignInRequired");
        })
    );

    test.effect(
      "rejects a wrong password with 403 InvalidPassword and refreshes a stale session on the right password",
      () =>
        Effect.gen(function* refreshStaleSession() {
          const email = uniqueEmail();
          const { client } = yield* signUpAndSignIn(email);

          const org = yield* client.organizations.create({
            payload: { name: "Stale Session Org" },
          });

          yield* ageSessionsForEmail(email, 15);

          const before = yield* client.apiKeys
            .create({
              params: { organizationId: org.id },
              payload: { name: "Blocked", scopes: ["contacts:read"] },
            })
            .pipe(Effect.flip);

          assert.strictEqual(before._tag, "RecentSignInRequired");

          const wrong = yield* client.account
            .confirmStepUp({
              payload: { password: Redacted.make("not the password") },
            })
            .pipe(Effect.flip);

          assert.strictEqual(wrong._tag, "InvalidPassword");

          const stillStale = yield* client.apiKeys
            .create({
              params: { organizationId: org.id },
              payload: { name: "Still Blocked", scopes: ["contacts:read"] },
            })
            .pipe(Effect.flip);

          assert.strictEqual(stillStale._tag, "RecentSignInRequired");

          const confirmed = yield* client.account.confirmStepUp({
            payload: { password: Redacted.make(PASSWORD) },
          });

          assert.isDefined(confirmed.signedInAt);

          const allowed = yield* client.apiKeys.create({
            params: { organizationId: org.id },
            payload: {
              name: "Allowed After Step-Up",
              scopes: ["contacts:read"],
            },
          });

          assert.strictEqual(allowed.apiKey.name, "Allowed After Step-Up");
        })
    );

    test.effect(
      "returns PasswordNotSet for a passwordless account and rate-limits repeated attempts",
      () =>
        Effect.gen(function* checkPasswordlessAndRateLimit() {
          const email = uniqueEmail();
          const { client, cookie } = yield* signUpAndSignIn(email);
          const sql = yield* SqlClient.SqlClient;

          yield* sql`
            delete from accounts
            where provider_id = 'credential'
              and user_id = (select id from users where lower(email) = lower(${email}))
          `;

          const status = yield* client.account.stepUpStatus();
          assert.strictEqual(status.hasPassword, false);

          const noPasswordError = yield* client.account
            .confirmStepUp({
              payload: { password: Redacted.make(PASSWORD) },
            })
            .pipe(Effect.flip);

          assert.strictEqual(noPasswordError._tag, "PasswordNotSet");

          const fetchApp = yield* AppFetch;

          for (let attempt = 0; attempt < 9; attempt += 1) {
            const response = yield* Effect.promise(() =>
              fetchApp(`${APP_URL}/api/account/step-up`, {
                body: JSON.stringify({ password: PASSWORD }),
                headers: {
                  "content-type": "application/json",
                  cookie,
                  origin: APP_URL,
                },
                method: "POST",
              })
            );

            assert.strictEqual(response.status, 400);
          }

          const limitedResponse = yield* Effect.promise(() =>
            fetchApp(`${APP_URL}/api/account/step-up`, {
              body: JSON.stringify({ password: PASSWORD }),
              headers: {
                "content-type": "application/json",
                cookie,
                origin: APP_URL,
              },
              method: "POST",
            })
          );

          assert.strictEqual(limitedResponse.status, 429);
          assert.isNotNull(limitedResponse.headers.get("retry-after"));
        })
    );

    test.effect(
      "refuses password-only step-up with 403 TwoFactorSignInRequired for 2FA-enabled accounts without refreshing session recency",
      () =>
        Effect.gen(function* rejectTwoFactorPasswordOnlyStepUp() {
          const email = uniqueEmail();
          const { client } = yield* signUpAndSignIn(email);
          const sql = yield* SqlClient.SqlClient;

          const org = yield* client.organizations.create({
            payload: { name: "Two Factor Step Up Org" },
          });

          yield* sql`
            update users
            set two_factor_enabled = true
            where lower(email) = lower(${email})
          `;

          yield* ageSessionsForEmail(email, 15);

          const status = yield* client.account.stepUpStatus();
          assert.strictEqual(status.twoFactorEnabled, true);

          const error = yield* client.account
            .confirmStepUp({
              payload: { password: Redacted.make(PASSWORD) },
            })
            .pipe(Effect.flip);

          assert.strictEqual(error._tag, "TwoFactorSignInRequired");

          const stillStale = yield* client.apiKeys
            .create({
              params: { organizationId: org.id },
              payload: { name: "Blocked", scopes: ["contacts:read"] },
            })
            .pipe(Effect.flip);

          assert.strictEqual(stillStale._tag, "RecentSignInRequired");
        })
    );
  }
);
