import { assert, describe, it } from "@effect/vitest";
import { SendFailed, UserIdSchema } from "@repo/domain";
import {
  Context,
  DateTime,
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

import { CurrentUser } from "../account/current-user.ts";
import { MailgunProvider } from "../providers/mailgun/mailgun-provider.ts";
import { PostmarkProvider } from "../providers/postmark/postmark-provider.ts";
import { SendDeferred } from "../providers/send-errors.ts";
import { SendGridProvider } from "../providers/sendgrid/sendgrid-provider.ts";
import { SesProvider } from "../providers/ses/ses-provider.ts";
import { SmtpProvider } from "../providers/smtp/smtp-provider.ts";
import { RateLimiter } from "../security/rate-limiter.ts";
import { InstanceAdmin } from "./instance-admin.ts";
import { PublicUrl } from "./instance-config.ts";
import { Instance } from "./instance.ts";
import { SystemMailerConfig } from "./system-mailer-config.ts";
import type { SystemMailerTarget } from "./system-mailer-config.ts";
import {
  sendBillingPaymentFailedEmail,
  sendBillingReadOnlyReminderEmail,
  sendEmailVerification,
  sendInvitationEmail,
  sendMagicLinkEmail,
  sendPasswordResetEmail,
  sendSecurityAlertEmail,
  sendSystemMailerTestEmail,
  SYSTEM_MAILER_DRAIN_TIMEOUT,
  SystemMailer,
  SystemMailerAfterResponding,
  SystemMailerLive,
} from "./system-mailer.ts";
import type { SystemEmail } from "./system-mailer.ts";

const EMAIL: SystemEmail = {
  html: "<p>Open this link</p>",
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
  Layer.mock(MailgunProvider, {}),
  Layer.mock(PostmarkProvider, {}),
  Layer.mock(SendGridProvider, {})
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
                    Layer.mock(MailgunProvider, {}),
                    Layer.mock(PostmarkProvider, {}),
                    Layer.mock(SendGridProvider, {}),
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
    "dispatches account emails and test emails through SMTP, SES, Mailgun, Postmark, and SendGrid via sendThrough",
    () =>
      Effect.gen(function* dispatchAcrossProviders() {
        const sesCalls: string[] = [];
        const smtpCalls: string[] = [];
        const mailgunCalls: string[] = [];
        const postmarkCalls: string[] = [];
        const sendgridCalls: string[] = [];

        const testDeps = Layer.mergeAll(
          Layer.succeed(InstanceAdmin, {
            id: UserIdSchema.make("usr_system_mailer_test"),
          }),
          Layer.succeed(CurrentUser, {
            email: "admin@example.com",
            id: UserIdSchema.make("usr_system_mailer_test"),
            ipAddress: Option.some("203.0.113.10"),
            sessionId: "sess_system_mailer_test",
            signedInAt: DateTime.makeUnsafe("2026-12-23T00:00:00.000Z"),
          }),
          Layer.succeed(RateLimiter, {
            consume: () =>
              Effect.succeed({
                allowed: true,
                limit: 10,
                remaining: 9,
                resetSeconds: 600,
              }),
          }),
          Layer.mock(Instance, {})
        );

        yield* Effect.gen(function* sendViaSmtp() {
          const mailer = yield* SystemMailer;
          yield* mailer.send(EMAIL);
        }).pipe(
          Effect.provide(
            SystemMailerLive.pipe(
              Layer.provide(
                Layer.mergeAll(
                  Layer.succeed(SystemMailerConfig, CONFIGURED_MAILER),
                  Layer.mock(Instance, {}),
                  Layer.mock(SesProvider, {}),
                  Layer.mock(MailgunProvider, {}),
                  Layer.mock(PostmarkProvider, {}),
                  Layer.mock(SendGridProvider, {}),
                  Layer.mock(SmtpProvider, {
                    send: (_settings, email) => {
                      smtpCalls.push(`${email.to}:${email.html ?? ""}`);

                      return Effect.succeed({ messageId: "smtp_1" });
                    },
                  })
                )
              )
            )
          )
        );

        assert.deepStrictEqual(smtpCalls, [
          "person@example.com:<p>Open this link</p>",
        ]);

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
                  Layer.mock(MailgunProvider, {}),
                  Layer.mock(PostmarkProvider, {}),
                  Layer.mock(SendGridProvider, {}),
                  Layer.mock(SesProvider, {
                    send: (settings, email) => {
                      sesCalls.push(
                        `${settings.account.region}:${email.to}:${email.html ?? ""}`
                      );

                      return Effect.succeed({ messageId: "ses_1" });
                    },
                  })
                )
              )
            )
          )
        );

        assert.deepStrictEqual(sesCalls, [
          "eu-west-1:person@example.com:<p>Open this link</p>",
        ]);

        const mailgunTarget: SystemMailerTarget = {
          credentials: { apiKey: Redacted.make("key-mg-secret") },
          from: { email: "accounts@example.com", name: "Mailquilt" },
          mailgun: { domain: "mg.example.com", region: "eu" },
          provider: "mailgun",
        };

        const mailgunProviders = Layer.mergeAll(
          Layer.mock(SmtpProvider, {}),
          Layer.mock(SesProvider, {}),
          Layer.mock(PostmarkProvider, {}),
          Layer.mock(SendGridProvider, {}),
          Layer.mock(MailgunProvider, {
            send: (settings, email) => {
              mailgunCalls.push(
                `${settings.account.region}:${settings.account.domain}:${email.to}:${email.text}`
              );

              return Effect.succeed({ messageId: "mg_1" });
            },
          })
        );

        yield* Effect.gen(function* sendViaMailgun() {
          const mailer = yield* SystemMailer;
          yield* mailer.send(EMAIL);
          yield* sendSystemMailerTestEmail("tester@example.com");
        }).pipe(
          Effect.provide(
            SystemMailerLive.pipe(
              Layer.provideMerge(
                Layer.mergeAll(
                  Layer.succeed(SystemMailerConfig, Option.some(mailgunTarget)),
                  testDeps,
                  mailgunProviders
                )
              )
            )
          )
        );

        assert.strictEqual(mailgunCalls.length, 2);
        assert.strictEqual(
          mailgunCalls[0],
          "eu:mg.example.com:person@example.com:Open this link"
        );
        assert.include(mailgunCalls[1] ?? "", "Mailgun (EU, mg.example.com)");

        const postmarkTarget: SystemMailerTarget = {
          credentials: { serverToken: Redacted.make("pm-secret-token") },
          from: { email: "accounts@example.com", name: "Mailquilt" },
          postmark: { messageStream: "outbound", streamType: "transactional" },
          provider: "postmark",
        };

        const postmarkProviders = Layer.mergeAll(
          Layer.mock(SmtpProvider, {}),
          Layer.mock(SesProvider, {}),
          Layer.mock(MailgunProvider, {}),
          Layer.mock(SendGridProvider, {}),
          Layer.mock(PostmarkProvider, {
            send: (settings, email) => {
              postmarkCalls.push(
                `${settings.account.messageStream}:${settings.account.streamType}:${email.to}:${email.text}`
              );

              return Effect.succeed({ messageId: "pm_1" });
            },
          })
        );

        yield* Effect.gen(function* sendViaPostmark() {
          const mailer = yield* SystemMailer;
          yield* mailer.send(EMAIL);
          yield* sendSystemMailerTestEmail("tester@example.com");
        }).pipe(
          Effect.provide(
            SystemMailerLive.pipe(
              Layer.provideMerge(
                Layer.mergeAll(
                  Layer.succeed(
                    SystemMailerConfig,
                    Option.some(postmarkTarget)
                  ),
                  testDeps,
                  postmarkProviders
                )
              )
            )
          )
        );

        assert.strictEqual(postmarkCalls.length, 2);
        assert.strictEqual(
          postmarkCalls[0],
          "outbound:transactional:person@example.com:Open this link"
        );
        assert.include(postmarkCalls[1] ?? "", "Postmark (outbound)");

        const sendgridTarget: SystemMailerTarget = {
          credentials: { apiKey: Redacted.make("SG.secret-token") },
          from: { email: "accounts@example.com", name: "Mailquilt" },
          provider: "sendgrid",
        };

        const sendgridProviders = Layer.mergeAll(
          Layer.mock(SmtpProvider, {}),
          Layer.mock(SesProvider, {}),
          Layer.mock(MailgunProvider, {}),
          Layer.mock(PostmarkProvider, {}),
          Layer.mock(SendGridProvider, {
            send: (settings, email) => {
              sendgridCalls.push(
                `${Redacted.value(settings.credentials.apiKey)}:${email.to}:${email.text}`
              );

              return Effect.succeed({ messageId: "sg_1" });
            },
          })
        );

        yield* Effect.gen(function* sendViaSendGrid() {
          const mailer = yield* SystemMailer;
          yield* mailer.send(EMAIL);
          yield* sendSystemMailerTestEmail("tester@example.com");
        }).pipe(
          Effect.provide(
            SystemMailerLive.pipe(
              Layer.provideMerge(
                Layer.mergeAll(
                  Layer.succeed(
                    SystemMailerConfig,
                    Option.some(sendgridTarget)
                  ),
                  testDeps,
                  sendgridProviders
                )
              )
            )
          )
        );

        assert.strictEqual(sendgridCalls.length, 2);
        assert.strictEqual(
          sendgridCalls[0],
          "SG.secret-token:person@example.com:Open this link"
        );
        assert.include(sendgridCalls[1] ?? "", "SendGrid");
      })
  );
});

describe("System Mailer account emails", () => {
  it.effect(
    "sends multipart HTML and plain-text account emails using PublicUrl branding and falls back without PublicUrl",
    () =>
      Effect.gen(function* sendsMultipartAccountEmails() {
        const sent: SystemEmail[] = [];

        const recordingMailer = Layer.succeed(SystemMailer, {
          send: (email) =>
            Effect.sync(() => {
              sent.push(email);
            }),
        });

        const publicUrl = Layer.succeed(PublicUrl, {
          origin: "https://app.mailquilt.example",
        });

        yield* Effect.gen(function* triggerAllAccountEmails() {
          yield* sendEmailVerification(
            "ada@example.com",
            "https://app.mailquilt.example/api/auth/verify-email?token=v1"
          );
          yield* sendMagicLinkEmail(
            "ada@example.com",
            "https://app.mailquilt.example/api/auth/magic-link/verify?token=m1"
          );
          yield* sendPasswordResetEmail(
            "ada@example.com",
            "https://app.mailquilt.example/reset-password?token=r1"
          );
          yield* sendInvitationEmail({
            organizationName: "Acme Roasters",
            role: "admin",
            to: "sam@example.com",
            url: "https://app.mailquilt.example/invitations/accept?token=i1",
          });
          yield* sendSecurityAlertEmail({
            action: "API key created",
            actorEmail: "ada@example.com",
            detail: 'Created API key "Sync".',
            organizationName: "Acme Roasters",
            to: "owner@example.com",
          });
        }).pipe(Effect.provide(Layer.mergeAll(recordingMailer, publicUrl)));

        assert.strictEqual(sent.length, 5);

        for (const email of sent) {
          assert.isString(email.html);
          assert.include(email.html ?? "", "<!doctype html>");
          assert.include(
            email.html ?? "",
            "https://app.mailquilt.example/mailquilt-logo-dark.png"
          );
        }

        const withoutOrigin: SystemEmail[] = [];

        yield* sendEmailVerification(
          "ada@example.com",
          "https://untrusted.example/api/auth/verify-email?token=v2"
        ).pipe(
          Effect.provide(
            Layer.succeed(SystemMailer, {
              send: (email) =>
                Effect.sync(() => {
                  withoutOrigin.push(email);
                }),
            })
          )
        );

        assert.strictEqual(withoutOrigin.length, 1);
        assert.notInclude(withoutOrigin[0]?.html ?? "", "<img ");
      })
  );

  it.effect(
    "links payment-failed and read-only reminder emails to /billing rather than the dashboard root",
    () =>
      Effect.gen(function* sendsBillingEmailsWithBillingPath() {
        const sent: SystemEmail[] = [];

        const recordingMailer = Layer.succeed(SystemMailer, {
          send: (email) =>
            Effect.sync(() => {
              sent.push(email);
            }),
        });

        const publicUrl = Layer.succeed(PublicUrl, {
          origin: "https://app.mailquilt.example",
        });

        yield* Effect.gen(function* triggerBillingEmails() {
          yield* sendBillingPaymentFailedEmail({
            graceEndsAt: DateTime.makeUnsafe("2026-12-30T00:00:00.000Z"),
            to: "owner@example.com",
          });
          yield* sendBillingReadOnlyReminderEmail({
            day: 1,
            deleteAfter: DateTime.makeUnsafe("2027-01-20T00:00:00.000Z"),
            to: "owner@example.com",
          });
        }).pipe(Effect.provide(Layer.mergeAll(recordingMailer, publicUrl)));

        assert.strictEqual(sent.length, 2);

        for (const email of sent) {
          assert.include(email.text, "https://app.mailquilt.example/billing");
          assert.include(
            email.html ?? "",
            'href="https://app.mailquilt.example/billing"'
          );
        }
      })
  );
});
