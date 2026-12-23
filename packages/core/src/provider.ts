import type {
  MailgunConnection,
  MailgunCredentials,
  MailgunTarget,
  PostmarkConnection,
  PostmarkCredentials,
  PostmarkTarget,
  SendGridConnection,
  SendGridCredentials,
  SesConnection,
  SesCredentials,
  SmtpConnection,
  SmtpCredentials,
  SmtpServer,
  StoredMailgunCredentials,
  StoredPostmarkCredentials,
  StoredSendGridCredentials,
  StoredSesCredentials,
} from "@repo/domain";
import { Effect, Option } from "effect";

import { MailgunProvider } from "./mailgun-provider.ts";
import { PostmarkProvider } from "./postmark-provider.ts";
import type { OutgoingEmail } from "./provider-port.ts";
import { SendGridProvider } from "./sendgrid-provider.ts";
import { SesProvider } from "./ses-provider.ts";
import type { SesAccountInput } from "./ses-provider.ts";
import { SmtpProvider } from "./smtp-provider.ts";

/**
 * A Provider Connection with its credentials opened, for sending only.
 * `provider` repeats the connection's, so checking it tells which
 * credentials these are.
 */
export type ProviderConnectionWithCredentials =
  | {
      readonly provider: "smtp";
      readonly connection: SmtpConnection;
      readonly credentials: Option.Option<typeof SmtpCredentials.Type>;
    }
  | {
      readonly provider: "ses";
      readonly connection: SesConnection;
      readonly credentials: typeof StoredSesCredentials.Type;
    }
  | {
      readonly provider: "mailgun";
      readonly connection: MailgunConnection;
      readonly credentials: typeof StoredMailgunCredentials.Type;
    }
  | {
      readonly provider: "postmark";
      readonly connection: PostmarkConnection;
      readonly credentials: typeof StoredPostmarkCredentials.Type;
    }
  | {
      readonly provider: "sendgrid";
      readonly connection: SendGridConnection;
      readonly credentials: typeof StoredSendGridCredentials.Type;
    };

/**
 * Minimal provider target and opened credentials for sending without an org
 * `ProviderConnection` row (used by `SystemMailer` via `sendThrough`).
 */
export type ProviderSendTarget =
  | {
      readonly provider: "smtp";
      readonly smtp: typeof SmtpServer.Type;
      readonly credentials: Option.Option<typeof SmtpCredentials.Type>;
    }
  | {
      readonly provider: "ses";
      readonly ses: SesAccountInput;
      readonly credentials: typeof SesCredentials.Type;
    }
  | {
      readonly provider: "mailgun";
      readonly mailgun: typeof MailgunTarget.Type;
      readonly credentials: typeof MailgunCredentials.Type;
    }
  | {
      readonly provider: "postmark";
      readonly postmark: typeof PostmarkTarget.Type;
      readonly credentials: typeof PostmarkCredentials.Type;
    }
  | {
      readonly provider: "sendgrid";
      readonly credentials: typeof SendGridCredentials.Type;
    };

/**
 * Sends one email through a Provider Connection or minimal send target, with
 * the adapter for its Provider. This is the one place that picks an adapter
 * for sending, so a new Provider adds its case here and the use cases that
 * send (including System Mailer) don't duplicate dispatch (ADR 0015).
 */
export const sendThrough = (
  opened: ProviderConnectionWithCredentials | ProviderSendTarget,
  email: OutgoingEmail
) =>
  Effect.gen(function* sendThroughConnection() {
    if (opened.provider === "ses") {
      const ses = yield* SesProvider;

      return yield* ses.send(
        {
          account: "connection" in opened ? opened.connection.ses : opened.ses,
          credentials: opened.credentials,
        },
        email
      );
    }

    if (opened.provider === "mailgun") {
      const mailgun = yield* MailgunProvider;

      return yield* mailgun.send(
        {
          account:
            "connection" in opened ? opened.connection.mailgun : opened.mailgun,
          credentials: opened.credentials,
        },
        email
      );
    }

    if (opened.provider === "postmark") {
      const postmark = yield* PostmarkProvider;

      return yield* postmark.send(
        {
          account:
            "connection" in opened
              ? opened.connection.postmark
              : opened.postmark,
          credentials: opened.credentials,
        },
        email
      );
    }

    if (opened.provider === "sendgrid") {
      const sendgrid = yield* SendGridProvider;

      return yield* sendgrid.send({ credentials: opened.credentials }, email);
    }

    const smtp = yield* SmtpProvider;

    return yield* smtp.send(
      {
        credentials: opened.credentials,
        server: "connection" in opened ? opened.connection.smtp : opened.smtp,
      },
      email
    );
  });

const SECONDS_PER_MINUTE = 60;

// WARNING: SES gives every account at least 1 email a second, its sandbox's limit, so when the account's limit can't be read this rate never goes over it.
const LOWEST_SES_RATE_PER_SECOND = 1;

/**
 * The most emails a minute that go through a Provider Connection: its own
 * sending rate when it has one; for SES without one, the account's sending
 * limit, read now, or 1 a second when it can't be read; `None` for SMTP
 * without one.
 */
export const sendingRateOf = (opened: ProviderConnectionWithCredentials) =>
  Effect.gen(function* sendingRateOfConnection() {
    const own = Option.fromNullishOr(opened.connection.emailsPerMinute);

    if (Option.isSome(own) || opened.provider !== "ses") {
      return own;
    }

    const ses = yield* SesProvider;

    const perSecond = yield* ses.maxSendRate({
      account: opened.connection.ses,
      credentials: opened.credentials,
    });

    return Option.some(
      Option.getOrElse(perSecond, () => LOWEST_SES_RATE_PER_SECOND) *
        SECONDS_PER_MINUTE
    );
  });
