import { Schema } from "effect";

import { MailgunConnection } from "./mailgun-connection.ts";
import { MailtrapConnection } from "./mailtrap-connection.ts";
import { PostmarkConnection } from "./postmark-connection.ts";
import { SesConnection } from "./ses-connection.ts";
import { SmtpConnection } from "./smtp-connection.ts";

/** One Organization's configured sending service, told apart by `provider`. */
export const ProviderConnectionSchema = Schema.Union([
  SmtpConnection,
  SesConnection,
  MailgunConnection,
  MailtrapConnection,
  PostmarkConnection,
]);

export type ProviderConnection = typeof ProviderConnectionSchema.Type;
