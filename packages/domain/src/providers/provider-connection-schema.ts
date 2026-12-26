import { Schema } from "effect";

import { LettermintConnection } from "./lettermint-connection.ts";
import { MailgunConnection } from "./mailgun-connection.ts";
import { PostmarkConnection } from "./postmark-connection.ts";
import { SendGridConnection } from "./sendgrid-connection.ts";
import { SesConnection } from "./ses-connection.ts";
import { SmtpConnection } from "./smtp-connection.ts";

/** Supported sending provider identifiers across Provider Connections and System Mailer. */
export const ProviderKindSchema = Schema.Literals([
  "smtp",
  "ses",
  "mailgun",
  "postmark",
  "sendgrid",
  "lettermint",
]);

export type ProviderKind = typeof ProviderKindSchema.Type;

/** One Organization's configured sending service, told apart by `provider`. */
export const ProviderConnectionSchema = Schema.Union([
  SmtpConnection,
  SesConnection,
  MailgunConnection,
  PostmarkConnection,
  SendGridConnection,
  LettermintConnection,
]);

export type ProviderConnection = typeof ProviderConnectionSchema.Type;
