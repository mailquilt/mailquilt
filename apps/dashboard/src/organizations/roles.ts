import type { Role } from "@repo/domain";

const ROLE_RANK: Record<Role, number> = {
  member: 0,
  admin: 1,
  owner: 2,
};

/** Whether `role` is at least `minimum` (`owner > admin > member`). */
export const hasOrgRole = (role: Role, minimum: Role) =>
  ROLE_RANK[role] >= ROLE_RANK[minimum];

/**
 * Whether `role` can manage Organization-level settings (Provider Connections,
 * Sending Domains, postal address, tracking domain).
 */
export const canManageOrganization = (role: Role) => hasOrgRole(role, "admin");
