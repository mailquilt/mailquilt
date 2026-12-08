import { Schema } from "effect";

import { SystemMailerSourceSchema } from "./instance.ts";
import {
  CloudflareAccount,
  Sender,
  SesRegion,
  SmtpServer,
} from "./provider-connection.ts";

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

const CloudflareSystemMailerSettings = Schema.Struct({
  ...systemMailerBasics,
  provider: Schema.Literal("cloudflare"),
  cloudflare: CloudflareAccount,
});

/**
 * The configured System Mailer Mailquilt sends its own account emails
 * through, told apart by `provider`. Never exposes credentials.
 */
export const SystemMailerSettingsSchema = Schema.Union([
  SmtpSystemMailerSettings,
  SesSystemMailerSettings,
  CloudflareSystemMailerSettings,
]);

export type SystemMailerSettings = typeof SystemMailerSettingsSchema.Type;
