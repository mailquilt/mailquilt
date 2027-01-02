import type { OrganizationId, Role, UserId } from "@repo/domain";
import {
  hasRole,
  InsufficientRole,
  OrganizationNotFound,
  RoleSchema,
} from "@repo/domain";
import { and, eq, isNull } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { Effect, Schema } from "effect";

import { members, organizations } from "../schema.ts";

const decodeRole = Schema.decodeUnknownEffect(RoleSchema);

/** Postgres row lock strength acquired on `organizations` before re-verifying the actor's role. */
export type OrganizationLockMode = "share" | "no key update" | "update";

/**
 * Locks the Organization row in the active transaction and re-verifies that
 * `actorUserId` is still a member with at least `minimumRole`.
 *
 * Must be called inside `db.transaction` so the lock is held through the
 * subsequent write. Locking `organizations` with `"share"` or stronger
 * serializes against concurrent role demotions/removals (`FOR NO KEY UPDATE`
 * on `organizations`) and Organization deletion (`FOR UPDATE`), closing the
 * TOCTOU window after `asMemberOf`.
 */
export const requireActingRole = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  actorUserId: UserId,
  minimumRole: Role,
  lockMode: OrganizationLockMode = "share"
) =>
  Effect.gen(function* verifyActingRole() {
    const [organization] = yield* db
      .select({
        id: organizations.id,
        name: organizations.name,
        requireTwoFactor: organizations.requireTwoFactor,
      })
      .from(organizations)
      .where(
        and(
          eq(organizations.id, organizationId),
          isNull(organizations.deletingAt)
        )
      )
      .for(lockMode)
      .pipe(Effect.orDie);

    if (organization === undefined) {
      return yield* new OrganizationNotFound();
    }

    const [actor] = yield* db
      .select({ role: members.role })
      .from(members)
      .where(
        and(
          eq(members.organizationId, organizationId),
          eq(members.userId, actorUserId)
        )
      )
      .pipe(Effect.orDie);

    if (actor === undefined) {
      return yield* new OrganizationNotFound();
    }

    const role = yield* decodeRole(actor.role).pipe(Effect.orDie);

    if (!hasRole(role, minimumRole)) {
      return yield* new InsufficientRole({ required: minimumRole });
    }

    return {
      organizationName: organization.name,
      requireTwoFactor: organization.requireTwoFactor,
      role,
    };
  });
