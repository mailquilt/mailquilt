import { CredentialCipher, Instance } from "@repo/core";
import type {
  SavedSystemMailer,
  SystemMailerChanges,
  SystemMailerTarget,
} from "@repo/core";
import type {
  LettermintCredentials,
  MailgunCredentials,
  PostmarkCredentials,
  SendGridCredentials,
  SesCredentials,
  SmtpCredentials,
} from "@repo/domain";
import {
  CredentialsRequired,
  LettermintTarget,
  MailgunTarget,
  normalizeSenderName,
  PostmarkTarget,
  Sender,
  SetupClosed,
  SignUpPolicySchema,
  SystemMailerSesAccount,
} from "@repo/domain";
import { and, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { Effect, Layer, Option, Redacted, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";

import { Database } from "../database.ts";
import {
  decodeLettermintCredentials,
  decodeMailgunCredentials,
  decodePostmarkCredentials,
  decodeSendGridCredentials,
  decodeSesCredentials,
  decodeSmtpCredentials,
  decodeSmtpServer,
  encodeLettermintCredentials,
  encodeMailgunCredentials,
  encodePostmarkCredentials,
  encodeSendGridCredentials,
  encodeSesCredentials,
  encodeSmtpCredentials,
  encodeSmtpServer,
  withoutCredentials as maskCredentialError,
} from "../helpers/provider-codecs.ts";
import { accounts, instance, users } from "../schema.ts";

const SIGN_UP_BEFORE_SETUP = "invite-only";

const SEALED_FOR = "instance:system_mailer";

const BETTER_AUTH_ID_BYTES = 24;

const decodeSignUp = Schema.decodeUnknownEffect(SignUpPolicySchema);

const decodeSender = Schema.decodeUnknownEffect(Sender);

const decodeSesAccount = Schema.decodeUnknownEffect(SystemMailerSesAccount);

const encodeSesAccount = Schema.encodeEffect(SystemMailerSesAccount);

const decodeMailgunTarget = Schema.decodeUnknownEffect(MailgunTarget);

const encodeMailgunTarget = Schema.encodeEffect(MailgunTarget);

const decodePostmarkTarget = Schema.decodeUnknownEffect(PostmarkTarget);

const encodePostmarkTarget = Schema.encodeEffect(PostmarkTarget);

const decodeLettermintTarget = Schema.decodeUnknownEffect(LettermintTarget);

const encodeLettermintTarget = Schema.encodeEffect(LettermintTarget);

// WARNING: a Schema error quotes the value it failed on, here the credentials; replace it before it can reach a log.
const withoutCredentials = maskCredentialError("System Mailer");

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
      readonly provider: "mailgun";
      readonly credentials: typeof MailgunCredentials.Type;
    }
  | {
      readonly provider: "postmark";
      readonly credentials: typeof PostmarkCredentials.Type;
    }
  | {
      readonly provider: "sendgrid";
      readonly credentials: typeof SendGridCredentials.Type;
    }
  | {
      readonly provider: "lettermint";
      readonly credentials: typeof LettermintCredentials.Type;
    };

const enteredCredentials = (changes: SystemMailerChanges) => {
  if (changes.credentials === "keep") {
    return Option.none<NewCredentials>();
  }

  if (changes.provider === "ses") {
    return Option.some<NewCredentials>({
      credentials: changes.credentials,
      provider: "ses",
    });
  }

  if (changes.provider === "mailgun") {
    return Option.some<NewCredentials>({
      credentials: changes.credentials,
      provider: "mailgun",
    });
  }

  if (changes.provider === "postmark") {
    return Option.some<NewCredentials>({
      credentials: changes.credentials,
      provider: "postmark",
    });
  }

  if (changes.provider === "sendgrid") {
    return Option.some<NewCredentials>({
      credentials: changes.credentials,
      provider: "sendgrid",
    });
  }

  if (changes.provider === "lettermint") {
    return Option.some<NewCredentials>({
      credentials: changes.credentials,
      provider: "lettermint",
    });
  }

  return Option.some<NewCredentials>({
    credentials: changes.credentials,
    provider: "smtp",
  });
};

const settingsOf = (changes: SystemMailerChanges) =>
  Effect.gen(function* settingsOfMailer() {
    if (changes.provider === "ses") {
      return yield* encodeSesAccount(changes.ses);
    }

    if (changes.provider === "mailgun") {
      return yield* encodeMailgunTarget(changes.mailgun);
    }

    if (changes.provider === "postmark") {
      return yield* encodePostmarkTarget(changes.postmark);
    }

    if (changes.provider === "sendgrid") {
      return {};
    }

    if (changes.provider === "lettermint") {
      return yield* encodeLettermintTarget(changes.lettermint);
    }

    return yield* encodeSmtpServer(changes.smtp);
  }).pipe(Effect.orDie);

// WARNING: credentials are encoded with `withoutCredentials`, since an encoding error would quote them.
const credentialsJsonOf = (target: NewCredentials) =>
  withoutCredentials(
    Effect.gen(function* credentialsJson() {
      if (target.provider === "ses") {
        return Option.some(yield* encodeSesCredentials(target.credentials));
      }

      if (target.provider === "mailgun") {
        return Option.some(yield* encodeMailgunCredentials(target.credentials));
      }

      if (target.provider === "postmark") {
        return Option.some(
          yield* encodePostmarkCredentials(target.credentials)
        );
      }

      if (target.provider === "sendgrid") {
        return Option.some(
          yield* encodeSendGridCredentials(target.credentials)
        );
      }

      if (target.provider === "lettermint") {
        return Option.some(
          yield* encodeLettermintCredentials(target.credentials)
        );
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

    if (row.provider === "ses") {
      return Option.some<SavedSystemMailer>({
        from,
        provider: "ses",
        ses: yield* decodeSesAccount(row.settings),
      });
    }

    if (row.provider === "mailgun") {
      return Option.some<SavedSystemMailer>({
        from,
        mailgun: yield* decodeMailgunTarget(row.settings),
        provider: "mailgun",
      });
    }

    if (row.provider === "postmark") {
      return Option.some<SavedSystemMailer>({
        from,
        postmark: yield* decodePostmarkTarget(row.settings),
        provider: "postmark",
      });
    }

    if (row.provider === "sendgrid") {
      return Option.some<SavedSystemMailer>({
        from,
        provider: "sendgrid",
      });
    }

    if (row.provider === "lettermint") {
      return Option.some<SavedSystemMailer>({
        from,
        lettermint: yield* decodeLettermintTarget(row.settings),
        provider: "lettermint",
      });
    }

    return Option.some<SavedSystemMailer>({
      from,
      provider: "smtp",
      signsIn: row.signsIn,
      smtp: yield* decodeSmtpServer(row.settings),
    });
  });

const sameTargetPredicate = (
  changes: SystemMailerChanges,
  settingsJson: string
) => {
  if (changes.provider === "ses") {
    return sql`${instance.systemMailerSettings}->>'region' = ${changes.ses.region}`;
  }

  if (changes.provider === "mailgun") {
    return and(
      sql`${instance.systemMailerSettings}->>'region' = ${changes.mailgun.region}`,
      sql`${instance.systemMailerSettings}->>'domain' = ${changes.mailgun.domain}`
    );
  }

  if (changes.provider === "postmark") {
    return sql`${instance.systemMailerSettings}->>'messageStream' = ${changes.postmark.messageStream}`;
  }

  if (changes.provider === "lettermint") {
    return and(
      sql`${instance.systemMailerSettings}->>'transactionalRoute' = ${changes.lettermint.transactionalRoute}`,
      sql`coalesce(${instance.systemMailerSettings}->>'broadcastRoute', '') = ${changes.lettermint.broadcastRoute ?? ""}`,
      sql`coalesce(${instance.systemMailerSettings}->>'sandboxRoute', '') = ${changes.lettermint.sandboxRoute ?? ""}`
    );
  }

  if (changes.provider === "sendgrid") {
    return sql`true`;
  }

  return sql`${instance.systemMailerSettings} = ${settingsJson}::jsonb`;
};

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

        // WARNING: an SMTP server with no saved sign-in (or no saved mailer yet) has nothing to keep, so it may move anywhere; anything else keeps its credentials only for the same Provider and the same target.
        let keptOnlyForTheSameTarget: ReturnType<typeof and> | undefined;

        if (changes.credentials === "keep") {
          const sameTarget = sameTargetPredicate(
            changes,
            JSON.stringify(settings)
          );

          keptOnlyForTheSameTarget =
            changes.provider === "smtp"
              ? or(
                  isNull(instance.systemMailerCredentials),
                  and(eq(instance.systemMailerProvider, "smtp"), sameTarget)
                )
              : and(
                  eq(instance.systemMailerProvider, changes.provider),
                  isNotNull(instance.systemMailerCredentials),
                  sameTarget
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

          if (mailer.provider === "mailgun") {
            const credentials = yield* withoutCredentials(
              Effect.flatMap(
                Effect.fromOption(openedJson),
                decodeMailgunCredentials
              )
            );

            return Option.some<SystemMailerTarget>({
              credentials,
              from: mailer.from,
              mailgun: mailer.mailgun,
              provider: "mailgun",
            });
          }

          if (mailer.provider === "postmark") {
            const credentials = yield* withoutCredentials(
              Effect.flatMap(
                Effect.fromOption(openedJson),
                decodePostmarkCredentials
              )
            );

            return Option.some<SystemMailerTarget>({
              credentials,
              from: mailer.from,
              postmark: mailer.postmark,
              provider: "postmark",
            });
          }

          if (mailer.provider === "sendgrid") {
            const credentials = yield* withoutCredentials(
              Effect.flatMap(
                Effect.fromOption(openedJson),
                decodeSendGridCredentials
              )
            );

            return Option.some<SystemMailerTarget>({
              credentials,
              from: mailer.from,
              provider: "sendgrid",
            });
          }

          if (mailer.provider === "lettermint") {
            const credentials = yield* withoutCredentials(
              Effect.flatMap(
                Effect.fromOption(openedJson),
                decodeLettermintCredentials
              )
            );

            return Option.some<SystemMailerTarget>({
              credentials,
              from: mailer.from,
              lettermint: mailer.lettermint,
              provider: "lettermint",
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
