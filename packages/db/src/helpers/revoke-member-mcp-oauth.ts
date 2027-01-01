import { and, eq, isNull, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { Effect } from "effect";

import { mcpOAuthCodes, mcpOAuthTokens } from "../schema.ts";

/**
 * Atomically revokes all active MCP OAuth tokens and marks all unused MCP OAuth
 * authorization codes used for `(organizationId, userId)` inside the active
 * membership-removal transaction so departed members' grants disappear from
 * active grant lists and cannot resurrect upon re-invitation.
 */
export const revokeMemberMcpOAuthCredentials = (
  db: EffectPgDatabase,
  organizationId: string,
  userId: string
) =>
  Effect.gen(function* revokeMcpOAuthForDepartedMember() {
    yield* db
      .update(mcpOAuthTokens)
      .set({ revokedAt: sql`now()` })
      .where(
        and(
          eq(mcpOAuthTokens.organizationId, organizationId),
          eq(mcpOAuthTokens.userId, userId),
          isNull(mcpOAuthTokens.revokedAt)
        )
      )
      .pipe(Effect.orDie);

    yield* db
      .update(mcpOAuthCodes)
      .set({ usedAt: sql`now()` })
      .where(
        and(
          eq(mcpOAuthCodes.organizationId, organizationId),
          eq(mcpOAuthCodes.userId, userId),
          isNull(mcpOAuthCodes.usedAt)
        )
      )
      .pipe(Effect.orDie);
  });
