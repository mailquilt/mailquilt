import { CredentialCipher, Instance } from "@repo/core";
import type {
  SavedSystemMailer,
  SystemMailerChanges,
  SystemMailerTarget,
} from "@repo/core";
import {
  CloudflareAccount,
  CloudflareCredentials,
  CredentialsRequired,
  normalizeSenderName,
  Sender,
  SesCredentials,
  SetupClosed,
  SignUpPolicySchema,
  SmtpCredentials,
  SmtpServer,
  SystemMailerSesAccount,
} from "@repo/domain";
import { and, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { Effect, Layer, Option, Redacted, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";

import { Database } from "./database.ts";
import { accounts, instance, users } from "./schema.ts";

const SIGN_UP_BEFORE_SETUP = "invite-only";

const SEALED_FOR = "instance:system_mailer";

const BETTER_AUTH_ID_BYTES = 24;

const decodeSignUp = Schema.decodeUnknownEffect(SignUpPolicySchema);

const decodeSender = Schema.decodeUnknownEffect(Sender);

const decodeSmtpServer = Schema.decodeUnknownEffect(SmtpServer);

const encodeSmtpServer = Schema.encodeEffect(SmtpServer);

const decodeSesAccount = Schema.decodeUnknownEffect(SystemMailerSesAccount);

const encodeSesAccount = Schema.encodeEffect(SystemMailerSesAccount);

const decodeCloudflareAccount = Schema.decodeUnknownEffect(CloudflareAccount);

const encodeCloudflareAccount = Schema.encodeEffect(CloudflareAccount);

const SmtpCredentialsJson = Schema.fromJsonString(SmtpCredentials);

const SesCredentialsJson = Schema.fromJsonString(SesCredentials);

const CloudflareCredentialsJson = Schema.fromJsonString(CloudflareCredentials);

const encodeSmtpCredentials = Schema.encodeEffect(SmtpCredentialsJson);

const decodeSmtpCredentials = Schema.decodeEffect(SmtpCredentialsJson);

const encodeSesCredentials = Schema.encodeEffect(SesCredentialsJson);

const decodeSesCredentials = Schema.decodeEffect(SesCredentialsJson);

const encodeCloudflareCredentials = Schema.encodeEffect(
  CloudflareCredentialsJson
);

const decodeCloudflareCredentials = Schema.decodeEffect(
  CloudflareCredentialsJson
);

// WARNING: a Schema error quotes the value it failed on, here the credentials; replace it before it can reach a log.
const withoutCredentials = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.mapError(
      () => new Error("System Mailer credentials didn't convert")
    ),
    Effect.orDie
  );

type NewCredentials =
  | {
      readonly provider: "smtp";
      readonly credentials: Option.Option<typeof SmtpCredentials.Type>;
    }
  | {
      readonly provider: "ses";
      readonly credentials: typeof SesCredentials.Type;
    }
  | {
      readonly provider: "cloudflare";
      readonly credentials: typeof CloudflareCredentials.Type;
    };

const enteredCredentials = (changes: SystemMailerChanges) => {
  if (changes.provider === "cloudflare") {
    return changes.credentials === "keep"
      ? Option.none<NewCredentials>()
      : Option.some<NewCredentials>({
          credentials: changes.credentials,
          provider: "cloudflare",
        });
  }

  if (changes.provider === "ses") {
    return changes.credentials === "keep"
      ? Option.none<NewCredentials>()
      : Option.some<NewCredentials>({
          credentials: changes.credentials,
          provider: "ses",
        });
  }

  return changes.credentials === "keep"
    ? Option.none<NewCredentials>()
    : Option.some<NewCredentials>({
        credentials: changes.credentials,
        provider: "smtp",
      });
};

const settingsOf = (changes: SystemMailerChanges) =>
  Effect.gen(function* settingsOfMailer() {
    if (changes.provider === "cloudflare") {
      return yield* encodeCloudflareAccount(changes.cloudflare);
    }

    if (changes.provider === "ses") {
      return yield* encodeSesAccount(changes.ses);
    }

    return yield* encodeSmtpServer(changes.smtp);
  }).pipe(Effect.orDie);

// WARNING: credentials are encoded with `withoutCredentials`, since an encoding error would quote them.
const credentialsJsonOf = (target: NewCredentials) =>
  withoutCredentials(
    Effect.gen(function* credentialsJson() {
      if (target.provider === "cloudflare") {
        return Option.some(
          yield* encodeCloudflareCredentials(target.credentials)
        );
      }

      if (target.provider === "ses") {
        return Option.some(yield* encodeSesCredentials(target.credentials));
      }

      if (Option.isNone(target.credentials)) {
        return Option.none<string>();
      }

      return Option.some(
        yield* encodeSmtpCredentials(target.credentials.value)
      );
    })
  );

const mailerColumns = {
  fromEmail: instance.systemMailerFromEmail,
  fromName: instance.systemMailerFromName,
  provider: instance.systemMailerProvider,
  settings: instance.systemMailerSettings,
};

interface MailerRow {
  readonly fromEmail: string | null;
  readonly fromName: string | null;
  readonly provider: string | null;
  readonly settings: unknown;
  readonly signsIn: boolean;
}

const savedMailer = (row: MailerRow | undefined) =>
  Effect.gen(function* savedSystemMailer() {
    if (
      row?.fromEmail === null ||
      row?.fromEmail === undefined ||
      row.provider === null
    ) {
      return Option.none<SavedSystemMailer>();
    }

    const from = yield* decodeSender({
      email: row.fromEmail,
      name: normalizeSenderName(row.fromName),
    });

    if (row.provider === "cloudflare") {
      return Option.some<SavedSystemMailer>({
        cloudflare: yield* decodeCloudflareAccount(row.settings),
        from,
        provider: "cloudflare",
      });
    }

    if (row.provider === "ses") {
      return Option.some<SavedSystemMailer>({
        from,
        provider: "ses",
        ses: yield* decodeSesAccount(row.settings),
      });
    }

    return Option.some<SavedSystemMailer>({
      from,
      provider: "smtp",
      signsIn: row.signsIn,
      smtp: yield* decodeSmtpServer(row.settings),
    });
  });

/**
 * The install in Postgres: its one `instance` row and who its instance admin
 * is. First-run setup writes the row, the admin and their password in one
 * transaction. The System Mailer's credentials are sealed before they are
 * written and opened only by `systemMailerWithCredentials`. A failed query is
 * a defect.
 */
export const InstanceLive = Layer.effect(
  Instance,
  Effect.gen(function* instanceRepository() {
    const db = yield* Database;
    const cipher = yield* CredentialCipher;
    const random = yield* SecureRandom.SecureRandom;

    const newId = random
      .randomBytes(BETTER_AUTH_ID_BYTES)
      .pipe(Effect.map((bytes) => Base64Url.encode(bytes)));

    const sealedColumns = (target: NewCredentials) =>
      Effect.gen(function* sealMailerCredentials() {
        const json = yield* credentialsJsonOf(target);

        if (Option.isNone(json)) {
          return {
            systemMailerCredentials: null,
            systemMailerCredentialsKeyVersion: null,
          };
        }

        const sealed = yield* cipher.seal(
          Redacted.make(json.value),
          SEALED_FOR
        );

        return {
          systemMailerCredentials: sealed.value,
          systemMailerCredentialsKeyVersion: sealed.keyVersion,
        };
      });

    const saveSystemMailer = (changes: SystemMailerChanges) =>
      Effect.gen(function* saveMailer() {
        const settings = yield* settingsOf(changes);
        const entered = enteredCredentials(changes);

        const credentials = Option.isSome(entered)
          ? yield* sealedColumns(entered.value)
          : {};

        const sameSettings = sql`${instance.systemMailerSettings} = ${JSON.stringify(settings)}::jsonb`;

        // WARNING: an SMTP server with no saved sign-in (or no saved mailer yet) has nothing to keep, so it may move anywhere; anything else keeps its credentials only for the same Provider and the same settings.
        let keptOnlyForTheSameTarget: ReturnType<typeof and> | undefined;

        if (changes.credentials === "keep") {
          keptOnlyForTheSameTarget =
            changes.provider === "smtp"
              ? or(
                  isNull(instance.systemMailerCredentials),
                  and(eq(instance.systemMailerProvider, "smtp"), sameSettings)
                )
              : and(
                  eq(instance.systemMailerProvider, changes.provider),
                  isNotNull(instance.systemMailerCredentials),
                  sameSettings
                );
        }

        const saved = yield* db
          .update(instance)
          .set({
            ...credentials,
            systemMailerFromEmail: changes.from.email,
            systemMailerFromName: normalizeSenderName(changes.from.name),
            systemMailerProvider: changes.provider,
            systemMailerSettings: settings,
            updatedAt: sql`now()`,
          })
          .where(and(eq(instance.id, true), keptOnlyForTheSameTarget))
          .returning({ id: instance.id })
          .pipe(Effect.orDie);

        if (saved.length === 0) {
          return yield* new CredentialsRequired();
        }
      });

    return {
      isAdmin: (user) =>
        db
          .select({ instanceAdmin: users.instanceAdmin })
          .from(users)
          .where(eq(users.id, user))
          .pipe(
            Effect.map(([row]) => row?.instanceAdmin === true),
            Effect.orDie
          ),

      saveSystemMailer,

      setSignUp: (policy) =>
        db
          .update(instance)
          .set({ signUp: policy, updatedAt: sql`now()` })
          .where(eq(instance.id, true))
          .pipe(Effect.asVoid, Effect.orDie),

      setTelemetryEnabled: (enabled) =>
        Effect.gen(function* saveTelemetryEnabled() {
          const [row] = yield* db
            .update(instance)
            .set({ telemetryEnabled: enabled, updatedAt: sql`now()` })
            .where(eq(instance.id, true))
            .returning({
              telemetryEnabled: instance.telemetryEnabled,
              telemetryId: instance.telemetryId,
            })
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* Effect.die(
              new Error("Instance row missing when updating telemetry setting")
            );
          }

          return row;
        }),

      setUp: (admin) =>
        db
          .transaction(() =>
            Effect.gen(function* setUpWithAdmin() {
              const claimed = yield* db
                .insert(instance)
                .values({ telemetryEnabled: admin.telemetryEnabled ?? true })
                .onConflictDoNothing()
                .returning({
                  telemetryEnabled: instance.telemetryEnabled,
                  telemetryId: instance.telemetryId,
                });

              const [row] = claimed;

              if (row === undefined) {
                return yield* new SetupClosed();
              }

              const userId = yield* newId;

              yield* db.insert(users).values({
                email: admin.email,
                emailVerified: true,
                id: userId,
                instanceAdmin: true,
                name: admin.name,
              });

              yield* db.insert(accounts).values({
                accountId: userId,
                id: yield* newId,
                password: admin.passwordHash,
                providerId: "credential",
                userId,
              });

              return row;
            })
          )
          .pipe(
            Effect.catchTag(["SqlError", "EffectDrizzleQueryError"], Effect.die)
          ),

      telemetryState: Effect.gen(function* readTelemetryState() {
        const [row] = yield* db
          .select({
            telemetryEnabled: instance.telemetryEnabled,
            telemetryId: instance.telemetryId,
          })
          .from(instance);

        return Option.fromNullishOr(row);
      }).pipe(Effect.orDie),

      status: Effect.gen(function* instanceStatus() {
        const [row] = yield* db
          .select({
            hasSystemMailer: sql<boolean>`${instance.systemMailerFromEmail} is not null`,
            signUp: instance.signUp,
          })
          .from(instance);

        return {
          hasSystemMailer: row?.hasSystemMailer === true,
          setUp: row !== undefined,
          signUp: yield* decodeSignUp(row?.signUp ?? SIGN_UP_BEFORE_SETUP),
        };
      }).pipe(Effect.orDie),

      systemMailer: Effect.gen(function* systemMailer() {
        const [row] = yield* db
          .select({
            ...mailerColumns,
            signsIn: sql<boolean>`${instance.systemMailerCredentials} is not null`,
          })
          .from(instance);

        return yield* savedMailer(row);
      }).pipe(Effect.orDie),

      systemMailerWithCredentials: Effect.gen(
        function* systemMailerWithCredentials() {
          const [row] = yield* db
            .select({
              ...mailerColumns,
              credentials: instance.systemMailerCredentials,
              credentialsKeyVersion: instance.systemMailerCredentialsKeyVersion,
              signsIn: sql<boolean>`${instance.systemMailerCredentials} is not null`,
            })
            .from(instance)
            .pipe(Effect.orDie);

          const saved = yield* savedMailer(row).pipe(Effect.orDie);

          if (Option.isNone(saved)) {
            return Option.none<SystemMailerTarget>();
          }

          const openedJson =
            row?.credentials === null ||
            row?.credentials === undefined ||
            row.credentialsKeyVersion === null
              ? Option.none<string>()
              : Option.some(
                  Redacted.value(
                    yield* cipher
                      .open(
                        {
                          keyVersion: row.credentialsKeyVersion,
                          value: row.credentials,
                        },
                        SEALED_FOR
                      )
                      .pipe(Effect.orDie)
                  )
                );

          const mailer = saved.value;

          if (mailer.provider === "cloudflare") {
            const credentials = yield* withoutCredentials(
              Effect.flatMap(
                Effect.fromOption(openedJson),
                decodeCloudflareCredentials
              )
            );

            return Option.some<SystemMailerTarget>({
              cloudflare: mailer.cloudflare,
              credentials,
              from: mailer.from,
              provider: "cloudflare",
            });
          }

          if (mailer.provider === "ses") {
            const credentials = yield* withoutCredentials(
              Effect.flatMap(
                Effect.fromOption(openedJson),
                decodeSesCredentials
              )
            );

            return Option.some<SystemMailerTarget>({
              credentials,
              from: mailer.from,
              provider: "ses",
              ses: mailer.ses,
            });
          }

          const credentials = yield* withoutCredentials(
            Option.match(openedJson, {
              onNone: () => Effect.succeedNone,
              onSome: (json) =>
                Effect.map(decodeSmtpCredentials(json), Option.some),
            })
          );

          return Option.some<SystemMailerTarget>({
            credentials,
            from: mailer.from,
            provider: "smtp",
            smtp: mailer.smtp,
          });
        }
      ),
    };
  })
);
