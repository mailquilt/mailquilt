import {
  LettermintCredentials,
  MailgunCredentials,
  PostmarkCredentials,
  SendGridCredentials,
  SesCredentials,
  SmtpCredentials,
  SmtpServer,
  StoredLettermintCredentials,
  StoredMailgunCredentials,
  StoredPostmarkCredentials,
  StoredSendGridCredentials,
  StoredSesCredentials,
} from "@repo/domain";
import { Effect, Schema } from "effect";

const SmtpCredentialsJson = Schema.fromJsonString(SmtpCredentials);
const SesCredentialsJson = Schema.fromJsonString(SesCredentials);
const StoredSesCredentialsJson = Schema.fromJsonString(StoredSesCredentials);
const MailgunCredentialsJson = Schema.fromJsonString(MailgunCredentials);

const StoredMailgunCredentialsJson = Schema.fromJsonString(
  StoredMailgunCredentials
);

const PostmarkCredentialsJson = Schema.fromJsonString(PostmarkCredentials);

const StoredPostmarkCredentialsJson = Schema.fromJsonString(
  StoredPostmarkCredentials
);

const SendGridCredentialsJson = Schema.fromJsonString(SendGridCredentials);

const StoredSendGridCredentialsJson = Schema.fromJsonString(
  StoredSendGridCredentials
);

const LettermintCredentialsJson = Schema.fromJsonString(LettermintCredentials);

const StoredLettermintCredentialsJson = Schema.fromJsonString(
  StoredLettermintCredentials
);

export const encodeSmtpServer = Schema.encodeEffect(SmtpServer);
export const decodeSmtpServer = Schema.decodeUnknownEffect(SmtpServer);

export const encodeSmtpCredentials = Schema.encodeEffect(SmtpCredentialsJson);
export const decodeSmtpCredentials = Schema.decodeEffect(SmtpCredentialsJson);

export const encodeSesCredentials = Schema.encodeEffect(SesCredentialsJson);
export const decodeSesCredentials = Schema.decodeEffect(SesCredentialsJson);

export const encodeStoredSesCredentials = Schema.encodeEffect(
  StoredSesCredentialsJson
);

export const decodeStoredSesCredentials = Schema.decodeEffect(
  StoredSesCredentialsJson
);

export const encodeMailgunCredentials = Schema.encodeEffect(
  MailgunCredentialsJson
);

export const decodeMailgunCredentials = Schema.decodeEffect(
  MailgunCredentialsJson
);

export const encodeStoredMailgunCredentials = Schema.encodeEffect(
  StoredMailgunCredentialsJson
);

export const decodeStoredMailgunCredentials = Schema.decodeEffect(
  StoredMailgunCredentialsJson
);

export const encodePostmarkCredentials = Schema.encodeEffect(
  PostmarkCredentialsJson
);

export const decodePostmarkCredentials = Schema.decodeEffect(
  PostmarkCredentialsJson
);

export const encodeStoredPostmarkCredentials = Schema.encodeEffect(
  StoredPostmarkCredentialsJson
);

export const decodeStoredPostmarkCredentials = Schema.decodeEffect(
  StoredPostmarkCredentialsJson
);

export const encodeSendGridCredentials = Schema.encodeEffect(
  SendGridCredentialsJson
);

export const decodeSendGridCredentials = Schema.decodeEffect(
  SendGridCredentialsJson
);

export const encodeStoredSendGridCredentials = Schema.encodeEffect(
  StoredSendGridCredentialsJson
);

export const decodeStoredSendGridCredentials = Schema.decodeEffect(
  StoredSendGridCredentialsJson
);

export const encodeLettermintCredentials = Schema.encodeEffect(
  LettermintCredentialsJson
);

export const decodeLettermintCredentials = Schema.decodeEffect(
  LettermintCredentialsJson
);

export const encodeStoredLettermintCredentials = Schema.encodeEffect(
  StoredLettermintCredentialsJson
);

export const decodeStoredLettermintCredentials = Schema.decodeEffect(
  StoredLettermintCredentialsJson
);

// WARNING: a Schema error quotes the value it failed on, here the credentials; replace it before it can reach a log.
export const withoutCredentials =
  (label: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.mapError(() => new Error(`${label} credentials didn't convert`)),
      Effect.orDie
    );
