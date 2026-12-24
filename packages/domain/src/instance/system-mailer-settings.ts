import { Schema } from "effect";

import { MailgunTarget } from "../providers/mailgun-connection.ts";
import { PostmarkTarget } from "../providers/postmark-connection.ts";
import {
  Sender,
  SesRegion,
  SmtpServer,
} from "../providers/provider-connection.ts";
import { SystemMailerSourceSchema } from "./instance.ts";

/** Which Amazon SES Region the System Mailer sends through. Holds no credentials. */
export const SystemMailerSesAccount = Schema.Struct({
  region: SesRegion,
});

const systemMailerBasics = {
  source: SystemMailerSourceSchema,
  from: Sender,
};

const SmtpSystemMailerSettings = Schema.Struct({
  ...systemMailerBasics,
  provider: Schema.Literal("smtp"),
  smtp: SmtpServer,
  signsIn: Schema.Boolean,
});

const SesSystemMailerSettings = Schema.Struct({
  ...systemMailerBasics,
  provider: Schema.Literal("ses"),
  ses: SystemMailerSesAccount,
});

const MailgunSystemMailerSettings = Schema.Struct({
  ...systemMailerBasics,
  provider: Schema.Literal("mailgun"),
  mailgun: MailgunTarget,
});

const PostmarkSystemMailerSettings = Schema.Struct({
  ...systemMailerBasics,
  provider: Schema.Literal("postmark"),
  postmark: PostmarkTarget,
});

const SendGridSystemMailerSettings = Schema.Struct({
  ...systemMailerBasics,
  provider: Schema.Literal("sendgrid"),
});

/**
 * The configured System Mailer Mailquilt sends its own account emails
 * through, told apart by `provider`. Never exposes credentials.
 */
export const SystemMailerSettingsSchema = Schema.Union([
  SmtpSystemMailerSettings,
  SesSystemMailerSettings,
  MailgunSystemMailerSettings,
  PostmarkSystemMailerSettings,
  SendGridSystemMailerSettings,
]);

export type SystemMailerSettings = typeof SystemMailerSettingsSchema.Type;
