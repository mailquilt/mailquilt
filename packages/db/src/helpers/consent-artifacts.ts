import { createHash } from "node:crypto";

import {
  canonicalizeConsentArtifactPayload,
  ConsentArtifactIdSchema,
  newConsentArtifactId,
  resolveConfirmationEmailCopy,
  resolveRecipientLocale,
} from "@repo/domain";
import type {
  ConsentArtifactCollectedField,
  ConsentArtifactPayload,
  ListId,
  OrganizationId,
} from "@repo/domain";
import { and, eq } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { Effect } from "effect";
import { SecureRandom } from "effect/crypto";

import { consentArtifacts } from "../schema.ts";

/**
 * Persists or deduplicates an immutable, content-addressed `consent_artifacts`
 * snapshot scoped to `organizationId` using the SHA-256 digest of its
 * canonical JSON payload (ADR 0033). Safe under concurrent signups and
 * confirmations.
 */
export const recordConsentArtifact = (
  db: EffectPgDatabase,
  random: SecureRandom.SecureRandom["Service"],
  organizationId: OrganizationId,
  payload: ConsentArtifactPayload
) =>
  Effect.gen(function* upsertConsentArtifact() {
    const canonical = canonicalizeConsentArtifactPayload(payload);

    const sha256 = createHash("sha256")
      .update(canonical, "utf-8")
      .digest("hex");

    const candidateId = yield* newConsentArtifactId.pipe(
      Effect.provideService(SecureRandom.SecureRandom, random)
    );

    const [inserted] = yield* db
      .insert(consentArtifacts)
      .values({
        id: candidateId,
        kind: payload.kind,
        organizationId,
        payload,
        sha256,
      })
      .onConflictDoNothing({
        target: [consentArtifacts.organizationId, consentArtifacts.sha256],
      })
      .returning({ id: consentArtifacts.id })
      .pipe(Effect.orDie);

    if (inserted !== undefined) {
      return ConsentArtifactIdSchema.make(inserted.id);
    }

    const [existing] = yield* db
      .select({ id: consentArtifacts.id })
      .from(consentArtifacts)
      .where(
        and(
          eq(consentArtifacts.organizationId, organizationId),
          eq(consentArtifacts.sha256, sha256)
        )
      )
      .pipe(Effect.orDie);

    if (existing === undefined) {
      return yield* Effect.die(
        new Error("consent_artifacts row missing immediately after conflict")
      );
    }

    return ConsentArtifactIdSchema.make(existing.id);
  });

/** Builds a canonical `signup_form` or `double_opt_in` consent artifact payload from List + Organization settings. */
export const buildListConsentArtifactPayload = (params: {
  readonly additionalLists: readonly {
    readonly id: ListId;
    readonly name: string;
  }[];
  readonly confirmationBody: string;
  readonly confirmationButtonLabel: string;
  readonly confirmationSubject: string;
  readonly consentText: string | null;
  readonly extraFields: readonly ConsentArtifactCollectedField[];
  readonly grievanceOfficerContact: string | null;
  readonly includeConfirmationEmail: boolean;
  readonly kind: "signup_form" | "double_opt_in";
  readonly legalFooter: string | null;
  readonly listId: ListId;
  readonly listName: string;
  readonly privacyNoticeUrl: string | null;
  readonly recipientLocale: string;
  readonly trackingOptIn?: boolean | undefined;
}) => {
  const locale = resolveRecipientLocale(params.recipientLocale);

  const collectedFields: ConsentArtifactCollectedField[] = [
    { key: "email", label: "Email address", required: true, type: "email" },
    ...params.extraFields,
  ];

  const confirmationEmail = params.includeConfirmationEmail
    ? resolveConfirmationEmailCopy(
        {
          body: params.confirmationBody,
          buttonLabel: params.confirmationButtonLabel,
          subject: params.confirmationSubject,
        },
        locale
      )
    : null;

  const base: ConsentArtifactPayload = {
    additionalLists: params.additionalLists,
    collectedFields,
    confirmationEmail,
    consentText: params.consentText,
    grievanceOfficerContact: params.grievanceOfficerContact,
    kind: params.kind,
    legalFooter: params.legalFooter,
    listId: params.listId,
    listName: params.listName,
    locale,
    privacyNoticeUrl: params.privacyNoticeUrl,
    version: 1,
  };

  return params.trackingOptIn === true
    ? ({ ...base, trackingOptIn: true } satisfies ConsentArtifactPayload)
    : base;
};
