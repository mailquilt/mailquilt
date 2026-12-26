import { createHash } from "node:crypto";

import {
  canonicalizeConsentArtifactPayload,
  ConsentArtifactIdSchema,
  newConsentArtifactId,
} from "@repo/domain";
import type { ConsentArtifactPayload, OrganizationId } from "@repo/domain";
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
