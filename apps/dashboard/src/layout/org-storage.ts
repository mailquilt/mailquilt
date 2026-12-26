const buildOrgStorageKey = (
  organizationId: string,
  prefix: string,
  suffix?: string
) => {
  const hasTrailingSeparator = prefix.endsWith(".") || prefix.endsWith(":");

  const base = hasTrailingSeparator
    ? `${prefix}${organizationId}`
    : `${prefix}:${organizationId}`;

  if (suffix === undefined || suffix === "") {
    return base;
  }

  return suffix.startsWith(":") || suffix.startsWith(".")
    ? `${base}${suffix}`
    : `${base}:${suffix}`;
};

/**
 * Safely reads an organization-scoped value from `localStorage`, returning
 * `null` when storage is unavailable or throws (e.g. restricted/private mode).
 */
export const readOrgStorage = (
  organizationId: string,
  prefix: string,
  suffix?: string
) => {
  try {
    return globalThis.localStorage.getItem(
      buildOrgStorageKey(organizationId, prefix, suffix)
    );
  } catch {
    return null;
  }
};

/**
 * Safely writes an organization-scoped value to `localStorage`, returning
 * `false` when storage is unavailable or throws.
 */
export const writeOrgStorage = (
  organizationId: string,
  prefix: string,
  value: string,
  suffix?: string
) => {
  try {
    globalThis.localStorage.setItem(
      buildOrgStorageKey(organizationId, prefix, suffix),
      value
    );

    return true;
  } catch {
    return false;
  }
};
