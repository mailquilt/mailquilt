import type { ProviderConnection } from "@repo/domain";

import type { useConfirmationToast } from "../layout/toast.tsx";
import { sesRegionLabel } from "./ses-regions.ts";

/** Returns true when a connection is an Amazon SES account confirmed to be in Sandbox mode (`productionAccessEnabled === false`). */
export const isSesSandboxConnection = (
  connection: ProviderConnection | undefined
): connection is Extract<ProviderConnection, { readonly provider: "ses" }> =>
  connection?.provider === "ses" &&
  connection.ses.productionAccessEnabled === false;

/** Builds the AWS SES account dashboard URL where production access is requested, handling GovCloud hosts. */
export const sesAccountConsoleUrl = (region: string) => {
  const host = region.startsWith("us-gov-")
    ? "console.amazonaws-us-gov.com"
    : `${region}.console.aws.amazon.com`;

  return `https://${host}/ses/home?region=${encodeURIComponent(region)}#/account`;
};

/** Formats an honest, Mailquilt-tailored AWS SES production-access request justification. */
export const buildSesProductionAccessTemplate = ({
  domain,
  organizationName,
  region,
  snsConfigured,
}: {
  readonly domain: string;
  readonly organizationName: string;
  readonly region: string;
  readonly snsConfigured: boolean;
}) => {
  const bounceHandling = snsConfigured
    ? "Amazon SNS bounce and complaint notifications are connected to Mailquilt, which automatically suppresses hard bounces and spam complaints before future sends."
    : "Mailquilt automatically suppresses hard bounces and spam complaints once Amazon SNS notifications are connected to this provider connection.";

  return [
    `Mail type: Transactional and marketing email for ${organizationName}`,
    `Sending domain: ${domain}`,
    `AWS region: ${sesRegionLabel(region)}`,
    "",
    "How we collect recipient consent:",
    `Recipients subscribe directly to ${organizationName} through our opt-in signup forms or existing customer relationships. Mailquilt supports double opt-in confirmation, and we do not use purchased or rented lists.`,
    "",
    "How we handle bounces, complaints, and unsubscribes:",
    bounceHandling,
    "Every marketing campaign includes RFC 8058 one-click unsubscribe headers (List-Unsubscribe and List-Unsubscribe-Post) plus a visible footer unsubscribe link. Unsubscribe requests take effect immediately.",
  ].join("\n");
};

/** Copies an AWS SES production-access request template to the clipboard and shows feedback. */
export const copySesRequestTemplate = async ({
  domain,
  hasPreview = true,
  organizationName,
  region,
  snsConfigured,
  toasts,
}: {
  readonly domain: string;
  readonly hasPreview?: boolean;
  readonly organizationName: string;
  readonly region: string;
  readonly snsConfigured: boolean;
  readonly toasts: ReturnType<typeof useConfirmationToast>;
}) => {
  const text = buildSesProductionAccessTemplate({
    domain,
    organizationName,
    region,
    snsConfigured,
  });

  // WARNING: a page served over plain http, as a self-hosted install reached by its LAN address can be, has no clipboard, so a copy can fail.
  try {
    await navigator.clipboard.writeText(text);
    toasts.add({
      description: "Paste it into the AWS SES production access request form.",
      title: "AWS request template copied",
    });

    return true;
  } catch {
    toasts.add({
      description: hasPreview
        ? "Your browser blocked clipboard access. Expand Preview request template to copy it manually."
        : "Your browser blocked clipboard access. Open Providers to view and copy the request template.",
      title: "Couldn’t reach the clipboard",
    });

    return false;
  }
};
