import { assert, layer } from "@effect/vitest";
import { DASHBOARD_UI_LOCALES } from "@repo/domain";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { clientWithApiKey, signUpAndSignIn, uniqueEmail } from "./accounts.ts";
import { ApiClient, AppFetch, APP_URL, TestApp } from "./harness.ts";

const SessionUiLocaleResponse = Schema.Struct({
  user: Schema.Struct({
    uiLocale: Schema.NullOr(Schema.String),
  }),
});

const decodeSessionUiLocale = Schema.decodeUnknownSync(SessionUiLocaleResponse);

layer(TestApp, { timeout: "2 minutes" })(
  "account dashboard UI locale preferences",
  (test) => {
    test.effect(
      "defaults to null in API and Better Auth session, saves all 6 locales isolated per user, clears back to null, and works under read-only billing",
      () =>
        Effect.gen(function* testUiLocaleLifecycle() {
          const anonymous = yield* ApiClient;

          const anonGetError = yield* anonymous.account
            .getUiLocale()
            .pipe(Effect.flip);

          assert.strictEqual(anonGetError._tag, "SignInRequired");

          const anonPutError = yield* anonymous.account
            .updateUiLocale({ payload: { uiLocale: "de" } })
            .pipe(Effect.flip);

          assert.strictEqual(anonPutError._tag, "SignInRequired");

          const fetchApp = yield* AppFetch;
          const userAEmail = uniqueEmail();
          const userA = yield* signUpAndSignIn(userAEmail);
          const userB = yield* signUpAndSignIn(uniqueEmail());

          const initial = yield* userA.client.account.getUiLocale();
          assert.isNull(initial.uiLocale);

          const initialSessionRes = yield* Effect.promise(() =>
            fetchApp(`${APP_URL}/api/auth/get-session`, {
              headers: { cookie: userA.cookie },
            })
          );

          assert.strictEqual(initialSessionRes.status, 200);

          const initialSession = decodeSessionUiLocale(
            yield* Effect.promise(() => initialSessionRes.json())
          );

          assert.isNull(initialSession.user.uiLocale);

          for (const locale of DASHBOARD_UI_LOCALES) {
            const updated = yield* userA.client.account.updateUiLocale({
              payload: { uiLocale: locale },
            });

            assert.strictEqual(updated.uiLocale, locale);

            const readBack = yield* userA.client.account.getUiLocale();
            assert.strictEqual(readBack.uiLocale, locale);
          }

          const updatedSessionRes = yield* Effect.promise(() =>
            fetchApp(`${APP_URL}/api/auth/get-session`, {
              headers: { cookie: userA.cookie },
            })
          );

          const updatedSession = decodeSessionUiLocale(
            yield* Effect.promise(() => updatedSessionRes.json())
          );

          assert.strictEqual(updatedSession.user.uiLocale, "pt");

          const userBLocale = yield* userB.client.account.getUiLocale();
          assert.isNull(userBLocale.uiLocale);

          const org = yield* userA.client.organizations.create({
            payload: { name: "Locale Org" },
          });

          const sql = yield* SqlClient.SqlClient;

          yield* sql`
            update billing_accounts
            set status = 'read_only'
            where id = (
              select billing_account_id
              from organizations
              where id = ${org.id}
            )
          `;

          const underReadOnlyBilling =
            yield* userA.client.account.updateUiLocale({
              payload: { uiLocale: "de" },
            });

          assert.strictEqual(underReadOnlyBilling.uiLocale, "de");

          const cleared = yield* userA.client.account.updateUiLocale({
            payload: { uiLocale: null },
          });

          assert.isNull(cleared.uiLocale);

          const clearedReadBack = yield* userA.client.account.getUiLocale();
          assert.isNull(clearedReadBack.uiLocale);

          const createdKey = yield* userB.client.organizations
            .create({ payload: { name: "API Key Locale Org" } })
            .pipe(
              Effect.flatMap((otherOrg) =>
                userB.client.apiKeys.create({
                  params: { organizationId: otherOrg.id },
                  payload: { name: "Key", scopes: ["contacts:read"] },
                })
              )
            );

          const keyClient = yield* clientWithApiKey(createdKey.token);

          const keyError = yield* keyClient.account
            .updateUiLocale({ payload: { uiLocale: "fr" } })
            .pipe(Effect.flip);

          assert.strictEqual(keyError._tag, "SignInRequired");
        })
    );

    test.effect(
      "rejects unsupported or malformed uiLocale payloads with HTTP 400",
      () =>
        Effect.gen(function* rejectInvalidLocales() {
          const fetchApp = yield* AppFetch;
          const user = yield* signUpAndSignIn(uniqueEmail());

          for (const invalidLocale of ["ja", "en-US", "INVALID", ""]) {
            const response = yield* Effect.promise(() =>
              fetchApp(`${APP_URL}/api/account/ui-locale`, {
                body: JSON.stringify({ uiLocale: invalidLocale }),
                headers: {
                  "content-type": "application/json",
                  cookie: user.cookie,
                  origin: APP_URL,
                },
                method: "PUT",
              })
            );

            assert.strictEqual(response.status, 400);
          }
        })
    );
  }
);
