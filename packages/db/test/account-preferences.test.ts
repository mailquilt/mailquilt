import { assert, layer } from "@effect/vitest";
import { AccountPreferences } from "@repo/core";
import { DASHBOARD_UI_LOCALES, UserIdSchema } from "@repo/domain";
import { DateTime, Effect, Layer, Option } from "effect";
import { SqlClient } from "effect/sql";

import { DatabasePortsLive } from "../src/index.ts";
import {
  openMigratedDatabase,
  PostgresLive,
  testCipherLayer,
} from "./postgres.ts";

const USER_ID = UserIdSchema.make("usr_ui_locale_pref");
const OTHER_USER_ID = UserIdSchema.make("usr_ui_locale_other");
const MISSING_USER_ID = UserIdSchema.make("usr_ui_locale_missing");

const preferencesDbLayer = Layer.unwrap(
  Effect.gen(function* buildPreferencesDbLayer() {
    const { pg } = yield* openMigratedDatabase();

    return DatabasePortsLive.pipe(
      Layer.provideMerge(pg),
      Layer.provide(testCipherLayer)
    );
  })
).pipe(Layer.provide(PostgresLive));

layer(preferencesDbLayer, { timeout: 60_000 })(
  "AccountPreferences repository (Postgres)",
  (test) => {
    test.effect(
      "defaults ui_locale to null, updates all 6 shipped locales isolated per user, normalizes regional BCP-47 tags, and clears back to null",
      () =>
        Effect.gen(function* testUiLocaleRepository() {
          const sql = yield* SqlClient.SqlClient;
          const prefs = yield* AccountPreferences;

          yield* sql`
            insert into users (id, name, email)
            values
              (${USER_ID}, 'Priya Shah', 'priya@example.com'),
              (${OTHER_USER_ID}, 'Lukas Weber', 'lukas@example.com')
          `;

          const initial = yield* prefs.getUiLocale(USER_ID);
          assert.isTrue(Option.isSome(initial));
          assert.isNull(Option.getOrThrow(initial));

          const missing = yield* prefs.getUiLocale(MISSING_USER_ID);
          assert.isTrue(Option.isNone(missing));

          const now = DateTime.makeUnsafe("2027-01-02T10:00:00.000Z");

          for (const locale of DASHBOARD_UI_LOCALES) {
            const updated = yield* prefs.setUiLocale({
              now,
              uiLocale: locale,
              userId: USER_ID,
            });

            assert.isTrue(updated);

            const stored = yield* prefs.getUiLocale(USER_ID);
            assert.strictEqual(Option.getOrThrow(stored), locale);
          }

          const otherUser = yield* prefs.getUiLocale(OTHER_USER_ID);
          assert.isNull(Option.getOrThrow(otherUser));

          yield* sql`
            update users set ui_locale = 'fr-CA' where id = ${USER_ID}
          `;

          const normalized = yield* prefs.getUiLocale(USER_ID);
          assert.strictEqual(Option.getOrThrow(normalized), "fr");

          const cleared = yield* prefs.setUiLocale({
            now,
            uiLocale: null,
            userId: USER_ID,
          });

          assert.isTrue(cleared);

          const afterClear = yield* prefs.getUiLocale(USER_ID);
          assert.isNull(Option.getOrThrow(afterClear));

          const missingUpdate = yield* prefs.setUiLocale({
            now,
            uiLocale: "de",
            userId: MISSING_USER_ID,
          });

          assert.isFalse(missingUpdate);
        })
    );
  }
);
