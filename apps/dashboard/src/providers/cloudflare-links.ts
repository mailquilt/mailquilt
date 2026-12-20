const CLOUDFLARE_USER_TOKENS_BASE =
  "https://dash.cloudflare.com/profile/api-tokens";

const encodePermissionKeys = (
  permissions: readonly {
    readonly key: string;
    readonly type: "read" | "edit";
  }[]
) => encodeURIComponent(JSON.stringify(permissions));

/**
 * Opens Cloudflare's API token page pre-filled for one-time ephemeral DNS
 * record publishing (`Zone:Read` and `DNS:Edit`). Mailquilt never stores this
 * token.
 */
export const cloudflareDnsTokenTemplateUrl = (domain: string) => {
  const permissions = encodePermissionKeys([
    { key: "zone", type: "read" },
    { key: "dns", type: "edit" },
  ]);

  return `${CLOUDFLARE_USER_TOKENS_BASE}?permissionGroupKeys=${permissions}&accountId=*&zoneId=all&name=${encodeURIComponent(`Mailquilt DNS (${domain})`)}`;
};
