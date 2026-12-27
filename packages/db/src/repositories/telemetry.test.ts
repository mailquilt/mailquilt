import { assert, describe, it } from "@effect/vitest";
import { TelemetrySnapshot } from "@repo/core";
import { Effect, Layer, Option, Stream } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient, Statement } from "effect/sql";
import type { SqlConnection } from "effect/sql";

import { TelemetrySnapshotLive } from "./telemetry.ts";

const makeFakeSqlLayer = (rows: readonly unknown[]) => {
  const connection: SqlConnection.Connection = {
    execute: () => Effect.succeed(rows),
    executeRaw: () => Effect.succeed({ rows }),
    executeStream: () => Stream.empty,
    executeUnprepared: () => Effect.succeed(rows),
    executeValues: () => Effect.succeed([]),
    executeValuesUnprepared: () => Effect.succeed([]),
  };

  const compiler = Statement.makeCompiler({
    dialect: "pg",
    onCustom: () => ["", []],
    onIdentifier: (value) => value,
    onRecordUpdate: () => ["", []],
    placeholder: (index) => `$${index}`,
  });

  return Layer.effect(
    SqlClient.SqlClient,
    SqlClient.make({
      acquirer: Effect.succeed(connection),
      compiler,
      driver: "pg",
      spanAttributes: [],
    }).pipe(Effect.provide(Reactivity.layer))
  );
};

describe("TelemetrySnapshotLive decoding", () => {
  it.effect(
    "decodes markdown template format alongside html and all sending providers",
    () =>
      Effect.gen(function* testMarkdownFormatDecoding() {
        const snapshot = yield* TelemetrySnapshot;
        const result = yield* snapshot.read;

        assert.isTrue(Option.isSome(result));

        if (Option.isSome(result)) {
          assert.deepStrictEqual(result.value.templateFormatsUsed, [
            "html",
            "markdown",
          ]);
          assert.deepStrictEqual(result.value.activeProviders, [
            "smtp",
            "ses",
            "mailgun",
            "postmark",
            "sendgrid",
            "lettermint",
          ]);
          assert.strictEqual(result.value.savedSystemMailerProvider, "ses");
          assert.strictEqual(result.value.signUpPolicy, "invite-only");
        }
      }).pipe(
        Effect.provide(
          TelemetrySnapshotLive.pipe(
            Layer.provide(
              makeFakeSqlLayer([
                {
                  activeProviders: [
                    "smtp",
                    "ses",
                    "mailgun",
                    "postmark",
                    "sendgrid",
                    "lettermint",
                  ],
                  campaignSentTotal: 3,
                  contactCount: 42,
                  customFieldCount: 1,
                  hasApiKeys: true,
                  hasCustomTrackingDomain: false,
                  hasDoubleOptInList: true,
                  hasEnabledSignupForm: false,
                  hasSavedSystemMailer: true,
                  hasTwoFactorUsers: false,
                  hasVerifiedSendingDomain: true,
                  listCount: 2,
                  memberCount: 1,
                  orgCount: 1,
                  savedSystemMailerProvider: "ses",
                  signUpPolicy: "invite-only",
                  templateCount: 2,
                  templateFormatsUsed: ["html", "markdown"],
                },
              ])
            )
          )
        )
      )
  );
});
