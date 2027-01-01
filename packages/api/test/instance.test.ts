import { assert, layer } from "@effect/vitest";
import {
  MailgunOutbox,
  PostmarkOutbox,
  SendGridOutbox,
  SesOutbox,
  SmtpOutbox,
} from "@repo/core/testing";
import {
  MAX_PASSWORD_LENGTH,
  SIGN_UP_CLOSED,
  TEST_EMAIL_LIMIT,
} from "@repo/domain";
import { Effect, Option, Redacted, Schema } from "effect";
import { SqlClient } from "effect/sql";

import {
  adminClient,
  clientWithCookie,
  errorCode,
  mockedHibpChecker,
  send,
  sessionCookie,
  signedInClient,
  signIn,
  signUp,
  uniqueEmail,
  uniqueIp,
  verificationLinkFor,
} from "./accounts.ts";
import {
  ApiClient,
  APP_URL,
  InstanceAdminCookie,
  makeTestApp,
  TRUSTED_IP_HEADER,
} from "./harness.ts";

const SessionUser = Schema.Struct({
  user: Schema.Struct({ email: Schema.String, instanceAdmin: Schema.Boolean }),
});

const USERNAME = "system-mailer-user";

const PASSWORD = "system-mailer-password";

const FROM = { email: "accounts@example.com", name: "Example Mail" };

const SMTP = {
  host: "smtp.example.com",
  port: 587,
  security: "starttls",
} as const;

const sessionUser = (cookie: string) =>
  Effect.gen(function* readSessionUser() {
    const response = yield* send("GET", "/api/auth/get-session", {
      headers: { cookie },
    });

    return yield* Effect.promise(() => response.json()).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(SessionUser))
    );
  });

const setUp = (email: string) =>
  Effect.gen(function* setUpInstance() {
    const client = yield* ApiClient;

    return yield* client.instance.setUp({
      payload: {
        email,
        name: "Ada",
        password: Redacted.make("a strong first password"),
      },
    });
  });

const sentTo = (to: string) =>
  Effect.gen(function* smtpSentTo() {
    const outbox = yield* SmtpOutbox;

    return (yield* outbox.sent).filter((sent) => sent.email.to === to);
  });

const LEAKED_PASSWORD = "leaked-setup-password-12345";

layer(
  makeTestApp({
    install: "fresh",
    passwordBreachChecker: mockedHibpChecker(LEAKED_PASSWORD),
    systemMailer: "smtp",
  }),
  {
    timeout: "2 minutes",
  }
)("a fresh install", (test) => {
  test.effect(
    "refuses sign-up until first-run setup makes the instance admin",
    () =>
      Effect.gen(function* beforeSetup() {
        const client = yield* ApiClient;

        assert.deepStrictEqual(
          { ...(yield* client.instance.status()) },
          {
            authCaptchaProvider: "none",
            domainConnectEnabled: false,
            hcaptchaSiteKey: null,
            hosted: false,
            imageUploadsEnabled: true,
            magicLinkEnabled: false,
            publicPagesOrigin: null,
            securityLogRetentionDays: 365,
            setUp: false,
            signUp: "invite-only",
            socialProviders: { github: false, google: false },
            telemetryEnvDisabled: false,
            trackingCnameTarget: "mailquilt.test",
            turnstileSiteKey: null,
          }
        );

        const refused = yield* signUp(uniqueEmail());

        assert.strictEqual(refused.status, 403);
        assert.strictEqual(yield* errorCode(refused), SIGN_UP_CLOSED);
      })
  );

  test.effect(
    "refuses a setup password longer than Better Auth signs in with",
    () =>
      Effect.gen(function* passwordTooLong() {
        const client = yield* ApiClient;

        const refused = yield* send("POST", "/api/instance/setup", {
          body: {
            email: uniqueEmail(),
            name: "Ada",
            password: "p".repeat(MAX_PASSWORD_LENGTH + 1),
          },
        });

        assert.strictEqual(refused.status, 400);
        assert.isFalse((yield* client.instance.status()).setUp);
      })
  );

  test.effect("refuses a setup email Better Auth doesn't sign in with", () =>
    Effect.gen(function* emailWithoutSignIn() {
      const client = yield* ApiClient;

      const refused = yield* send("POST", "/api/instance/setup", {
        body: {
          email: "admin@localhost",
          name: "Ada",
          password: "a strong first password",
        },
      });

      assert.strictEqual(refused.status, 400);
      assert.isFalse((yield* client.instance.status()).setUp);
    })
  );

  test.effect("refuses a compromised password during first-run setup", () =>
    Effect.gen(function* compromisedSetupPassword() {
      const client = yield* ApiClient;

      const typedError = yield* client.instance
        .setUp({
          payload: {
            email: uniqueEmail(),
            name: "Ada",
            password: Redacted.make(LEAKED_PASSWORD),
          },
        })
        .pipe(Effect.flip);

      assert.strictEqual(typedError._tag, "PasswordCompromised");

      const refused = yield* send("POST", "/api/instance/setup", {
        body: {
          email: uniqueEmail(),
          name: "Ada",
          password: LEAKED_PASSWORD,
        },
      });

      assert.strictEqual(refused.status, 400);
      assert.deepStrictEqual(yield* Effect.promise(() => refused.json()), {
        _tag: "PasswordCompromised",
      });
      assert.isFalse((yield* client.instance.status()).setUp);
    })
  );

  test.effect(
    "first-run setup makes one instance admin, who signs in with the address as typed, even when two run at once, and never runs again",
    () =>
      Effect.gen(function* firstRunSetup() {
        const client = yield* ApiClient;
        const first = `Ada.${uniqueEmail()}`;
        const second = `Ada.${uniqueEmail()}`;

        const results = yield* Effect.all(
          [first, second].map((email) =>
            setUp(email).pipe(
              Effect.as(Option.some(email)),
              Effect.catchTag("SetupClosed", () =>
                Effect.succeed(Option.none<string>())
              )
            )
          ),
          { concurrency: "unbounded" }
        );

        const admins = results.flatMap((result) =>
          Option.isSome(result) ? [result.value] : []
        );

        assert.strictEqual(admins.length, 1);

        const signedIn = yield* signIn(
          admins[0] ?? "",
          "a strong first password",
          uniqueIp()
        );

        assert.strictEqual(signedIn.status, 200);

        const { user } = yield* sessionUser(sessionCookie(signedIn));

        assert.strictEqual(user.email, admins[0]?.toLowerCase());
        assert.isTrue(user.instanceAdmin);
        assert.isTrue((yield* client.instance.status()).setUp);

        const again = yield* setUp(uniqueEmail()).pipe(Effect.flip);

        assert.strictEqual(again._tag, "SetupClosed");
      })
  );
});

layer(makeTestApp({ install: "fresh", storage: "unconfigured" }), {
  timeout: "2 minutes",
})("an install without object storage", (test) => {
  test.effect("reports imageUploadsEnabled as false on GET /api/instance", () =>
    Effect.gen(function* statusWithoutStorage() {
      const client = yield* ApiClient;
      const status = yield* client.instance.status();

      assert.isFalse(status.imageUploadsEnabled);
    })
  );
});

layer(makeTestApp({ install: "invite-only", systemMailer: "smtp" }), {
  timeout: "2 minutes",
})("an install that was set up", (test) => {
  test.effect(
    "refuses sign-up while invite-only, and allows it while the instance admin keeps it open",
    () =>
      Effect.gen(function* signUpPolicy() {
        const admin = yield* adminClient;

        yield* admin.instance.updateSignUp({
          payload: { signUp: "invite-only" },
        });

        const refused = yield* signUp(uniqueEmail());

        assert.strictEqual(refused.status, 403);
        assert.strictEqual(yield* errorCode(refused), SIGN_UP_CLOSED);

        const opened = yield* admin.instance.updateSignUp({
          payload: { signUp: "open" },
        });

        assert.strictEqual(opened.signUp, "open");
        assert.strictEqual((yield* signUp(uniqueEmail())).status, 200);

        yield* admin.instance.updateSignUp({
          payload: { signUp: "invite-only" },
        });

        assert.strictEqual((yield* signUp(uniqueEmail())).status, 403);
      })
  );

  test.effect("lets only the instance admin see or change the settings", () =>
    Effect.gen(function* adminOnly() {
      const admin = yield* adminClient;

      yield* admin.instance.updateSignUp({ payload: { signUp: "open" } });
      yield* admin.instance.updateSystemMailer({
        payload: { from: FROM, smtp: SMTP },
      });

      const signedOut = yield* ApiClient;
      const member = yield* signedInClient;

      const settings = { payload: { from: FROM, smtp: SMTP } };

      const errors = yield* Effect.all(
        [signedOut, member].flatMap((client) => [
          client.instance.settings().pipe(Effect.flip),
          client.instance
            .updateSignUp({ payload: { signUp: "open" } })
            .pipe(Effect.flip),
          client.instance.updateSystemMailer(settings).pipe(Effect.flip),
          client.instance.update().pipe(Effect.flip),
        ])
      );

      assert.deepStrictEqual(
        errors.map((error) => error._tag),
        [
          "SignInRequired",
          "SignInRequired",
          "SignInRequired",
          "SignInRequired",
          "InstanceAdminRequired",
          "InstanceAdminRequired",
          "InstanceAdminRequired",
          "InstanceAdminRequired",
        ]
      );

      const update = yield* admin.instance.update();

      assert.isFalse(update.updateAvailable);
      assert.isNull(update.latestVersion);
    })
  );

  test.effect("never makes an instance admin through sign-up", () =>
    Effect.gen(function* notThroughSignUp() {
      const admin = yield* adminClient;

      yield* admin.instance.updateSignUp({ payload: { signUp: "open" } });
      yield* admin.instance.updateSystemMailer({
        payload: { from: FROM, smtp: SMTP },
      });

      const email = uniqueEmail();

      yield* send("POST", "/api/auth/sign-up/email", {
        body: {
          email,
          instanceAdmin: true,
          name: "Mallory",
          password: "correct horse battery staple",
        },
        headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
      });

      const link = yield* verificationLinkFor(email);

      assert.isDefined(link);

      yield* send("GET", link.slice(APP_URL.length));

      const cookie = sessionCookie(
        yield* signIn(email, "correct horse battery staple", uniqueIp())
      );

      assert.isFalse((yield* sessionUser(cookie)).user.instanceAdmin);

      const error = yield* (yield* clientWithCookie(cookie)).instance
        .settings()
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "InstanceAdminRequired");
    })
  );

  test.effect(
    "sends account emails through the System Mailer saved in the settings, with its credentials sealed",
    () =>
      Effect.gen(function* savedSystemMailer() {
        const admin = yield* adminClient;
        const cookie = yield* InstanceAdminCookie;
        const sql = yield* SqlClient.SqlClient;

        yield* admin.instance.updateSignUp({ payload: { signUp: "open" } });

        const saved = yield* admin.instance.updateSystemMailer({
          payload: {
            credentials: {
              password: Redacted.make(PASSWORD),
              username: Redacted.make(USERNAME),
            },
            from: FROM,
            smtp: SMTP,
          },
        });

        if (saved.systemMailer?.provider !== "smtp") {
          assert.fail("expected an SMTP system mailer");

          return;
        }

        assert.deepStrictEqual(
          {
            ...saved.systemMailer,
            from: { ...saved.systemMailer.from },
            smtp: { ...saved.systemMailer.smtp },
          },
          {
            from: FROM,
            provider: "smtp",
            signsIn: true,
            smtp: SMTP,
            source: "settings",
          }
        );

        const shown = yield* send("GET", "/api/instance/settings", {
          headers: { cookie },
        });

        const body = yield* Effect.promise(() => shown.text());

        assert.notInclude(body, USERNAME);
        assert.notInclude(body, PASSWORD);

        const [row] = yield* sql<{
          readonly credentials: string;
        }>`select system_mailer_credentials as credentials from instance`;

        assert.notInclude(
          Buffer.from(row?.credentials ?? "", "base64url").toString("latin1"),
          PASSWORD
        );

        const email = uniqueEmail();

        yield* signUp(email);

        const [verification] = yield* sentTo(email);

        assert.isDefined(verification);
        assert.deepStrictEqual({ ...verification.email.from }, FROM);
        assert.deepStrictEqual({ ...verification.settings.server }, SMTP);
        assert.deepStrictEqual(
          verification.settings.credentials.pipe(
            Option.map((credentials) => [
              Redacted.value(credentials.username),
              Redacted.value(credentials.password),
            ])
          ),
          Option.some([USERNAME, PASSWORD])
        );
      })
  );

  test.effect(
    "still answers sign-up and a new verification link when the saved System Mailer can't be read",
    () =>
      Effect.gen(function* unreadableSystemMailer() {
        const admin = yield* adminClient;
        const sql = yield* SqlClient.SqlClient;

        yield* admin.instance.updateSignUp({ payload: { signUp: "open" } });
        yield* admin.instance.updateSystemMailer({
          payload: {
            credentials: {
              password: Redacted.make(PASSWORD),
              username: Redacted.make(USERNAME),
            },
            from: FROM,
            smtp: SMTP,
          },
        });

        yield* sql`update instance set system_mailer_credentials_key_version = 99`;

        const email = uniqueEmail();

        assert.strictEqual((yield* signUp(email)).status, 200);

        const resent = yield* send(
          "POST",
          "/api/auth/send-verification-email",
          {
            body: { email },
          }
        );

        assert.strictEqual(resent.status, 200);
        assert.deepStrictEqual(yield* sentTo(email), []);

        yield* admin.instance.updateSystemMailer({
          payload: { credentials: null, from: FROM, smtp: SMTP },
        });
      })
  );

  test.effect(
    "still answers public instance status when saved System Mailer credentials can't be opened",
    () =>
      Effect.gen(function* unreadableSystemMailerStatus() {
        const admin = yield* adminClient;
        const client = yield* ApiClient;
        const sql = yield* SqlClient.SqlClient;

        yield* admin.instance.updateSystemMailer({
          payload: {
            credentials: {
              password: Redacted.make(PASSWORD),
              username: Redacted.make(USERNAME),
            },
            from: FROM,
            smtp: SMTP,
          },
        });

        yield* sql`update instance set system_mailer_credentials_key_version = 99`;

        const status = yield* client.instance.status();

        assert.isTrue(status.setUp);
        assert.isTrue(status.magicLinkEnabled);

        yield* admin.instance.updateSystemMailer({
          payload: { credentials: null, from: FROM, smtp: SMTP },
        });
      })
  );

  test.effect(
    "keeps the System Mailer's saved credentials only for the server they were entered for",
    () =>
      Effect.gen(function* credentialsStayWithTheirServer() {
        const admin = yield* adminClient;

        yield* admin.instance.updateSystemMailer({
          payload: {
            credentials: {
              password: Redacted.make(PASSWORD),
              username: Redacted.make(USERNAME),
            },
            from: FROM,
            smtp: SMTP,
          },
        });

        const moved = yield* admin.instance
          .updateSystemMailer({
            payload: {
              from: FROM,
              smtp: { ...SMTP, host: "smtp.attacker.test" },
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(moved._tag, "CredentialsRequired");

        const renamed = yield* admin.instance.updateSystemMailer({
          payload: { from: { email: FROM.email }, smtp: SMTP },
        });

        if (renamed.systemMailer?.provider !== "smtp") {
          assert.fail("expected an SMTP system mailer");

          return;
        }

        assert.isTrue(renamed.systemMailer.signsIn);
        assert.deepStrictEqual(
          { ...renamed.systemMailer.from },
          { email: FROM.email, name: null }
        );

        const preservedEmail = uniqueEmail();
        const preservedSignUp = yield* signUp(preservedEmail);

        assert.strictEqual(preservedSignUp.status, 200);

        const [deliveredAfterRename] = yield* sentTo(preservedEmail);

        assert.isDefined(deliveredAfterRename);
        assert.deepStrictEqual(
          deliveredAfterRename?.settings.credentials.pipe(
            Option.map((credentials) => [
              Redacted.value(credentials.username),
              Redacted.value(credentials.password),
            ])
          ),
          Option.some([USERNAME, PASSWORD])
        );

        const removed = yield* admin.instance.updateSystemMailer({
          payload: { credentials: null, from: FROM, smtp: SMTP },
        });

        assert.isTrue(
          removed.systemMailer?.provider === "smtp" &&
            !removed.systemMailer.signsIn
        );

        const blankName = yield* admin.instance.updateSystemMailer({
          payload: {
            from: { email: FROM.email, name: "   " },
            smtp: SMTP,
          },
        });

        assert.strictEqual(blankName.systemMailer?.from.name, null);
      })
  );

  test.effect(
    "supports Amazon SES as a System Mailer provider with sealed credentials and target checks",
    () =>
      Effect.gen(function* multiProviderSystemMailer() {
        const admin = yield* adminClient;
        const cookie = yield* InstanceAdminCookie;
        const sesOutbox = yield* SesOutbox;

        yield* admin.instance.updateSignUp({ payload: { signUp: "open" } });

        const sesKeyId = "AKIAIOSFODNN7EXAMPLE";
        const sesSecret = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";

        const savedSes = yield* admin.instance.updateSystemMailer({
          payload: {
            credentials: {
              accessKeyId: Redacted.make(sesKeyId),
              secretAccessKey: Redacted.make(sesSecret),
            },
            from: FROM,
            provider: "ses",
            ses: { region: "eu-west-1" },
          },
        });

        assert.strictEqual(savedSes.systemMailer?.provider, "ses");

        if (savedSes.systemMailer?.provider !== "ses") {
          assert.fail("expected SES system mailer");

          return;
        }

        assert.deepStrictEqual(
          { ...savedSes.systemMailer.ses },
          { region: "eu-west-1" }
        );

        const settingsText = yield* send("GET", "/api/instance/settings", {
          headers: { cookie },
        }).pipe(Effect.flatMap((res) => Effect.promise(() => res.text())));

        assert.notInclude(settingsText, sesKeyId);
        assert.notInclude(settingsText, sesSecret);

        const sesEmail = uniqueEmail();

        yield* signUp(sesEmail);

        const sesSent = (yield* sesOutbox.sent).filter(
          (entry) => entry.email.to === sesEmail
        );

        assert.strictEqual(sesSent.length, 1);
        assert.strictEqual(sesSent[0]?.settings.account.region, "eu-west-1");

        const movedRegion = yield* admin.instance
          .updateSystemMailer({
            payload: {
              from: FROM,
              provider: "ses",
              ses: { region: "us-east-1" },
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(movedRegion._tag, "CredentialsRequired");

        const renamedSes = yield* admin.instance.updateSystemMailer({
          payload: {
            from: { email: FROM.email, name: "Renamed SES" },
            provider: "ses",
            ses: { region: "eu-west-1" },
          },
        });

        assert.strictEqual(renamedSes.systemMailer?.from.name, "Renamed SES");

        const smtpWithoutClearingCreds = yield* admin.instance
          .updateSystemMailer({
            payload: { from: FROM, provider: "smtp", smtp: SMTP },
          })
          .pipe(Effect.flip);

        assert.strictEqual(
          smtpWithoutClearingCreds._tag,
          "CredentialsRequired"
        );

        const backToSmtp = yield* admin.instance.updateSystemMailer({
          payload: {
            credentials: null,
            from: FROM,
            provider: "smtp",
            smtp: SMTP,
          },
        });

        assert.strictEqual(backToSmtp.systemMailer?.provider, "smtp");
      })
  );

  test.effect(
    "supports Mailgun, Postmark, and SendGrid as System Mailer providers with target-bound credentials and test emails",
    () =>
      Effect.gen(function* nativeApiSystemMailers() {
        const admin = yield* adminClient;
        const cookie = yield* InstanceAdminCookie;
        const mailgunOutbox = yield* MailgunOutbox;
        const postmarkOutbox = yield* PostmarkOutbox;
        const sendgridOutbox = yield* SendGridOutbox;

        const mailgunApiKey = "key-mailgun-system-mailer-secret";

        const savedMailgun = yield* admin.instance.updateSystemMailer({
          payload: {
            credentials: { apiKey: Redacted.make(mailgunApiKey) },
            from: FROM,
            mailgun: { domain: "mg.example.com", region: "eu" },
            provider: "mailgun",
          },
        });

        assert.strictEqual(savedMailgun.systemMailer?.provider, "mailgun");

        if (savedMailgun.systemMailer?.provider !== "mailgun") {
          assert.fail("expected Mailgun system mailer");

          return;
        }

        assert.deepStrictEqual(
          { ...savedMailgun.systemMailer.mailgun },
          { domain: "mg.example.com", region: "eu" }
        );

        const mailgunSettingsBody = yield* send(
          "GET",
          "/api/instance/settings",
          { headers: { cookie } }
        ).pipe(Effect.flatMap((res) => Effect.promise(() => res.text())));

        assert.notInclude(mailgunSettingsBody, mailgunApiKey);

        const movedMailgunDomain = yield* admin.instance
          .updateSystemMailer({
            payload: {
              from: FROM,
              mailgun: { domain: "other.example.com", region: "eu" },
              provider: "mailgun",
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(movedMailgunDomain._tag, "CredentialsRequired");

        const movedMailgunRegion = yield* admin.instance
          .updateSystemMailer({
            payload: {
              from: FROM,
              mailgun: { domain: "mg.example.com", region: "us" },
              provider: "mailgun",
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(movedMailgunRegion._tag, "CredentialsRequired");

        const renamedMailgun = yield* admin.instance.updateSystemMailer({
          payload: {
            from: { email: FROM.email, name: "Mailgun Mailer" },
            mailgun: { domain: "mg.example.com", region: "eu" },
            provider: "mailgun",
          },
        });

        assert.strictEqual(
          renamedMailgun.systemMailer?.from.name,
          "Mailgun Mailer"
        );

        const mailgunRecipient = uniqueEmail();

        const mailgunTest = yield* admin.instance.sendSystemMailerTestEmail({
          payload: { to: mailgunRecipient },
        });

        assert.isString(mailgunTest.messageId);
        assert.isTrue(
          (yield* mailgunOutbox.sent).some(
            (entry) =>
              entry.email.to === mailgunRecipient &&
              entry.settings.account.region === "eu" &&
              entry.settings.account.domain === "mg.example.com"
          )
        );

        const postmarkToken = "pm-server-system-mailer-secret";

        const savedPostmark = yield* admin.instance.updateSystemMailer({
          payload: {
            credentials: { serverToken: Redacted.make(postmarkToken) },
            from: FROM,
            postmark: {
              messageStream: "outbound",
              streamType: "transactional",
            },
            provider: "postmark",
          },
        });

        assert.strictEqual(savedPostmark.systemMailer?.provider, "postmark");

        const postmarkSettingsBody = yield* send(
          "GET",
          "/api/instance/settings",
          { headers: { cookie } }
        ).pipe(Effect.flatMap((res) => Effect.promise(() => res.text())));

        assert.notInclude(postmarkSettingsBody, postmarkToken);

        const movedPostmarkStream = yield* admin.instance
          .updateSystemMailer({
            payload: {
              from: FROM,
              postmark: {
                messageStream: "other-stream",
                streamType: "transactional",
              },
              provider: "postmark",
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(movedPostmarkStream._tag, "CredentialsRequired");

        const updatedPostmarkType = yield* admin.instance.updateSystemMailer({
          payload: {
            from: FROM,
            postmark: { messageStream: "outbound", streamType: "broadcast" },
            provider: "postmark",
          },
        });

        assert.strictEqual(
          updatedPostmarkType.systemMailer?.provider === "postmark"
            ? updatedPostmarkType.systemMailer.postmark.streamType
            : null,
          "broadcast"
        );

        const postmarkRecipient = uniqueEmail();

        const postmarkTest = yield* admin.instance.sendSystemMailerTestEmail({
          payload: { to: postmarkRecipient },
        });

        assert.isString(postmarkTest.messageId);
        assert.isTrue(
          (yield* postmarkOutbox.sent).some(
            (entry) =>
              entry.email.to === postmarkRecipient &&
              entry.settings.account.messageStream === "outbound"
          )
        );

        const sendgridApiKey = "SG.sendgrid-system-mailer-secret";

        const savedSendGrid = yield* admin.instance.updateSystemMailer({
          payload: {
            credentials: { apiKey: Redacted.make(sendgridApiKey) },
            from: FROM,
            provider: "sendgrid",
          },
        });

        assert.strictEqual(savedSendGrid.systemMailer?.provider, "sendgrid");

        const sendgridSettingsBody = yield* send(
          "GET",
          "/api/instance/settings",
          { headers: { cookie } }
        ).pipe(Effect.flatMap((res) => Effect.promise(() => res.text())));

        assert.notInclude(sendgridSettingsBody, sendgridApiKey);

        const renamedSendGrid = yield* admin.instance.updateSystemMailer({
          payload: {
            from: { email: FROM.email, name: "SendGrid Mailer" },
            provider: "sendgrid",
          },
        });

        assert.strictEqual(
          renamedSendGrid.systemMailer?.from.name,
          "SendGrid Mailer"
        );

        const switchWithoutCreds = yield* admin.instance
          .updateSystemMailer({
            payload: {
              from: FROM,
              mailgun: { domain: "mg.example.com", region: "eu" },
              provider: "mailgun",
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(switchWithoutCreds._tag, "CredentialsRequired");

        const sendgridRecipient = uniqueEmail();

        const sendgridTest = yield* admin.instance.sendSystemMailerTestEmail({
          payload: { to: sendgridRecipient },
        });

        assert.isString(sendgridTest.messageId);
        assert.isTrue(
          (yield* sendgridOutbox.sent).some(
            (entry) => entry.email.to === sendgridRecipient
          )
        );

        yield* admin.instance.updateSystemMailer({
          payload: {
            credentials: null,
            from: FROM,
            provider: "smtp",
            smtp: SMTP,
          },
        });
      })
  );
});

const ENVIRONMENT_SMTP = {
  host: "smtp.environment.test",
  port: 465,
  security: "tls",
} as const;

const ENVIRONMENT_FROM = { email: "noreply@environment.test", name: null };

layer(
  makeTestApp({
    systemMailer: "smtp",
    systemMailerConfig: Option.some({
      credentials: Option.none(),
      from: ENVIRONMENT_FROM,
      provider: "smtp",
      smtp: ENVIRONMENT_SMTP,
    }),
  }),
  { timeout: "2 minutes" }
)("an install with the System Mailer in environment variables", (test) => {
  test.effect(
    "sends account emails through it, shows it, and refuses to change it",
    () =>
      Effect.gen(function* systemMailerFromEnvironment() {
        const admin = yield* adminClient;

        assert.deepStrictEqual(
          (yield* admin.instance.settings()).systemMailer?.source,
          "environment"
        );

        const refused = yield* admin.instance
          .updateSystemMailer({ payload: { from: FROM, smtp: SMTP } })
          .pipe(Effect.flip);

        assert.strictEqual(refused._tag, "SystemMailerFromEnvironment");

        const email = uniqueEmail();

        yield* signUp(email);

        const [verification] = yield* sentTo(email);

        assert.isDefined(verification);
        assert.deepStrictEqual(
          { ...verification.email.from },
          ENVIRONMENT_FROM
        );
        assert.deepStrictEqual(
          { ...verification.settings.server },
          ENVIRONMENT_SMTP
        );
      })
  );
});

const ENVIRONMENT_SES = {
  region: "eu-west-1",
} as const;

layer(
  makeTestApp({
    systemMailer: "smtp",
    systemMailerConfig: Option.some({
      credentials: {
        accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
        secretAccessKey: Redacted.make(
          "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
        ),
      },
      from: ENVIRONMENT_FROM,
      provider: "ses",
      ses: ENVIRONMENT_SES,
    }),
  }),
  { timeout: "2 minutes" }
)(
  "an install with an Amazon SES System Mailer in environment variables",
  (test) => {
    test.effect(
      "sends account emails through Amazon SES, shows it, and refuses changes",
      () =>
        Effect.gen(function* sesFromEnvironment() {
          const admin = yield* adminClient;
          const sesOutbox = yield* SesOutbox;

          const settings = yield* admin.instance.settings();

          assert.strictEqual(settings.systemMailer?.source, "environment");
          assert.strictEqual(settings.systemMailer?.provider, "ses");

          const refused = yield* admin.instance
            .updateSystemMailer({
              payload: {
                credentials: {
                  accessKeyId: Redacted.make("AKIAIOSFODNN7OTHER00"),
                  secretAccessKey: Redacted.make(
                    "wJalrXUtnFEMI/K7MDENG/bPxRfiCYOTHERKEY00"
                  ),
                },
                from: FROM,
                provider: "ses",
                ses: ENVIRONMENT_SES,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(refused._tag, "SystemMailerFromEnvironment");

          const email = uniqueEmail();

          yield* signUp(email);

          const sent = (yield* sesOutbox.sent).filter(
            (entry) => entry.email.to === email
          );

          assert.strictEqual(sent.length, 1);
          assert.strictEqual(
            sent[0]?.settings.account.region,
            ENVIRONMENT_SES.region
          );

          const recipient = uniqueEmail();

          const testSent = yield* admin.instance.sendSystemMailerTestEmail({
            payload: { to: recipient },
          });

          assert.isString(testSent.messageId);
          assert.isTrue(
            (yield* sesOutbox.sent).some(
              (entry) => entry.email.to === recipient
            )
          );
        })
    );
  }
);

layer(makeTestApp({ systemMailer: "smtp" }), { timeout: "2 minutes" })(
  "sending a System Mailer test email",
  (test) => {
    test.effect(
      "returns SendFailed when unconfigured, rejects non-admins, sends through saved SMTP, and enforces the rate limit",
      () =>
        Effect.gen(function* systemMailerTestFlow() {
          const admin = yield* adminClient;
          const outbox = yield* SmtpOutbox;
          const recipient = uniqueEmail();

          const unconfigured = yield* admin.instance
            .sendSystemMailerTestEmail({ payload: { to: recipient } })
            .pipe(Effect.flip);

          assert.strictEqual(unconfigured._tag, "SendFailed");

          if (unconfigured._tag === "SendFailed") {
            assert.strictEqual(unconfigured.reason, "unavailable");
          }

          yield* admin.instance.updateSystemMailer({
            payload: {
              credentials: {
                password: Redacted.make(PASSWORD),
                username: Redacted.make(USERNAME),
              },
              from: FROM,
              smtp: SMTP,
            },
          });

          const member = yield* signedInClient;

          const nonAdmin = yield* member.instance
            .sendSystemMailerTestEmail({ payload: { to: recipient } })
            .pipe(Effect.flip);

          assert.strictEqual(nonAdmin._tag, "InstanceAdminRequired");

          const sent = yield* admin.instance.sendSystemMailerTestEmail({
            payload: { to: recipient },
          });

          assert.isString(sent.messageId);
          assert.isTrue(
            (yield* outbox.sent).some((entry) => entry.email.to === recipient)
          );

          const initialAttempts = 2;

          for (
            let count = initialAttempts;
            count < TEST_EMAIL_LIMIT.max;
            count += 1
          ) {
            yield* admin.instance.sendSystemMailerTestEmail({
              payload: { to: recipient },
            });
          }

          const limited = yield* admin.instance
            .sendSystemMailerTestEmail({ payload: { to: recipient } })
            .pipe(Effect.flip);

          assert.strictEqual(limited._tag, "RateLimited");

          const cookie = yield* InstanceAdminCookie;

          const limitedResponse = yield* send(
            "POST",
            "/api/instance/settings/system-mailer/test",
            {
              body: { to: recipient },
              headers: { cookie },
            }
          );

          assert.strictEqual(limitedResponse.status, 429);
          assert.strictEqual(
            limitedResponse.headers.get("RateLimit-Limit"),
            String(TEST_EMAIL_LIMIT.max)
          );
          assert.strictEqual(
            limitedResponse.headers.get("RateLimit-Remaining"),
            "0"
          );
          assert.isNotNull(limitedResponse.headers.get("Retry-After"));
        })
    );
  }
);
