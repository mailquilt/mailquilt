import { assert, describe, it } from "@effect/vitest";
import { SendFailed } from "@repo/domain";
import {
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  Redacted,
  Ref,
  Scope,
} from "effect";
import { TestClock } from "effect/testing";

import { CloudflareEmailProvider } from "./cloudflare-email-provider.ts";
import { Instance } from "./instance.ts";
import { SendDeferred } from "./send-deferred.ts";
import { SesProvider } from "./ses-provider.ts";
import { SmtpProvider } from "./smtp-provider.ts";
import { SystemMailerConfig } from "./system-mailer-config.ts";
import type { SystemMailerTarget } from "./system-mailer-config.ts";
import {
  SYSTEM_MAILER_DRAIN_TIMEOUT,
  SystemMailer,
  SystemMailerAfterResponding,
  SystemMailerLive,
} from "./system-mailer.ts";
import type { SystemEmail } from "./system-mailer.ts";

const EMAIL: SystemEmail = {
  subject: "Verify your email address for Mailquilt",
  text: "Open this link",
  to: "person@example.com",
};

describe("System Mailer after responding", () => {
  it.effect("answers before the email is sent, and sends it afterwards", () =>
    Effect.gen(function* afterResponding() {
      const serverAnswers = yield* Deferred.make<undefined>();
      const delivered = yield* Deferred.make<SystemEmail>();
      const sent = yield* Ref.make<readonly SystemEmail[]>([]);

      const slowServer = Layer.succeed(SystemMailer, {
        send: (email) =>
          Deferred.await(serverAnswers).pipe(
            Effect.andThen(Ref.update(sent, (emails) => [...emails, email])),
            Effect.andThen(Deferred.succeed(delivered, email)),
            Effect.asVoid
          ),
      });

      yield* Effect.gen(function* sendThroughMailer() {
        const mailer = yield* SystemMailer;

        yield* mailer.send(EMAIL);

        assert.deepStrictEqual(yield* Ref.get(sent), []);

        yield* Deferred.succeed(serverAnswers, undefined);

        assert.deepStrictEqual(yield* Deferred.await(delivered), EMAIL);
      }).pipe(
        Effect.provide(
          SystemMailerAfterResponding.pipe(Layer.provide(slowServer))
        )
      );
    })
  );

  it.effect("drains in-flight account emails when its scope closes", () =>
    Effect.gen(function* drainsOnShutdown() {
      const releaseSend = yield* Deferred.make<undefined>();
      const sent = yield* Ref.make<readonly SystemEmail[]>([]);

      const slowServer = Layer.succeed(SystemMailer, {
        send: (email) =>
          Deferred.await(releaseSend).pipe(
            Effect.andThen(Ref.update(sent, (emails) => [...emails, email])),
            Effect.asVoid
          ),
      });

      const scope = yield* Scope.make();

      const context = yield* Layer.buildWithScope(
        SystemMailerAfterResponding.pipe(Layer.provide(slowServer)),
        scope
      );

      const mailer = Context.get(context, SystemMailer);

      yield* mailer.send(EMAIL);

      const closeFiber = yield* Effect.forkChild(Scope.close(scope, Exit.void));
      yield* Effect.yieldNow;

      assert.deepStrictEqual(yield* Ref.get(sent), []);

      yield* Deferred.succeed(releaseSend, undefined);
      yield* Fiber.join(closeFiber);

      assert.deepStrictEqual(yield* Ref.get(sent), [EMAIL]);
    })
  );

  it.effect(
    "bounds shutdown and interrupts hung sends after the drain timeout",
    () =>
      Effect.gen(function* boundsHungSend() {
        const interrupted = yield* Ref.make(false);
        const warnings: string[] = [];

        const logger = Logger.formatJson.pipe(
          Logger.map((line) => warnings.push(line))
        );

        const hungServer = Layer.succeed(SystemMailer, {
          send: () =>
            Effect.never.pipe(
              Effect.onInterrupt(() => Ref.set(interrupted, true))
            ),
        });

        const scope = yield* Scope.make();

        const context = yield* Layer.buildWithScope(
          SystemMailerAfterResponding.pipe(Layer.provide(hungServer)),
          scope
        ).pipe(Effect.provide(Logger.layer([logger])));

        const mailer = Context.get(context, SystemMailer);

        yield* mailer.send(EMAIL);

        const closeFiber = yield* Effect.forkChild(
          Scope.close(scope, Exit.void)
        );

        yield* Effect.yieldNow;

        yield* TestClock.adjust(SYSTEM_MAILER_DRAIN_TIMEOUT);
        yield* Fiber.join(closeFiber);

        assert.isTrue(yield* Ref.get(interrupted));
        assert.isAtLeast(warnings.length, 1);
        assert.include(warnings[0] ?? "", "Timed out waiting");
      })
  );
});

const CONFIGURED_MAILER: Option.Option<SystemMailerTarget> = Option.some({
  credentials: Option.none(),
  from: { email: "no-reply@mailquilt.test", name: "Mailquilt" },
  provider: "smtp",
  smtp: {
    host: "smtp.example.com",
    port: 587,
    security: "starttls",
  },
});

const EMPTY_PROVIDERS = Layer.mergeAll(
  Layer.mock(SmtpProvider, {}),
  Layer.mock(SesProvider, {}),
  Layer.mock(CloudflareEmailProvider, {})
);

const captureWarnings = () => {
  const lines: string[] = [];

  const logger = Logger.formatJson.pipe(Logger.map((line) => lines.push(line)));

  return { layer: Logger.layer([logger]), lines };
};

describe("SystemMailerLive warning logs", () => {
  it.effect(
    "logs a scrubbed warning without leaking recipient email or subject when unconfigured, unreadable, failed, deferred, or defecting",
    () =>
      Effect.gen(function* verifySystemMailerWarnings() {
        const secretEmail: SystemEmail = {
          subject: "Security alert for Acme Secret Org",
          text: "Sensitive body",
          to: "victim.o'brien@example.com",
        };

        const unconfigured = captureWarnings();

        yield* Effect.gen(function* runUnconfigured() {
          const mailer = yield* SystemMailer;
          yield* mailer.send(secretEmail);
        }).pipe(
          Effect.provide(
            SystemMailerLive.pipe(
              Layer.provide(
                Layer.mergeAll(
                  Layer.succeed(SystemMailerConfig, Option.none()),
                  Layer.mock(Instance, {
                    systemMailerWithCredentials: Effect.succeed(Option.none()),
                  }),
                  EMPTY_PROVIDERS
                )
              )
            )
          ),
          Effect.provide(unconfigured.layer)
        );

        assert.strictEqual(unconfigured.lines.length, 1);
        assert.include(unconfigured.lines[0] ?? "", "not configured");
        assert.notInclude(unconfigured.lines[0] ?? "", secretEmail.to);
        assert.notInclude(unconfigured.lines[0] ?? "", secretEmail.subject);

        const unreadable = captureWarnings();

        yield* Effect.gen(function* runUnreadable() {
          const mailer = yield* SystemMailer;
          yield* mailer.send(secretEmail);
        }).pipe(
          Effect.provide(
            SystemMailerLive.pipe(
              Layer.provide(
                Layer.mergeAll(
                  Layer.succeed(SystemMailerConfig, Option.none()),
                  Layer.mock(Instance, {
                    systemMailerWithCredentials: Effect.die(
                      new Error(
                        "decrypt failed for postgres://u:s3cr3t@db/mq and admin@example.com Bearer tok_123"
                      )
                    ),
                  }),
                  EMPTY_PROVIDERS
                )
              )
            )
          ),
          Effect.provide(unreadable.layer)
        );

        assert.strictEqual(unreadable.lines.length, 1);
        assert.include(unreadable.lines[0] ?? "", "settings couldn't be read");
        assert.notInclude(unreadable.lines[0] ?? "", "s3cr3t");
        assert.notInclude(unreadable.lines[0] ?? "", "admin@example.com");
        assert.notInclude(unreadable.lines[0] ?? "", "tok_123");
        assert.notInclude(unreadable.lines[0] ?? "", secretEmail.to);

        const smtpCases = [
          {
            effect: Effect.fail(
              new SendFailed({
                detail: `550 rejected ${secretEmail.to}`,
                reason: "rejected",
              })
            ),
            expectedFragment: "rejected",
          },
          {
            effect: Effect.fail(
              new SendDeferred({
                everyEmail: false,
                failed: new SendFailed({
                  detail: `451 greylisted ${secretEmail.to}`,
                  reason: "unreachable",
                }),
              })
            ),
            expectedFragment: "unreachable",
          },
          {
            effect: Effect.die(
              new Error(
                "SMTP socket crashed for o'brien@example.com with mq_live_secret and https://u:pw@smtp.local"
              )
            ),
            expectedFragment: "SMTP socket crashed",
          },
        ] as const;

        for (const testCase of smtpCases) {
          const captured = captureWarnings();

          yield* Effect.gen(function* runSmtpFailure() {
            const mailer = yield* SystemMailer;
            yield* mailer.send(secretEmail);
          }).pipe(
            Effect.provide(
              SystemMailerLive.pipe(
                Layer.provide(
                  Layer.mergeAll(
                    Layer.succeed(SystemMailerConfig, CONFIGURED_MAILER),
                    Layer.mock(Instance, {}),
                    Layer.mock(SesProvider, {}),
                    Layer.mock(CloudflareEmailProvider, {}),
                    Layer.mock(SmtpProvider, {
                      send: () => testCase.effect,
                    })
                  )
                )
              )
            ),
            Effect.provide(captured.layer)
          );

          assert.strictEqual(captured.lines.length, 1);
          const [line = ""] = captured.lines;

          assert.include(line, "System Mailer couldn't send an account email");
          assert.include(line, testCase.expectedFragment);
          assert.notInclude(line, secretEmail.to);
          assert.notInclude(line, secretEmail.subject);
          assert.notInclude(line, "o'brien@example.com");
          assert.notInclude(line, "mq_live_secret");
          assert.notInclude(line, "u:pw");
          assert.notInclude(line, "550 rejected");
          assert.notInclude(line, "451 greylisted");
        }
      })
  );

  it.effect(
    "dispatches account emails through Amazon SES and Cloudflare Email",
    () =>
      Effect.gen(function* dispatchAcrossProviders() {
        const sesCalls: string[] = [];
        const cloudflareCalls: string[] = [];

        const sesTarget: SystemMailerTarget = {
          credentials: {
            accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
            secretAccessKey: Redacted.make("secret-key"),
          },
          from: { email: "accounts@example.com", name: "Mailquilt" },
          provider: "ses",
          ses: { region: "eu-west-1" },
        };

        yield* Effect.gen(function* sendViaSes() {
          const mailer = yield* SystemMailer;
          yield* mailer.send(EMAIL);
        }).pipe(
          Effect.provide(
            SystemMailerLive.pipe(
              Layer.provide(
                Layer.mergeAll(
                  Layer.succeed(SystemMailerConfig, Option.some(sesTarget)),
                  Layer.mock(Instance, {}),
                  Layer.mock(SmtpProvider, {}),
                  Layer.mock(CloudflareEmailProvider, {}),
                  Layer.mock(SesProvider, {
                    send: (settings, email) => {
                      sesCalls.push(`${settings.account.region}:${email.to}`);

                      return Effect.succeed({ messageId: "ses_1" });
                    },
                  })
                )
              )
            )
          )
        );

        assert.deepStrictEqual(sesCalls, ["eu-west-1:person@example.com"]);

        const cfTarget: SystemMailerTarget = {
          cloudflare: { accountId: "023e105f4ecef8ad9ca31a8372d0c353" },
          credentials: { apiToken: Redacted.make("cf-token") },
          from: { email: "accounts@example.com", name: null },
          provider: "cloudflare",
        };

        yield* Effect.gen(function* sendViaCloudflare() {
          const mailer = yield* SystemMailer;
          yield* mailer.send(EMAIL);
        }).pipe(
          Effect.provide(
            SystemMailerLive.pipe(
              Layer.provide(
                Layer.mergeAll(
                  Layer.succeed(SystemMailerConfig, Option.some(cfTarget)),
                  Layer.mock(Instance, {}),
                  Layer.mock(SmtpProvider, {}),
                  Layer.mock(SesProvider, {}),
                  Layer.mock(CloudflareEmailProvider, {
                    send: (settings, email) => {
                      cloudflareCalls.push(
                        `${settings.account.accountId}:${email.to}`
                      );

                      return Effect.succeed({ messageId: "cf_1" });
                    },
                  })
                )
              )
            )
          )
        );

        assert.deepStrictEqual(cloudflareCalls, [
          "023e105f4ecef8ad9ca31a8372d0c353:person@example.com",
        ]);
      })
  );
});
