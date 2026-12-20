import {
  CredentialCipher,
  currentOrganizationId,
  currentUserId,
  ProviderConnections,
} from "@repo/core";
import type {
  ProviderConnectionChanges,
  ProviderConnectionWithCredentials,
  StoredNewProviderConnection,
} from "@repo/core";
import type { OrganizationId } from "@repo/domain";
import {
  CredentialsRequired,
  MailgunAccount,
  MailtrapAccount,
  newProviderConnectionId,
  normalizeSenderName,
  PostmarkAccount,
  ProviderConnectionSchema,
  ProviderConnectionNotFound,
  SendGridAccount,
  SesAccount,
  SmtpCredentials,
  SmtpServer,
  StoredMailgunCredentials,
  StoredMailtrapCredentials,
  StoredPostmarkCredentials,
  StoredSendGridCredentials,
  StoredSesCredentials,
} from "@repo/domain";
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import {
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  pipe,
  Redacted,
  Schema,
} from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "./database.ts";
import { requireActingRole } from "./require-acting-role.ts";
import { providerConnections, sendSlots } from "./schema.ts";

const decodeConnection = Schema.decodeUnknownEffect(ProviderConnectionSchema);

const decodeProvider = Schema.decodeUnknownEffect(
  Schema.Literals([
    "ses",
    "smtp",
    "mailgun",
    "mailtrap",
    "postmark",
    "sendgrid",
  ])
);

const StoredMailgunAccountJson = Schema.toCodecJson(MailgunAccount);

const decodeStoredMailgunAccountJson = Schema.decodeUnknownEffect(
  StoredMailgunAccountJson
);

const encodeMailgunAccount = Schema.encodeEffect(MailgunAccount);

const MailgunCredentialsJson = Schema.fromJsonString(StoredMailgunCredentials);

const encodeMailgunCredentials = Schema.encodeEffect(MailgunCredentialsJson);

const decodeMailgunCredentials = Schema.decodeEffect(MailgunCredentialsJson);

const StoredMailtrapAccountJson = Schema.toCodecJson(MailtrapAccount);

const decodeStoredMailtrapAccountJson = Schema.decodeUnknownEffect(
  StoredMailtrapAccountJson
);

const encodeMailtrapAccount = Schema.encodeEffect(MailtrapAccount);

const MailtrapCredentialsJson = Schema.fromJsonString(
  StoredMailtrapCredentials
);

const encodeMailtrapCredentials = Schema.encodeEffect(MailtrapCredentialsJson);

const decodeMailtrapCredentials = Schema.decodeEffect(MailtrapCredentialsJson);

const StoredPostmarkAccountJson = Schema.toCodecJson(PostmarkAccount);

const decodeStoredPostmarkAccountJson = Schema.decodeUnknownEffect(
  StoredPostmarkAccountJson
);

const encodePostmarkAccount = Schema.encodeEffect(PostmarkAccount);

const PostmarkCredentialsJson = Schema.fromJsonString(
  StoredPostmarkCredentials
);

const encodePostmarkCredentials = Schema.encodeEffect(PostmarkCredentialsJson);

const decodePostmarkCredentials = Schema.decodeEffect(PostmarkCredentialsJson);

const StoredSendGridAccountJson = Schema.toCodecJson(SendGridAccount);

const decodeStoredSendGridAccountJson = Schema.decodeUnknownEffect(
  StoredSendGridAccountJson
);

const encodeSendGridAccount = Schema.encodeEffect(SendGridAccount);

const SendGridCredentialsJson = Schema.fromJsonString(
  StoredSendGridCredentials
);

const encodeSendGridCredentials = Schema.encodeEffect(SendGridCredentialsJson);

const decodeSendGridCredentials = Schema.decodeEffect(SendGridCredentialsJson);

const StoredSesAccountJson = Schema.toCodecJson(
  Schema.Struct({
    ...SesAccount.fields,
    authMode: SesAccount.fields.authMode.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed("access-key" as const))
    ),
    configurationSetName: SesAccount.fields.configurationSetName.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed(null))
    ),
    roleArn: SesAccount.fields.roleArn.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed(null))
    ),
  })
);

const decodeStoredSesAccountJson =
  Schema.decodeUnknownEffect(StoredSesAccountJson);

const SmtpCredentialsJson = Schema.fromJsonString(SmtpCredentials);

const SesCredentialsJson = Schema.fromJsonString(StoredSesCredentials);

const encodeSmtpCredentials = Schema.encodeEffect(SmtpCredentialsJson);

const decodeSmtpCredentials = Schema.decodeEffect(SmtpCredentialsJson);

const encodeSesCredentials = Schema.encodeEffect(SesCredentialsJson);

const decodeSesCredentials = Schema.decodeEffect(SesCredentialsJson);

const encodeServer = Schema.encodeEffect(SmtpServer);

const encodeAccount = Schema.encodeEffect(SesAccount);

// WARNING: a Schema error quotes the value it failed on, here the credentials; replace it before it can reach a log.
const withoutCredentials = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.mapError(
      () => new Error("Provider Connection credentials didn't convert")
    ),
    Effect.orDie
  );

type Target = StoredNewProviderConnection | ProviderConnectionChanges;

type NewCredentials =
  | {
      readonly provider: "smtp";
      readonly credentials: Option.Option<typeof SmtpCredentials.Type>;
    }
  | {
      readonly provider: "ses";
      readonly credentials: typeof StoredSesCredentials.Type;
    }
  | {
      readonly provider: "mailgun";
      readonly credentials: typeof StoredMailgunCredentials.Type;
    }
  | {
      readonly provider: "mailtrap";
      readonly credentials: typeof StoredMailtrapCredentials.Type;
    }
  | {
      readonly provider: "postmark";
      readonly credentials: typeof StoredPostmarkCredentials.Type;
    }
  | {
      readonly provider: "sendgrid";
      readonly credentials: typeof StoredSendGridCredentials.Type;
    };

const enteredCredentials = (changes: ProviderConnectionChanges) => {
  if (changes.provider === "ses") {
    return changes.credentials === "keep"
      ? Option.none<NewCredentials>()
      : Option.some<NewCredentials>({
          credentials: changes.credentials,
          provider: "ses",
        });
  }

  if (changes.provider === "mailgun") {
    return changes.credentials === "keep"
      ? Option.none<NewCredentials>()
      : Option.some<NewCredentials>({
          credentials: changes.credentials,
          provider: "mailgun",
        });
  }

  if (changes.provider === "mailtrap") {
    return changes.credentials === "keep"
      ? Option.none<NewCredentials>()
      : Option.some<NewCredentials>({
          credentials: changes.credentials,
          provider: "mailtrap",
        });
  }

  if (changes.provider === "postmark") {
    return changes.credentials === "keep"
      ? Option.none<NewCredentials>()
      : Option.some<NewCredentials>({
          credentials: changes.credentials,
          provider: "postmark",
        });
  }

  if (changes.provider === "sendgrid") {
    return changes.credentials === "keep"
      ? Option.none<NewCredentials>()
      : Option.some<NewCredentials>({
          credentials: changes.credentials,
          provider: "sendgrid",
        });
  }

  return changes.credentials === "keep"
    ? Option.none<NewCredentials>()
    : Option.some<NewCredentials>({
        credentials: changes.credentials,
        provider: "smtp",
      });
};

const settingsOf = (target: Target) =>
  Effect.gen(function* settingsOfTarget() {
    if (target.provider === "ses") {
      return yield* encodeAccount(target.ses);
    }

    if (target.provider === "mailgun") {
      return yield* encodeMailgunAccount({
        domain: target.mailgun.domain,
        region: target.mailgun.region,
        webhookConfigured: target.mailgun.webhookConfigured ?? false,
      });
    }

    if (target.provider === "mailtrap") {
      return yield* encodeMailtrapAccount({
        domainId: target.mailtrap.domainId ?? null,
        stream: target.mailtrap.stream,
        webhookConfigured: target.mailtrap.webhookConfigured ?? false,
      });
    }

    if (target.provider === "postmark") {
      return yield* encodePostmarkAccount({
        messageStream: target.postmark.messageStream,
        streamType: target.postmark.streamType,
        webhookConfigured: target.postmark.webhookConfigured ?? false,
      });
    }

    if (target.provider === "sendgrid") {
      return yield* encodeSendGridAccount({
        webhookConfigured: target.sendgrid?.webhookConfigured ?? false,
        webhookId: target.sendgrid?.webhookId ?? null,
      });
    }

    return yield* encodeServer(target.smtp);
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

      if (target.provider === "mailtrap") {
        return Option.some(
          yield* encodeMailtrapCredentials(target.credentials)
        );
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

      if (Option.isNone(target.credentials)) {
        return Option.none<string>();
      }

      return Option.some(
        yield* encodeSmtpCredentials(target.credentials.value)
      );
    })
  );

const inOrganization = (organization: OrganizationId, id: string) =>
  and(
    eq(providerConnections.organizationId, organization),
    eq(providerConnections.id, id)
  );

const sealedFor = (organization: OrganizationId, id: string) =>
  `provider_connections:${organization}:${id}`;

interface SealedColumns {
  readonly credentials: string | null;
  readonly credentialsKeyVersion: number | null;
}

interface ConnectionRow {
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly fromName: string | null;
  readonly fromEmail: string;
  readonly settings: unknown;
  readonly signsIn: boolean;
  readonly emailsPerMinute: number | null;
  readonly defaultForCampaigns: boolean;
  readonly defaultForTransactional: boolean;
  readonly createdAt: Date;
}

const connectionColumns = {
  createdAt: providerConnections.createdAt,
  defaultForCampaigns: providerConnections.defaultForCampaigns,
  defaultForTransactional: providerConnections.defaultForTransactional,
  emailsPerMinute: providerConnections.emailsPerMinute,
  fromEmail: providerConnections.fromEmail,
  fromName: providerConnections.fromName,
  id: providerConnections.id,
  name: providerConnections.name,
  provider: providerConnections.provider,
  settings: providerConnections.settings,
  signsIn: sql<boolean>`${providerConnections.credentials} is not null`,
};

const toConnection = (row: ConnectionRow) =>
  Effect.gen(function* toDomainConnection() {
    const basics = {
      createdAt: DateTime.fromDateUnsafe(row.createdAt),
      defaultForCampaigns: row.defaultForCampaigns,
      defaultForTransactional: row.defaultForTransactional,
      emailsPerMinute: row.emailsPerMinute,
      from: {
        email: row.fromEmail,
        name: normalizeSenderName(row.fromName),
      },
      id: row.id,
      name: row.name,
      provider: row.provider,
    };

    if (row.provider === "ses") {
      return yield* decodeConnection({
        ...basics,
        ses: yield* decodeStoredSesAccountJson(row.settings),
      });
    }

    if (row.provider === "mailgun") {
      return yield* decodeConnection({
        ...basics,
        mailgun: yield* decodeStoredMailgunAccountJson(row.settings),
      });
    }

    if (row.provider === "mailtrap") {
      return yield* decodeConnection({
        ...basics,
        mailtrap: yield* decodeStoredMailtrapAccountJson(row.settings),
      });
    }

    if (row.provider === "postmark") {
      return yield* decodeConnection({
        ...basics,
        postmark: yield* decodeStoredPostmarkAccountJson(row.settings),
      });
    }

    if (row.provider === "sendgrid") {
      return yield* decodeConnection({
        ...basics,
        sendgrid: yield* decodeStoredSendGridAccountJson(row.settings),
      });
    }

    return yield* decodeConnection({
      ...basics,
      signsIn: row.signsIn,
      smtp: row.settings,
    });
  }).pipe(Effect.orDie);

/**
 * An Organization's Provider Connections in Postgres. Credentials are sealed
 * before they are written and opened only by `withCredentials`, so nothing
 * else ever holds them in plain text. Every query is scoped to the request's
 * `CurrentOrganization`. A failed query is a defect; credentials that no
 * longer open fail with `CredentialsUnreadable`.
 */
export const ProviderConnectionsLive = Layer.effect(
  ProviderConnections,
  Effect.gen(function* providerConnectionsRepository() {
    const db = yield* Database;
    const cipher = yield* CredentialCipher;
    const random = yield* SecureRandom.SecureRandom;

    // WARNING: every change to which connection is the Organization's default for Campaigns, a delete included, locks `organizations` with `no key update` first, so two at once can't both find none and fail on the index's one default, nor a create miss a default being deleted.
    const sealedColumns = (
      organization: OrganizationId,
      id: string,
      target: NewCredentials
    ) =>
      Effect.gen(function* sealCredentials() {
        const json = yield* credentialsJsonOf(target);

        if (Option.isNone(json)) {
          return {
            credentials: null,
            credentialsKeyVersion: null,
          } satisfies SealedColumns;
        }

        const sealed = yield* cipher.seal(
          Redacted.make(json.value),
          sealedFor(organization, id)
        );

        return {
          credentials: sealed.value,
          credentialsKeyVersion: sealed.keyVersion,
        } satisfies SealedColumns;
      });

    const preserveMailgunWebhookOnUpdate = (
      organization: OrganizationId,
      id: string,
      changes: Extract<
        ProviderConnectionChanges,
        { readonly provider: "mailgun" }
      >,
      initialSettings: typeof MailgunAccount.Encoded,
      initialEntered: Option.Option<NewCredentials>
    ) =>
      Effect.gen(function* preserveMailgunState() {
        const [existing] = yield* db
          .select({
            credentials: providerConnections.credentials,
            credentialsKeyVersion: providerConnections.credentialsKeyVersion,
            provider: providerConnections.provider,
            settings: providerConnections.settings,
          })
          .from(providerConnections)
          .where(inOrganization(organization, id))
          .for("update")
          .pipe(Effect.orDie);

        if (existing === undefined || existing.provider !== "mailgun") {
          return { entered: initialEntered, settings: initialSettings };
        }

        const existingAccount = yield* decodeStoredMailgunAccountJson(
          existing.settings
        ).pipe(Effect.orDie);

        const sameTarget =
          existingAccount.region === changes.mailgun.region &&
          existingAccount.domain === changes.mailgun.domain;

        if (!sameTarget) {
          return { entered: initialEntered, settings: initialSettings };
        }

        let entered = initialEntered;

        let webhookConfigured =
          changes.mailgun.webhookConfigured ??
          existingAccount.webhookConfigured;

        if (
          changes.credentials !== "keep" &&
          changes.credentials.httpSigningKey === undefined &&
          existing.credentials !== null &&
          existing.credentialsKeyVersion !== null
        ) {
          const openedExisting = yield* cipher
            .open(
              {
                keyVersion: existing.credentialsKeyVersion,
                value: existing.credentials,
              },
              sealedFor(organization, id)
            )
            .pipe(
              Effect.flatMap((json) =>
                withoutCredentials(
                  decodeMailgunCredentials(Redacted.value(json))
                )
              ),
              Effect.asSome,
              Effect.catchTag("CredentialsUnreadable", () => Effect.succeedNone)
            );

          if (
            Option.isSome(openedExisting) &&
            openedExisting.value.httpSigningKey !== undefined
          ) {
            entered = Option.some<NewCredentials>({
              credentials: {
                apiKey: changes.credentials.apiKey,
                httpSigningKey: openedExisting.value.httpSigningKey,
              },
              provider: "mailgun",
            });
          } else if (Option.isNone(openedExisting)) {
            webhookConfigured = changes.mailgun.webhookConfigured ?? false;
          }
        }

        const settings = yield* encodeMailgunAccount({
          domain: changes.mailgun.domain,
          region: changes.mailgun.region,
          webhookConfigured,
        }).pipe(Effect.orDie);

        return { entered, settings };
      });

    const preserveMailtrapWebhookOnUpdate = (
      organization: OrganizationId,
      id: string,
      changes: Extract<
        ProviderConnectionChanges,
        { readonly provider: "mailtrap" }
      >,
      initialSettings: typeof MailtrapAccount.Encoded,
      initialEntered: Option.Option<NewCredentials>
    ) =>
      Effect.gen(function* preserveMailtrapState() {
        const [existing] = yield* db
          .select({
            credentials: providerConnections.credentials,
            credentialsKeyVersion: providerConnections.credentialsKeyVersion,
            provider: providerConnections.provider,
            settings: providerConnections.settings,
          })
          .from(providerConnections)
          .where(inOrganization(organization, id))
          .for("update")
          .pipe(Effect.orDie);

        if (existing === undefined || existing.provider !== "mailtrap") {
          return { entered: initialEntered, settings: initialSettings };
        }

        const existingAccount = yield* decodeStoredMailtrapAccountJson(
          existing.settings
        ).pipe(Effect.orDie);

        const sameStream = existingAccount.stream === changes.mailtrap.stream;

        if (!sameStream) {
          return { entered: initialEntered, settings: initialSettings };
        }

        let entered = initialEntered;

        let webhookConfigured =
          changes.mailtrap.webhookConfigured ??
          existingAccount.webhookConfigured;

        if (
          changes.credentials !== "keep" &&
          changes.credentials.webhookSigningSecret === undefined &&
          existing.credentials !== null &&
          existing.credentialsKeyVersion !== null
        ) {
          const openedExisting = yield* cipher
            .open(
              {
                keyVersion: existing.credentialsKeyVersion,
                value: existing.credentials,
              },
              sealedFor(organization, id)
            )
            .pipe(
              Effect.flatMap((json) =>
                withoutCredentials(
                  decodeMailtrapCredentials(Redacted.value(json))
                )
              ),
              Effect.asSome,
              Effect.catchTag("CredentialsUnreadable", () => Effect.succeedNone)
            );

          if (
            Option.isSome(openedExisting) &&
            openedExisting.value.webhookSigningSecret !== undefined
          ) {
            entered = Option.some<NewCredentials>({
              credentials: {
                apiToken: changes.credentials.apiToken,
                webhookSigningSecret: openedExisting.value.webhookSigningSecret,
              },
              provider: "mailtrap",
            });
          } else if (Option.isNone(openedExisting)) {
            webhookConfigured = changes.mailtrap.webhookConfigured ?? false;
          }
        }

        const settings = yield* encodeMailtrapAccount({
          domainId:
            changes.mailtrap.domainId === undefined
              ? existingAccount.domainId
              : changes.mailtrap.domainId,
          stream: changes.mailtrap.stream,
          webhookConfigured,
        }).pipe(Effect.orDie);

        return { entered, settings };
      });

    const preservePostmarkWebhookOnUpdate = (
      organization: OrganizationId,
      id: string,
      changes: Extract<
        ProviderConnectionChanges,
        { readonly provider: "postmark" }
      >,
      initialSettings: typeof PostmarkAccount.Encoded,
      initialEntered: Option.Option<NewCredentials>
    ) =>
      Effect.gen(function* preservePostmarkState() {
        const [existing] = yield* db
          .select({
            credentials: providerConnections.credentials,
            credentialsKeyVersion: providerConnections.credentialsKeyVersion,
            provider: providerConnections.provider,
            settings: providerConnections.settings,
          })
          .from(providerConnections)
          .where(inOrganization(organization, id))
          .for("update")
          .pipe(Effect.orDie);

        if (existing === undefined || existing.provider !== "postmark") {
          return { entered: initialEntered, settings: initialSettings };
        }

        const existingAccount = yield* decodeStoredPostmarkAccountJson(
          existing.settings
        ).pipe(Effect.orDie);

        const sameTarget =
          existingAccount.messageStream === changes.postmark.messageStream;

        if (!sameTarget) {
          return { entered: initialEntered, settings: initialSettings };
        }

        let entered = initialEntered;

        let webhookConfigured =
          changes.postmark.webhookConfigured ??
          existingAccount.webhookConfigured;

        if (
          changes.credentials !== "keep" &&
          changes.credentials.webhookSecret === undefined &&
          existing.credentials !== null &&
          existing.credentialsKeyVersion !== null
        ) {
          const openedExisting = yield* cipher
            .open(
              {
                keyVersion: existing.credentialsKeyVersion,
                value: existing.credentials,
              },
              sealedFor(organization, id)
            )
            .pipe(
              Effect.flatMap((json) =>
                withoutCredentials(
                  decodePostmarkCredentials(Redacted.value(json))
                )
              ),
              Effect.asSome,
              Effect.catchTag("CredentialsUnreadable", () => Effect.succeedNone)
            );

          if (
            Option.isSome(openedExisting) &&
            openedExisting.value.webhookSecret !== undefined
          ) {
            entered = Option.some<NewCredentials>({
              credentials: {
                serverToken: changes.credentials.serverToken,
                webhookSecret: openedExisting.value.webhookSecret,
              },
              provider: "postmark",
            });
          } else if (Option.isNone(openedExisting)) {
            webhookConfigured = changes.postmark.webhookConfigured ?? false;
          }
        }

        const settings = yield* encodePostmarkAccount({
          messageStream: changes.postmark.messageStream,
          streamType: changes.postmark.streamType,
          webhookConfigured,
        }).pipe(Effect.orDie);

        return { entered, settings };
      });

    const preserveSendGridWebhookOnUpdate = (
      organization: OrganizationId,
      id: string,
      changes: Extract<
        ProviderConnectionChanges,
        { readonly provider: "sendgrid" }
      >,
      initialSettings: typeof SendGridAccount.Encoded,
      initialEntered: Option.Option<NewCredentials>
    ) =>
      Effect.gen(function* preserveSendGridState() {
        const [existing] = yield* db
          .select({
            credentials: providerConnections.credentials,
            credentialsKeyVersion: providerConnections.credentialsKeyVersion,
            provider: providerConnections.provider,
            settings: providerConnections.settings,
          })
          .from(providerConnections)
          .where(inOrganization(organization, id))
          .for("update")
          .pipe(Effect.orDie);

        if (existing === undefined || existing.provider !== "sendgrid") {
          return { entered: initialEntered, settings: initialSettings };
        }

        const existingAccount = yield* decodeStoredSendGridAccountJson(
          existing.settings
        ).pipe(Effect.orDie);

        let entered = initialEntered;

        let webhookConfigured =
          changes.sendgrid?.webhookConfigured ??
          existingAccount.webhookConfigured;

        const webhookId =
          changes.sendgrid?.webhookId === undefined
            ? existingAccount.webhookId
            : changes.sendgrid.webhookId;

        if (
          changes.credentials !== "keep" &&
          changes.credentials.webhookPublicKey === undefined &&
          existing.credentials !== null &&
          existing.credentialsKeyVersion !== null
        ) {
          const openedExisting = yield* cipher
            .open(
              {
                keyVersion: existing.credentialsKeyVersion,
                value: existing.credentials,
              },
              sealedFor(organization, id)
            )
            .pipe(
              Effect.flatMap((json) =>
                withoutCredentials(
                  decodeSendGridCredentials(Redacted.value(json))
                )
              ),
              Effect.asSome,
              Effect.catchTag("CredentialsUnreadable", () => Effect.succeedNone)
            );

          if (
            Option.isSome(openedExisting) &&
            openedExisting.value.webhookPublicKey !== undefined
          ) {
            entered = Option.some<NewCredentials>({
              credentials: {
                apiKey: changes.credentials.apiKey,
                webhookPublicKey: openedExisting.value.webhookPublicKey,
              },
              provider: "sendgrid",
            });
          } else if (Option.isNone(openedExisting)) {
            webhookConfigured = changes.sendgrid?.webhookConfigured ?? false;
          }
        }

        const settings = yield* encodeSendGridAccount({
          webhookConfigured,
          webhookId,
        }).pipe(Effect.orDie);

        return { entered, settings };
      });

    return {
      all: Effect.gen(function* allConnections() {
        const organization = yield* currentOrganizationId;

        const rows = yield* db
          .select(connectionColumns)
          .from(providerConnections)
          .where(eq(providerConnections.organizationId, organization))
          .orderBy(
            asc(providerConnections.createdAt),
            asc(providerConnections.id)
          );

        return yield* pipe(rows, Effect.forEach(toConnection));
      }).pipe(Effect.orDie),

      defaultForTransactional: Effect.gen(function* getTransactionalDefault() {
        const organization = yield* currentOrganizationId;

        const [row] = yield* db
          .select(connectionColumns)
          .from(providerConnections)
          .where(
            and(
              eq(providerConnections.organizationId, organization),
              eq(providerConnections.defaultForTransactional, true)
            )
          );

        return row === undefined
          ? Option.none()
          : Option.some(yield* toConnection(row));
      }).pipe(Effect.orDie),

      get: (id) =>
        Effect.gen(function* getConnection() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select(connectionColumns)
            .from(providerConnections)
            .where(inOrganization(organization, id))
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new ProviderConnectionNotFound();
          }

          return yield* toConnection(row);
        }),

      create: (connection) =>
        Effect.gen(function* createOrganizationConnection() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* createConnection() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "no key update"
                );

                const id =
                  (connection.provider === "ses" ||
                    connection.provider === "mailgun" ||
                    connection.provider === "mailtrap" ||
                    connection.provider === "postmark" ||
                    connection.provider === "sendgrid") &&
                  connection.reservedId !== undefined
                    ? connection.reservedId
                    : yield* newProviderConnectionId.pipe(
                        Effect.provideService(SecureRandom.SecureRandom, random)
                      );

                const sealed = yield* sealedColumns(
                  organization,
                  id,
                  connection
                );

                const [created] = yield* db
                  .insert(providerConnections)
                  .values({
                    ...sealed,
                    emailsPerMinute: Option.getOrNull(
                      connection.emailsPerMinute
                    ),
                    fromEmail: connection.from.email,
                    fromName: normalizeSenderName(connection.from.name),
                    id,
                    name: connection.name,
                    organizationId: organization,
                    defaultForCampaigns: sql`not exists (
                select 1 from ${providerConnections}
                where ${providerConnections.organizationId} = ${organization}
                  and ${providerConnections.defaultForCampaigns}
              )`,
                    defaultForTransactional: sql`not exists (
                select 1 from ${providerConnections}
                where ${providerConnections.organizationId} = ${organization}
                  and ${providerConnections.defaultForTransactional}
              )`,
                    provider: connection.provider,
                    settings: yield* settingsOf(connection),
                  })
                  .returning(connectionColumns)
                  .pipe(Effect.orDie);

                if (created === undefined) {
                  return yield* Effect.die(
                    new Error("Inserting a Provider Connection returned no row")
                  );
                }

                return yield* toConnection(created);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      // WARNING: the partial unique index allows one default per Organization at every moment, so the old default is cleared before the new one is set, with the Organization's defaults locked.
      makeCampaignDefault: (id) =>
        Effect.gen(function* makeOrganizationCampaignDefault() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* makeCampaignDefault() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [existing] = yield* db
                  .select(connectionColumns)
                  .from(providerConnections)
                  .where(inOrganization(organization, id))
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                if (existing.defaultForCampaigns) {
                  const connection = yield* toConnection(existing);

                  return { changed: false, connection };
                }

                yield* db
                  .update(providerConnections)
                  .set({ defaultForCampaigns: false })
                  .where(
                    and(
                      eq(providerConnections.organizationId, organization),
                      eq(providerConnections.defaultForCampaigns, true)
                    )
                  )
                  .pipe(Effect.orDie);

                const [made] = yield* db
                  .update(providerConnections)
                  .set({ defaultForCampaigns: true })
                  .where(inOrganization(organization, id))
                  .returning(connectionColumns)
                  .pipe(Effect.orDie);

                if (made === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                const connection = yield* toConnection(made);

                return { changed: true, connection };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      // WARNING: the partial unique index allows one transactional default per Organization at every moment, so the old default is cleared before the new one is set, with the Organization's defaults locked.
      makeTransactionalDefault: (id) =>
        Effect.gen(function* makeOrganizationTransactionalDefault() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* makeTransactionalDefault() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [existing] = yield* db
                  .select(connectionColumns)
                  .from(providerConnections)
                  .where(inOrganization(organization, id))
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                if (existing.defaultForTransactional) {
                  const connection = yield* toConnection(existing);

                  return { changed: false, connection };
                }

                yield* db
                  .update(providerConnections)
                  .set({ defaultForTransactional: false })
                  .where(
                    and(
                      eq(providerConnections.organizationId, organization),
                      eq(providerConnections.defaultForTransactional, true)
                    )
                  )
                  .pipe(Effect.orDie);

                const [made] = yield* db
                  .update(providerConnections)
                  .set({ defaultForTransactional: true })
                  .where(inOrganization(organization, id))
                  .returning(connectionColumns)
                  .pipe(Effect.orDie);

                if (made === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                const connection = yield* toConnection(made);

                return { changed: true, connection };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      remove: (id) =>
        Effect.gen(function* removeOrganizationConnection() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* removeConnection() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [removed] = yield* db
                  .delete(providerConnections)
                  .where(inOrganization(organization, id))
                  .returning({
                    id: providerConnections.id,
                    name: providerConnections.name,
                    provider: providerConnections.provider,
                  })
                  .pipe(Effect.orDie);

                if (removed === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                const provider = yield* decodeProvider(removed.provider).pipe(
                  Effect.orDie
                );

                return { name: removed.name, provider };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      // WARNING: a concurrent take of the same slot waits for this one's row lock and then moves on from the slot this one left, so no two emails share a slot. `for key share` makes a delete committing meanwhile leave nothing to insert, rather than fail the foreign key.
      takeSendSlot: (id, interval, now) =>
        Effect.gen(function* takeSendSlot() {
          const organization = yield* currentOrganizationId;
          const step = sql`${Duration.toMillis(interval)}::float8 * interval '1 millisecond'`;
          const from = sql`${DateTime.formatIso(now)}::timestamptz`;

          const { rows } = yield* db.execute<{ readonly startsAt: number }>(sql`
            insert into ${sendSlots} (organization_id, provider_connection_id, next_at)
            select organization_id, id, ${from} + ${step}
            from ${providerConnections}
            where organization_id = ${organization} and id = ${id}
            for key share
            on conflict (organization_id, provider_connection_id) do update
            set next_at = greatest(${sendSlots.nextAt}, ${from}) + ${step}
            returning (extract(epoch from next_at - ${step}) * 1000)::float8 as "startsAt"
          `);

          return Option.map(Option.fromUndefinedOr(rows[0]), (row) =>
            DateTime.makeUnsafe(row.startsAt)
          );
        }).pipe(Effect.orDie),

      update: (id, changes) =>
        Effect.gen(function* updateConnection() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "share"
                );

                const initialEntered = enteredCredentials(changes);

                const resolveUpdatePayload = () => {
                  if (changes.provider === "mailgun") {
                    return Effect.flatMap(
                      encodeMailgunAccount({
                        domain: changes.mailgun.domain,
                        region: changes.mailgun.region,
                        webhookConfigured:
                          changes.mailgun.webhookConfigured ?? false,
                      }).pipe(Effect.orDie),
                      (encoded) =>
                        preserveMailgunWebhookOnUpdate(
                          organization,
                          id,
                          changes,
                          encoded,
                          initialEntered
                        )
                    );
                  }

                  if (changes.provider === "mailtrap") {
                    return Effect.flatMap(
                      encodeMailtrapAccount({
                        domainId: changes.mailtrap.domainId ?? null,
                        stream: changes.mailtrap.stream,
                        webhookConfigured:
                          changes.mailtrap.webhookConfigured ?? false,
                      }).pipe(Effect.orDie),
                      (encoded) =>
                        preserveMailtrapWebhookOnUpdate(
                          organization,
                          id,
                          changes,
                          encoded,
                          initialEntered
                        )
                    );
                  }

                  if (changes.provider === "postmark") {
                    return Effect.flatMap(
                      encodePostmarkAccount({
                        messageStream: changes.postmark.messageStream,
                        streamType: changes.postmark.streamType,
                        webhookConfigured:
                          changes.postmark.webhookConfigured ?? false,
                      }).pipe(Effect.orDie),
                      (encoded) =>
                        preservePostmarkWebhookOnUpdate(
                          organization,
                          id,
                          changes,
                          encoded,
                          initialEntered
                        )
                    );
                  }

                  if (changes.provider === "sendgrid") {
                    return Effect.flatMap(
                      encodeSendGridAccount({
                        webhookConfigured:
                          changes.sendgrid?.webhookConfigured ?? false,
                        webhookId: changes.sendgrid?.webhookId ?? null,
                      }).pipe(Effect.orDie),
                      (encoded) =>
                        preserveSendGridWebhookOnUpdate(
                          organization,
                          id,
                          changes,
                          encoded,
                          initialEntered
                        )
                    );
                  }

                  return Effect.map(settingsOf(changes), (resolved) => ({
                    entered: initialEntered,
                    settings: resolved,
                  }));
                };

                const { entered, settings } = yield* resolveUpdatePayload();

                const credentials = Option.isSome(entered)
                  ? yield* sealedColumns(organization, id, entered.value)
                  : {};

                const emailsPerMinute =
                  changes.emailsPerMinute === "keep"
                    ? {}
                    : {
                        emailsPerMinute: Option.getOrNull(
                          changes.emailsPerMinute
                        ),
                      };

                const sameServerPredicate = () => {
                  if (changes.provider === "ses") {
                    return and(
                      sql`${providerConnections.settings}->>'region' = ${changes.ses.region}`,
                      sql`coalesce(${providerConnections.settings}->>'authMode', 'access-key') = ${changes.ses.authMode}`,
                      sql`coalesce(${providerConnections.settings}->>'roleArn', '') = ${changes.ses.roleArn ?? ""}`
                    );
                  }

                  if (changes.provider === "mailgun") {
                    return and(
                      sql`${providerConnections.settings}->>'region' = ${changes.mailgun.region}`,
                      sql`${providerConnections.settings}->>'domain' = ${changes.mailgun.domain}`
                    );
                  }

                  if (changes.provider === "mailtrap") {
                    return sql`${providerConnections.settings}->>'stream' = ${changes.mailtrap.stream}`;
                  }

                  if (changes.provider === "postmark") {
                    return sql`${providerConnections.settings}->>'messageStream' = ${changes.postmark.messageStream}`;
                  }

                  if (changes.provider === "sendgrid") {
                    return sql`true`;
                  }

                  return sql`${providerConnections.settings} = ${JSON.stringify(settings)}::jsonb`;
                };

                const sameServer = sameServerPredicate();

                // WARNING: an SMTP server with no saved sign-in has nothing to keep, so it may move anywhere; anything else keeps its credentials only for the same Provider and the same settings.
                const sameServerOrNothingToKeep =
                  changes.provider === "smtp"
                    ? or(isNull(providerConnections.credentials), sameServer)
                    : sameServer;

                const keptOnlyForTheSameServer =
                  changes.credentials === "keep"
                    ? and(
                        eq(providerConnections.provider, changes.provider),
                        sameServerOrNothingToKeep
                      )
                    : undefined;

                const [updated] = yield* db
                  .update(providerConnections)
                  .set({
                    ...credentials,
                    ...emailsPerMinute,
                    fromEmail: changes.from.email,
                    fromName: normalizeSenderName(changes.from.name),
                    name: changes.name,
                    provider: changes.provider,
                    settings,
                    updatedAt: sql`now()`,
                  })
                  .where(
                    and(
                      inOrganization(organization, id),
                      keptOnlyForTheSameServer
                    )
                  )
                  .returning(connectionColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  const [exists] = yield* db
                    .select({ id: providerConnections.id })
                    .from(providerConnections)
                    .where(inOrganization(organization, id))
                    .pipe(Effect.orDie);

                  return yield* exists === undefined
                    ? new ProviderConnectionNotFound()
                    : new CredentialsRequired();
                }

                return yield* toConnection(updated);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      updateMailgunWebhookConfig: (id, config) =>
        Effect.gen(function* updateMailgunWebhook() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateWebhookInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "share"
                );

                const [row] = yield* db
                  .select({
                    ...connectionColumns,
                    credentials: providerConnections.credentials,
                    credentialsKeyVersion:
                      providerConnections.credentialsKeyVersion,
                  })
                  .from(providerConnections)
                  .where(inOrganization(organization, id))
                  .for("update")
                  .pipe(Effect.orDie);

                if (
                  row === undefined ||
                  row.provider !== "mailgun" ||
                  row.credentials === null ||
                  row.credentialsKeyVersion === null
                ) {
                  return yield* new ProviderConnectionNotFound();
                }

                const existingJson = Redacted.value(
                  yield* cipher.open(
                    {
                      keyVersion: row.credentialsKeyVersion,
                      value: row.credentials,
                    },
                    sealedFor(organization, id)
                  )
                );

                const existingCredentials = yield* withoutCredentials(
                  decodeMailgunCredentials(existingJson)
                );

                const existingAccount = yield* decodeStoredMailgunAccountJson(
                  row.settings
                ).pipe(Effect.orDie);

                const sealed = yield* sealedColumns(organization, id, {
                  credentials: {
                    apiKey: existingCredentials.apiKey,
                    httpSigningKey: config.httpSigningKey,
                  },
                  provider: "mailgun",
                });

                const updatedSettings = yield* encodeMailgunAccount({
                  ...existingAccount,
                  webhookConfigured: config.webhookConfigured,
                }).pipe(Effect.orDie);

                const [updated] = yield* db
                  .update(providerConnections)
                  .set({
                    ...sealed,
                    settings: updatedSettings,
                    updatedAt: sql`now()`,
                  })
                  .where(inOrganization(organization, id))
                  .returning(connectionColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                const decoded = yield* toConnection(updated);

                if (decoded.provider !== "mailgun") {
                  return yield* Effect.die(
                    new Error(
                      "Updated Mailgun connection decoded as another provider"
                    )
                  );
                }

                return decoded;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      updateMailtrapWebhookConfig: (id, config) =>
        Effect.gen(function* updateMailtrapWebhook() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateWebhookInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "share"
                );

                const [row] = yield* db
                  .select({
                    ...connectionColumns,
                    credentials: providerConnections.credentials,
                    credentialsKeyVersion:
                      providerConnections.credentialsKeyVersion,
                  })
                  .from(providerConnections)
                  .where(inOrganization(organization, id))
                  .for("update")
                  .pipe(Effect.orDie);

                if (
                  row === undefined ||
                  row.provider !== "mailtrap" ||
                  row.credentials === null ||
                  row.credentialsKeyVersion === null
                ) {
                  return yield* new ProviderConnectionNotFound();
                }

                const existingJson = Redacted.value(
                  yield* cipher.open(
                    {
                      keyVersion: row.credentialsKeyVersion,
                      value: row.credentials,
                    },
                    sealedFor(organization, id)
                  )
                );

                const existingCredentials = yield* withoutCredentials(
                  decodeMailtrapCredentials(existingJson)
                );

                const existingAccount = yield* decodeStoredMailtrapAccountJson(
                  row.settings
                ).pipe(Effect.orDie);

                const sealed = yield* sealedColumns(organization, id, {
                  credentials: {
                    apiToken: existingCredentials.apiToken,
                    webhookSigningSecret: config.webhookSigningSecret,
                  },
                  provider: "mailtrap",
                });

                const updatedSettings = yield* encodeMailtrapAccount({
                  ...existingAccount,
                  webhookConfigured: config.webhookConfigured,
                }).pipe(Effect.orDie);

                const [updated] = yield* db
                  .update(providerConnections)
                  .set({
                    ...sealed,
                    settings: updatedSettings,
                    updatedAt: sql`now()`,
                  })
                  .where(inOrganization(organization, id))
                  .returning(connectionColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                const decoded = yield* toConnection(updated);

                if (decoded.provider !== "mailtrap") {
                  return yield* Effect.die(
                    new Error(
                      "Updated Mailtrap connection decoded as another provider"
                    )
                  );
                }

                return decoded;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      updatePostmarkWebhookConfig: (id, config) =>
        Effect.gen(function* updatePostmarkWebhook() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateWebhookInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "share"
                );

                const [row] = yield* db
                  .select({
                    ...connectionColumns,
                    credentials: providerConnections.credentials,
                    credentialsKeyVersion:
                      providerConnections.credentialsKeyVersion,
                  })
                  .from(providerConnections)
                  .where(inOrganization(organization, id))
                  .for("update")
                  .pipe(Effect.orDie);

                if (
                  row === undefined ||
                  row.provider !== "postmark" ||
                  row.credentials === null ||
                  row.credentialsKeyVersion === null
                ) {
                  return yield* new ProviderConnectionNotFound();
                }

                const existingJson = Redacted.value(
                  yield* cipher.open(
                    {
                      keyVersion: row.credentialsKeyVersion,
                      value: row.credentials,
                    },
                    sealedFor(organization, id)
                  )
                );

                const existingCredentials = yield* withoutCredentials(
                  decodePostmarkCredentials(existingJson)
                );

                const existingAccount = yield* decodeStoredPostmarkAccountJson(
                  row.settings
                ).pipe(Effect.orDie);

                const nextCredentials =
                  config.webhookSecret === undefined
                    ? { serverToken: existingCredentials.serverToken }
                    : {
                        serverToken: existingCredentials.serverToken,
                        webhookSecret: config.webhookSecret,
                      };

                const sealed = yield* sealedColumns(organization, id, {
                  credentials: nextCredentials,
                  provider: "postmark",
                });

                const updatedSettings = yield* encodePostmarkAccount({
                  ...existingAccount,
                  webhookConfigured: config.webhookConfigured,
                }).pipe(Effect.orDie);

                const [updated] = yield* db
                  .update(providerConnections)
                  .set({
                    ...sealed,
                    settings: updatedSettings,
                    updatedAt: sql`now()`,
                  })
                  .where(inOrganization(organization, id))
                  .returning(connectionColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                const decoded = yield* toConnection(updated);

                if (decoded.provider !== "postmark") {
                  return yield* Effect.die(
                    new Error(
                      "Updated Postmark connection decoded as another provider"
                    )
                  );
                }

                return decoded;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      updateSendGridWebhookConfig: (id, config) =>
        Effect.gen(function* updateSendGridWebhook() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateWebhookInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "share"
                );

                const [row] = yield* db
                  .select({
                    ...connectionColumns,
                    credentials: providerConnections.credentials,
                    credentialsKeyVersion:
                      providerConnections.credentialsKeyVersion,
                  })
                  .from(providerConnections)
                  .where(inOrganization(organization, id))
                  .for("update")
                  .pipe(Effect.orDie);

                if (
                  row === undefined ||
                  row.provider !== "sendgrid" ||
                  row.credentials === null ||
                  row.credentialsKeyVersion === null
                ) {
                  return yield* new ProviderConnectionNotFound();
                }

                const existingJson = Redacted.value(
                  yield* cipher.open(
                    {
                      keyVersion: row.credentialsKeyVersion,
                      value: row.credentials,
                    },
                    sealedFor(organization, id)
                  )
                );

                const existingCredentials = yield* withoutCredentials(
                  decodeSendGridCredentials(existingJson)
                );

                const existingAccount = yield* decodeStoredSendGridAccountJson(
                  row.settings
                ).pipe(Effect.orDie);

                const sealed = yield* sealedColumns(organization, id, {
                  credentials: {
                    apiKey: existingCredentials.apiKey,
                    webhookPublicKey: config.webhookPublicKey,
                  },
                  provider: "sendgrid",
                });

                const updatedSettings = yield* encodeSendGridAccount({
                  webhookConfigured: config.webhookConfigured,
                  webhookId:
                    config.webhookId === undefined
                      ? existingAccount.webhookId
                      : config.webhookId,
                }).pipe(Effect.orDie);

                const [updated] = yield* db
                  .update(providerConnections)
                  .set({
                    ...sealed,
                    settings: updatedSettings,
                    updatedAt: sql`now()`,
                  })
                  .where(inOrganization(organization, id))
                  .returning(connectionColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                const decoded = yield* toConnection(updated);

                if (decoded.provider !== "sendgrid") {
                  return yield* Effect.die(
                    new Error(
                      "Updated SendGrid connection decoded as another provider"
                    )
                  );
                }

                return decoded;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      withCredentials: (id) =>
        Effect.gen(function* connectionWithCredentials() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select({
              ...connectionColumns,
              credentials: providerConnections.credentials,
              credentialsKeyVersion: providerConnections.credentialsKeyVersion,
            })
            .from(providerConnections)
            .where(
              and(
                eq(providerConnections.organizationId, organization),
                eq(providerConnections.id, id)
              )
            )
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new ProviderConnectionNotFound();
          }

          const connection = yield* toConnection(row);

          const json =
            row.credentials === null || row.credentialsKeyVersion === null
              ? Option.none<string>()
              : Option.some(
                  Redacted.value(
                    yield* cipher.open(
                      {
                        keyVersion: row.credentialsKeyVersion,
                        value: row.credentials,
                      },
                      sealedFor(organization, row.id)
                    )
                  )
                );

          if (connection.provider === "ses") {
            const credentials = yield* withoutCredentials(
              Effect.flatMap(Effect.fromOption(json), decodeSesCredentials)
            );

            return {
              connection,
              credentials,
              provider: "ses",
            } satisfies ProviderConnectionWithCredentials;
          }

          if (connection.provider === "mailgun") {
            const credentials = yield* withoutCredentials(
              Effect.flatMap(Effect.fromOption(json), decodeMailgunCredentials)
            );

            return {
              connection,
              credentials,
              provider: "mailgun",
            } satisfies ProviderConnectionWithCredentials;
          }

          if (connection.provider === "mailtrap") {
            const credentials = yield* withoutCredentials(
              Effect.flatMap(Effect.fromOption(json), decodeMailtrapCredentials)
            );

            return {
              connection,
              credentials,
              provider: "mailtrap",
            } satisfies ProviderConnectionWithCredentials;
          }

          if (connection.provider === "postmark") {
            const credentials = yield* withoutCredentials(
              Effect.flatMap(Effect.fromOption(json), decodePostmarkCredentials)
            );

            return {
              connection,
              credentials,
              provider: "postmark",
            } satisfies ProviderConnectionWithCredentials;
          }

          if (connection.provider === "sendgrid") {
            const credentials = yield* withoutCredentials(
              Effect.flatMap(Effect.fromOption(json), decodeSendGridCredentials)
            );

            return {
              connection,
              credentials,
              provider: "sendgrid",
            } satisfies ProviderConnectionWithCredentials;
          }

          const credentials = yield* withoutCredentials(
            Option.match(json, {
              onNone: () => Effect.succeedNone,
              onSome: (opened) =>
                Effect.map(decodeSmtpCredentials(opened), Option.some),
            })
          );

          return {
            connection,
            credentials,
            provider: "smtp",
          } satisfies ProviderConnectionWithCredentials;
        }),
    };
  })
);
