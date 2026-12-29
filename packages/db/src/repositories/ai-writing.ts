import {
  AiWritingIntegrations,
  CredentialCipher,
  currentOrganizationId,
  currentUserId,
} from "@repo/core";
import type { AiWritingIntegrationWithCredentials } from "@repo/core";
import type { OrganizationId } from "@repo/domain";
import {
  AiWritingIntegrationStatus,
  AiWritingNotConfigured,
  AiWritingProviderSchema,
  CredentialsRequired,
  IntegrationApiKey,
  UNCONFIGURED_AI_WRITING_STATUS,
} from "@repo/domain";
import { and, eq, isNull, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Redacted, Schema } from "effect";

import { Database } from "../database.ts";
import { requireActingRole } from "../helpers/require-acting-role.ts";
import { organizationAiIntegrations } from "../schema.ts";

const decodeStatus = Schema.decodeUnknownEffect(AiWritingIntegrationStatus);
const decodeProvider = Schema.decodeUnknownEffect(AiWritingProviderSchema);

const StoredApiKeyJson = Schema.fromJsonString(
  Schema.Struct({
    apiKey: IntegrationApiKey,
  })
);

const encodeStoredApiKey = Schema.encodeEffect(StoredApiKeyJson);
const decodeStoredApiKey = Schema.decodeEffect(StoredApiKeyJson);

// WARNING: a Schema error quotes the value it failed on, here the API key; replace it before it can reach a log.
const withoutSecrets = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.mapError(() => new Error("AI writing credentials didn't convert")),
    Effect.orDie
  );

const sealedFor = (organization: OrganizationId) =>
  `organization_ai_integrations:${organization}`;

const publicColumns = {
  baseUrl: organizationAiIntegrations.baseUrl,
  enabled: organizationAiIntegrations.enabled,
  keyHint: organizationAiIntegrations.keyHint,
  lastVerifiedAt: organizationAiIntegrations.lastVerifiedAt,
  model: organizationAiIntegrations.model,
  provider: organizationAiIntegrations.provider,
};

interface PublicRow {
  readonly baseUrl: string | null;
  readonly enabled: boolean;
  readonly keyHint: string;
  readonly lastVerifiedAt: Date | null;
  readonly model: string;
  readonly provider: string;
}

const optionalUtc = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

const toPublicStatus = (row: PublicRow) =>
  decodeStatus({
    baseUrl: row.baseUrl,
    configured: true,
    enabled: row.enabled,
    keyHint: row.keyHint,
    lastVerifiedAt: optionalUtc(row.lastVerifiedAt),
    model: row.model,
    provider: row.provider,
  }).pipe(Effect.orDie);

const resolveNextLastVerifiedAt = (
  requested: DateTime.Utc | null | undefined,
  configChanged: boolean
) => {
  if (requested !== undefined) {
    return requested === null ? null : DateTime.toDateUtc(requested);
  }

  return configChanged ? null : undefined;
};

/**
 * Per-Organization optional AI writing assistant configuration in Postgres.
 * API keys are sealed under `CredentialCipher` bound to
 * `organization_ai_integrations:<organizationId>` (ADR 0009) and opened only by
 * `withCredentials`.
 */
export const AiWritingIntegrationsLive = Layer.effect(
  AiWritingIntegrations,
  Effect.gen(function* aiWritingRepository() {
    const db = yield* Database;
    const cipher = yield* CredentialCipher;

    const sealApiKey = (
      organization: OrganizationId,
      apiKey: Redacted.Redacted<string>
    ) =>
      Effect.gen(function* sealAiKey() {
        const json = yield* withoutSecrets(encodeStoredApiKey({ apiKey }));

        return yield* cipher.seal(Redacted.make(json), sealedFor(organization));
      });

    return {
      get: Effect.gen(function* readAiIntegration() {
        const organization = yield* currentOrganizationId;

        const [row] = yield* db
          .select(publicColumns)
          .from(organizationAiIntegrations)
          .where(eq(organizationAiIntegrations.organizationId, organization))
          .pipe(Effect.orDie);

        if (row === undefined) {
          return UNCONFIGURED_AI_WRITING_STATUS;
        }

        return yield* toPublicStatus(row);
      }),

      markVerified: (verifiedAt, expected) =>
        Effect.gen(function* stampVerifiedAt() {
          const organization = yield* currentOrganizationId;

          const baseUrlMatches =
            expected.baseUrl === null
              ? isNull(organizationAiIntegrations.baseUrl)
              : eq(organizationAiIntegrations.baseUrl, expected.baseUrl);

          yield* db
            .update(organizationAiIntegrations)
            .set({
              lastVerifiedAt: DateTime.toDateUtc(verifiedAt),
              updatedAt: sql`now()`,
            })
            .where(
              and(
                eq(organizationAiIntegrations.organizationId, organization),
                eq(organizationAiIntegrations.provider, expected.provider),
                eq(organizationAiIntegrations.model, expected.model),
                baseUrlMatches,
                eq(organizationAiIntegrations.keyHint, expected.keyHint),
                sql`${organizationAiIntegrations.updatedAt} = ${expected.configVersion}::timestamptz`
              )
            )
            .pipe(Effect.orDie);
        }),

      remove: Effect.gen(function* removeAiIntegration() {
        const organization = yield* currentOrganizationId;
        const actorId = yield* currentUserId;

        return yield* db
          .transaction(() =>
            Effect.gen(function* removeInsideTx() {
              yield* requireActingRole(
                db,
                organization,
                actorId,
                "admin",
                "no key update"
              );

              const deleted = yield* db
                .delete(organizationAiIntegrations)
                .where(
                  eq(organizationAiIntegrations.organizationId, organization)
                )
                .returning({
                  organizationId: organizationAiIntegrations.organizationId,
                })
                .pipe(Effect.orDie);

              if (deleted.length === 0) {
                return yield* new AiWritingNotConfigured({
                  detail:
                    "AI writing assistant is not configured for this organization.",
                });
              }
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die));
      }),

      save: (input) =>
        Effect.gen(function* saveAiIntegration() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* saveInsideTx() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [existing] = yield* db
                  .select({
                    baseUrl: organizationAiIntegrations.baseUrl,
                    enabled: organizationAiIntegrations.enabled,
                    lastVerifiedAt: organizationAiIntegrations.lastVerifiedAt,
                    model: organizationAiIntegrations.model,
                    organizationId: organizationAiIntegrations.organizationId,
                    provider: organizationAiIntegrations.provider,
                  })
                  .from(organizationAiIntegrations)
                  .where(
                    eq(organizationAiIntegrations.organizationId, organization)
                  )
                  .for("no key update")
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  if (
                    input.apiKey === undefined ||
                    input.keyHint === undefined
                  ) {
                    return yield* new CredentialsRequired();
                  }

                  const sealed = yield* sealApiKey(organization, input.apiKey);

                  const [created] = yield* db
                    .insert(organizationAiIntegrations)
                    .values({
                      baseUrl: input.baseUrl,
                      credentialsKeyVersion: sealed.keyVersion,
                      enabled: input.enabled ?? true,
                      encryptedApiKey: sealed.value,
                      keyHint: input.keyHint,
                      lastVerifiedAt:
                        input.lastVerifiedAt === undefined ||
                        input.lastVerifiedAt === null
                          ? null
                          : DateTime.toDateUtc(input.lastVerifiedAt),
                      model: input.model,
                      organizationId: organization,
                      provider: input.provider,
                    })
                    .returning(publicColumns)
                    .pipe(Effect.orDie);

                  if (created === undefined) {
                    return yield* Effect.die(
                      new Error("Inserting AI integration returned no row")
                    );
                  }

                  return yield* toPublicStatus(created);
                }

                if (
                  input.apiKey === undefined &&
                  (input.provider !== existing.provider ||
                    input.baseUrl !== existing.baseUrl)
                ) {
                  return yield* new CredentialsRequired();
                }

                interface UpdateFields {
                  baseUrl: string | null;
                  credentialsKeyVersion?: number;
                  enabled: boolean;
                  encryptedApiKey?: string;
                  keyHint?: string;
                  lastVerifiedAt?: Date | null;
                  model: string;
                  provider: string;
                  updatedAt: ReturnType<typeof sql>;
                }

                const updates: UpdateFields = {
                  baseUrl: input.baseUrl,
                  enabled: input.enabled ?? existing.enabled,
                  model: input.model,
                  provider: input.provider,
                  updatedAt: sql`now()`,
                };

                if (input.apiKey !== undefined && input.keyHint !== undefined) {
                  const sealed = yield* sealApiKey(organization, input.apiKey);
                  updates.credentialsKeyVersion = sealed.keyVersion;
                  updates.encryptedApiKey = sealed.value;
                  updates.keyHint = input.keyHint;
                }

                const configChanged =
                  input.apiKey !== undefined ||
                  input.provider !== existing.provider ||
                  input.baseUrl !== existing.baseUrl ||
                  input.model !== existing.model;

                const nextLastVerifiedAt = resolveNextLastVerifiedAt(
                  input.lastVerifiedAt,
                  configChanged
                );

                if (nextLastVerifiedAt !== undefined) {
                  updates.lastVerifiedAt = nextLastVerifiedAt;
                }

                const [updated] = yield* db
                  .update(organizationAiIntegrations)
                  .set(updates)
                  .where(
                    eq(organizationAiIntegrations.organizationId, organization)
                  )
                  .returning(publicColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* Effect.die(
                    new Error("Updating AI integration returned no row")
                  );
                }

                return yield* toPublicStatus(updated);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      withCredentials: Effect.gen(function* openAiCredentials() {
        const organization = yield* currentOrganizationId;

        const [row] = yield* db
          .select({
            baseUrl: organizationAiIntegrations.baseUrl,
            configVersion: sql<string>`${organizationAiIntegrations.updatedAt}::text`,
            credentialsKeyVersion:
              organizationAiIntegrations.credentialsKeyVersion,
            enabled: organizationAiIntegrations.enabled,
            encryptedApiKey: organizationAiIntegrations.encryptedApiKey,
            keyHint: organizationAiIntegrations.keyHint,
            lastVerifiedAt: organizationAiIntegrations.lastVerifiedAt,
            model: organizationAiIntegrations.model,
            provider: organizationAiIntegrations.provider,
          })
          .from(organizationAiIntegrations)
          .where(eq(organizationAiIntegrations.organizationId, organization))
          .pipe(Effect.orDie);

        if (row === undefined) {
          return Option.none<AiWritingIntegrationWithCredentials>();
        }

        const plaintext = yield* cipher.open(
          {
            keyVersion: row.credentialsKeyVersion,
            value: row.encryptedApiKey,
          },
          sealedFor(organization)
        );

        const parsed = yield* withoutSecrets(
          decodeStoredApiKey(Redacted.value(plaintext))
        );

        const provider = yield* decodeProvider(row.provider).pipe(Effect.orDie);

        return Option.some<AiWritingIntegrationWithCredentials>({
          apiKey: parsed.apiKey,
          baseUrl: row.baseUrl,
          configVersion: row.configVersion,
          enabled: row.enabled,
          keyHint: row.keyHint,
          lastVerifiedAt: optionalUtc(row.lastVerifiedAt),
          model: row.model,
          provider,
        });
      }),
    };
  })
);
